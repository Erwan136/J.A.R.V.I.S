#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Pont Freefall de JARVIS : branche toutes les capacites de Freefall.

    python freefall_pc.py            (tourne en continu, Ctrl+C pour arreter)

A garder dans le meme dossier que agent_pc.py (qui fournit le .env, la cle et
le site JARVIS). Freefall (https://github.com/walidboulanouar/freefall) doit
etre installe sur ce PC ; le pont lui parle par son serveur MCP local :

  - HTTP (recommande) : freefall mcp --http 127.0.0.1:8766
    avec FREEFALL_MCP_TOKEN (32 caracteres imprimables minimum) dans .env.
    Si le serveur MCP n'est pas lance et que la commande freefall existe,
    le pont le demarre tout seul (FREEFALL_AUTO_MCP=0 pour le desactiver).
  - stdio (repli) : freefall mcp, lance par le pont si le HTTP n'est pas la.

Outils MCP exposes par Freefall, tous relayes a JARVIS :
  freefall_observe, freefall_run_task, freefall_task_status, freefall_tasks,
  freefall_act, freefall_decide, freefall_point, freefall_stop,
  freefall_set_mode. Plus le diagnostic (freefall doctor) et les modeles.

Le pont interroge JARVIS (/freefall/agent) toutes les ~1,2 s, execute la
commande en local et renvoie le resultat (capture d'ecran comprise). Rien
n'est envoye ailleurs qu'a JARVIS et au serveur MCP local.
"""
import json
import os
import queue
import shutil
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from datetime import datetime
from pathlib import Path

FREEFALL_PC_VERSION = "1"

ICI = Path(__file__).resolve().parent
SITE_DEFAUT = "https://jarvis-de-poche.erwanprevost9.workers.dev"
SITE = SITE_DEFAUT
CLE = ""
AGENT_PC = None

MCP_URL_DEFAUT = "http://127.0.0.1:8766/mcp"
PROTOCOLE_MCP = "2025-03-26"
OUTILS_MCP = (
    "freefall_observe", "freefall_run_task", "freefall_task_status", "freefall_tasks",
    "freefall_act", "freefall_decide", "freefall_point", "freefall_stop", "freefall_set_mode",
)
MODES = ("dry-run", "background", "drive", "guide")
SANS_FENETRE = getattr(subprocess, "CREATE_NO_WINDOW", 0)


def log(dire):
    print("[" + datetime.now().strftime("%H:%M:%S") + "] " + str(dire), flush=True)


# ---------------------------------------------------------------------------
#  Configuration et envoi vers JARVIS (meme cle que agent_pc.py)
# ---------------------------------------------------------------------------

def charger_env():
    """Reprend la cle, le site et les variables FREEFALL_* du .env."""
    global AGENT_PC, SITE, CLE
    if AGENT_PC is None:
        import agent_pc as m  # noqa: PLC0415 - import tardif : l'agent PC est a cote
        m.charger_env()
        AGENT_PC = m
    SITE = (getattr(AGENT_PC, "SITE", "") or SITE_DEFAUT).rstrip("/")
    CLE = (getattr(AGENT_PC, "CLE", "") or os.environ.get("JARVIS_CLE", "") or "").strip()
    # agent_pc.py ne charge que ses propres variables : on lit FREEFALL_* ici.
    for f in (ICI / ".env", ICI / "pocket" / ".env"):
        if not f.exists():
            continue
        try:
            lignes = f.read_text(encoding="utf-8", errors="ignore").splitlines()
        except OSError:
            continue
        for ligne in lignes:
            ligne = ligne.strip()
            if not ligne or ligne.startswith("#") or "=" not in ligne:
                continue
            k, v = ligne.split("=", 1)
            k, v = k.strip(), v.strip().strip('"').strip("'")
            if k.startswith("FREEFALL_") and k not in os.environ:
                os.environ[k] = v
    return AGENT_PC


def post(chemin, corps, timeout=30):
    ap = AGENT_PC or charger_env()
    if not CLE:
        raise RuntimeError("cle manquante (JARVIS_CLE dans .env)")
    data = json.dumps(corps or {}).encode("utf-8")
    brut = ap._requete("POST", SITE + chemin, data,
                       {"X-Token": CLE, "Content-Type": "application/json"}, timeout)
    return json.loads(brut.decode("utf-8"))


# ---------------------------------------------------------------------------
#  Outils purs (testables sans reseau ni Freefall installe)
# ---------------------------------------------------------------------------

def extraire_reponse_mcp(brut, content_type=""):
    """Lit une reponse MCP JSON ou SSE (text/event-stream) et renvoie l'objet JSON-RPC."""
    texte = brut.decode("utf-8", "replace") if isinstance(brut, (bytes, bytearray)) else str(brut or "")
    t = texte.strip()
    if not t:
        return None
    ct = (content_type or "").lower()
    if "text/event-stream" in ct or t.startswith("event:") or t.startswith("data:"):
        trouves = []
        for bloc in t.replace("\r\n", "\n").split("\n\n"):
            data = []
            for ligne in bloc.split("\n"):
                if ligne.startswith("data:"):
                    data.append(ligne[5:].lstrip())
            if not data:
                continue
            charge = "\n".join(data).strip()
            if not charge or charge == "[DONE]":
                continue
            try:
                obj = json.loads(charge)
            except ValueError:
                continue
            if isinstance(obj, dict):
                trouves.append(obj)
        for obj in reversed(trouves):
            if obj.get("id") is not None and ("result" in obj or "error" in obj):
                return obj
        return trouves[-1] if trouves else None
    try:
        obj = json.loads(t)
        return obj if isinstance(obj, dict) else None
    except ValueError:
        for ligne in reversed(t.splitlines()):
            try:
                obj = json.loads(ligne.strip())
                if isinstance(obj, dict):
                    return obj
            except ValueError:
                continue
    return None


def normaliser_resultat_mcp(resultat):
    """Transforme un resultat tools/call (content texte/image) en forme simple."""
    if not isinstance(resultat, dict):
        return {"ok": True, "texte": str(resultat if resultat is not None else ""), "donnees": resultat}
    est_erreur = bool(resultat.get("isError"))
    contenus = resultat.get("content") if isinstance(resultat.get("content"), list) else []
    textes = []
    image = ""
    mime = "image/jpeg"
    for c in contenus:
        if not isinstance(c, dict):
            continue
        typ = str(c.get("type") or "")
        if typ == "text" and c.get("text") is not None:
            textes.append(str(c.get("text")))
        elif typ == "image" and c.get("data"):
            image = str(c.get("data"))
            mime = str(c.get("mimeType") or c.get("mime_type") or "image/jpeg")
        elif typ == "resource" and isinstance(c.get("resource"), dict):
            res = c["resource"]
            if res.get("text") is not None:
                textes.append(str(res.get("text")))
            if res.get("blob") and str(res.get("mimeType") or "").startswith("image/"):
                image = str(res.get("blob"))
                mime = str(res.get("mimeType"))
    texte = "\n".join(x for x in textes if x.strip()).strip()
    donnees = resultat.get("structuredContent")
    if donnees is None and texte:
        try:
            donnees = json.loads(texte)
        except ValueError:
            donnees = None
    sortie = {"ok": not est_erreur, "texte": texte}
    if donnees is not None:
        sortie["donnees"] = donnees
    if image:
        sortie["image"] = image
        sortie["mime"] = mime
    if est_erreur:
        sortie["ok"] = False
        sortie["erreur"] = texte or "erreur Freefall"
    return sortie


def message_erreur_jsonrpc(rep):
    err = rep.get("error") if isinstance(rep, dict) else None
    if isinstance(err, dict):
        return str(err.get("message") or err.get("code") or "erreur MCP")
    return str(err or "erreur MCP")


def url_sans_secret(url):
    """Retire une eventuelle cle dans l'URL avant de l'afficher."""
    s = str(url or "")
    if "?" in s:
        s = s.split("?", 1)[0]
    return s[:200]


# ---------------------------------------------------------------------------
#  Clients MCP locaux (HTTP streamable, puis stdio)
# ---------------------------------------------------------------------------

class McpHttp:
    def __init__(self, url, token=""):
        self.url = url
        self.token = token
        self.session_id = ""
        self.initialise = False
        self._id = 0

    def _post(self, charge, notification=False, timeout=30):
        data = json.dumps(charge).encode("utf-8")
        entetes = {
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
            "MCP-Protocol-Version": PROTOCOLE_MCP,
        }
        if self.token:
            entetes["Authorization"] = "Bearer " + self.token
        if self.session_id:
            entetes["Mcp-Session-Id"] = self.session_id
        req = urllib.request.Request(self.url, data=data, method="POST", headers=entetes)
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                sid = r.headers.get("Mcp-Session-Id") or r.headers.get("mcp-session-id")
                if sid:
                    self.session_id = sid
                brut = r.read()
                if not brut or not brut.strip():
                    return None
                return extraire_reponse_mcp(brut, r.headers.get("Content-Type") or "")
        except urllib.error.HTTPError as e:
            try:
                detail = e.read().decode("utf-8", "replace")[:300]
            except Exception:  # noqa: BLE001
                detail = ""
            if e.code in (401, 403):
                raise RuntimeError("MCP HTTP refuse (" + str(e.code) + ") : verifie FREEFALL_MCP_TOKEN") from e
            raise RuntimeError("MCP HTTP " + str(e.code) + ((" : " + detail) if detail else "")) from e
        except (urllib.error.URLError, OSError, TimeoutError) as e:
            raise ConnectionError("MCP HTTP injoignable (" + str(getattr(e, "reason", e))[:160] + ")") from e

    def initialiser(self, timeout=6):
        self._id += 1
        rep = self._post({
            "jsonrpc": "2.0", "id": self._id, "method": "initialize",
            "params": {
                "protocolVersion": PROTOCOLE_MCP,
                "capabilities": {},
                "clientInfo": {"name": "jarvis-freefall", "version": FREEFALL_PC_VERSION},
            },
        }, timeout=timeout)
        if rep is None:
            raise RuntimeError("MCP HTTP : reponse initialize vide")
        if "error" in rep:
            raise RuntimeError(message_erreur_jsonrpc(rep))
        self._post({"jsonrpc": "2.0", "method": "notifications/initialized"}, notification=True, timeout=timeout)
        self.initialise = True

    def appel(self, methode, params=None, timeout=60):
        for essai in (0, 1):
            try:
                if not self.initialise:
                    self.initialiser(timeout=min(8, max(2, timeout)))
                self._id += 1
                rep = self._post({"jsonrpc": "2.0", "id": self._id, "method": methode, "params": params or {}}, timeout=timeout)
                if rep is None:
                    raise RuntimeError("MCP HTTP : reponse vide")
                if "error" in rep:
                    msg = message_erreur_jsonrpc(rep)
                    bas = msg.lower()
                    if essai == 0 and ("session" in bas or "initializ" in bas or "not initialized" in bas):
                        self.initialise = False
                        self.session_id = ""
                        continue
                    raise RuntimeError(msg)
                return rep.get("result", {})
            except RuntimeError as e:
                msg = str(e).lower()
                if essai == 0 and ("session" in msg or "initializ" in msg):
                    self.initialise = False
                    self.session_id = ""
                    continue
                raise
        raise RuntimeError("MCP HTTP : echec apres initialisation")


class McpStdio:
    """Freefall MCP en stdio (commande `freefall mcp`)."""

    def __init__(self, binaire):
        self.binaire = str(binaire)
        self.proc = None
        self.file = queue.Queue()
        self._id = 0
        self.initialise = False
        self.verrou = threading.Lock()

    def _commande(self):
        args = ["mcp"]
        if os.name == "nt" and self.binaire.lower().endswith((".cmd", ".bat")):
            return subprocess.list2cmdline([self.binaire] + args), True
        return [self.binaire] + args, False

    def demarrer(self):
        if self.proc and self.proc.poll() is None:
            return
        cmd, shell = self._commande()
        kwargs = {
            "stdin": subprocess.PIPE, "stdout": subprocess.PIPE, "stderr": subprocess.DEVNULL,
            "text": True, "encoding": "utf-8", "errors": "replace", "bufsize": 1, "shell": shell,
            "cwd": str(ICI),
        }
        if os.name == "nt":
            kwargs["creationflags"] = SANS_FENETRE
        self.proc = subprocess.Popen(cmd, **kwargs)
        self.initialise = False
        self.file = queue.Queue()

        def lire():
            proc = self.proc
            try:
                for ligne in proc.stdout:
                    self.file.put(ligne)
            except Exception:  # noqa: BLE001
                pass
            self.file.put(None)

        threading.Thread(target=lire, daemon=True).start()

    def fermer(self):
        proc = self.proc
        self.proc = None
        self.initialise = False
        if proc:
            try:
                proc.terminate()
                proc.wait(timeout=2)
            except Exception:  # noqa: BLE001
                try:
                    proc.kill()
                except Exception:  # noqa: BLE001
                    pass

    def _envoyer(self, charge, attendre=True, timeout=30):
        with self.verrou:
            self.demarrer()
            try:
                self.proc.stdin.write(json.dumps(charge) + "\n")
                self.proc.stdin.flush()
            except Exception as e:  # noqa: BLE001
                raise ConnectionError("MCP stdio : ecriture impossible (" + str(e)[:100] + ")") from e
            if not attendre:
                return None
            fin = time.time() + timeout
            while True:
                reste = fin - time.time()
                if reste <= 0:
                    raise TimeoutError("MCP stdio : pas de reponse a temps")
                try:
                    ligne = self.file.get(timeout=reste)
                except queue.Empty:
                    raise TimeoutError("MCP stdio : pas de reponse a temps") from None
                if ligne is None:
                    raise ConnectionError("MCP stdio : le serveur s'est arrete")
                if not ligne.strip():
                    continue
                try:
                    obj = json.loads(ligne)
                except ValueError:
                    continue
                if isinstance(obj, dict) and obj.get("id") == charge.get("id") and ("result" in obj or "error" in obj):
                    return obj

    def initialiser_client(self, timeout=8):
        self._id += 1
        rep = self._envoyer({
            "jsonrpc": "2.0", "id": self._id, "method": "initialize",
            "params": {
                "protocolVersion": PROTOCOLE_MCP,
                "capabilities": {},
                "clientInfo": {"name": "jarvis-freefall", "version": FREEFALL_PC_VERSION},
            },
        }, timeout=timeout)
        if rep is None:
            raise RuntimeError("MCP stdio : reponse initialize vide")
        if "error" in rep:
            raise RuntimeError(message_erreur_jsonrpc(rep))
        self._envoyer({"jsonrpc": "2.0", "method": "notifications/initialized"}, attendre=False)
        self.initialise = True

    def appel(self, methode, params=None, timeout=60):
        if self.proc is None or self.proc.poll() is not None:
            self.fermer()
        for essai in (0, 1):
            if not self.initialise:
                self.initialiser_client()
            self._id += 1
            ident = self._id
            rep = self._envoyer({"jsonrpc": "2.0", "id": ident, "method": methode, "params": params or {}}, timeout=timeout)
            if rep is None:
                raise RuntimeError("MCP stdio : reponse vide")
            if "error" in rep:
                msg = message_erreur_jsonrpc(rep)
                if essai == 0 and "initializ" in msg.lower():
                    self.initialise = False
                    continue
                raise RuntimeError(msg)
            return rep.get("result", {})
        raise RuntimeError("MCP stdio : echec apres initialisation")


def trouver_binaire_freefall():
    """Cherche la commande freefall (variable FREEFALL_BIN, PATH, dossiers usuels)."""
    force = os.environ.get("FREEFALL_BIN", "").strip()
    if force:
        return force
    noms = ["freefall"]
    if os.name == "nt":
        noms = ["freefall.exe", "freefall.cmd", "freefall.bat", "freefall"]
    for nom in noms:
        trouve = shutil.which(nom)
        if trouve:
            return trouve
    # Installations locales frequentes (pip --user, scripts Python sur Windows).
    candidats = []
    if os.name == "nt":
        local = os.environ.get("LOCALAPPDATA", "")
        appdata = os.environ.get("APPDATA", "")
        if local:
            candidats += [Path(local) / "Programs" / "Python" / "Scripts" / "freefall.exe"]
            candidats += [Path(local) / "Freefall" / "freefall.cmd"]
        if appdata:
            candidats += [Path(appdata) / "Python" / "Scripts" / "freefall.exe"]
            candidats += [Path(appdata) / "npm" / "freefall.cmd"]
    else:
        candidats += [Path.home() / ".local" / "bin" / "freefall", Path("/usr/local/bin/freefall"), Path("/opt/homebrew/bin/freefall")]
    for c in candidats:
        try:
            if c.exists():
                return str(c)
        except OSError:
            continue
    return ""


class McpFreefall:
    """Client unique vers Freefall : HTTP local d'abord, stdio en repli."""

    def __init__(self):
        self.url = (os.environ.get("FREEFALL_MCP_URL") or MCP_URL_DEFAUT).strip()
        self.token = (os.environ.get("FREEFALL_MCP_TOKEN") or "").strip()
        self.binaire = trouver_binaire_freefall()
        self.auto_mcp = os.environ.get("FREEFALL_AUTO_MCP", "1").strip() not in ("0", "non", "false", "False")
        self.client = None
        self.transport = ""
        self.outils = []
        self.mode = ""
        self.provider = ""
        self.version = ""
        self.dernier_test = 0.0
        self.derniere_erreur = ""
        self.proc_mcp = None

    def url_propre(self):
        return url_sans_secret(self.url)

    def _http(self):
        return McpHttp(self.url, self.token)

    def _stdio(self):
        if not self.binaire:
            return None
        return McpStdio(self.binaire)

    def demarrer_mcp_http(self):
        """Lance `freefall mcp --http 127.0.0.1:8766` s'il manque (token obligatoire)."""
        if not self.auto_mcp or not self.binaire or len(self.token) < 32:
            return False
        if self.proc_mcp and self.proc_mcp.poll() is None:
            return True
        sans_schema = self.url.replace("http://", "").replace("https://", "")
        hote_port = sans_schema.split("/", 1)[0]
        if not hote_port.startswith("127.0.0.1"):
            return False
        env = dict(os.environ)
        env["FREEFALL_MCP_TOKEN"] = self.token
        args = ["mcp", "--http", hote_port]
        try:
            if os.name == "nt" and self.binaire.lower().endswith((".cmd", ".bat")):
                cmd = subprocess.list2cmdline([self.binaire] + args)
                self.proc_mcp = subprocess.Popen(cmd, shell=True, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                                                 stderr=subprocess.DEVNULL, env=env, cwd=str(ICI),
                                                 creationflags=SANS_FENETRE)
            else:
                self.proc_mcp = subprocess.Popen([self.binaire] + args, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                                                 stderr=subprocess.DEVNULL, env=env, cwd=str(ICI))
            log("Serveur MCP Freefall demarre en local (" + hote_port + ").")
            time.sleep(1.3)
            return True
        except Exception as e:  # noqa: BLE001
            log("Impossible de demarrer freefall mcp : " + str(e)[:140])
            return False

    def tenter_connexion(self, timeout=4):
        """Essaie HTTP puis stdio et garde le premier transport qui repond."""
        self.dernier_test = time.time()
        erreurs = []
        if self.token and self.url:
            c = self._http()
            try:
                c.appel("tools/list", {}, timeout=timeout)
                self.client = c
                self.transport = "http"
                self.derniere_erreur = ""
                self.rafraichir_outils()
                return True
            except ConnectionError as e:
                erreurs.append(str(e))
                if self.auto_mcp and self.binaire and self.demarrer_mcp_http():
                    c2 = self._http()
                    try:
                        c2.appel("tools/list", {}, timeout=timeout + 2)
                        self.client = c2
                        self.transport = "http"
                        self.derniere_erreur = ""
                        self.rafraichir_outils()
                        return True
                    except Exception as e2:  # noqa: BLE001
                        erreurs.append(str(e2))
            except Exception as e:  # noqa: BLE001
                erreurs.append(str(e))
        elif not self.token and self.url:
            erreurs.append("FREEFALL_MCP_TOKEN absent")
        stdio = self._stdio()
        if stdio is not None:
            try:
                stdio.appel("tools/list", {}, timeout=timeout + 4)
                self.client = stdio
                self.transport = "stdio"
                self.derniere_erreur = ""
                self.rafraichir_outils()
                return True
            except Exception as e:  # noqa: BLE001
                erreurs.append("stdio : " + str(e)[:140])
                try:
                    stdio.fermer()
                except Exception:  # noqa: BLE001
                    pass
        self.client = None
        self.transport = ""
        self.derniere_erreur = " ; ".join(x for x in erreurs if x)[:400] or "Freefall introuvable"
        return False

    def assurer(self):
        if self.client is not None:
            return True
        if time.time() - self.dernier_test < 8 and self.derniere_erreur:
            return False
        return self.tenter_connexion()

    def reinitialiser(self):
        """Oublie le transport courant (serveur MCP arrete ou redemarre)."""
        c = self.client
        if isinstance(c, McpStdio):
            try:
                c.fermer()
            except Exception:  # noqa: BLE001
                pass
        self.client = None
        self.transport = ""
        self.outils = []
        self.dernier_test = 0.0
        self.derniere_erreur = "MCP Freefall : reconnexion en cours"

    def rafraichir_outils(self):
        if self.client is None:
            return []
        try:
            res = self.client.appel("tools/list", {}, timeout=12)
        except Exception as e:  # noqa: BLE001
            self.derniere_erreur = str(e)[:300]
            return self.outils
        outils = res.get("tools") if isinstance(res, dict) else None
        if not isinstance(outils, list):
            return self.outils
        propres = []
        for t in outils:
            if not isinstance(t, dict):
                continue
            nom = str(t.get("name") or "").strip()
            if not nom:
                continue
            desc = str(t.get("description") or "").replace("\n", " ").strip()[:400]
            propres.append({"nom": nom, "description": desc})
        self.outils = propres
        return propres

    def lancer_cli(self, args, timeout=15):
        if not self.binaire:
            return {"ok": False, "code": 127, "sortie": "commande freefall introuvable (FREEFALL_BIN ou PATH)"}
        commande = [self.binaire] + list(args)
        shell = False
        if os.name == "nt" and self.binaire.lower().endswith((".cmd", ".bat")):
            commande = subprocess.list2cmdline(commande)
            shell = True
        kwargs = {"stdin": subprocess.DEVNULL, "stdout": subprocess.PIPE, "stderr": subprocess.STDOUT,
                  "text": True, "encoding": "utf-8", "errors": "replace", "timeout": timeout, "shell": shell,
                  "cwd": str(ICI)}
        if os.name == "nt":
            kwargs["creationflags"] = SANS_FENETRE
        try:
            r = subprocess.run(commande, **kwargs)
            return {"ok": r.returncode == 0, "code": r.returncode, "sortie": str(r.stdout or "")[:5000]}
        except subprocess.TimeoutExpired:
            return {"ok": False, "code": 124, "sortie": "delai depasse (" + str(timeout) + " s)"}
        except Exception as e:  # noqa: BLE001
            return {"ok": False, "code": 1, "sortie": str(e)[:300]}

    def diagnostic(self):
        infos = {
            "mcp": False, "transport": "aucun", "cli": bool(self.binaire),
            "version": self.version or "", "mcp_url": self.url_propre(),
            "plateforme": sys.platform, "outils": [],
        }
        lignes = []
        if self.assurer():
            infos["mcp"] = True
            infos["transport"] = self.transport
            infos["outils"] = [x["nom"] for x in self.outils]
            lignes.append("MCP Freefall joignable (" + self.transport + ", " + str(len(self.outils)) + " outil(s)).")
        else:
            lignes.append("MCP Freefall injoignable : " + (self.derniere_erreur or "raison inconnue"))
        if self.binaire:
            rv = self.lancer_cli(["--version"], timeout=5)
            if rv.get("ok") and rv.get("sortie", "").strip():
                self.version = rv["sortie"].strip().splitlines()[0][:80]
                infos["version"] = self.version
            doc = self.lancer_cli(["doctor"], timeout=12)
            infos["doctor"] = doc.get("sortie", "")
            lignes.append("CLI freefall : " + self.binaire)
            if doc.get("sortie"):
                lignes.append(doc["sortie"])
        else:
            lignes.append("Commande freefall introuvable (installe Freefall ou renseigne FREEFALL_BIN).")
        if not infos["mcp"]:
            lignes.append("Verifie que Freefall tourne, que FREEFALL_MCP_TOKEN (32+ caracteres) est dans .env "
                          "et que freefall mcp --http 127.0.0.1:8766 peut demarrer.")
        return {"ok": True, "texte": "\n".join(lignes), "donnees": infos}

    def capacites(self):
        if not self.assurer():
            return {"ok": False, "erreur": "Freefall MCP injoignable : " + (self.derniere_erreur or "inconnu"),
                    "donnees": {"outils": [], "outils_journal": self.outils}}
        outils = self.rafraichir_outils()
        return {
            "ok": True,
            "texte": str(len(outils)) + " outil(s) MCP Freefall : " + ", ".join(x["nom"] for x in outils),
            "donnees": {"outils": outils, "transport": self.transport, "mcp_url": self.url_propre()},
        }

    def modeles(self):
        if not self.binaire:
            return {"ok": False, "erreur": "Commande freefall introuvable : renseigne FREEFALL_BIN ou installe Freefall."}
        r = self.lancer_cli(["models", "--json"], timeout=25)
        if not r.get("ok"):
            return {"ok": False, "erreur": "freefall models a echoue : " + (r.get("sortie") or "erreur")[:300]}
        texte = r.get("sortie") or ""
        donnees = None
        try:
            donnees = json.loads(texte)
        except ValueError:
            debut = texte.find("{")
            if debut < 0:
                debut = texte.find("[")
            if debut >= 0:
                try:
                    donnees = json.loads(texte[debut:])
                except ValueError:
                    donnees = None
        sortie = {"ok": True, "texte": texte[:4000]}
        if donnees is not None:
            sortie["donnees"] = donnees
        return sortie

    def appel_outil(self, outil, args):
        if not self.assurer():
            # Deuxieme chance apres un arret du serveur MCP local.
            self.dernier_test = 0
            if not self.assurer():
                raise ConnectionError("Freefall MCP injoignable : " + (self.derniere_erreur or "inconnu"))
        try:
            resultat = self.client.appel("tools/call", {"name": outil, "arguments": args or {}}, timeout=90)
        except ConnectionError as e:
            # Le serveur local s'est arrete ou a redemarre : on jette le client
            # mort et on se reconnecte (HTTP puis stdio).
            self.reinitialiser()
            if not self.tenter_connexion():
                raise ConnectionError("Freefall MCP injoignable : " + (self.derniere_erreur or str(e)[:160])) from e
            # Les commandes qui agissent sur le PC ne sont JAMAIS rejouees a
            # l'aveugle (un clic ou une saisie en double serait dangereux).
            if outil in ("freefall_act", "freefall_point", "freefall_run_task"):
                raise ConnectionError("Freefall MCP s'est reconnecte apres un arret : relance la demande (elle n'a pas ete rejouee pour eviter un doublon).") from e
            resultat = self.client.appel("tools/call", {"name": outil, "arguments": args or {}}, timeout=90)
        normalise = normaliser_resultat_mcp(resultat)
        donnees = normalise.get("donnees")
        if isinstance(donnees, dict):
            mode = str(donnees.get("mode") or "")
            if mode in MODES:
                self.mode = mode
            prov = str(donnees.get("provider") or "")
            if prov:
                self.provider = prov[:120]
        if outil == "freefall_set_mode" and isinstance(args, dict) and args.get("mode") in MODES:
            self.mode = args["mode"]
        return normalise

    def executer(self, outil, args):
        if outil == "freefall_diagnostic":
            return self.diagnostic()
        if outil == "freefall_capacites":
            return self.capacites()
        if outil == "freefall_modeles":
            return self.modeles()
        if outil not in OUTILS_MCP:
            return {"ok": False, "erreur": "outil Freefall inconnu : " + str(outil)}
        return self.appel_outil(outil, args if isinstance(args, dict) else {})

    def infos_etat(self):
        return {
            "transport": self.transport or "aucun",
            "mcp": self.client is not None,
            "cli": bool(self.binaire),
            "version": self.version or "",
            "plateforme": sys.platform,
            "mode": self.mode or None,
            "provider": self.provider or None,
            "mcp_url": self.url_propre(),
            "outils": self.outils or [],
            "message": self.derniere_erreur[:300] if self.client is None else "",
        }

    def fermer(self):
        if self.client is not None and isinstance(self.client, McpStdio):
            self.client.fermer()
        if self.proc_mcp is not None:
            try:
                self.proc_mcp.terminate()
            except Exception:  # noqa: BLE001
                pass
            self.proc_mcp = None


# ---------------------------------------------------------------------------
#  Boucle principale
# ---------------------------------------------------------------------------

def principal():
    charger_env()
    if not CLE:
        log("Cle JARVIS introuvable : ajoute JARVIS_CLE dans .env a cote de agent_pc.py.")
        return 1
    client = McpFreefall()
    log("Pont Freefall pret (version " + FREEFALL_PC_VERSION + "). Cle JARVIS chargee.")
    log("MCP : " + client.url_propre() + (" (jeton present)" if len(client.token) >= 32 else " (jeton FREEFALL_MCP_TOKEN a ajouter)"))
    if client.binaire:
        log("Commande freefall : " + client.binaire)
    else:
        log("Commande freefall introuvable pour l'instant (MCP HTTP peut suffire).")
    premiere = True
    en_attente = None
    try:
        while True:
            try:
                # Un resultat deja execute mais non transmis (reseau coupe) est
                # renvoye en priorite : la commande n'est jamais perdue ni rejouee.
                if en_attente is not None:
                    post("/freefall/agent", en_attente, timeout=30)
                    en_attente = None
                    continue
                if client.client is None and (premiere or time.time() - client.dernier_test > 25):
                    client.tenter_connexion()
                premiere = False
                rep = post("/freefall/agent", {"action": "poll", "infos": client.infos_etat()}, timeout=28)
                cmd = rep.get("commande") if isinstance(rep, dict) else None
                if cmd:
                    outil = str(cmd.get("outil") or "")
                    args = cmd.get("args") if isinstance(cmd.get("args"), dict) else {}
                    log("commande : " + outil)
                    try:
                        res = client.executer(outil, args)
                        ok = bool(res.get("ok", True))
                        erreur = "" if ok else str(res.get("erreur") or res.get("texte") or "erreur Freefall")[:400]
                    except Exception as e:  # noqa: BLE001
                        log("echec " + outil + " : " + type(e).__name__ + " : " + str(e)[:200])
                        res = {"ok": False, "erreur": type(e).__name__ + " : " + str(e)[:300]}
                        ok = False
                        erreur = str(res.get("erreur") or "")[:400]
                    en_attente = {"action": "resultat", "id": cmd.get("id"), "ok": ok, "resultat": res, "erreur": erreur}
                    post("/freefall/agent", en_attente, timeout=30)
                    en_attente = None
                    continue
                time.sleep(1.1)
            except urllib.error.HTTPError as e:
                log("Le serveur JARVIS a refuse (" + str(e.code) + "). Verifie JARVIS_CLE.")
                time.sleep(3)
            except Exception as e:  # noqa: BLE001
                if en_attente is not None:
                    log("Resultat non transmis, nouvel essai au prochain tour : " + type(e).__name__ + " : " + str(e)[:120])
                else:
                    log("Reseau ou erreur : " + type(e).__name__ + " : " + str(e)[:160])
                time.sleep(2)
    except KeyboardInterrupt:
        print("\nArrete.")
    finally:
        client.fermer()
    return 0


if __name__ == "__main__":
    sys.exit(principal())
