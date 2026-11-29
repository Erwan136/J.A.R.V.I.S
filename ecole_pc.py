# ecole_pc.py - EcoleDirecte depuis le PC, puis envoi a JARVIS
#
# Le site ne peut pas joindre EcoleDirecte (ecoledirecte bloque les hebergeurs),
# c'est donc le PC qui se connecte avec l'IP de la maison, et qui pousse le
# releve au site. JARVIS s'en sert ensuite sur le telephone et sur Telegram.
#
# 1) une fois :   .\.venv\Scripts\python.exe ecole_pc.py
# 2) en veille :  .\.venv\Scripts\python.exe ecole_pc.py --boucle
#    (rafraichit toutes les 2 heures, laisse la fenetre ouverte)
# 3) verifier :   .\.venv\Scripts\python.exe ecole_pc.py --etat
#
# .env doit contenir : ECOLEDIRECTE_ID, ECOLEDIRECTE_MDP (deja presents)

import base64
import datetime
import html
import io
import json
import os
import re
import sys
import time
import unicodedata

import requests

try:
    from curl_cffi import requests as cr
except Exception:
    print("curl_cffi manquant :  .\\.venv\\Scripts\\pip.exe install curl_cffi")
    raise SystemExit(1)

BASE = os.path.dirname(os.path.abspath(__file__))
ENV = os.path.join(BASE, ".env")
FA = os.path.join(BASE, "ecole_fa.json")
CACHE = os.path.join(BASE, "ecole_cache.json")
API = (os.environ.get("ECOLE_API") or "https://api.ecoledirecte.com/v3").rstrip("/")
SITE = (os.environ.get("JARVIS_SITE")
        or "https://jarvis-de-poche-trhitj-preview.freebuff.site").rstrip("/")
V = "4.101.4"
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/58.0.3029.110 Safari/537.3")
DELAI = 30

MESSAGES = {
    505: "identifiant ou mot de passe refuse",
    516: "acces bloque (trop d'essais) : attends une heure",
    517: "version d'API refusee",
    520: "jeton invalide / charte a accepter",
    521: "cle expiree",
    525: "session expiree",
    535: "etablissement indisponible",
}


# ---------------------------------------------------------------- utilitaires
def lire_env():
    d = {}
    if os.path.isfile(ENV):
        for ligne in io.open(ENV, encoding="utf-8", errors="ignore"):
            ligne = ligne.strip()
            if "=" in ligne and not ligne.startswith("#"):
                k, v = ligne.split("=", 1)
                d[k.strip()] = v.strip().strip('"').strip("'")
    return d


def lire_json(chemin):
    try:
        with io.open(chemin, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return {}


def ecrire_json(chemin, objet):
    with io.open(chemin, "w", encoding="utf-8") as f:
        json.dump(objet, f, ensure_ascii=False, indent=2)


def b64(valeur):
    t = str(valeur or "")
    try:
        return base64.b64decode(t + "=" * (-len(t) % 4)).decode("utf-8")
    except Exception:
        return t


def sans_accent(txt):
    t = unicodedata.normalize("NFD", str(txt or ""))
    return "".join(c for c in t if unicodedata.category(c) != "Mn").strip().lower()


def en_clair(valeur):
    t = str(valeur or "").strip()
    if t and " " not in t:
        essai = b64(t)
        if essai != t and all(c.isprintable() or c in "\n\t" for c in essai):
            t = essai
    t = html.unescape(t)
    t = re.sub(r"<[^>]+>", " ", t)
    return " ".join(t.split())


def joli_date(iso, avec_jour=True):
    try:
        d = datetime.date.fromisoformat(str(iso)[:10])
    except Exception:
        return str(iso)[:10]
    if avec_jour:
        return ["lun", "mar", "mer", "jeu", "ven", "sam", "dim"][d.weekday()] + " " + d.strftime("%d/%m")
    return d.strftime("%d/%m")


# ---------------------------------------------------------------- EcoleDirecte
class Ecole:
    def __init__(self):
        # curl_cffi imite l'empreinte TLS de Chrome : sans elle, EcoleDirecte
        # repond 403 meme avec les bons en-tetes
        self.s = cr.Session(impersonate="chrome")
        self.cookies = {}
        self.gtk = ""
        self.token = ""
        self.twofa = ""

    def entetes(self, gtk=True, token=True, deuxfa=True):
        # Volontairement minimal : curl_cffi pose deja le User-Agent, les
        # cookies et les en-tetes Sec-* de Chrome. Les reecrire a la main
        # creait une incoherence (TLS recent + UA ancien) que le serveur
        # repere, et il repondait 403.
        h = {
            "Accept": "application/json, text/plain, */*",
            "Accept-Language": "fr-FR,fr;q=0.9",
            "Origin": "https://www.ecoledirecte.com",
            "Referer": "https://www.ecoledirecte.com/",
        }
        if gtk and self.gtk:
            h["X-GTK"] = self.gtk
        if token and self.token:
            h["X-Token"] = self.token
        if deuxfa and self.twofa:
            h["2FA-Token"] = self.twofa
        return h

    def retenir(self, r):
        self.cookies.update(r.cookies.get_dict())
        for cle, champ in (("X-GTK", "gtk"), ("X-Token", "token"), ("2FA-Token", "twofa")):
            v = r.headers.get(cle)
            if v:
                setattr(self, champ, v)
        return r

    def gtk_neuf(self):
        self.gtk = ""
        r = self.s.get(API + "/login.awp?gtk=1&v=" + V,
                       headers=self.entetes(token=False, deuxfa=False), timeout=DELAI)
        self.retenir(r)
        if not self.gtk:
            self.gtk = self.cookies.get("GTK", "")
        return self.gtk

    def post(self, chemin, corps, gtk=True):
        entetes = self.entetes(gtk=gtk)
        entetes["Content-Type"] = "application/x-www-form-urlencoded"
        r = self.s.post(API + "/" + chemin, headers=entetes,
                        data={"data": json.dumps(corps)}, timeout=DELAI)
        return self.retenir(r)

    def lire(self, chemin):
        dernier = {}
        for tentative in range(3):
            # X-GTK accompagne aussi les lectures (la bibliotheque le fait)
            entetes = self.entetes(gtk=True)
            entetes["Content-Type"] = "application/x-www-form-urlencoded"
            r = self.s.post(API + "/" + chemin, headers=entetes,
                            data={"data": "{}"}, timeout=DELAI)
            self.retenir(r)
            try:
                dernier = r.json()
            except Exception:
                return {"code": r.status_code, "message": r.text[:120]}
            # le jeton tourne a chaque reponse : il arrive aussi dans le corps
            jeton = ""
            if isinstance(dernier, dict):
                jeton = (dernier.get("token") or dernier.get("authToken")
                         or (dernier.get("data") or {}).get("token") or "")
            if jeton:
                self.token = str(jeton)
            # un 403 qui fournit un jeton neuf veut dire : reessaie avec celui-la
            if (isinstance(dernier, dict) and dernier.get("code") in (403, 520)
                    and jeton and tentative < 2):
                continue
            return dernier
        return dernier


def login(e, ident, mdp, fa, cn=None, cv=None):
    corps = {"identifiant": ident, "motdepasse": mdp, "isReLogin": False,
             "uuid": "", "fa": fa}
    if cn and cv:
        corps["cn"] = cn
        corps["cv"] = cv
    r = e.post("login.awp?v=" + V, corps)
    try:
        return r.json()
    except Exception:
        return {"code": r.status_code, "message": r.text[:120]}


def choisir(propositions, reponse):
    cible = sans_accent(reponse)
    if cible.isdigit():
        n = int(cible)
        if 1 <= n <= len(propositions):
            return n
    for i, p in enumerate(propositions, 1):
        if sans_accent(b64(p)) == cible:
            return i
    for i, p in enumerate(propositions, 1):
        if cible and cible in sans_accent(b64(p)):
            return i
    return 0


def question_securite(e, interactif):
    j = e.lire("connexion/doubleauth.awp?verbe=get&v=" + V)
    donnees = j.get("data") or {}
    question = b64(donnees.get("question"))
    propositions = donnees.get("propositions") or []
    if j.get("code") != 200 or not question or not propositions:
        return None
    print("")
    print("EcoleDirecte demande la question de securite :")
    print("  " + question)
    for i, p in enumerate(propositions, 1):
        print("  " + str(i) + ". " + b64(p))
    if not interactif:
        print("")
        print("Reponds une fois a la main avec :")
        print("  .\\.venv\\Scripts\\python.exe ecole_pc.py")
        return None
    print("")
    try:
        reponse = input("ta reponse (numero ou texte) : ").strip()
    except EOFError:
        return None
    choix = choisir(propositions, reponse)
    if not choix:
        print("'" + reponse + "' n'est pas dans la liste.")
        return None
    print("choix : " + b64(propositions[choix - 1]))
    r = e.post("connexion/doubleauth.awp?verbe=post&v=" + V,
               {"choix": propositions[choix - 1]}, gtk=False)
    d = r.json()
    cn = str((d.get("data") or {}).get("cn") or "")
    cv = str((d.get("data") or {}).get("cv") or "")
    if not cn or not cv:
        print("reponse refusee : " + str(d.get("message"))[:60])
        return None
    ecrire_json(FA, {"fa": [{"cn": cn, "cv": cv}]})
    return {"cn": cn, "cv": cv}


def devoirs(e, eid):
    d = e.lire("eleves/" + eid + "/cahierdetexte.awp?verbe=get&v=" + V)
    donnees = d.get("data")
    lignes = []
    if not isinstance(donnees, dict):
        return lignes, d
    limite = (datetime.date.today() - datetime.timedelta(days=1)).isoformat()
    for jour in sorted(donnees):
        contenu = donnees[jour]
        if isinstance(contenu, dict):
            contenu = contenu.get("matieres") or contenu.get("devoirs") or []
        if not isinstance(contenu, list):
            continue
        for t in contenu:
            if not isinstance(t, dict) or t.get("aFaire") is False:
                continue
            texte = t.get("contenu")
            if not texte and isinstance(t.get("aFaire"), dict):
                texte = t["aFaire"].get("contenu")
            texte = en_clair(texte)
            if not texte:
                continue
            if str(jour)[:10] < limite:
                continue
            lignes.append((str(jour)[:10], str(t.get("matiere") or "?"), texte))
    return lignes, d


def notes(e, eid):
    d = e.lire("eleves/" + eid + "/notes.awp?verbe=get&v=" + V)
    periode = {}
    for p in ((d.get("data") or {}).get("periodes") or []):
        if isinstance(p, dict) and (p.get("ensembleMatieres") or p.get("dateFin")):
            periode = p
    lignes = []
    for disc in ((periode.get("ensembleMatieres") or {}).get("disciplines") or []):
        if not isinstance(disc, dict):
            continue
        nom = str(disc.get("discipline") or disc.get("libelleMatiere") or disc.get("matiere") or "?")
        for n in (disc.get("notes") or [])[-2:]:
            if not isinstance(n, dict):
                continue
            valeur = n.get("valeur")
            if valeur in (None, ""):
                continue
            if isinstance(valeur, (int, float)) or str(valeur).replace(".", "").isdigit():
                val = ("%g" % float(valeur)).replace(".", ",")
            else:
                val = str(valeur)
            barre = n.get("barre")
            morceau = nom + " : " + val + "/" + (("%g" % float(barre)).replace(".", ",") if barre else "?")
            if n.get("date"):
                morceau += " le " + joli_date(n["date"], avec_jour=False)
            if n.get("devoir"):
                morceau += " (" + en_clair(n["devoir"])[:40] + ")"
            lignes.append(morceau)
    moyenne = (periode.get("ensembleMatieres") or {}).get("moyenneGenerale")
    return lignes, moyenne, d


# ---------------------------------------------------------------- le texte
def construire(compte, lignes, liste_notes, moyenne):
    nom = (str(compte.get("prenom") or "") + " " + str(compte.get("nom") or "")).strip()
    classe = str(compte.get("classeLibelle") or "").strip()
    maintenant = datetime.datetime.now()
    t = ["Releve EcoleDirecte du " + maintenant.strftime("%d/%m/%Y a %H:%M")
         + " (fait par le PC)."]
    t.append("Eleve : " + (nom or "?") + (" - " + classe if classe else ""))
    t.append("")
    if lignes:
        t.append("A FAIRE (" + str(len(lignes)) + ") :")
        for jour, matiere, contenu in lignes[:40]:
            t.append("- " + joli_date(jour) + " | " + matiere[:20] + " | " + contenu[:160])
    else:
        t.append("A FAIRE : rien pour les prochains jours.")
    t.append("")
    if liste_notes:
        t.append("DERNIERES NOTES :")
        for n in liste_notes[:20]:
            t.append("- " + n[:120])
    if isinstance(moyenne, (int, float)) or (isinstance(moyenne, str) and moyenne.strip()):
        t.append("Moyenne generale du trimestre : " + str(moyenne))
    return "\n".join(t)[:7000]


def pousser(texte, cles):
    derniere = ""
    for cle in cles:
        r = requests.post(SITE + "/ecole-sync",
                          json={"texte": texte},
                          headers={"X-Token": cle, "Content-Type": "application/json"},
                          timeout=40)
        try:
            d = r.json()
        except Exception:
            d = {"ok": False, "erreur": r.text[:120]}
        if r.ok and d.get("ok"):
            return d
        derniere = str(d.get("erreur") or ("code " + str(r.status_code)))
        if r.status_code != 401:
            break
    if "mot de passe" in derniere.lower() or "cle" in derniere.lower():
        derniere += " (ajoute JARVIS_CLE dans .env, bouton cle de l'appli, ou verifie le mot de passe du site)"
    raise RuntimeError(derniere)


# ---------------------------------------------------------------- modes
def sync(interactif, mdp, ident, cles=None):
    e = Ecole()
    gtk = e.gtk_neuf()
    if not gtk:
        print("note : jeton GTK absent, je continue quand meme.")
    memo = lire_json(FA)
    fa = memo.get("fa") or []
    j = login(e, ident, mdp, fa)
    code = j.get("code")

    if code == 250:
        rep = question_securite(e, interactif)
        if not rep:
            return 2
        e.gtk_neuf()
        j = login(e, ident, mdp, [{"cn": rep["cn"], "cv": rep["cv"]}],
                  rep["cn"], rep["cv"])
        code = j.get("code")

    if code != 200:
        print("connexion refuse : " + str(j.get("message"))[:70])
        print(MESSAGES.get(code, "code " + str(code)))
        return 1

    comptes = (j.get("data") or {}).get("accounts") or []
    if not comptes:
        print("aucun eleve rattache a ce compte.")
        return 1
    compte = comptes[0]
    eid = str(compte.get("id") or "")
    classe = str(compte.get("classeLibelle") or "").strip()
    print("connecte : " + str(compte.get("prenom")) + " " + str(compte.get("nom"))
          + ((" - " + classe) if classe else ""))
    # le jeton est a la racine de la reponse de login, pas dans le compte
    e.token = str(j.get("token") or j.get("authToken")
                  or (j.get("data") or {}).get("token") or compte.get("token") or "")

    lignes, brut_dev = devoirs(e, eid)
    if not lignes:
        print("devoirs : aucun (code " + str(brut_dev.get("code")) + ", "
              + str(brut_dev.get("message"))[:220] + ")")
        if brut_dev.get("code") == 403:
            print("")
            print("Ecole Directe a bloque l'acces automatise depuis cette adresse.")
            print("1) ouvre ecoledirecte.com dans ton navigateur et connecte-toi normalement.")
            print("2) fais le captcha si on te le demande, puis ferme le navigateur.")
            print("3) attends 30 a 60 minutes et relance Synchroniser-Ecole.cmd.")
    liste_notes, moyenne, _ = notes(e, eid)
    print("devoirs : " + str(len(lignes)) + " | notes : " + str(len(liste_notes)))

    if brut_dev.get("code") != 200 and not liste_notes:
        print("Rien n'a pu etre lu : je n'envoie rien au site.")
        print("Mieux vaut pas de donnees que de fausses donnees.")
        return 1
    texte = construire(compte, lignes, liste_notes, moyenne)
    cles = cles or [mdp]
    try:
        d = pousser(texte, cles)
    except Exception as ex:
        print("envoi au site impossible : " + str(ex)[:200])
        return 1
    print("envoye au site : " + str(d.get("longueur") or len(texte)) + " caracteres")
    ecrire_json(CACHE, {
        "quand": datetime.datetime.now().isoformat(timespec="seconds"),
        "eleve": str(compte.get("prenom")) + " " + str(compte.get("nom")),
        "devoirs": len(lignes),
        "notes": len(liste_notes),
    })
    print("")
    print("JARVIS le sait maintenant sur le telephone et sur Telegram.")
    return 0


def etat():
    c = lire_json(CACHE)
    if not c:
        print("Aucune synchronisation encore. Lance : ecole_pc.py")
        return 1
    print("dernier envoi : " + str(c.get("quand")))
    print("eleve         : " + str(c.get("eleve")))
    print("devoirs       : " + str(c.get("devoirs")) + " | notes : " + str(c.get("notes")))
    return 0


def principal():
    args = sys.argv[1:]
    e = lire_env()
    ident = (e.get("ECOLODIRECTE_ID") or "").strip()
    mdp = (e.get("ECOLODIRECTE_MDP") or "").strip()
    if "--etat" in args:
        return etat()
    if not ident or not mdp:
        print(".env : ECOLEDIRECTE_ID ou ECOLEDIRECTE_MDP manquant.")
        return 1
    cles = []
    for c in (e.get("JARVIS_CLE"), mdp):
        c = (c or "").strip()
        if c and c not in cles:
            cles.append(c)
    if "--boucle" in args:
        print("Rafraichissement toutes les 2 heures. Ctrl+C pour arreter.")
        while True:
            try:
                sync(False, mdp, ident, cles)
            except KeyboardInterrupt:
                return 0
            except Exception as ex:
                print("echec : " + str(ex)[:120])
            print("")
            time.sleep(2 * 3600)
    return sync(True, mdp, ident, cles)


if __name__ == "__main__":
    sys.exit(principal())
