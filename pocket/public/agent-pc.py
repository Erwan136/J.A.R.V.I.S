#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Agent PC de JARVIS : veille sur cet ordinateur et fait le lien avec JARVIS.

    python agent_pc.py                 (une fois)
    python agent_pc.py --boucle        (tourne en continu)
    python agent_pc.py --installer     (demarrage automatique a l'ouverture de session)

Trois roles :
  1. il execute les actions PC que JARVIS a preparees (liste blanche fermee) ;
  2. il surveille un dossier et envoie les fichiers a JARVIS
     (texte -> note, photo -> taches, vocal -> transcription -> note) ;
  3. il peut etre lance automatiquement avec --installer, sans droits admin.

La cle se met dans .env a cote de ce fichier :
    JARVIS_CLE=ta-cle-deja-utilisee   (ou SYNC_KEY=..., rien a refaire)
    JARVIS_SITE=https://jarvis-de-poche-trhitj-preview.freebuff.site
    JARVIS_INBOX=C:\\Users\\Antoine\\JARVIS\\Inbox   (facultatif)

Seules les actions de la liste blanche sont executees. Rien d'autre ne passe.
"""
import base64
import json
import mimetypes
import os
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime
from pathlib import Path

ICI = Path(__file__).resolve().parent
SITE = os.environ.get("JARVIS_SITE", "https://jarvis-de-poche-trhitj-preview.freebuff.site").rstrip("/")
CLE = os.environ.get("JARVIS_CLE", "")
PAUSE = int(os.environ.get("JARVIS_PAUSE", "20"))

IMAGES = {".jpg", ".jpeg", ".png", ".webp", ".heic", ".heif"}
TEXTES = {".txt", ".md", ".markdown", ".csv", ".log"}
AUDIOS = {".m4a", ".mp3", ".wav", ".ogg", ".oga", ".opus", ".aac", ".flac"}

# Liste blanche fermee : le serveur n'envoie qu'un nom court, jamais une
# commande libre. Pour ajouter une application, ajoute-la ici et cote serveur.
APPS = {
    "chrome": ("app", "chrome"),
    "edge": ("app", "msedge"),
    "firefox": ("app", "firefox"),
    "word": ("app", "winword"),
    "excel": ("app", "excel"),
    "powerpoint": ("app", "powerpnt"),
    "notepad": ("exe", "notepad.exe"),
    "calculatrice": ("exe", "calc.exe"),
    "explorateur": ("exe", "explorer.exe"),
    "parametres": ("uri", "ms-settings:"),
    "spotify": ("uri", "spotify:"),
    "discord": ("uri", "discord:"),
    "vscode": ("app", "code"),
    "photos": ("uri", "ms-photos:"),
}


def ouvrir_application(nom):
    nom = str(nom or "").strip().lower()
    if nom not in APPS:
        raise ValueError("application non autorisee : " + nom)
    genre, cible = APPS[nom]
    if genre == "uri":
        os.startfile(cible)  # noqa: S606 - URI Windows fixe de la liste blanche
        return "application lancee"
    if genre == "exe":
        subprocess.Popen([cible], shell=False)
        return "application lancee"
    subprocess.Popen(["cmd", "/c", "start", "", cible], shell=False)
    return "application lancee"


def charger_env():
    """Reprend la cle deja utilisee par les autres scripts, sans rien redemander.

    Ordre : variables d'environnement, puis .env (JARVIS_CLE ou SYNC_KEY),
    puis les fichiers de cle existants (memo_sync_key.txt, cle_jarvis.txt).
    """
    global CLE, SITE
    if not CLE:
        CLE = (os.environ.get("JARVIS_CLE") or os.environ.get("SYNC_KEY") or "").strip()
    if "JARVIS_SITE" not in os.environ:
        SITE = (os.environ.get("JARVIS_URL") or SITE).strip().rstrip("/")
    for f in (ICI / ".env", ICI / "pocket" / ".env"):
        if not f.exists():
            continue
        for ligne in f.read_text(encoding="utf-8", errors="ignore").splitlines():
            ligne = ligne.strip()
            if not ligne or ligne.startswith("#") or "=" not in ligne:
                continue
            k, v = ligne.split("=", 1)
            k, v = k.strip(), v.strip().strip('"').strip("'")
            if k in ("JARVIS_CLE", "SYNC_KEY") and not CLE:
                CLE = v
            elif k in ("JARVIS_SITE", "JARVIS_URL") and "JARVIS_SITE" not in os.environ and "JARVIS_URL" not in os.environ:
                SITE = v.rstrip("/")
            elif k == "JARVIS_INBOX" and "JARVIS_INBOX" not in os.environ:
                os.environ["JARVIS_INBOX"] = v
    if not CLE:
        for nom in ("memo_sync_key.txt", "cle_jarvis.txt"):
            f = ICI / nom
            try:
                CLE = f.read_text(encoding="utf-8").strip()
            except OSError:
                CLE = ""
            if CLE:
                break


def dossier_inbox():
    brut = os.environ.get("JARVIS_INBOX", "")
    if not brut:
        brut = str(Path(os.environ.get("USERPROFILE", str(Path.home()))) / "JARVIS" / "Inbox")
    return Path(os.path.expandvars(os.path.expanduser(brut)))


def appel(methode, chemin, corps=None):
    data = None if corps is None else json.dumps(corps).encode("utf-8")
    req = urllib.request.Request(SITE + chemin, data=data, method=methode)
    req.add_header("X-Token", CLE)
    req.add_header("Content-Type", "application/json")
    with urllib.request.urlopen(req, timeout=45) as r:
        return json.loads(r.read().decode("utf-8"))


def envoyer_fichier(chemin):
    mime = mimetypes.guess_type(str(chemin))[0] or "application/octet-stream"
    octets = chemin.read_bytes()
    if len(octets) > 8 * 1024 * 1024:
        raise ValueError("fichier trop lourd (8 Mo max)")
    url = SITE + "/capture?type=photo&source=pc&nom=" + urllib.parse.quote(chemin.name)
    req = urllib.request.Request(url, data=octets, method="POST")
    req.add_header("X-Token", CLE)
    req.add_header("Content-Type", mime)
    with urllib.request.urlopen(req, timeout=90) as r:
        return json.loads(r.read().decode("utf-8"))


def capturer_texte(texte, genre="note", titre=""):
    corps = {"type": genre, "texte": texte, "source": "pc"}
    if titre:
        corps["titre"] = titre
    return appel("POST", "/capture", corps)


def traiter_fichier(chemin, traites):
    """Envoie un fichier a JARVIS, puis le deplace dans Traites/."""
    suffixe = chemin.suffix.lower()
    try:
        if suffixe in TEXTES:
            texte = chemin.read_text(encoding="utf-8", errors="ignore").strip()
            if not texte:
                raise ValueError("fichier texte vide")
            resultat = capturer_texte(texte, "note", "Fichier " + chemin.stem)
            action = "note"
        elif suffixe in IMAGES:
            resultat = envoyer_fichier(chemin)
            action = "photo"
        elif suffixe in AUDIOS:
            mime = mimetypes.guess_type(str(chemin))[0] or "audio/mp4"
            audio = base64.b64encode(chemin.read_bytes()).decode("ascii")
            trans = appel("POST", "/stt", {"audio": audio, "mime": mime})
            texte = str(trans.get("texte") or "").strip()
            if not texte:
                raise ValueError("transcription vide")
            resultat = capturer_texte(texte, "note", "Vocal " + chemin.stem)
            action = "vocal"
        else:
            return False
        if resultat.get("ok") is False:
            raise ValueError(str(resultat.get("erreur") or "refus de JARVIS"))
        traites.mkdir(parents=True, exist_ok=True)
        cible = traites / (datetime.now().strftime("%Y%m%d-%H%M%S-") + chemin.name)
        chemin.replace(cible)
        detail = str(resultat.get("resume") or resultat.get("statut") or action)
        print("    " + action + " envoye : " + detail[:140])
        return True
    except urllib.error.HTTPError as e:
        print("    echec " + chemin.name + " : serveur " + str(e.code))
    except Exception as e:  # noqa: BLE001 - on raconte l'echec, on ne masque rien
        print("    echec " + chemin.name + " : " + type(e).__name__ + ": " + str(e)[:160])
    return False


def traiter_dossier():
    inbox = dossier_inbox()
    inbox.mkdir(parents=True, exist_ok=True)
    traites = inbox / "Traites"
    fait = False
    for chemin in sorted(inbox.iterdir(), key=lambda p: p.stat().st_mtime if p.exists() else 0):
        if chemin.is_dir() or chemin.name.startswith("."):
            continue
        if chemin.suffix.lower() not in (IMAGES | TEXTES | AUDIOS):
            continue
        print("[" + datetime.now().strftime("%H:%M:%S") + "] fichier " + chemin.name)
        if traiter_fichier(chemin, traites):
            fait = True
    return fait


def capture_ecran():
    dossier = Path(os.environ.get("USERPROFILE", str(Path.home()))) / "Pictures" / "JARVIS"
    dossier.mkdir(parents=True, exist_ok=True)
    fichier = dossier / ("capture-" + datetime.now().strftime("%Y%m%d-%H%M%S") + ".png")
    script = (
        "Add-Type -AssemblyName System.Windows.Forms,System.Drawing;"
        "$b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds;"
        "$bmp=New-Object System.Drawing.Bitmap $b.Width,$b.Height;"
        "$g=[System.Drawing.Graphics]::FromImage($bmp);"
        "$g.CopyFromScreen($b.Location,[System.Drawing.Point]::Empty,$b.Size);"
        "$bmp.Save('" + str(fichier).replace("'", "''") + "');"
    )
    subprocess.run(["powershell", "-NoProfile", "-Command", script], check=True, capture_output=True)
    return str(fichier)


def executer(action, cible):
    if action == "ouvrir_url":
        os.startfile(cible)  # noqa: S606 - voulu, URL verifiee cote serveur
        return "ouvert"
    if action == "ouvrir_dossier":
        chemin = Path(os.path.expandvars(cible)).expanduser()
        if not chemin.exists():
            raise FileNotFoundError(str(chemin))
        os.startfile(str(chemin))  # noqa: S606
        return "ouvert"
    if action == "ouvrir_app":
        return ouvrir_application(cible)
    if action == "capture_ecran":
        return capture_ecran()
    if action == "verrouiller":
        subprocess.run(["rundll32.exe", "user32.dll,LockWorkStation"], check=True)
        return "verrouille"
    if action == "eteindre":
        subprocess.run(["shutdown", "/s", "/t", "60"], check=True)
        return "extinction dans 60 secondes (shutdown /a pour annuler)"
    if action == "annuler_extinction":
        subprocess.run(["shutdown", "/a"], check=True)
        return "extinction annulee"
    raise ValueError("action non autorisee : " + action)


def une_passe():
    fait = False
    r = appel("GET", "/actions-pc")
    if not r.get("vide"):
        identifiant = r.get("id")
        action, cible = r.get("action", ""), r.get("cible", "")
        heure = datetime.now().strftime("%H:%M:%S")
        print("[" + heure + "] " + action + (" " + cible if cible else ""))
        try:
            resultat = executer(action, cible)
            appel("POST", "/actions-pc", {"id": identifiant, "ok": True, "resultat": str(resultat)[:380]})
            print("    ok : " + str(resultat)[:120])
        except Exception as e:  # noqa: BLE001 - on raconte l'echec, on ne masque rien
            appel("POST", "/actions-pc", {"id": identifiant, "ok": False, "resultat": type(e).__name__ + ": " + str(e)[:200]})
            print("    echec : " + str(e)[:200])
        fait = True
    if traiter_dossier():
        fait = True
    return fait


def planifier_tache(lanceur, script):
    """Cree une tache Windows au demarrage de session. False si refusee."""
    commande = '"' + str(lanceur) + '" "' + str(script) + '" --boucle'
    try:
        r = subprocess.run(
            ["schtasks", "/Create", "/TN", "JARVIS Agent", "/SC", "ONLOGON", "/TR", commande, "/F"],
            capture_output=True, text=True, timeout=30,
        )
        if r.returncode == 0:
            print("Tache Windows creee : JARVIS Agent (au demarrage de session).")
            return True
        detail = (r.stderr or r.stdout or "").strip().splitlines()
        print("Planificateur Windows refuse" + (" : " + detail[-1][:160] if detail else "") + ".")
    except Exception as e:  # noqa: BLE001 - on bascule sur le dossier Demarrage
        print("Planificateur Windows indisponible : " + str(e)[:160] + ".")
    return False


def installer():
    """Ajoute l'agent au demarrage : Task Scheduler, sinon dossier Demarrage."""
    python = Path(sys.executable)
    pythonw = python.with_name("pythonw.exe")
    lanceur = pythonw if pythonw.exists() else python
    script = ICI / "agent_pc.py"
    dossier = Path(os.environ.get("APPDATA", str(Path.home()))) / "Microsoft" / "Windows" / "Start Menu" / "Programs" / "Startup"
    dossier.mkdir(parents=True, exist_ok=True)
    cmd = dossier / "JARVIS-Agent.cmd"
    if planifier_tache(lanceur, script):
        try:
            cmd.unlink()
        except OSError:
            pass
    else:
        contenu = (
            "@echo off\r\n"
            "cd /d \"" + str(ICI) + "\"\r\n"
            "start \"\" /min \"" + str(lanceur) + "\" \"" + str(script) + "\" --boucle\r\n"
        )
        cmd.write_text(contenu, encoding="utf-8")
        print("Demarrage automatique installe dans le dossier Demarrage :")
        print("  " + str(cmd))
    inbox = dossier_inbox()
    inbox.mkdir(parents=True, exist_ok=True)
    print("Dossier surveille :")
    print("  " + str(inbox))
    print("La cle doit etre dans " + str(ICI / ".env") + " sous la forme JARVIS_CLE=...")
    print("Pour demarrer tout de suite : python agent_pc.py --boucle")
    return 0


def principal():
    if os.name != "nt":
        print("Cet agent ne fonctionne que sur Windows.")
        return 1
    charger_env()
    if "--installer" in sys.argv:
        return installer()
    if not CLE:
        print("Cle manquante : mets JARVIS_CLE=... dans .env a cote de agent_pc.py")
        return 1
    boucle = "--boucle" in sys.argv
    inbox = dossier_inbox()
    print("Agent PC de JARVIS -> " + SITE)
    print("Dossier surveille -> " + str(inbox))
    print("Ctrl+C pour arreter." if boucle else "Une seule verification.")
    try:
        while True:
            try:
                fait = une_passe()
                if not boucle:
                    return 0
                if not fait:
                    time.sleep(PAUSE)
            except urllib.error.HTTPError as e:
                print("Le serveur a refuse (" + str(e.code) + "). Verifie JARVIS_CLE.")
                if not boucle:
                    return 1
                time.sleep(PAUSE)
            except Exception as e:  # noqa: BLE001
                print("Reseau indisponible : " + str(e)[:160])
                if not boucle:
                    return 1
                time.sleep(PAUSE)
    except KeyboardInterrupt:
        print("\nArrete.")
        return 0


if __name__ == "__main__":
    sys.exit(principal())
