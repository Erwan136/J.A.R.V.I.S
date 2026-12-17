#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Agent Skydive de JARVIS : JARVIS voit l'ecran et pilote ce PC.

    python skydive_pc.py            (tourne en continu, Ctrl+C pour arreter)

A garder dans le meme dossier que agent_pc.py (qui fournit le .env, la cle et
les actions autorisees ouvrir_app / ouvrir_url / ouvrir_dossier).

Ce que fait l'agent :
  1. il capture l'ecran en continu (avec une grille fine tous les 10 %) et
     l'envoie a JARVIS quand Skydive a besoin de regarder ;
  2. il execute les actions decidees par JARVIS : clics, glisser, defilement,
     texte, touches, raccourcis, ouverture d'applications, annotations ;
  3. il affiche sur l'ecran un calque transparent (texte de JARVIS, cercles,
     rectangles, fleches) qui ne bloque jamais la souris ;
  4. Monsieur garde toujours la main : bouger sa souris met en pause, deux
     appuis sur Echap (ou le bouton Arreter de JARVIS) stoppent tout.

Aucune image n'est gardee par JARVIS apres la fin de la session. Seules les
actions de la liste blanche ci-dessous sont executees. Rien d'autre ne passe.
L'agent se met a jour tout seul quand une version plus recente est servie.
"""
import base64
import ctypes
import json
import os
import queue
import re
import shutil
import subprocess
import sys
import textwrap
import threading
import time
import urllib.error
from datetime import datetime
from pathlib import Path

SKYDIVE_VERSION = "1"

ICI = Path(__file__).resolve().parent
SITE_DEFAUT = "https://jarvis-de-poche.erwanprevost9.workers.dev"
SITE = SITE_DEFAUT
CLE = ""

PAUSE_REPOS = 0.9
SANS_FENETRE = getattr(subprocess, "CREATE_NO_WINDOW", 0)
LARGEUR_MAX = 1280
QUALITE_JPEG = 58
MAGIC = "#010203"

AGENT_PC = None


def log(dire):
    print("[" + datetime.now().strftime("%H:%M:%S") + "] " + str(dire), flush=True)


def charger_agent_pc():
    """Reprend la cle, le site et les actions autorisees de agent_pc.py."""
    global AGENT_PC, SITE, CLE
    if AGENT_PC is None:
        import agent_pc as m  # noqa: PLC0415 - import tardif : l'agent PC est a cote
        m.charger_env()
        AGENT_PC = m
    SITE = (getattr(AGENT_PC, "SITE", "") or SITE_DEFAUT).rstrip("/")
    CLE = (getattr(AGENT_PC, "CLE", "") or os.environ.get("JARVIS_CLE", "") or "").strip()
    return AGENT_PC


def post(chemin, corps, timeout=55):
    ap = AGENT_PC or charger_agent_pc()
    if not CLE:
        raise RuntimeError("cle manquante (JARVIS_CLE dans .env)")
    data = json.dumps(corps or {}).encode("utf-8")
    brut = ap._requete("POST", SITE + chemin, data,
                       {"X-Token": CLE, "Content-Type": "application/json"}, timeout)
    return json.loads(brut.decode("utf-8"))


# ---------------------------------------------------------------------------
#  Outils purs (testables sans Windows)
# ---------------------------------------------------------------------------

def analyser_ligne_capture(ligne):
    """Lit une ligne du flux PowerShell : ('dim', W, H, w, h), ('frame', b64) ou None."""
    s = str(ligne or "").strip()
    if s.startswith("DIM "):
        m = re.match(r"^DIM (\d+) (\d+) (\d+) (\d+)$", s)
        if m:
            return ("dim",) + tuple(int(x) for x in m.groups())
        return None
    if s.startswith("F ") and len(s) > 64:
        return ("frame", s[2:].strip())
    return None


VK = {
    "entree": 0x0D, "tabulation": 0x09, "echap": 0x1B, "retour": 0x08, "supprimer": 0x2E,
    "bas": 0x28, "haut": 0x26, "gauche": 0x25, "droite": 0x27,
    "page_bas": 0x22, "page_haut": 0x21, "debut": 0x24, "fin": 0x23, "espace": 0x20,
    "f1": 0x70, "f2": 0x71, "f3": 0x72, "f4": 0x73, "f5": 0x74, "f6": 0x75,
    "f7": 0x76, "f8": 0x77, "f9": 0x78, "f10": 0x79, "f11": 0x7A, "f12": 0x7B,
}
ETENDUES = {"supprimer", "bas", "haut", "gauche", "droite", "page_bas", "page_haut", "debut", "fin"}
MODS_VK = {"ctrl": 0x11, "alt": 0x12, "shift": 0x10, "win": 0x5B}
VK_LETTRE = {}
for _i in range(26):
    VK_LETTRE[chr(97 + _i)] = 0x41 + _i
for _d in range(10):
    VK_LETTRE[str(_d)] = 0x30 + _d
ALIAS_MODS = {"controle": "ctrl", "control": "ctrl", "maj": "shift", "option": "alt", "windows": "win"}
ALIAS_TOUCHES = {"tab": "tabulation", "enter": "entree", "esc": "echap", "escape": "echap",
                 "delete": "supprimer", "del": "supprimer", "backspace": "retour", "space": "espace",
                 "down": "bas", "up": "haut", "left": "gauche", "right": "droite", "home": "debut",
                 "end": "fin", "pageup": "page_haut", "pagedown": "page_bas"}
INTERDITS = {"win+r", "win+x", "win+i", "win+l", "ctrl+shift+echap", "ctrl+alt+supprimer", "ctrl+alt+delete"}


def touches_raccourci(nom):
    """Liste [(vk, etendu), ...] : modificateurs puis touche principale."""
    morceaux = [m.strip().lower() for m in str(nom or "").split("+") if m.strip()]
    if not morceaux:
        raise ValueError("raccourci vide")
    mods = []
    touche = None
    for m in morceaux:
        m = ALIAS_MODS.get(m, m)
        m = ALIAS_TOUCHES.get(m, m)
        if m in MODS_VK:
            if m not in mods:
                mods.append(m)
        elif touche is None:
            if len(m) == 1 and m in VK_LETTRE:
                touche = (VK_LETTRE[m], False)
            elif m in VK:
                touche = (VK[m], m in ETENDUES)
            else:
                raise ValueError("touche inconnue : " + m)
        else:
            raise ValueError("raccourci invalide")
    if touche is None:
        raise ValueError("touche manquante")
    liste = [(MODS_VK[m], False) for m in mods] + [touche]
    noms = mods + [k for k, v in VK.items() if v == touche[0]] + [k for k, v in VK_LETTRE.items() if v == touche[0]]
    cle = "+".join(mods + [noms[-1] if noms else ""])
    if cle in INTERDITS:
        raise ValueError("raccourci interdit : " + cle)
    return liste


def version_du_texte(texte):
    m = re.search(r'^SKYDIVE_VERSION\s*=\s*["\'](\d+)["\']', str(texte or ""), re.M)
    return int(m.group(1)) if m else 0


def nombre(v, defaut=0.0):
    try:
        return float(v)
    except (TypeError, ValueError):
        return defaut


def formater_action(action):
    if not isinstance(action, dict):
        return "action inconnue"
    genre = str(action.get("type") or "?")
    if genre == "clic":
        return "clic " + str(action.get("bouton") or "gauche") + " (" + str(action.get("x")) + "," + str(action.get("y")) + ")"
    if genre == "taper":
        return "taper " + str(action.get("texte") or "")[:40].replace("\n", " ")
    return genre + " " + str(action.get("nom") or "")


# ---------------------------------------------------------------------------
#  Windows : ecran, souris, clavier
# ---------------------------------------------------------------------------

def ecran_virtuel():
    u = ctypes.windll.user32
    vx = int(u.GetSystemMetrics(76))
    vy = int(u.GetSystemMetrics(77))
    vw = int(u.GetSystemMetrics(78))
    vh = int(u.GetSystemMetrics(79))
    if vw <= 0 or vh <= 0:
        vx, vy = 0, 0
        vw = int(u.GetSystemMetrics(0)) or 1920
        vh = int(u.GetSystemMetrics(1)) or 1080
    return vx, vy, vw, vh


SCRIPT_CAPTURE = r"""
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class SkydiveDpi { [DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); }
"@
[SkydiveDpi]::SetProcessDPIAware() | Out-Null
$vs = [System.Windows.Forms.SystemInformation]::VirtualScreen
$W = [int]$vs.Width
$H = [int]$vs.Height
$max = __LARGEUR__
$ratio = [Math]::Min(1.0, [double]$max / [double]$W)
$w = [int][Math]::Max(1, [Math]::Round($W * $ratio))
$h = [int][Math]::Max(1, [Math]::Round($H * $ratio))
$plein = New-Object System.Drawing.Bitmap $W, $H
$gp = [System.Drawing.Graphics]::FromImage($plein)
$bmp = New-Object System.Drawing.Bitmap $w, $h
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBilinear
$codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' } | Select-Object -First 1
$params = New-Object System.Drawing.Imaging.EncoderParameters 1
$params.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality, [long]__QUALITE__)
$font = New-Object System.Drawing.Font "Segoe UI", ([single]11)
$brush = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(200, 255, 235, 190))
$pen = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(85, 255, 255, 255)), ([single]1)
[Console]::Out.WriteLine("DIM $W $H $w $h")
[Console]::Out.Flush()
while ($true) {
  try {
    $gp.CopyFromScreen($vs.Location, [System.Drawing.Point]::Empty, $vs.Size)
    $g.DrawImage($plein, 0, 0, $w, $h)
    for ($i = 1; $i -lt 10; $i++) {
      $x = [int]($w * $i / 10)
      $y = [int]($h * $i / 10)
      $g.DrawLine($pen, [single]$x, [single]0, [single]$x, [single]$h)
      $g.DrawLine($pen, [single]0, [single]$y, [single]$w, [single]$y)
      $g.DrawString([string]($i * 100), $font, $brush, [single]($x + 3), [single]3)
      $g.DrawString([string]($i * 100), $font, $brush, [single]3, [single]($y + 3))
    }
    $ms = New-Object System.IO.MemoryStream
    $bmp.Save($ms, $codec, $params)
    $b64 = [Convert]::ToBase64String($ms.ToArray())
    $ms.Dispose()
    [Console]::Out.WriteLine("F " + $b64)
    [Console]::Out.Flush()
  } catch {
    [Console]::Out.WriteLine("E capture")
    [Console]::Out.Flush()
  }
  Start-Sleep -Milliseconds 220
}
"""


class Capture(threading.Thread):
    """Capture l'ecran en continu dans un PowerShell persistant (sans fenetre)."""

    def __init__(self):
        super().__init__(daemon=True)
        self.proc = None
        self.lock = threading.Lock()
        self.frame = None
        self.ts = 0.0
        self.dim = None
        self.pret = threading.Event()
        self.arrete = False

    def active(self):
        return self.proc is not None and self.proc.poll() is None

    def demarrer(self):
        if self.active():
            return
        self.arreter()
        exe = shutil.which("powershell") or shutil.which("powershell.exe") or "powershell"
        script = SCRIPT_CAPTURE.replace("__LARGEUR__", str(LARGEUR_MAX)).replace("__QUALITE__", str(QUALITE_JPEG))
        enc = base64.b64encode(script.encode("utf-16-le")).decode("ascii")
        self.pret.clear()
        with self.lock:
            self.frame = None
            self.ts = 0.0
            self.dim = None
        try:
            self.proc = subprocess.Popen(
                [exe, "-NoProfile", "-ExecutionPolicy", "Bypass", "-EncodedCommand", enc],
                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, stdin=subprocess.DEVNULL,
                creationflags=SANS_FENETRE,
            )
        except Exception as e:  # noqa: BLE001 - la capture echouera proprement
            log("Capture indisponible : " + str(e)[:120])
            self.proc = None
            return
        threading.Thread(target=self._lire, args=(self.proc,), daemon=True).start()

    def _lire(self, proc):
        try:
            for brut in iter(proc.stdout.readline, b""):
                if self.arrete:
                    break
                info = analyser_ligne_capture(brut.decode("ascii", errors="ignore"))
                if not info:
                    continue
                if info[0] == "dim":
                    with self.lock:
                        self.dim = info[1:5]
                    self.pret.set()
                elif info[0] == "frame":
                    with self.lock:
                        self.frame = info[1]
                        self.ts = time.time()
                    self.pret.set()
        except Exception:  # noqa: BLE001 - flux interrompu
            pass

    def derniere(self, attente_s=4.5):
        fin = time.time() + max(0.2, attente_s)
        while time.time() < fin:
            with self.lock:
                if self.frame and self.dim and time.time() - self.ts < 3.0:
                    return self.frame, self.dim
            if not self.active():
                break
            time.sleep(0.05)
        with self.lock:
            if self.frame and self.dim:
                return self.frame, self.dim
        return None

    def arreter(self):
        p = self.proc
        self.proc = None
        if p is not None:
            try:
                p.kill()
            except Exception:  # noqa: BLE001
                pass
            try:
                p.wait(timeout=2)
            except Exception:  # noqa: BLE001
                pass
        with self.lock:
            self.frame = None
            self.ts = 0.0


class Overlay(threading.Thread):
    """Calque transparent, toujours au-dessus, qui ne bloque jamais la souris."""

    def __init__(self):
        super().__init__(daemon=True)
        self.file = queue.Queue()
        self.ok = False
        self.pret = threading.Event()
        self.vx, self.vy, self.vw, self.vh = 0, 0, 1920, 1080
        self.badge_ids = []
        self.caption_ids = []
        self.items = []  # (ids, expiration, genre)
        self.arrete = False
        self.canvas = None

    # --- API appelee par le reste de l'agent ---
    def montrer_dis(self, dire, duree=6.0):
        self.file.put({"op": "dis", "texte": str(dire or ""), "duree": duree})

    def badge(self, dire, duree=0.0):
        self.file.put({"op": "badge", "texte": str(dire or ""), "duree": duree})

    def cible(self, px, py, duree=1.1):
        self.file.put({"op": "cible", "x": px, "y": py, "duree": duree})

    def annoter(self, formes, duree=4.5):
        self.file.put({"op": "annoter", "formes": formes or [], "duree": duree})

    def tout_effacer(self):
        self.file.put({"op": "clear"})

    def effacer_dans(self, duree=5.0):
        """Efface tout apres un delai : laisse le temps de lire une annotation."""
        self.file.put({"op": "clear_dans", "duree": duree})

    # --- thread Tk ---
    def run(self):
        try:
            import tkinter as tk  # noqa: PLC0415
        except Exception as e:  # noqa: BLE001
            log("Calque indisponible (tkinter) : " + str(e)[:80])
            self.pret.set()
            return
        try:
            self.vx, self.vy, self.vw, self.vh = ecran_virtuel()
            r = tk.Tk()
            self.root = r
            r.overrideredirect(True)
            r.geometry("%dx%d+%d+%d" % (self.vw, self.vh, self.vx, self.vy))
            r.attributes("-topmost", True)
            try:
                r.attributes("-transparentcolor", MAGIC)
            except Exception as e:  # noqa: BLE001 - sans transparence on n'affiche rien
                try:
                    r.destroy()
                except Exception:  # noqa: BLE001
                    pass
                log("Calque indisponible (transparence) : " + str(e)[:80])
                self.pret.set()
                return
            r.configure(bg=MAGIC)
            c = tk.Canvas(r, width=self.vw, height=self.vh, bg=MAGIC, highlightthickness=0, bd=0)
            c.pack(fill="both", expand=True)
            self.canvas = c
            r.update_idletasks()
            u = ctypes.windll.user32
            hwnd = u.GetParent(r.winfo_id()) or r.winfo_id()
            gwlexstyle = -20
            ex = u.GetWindowLongW(hwnd, gwlexstyle)
            # LAYERED + TRANSPARENT (clics a travers) + NOACTIVATE + TOOLWINDOW
            u.SetWindowLongW(hwnd, gwlexstyle, ex | 0x00080000 | 0x00000020 | 0x08000000 | 0x00000080)
            self.ok = True
            self.pret.set()
            while not self.arrete:
                try:
                    while True:
                        cmd = self.file.get_nowait()
                        try:
                            self._appliquer(cmd)
                        except Exception:  # noqa: BLE001 - un dessin rate ne casse rien
                            pass
                except queue.Empty:
                    pass
                self._expirer()
                try:
                    r.update()
                except Exception:  # noqa: BLE001
                    break
                time.sleep(0.035)
        except Exception as e:  # noqa: BLE001
            log("Calque indisponible : " + str(e)[:100])
        finally:
            self.pret.set()

    def _supprimer(self, ids):
        for i in ids or []:
            try:
                self.canvas.delete(i)
            except Exception:  # noqa: BLE001
                pass

    def _expirer(self):
        if not self.items:
            return
        maintenant = time.time()
        if any(genre == "clear" and maintenant >= quand for _ids, quand, genre in self.items):
            self._appliquer({"op": "clear"})
            return
        restants = []
        for ids, quand, genre in self.items:
            if maintenant >= quand:
                self._supprimer(ids)
                if genre == "caption" and ids is self.caption_ids:
                    self.caption_ids = []
                if genre == "badge" and ids is self.badge_ids:
                    self.badge_ids = []
            else:
                restants.append((ids, quand, genre))
        self.items = restants

    def _couleur(self, nom):
        return {"or": "#ffb347", "rouge": "#ff6b6b", "vert": "#84f0b0",
                "bleu": "#5fe6ff", "blanc": "#ffffff"}.get(str(nom or "").lower(), "#ffb347")

    def _appliquer(self, cmd):
        c = self.canvas
        if c is None:
            return
        op = cmd.get("op")
        if op == "clear":
            self._supprimer(self.caption_ids)
            self._supprimer(self.badge_ids)
            for ids, _q, _g in self.items:
                self._supprimer(ids)
            self.caption_ids = []
            self.badge_ids = []
            self.items = []
            return
        if op == "clear_dans":
            self.items.append(([], time.time() + max(0.5, nombre(cmd.get("duree"), 5.0)), "clear"))
            return
        if op == "badge":
            self._supprimer(self.badge_ids)
            self.badge_ids = []
            dire = str(cmd.get("texte") or "").strip()
            if not dire:
                return
            t = c.create_text(self.vw // 2, 24, text="●  " + dire, anchor="n",
                              font=("Segoe UI", 10, "bold"), fill="#ffe9c4")
            b = c.bbox(t) or (self.vw // 2 - 100, 24, self.vw // 2 + 100, 46)
            fond = c.create_rectangle(b[0] - 16, b[1] - 8, b[2] + 16, b[3] + 8,
                                      fill="#0b1220", outline="#ffb347", width=2)
            c.tag_lower(fond, t)
            ids = [fond, t]
            duree = nombre(cmd.get("duree"), 0)
            if duree > 0:
                self.items.append((ids, time.time() + duree, "badge"))
            else:
                self.badge_ids = ids
            return
        if op == "dis":
            self._supprimer(self.caption_ids)
            self.caption_ids = []
            dire = str(cmd.get("texte") or "").strip()
            if not dire:
                return
            largeur = min(self.vw - 120, max(420, int(self.vw * 0.42)))
            lignes = []
            for bloc in dire.splitlines() or [dire]:
                lignes.extend(textwrap.wrap(bloc, width=max(24, int((largeur - 48) / 8.3))) or [""])
            if len(lignes) > 4:
                lignes = lignes[:4]
                lignes[-1] = lignes[-1][:max(0, len(lignes[-1]) - 1)] + "…"
            h = 46 + len(lignes) * 24 + 16
            x0 = (self.vw - largeur) // 2
            y1 = self.vh - 56
            y0 = y1 - h
            ids = []
            ids.append(c.create_rectangle(x0, y0, x0 + largeur, y1, fill="#0b1220", outline="#ffb347", width=2))
            ids.append(c.create_text(x0 + 22, y0 + 14, text="JARVIS · SKYDIVE", anchor="nw",
                                     font=("Segoe UI", 9, "bold"), fill="#ffb347"))
            for i, ligne in enumerate(lignes):
                ids.append(c.create_text(x0 + 22, y0 + 40 + i * 24, text=ligne, anchor="nw",
                                         font=("Segoe UI", 14, "bold"), fill="#fff2d6"))
            self.caption_ids = ids
            self.items.append((ids, time.time() + max(1.0, nombre(cmd.get("duree"), 6.0)), "caption"))
            return
        if op == "cible":
            cx = int(nombre(cmd.get("x"), 0) - self.vx)
            cy = int(nombre(cmd.get("y"), 0) - self.vy)
            ids = [
                c.create_oval(cx - 28, cy - 28, cx + 28, cy + 28, outline="#ffb347", width=4),
                c.create_oval(cx - 6, cy - 6, cx + 6, cy + 6, fill="#ffb347", outline=""),
                c.create_line(cx - 40, cy, cx + 40, cy, fill="#ffb347", width=2),
                c.create_line(cx, cy - 40, cx, cy + 40, fill="#ffb347", width=2),
            ]
            self.items.append((ids, time.time() + max(0.3, nombre(cmd.get("duree"), 1.1)), "item"))
            return
        if op == "annoter":
            ids = []
            for f in cmd.get("formes") or []:
                if not isinstance(f, dict):
                    continue
                genre = str(f.get("type") or "")
                couleur = self._couleur(f.get("couleur"))
                x = nombre(f.get("x"), 500) / 1000.0 * self.vw
                y = nombre(f.get("y"), 500) / 1000.0 * self.vh
                if genre == "cercle":
                    rayon = max(14.0, nombre(f.get("r"), 40) / 1000.0 * self.vw)
                    ids.append(c.create_oval(x - rayon, y - rayon, x + rayon, y + rayon, outline=couleur, width=4))
                    libelle = str(f.get("texte") or "").strip()
                    if libelle:
                        t = c.create_text(x, y - rayon - 16, text=libelle, anchor="s",
                                          font=("Segoe UI", 13, "bold"), fill="#fff2d6")
                        b = c.bbox(t) or (x - 60, y - rayon - 40, x + 60, y - rayon - 16)
                        fond = c.create_rectangle(b[0] - 8, b[1] - 5, b[2] + 8, b[3] + 5,
                                                  fill="#0b1220", outline=couleur, width=1)
                        c.tag_lower(fond, t)
                        ids.extend([fond, t])
                elif genre == "rectangle":
                    x2 = nombre(f.get("x2"), 500) / 1000.0 * self.vw
                    y2 = nombre(f.get("y2"), 500) / 1000.0 * self.vh
                    ids.append(c.create_rectangle(min(x, x2), min(y, y2), max(x, x2), max(y, y2),
                                                  outline=couleur, width=4))
                elif genre == "trait":
                    x2 = nombre(f.get("x2"), 500) / 1000.0 * self.vw
                    y2 = nombre(f.get("y2"), 500) / 1000.0 * self.vh
                    ids.append(c.create_line(x, y, x2, y2, fill=couleur, width=4,
                                             arrow="last" if str(f.get("type")) == "fleche" else "none"))
                elif genre == "texte":
                    libelle = str(f.get("texte") or "").strip()
                    if not libelle:
                        continue
                    t = c.create_text(x, y, text=libelle, anchor="nw",
                                      font=("Segoe UI", 13, "bold"), fill=couleur)
                    b = c.bbox(t) or (x, y, x + 100, y + 24)
                    fond = c.create_rectangle(b[0] - 8, b[1] - 5, b[2] + 8, b[3] + 5,
                                              fill="#0b1220", outline=couleur, width=1)
                    c.tag_lower(fond, t)
                    ids.extend([fond, t])
            if ids:
                self.items.append((ids, time.time() + max(1.0, nombre(cmd.get("duree"), 4.5)), "item"))
            return


class Controle:
    """Envoie les gestes de souris et de clavier, avec une souris animee."""

    def __init__(self, overlay):
        self.overlay = overlay
        self.derniere_injection = 0.0
        self.action_en_cours = False
        self.arrete = threading.Event()

    def _u(self):
        return ctypes.windll.user32

    def position(self):
        class Point(ctypes.Structure):
            _fields_ = [("x", ctypes.c_long), ("y", ctypes.c_long)]
        p = Point()
        self._u().GetCursorPos(ctypes.byref(p))
        return int(p.x), int(p.y)

    def pixels(self, x, y):
        vx, vy, vw, vh = ecran_virtuel()
        x = max(0.0, min(1000.0, nombre(x)))
        y = max(0.0, min(1000.0, nombre(y)))
        return vx + x / 1000.0 * max(1, vw - 1), vy + y / 1000.0 * max(1, vh - 1)

    def _bouger_abs(self, px, py):
        vx, vy, vw, vh = ecran_virtuel()
        ax = int(round((px - vx) * 65535.0 / max(1, vw - 1)))
        ay = int(round((py - vy) * 65535.0 / max(1, vh - 1)))
        self._u().mouse_event(0x0001 | 0x8000 | 0x4000, ax, ay, 0, 0)

    def deplacer(self, x, y, duree_ms=None, vitesse=1.0):
        px, py = self.pixels(x, y)
        cx, cy = self.position()
        if duree_ms is None:
            duree_ms = int(240 / max(0.35, min(2.5, nombre(vitesse, 1.0) or 1.0)))
        self.action_en_cours = True
        try:
            pas = max(1, int(duree_ms / 14))
            for i in range(1, pas + 1):
                if self.arrete.is_set():
                    break
                t = i / float(pas)
                t = 1.0 - (1.0 - t) * (1.0 - t)
                self._bouger_abs(cx + (px - cx) * t, cy + (py - cy) * t)
                time.sleep(0.014)
            self._bouger_abs(px, py)
            self.derniere_injection = time.time()
            return px, py
        finally:
            self.action_en_cours = False

    def _clic_brut(self, bouton):
        u = self._u()
        bas, haut = {"gauche": (0x0002, 0x0004), "droit": (0x0008, 0x0010)}[bouton]
        u.mouse_event(bas, 0, 0, 0, 0)
        time.sleep(0.035)
        u.mouse_event(haut, 0, 0, 0, 0)
        self.derniere_injection = time.time()

    def clic(self, x, y, bouton="gauche", vitesse=1.0):
        if self.arrete.is_set():
            return
        px, py = self.pixels(x, y)
        self.overlay.cible(px, py)
        self.deplacer(x, y, vitesse=vitesse)
        if self.arrete.is_set():
            return
        time.sleep(0.11)
        if self.arrete.is_set():
            return
        self.action_en_cours = True
        try:
            if bouton == "double":
                self._clic_brut("gauche")
                time.sleep(0.09)
                self._clic_brut("gauche")
            else:
                self._clic_brut("droit" if bouton == "droit" else "gauche")
        finally:
            self.action_en_cours = False

    def glisser(self, x1, y1, x2, y2, vitesse=1.0):
        if self.arrete.is_set():
            return
        self.deplacer(x1, y1, duree_ms=int(200 / max(0.35, nombre(vitesse, 1.0) or 1.0)))
        if self.arrete.is_set():
            return
        p1 = self.pixels(x1, y1)
        p2 = self.pixels(x2, y2)
        u = self._u()
        self.action_en_cours = True
        try:
            time.sleep(0.08)
            u.mouse_event(0x0002, 0, 0, 0, 0)
            time.sleep(0.08)
            pas = 30
            for i in range(1, pas + 1):
                if self.arrete.is_set():
                    break
                t = i / float(pas)
                self._bouger_abs(p1[0] + (p2[0] - p1[0]) * t, p1[1] + (p2[1] - p1[1]) * t)
                time.sleep(0.016)
            time.sleep(0.06)
            u.mouse_event(0x0004, 0, 0, 0, 0)
            self.derniere_injection = time.time()
        finally:
            self.action_en_cours = False

    def defiler(self, x, y, sens, quantite, vitesse=1.0):
        if self.arrete.is_set():
            return
        self.deplacer(x, y, vitesse=vitesse)
        time.sleep(0.07)
        u = self._u()
        n = max(1, min(10, int(nombre(quantite, 3) or 3)))
        drapeau = 0x01000 if sens in ("gauche", "droite") else 0x0800
        signe = 1 if sens in ("haut", "droite") else -1
        self.action_en_cours = True
        try:
            for _ in range(n):
                if self.arrete.is_set():
                    break
                u.mouse_event(drapeau, 0, 0, signe * 120, 0)
                time.sleep(0.05)
            self.derniere_injection = time.time()
        finally:
            self.action_en_cours = False

    def _touche_vk(self, vk, etendue=False, pause=0.02):
        u = self._u()
        drapeau = 0x0001 if etendue else 0
        u.keybd_event(int(vk), 0, drapeau, 0)
        time.sleep(pause)
        u.keybd_event(int(vk), 0, drapeau | 0x0002, 0)

    def taper(self, texte, vitesse=1.0):
        texte = str(texte or "")[:2000]
        if not texte:
            raise ValueError("texte vide")
        if self.arrete.is_set():
            return
        u = self._u()
        self.action_en_cours = True
        try:
            for ch in texte:
                if self.arrete.is_set():
                    break
                if ch == "\r":
                    continue
                if ch == "\n":
                    self._touche_vk(0x0D)
                    continue
                if ch == "\t":
                    self._touche_vk(0x09)
                    continue
                donnees = ch.encode("utf-16-le")
                for i in range(0, len(donnees), 2):
                    code = donnees[i] | (donnees[i + 1] << 8)
                    u.keybd_event(0, code, 0x0004, 0)
                    u.keybd_event(0, code, 0x0004 | 0x0002, 0)
                time.sleep(0.004)
            self.derniere_injection = time.time()
        finally:
            self.action_en_cours = False

    def touche(self, nom):
        nom = str(nom or "").lower()
        if nom not in VK:
            raise ValueError("touche non autorisee : " + nom)
        if self.arrete.is_set():
            return
        self.action_en_cours = True
        try:
            self._touche_vk(VK[nom], nom in ETENDUES)
            self.derniere_injection = time.time()
        finally:
            self.action_en_cours = False

    def raccourci(self, nom):
        geste = touches_raccourci(nom)
        if self.arrete.is_set():
            return
        u = self._u()
        self.action_en_cours = True
        try:
            mods = geste[:-1]
            principale = geste[-1]
            for vk, etendue in mods:
                u.keybd_event(vk, 0, 0x0001 if etendue else 0, 0)
                time.sleep(0.02)
            self._touche_vk(principale[0], principale[1])
            for vk, etendue in reversed(mods):
                u.keybd_event(vk, 0, (0x0001 if etendue else 0) | 0x0002, 0)
                time.sleep(0.02)
            self.derniere_injection = time.time()
        finally:
            self.action_en_cours = False

    def attendre(self, ms):
        fin = time.time() + max(0.05, min(5.0, nombre(ms, 500) / 1000.0))
        while time.time() < fin and not self.arrete.is_set():
            time.sleep(0.05)

    def ouvrir(self, quoi, cible):
        ap = AGENT_PC or charger_agent_pc()
        action = {"app": "ouvrir_app", "url": "ouvrir_url", "dossier": "ouvrir_dossier"}.get(str(quoi or ""))
        if not action:
            raise ValueError("type d'ouverture inconnu")
        return str(ap.executer(action, str(cible or "")))


def decision_interruptible(chien, controle, corps, timeout=55):
    """Demande une etape a JARVIS sans bloquer l'arret local ni le bouton Arreter.

    La requete part dans un fil : toutes les 0,1 s on regarde si Monsieur a
    repris la main ou appuye sur Echap x2 ; toutes les secondes on demande au
    serveur si la session n'a pas ete arretee depuis la page. Renvoie None des
    qu'il faut s'arreter, sinon la reponse du serveur.
    """
    boite = {}

    def travail():
        try:
            boite["r"] = post("/skydive/agent", corps, timeout=timeout)
        except Exception as e:  # noqa: BLE001 - remonte a l'appelant
            boite["e"] = e

    fil = threading.Thread(target=travail, daemon=True)
    fil.start()
    suivant = time.time() + 0.8
    while fil.is_alive():
        fil.join(0.1)
        if chien is not None and chien.interrompu():
            return None
        if time.time() >= suivant:
            suivant = time.time() + 1.0
            try:
                sonde = post("/skydive/agent", {"statut_seul": True}, timeout=6)
                if str(sonde.get("statut") or "") in ("arrete", "termine", "aucune"):
                    return None
            except Exception:  # noqa: BLE001 - on reessaiera au tour suivant
                pass
    if "e" in boite:
        raise boite["e"]
    return boite.get("r")


class Chien(threading.Thread):
    """Garde-fou : Echap x2 = arret, mouvement de souris = reprise en main."""

    def __init__(self, controle, overlay):
        super().__init__(daemon=True)
        self.controle = controle
        self.overlay = overlay
        self.actif = False
        self.arret_local = False
        self.prise_main = False
        self.esc_prec = False
        self.dernier_esc = 0.0
        self.ref_pos = None
        self.stop = threading.Event()

    def synchroniser(self):
        try:
            self.ref_pos = self.controle.position()
        except Exception:  # noqa: BLE001
            self.ref_pos = None

    def interrompu(self):
        return bool(self.arret_local or self.prise_main or self.controle.arrete.is_set())

    def _bas(self, vk):
        try:
            return bool(ctypes.windll.user32.GetAsyncKeyState(vk) & 0x8000)
        except Exception:  # noqa: BLE001
            return False

    def run(self):
        while not self.stop.is_set():
            try:
                if self.actif:
                    maintenant = time.time()
                    esc = self._bas(0x1B)
                    if esc and not self.esc_prec and maintenant - self.controle.derniere_injection > 0.35:
                        if maintenant - self.dernier_esc < 0.8:
                            self.arret_local = True
                            self.controle.arrete.set()
                        self.dernier_esc = maintenant
                    self.esc_prec = esc
                    pos = self.controle.position()
                    if self.ref_pos is None:
                        self.ref_pos = pos
                    if not self.controle.action_en_cours:
                        if maintenant - self.controle.derniere_injection > 0.35:
                            bouge = abs(pos[0] - self.ref_pos[0]) + abs(pos[1] - self.ref_pos[1]) > 8
                            bouton = self._bas(0x01) or self._bas(0x02)
                            if bouge or bouton:
                                self.prise_main = True
                                self.controle.arrete.set()
                        self.ref_pos = pos
                else:
                    self.esc_prec = False
                    self.ref_pos = None
            except Exception:  # noqa: BLE001 - le chien ne doit jamais tomber
                pass
            time.sleep(0.045)


def executer_action(controle, overlay, action, vitesse):
    if not isinstance(action, dict):
        raise ValueError("action invalide")
    genre = str(action.get("type") or "")
    if genre == "clic":
        controle.clic(nombre(action.get("x"), 500), nombre(action.get("y"), 500),
                      str(action.get("bouton") or "gauche"), vitesse)
    elif genre == "glisser":
        controle.glisser(nombre(action.get("x1"), 500), nombre(action.get("y1"), 500),
                         nombre(action.get("x2"), 500), nombre(action.get("y2"), 500), vitesse)
    elif genre == "defiler":
        controle.defiler(nombre(action.get("x"), 500), nombre(action.get("y"), 500),
                         str(action.get("sens") or "bas"), action.get("quantite", 3), vitesse)
    elif genre == "taper":
        controle.taper(action.get("texte"), vitesse)
    elif genre == "touche":
        controle.touche(action.get("nom"))
    elif genre == "raccourci":
        controle.raccourci(action.get("nom"))
    elif genre == "attendre":
        controle.attendre(action.get("ms"))
    elif genre == "annoter":
        overlay.annoter(action.get("formes"), 9.0)
        controle.attendre(900)
    elif genre == "ouvrir":
        controle.ouvrir(action.get("quoi"), action.get("cible"))
    else:
        raise ValueError("action inconnue : " + genre)


def executer_actions(controle, overlay, chien, actions, vitesse):
    retours = []
    if not isinstance(actions, list) or chien.arret_local or chien.prise_main:
        return retours
    # Nouvelle serie d'actions : on rearme le clavier et la souris.
    controle.arrete.clear()
    for i, action in enumerate(actions[:8]):
        if chien.arret_local or chien.prise_main or controle.arrete.is_set():
            break
        genre = str((action or {}).get("type") or "action")
        try:
            executer_action(controle, overlay, action, vitesse)
            retours.append({"i": i, "type": genre, "ok": True})
        except Exception as e:  # noqa: BLE001 - on raconte l'echec a JARVIS
            retours.append({"i": i, "type": genre, "ok": False,
                            "erreur": (type(e).__name__ + " : " + str(e))[:180]})
            log("echec " + genre + " : " + str(e)[:160])
            break
        time.sleep(0.12)
    chien.synchroniser()
    return retours


# ---------------------------------------------------------------------------
#  Mise a jour et boucle principale
# ---------------------------------------------------------------------------

def verifier_maj():
    try:
        ap = AGENT_PC or charger_agent_pc()
        brut = ap._requete("GET", SITE + "/skydive-pc.py", None,
                           {"User-Agent": "Jarvis-Skydive/" + SKYDIVE_VERSION}, 10)
        texte = brut.decode("utf-8", errors="replace")
        distante = version_du_texte(texte)
        if distante <= int(SKYDIVE_VERSION):
            return False
        compile(texte, "skydive_pc.py", "exec")
        if "def principal(" not in texte or "def verifier_maj(" not in texte or "SKYDIVE_VERSION" not in texte:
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
        log("Agent Skydive mis a jour : version " + str(distante) + ".")
        return True
    except Exception as e:  # noqa: BLE001 - mise a jour best effort
        log("Mise a jour ignoree : " + type(e).__name__ + " : " + str(e)[:100])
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
    global SITE, CLE
    try:
        charger_agent_pc()
    except Exception as e:  # noqa: BLE001
        print("agent_pc.py introuvable a cote de skydive_pc.py (" + str(e)[:100] + ").")
        print("Garde skydive_pc.py dans le meme dossier que agent_pc.py, avec le fichier .env.")
        return 1
    if not CLE:
        print("Cle manquante : mets JARVIS_CLE=... dans .env a cote de skydive_pc.py (le meme que agent_pc.py).")
        return 1
    # Pixels physiques partout : la capture et la souris parlent le meme langage.
    try:
        ctypes.windll.shcore.SetProcessDpiAwareness(2)
    except Exception:  # noqa: BLE001
        try:
            ctypes.windll.user32.SetProcessDPIAware()
        except Exception:  # noqa: BLE001
            pass
    try:
        _vx, _vy, vw, vh = ecran_virtuel()
    except Exception:  # noqa: BLE001
        vw, vh = 1920, 1080
    print("Agent Skydive de JARVIS v" + SKYDIVE_VERSION + " -> " + SITE)
    print("Ecran " + str(vw) + "x" + str(vh) + " (capture " + str(LARGEUR_MAX) + " px max). Ctrl+C pour arreter.")
    if verifier_maj():
        relancer()
        return 0

    capture = Capture()
    overlay = Overlay()
    overlay.start()
    overlay.pret.wait(2.5)
    controle = Controle(overlay)
    chien = Chien(controle, overlay)
    chien.start()
    actif = False
    derniere_maj = time.time()
    retard = []
    try:
        while True:
            try:
                # --- ronde inactive : on demande s'il y a une session ---
                corps = {"pret": False}
                if chien.prise_main:
                    corps["prise_main"] = True
                    if actif:
                        overlay.tout_effacer()
                    chien.prise_main = False
                if chien.arret_local:
                    corps["arret_local"] = True
                r = post("/skydive/agent", corps)
                if chien.arret_local:
                    chien.arret_local = False
                    actif = False
                    capture.arreter()
                    chien.actif = False
                    overlay.tout_effacer()
                    overlay.montrer_dis("Skydive arrêté.", 3.0)
                    time.sleep(0.3)
                    continue
                statut = str(r.get("statut") or "")
                if r.get("vide") or statut not in ("active", "confirme", "pause"):
                    deja = actif or capture.active()
                    if deja:
                        actif = False
                        capture.arreter()
                        chien.actif = False
                        overlay.tout_effacer()
                    # Au repos, on espace les rondes pour menager le serveur.
                    time.sleep(0.8 if deja else 2.2)
                    continue
                if statut != "active":
                    if actif or capture.active():
                        actif = False
                        capture.arreter()
                        chien.actif = False
                    time.sleep(PAUSE_REPOS)
                    continue

                # --- session active ---
                if not actif:
                    actif = True
                    controle.arrete.clear()
                    chien.actif = True
                    chien.synchroniser()
                    overlay.badge("SKYDIVE ACTIF · Échap ×2 pour arrêter", 0)
                actions = r.get("actions") if isinstance(r.get("actions"), list) else []
                if actions:
                    dis = str(r.get("dis") or "")
                    if dis:
                        overlay.montrer_dis(dis)
                    vitesse = {"lent": 0.55, "rapide": 1.9}.get(str(r.get("vitesse") or "normal"), 1.0)
                    log("actions : " + ", ".join(str(a.get("type")) for a in actions if isinstance(a, dict)))
                    retard = executer_actions(controle, overlay, chien, actions, vitesse)
                    if chien.arret_local or chien.prise_main:
                        continue

                # --- etape de decision : capture fraiche puis reponse de JARVIS ---
                while True:
                    if not capture.active():
                        capture.demarrer()
                    prise = capture.derniere(4.5)
                    corps2 = {"pret": True}
                    if retard:
                        corps2["retour"] = retard
                        retard = []
                    if prise:
                        frame, (w_ecran, h_ecran, w_image, h_image) = prise
                        corps2.update({"frame": frame, "img_w": w_image, "img_h": h_image,
                                       "ecran_w": w_ecran, "ecran_h": h_ecran})
                    r2 = decision_interruptible(chien, controle, corps2)
                    if r2 is None:
                        break
                    if chien.arret_local or chien.prise_main:
                        break
                    st2 = str(r2.get("statut") or "")
                    if st2 != "active":
                        actif = False
                        capture.arreter()
                        chien.actif = False
                        if st2 == "termine":
                            # On garde l'annotation a l'ecran le temps de la lire.
                            overlay.montrer_dis(str(r2.get("reponse") or r2.get("dis") or "C'est terminé."), 5.0)
                            overlay.effacer_dans(5.0)
                        elif st2 == "confirme":
                            dire = str(r2.get("dis") or "").strip()
                            overlay.montrer_dis((dire + " — " if dire else "") + "Confirme dans JARVIS pour que je continue.", 9.0)
                        elif st2 == "pause":
                            overlay.montrer_dis(str(r2.get("question") or r2.get("dis") or "J'attends ta réponse."), 8.0)
                        else:
                            overlay.tout_effacer()
                        break
                    actions = r2.get("actions") if isinstance(r2.get("actions"), list) else []
                    dis = str(r2.get("dis") or "")
                    if dis:
                        overlay.montrer_dis(dis)
                    if not actions:
                        time.sleep(0.3)
                        continue
                    vitesse = {"lent": 0.55, "rapide": 1.9}.get(str(r2.get("vitesse") or "normal"), 1.0)
                    log("etape : " + dis[:90])
                    retard = executer_actions(controle, overlay, chien, actions, vitesse)
                    if chien.arret_local or chien.prise_main:
                        break
                # fin de session ou pause : retour a la ronde inactive

                maintenant = time.time()
                if maintenant - derniere_maj > 6 * 3600:
                    derniere_maj = maintenant
                    if verifier_maj():
                        relancer()
                        return 0
            except urllib.error.HTTPError as e:
                log("Le serveur a refuse (" + str(e.code) + "). Verifie JARVIS_CLE.")
                time.sleep(3)
            except Exception as e:  # noqa: BLE001
                log("Reseau ou erreur : " + type(e).__name__ + " : " + str(e)[:160])
                time.sleep(2)
    except KeyboardInterrupt:
        print("\nArrete.")
    finally:
        try:
            capture.arreter()
        except Exception:  # noqa: BLE001
            pass
        try:
            chien.stop.set()
            chien.actif = False
        except Exception:  # noqa: BLE001
            pass
        try:
            overlay.arrete = True
        except Exception:  # noqa: BLE001
            pass
    return 0


if __name__ == "__main__":
    sys.exit(principal())
