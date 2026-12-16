#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Agent PC de JARVIS : veille sur cet ordinateur et fait le lien avec JARVIS.

    python agent_pc.py                 (une fois)
    python agent_pc.py --boucle        (tourne en continu)
    python agent_pc.py --installer     (demarrage automatique a l'ouverture de session)

Trois roles :
  1. il execute les actions PC que JARVIS a preparees (liste blanche fermee),
     y compris le pilotage d'un navigateur Chrome/Edge dedie (profil JARVIS) ;
  2. il surveille un dossier et envoie les fichiers a JARVIS
     (texte -> note, photo -> taches, vocal -> transcription -> note) ;
  3. il peut etre lance automatiquement avec --installer, sans droits admin.

La cle se met dans .env a cote de ce fichier :
    JARVIS_CLE=ta-cle-deja-utilisee   (ou SYNC_KEY=..., rien a refaire)
    JARVIS_SITE=https://jarvis-de-poche.erwanprevost9.workers.dev
    JARVIS_INBOX=C:\\Users\\Antoine\\JARVIS\\Inbox   (facultatif)

Seules les actions de la liste blanche sont executees. Rien d'autre ne passe.
L'agent se met a jour tout seul quand une version plus recente est servie par JARVIS.
"""
import base64
import ctypes
import hashlib
import json
import mimetypes
import os
import re
import shutil
import socket
import ssl
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

AGENT_PC_VERSION = "5"

ICI = Path(__file__).resolve().parent
SITE = os.environ.get("JARVIS_SITE", "https://jarvis-de-poche.erwanprevost9.workers.dev").rstrip("/")
CLE = os.environ.get("JARVIS_CLE", "")
PAUSE_ACTIF = 1.0
PAUSE_REPOS = 2.5

IMAGES = {".jpg", ".jpeg", ".png", ".webp", ".heic", ".heif"}
TEXTES = {".txt", ".md", ".markdown", ".csv", ".log"}
AUDIOS = {".m4a", ".mp3", ".wav", ".ogg", ".oga", ".opus", ".aac", ".flac"}

# Liste blanche fermee : le serveur n'envoie qu'un nom court, jamais une
# commande libre. Pour ajouter une application, ajoute-la ici et cote serveur.
APPS = {
    "chrome": ("app", ["chrome"]),
    "edge": ("app", ["msedge"]),
    "firefox": ("app", ["firefox"]),
    "brave": ("app", ["brave"]),
    "opera": ("app", ["opera"]),
    "word": ("app", ["winword"]),
    "excel": ("app", ["excel"]),
    "powerpoint": ("app", ["powerpnt"]),
    "outlook": ("app", ["outlook", "olk"]),
    "onenote": ("app", ["onenote"]),
    "teams": ("app", ["ms-teams", "teams"]),
    "whatsapp": ("uri", "whatsapp:"),
    "telegram": ("uri", "tg:"),
    "discord": ("uri", "discord:"),
    "spotify": ("uri", "spotify:"),
    "steam": ("uri", "steam:"),
    "notepad": ("exe", "notepad.exe"),
    "paint": ("app", ["mspaint"]),
    "calculatrice": ("exe", "calc.exe"),
    "explorateur": ("exe", "explorer.exe"),
    "parametres": ("uri", "ms-settings:"),
    "vscode": ("app", ["code"]),
    "photos": ("uri", "ms-photos:"),
    "vlc": ("app", ["vlc"]),
    "zoom": ("app", ["zoom"]),
    "terminal": ("exe", "wt.exe"),
}

# Dossiers connus : noms courts envoyes par le serveur, jamais un chemin libre.
DOSSIERS = {
    "telechargements": "Downloads",
    "documents": "Documents",
    "images": "Pictures",
    "bureau": "Desktop",
    "musique": "Music",
    "videos": "Videos",
}

# Applications que l'agent accepte de fermer (jamais l'explorateur ni un
# processus systeme). La fermeture demande une confirmation cote JARVIS.
PROCESSUS = {
    "chrome": ["chrome.exe"],
    "edge": ["msedge.exe"],
    "firefox": ["firefox.exe"],
    "brave": ["brave.exe"],
    "opera": ["opera.exe"],
    "word": ["winword.exe"],
    "excel": ["excel.exe"],
    "powerpoint": ["powerpnt.exe"],
    "outlook": ["olk.exe", "outlook.exe"],
    "onenote": ["onenote.exe"],
    "teams": ["ms-teams.exe", "teams.exe"],
    "whatsapp": ["whatsapp.exe"],
    "telegram": ["telegram.exe"],
    "discord": ["discord.exe"],
    "spotify": ["spotify.exe"],
    "steam": ["steam.exe"],
    "notepad": ["notepad.exe"],
    "vscode": ["code.exe"],
    "vlc": ["vlc.exe"],
    "zoom": ["zoom.exe"],
}

# Touches multimedia et volume (codes virtuels Windows).
TOUCHES_MEDIA = {
    "media_lecture": (0xB3, 1),      # lecture / pause
    "media_suivant": (0xB0, 1),      # piste suivante
    "media_precedent": (0xB1, 1),    # piste precedente
    "media_stop": (0xB2, 1),         # arreter
    "media_muet": (0xAD, 1),         # couper / remettre le son
    "volume_plus": (0xAF, 5),        # +10 %
    "volume_moins": (0xAE, 5),       # -10 %
}

# Raccourcis clavier autorises : jamais d'execution de commande ni de touche libre.
RACCOURCIS = {
    "copier": [0x11, 0x43],              # Ctrl+C
    "coller": [0x11, 0x56],              # Ctrl+V
    "tout_selectionner": [0x11, 0x41],   # Ctrl+A
    "enregistrer": [0x11, 0x53],         # Ctrl+S
    "annuler": [0x11, 0x5A],             # Ctrl+Z
    "retablir": [0x11, 0x59],            # Ctrl+Y
    "fermer_onglet": [0x11, 0x57],       # Ctrl+W
    "nouvel_onglet": [0x11, 0x54],       # Ctrl+T
    "changer_fenetre": [0x12, 0x09],     # Alt+Tab
    "bureau": [0x5B, 0x44],              # Win+D (afficher le bureau)
    "capture_windows": [0x5B, 0x10, 0x53],  # Win+Maj+S (capture d'ecran)
}

VK_CONTROL = 0x11
VK_V = 0x56
# Pas de fenetre console qui clignote (et vole le focus juste avant un Ctrl+V).
SANS_FENETRE = getattr(subprocess, "CREATE_NO_WINDOW", 0)

# Navigateur pilote par JARVIS : Chrome ou Edge, profil separe dans le dossier
# de l'utilisateur (Chrome refuse le debogage sur le profil par defaut).
PORT_CDP = int(os.environ.get("JARVIS_CDP_PORT", "9333") or 9333)

# Touches autorisees dans le navigateur pilote : nom court -> (touche, code, VK, texte).
TOUCHES_NAV = {
    "entree": ("Enter", "Enter", 13, "\r"),
    "echap": ("Escape", "Escape", 27, ""),
    "tabulation": ("Tab", "Tab", 9, ""),
    "retour": ("Backspace", "Backspace", 8, ""),
    "supprimer": ("Delete", "Delete", 46, ""),
    "bas": ("ArrowDown", "ArrowDown", 40, ""),
    "haut": ("ArrowUp", "ArrowUp", 38, ""),
    "gauche": ("ArrowLeft", "ArrowLeft", 37, ""),
    "droite": ("ArrowRight", "ArrowRight", 39, ""),
    "page_bas": ("PageDown", "PageDown", 34, ""),
    "page_haut": ("PageUp", "PageUp", 33, ""),
    "debut": ("Home", "Home", 36, ""),
    "fin": ("End", "End", 35, ""),
}


def sans_accents(texte):
    import unicodedata
    t = unicodedata.normalize("NFD", str(texte or "").lower())
    return "".join(c for c in t if unicodedata.category(c) != "Mn").strip()


def _powershell(script, timeout=15):
    exe = shutil.which("powershell") or shutil.which("powershell.exe") or "powershell"
    return subprocess.run(
        [exe, "-NoProfile", "-STA", "-Command", script],
        capture_output=True, timeout=timeout, creationflags=SANS_FENETRE,
    )


def lire_presse_papier():
    """Texte actuellement dans le presse-papiers (chaine vide si vide ou non texte)."""
    try:
        r = _powershell("[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; $t = Get-Clipboard -Raw; if ($null -ne $t) { [Console]::Out.Write($t) }")
        return r.stdout.decode("utf-8", errors="ignore")
    except Exception:  # noqa: BLE001 - presse-papiers indisponible : on continue
        return ""


def ecrire_presse_papier(texte):
    """Place un texte dans le presse-papiers (encodage base64 : aucun probleme de guillemets)."""
    b64 = base64.b64encode(str(texte).encode("utf-8")).decode("ascii")
    script = ("$t=[System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('"
              + b64 + "')); Set-Clipboard -Value $t")
    r = _powershell(script)
    if r.returncode != 0:
        raise RuntimeError("presse-papiers refuse par Windows")
    return "presse-papiers mis a jour"


def trouver_claude():
    """Commande Claude Code installee sur ce PC (claude.exe, claude.cmd de npm...)."""
    for nom in ("claude.exe", "claude.cmd", "claude.bat", "claude"):
        chemin = shutil.which(nom)
        if chemin:
            return chemin
    maison = Path(os.environ.get("USERPROFILE", str(Path.home())))
    candidats = [
        Path(os.environ.get("APPDATA", str(maison / "AppData" / "Roaming"))) / "npm" / "claude.cmd",
        maison / ".local" / "bin" / "claude.exe",
        maison / ".claude" / "local" / "claude.exe",
    ]
    for candidat in candidats:
        try:
            if candidat.exists():
                return str(candidat)
        except OSError:
            pass
    return ""


def claude_question(question):
    """Interroge Claude Code sur ce PC (abonnement Claude Code, sans cle API).

    Le texte part sur l'entree standard : aucun probleme de guillemets ni de
    longueur de ligne de commande. Reponse texte uniquement, 70 s maximum.
    """
    texte = str(question or "").strip()
    if not texte:
        raise ValueError("question vide")
    if len(texte) > 12000:
        texte = texte[:12000]
    exe = trouver_claude()
    if not exe:
        raise RuntimeError("Claude Code introuvable sur ce PC : installe-le et connecte-le (commande claude)")
    dossier = Path(os.environ.get("TEMP", ".")) / "jarvis-claude"
    try:
        dossier.mkdir(parents=True, exist_ok=True)
    except OSError:
        dossier = ICI
    demande = "Reponds directement a la demande de Monsieur fournie sur l'entree standard. Donne seulement la reponse finale, en francais, sans commenter tes outils."
    def lancer(options):
        params = dict(input=texte.encode("utf-8"), capture_output=True, timeout=70, cwd=str(dossier), creationflags=SANS_FENETRE)
        try:
            return subprocess.run([exe] + options, **params)
        except OSError:
            # .cmd de npm parfois refuse par CreateProcess : repli via cmd.exe.
            if os.name != "nt" or not exe.lower().endswith((".cmd", ".bat")):
                raise
            ligne = 'cmd.exe /d /s /c ""' + exe + '" ' + " ".join(options) + '"'
            return subprocess.run(ligne, **params)

    base = ["-p", "--output-format", "text"]
    essais = [base + ["--permission-mode", "dontAsk", demande], base + [demande]]
    erreur = ""
    for i, options in enumerate(essais):
        try:
            r = lancer(options)
        except FileNotFoundError:
            raise RuntimeError("Claude Code introuvable sur ce PC : commande claude absente")
        except subprocess.TimeoutExpired:
            raise RuntimeError("Claude a mis trop de temps (70 s)")
        except OSError as e:
            raise RuntimeError("Impossible de lancer Claude Code : " + str(e)[:120])
        sortie = re.sub(r"\x1b\[[0-9;]*[A-Za-z]", "", r.stdout.decode("utf-8", errors="replace")).strip()
        erreur = r.stderr.decode("utf-8", errors="replace").strip()
        if r.returncode == 0 and sortie:
            if re.search(r"(not logged in|please run /login|invalid api key|authentication_error|api key error)", sortie, re.I):
                raise RuntimeError("Claude Code n'est pas connecte sur ce PC (lance claude puis /login)")
            return sortie[:6000]
        if r.returncode == 0 and not sortie:
            raise RuntimeError("Claude Code n'a pas renvoye de reponse")
        # Ancienne version de Claude Code : --permission-mode inconnu, on reessaie sans.
        if i == 0 and re.search(r"(unknown option|unexpected argument|permission-mode)", erreur, re.I):
            continue
        detail = (erreur or sortie or ("code " + str(r.returncode))).replace("\n", " ")[:200]
        if re.search(r"(not logged in|/login|invalid api key|authentication)", detail, re.I):
            raise RuntimeError("Claude Code n'est pas connecte sur ce PC (lance claude puis /login)")
        raise RuntimeError("Claude Code a echoue : " + detail)
    raise RuntimeError("Claude Code a echoue" + (" : " + erreur[:200] if erreur else ""))


def taper_texte(texte):
    """Colle un texte dans la fenetre active, puis remet l'ancien presse-papiers."""
    texte = str(texte or "")
    if not texte:
        raise ValueError("texte vide")
    ancien = lire_presse_papier()
    ecrire_presse_papier(texte)
    time.sleep(0.08)
    envoyer_combinaison([VK_CONTROL, VK_V])
    if ancien:
        def restaurer():
            time.sleep(1.5)
            try:
                ecrire_presse_papier(ancien[:200000])
            except Exception:  # noqa: BLE001 - restauration best effort
                pass
        threading.Thread(target=restaurer, daemon=True).start()
    return "texte tape dans la fenetre active"


def envoyer_combinaison(touches):
    """Envoie une combinaison de touches (codes virtuels) a la fenetre active."""
    user32 = ctypes.windll.user32
    for vk in touches:
        user32.keybd_event(int(vk), 0, 0, 0)
        time.sleep(0.02)
    for vk in reversed(touches):
        user32.keybd_event(int(vk), 0, 2, 0)
        time.sleep(0.02)


def touche_media(action):
    if action not in TOUCHES_MEDIA:
        raise ValueError("touche multimedia inconnue : " + str(action))
    vk, fois = TOUCHES_MEDIA[action]
    user32 = ctypes.windll.user32
    for _ in range(fois):
        user32.keybd_event(vk, 0, 0, 0)
        user32.keybd_event(vk, 0, 2, 0)
        time.sleep(0.04)
    return "commande envoyee"


def ouvrir_application(nom):
    nom = str(nom or "").strip().lower()
    if nom not in APPS:
        raise ValueError("application non autorisee : " + nom)
    genre, cible = APPS[nom]
    cibles = cible if isinstance(cible, (list, tuple)) else [cible]
    derniere = None
    for c in cibles:
        try:
            if genre == "uri":
                os.startfile(c)  # noqa: S606 - URI Windows fixe de la liste blanche
                return "application lancee"
            if genre == "exe":
                subprocess.Popen([c], shell=False)
                return "application lancee"
            r = subprocess.run(["cmd", "/c", "start", "", c], shell=False,
                               capture_output=True, timeout=15)
            if r.returncode == 0:
                return "application lancee"
            derniere = (r.stderr or r.stdout or b"").decode("utf-8", errors="ignore").strip()
        except Exception as e:  # noqa: BLE001 - on essaie le nom suivant de la liste
            derniere = type(e).__name__ + " : " + str(e)
    raise RuntimeError("application introuvable : " + nom + ((" (" + derniere[:80] + ")") if derniere else ""))


def ouvrir_dossier(cible):
    c = sans_accents(cible)
    if c in ("corbeille", "recycle", "recyclebin"):
        os.startfile("shell:RecycleBinFolder")  # noqa: S606 - dossier Windows fixe
        return "dossier ouvert"
    if c in DOSSIERS:
        base = Path(os.environ.get("USERPROFILE", str(Path.home())))
        chemin = base / DOSSIERS[c]
        if not chemin.is_dir():
            raise FileNotFoundError(str(chemin))
        os.startfile(str(chemin))  # noqa: S606 - dossier connu de l'utilisateur
        return "dossier ouvert"
    chemin = Path(os.path.expandvars(str(cible))).expanduser()
    if not chemin.exists():
        raise FileNotFoundError(str(chemin))
    if not chemin.is_dir():
        raise ValueError("dossier attendu : " + str(cible))
    os.startfile(str(chemin))  # noqa: S606 - dossier verifie (jamais un fichier)
    return "dossier ouvert"


def ouvrir_url(cible):
    c = str(cible or "").strip()
    u = urllib.parse.urlparse(c)
    if u.scheme not in ("http", "https") or not u.netloc:
        raise ValueError("URL http(s) attendue")
    os.startfile(c)  # noqa: S606 - URL http(s) verifiee
    return "site ouvert"


def fermer_application(nom):
    slug = sans_accents(nom).replace("-", "").replace(" ", "")
    if slug not in PROCESSUS:
        raise ValueError("application non autorisee : " + str(nom))
    arretes = []
    for exe in PROCESSUS[slug]:
        r = subprocess.run(["taskkill", "/IM", exe], capture_output=True, text=True, timeout=20, creationflags=SANS_FENETRE)
        if r.returncode == 0:
            arretes.append(exe)
    if not arretes:
        raise RuntimeError("application ouverte introuvable : " + slug)
    return "fermeture demandee : " + ", ".join(arretes)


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


_HTTPS = {"transport": "python", "diagnostic": False, "ctx": None}


def _date_certificat(texte):
    try:
        return datetime.fromtimestamp(ssl.cert_time_to_seconds(texte), timezone.utc)
    except Exception:  # noqa: BLE001 - date illisible : on continue sans elle
        return None


def _lire_certificat_site():
    """Certificat presente par le site, lu sans verification (dates seulement)."""
    try:
        adresse = urllib.parse.urlparse(SITE)
        hote = adresse.hostname or ""
        port = adresse.port or 443
        if not hote:
            return {}
        ctx = ssl._create_unverified_context()
        with socket.create_connection((hote, port), timeout=8) as brut:
            with ctx.wrap_socket(brut, server_hostname=hote) as ss:
                der = ss.getpeercert(binary_form=True)
        pem = ssl.DER_cert_to_PEM_cert(der)
        fd, chemin = tempfile.mkstemp(suffix=".pem")
        try:
            with os.fdopen(fd, "w", encoding="ascii") as f:
                f.write(pem)
            return ssl._ssl._test_decode_cert(chemin)
        finally:
            try:
                os.unlink(chemin)
            except OSError:
                pass
    except Exception:  # noqa: BLE001 - diagnostic seulement
        return {}


def _expliquer_ssl(erreur):
    """Dit une seule fois pourquoi Python refuse le certificat du site."""
    if _HTTPS["diagnostic"]:
        return
    _HTTPS["diagnostic"] = True
    print("HTTPS refuse par Python : " + str(erreur)[:140])
    infos = _lire_certificat_site()
    maintenant = datetime.now(timezone.utc)
    if infos:
        debut = _date_certificat(infos.get("notBefore"))
        fin = _date_certificat(infos.get("notAfter"))
        if debut and fin:
            emetteur = dict(x[0] for x in (infos.get("issuer") or ())).get("organizationName") or ""
            print("  Certificat du site valide du " + debut.strftime("%d/%m/%Y") + " au "
                  + fin.strftime("%d/%m/%Y") + " (" + (emetteur or "emetteur inconnu") + ")"
                  + " ; date du PC : " + maintenant.strftime("%d/%m/%Y") + ".")
            if maintenant < debut or maintenant > fin:
                print("  La date du PC ne correspond pas au certificat : verifie Parametres Windows >")
                print("  Heure et langue > Date et heure. Si la date est juste, un antivirus inspecte peut-etre le HTTPS.")
                return
    print("  Python ne reconnait pas le certificat du site : essai avec la connexion securisee de Windows.")


def _erreur_certificat(e):
    raison = getattr(e, "reason", e)
    classe = getattr(ssl, "SSLCertVerificationError", ())
    return isinstance(raison, classe) or "CERTIFICATE_VERIFY_FAILED" in str(e)


def _curl_du_systeme():
    """curl.exe livre avec Windows 10/11 : il verifie le certificat avec Windows."""
    if os.name != "nt":
        return ""
    chemin = Path(os.environ.get("SystemRoot", r"C:\Windows")) / "System32" / "curl.exe"
    return str(chemin) if chemin.exists() else ""


def _powershell_du_systeme():
    if os.name != "nt":
        return ""
    trouve = shutil.which("powershell.exe") or shutil.which("powershell")
    if trouve:
        return trouve
    racine = Path(os.environ.get("SystemRoot", r"C:\Windows"))
    chemin = racine / "System32" / "WindowsPowerShell" / "v1.0" / "powershell.exe"
    return str(chemin) if chemin.exists() else ""


def _curl_requete(exe, methode, url, corps, entetes, timeout):
    """Requete via curl.exe ; le jeton passe par un fichier d'options, pas par la ligne de commande."""
    dossier = tempfile.mkdtemp(prefix="jarvis-curl-")
    try:
        options = Path(dossier) / "options.txt"
        lignes = ["header = " + json.dumps(str(k) + ": " + str(v), ensure_ascii=False) for k, v in entetes.items()]
        options.write_text("\n".join(lignes) + "\n", encoding="utf-8")
        args = [exe, "-sS", "-L", "--max-time", str(int(timeout)), "-X", methode, "-K", str(options)]
        if corps is not None:
            source = Path(dossier) / "corps.bin"
            source.write_bytes(corps)
            args += ["--data-binary", "@" + str(source)]
        sortie = Path(dossier) / "sortie.bin"
        args += ["-o", str(sortie), "-w", "%{http_code}", url]
        r = subprocess.run(args, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                           timeout=timeout + 10, creationflags=SANS_FENETRE)
        code = (r.stdout or b"").decode("ascii", "ignore").strip()
        code = int(code) if code.isdigit() else 0
        if code == 0:
            detail = (r.stderr or b"").decode("utf-8", "replace").replace("\r", " ").replace("\n", " ").strip()
            raise urllib.error.URLError("curl : " + (detail[:160] or "connexion impossible"))
        if code >= 400:
            raise urllib.error.HTTPError(url, code, "HTTP " + str(code), {}, None)
        return sortie.read_bytes() if sortie.exists() else b""
    except (urllib.error.HTTPError, urllib.error.URLError):
        raise
    except subprocess.TimeoutExpired:
        raise urllib.error.URLError("curl : delai depasse")
    except OSError as e:
        raise urllib.error.URLError("curl : " + str(e)[:120])
    finally:
        shutil.rmtree(dossier, ignore_errors=True)


def _powershell_requete(exe, methode, url, corps, entetes, timeout):
    """Requete via Invoke-WebRequest (PowerShell 5.1) : verification TLS de Windows."""
    dossier = tempfile.mkdtemp(prefix="jarvis-ps-")
    try:
        sortie = Path(dossier) / "sortie.bin"
        code_fichier = Path(dossier) / "code.txt"
        source = Path(dossier) / "corps.bin"
        if corps is not None:
            source.write_bytes(corps)

        def b64(texte):
            return base64.b64encode(str(texte).encode("utf-8")).decode("ascii")

        methode = str(methode).upper()
        if methode not in ("GET", "POST", "PUT", "DELETE"):
            methode = "GET"
        restants = dict(entetes or {})
        agent_ua = str(restants.pop("User-Agent", "") or "")
        type_contenu = str(restants.pop("Content-Type", "") or "")
        script = (
            "$ErrorActionPreference='Stop'; $ProgressPreference='SilentlyContinue';"
            "try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch {};"
            "$url=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" + b64(url) + "'));"
            "$sortie=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" + b64(sortie) + "'));"
            "$code=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" + b64(code_fichier) + "'));"
            "$src=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" + b64(source) + "'));"
            "$ct=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" + b64(type_contenu) + "'));"
            "$ua=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" + b64(agent_ua) + "'));"
            "$h=@{};"
            "$json=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('"
            + b64(json.dumps({str(k): str(v) for k, v in restants.items()})) + "')) | ConvertFrom-Json;"
            "foreach ($prop in $json.PSObject.Properties) { $h[$prop.Name] = [string]$prop.Value };"
            "$params=@{UseBasicParsing=$true; Method='" + methode + "'; Uri=$url; TimeoutSec=" + str(int(timeout))
            + "; OutFile=$sortie};"
            "if ($h.Count -gt 0) { $params['Headers']=$h };"
            "if ($ct) { $params['ContentType']=$ct };"
            "if ($ua) { $params['UserAgent']=$ua };"
            "if (Test-Path -LiteralPath $src) { $params['InFile']=$src };"
            "try { $rep=Invoke-WebRequest @params; $st=200; if ($rep -and $rep.StatusCode) { $st=[int]$rep.StatusCode };"
            " [IO.File]::WriteAllText($code, [string]$st) }"
            "catch { $r=$_.Exception.Response; if ($r -and $r.StatusCode) { [IO.File]::WriteAllText($code, [string][int]$r.StatusCode) }"
            " else { [Console]::Error.Write($_.Exception.Message) } }"
        )
        r = subprocess.run([exe, "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script],
                           stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                           timeout=timeout + 15, creationflags=SANS_FENETRE)
        code = 0
        try:
            code = int(code_fichier.read_text(encoding="ascii", errors="ignore").strip())
        except (OSError, ValueError):
            code = 0
        if code == 0:
            detail = (r.stderr or b"").decode("utf-8", "replace").replace("\r", " ").replace("\n", " ").strip()
            raise urllib.error.URLError("PowerShell : " + (detail[:160] or "connexion impossible"))
        if code >= 400:
            raise urllib.error.HTTPError(url, code, "HTTP " + str(code), {}, None)
        return sortie.read_bytes() if sortie.exists() else b""
    except (urllib.error.HTTPError, urllib.error.URLError):
        raise
    except subprocess.TimeoutExpired:
        raise urllib.error.URLError("PowerShell : delai depasse")
    except OSError as e:
        raise urllib.error.URLError("PowerShell : " + str(e)[:120])
    finally:
        shutil.rmtree(dossier, ignore_errors=True)


def _requete(methode, url, corps=None, entetes=None, timeout=45):
    """Requete vers JARVIS ; si Python refuse le certificat, passe par Windows."""
    entetes = dict(entetes or {})

    def envoyer_python(ctx=None):
        req = urllib.request.Request(url, data=corps, method=methode)
        for k, v in entetes.items():
            req.add_header(k, v)
        with urllib.request.urlopen(req, timeout=timeout, context=ctx) as r:
            return r.read()

    if _HTTPS["transport"] == "python":
        try:
            return envoyer_python(_HTTPS["ctx"])
        except urllib.error.HTTPError:
            raise
        except OSError as e:
            if not _erreur_certificat(e):
                raise
            if _HTTPS["ctx"] is None:
                _expliquer_ssl(e)
                try:
                    import certifi
                    ctx = ssl.create_default_context(cafile=certifi.where())
                    reponse = envoyer_python(ctx)
                    _HTTPS["ctx"] = ctx
                    return reponse
                except urllib.error.HTTPError:
                    raise
                except Exception:  # noqa: BLE001 - on essaie le transport Windows
                    pass
            if _curl_du_systeme():
                _HTTPS["transport"] = "curl"
                print("Connexion securisee via curl de Windows.")
            elif _powershell_du_systeme():
                _HTTPS["transport"] = "powershell"
                print("Connexion securisee via PowerShell de Windows.")
            else:
                raise
    if _HTTPS["transport"] == "curl":
        try:
            curl = _curl_du_systeme()
            if not curl:
                raise urllib.error.URLError("curl introuvable")
            return _curl_requete(curl, methode, url, corps, entetes, timeout)
        except urllib.error.HTTPError:
            raise
        except (urllib.error.URLError, OSError):
            powershell = _powershell_du_systeme()
            if not powershell:
                raise
            _HTTPS["transport"] = "powershell"
            print("Connexion securisee via PowerShell de Windows.")
    return _powershell_requete(_powershell_du_systeme(), methode, url, corps, entetes, timeout)


def appel(methode, chemin, corps=None):
    data = None if corps is None else json.dumps(corps).encode("utf-8")
    brut = _requete(methode, SITE + chemin, data, {"X-Token": CLE, "Content-Type": "application/json"}, 45)
    return json.loads(brut.decode("utf-8"))


def envoyer_fichier(chemin):
    mime = mimetypes.guess_type(str(chemin))[0] or "application/octet-stream"
    octets = chemin.read_bytes()
    if len(octets) > 8 * 1024 * 1024:
        raise ValueError("fichier trop lourd (8 Mo max)")
    url = SITE + "/capture?type=photo&source=pc&nom=" + urllib.parse.quote(chemin.name)
    brut = _requete("POST", url, octets, {"X-Token": CLE, "Content-Type": mime}, 90)
    return json.loads(brut.decode("utf-8"))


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
    exe = shutil.which("powershell") or shutil.which("powershell.exe") or "powershell"
    subprocess.run([exe, "-NoProfile", "-Command", script], check=True, capture_output=True, creationflags=SANS_FENETRE)
    return str(fichier)


class CDPErreur(RuntimeError):
    """Erreur du navigateur pilote (Chrome DevTools Protocol)."""


_LOCAL = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def _cdp_texte(chemin, methode="GET", timeout=5):
    req = urllib.request.Request("http://127.0.0.1:" + str(PORT_CDP) + chemin, method=methode)
    with _LOCAL.open(req, timeout=timeout) as r:
        return r.read().decode("utf-8", errors="replace")


def _cdp_http(chemin, methode="GET", timeout=5):
    brut = _cdp_texte(chemin, methode, timeout)
    return json.loads(brut) if brut.strip() else None


class CDP:
    """Client WebSocket minimal pour le protocole DevTools (bibliotheque standard)."""

    def __init__(self, url, timeout=20):
        u = urllib.parse.urlparse(str(url or ""))
        if u.scheme != "ws" or not u.hostname:
            raise CDPErreur("adresse CDP invalide")
        port = u.port or 80
        self.sock = socket.create_connection((u.hostname, port), timeout=timeout)
        self.sock.settimeout(timeout)
        self.timeout = timeout
        self.tampon = b""
        self.numero = 0
        self.evenements = []
        cle = base64.b64encode(os.urandom(16)).decode("ascii")
        chemin = u.path + (("?" + u.query) if u.query else "")
        requete = ("GET " + chemin + " HTTP/1.1\r\nHost: " + u.hostname + ":" + str(port)
                   + "\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: " + cle
                   + "\r\nSec-WebSocket-Version: 13\r\n\r\n")
        self.sock.sendall(requete.encode("ascii"))
        entete = b""
        while b"\r\n\r\n" not in entete:
            morceau = self.sock.recv(4096)
            if not morceau:
                raise CDPErreur("connexion CDP fermee")
            entete += morceau
        tete, self.tampon = entete.split(b"\r\n\r\n", 1)
        lignes = tete.decode("latin-1").split("\r\n")
        if " 101 " not in (lignes[0] + " "):
            raise CDPErreur("connexion CDP refusee : " + lignes[0][:80])
        attendu = base64.b64encode(hashlib.sha1(
            (cle + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").encode("ascii")).digest()).decode("ascii")
        if attendu.lower() not in tete.decode("latin-1").lower():
            raise CDPErreur("reponse WebSocket invalide")

    def _lire(self, n):
        while len(self.tampon) < n:
            morceau = self.sock.recv(max(4096, n - len(self.tampon)))
            if not morceau:
                raise CDPErreur("connexion CDP fermee")
            self.tampon += morceau
        sortie, self.tampon = self.tampon[:n], self.tampon[n:]
        return sortie

    def _envoyer_trame(self, opcode, charge):
        tete = bytes([0x80 | opcode])
        n = len(charge)
        if n < 126:
            tete += bytes([0x80 | n])
        elif n < 65536:
            tete += bytes([0x80 | 126]) + n.to_bytes(2, "big")
        else:
            tete += bytes([0x80 | 127]) + n.to_bytes(8, "big")
        masque = os.urandom(4)
        melange = bytes(b ^ masque[i % 4] for i, b in enumerate(charge))
        self.sock.sendall(tete + masque + melange)

    def _recevoir_texte(self):
        morceaux = []
        while True:
            b0, b1 = self._lire(2)
            fin = bool(b0 & 0x80)
            opcode = b0 & 0x0F
            masque = bool(b1 & 0x80)
            n = b1 & 0x7F
            if n == 126:
                n = int.from_bytes(self._lire(2), "big")
            elif n == 127:
                n = int.from_bytes(self._lire(8), "big")
            if n > 32 * 1024 * 1024:
                raise CDPErreur("message CDP trop grand")
            cle = self._lire(4) if masque else b""
            charge = self._lire(n)
            if masque:
                charge = bytes(b ^ cle[i % 4] for i, b in enumerate(charge))
            if opcode == 0x8:
                raise CDPErreur("connexion CDP fermee")
            if opcode == 0x9:
                self._envoyer_trame(0xA, charge)
                continue
            if opcode == 0xA:
                continue
            if opcode in (0x0, 0x1, 0x2):
                morceaux.append(charge)
                if fin:
                    return b"".join(morceaux).decode("utf-8", errors="replace")

    def appeler(self, methode, params=None):
        self.numero += 1
        numero = self.numero
        charge = json.dumps({"id": numero, "method": methode, "params": params or {}}).encode("utf-8")
        self._envoyer_trame(0x1, charge)
        while True:
            texte = self._recevoir_texte()
            try:
                msg = json.loads(texte)
            except ValueError:
                continue
            if msg.get("id") != numero:
                if "method" in msg:
                    self._garder_evenement(msg)
                continue
            if msg.get("error"):
                err = msg["error"]
                raise CDPErreur(str(err.get("message") if isinstance(err, dict) else err)[:200])
            return msg.get("result") or {}

    def _garder_evenement(self, msg):
        self.evenements.append(msg)
        if len(self.evenements) > 200:
            del self.evenements[:100]

    def vider_evenements(self):
        self.evenements = []

    def evenement(self, noms, timeout=8.0, filtre=None):
        """Attend un evenement CDP (chargement, cycle de vie) sans depasser timeout."""
        noms = set(noms)

        def correspond(msg):
            if msg.get("method") not in noms:
                return False
            if filtre is None:
                return True
            try:
                return bool(filtre(msg.get("method"), msg.get("params") or {}))
            except Exception:  # noqa: BLE001 - un filtre ne doit jamais casser l'attente
                return False

        for ev in list(self.evenements):
            if correspond(ev):
                self.evenements.remove(ev)
                return ev
        fin = time.time() + timeout
        while True:
            reste = fin - time.time()
            if reste <= 0:
                return None
            self.sock.settimeout(max(0.05, min(reste, self.timeout)))
            try:
                texte = self._recevoir_texte()
            except (socket.timeout, TimeoutError, OSError):
                return None
            finally:
                try:
                    self.sock.settimeout(self.timeout)
                except OSError:
                    pass
            try:
                msg = json.loads(texte)
            except ValueError:
                continue
            if "method" not in msg:
                continue
            if correspond(msg):
                return msg
            self._garder_evenement(msg)

    def fermer(self):
        try:
            self._envoyer_trame(0x8, b"")
        except Exception:  # noqa: BLE001 - fermeture best effort
            pass
        try:
            self.sock.close()
        except Exception:  # noqa: BLE001
            pass


_CIBLE = {"id": ""}


def trouver_navigateur():
    """Chemin de Chrome, Edge, Brave ou Chromium sur ce PC (chaine vide si absent)."""
    force = os.environ.get("JARVIS_NAVIGATEUR", "").strip()
    if force and Path(force).exists():
        return force
    if os.name == "nt":
        bases = [os.environ.get("PROGRAMFILES", ""), os.environ.get("PROGRAMFILES(X86)", ""),
                 os.environ.get("LOCALAPPDATA", "")]
        relatifs = [r"Google\Chrome\Application\chrome.exe", r"Microsoft\Edge\Application\msedge.exe",
                    r"BraveSoftware\Brave-Browser\Application\brave.exe", r"Chromium\Application\chrome.exe"]
        for base in bases:
            if not base:
                continue
            for rel in relatifs:
                p = Path(base) / rel
                if p.exists():
                    return str(p)
        for nom in ("chrome", "msedge", "brave", "chromium"):
            trouve = shutil.which(nom)
            if trouve:
                return trouve
        return ""
    for nom in ("chromium", "chromium-browser", "google-chrome", "google-chrome-stable", "brave-browser", "msedge"):
        trouve = shutil.which(nom)
        if trouve:
            return trouve
    return ""


def dossier_profil_navigateur():
    if os.name == "nt":
        base = os.environ.get("LOCALAPPDATA") or str(Path.home() / "AppData" / "Local")
        return Path(base) / "JARVIS" / "navigateur"
    return Path.home() / ".jarvis" / "navigateur"


def _navigateur_repond():
    try:
        v = _cdp_http("/json/version", timeout=1.5)
        return isinstance(v, dict) and bool(v.get("webSocketDebuggerUrl") or v.get("Browser"))
    except Exception:  # noqa: BLE001 - aucun navigateur pilote en cours
        return False


def demarrer_navigateur():
    """Demarre le navigateur pilote (profil JARVIS) s'il ne tourne pas deja."""
    if _navigateur_repond():
        return False
    exe = trouver_navigateur()
    if not exe:
        raise RuntimeError("Chrome ou Edge introuvable sur ce PC")
    profil = dossier_profil_navigateur()
    profil.mkdir(parents=True, exist_ok=True)
    args = [exe, "--remote-debugging-port=" + str(PORT_CDP), "--user-data-dir=" + str(profil),
            "--no-first-run", "--no-default-browser-check", "about:blank"]
    subprocess.Popen(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, stdin=subprocess.DEVNULL)
    for _ in range(48):
        time.sleep(0.25)
        if _navigateur_repond():
            return True
    raise RuntimeError("le navigateur pilote n'a pas demarre (Chrome ou Edge requis)")


def _pages():
    try:
        liste = _cdp_http("/json/list")
    except Exception:  # noqa: BLE001
        return []
    if not isinstance(liste, list):
        return []
    return [t for t in liste if isinstance(t, dict) and t.get("type") == "page" and t.get("id")]


def _nouvelle_cible():
    try:
        t = _cdp_http("/json/new?about:blank", methode="PUT")
    except Exception:  # noqa: BLE001 - anciennes versions : GET
        t = _cdp_http("/json/new?about:blank", methode="GET")
    if isinstance(t, dict) and t.get("id"):
        return t
    raise CDPErreur("impossible d'ouvrir un onglet")


def cible_courante():
    """Onglet pilote : le dernier utilise, sinon un onglet existant, sinon nouveau."""
    pages = _pages()
    for t in pages:
        if t.get("id") == _CIBLE["id"]:
            return t
    for t in pages:
        if str(t.get("url") or "") not in ("about:blank", "chrome://newtab/", "edge://newtab/"):
            _CIBLE["id"] = t["id"]
            return t
    if pages:
        _CIBLE["id"] = pages[0]["id"]
        return pages[0]
    t = _nouvelle_cible()
    _CIBLE["id"] = t["id"]
    return t


def ws_cible(t):
    return t.get("webSocketDebuggerUrl") or ("ws://127.0.0.1:" + str(PORT_CDP) + "/devtools/page/" + str(t.get("id")))


def activer_cible(t):
    try:
        _cdp_texte("/json/activate/" + str(t.get("id") or ""), timeout=3)
    except Exception:  # noqa: BLE001 - mise au premier plan best effort
        pass


def _evaluer(cdp, expression, await_promise=False):
    r = cdp.appeler("Runtime.evaluate", {"expression": expression, "returnByValue": True, "awaitPromise": bool(await_promise)})
    if r.get("exceptionDetails"):
        exc = r["exceptionDetails"]
        desc = (exc.get("exception") or {}).get("description") or exc.get("text") or "erreur JavaScript"
        raise CDPErreur(str(desc)[:200])
    return (r.get("result") or {}).get("value")


def _preparer_page(cdp):
    """Active Page et les evenements de cycle de vie (DOMContentLoaded, load...)."""
    cdp.appeler("Page.enable")
    try:
        cdp.appeler("Page.setLifecycleEventsEnabled", {"enabled": True})
    except CDPErreur:
        pass


def _etat_page(cdp):
    try:
        brut = _evaluer(cdp, "JSON.stringify({etat: document.readyState, url: location.href})")
        d = json.loads(brut or "{}")
        return str(d.get("etat") or ""), str(d.get("url") or "")
    except Exception:  # noqa: BLE001 - page en cours de navigation
        return "", ""


def attendre_page(cdp, max_s=9.0, loader_id="", ancienne_url=""):
    """Attend le nouveau document apres une navigation (jamais l'ancien).

    Page.navigate rend un loaderId : on attend l'evenement DOMContentLoaded de
    ce document-la. Sans loaderId (retour, rafraichissement), on attend un
    evenement de navigation dont l'URL differe de l'ancienne. Repli : on
    surveille readyState et l'URL jusqu'a la fin du delai.
    """
    fin = time.time() + max_s
    if loader_id:
        ev = cdp.evenement(
            ["Page.lifecycleEvent"], timeout=max_s,
            filtre=lambda m, p: p.get("loaderId") == loader_id and p.get("name") in ("DOMContentLoaded", "load"),
        )
        if ev:
            time.sleep(0.25)
            return True
    else:
        ev = cdp.evenement(
            ["Page.frameNavigated", "Page.domContentEventFired", "Page.loadEventFired"], timeout=max_s,
            filtre=lambda m, p: m != "Page.frameNavigated"
            or (not (p.get("frame") or {}).get("parentId")
                and str((p.get("frame") or {}).get("url") or "") != ancienne_url),
        )
        if ev:
            limite = time.time() + 2.0
            while time.time() < limite:
                etat, _ = _etat_page(cdp)
                if etat in ("interactive", "complete"):
                    break
                time.sleep(0.15)
            time.sleep(0.25)
            return True
    while time.time() < fin:
        etat, url = _etat_page(cdp)
        if etat in ("interactive", "complete") and (not ancienne_url or url != ancienne_url):
            time.sleep(0.25)
            return True
        time.sleep(0.2)
    return False


def nav_ouvrir(cible):
    url = str(cible or "").strip()
    if url:
        u = urllib.parse.urlparse(url)
        if u.scheme not in ("http", "https") or not u.netloc:
            raise ValueError("URL http(s) attendue")
    demarrer_navigateur()
    t = cible_courante()
    cdp = CDP(ws_cible(t))
    try:
        cdp.appeler("Page.bringToFront")
        if url:
            _preparer_page(cdp)
            cdp.vider_evenements()
            _, ancienne = _etat_page(cdp)
            r = cdp.appeler("Page.navigate", {"url": url})
            if r.get("errorText"):
                raise CDPErreur("navigation impossible : " + str(r.get("errorText"))[:120])
            attendre_page(cdp, 9.0, str(r.get("loaderId") or ""), ancienne)
            cdp.appeler("Page.bringToFront")
    finally:
        cdp.fermer()
    activer_cible(t)
    if not url:
        titre = str(t.get("title") or "").strip()
        return "navigateur pret" + ((" : " + titre[:100]) if titre else "")
    return "page ouverte : " + url[:200]


def nav_lire(cible=""):
    demarrer_navigateur()
    t = cible_courante()
    cdp = CDP(ws_cible(t))
    try:
        fin = time.time() + 4
        while time.time() < fin:
            try:
                etat = _evaluer(cdp, "document.readyState")
            except CDPErreur:
                etat = ""
            if etat != "loading":
                break
            time.sleep(0.25)
        brut = _evaluer(cdp, "JSON.stringify({titre: document.title || '', url: location.href, texte: ((document.body ? document.body.innerText : '') || '').slice(0, 30000)})")
    finally:
        cdp.fermer()
    try:
        d = json.loads(brut or "{}")
    except ValueError:
        d = {}
    texte = re.sub(r"[ \t]+\n", "\n", str(d.get("texte") or ""))
    texte = re.sub(r"\n{3,}", "\n\n", texte).strip()
    titre = str(d.get("titre") or "").strip()[:160]
    url = str(d.get("url") or "").strip()[:300]
    if not texte and not titre:
        return "page vide (" + url + ")"
    extrait = texte[:4500]
    if len(texte) > len(extrait):
        extrait += "\n[...]"
    return "Titre : " + (titre or "(sans titre)") + "\nURL : " + url + "\nTexte :\n" + (extrait or "(aucun texte visible)")


_JS_CLIQUER = """(() => {
  const cible = %s;
  const net = (s) => String(s || '').replace(/\\s+/g, ' ').trim();
  const cle = (s) => net(s).toLowerCase().normalize('NFD').replace(/[\\u0300-\\u036f]/g, '');
  const voulu = cle(cible);
  if (!voulu) return JSON.stringify({erreur: 'texte du lien ou du bouton manquant'});
  const selecteur = 'a, button, [role="button"], [role="link"], input:not([type="hidden"]), textarea, [contenteditable="true"], summary, label, option, [onclick], [tabindex]';
  const visibles = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    const st = window.getComputedStyle(el);
    return st.visibility !== 'hidden' && st.display !== 'none' && st.opacity !== '0';
  };
  let choix = null;
  const elements = [];
  for (const el of document.querySelectorAll(selecteur)) {
    if (!visibles(el)) continue;
    const textes = [el.innerText, el.value, el.getAttribute('aria-label'), el.getAttribute('title'), el.getAttribute('alt'), el.getAttribute('placeholder')];
    for (const t of textes) {
      const brut = net(t);
      if (brut) elements.push({el: el, t: cle(brut), brut: brut});
    }
  }
  choix = elements.find((x) => x.t === voulu) || elements.find((x) => x.t.indexOf(voulu) >= 0);
  if (!choix && document.body) {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let noeud, vus = 0;
    while ((noeud = walker.nextNode()) && vus < 4000) {
      const brut = net(noeud.nodeValue);
      if (!brut) continue;
      vus++;
      const t = cle(brut);
      if (t.indexOf(voulu) < 0) continue;
      const parent = noeud.parentElement;
      if (!parent) continue;
      const cliquable = parent.closest('a, button, [role="button"], [role="link"], [onclick], label, summary') || parent;
      if (!visibles(cliquable)) continue;
      choix = {el: cliquable, t: t, brut: brut.slice(0, 80)};
      break;
    }
  }
  if (!choix) return JSON.stringify({erreur: 'element introuvable'});
  const el = choix.el;
      el.scrollIntoView({block: 'center', inline: 'center', behavior: 'instant'});
  const r = el.getBoundingClientRect();
  return JSON.stringify({x: r.left + r.width / 2, y: r.top + r.height / 2, texte: choix.brut.slice(0, 80)});
})()"""


def nav_cliquer(cible):
    cible = str(cible or "").strip()
    if not cible:
        raise ValueError("texte du lien ou du bouton attendu")
    demarrer_navigateur()
    t = cible_courante()
    cdp = CDP(ws_cible(t))
    try:
        _preparer_page(cdp)
        cdp.vider_evenements()
        arbre = cdp.appeler("Page.getFrameTree")
        cadre_id = str((((arbre.get("frameTree") or {}).get("frame") or {}).get("id")) or "")
        _, ancienne = _etat_page(cdp)
        brut = _evaluer(cdp, _JS_CLIQUER % json.dumps(cible[:200]))
        try:
            d = json.loads(brut or "{}")
        except ValueError:
            d = {"erreur": "reponse illisible"}
        if d.get("erreur"):
            raise CDPErreur("clic impossible : " + str(d.get("erreur")) + " (« " + cible[:40] + " »)")
        x, y = float(d.get("x")), float(d.get("y"))
        cdp.appeler("Input.dispatchMouseEvent", {"type": "mouseMoved", "x": x, "y": y})
        cdp.appeler("Input.dispatchMouseEvent", {"type": "mousePressed", "x": x, "y": y, "button": "left", "buttons": 1, "clickCount": 1})
        cdp.appeler("Input.dispatchMouseEvent", {"type": "mouseReleased", "x": x, "y": y, "button": "left", "buttons": 0, "clickCount": 1})
        # Si le clic lance une navigation, on attend le nouveau document.
        def meme_cadre(p):
            return not cadre_id or p.get("frameId") == cadre_id

        ev = cdp.evenement(
            ["Page.frameStartedLoading", "Page.lifecycleEvent"], timeout=1.0,
            filtre=lambda m, p: (m == "Page.frameStartedLoading" and meme_cadre(p))
            or (m == "Page.lifecycleEvent" and p.get("name") == "init" and meme_cadre(p)),
        )
        if ev:
            loader = str((ev.get("params") or {}).get("loaderId") or "")
            if not loader:
                init = cdp.evenement(["Page.lifecycleEvent"], timeout=2.0,
                                     filtre=lambda m, p: p.get("name") == "init" and meme_cadre(p))
                loader = str(((init or {}).get("params") or {}).get("loaderId") or "")
            if loader:
                attendre_page(cdp, 9.0, loader, ancienne)
            else:
                time.sleep(0.5)
    finally:
        cdp.fermer()
    return "clic sur « " + str(d.get("texte") or cible)[:80] + " »"


def nav_taper(cible):
    texte = str(cible or "")
    if not texte.strip():
        raise ValueError("texte attendu")
    demarrer_navigateur()
    t = cible_courante()
    cdp = CDP(ws_cible(t))
    try:
        champ = _evaluer(cdp, "(() => { const a = document.activeElement; if (!a) return ''; const tag = a.tagName; if (tag === 'TEXTAREA') return 'zone de texte'; if (a.isContentEditable) return 'zone editable'; if (tag === 'INPUT') { const ty = (a.getAttribute('type') || 'text').toLowerCase(); if (['text','search','email','url','tel','password','number'].indexOf(ty) >= 0) return 'champ ' + ty; } return ''; })()")
        if not champ:
            raise CDPErreur("aucun champ de saisie actif : clique d'abord dans le champ")
        cdp.appeler("Input.insertText", {"text": texte[:2000]})
    finally:
        cdp.fermer()
    return "texte saisi (" + str(len(texte[:2000])) + " caracteres) dans un " + str(champ)


def nav_touche(cible):
    slug = sans_accents(cible).replace("-", "_").replace(" ", "_")
    if slug not in TOUCHES_NAV:
        raise ValueError("touche non autorisee : " + str(cible))
    key, code, vk, txt = TOUCHES_NAV[slug]
    demarrer_navigateur()
    t = cible_courante()
    cdp = CDP(ws_cible(t))
    try:
        params = {"key": key, "code": code, "windowsVirtualKeyCode": vk, "nativeVirtualKeyCode": vk}
        if txt:
            cdp.appeler("Input.dispatchKeyEvent", dict(params, type="keyDown", text=txt))
        else:
            cdp.appeler("Input.dispatchKeyEvent", dict(params, type="rawKeyDown"))
        cdp.appeler("Input.dispatchKeyEvent", dict(params, type="keyUp"))
    finally:
        cdp.fermer()
    return "touche " + slug + " envoyee"


def nav_defiler(cible):
    slug = sans_accents(cible).replace(" ", "_").replace("-", "_")
    if slug not in ("bas", "haut", "page_bas", "page_haut"):
        raise ValueError("sens de defilement inconnu : " + str(cible))
    scripts = {
        "bas": "window.scrollBy(0, Math.round(window.innerHeight * 0.85)); true",
        "haut": "window.scrollBy(0, -Math.round(window.innerHeight * 0.85)); true",
        "page_bas": "window.scrollTo(0, document.documentElement.scrollHeight); true",
        "page_haut": "window.scrollTo(0, 0); true",
    }
    demarrer_navigateur()
    t = cible_courante()
    cdp = CDP(ws_cible(t))
    try:
        _evaluer(cdp, scripts[slug])
    finally:
        cdp.fermer()
    return "page defilee (" + slug.replace("_", " ") + ")"


def nav_onglet(cible):
    slug = sans_accents(cible).replace(" ", "_").replace("-", "_")
    if slug not in ("nouveau", "fermer", "suivant", "precedent", "liste"):
        raise ValueError("action d'onglet inconnue : " + str(cible))
    demarrer_navigateur()
    if slug == "liste":
        pages = _pages()
        if not pages:
            return "aucun onglet ouvert"
        lignes = []
        for i, t in enumerate(pages[:20]):
            marque = " (actif)" if t.get("id") == _CIBLE["id"] else ""
            lignes.append(str(i + 1) + ". " + str(t.get("title") or "(sans titre)")[:80]
                           + " — " + str(t.get("url") or "")[:120] + marque)
        return "Onglets ouverts :\n" + "\n".join(lignes)
    if slug == "nouveau":
        t = _nouvelle_cible()
        _CIBLE["id"] = t.get("id") or ""
        activer_cible(t)
        return "nouvel onglet ouvert"
    pages = _pages()
    if not pages:
        raise CDPErreur("aucun onglet ouvert")
    if slug == "fermer":
        t = cible_courante()
        _cdp_texte("/json/close/" + str(t["id"]), timeout=3)
        _CIBLE["id"] = ""
        reste = [x for x in _pages() if x.get("id") != t.get("id")]
        if reste:
            _CIBLE["id"] = reste[0]["id"]
            activer_cible(reste[0])
        return "onglet ferme"
    actuel = cible_courante()
    ids = [t["id"] for t in pages]
    i = ids.index(actuel["id"]) if actuel["id"] in ids else 0
    j = (i + (1 if slug == "suivant" else -1)) % len(pages)
    nouveau = pages[j]
    _CIBLE["id"] = nouveau["id"]
    activer_cible(nouveau)
    return "onglet actif : " + str(nouveau.get("title") or nouveau.get("url") or "")[:100]


def nav_retour(cible=""):
    demarrer_navigateur()
    t = cible_courante()
    cdp = CDP(ws_cible(t))
    try:
        _preparer_page(cdp)
        h = cdp.appeler("Page.getNavigationHistory")
        entrees = h.get("entries") or []
        i = int(h.get("currentIndex") or 0)
        if i <= 0 or not entrees:
            return "aucune page precedente"
        cdp.vider_evenements()
        cdp.appeler("Page.navigateToHistoryEntry", {"entryId": entrees[i - 1]["id"]})
        attendre_page(cdp, 8.0, "", str(entrees[i].get("url") or ""))
    finally:
        cdp.fermer()
    return "page precedente ouverte"


def nav_rafraichir(cible=""):
    demarrer_navigateur()
    t = cible_courante()
    cdp = CDP(ws_cible(t))
    try:
        _preparer_page(cdp)
        cdp.vider_evenements()
        cdp.appeler("Page.reload")
        attendre_page(cdp, 8.0, "", "")
    finally:
        cdp.fermer()
    return "page rechargee"


def nav_capture(cible=""):
    demarrer_navigateur()
    t = cible_courante()
    cdp = CDP(ws_cible(t))
    try:
        r = cdp.appeler("Page.captureScreenshot", {"format": "png"})
    finally:
        cdp.fermer()
    data = str(r.get("data") or "")
    if not data:
        raise CDPErreur("capture vide")
    dossier = Path(os.environ.get("USERPROFILE", str(Path.home()))) / "Pictures" / "JARVIS"
    dossier.mkdir(parents=True, exist_ok=True)
    fichier = dossier / ("navigateur-" + datetime.now().strftime("%Y%m%d-%H%M%S") + ".png")
    fichier.write_bytes(base64.b64decode(data))
    return str(fichier)


def executer(action, cible):
    if action == "nav_ouvrir":
        return nav_ouvrir(cible)
    if action == "nav_lire":
        return nav_lire(cible)
    if action == "nav_cliquer":
        return nav_cliquer(cible)
    if action == "nav_taper":
        return nav_taper(cible)
    if action == "nav_touche":
        return nav_touche(cible)
    if action == "nav_defiler":
        return nav_defiler(cible)
    if action == "nav_onglet":
        return nav_onglet(cible)
    if action == "nav_retour":
        return nav_retour(cible)
    if action == "nav_rafraichir":
        return nav_rafraichir(cible)
    if action == "nav_capture":
        return nav_capture(cible)
    if action == "ouvrir_url":
        return ouvrir_url(cible)
    if action == "ouvrir_dossier":
        return ouvrir_dossier(cible)
    if action == "ouvrir_app":
        return ouvrir_application(cible)
    if action == "capture_ecran":
        return capture_ecran()
    if action in TOUCHES_MEDIA:
        return touche_media(action)
    if action == "taper_texte":
        return taper_texte(cible)
    if action == "copier_texte":
        if not str(cible or ""):
            raise ValueError("texte vide")
        return ecrire_presse_papier(cible)
    if action == "lire_presse_papier":
        contenu = lire_presse_papier()
        if not str(contenu or "").strip():
            raise ValueError("presse-papiers vide")
        return str(contenu)[:6000]
    if action == "claude_question":
        return claude_question(cible)
    if action == "raccourci":
        slug = sans_accents(cible).replace("-", "_").replace(" ", "_")
        if slug not in RACCOURCIS:
            raise ValueError("raccourci non autorise : " + str(cible))
        envoyer_combinaison(RACCOURCIS[slug])
        return "raccourci envoye"
    if action == "fermer_app":
        return fermer_application(cible)
    if action == "verrouiller":
        subprocess.run(["rundll32.exe", "user32.dll,LockWorkStation"], check=True)
        return "verrouille"
    if action == "eteindre":
        subprocess.run(["shutdown", "/s", "/t", "60"], check=True)
        return "extinction dans 60 secondes (shutdown /a pour annuler)"
    if action == "redemarrer":
        subprocess.run(["shutdown", "/r", "/t", "60"], check=True)
        return "redemarrage dans 60 secondes (shutdown /a pour annuler)"
    if action == "annuler_extinction":
        subprocess.run(["shutdown", "/a"], check=True)
        return "extinction annulee"
    raise ValueError("action non autorisee : " + str(action))


def une_passe():
    fait = False
    r = appel("GET", "/actions-pc")
    if not r.get("vide"):
        identifiant = r.get("id")
        action, cible = r.get("action", ""), r.get("cible", "")
        heure = datetime.now().strftime("%H:%M:%S")
        print("[" + heure + "] " + action + (" " + str(cible)[:120] if cible else ""))
        try:
            resultat = executer(action, cible)
            appel("POST", "/actions-pc", {"id": identifiant, "ok": True, "resultat": str(resultat)[:6000]})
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


def version_du_texte(texte):
    m = re.search(r'^AGENT_PC_VERSION\s*=\s*["\'](\d+)["\']', str(texte or ""), re.M)
    return int(m.group(1)) if m else 0


def verifier_maj():
    """Installe la derniere version servie par JARVIS si elle est plus recente.

    Ne bloque jamais le demarrage : une panne reseau ou un fichier refuse
    laisse l'agent actuel tel quel.
    """
    if not SITE or not CLE:
        return False
    try:
        brut = _requete(
            "GET", SITE + "/agent-pc.py", None,
            {"X-Token": CLE, "User-Agent": "Jarvis-Agent-PC/" + AGENT_PC_VERSION}, 8,
        )
        texte = brut.decode("utf-8", errors="replace")
        distante = version_du_texte(texte)
        if distante <= int(AGENT_PC_VERSION):
            return False
        compile(texte, "agent_pc.py", "exec")
        if "def executer(" not in texte or "def verifier_maj(" not in texte:
            return False
        cible = Path(__file__).resolve()
        try:
            (cible.parent / (cible.name + ".precedent")).write_text(
                cible.read_text(encoding="utf-8", errors="ignore"), encoding="utf-8")
        except OSError:
            pass
        tmp = cible.with_name(cible.name + ".maj.tmp")
        tmp.write_text(texte, encoding="utf-8")
        tmp.replace(cible)
        print("Agent PC mis a jour : version " + str(distante) + ".")
        return True
    except Exception as e:  # noqa: BLE001 - mise a jour best effort
        print("Mise a jour ignoree : " + type(e).__name__ + " : " + str(e)[:120])
        return False


def relancer():
    try:
        subprocess.Popen([sys.executable, str(Path(__file__).resolve())] + sys.argv[1:], close_fds=True)
    except Exception:  # noqa: BLE001 - l'ancien processus continue si le relais echoue
        pass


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
    try:
        pause_fixe = float(os.environ.get("JARVIS_PAUSE", "0") or 0) or None
    except ValueError:
        pause_fixe = None
    inbox = dossier_inbox()
    print("Agent PC de JARVIS v" + AGENT_PC_VERSION + " -> " + SITE)
    print("Dossier surveille -> " + str(inbox))
    print("Ctrl+C pour arreter." if boucle else "Une seule verification.")
    if verifier_maj():
        if boucle:
            relancer()
        return 0
    dernier_travail = 0.0
    derniere_maj = time.time()
    try:
        while True:
            try:
                fait = une_passe()
                maintenant = time.time()
                if fait:
                    dernier_travail = maintenant
                if maintenant - derniere_maj > 6 * 3600:
                    derniere_maj = maintenant
                    if verifier_maj():
                        relancer()
                        return 0
                if not boucle:
                    return 0
                if pause_fixe:
                    delai = pause_fixe
                elif maintenant - dernier_travail < 30:
                    delai = PAUSE_ACTIF
                else:
                    delai = PAUSE_REPOS
                time.sleep(delai)
            except urllib.error.HTTPError as e:
                print("Le serveur a refuse (" + str(e.code) + "). Verifie JARVIS_CLE.")
                if not boucle:
                    return 1
                time.sleep(5)
            except Exception as e:  # noqa: BLE001
                print("Reseau indisponible : " + str(e)[:160])
                if not boucle:
                    return 1
                time.sleep(5)
    except KeyboardInterrupt:
        print("\nArrete.")
        return 0


if __name__ == "__main__":
    sys.exit(principal())
