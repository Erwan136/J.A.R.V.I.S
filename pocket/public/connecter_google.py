# connecter_google.py - connecte le compte Google de JARVIS sur ce PC
# Lance :  .\.venv\Scripts\python.exe connecter_google.py
import io
import json
import os
import sys

BASE = os.path.dirname(os.path.abspath(__file__))
TOKEN = os.path.join(BASE, "google_token.json")
SECRET = os.path.join(BASE, "client_secret.json")
ENV = os.path.join(BASE, ".env")

SCOPES = [
    "https://www.googleapis.com/auth/calendar",
    "https://www.googleapis.com/auth/gmail.modify",
    "https://www.googleapis.com/auth/contacts",
    "https://www.googleapis.com/auth/tasks",
    "https://www.googleapis.com/auth/drive",
]

print("== connecter le compte Google de JARVIS ==")
print()

try:
    from google_auth_oauthlib.flow import InstalledAppFlow
    from google.oauth2.credentials import Credentials
    from googleapiclient.discovery import build
except Exception as exc:
    print("libs google : MANQUANTES (" + str(exc)[:80] + ")")
    print("installe-les avec :")
    print("  .\\.venv\\Scripts\\pip install google-api-python-client google-auth-httplib2 google-auth-oauthlib")
    sys.exit(1)


def lit_env():
    d = {}
    if os.path.isfile(ENV):
        with io.open(ENV, encoding="utf-8") as f:
            for ligne in f:
                ligne = ligne.strip()
                if "=" in ligne and not ligne.startswith("#"):
                    k, v = ligne.split("=", 1)
                    d[k.strip()] = v.strip().strip('"').strip("'")
    return d


def identifiants():
    if os.path.isfile(SECRET):
        try:
            with io.open(SECRET, encoding="utf-8") as f:
                d = json.load(f)
            bloc = d.get("installed") or d.get("web") or {}
            cid = (bloc.get("client_id") or "").strip()
            sec = (bloc.get("client_secret") or "").strip()
            if cid and sec:
                print("identifiants : client_secret.json")
                return cid, sec
        except Exception as exc:
            print("client_secret.json illisible : " + str(exc)[:100])
    e = lit_env()
    cid = e.get("GOOGLE_CLIENT_ID", "").strip()
    sec = e.get("GOOGLE_CLIENT_SECRET", "").strip()
    if cid and sec:
        print("identifiants : .env")
        return cid, sec
    print("Aucun identifiant trouve.")
    print("Il faut un client OAuth (type 'Desktop app') depuis Google Cloud Console :")
    print("  https://console.cloud.google.com/apis/credentials")
    print("Puis mets client_secret.json dans ce dossier, ou les deux valeurs dans .env :")
    print("  GOOGLE_CLIENT_ID=...")
    print("  GOOGLE_CLIENT_SECRET=...")
    sys.exit(1)


client_id, client_secret = identifiants()
config = {
    "installed": {
        "client_id": client_id,
        "client_secret": client_secret,
        "auth_uri": "https://accounts.google.com/o/oauth2/auth",
        "token_uri": "https://oauth2.googleapis.com/token",
        "redirect_uris": ["http://localhost"],
    }
}

print("scopes : calendar, gmail, contacts, tasks, drive")
print()
print("Le navigateur va s'ouvrir. Choisis le compte, puis autorise tout.")
print()

flow = InstalledAppFlow.from_client_config(config, SCOPES)
cred = flow.run_local_server(port=0, prompt="consent")
with io.open(TOKEN, "w", encoding="utf-8") as f:
    f.write(cred.to_json())
print()
print("jeton enregistre : " + os.path.basename(TOKEN))

creds = Credentials.from_authorized_user_file(TOKEN, SCOPES)
print()
print("--- tests reels ---")


def essai(nom, fn):
    try:
        print(nom + " : OK - " + str(fn()))
        return True
    except Exception as exc:
        print(nom + " : ECHEC - " + str(exc)[:170])
        return False


def t_gmail():
    svc = build("gmail", "v1", credentials=creds)
    p = svc.users().getProfile(userId="me").execute()
    return p.get("emailAddress", "?") + " (" + str(p.get("messagesTotal", "?")) + " mails)"


def t_calendar():
    svc = build("calendar", "v3", credentials=creds)
    c = svc.calendarList().get(calendarId="primary").execute()
    return "agenda : " + str(c.get("summary", "?"))


def t_drive():
    svc = build("drive", "v3", credentials=creds)
    svc.files().list(pageSize=1, fields="files(id)").execute()
    return "Drive accessible"


def t_tasks():
    svc = build("tasks", "v1", credentials=creds)
    svc.tasklists().list(maxResults=1).execute()
    return "Tasks accessible"


def t_contacts():
    svc = build("people", "v1", credentials=creds)
    svc.people().connections().list(
        resourceName="people/me", pageSize=1, personFields="names").execute()
    return "Contacts accessibles"


res = {
    "Gmail": essai("Gmail    ", t_gmail),
    "Agenda": essai("Agenda   ", t_calendar),
    "Drive": essai("Drive    ", t_drive),
    "Tasks": essai("Tasks    ", t_tasks),
    "Contacts": essai("Contacts ", t_contacts),
}

print()
print("--- resume ---")
ko = [k for k, v in res.items() if not v]
if ko:
    print("Echec sur : " + ", ".join(ko))
    print("Verifie que ces API sont activees dans Google Cloud Console :")
    print("  Calendar, Gmail, People, Tasks, Drive")
else:
    print("Tout fonctionne. Ferme JARVIS et relance-le.")
