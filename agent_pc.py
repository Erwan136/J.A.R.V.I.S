#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Agent PC de JARVIS : vient chercher les actions que JARVIS a proposees et les
execute sur CET ordinateur, puis raconte ce qui s'est passe.

    python agent_pc.py            (une fois)
    python agent_pc.py --boucle   (tourne en continu, une verification toutes les 20 s)

La cle se met dans .env a cote de ce fichier :
    JARVIS_CLE=ta-cle-deja-utilisee   (ou SYNC_KEY=..., rien a refaire)
    JARVIS_SITE=https://jarvis-de-poche-trhitj-preview.freebuff.site

Seules les actions de la liste blanche sont executees. Rien d'autre ne passe.
"""
import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime
from pathlib import Path

ICI = Path(__file__).resolve().parent
SITE = os.environ.get("JARVIS_SITE", "https://jarvis-de-poche-trhitj-preview.freebuff.site").rstrip("/")
CLE = os.environ.get("JARVIS_CLE", "")
PAUSE = int(os.environ.get("JARVIS_PAUSE", "20"))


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
    if not CLE:
        for nom in ("memo_sync_key.txt", "cle_jarvis.txt"):
            f = ICI / nom
            try:
                CLE = f.read_text(encoding="utf-8").strip()
            except OSError:
                CLE = ""
            if CLE:
                break


def appel(methode, chemin, corps=None):
    data = None if corps is None else json.dumps(corps).encode("utf-8")
    req = urllib.request.Request(SITE + chemin, data=data, method=methode)
    req.add_header("X-Token", CLE)
    req.add_header("Content-Type", "application/json")
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read().decode("utf-8"))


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
    if action == "capture_ecran":
        return capture_ecran()
    if action == "verrouiller":
        subprocess.run(["rundll32.exe", "user32.dll,LockWorkStation"], check=True)
        return "verrouillé"
    if action == "eteindre":
        subprocess.run(["shutdown", "/s", "/t", "60"], check=True)
        return "extinction dans 60 secondes (shutdown /a pour annuler)"
    if action == "annuler_extinction":
        subprocess.run(["shutdown", "/a"], check=True)
        return "extinction annulée"
    raise ValueError("action non autorisee : " + action)


def une_passe():
    r = appel("GET", "/actions-pc")
    if r.get("vide"):
        return False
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
    return True


def principal():
    if os.name != "nt":
        print("Cet agent ne fonctionne que sur Windows.")
        return 1
    charger_env()
    if not CLE:
        print("Cle manquante : mets JARVIS_CLE=... dans .env a cote de agent_pc.py")
        return 1
    boucle = "--boucle" in sys.argv
    print("Agent PC de JARVIS -> " + SITE)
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
