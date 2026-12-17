#!/usr/bin/env python3
"""JARVIS local-first (P2.3) — petit serveur pour le PC de Monsieur.

Trois briques 100 % locales, facultatives selon ce qui est installe :
  - Ollama (Qwen / Gemma) : http://127.0.0.1:11434 (deja lance par Ollama) ;
  - faster-whisper : transcription locale (pip install faster-whisper) ;
  - Piper ou Kokoro : synthese vocale locale (facultatif).

Ce script n'est PAS l'agent PC (agent_pc.py n'est pas modifie). Il expose :
  GET  /api/tags        -> liste des modeles Ollama (sonde de presence)
  POST /api/chat        -> relais vers Ollama (modele OLLAMA_MODEL)
  POST /stt             -> audio brut -> texte (faster-whisper, si installe)
  POST /tts             -> texte -> WAV (Piper, si PIPER_BIN est configure)
  GET  /sante           -> etat des briques locales

Lancement : python pocket/local/jarvis_local.py  (port 8787 par defaut)
Variables : OLLAMA_URL, OLLAMA_MODEL, JARVIS_LOCAL_PORT, PIPER_BIN, PIPER_VOIX.
"""
import json
import os
import shutil
import subprocess
import sys
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

OLLAMA = os.environ.get("OLLAMA_URL", "http://127.0.0.1:11434").rstrip("/")
MODELE = os.environ.get("OLLAMA_MODEL", "qwen2.5:7b")
PORT = int(os.environ.get("JARVIS_LOCAL_PORT", "8787"))
PIPER_BIN = os.environ.get("PIPER_BIN", "")
PIPER_VOIX = os.environ.get("PIPER_VOIX", "")

_whisper = None


def _whisper_modele():
    global _whisper
    if _whisper is None:
        from faster_whisper import WhisperModel  # import paresseux
        taille = os.environ.get("WHISPER_MODELE", "small")
        _whisper = WhisperModel(taille, device="cpu", compute_type="int8")
    return _whisper


def _ollama(chemin, corps=None, timeout=60):
    data = None if corps is None else json.dumps(corps).encode("utf-8")
    req = urllib.request.Request(OLLAMA + chemin, data=data, headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as rep:
        return json.loads(rep.read().decode("utf-8"))


class JarvisLocal(BaseHTTPRequestHandler):
    server_version = "JarvisLocal/1.0"

    def log_message(self, fmt, *args):  # discret
        pass

    def _json(self, obj, code=200):
        brut = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(brut)))
        self.end_headers()
        self.wfile.write(brut)

    def _corps(self):
        n = int(self.headers.get("Content-Length") or 0)
        return self.rfile.read(n) if n > 0 else b""

    def do_GET(self):
        if self.path == "/sante":
            return self._json({
                "ok": True,
                "ollama": OLLAMA,
                "modele": MODELE,
                "whisper": _whisper is not None or self._module_dispo("faster_whisper"),
                "piper": bool(PIPER_BIN and shutil.which(PIPER_BIN)),
            })
        if self.path == "/api/tags":
            try:
                return self._json(_ollama("/api/tags", timeout=5))
            except Exception as e:
                return self._json({"error": str(e)}, 503)
        return self._json({"error": "chemin inconnu"}, 404)

    def do_POST(self):
        if self.path == "/api/chat":
            try:
                corps = json.loads(self._corps().decode("utf-8") or "{}")
                corps.setdefault("model", MODELE)
                corps.setdefault("stream", False)
                return self._json(_ollama("/api/chat", corps, timeout=120))
            except Exception as e:
                return self._json({"error": str(e)}, 502)
        if self.path == "/stt":
            try:
                audio = self._corps()
                if not audio:
                    return self._json({"error": "audio vide"}, 400)
                import tempfile
                with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as f:
                    f.write(audio)
                    chemin = f.name
                try:
                    segments, _ = _whisper_modele().transcribe(chemin, language="fr", vad_filter=True)
                    texte = " ".join(s.text.strip() for s in segments).strip()
                finally:
                    try:
                        os.unlink(chemin)
                    except OSError:
                        pass
                return self._json({"texte": texte})
            except Exception as e:
                return self._json({"error": "faster-whisper indisponible : " + str(e)}, 503)
        if self.path == "/tts":
            try:
                corps = json.loads(self._corps().decode("utf-8") or "{}")
                texte = str(corps.get("texte") or "").strip()
                if not texte or not PIPER_BIN or not shutil.which(PIPER_BIN):
                    return self._json({"error": "Piper non configure (PIPER_BIN)"}, 503)
                args = [PIPER_BIN, "--output_raw"] if False else [PIPER_BIN, "--output_file", "-"]
                if PIPER_VOIX:
                    args += ["--model", PIPER_VOIX]
                proc = subprocess.run(args, input=texte.encode("utf-8"), capture_output=True, timeout=30)
                if proc.returncode != 0 or not proc.stdout:
                    return self._json({"error": "Piper a echoue"}, 502)
                self.send_response(200)
                self.send_header("Content-Type", "audio/wav")
                self.send_header("Content-Length", str(len(proc.stdout)))
                self.end_headers()
                self.wfile.write(proc.stdout)
                return
            except Exception as e:
                return self._json({"error": str(e)}, 503)
        return self._json({"error": "chemin inconnu"}, 404)

    @staticmethod
    def _module_dispo(nom):
        try:
            __import__(nom)
            return True
        except Exception:
            return False


def main():
    serveur = ThreadingHTTPServer(("127.0.0.1", PORT), JarvisLocal)
    print("JARVIS local-first sur http://127.0.0.1:%d (Ollama: %s, modele: %s)" % (PORT, OLLAMA, MODELE))
    try:
        serveur.serve_forever()
    except KeyboardInterrupt:
        pass
    return 0


if __name__ == "__main__":
    sys.exit(main())
