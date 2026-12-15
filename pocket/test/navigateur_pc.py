#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Test hors Chrome du pilotage navigateur de agent_pc.py.

Un faux Chrome repond sur HTTP (/json/*) et WebSocket (DevTools Protocol) :
on verifie le handshake, les trames, les actions nav_* et les commandes CDP
envoyees (navigation, clic a la bonne position, saisie, touche, capture).
"""
import base64
import hashlib
import importlib.util
import json
import os
import sys
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

RACINE = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
AGENT = os.path.join(RACINE, "agent_pc.py")
GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"

spec = importlib.util.spec_from_file_location("agent_pc", AGENT)
agent = importlib.util.module_from_spec(spec)
spec.loader.exec_module(agent)

APPELS = []
CIBLES = []
PORT = {"valeur": 0}


def cible(i, titre="Page test", url="https://exemple.fr/"):
    return {"id": i, "type": "page", "title": titre, "url": url,
            "webSocketDebuggerUrl": "ws://127.0.0.1:" + str(PORT["valeur"]) + "/devtools/page/" + i}


def ws_envoyer(sock, texte):
    charge = texte.encode("utf-8")
    tete = bytes([0x81])
    n = len(charge)
    if n < 126:
        tete += bytes([n])
    elif n < 65536:
        tete += bytes([126]) + n.to_bytes(2, "big")
    else:
        tete += bytes([127]) + n.to_bytes(8, "big")
    sock.sendall(tete + charge)


def ws_lire(sock, n):
    morceaux = b""
    while len(morceaux) < n:
        m = sock.recv(n - len(morceaux))
        if not m:
            raise ConnectionError("connexion fermee")
        morceaux += m
    return morceaux


def ws_lire_trame(sock):
    b0, b1 = ws_lire(sock, 2)
    opcode = b0 & 0x0F
    masque = bool(b1 & 0x80)
    n = b1 & 0x7F
    if n == 126:
        n = int.from_bytes(ws_lire(sock, 2), "big")
    elif n == 127:
        n = int.from_bytes(ws_lire(sock, 8), "big")
    cle = ws_lire(sock, 4) if masque else b""
    charge = ws_lire(sock, n)
    if masque:
        charge = bytes(b ^ cle[i % 4] for i, b in enumerate(charge))
    return opcode, charge


def repondre_cdp(methode, params):
    if methode == "Runtime.evaluate":
        expr = str(params.get("expression") or "")
        if expr == "document.readyState":
            return {"result": {"type": "string", "value": "complete"}}
        if "JSON.stringify({etat" in expr:
            valeur = json.dumps({"etat": "complete", "url": "https://exemple.fr/"})
            return {"result": {"type": "string", "value": valeur}}
        if "JSON.stringify({titre" in expr:
            valeur = json.dumps({"titre": "Page test", "url": "https://exemple.fr/", "texte": "Bonjour\n\nMonde"})
            return {"result": {"type": "string", "value": valeur}}
        if "querySelectorAll" in expr:
            return {"result": {"type": "string", "value": json.dumps({"x": 120.5, "y": 64.0, "texte": "Valider"})}}
        if "activeElement" in expr:
            return {"result": {"type": "string", "value": "champ text"}}
        return {"result": {"type": "boolean", "value": True}}
    if methode == "Page.getNavigationHistory":
        return {"entries": [{"id": 1, "url": "https://avant.fr/"}, {"id": 2, "url": "https://exemple.fr/"}], "currentIndex": 1}
    if methode == "Page.captureScreenshot":
        return {"data": base64.b64encode(b"PNGDATA").decode("ascii")}
    if methode == "Page.navigate":
        APPELS.append(("Page.navigate", params.get("url")))
        return {"frameId": "F1", "loaderId": "L1"}
    if methode == "Page.getFrameTree":
        return {"frameTree": {"frame": {"id": "F1", "loaderId": "L1", "url": "https://exemple.fr/"}}}
    if methode == "Input.insertText":
        APPELS.append(("insertText", params.get("text")))
        return {}
    if methode == "Input.dispatchMouseEvent":
        APPELS.append(("mouse", params.get("type"), params.get("x"), params.get("y")))
        return {}
    if methode == "Input.dispatchKeyEvent":
        APPELS.append(("key", params.get("key"), params.get("type")))
        return {}
    return {}


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *args):
        pass

    def envoyer_json(self, obj, code=200):
        corps = json.dumps(obj).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(corps)))
        self.end_headers()
        self.wfile.write(corps)

    def envoyer_texte(self, texte):
        corps = texte.encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "text/plain")
        self.send_header("Content-Length", str(len(corps)))
        self.end_headers()
        self.wfile.write(corps)

    def do_PUT(self):
        if self.path.startswith("/json/new"):
            nouvelle = cible("T2", "Nouvel onglet", "about:blank")
            CIBLES.append(nouvelle)
            self.envoyer_json(nouvelle)
            return
        self.envoyer_json({"erreur": "inconnu"}, 404)

    def do_GET(self):
        if self.path.startswith("/devtools/page/") and self.headers.get("Upgrade", "").lower() == "websocket":
            cle = self.headers.get("Sec-WebSocket-Key", "")
            accept = base64.b64encode(hashlib.sha1((cle + GUID).encode("ascii")).digest()).decode("ascii")
            self.connection.sendall((
                "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                "Sec-WebSocket-Accept: " + accept + "\r\n\r\n").encode("ascii"))
            self.boucle_ws()
            self.close_connection = True
            return
        if self.path == "/json/version":
            self.envoyer_json({"Browser": "MockChrome/1.0",
                               "webSocketDebuggerUrl": "ws://127.0.0.1:" + str(PORT["valeur"]) + "/devtools/browser/mock"})
            return
        if self.path == "/json/list":
            self.envoyer_json(list(CIBLES))
            return
        if self.path.startswith("/json/activate/"):
            self.envoyer_texte("Target activated")
            return
        if self.path.startswith("/json/close/"):
            ident = self.path.rsplit("/", 1)[-1]
            CIBLES[:] = [c for c in CIBLES if c["id"] != ident]
            self.envoyer_texte("Target is closing")
            return
        self.envoyer_json({"erreur": "inconnu"}, 404)

    def boucle_ws(self):
        while True:
            try:
                opcode, charge = ws_lire_trame(self.connection)
            except Exception:
                return
            if opcode == 0x8:
                return
            if opcode != 0x1:
                continue
            try:
                msg = json.loads(charge.decode("utf-8"))
            except ValueError:
                continue
            methode = str(msg.get("method") or "")
            res = repondre_cdp(methode, msg.get("params") or {})
            # Des evenements avant la reponse : le client doit les mettre en tampon
            # et attendre celui du bon document (loaderId) apres Page.navigate.
            evenements = [{"method": "Page.loadEventFired", "params": {}}]
            if methode == "Page.navigate":
                evenements.append({"method": "Page.lifecycleEvent", "params": {
                    "frameId": "F1", "loaderId": res.get("loaderId", ""), "name": "DOMContentLoaded"}})
            if methode in ("Page.navigateToHistoryEntry", "Page.reload"):
                evenements.append({"method": "Page.domContentEventFired", "params": {"timestamp": 1}})
            for ev in evenements:
                ws_envoyer(self.connection, json.dumps(ev))
            ws_envoyer(self.connection, json.dumps({"id": msg.get("id"), "result": res}))


def main():
    # 1. Refus avant tout lancement de navigateur.
    for mauvaise in ("javascript:alert(1)", "fichier:///C:/Windows/win.ini", "chrome://settings", "pas une url"):
        try:
            agent.nav_ouvrir(mauvaise)
            print("ECHEC url acceptee :", mauvaise)
            return 1
        except ValueError:
            pass
    for fonction, arg in ((agent.nav_touche, "executer"), (agent.nav_defiler, "gauche"), (agent.nav_onglet, "supprimer")):
        try:
            fonction(arg)
            print("ECHEC cible acceptee :", arg)
            return 1
        except ValueError:
            pass

    # 2. Faux Chrome : HTTP + WebSocket DevTools.
    serveur = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    PORT["valeur"] = serveur.server_address[1]
    CIBLES.append(cible("T1"))
    threading.Thread(target=serveur.serve_forever, daemon=True).start()
    agent.PORT_CDP = PORT["valeur"]
    agent.demarrer_navigateur = lambda: False
    agent._CIBLE["id"] = ""
    os.environ["USERPROFILE"] = tempfile.mkdtemp(prefix="jarvis-nav-")

    r = agent.nav_ouvrir("https://exemple.fr/page")
    assert "page ouverte" in r, r
    r = agent.nav_lire("")
    assert "Titre : Page test" in r and "Bonjour" in r and "https://exemple.fr/" in r, r
    r = agent.nav_cliquer("Valider")
    assert "Valider" in r, r
    r = agent.nav_taper("bonjour")
    assert "texte saisi" in r and "champ text" in r, r
    r = agent.nav_touche("Entrée")
    assert "entree" in r, r
    r = agent.nav_defiler("bas")
    assert "bas" in r, r
    r = agent.nav_onglet("liste")
    assert "Page test" in r and "Onglets ouverts" in r, r
    r = agent.nav_onglet("nouveau")
    assert "nouvel onglet" in r, r
    assert agent._CIBLE["id"] == "T2", agent._CIBLE
    r = agent.nav_onglet("fermer")
    assert "onglet ferme" in r, r
    r = agent.nav_retour("")
    assert "precedente" in r, r
    r = agent.nav_rafraichir("")
    assert "rechargee" in r, r
    r = agent.nav_capture("")
    assert os.path.exists(r) and r.endswith(".png"), r

    assert any(a[0] == "Page.navigate" and a[1] == "https://exemple.fr/page" for a in APPELS), APPELS
    assert ("insertText", "bonjour") in APPELS, APPELS
    clics = [a for a in APPELS if a[0] == "mouse" and a[1] == "mousePressed"]
    assert clics and abs(clics[0][2] - 120.5) < 0.01 and abs(clics[0][3] - 64.0) < 0.01, APPELS
    assert any(a[0] == "key" and a[1] == "Enter" and a[2] == "keyDown" for a in APPELS), APPELS
    assert any(a[0] == "key" and a[1] == "Enter" and a[2] == "keyUp" for a in APPELS), APPELS
    serveur.shutdown()
    print("NAV_OK")
    return 0


if __name__ == "__main__":
    sys.exit(main())
