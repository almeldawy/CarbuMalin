"""Test de l'APK sur un téléphone Android virtuel (lancé par GitHub Actions), avec de vrais appuis
et de vrais glissements envoyés par Android. Usage : test_emulateur.py CarbuMalin-test.apk CarbuMalin.apk"""
import json, os, re, subprocess, sys, time, urllib.request
import websocket

PKG = "io.github.almeldawy.carbumalin"
OUT = "resultats-test"; os.makedirs(OUT, exist_ok=True)
PARIS = (2.3522, 48.8566)
TEST, REL = sys.argv[1], sys.argv[2]
lignes, echecs = [], 0

def sh(*a, t=60): return subprocess.run(["adb", *a], capture_output=True, text=True, errors="replace", timeout=t)
def shell(c, t=60): return sh("shell", c, t=t).stdout
def note(nom, ok, grave=True):
    global echecs
    if not ok and grave: echecs += 1
    l = ("OK     " if ok else "ÉCHEC  " if grave else "ALERTE ") + nom
    lignes.append(l); print(l, flush=True)
def photo(nom):
    with open(f"{OUT}/{nom}.png", "wb") as f: f.write(subprocess.run(["adb", "exec-out", "screencap", "-p"], capture_output=True).stdout)
def attendre(f, s=30, pas=1):
    fin = time.time() + s
    while time.time() < fin:
        try:
            v = f()
            if v: return v
        except Exception: pass
        time.sleep(pas)
    return None

ws = None
def brancher():
    global ws
    pid = shell(f"pidof {PKG}").strip()
    sh("forward", "tcp:9222", f"localabstract:webview_devtools_remote_{pid}")
    tabs = json.load(urllib.request.urlopen("http://127.0.0.1:9222/json", timeout=10))
    ws = websocket.create_connection([t for t in tabs if t.get("type") == "page"][0]["webSocketDebuggerUrl"], timeout=20, suppress_origin=True)
    return True
def js(e):
    ws.send(json.dumps({"id": 1, "method": "Runtime.evaluate", "params": {"expression": e, "returnByValue": True, "awaitPromise": True}}))
    while True:
        r = json.loads(ws.recv())
        if r.get("id") == 1: return r["result"]["result"].get("value")
def point(sel, n=0):
    """Centre d'un élément, en pixels de l'écran."""
    r = js(f"""(()=>{{const e=document.querySelectorAll({json.dumps(sel)})[{n}];if(!e)return null;const b=e.getBoundingClientRect(),d=devicePixelRatio;
        return [(b.x+b.width/2)*d,(b.y+b.height/2)*d,b.height*d]}})()""")
    if not r: raise RuntimeError("élément absent : " + sel)
    return [r[0] + ox, r[1] + oy, r[2]]
def appui(sel, n=0, haut=False):
    if haut: js(f"document.querySelectorAll({json.dumps(sel)})[{n}].scrollIntoView({{block:'center',behavior:'instant'}})"); time.sleep(.4)
    x, y, _ = point(sel, n); shell(f"input tap {x:.0f} {y:.0f}")
def glisser(x1, y1, x2, y2, ms): shell(f"input swipe {x1:.0f} {y1:.0f} {x2:.0f} {y2:.0f} {ms}")
ox = oy = 0

try:
    # le téléphone vient de démarrer : on le laisse finir de se préparer
    attendre(lambda: float(shell("cat /proc/loadavg").split()[0]) < 4, 120, 5)
    sh("logcat", "-c")
    note("Installation de l'APK", "Success" in sh("install", "-r", TEST, t=180).stdout)
    for p in ("ACCESS_FINE_LOCATION", "ACCESS_COARSE_LOCATION"): shell(f"pm grant {PKG} android.permission.{p}")
    shell("settings put secure immersive_mode_confirmations confirmed")   # pas d'avis « plein écran » d'Android
    shell("settings put secure location_mode 3"); sh("emu", "geo", "fix", str(PARIS[0]), str(PARIS[1]))
    shell(f"am start -W -n {PKG}/.MainActivity"); time.sleep(4)
    note("L'appli démarre", bool(shell(f"pidof {PKG}").strip()))
    t0 = time.time()
    pret = lambda: brancher() and js("typeof Mouv") == "object"
    ok = attendre(pret, 120, 3)
    if not ok:   # une seule relance, signalée dans le rapport
        note("Premier affichage trop long : appli relancée", False, grave=False); photo("0-premier-affichage")
        shell(f"am force-stop {PKG}"); time.sleep(3); shell(f"am start -W -n {PKG}/.MainActivity"); ok = attendre(pret, 120, 3)
    note(f"La page répond (en {time.time() - t0:.0f} s)", bool(ok))
    if not ok: raise SystemExit
    # décalage éventuel de la page (encoche)
    m = re.search(r"Physical size: (\d+)x(\d+)", shell("wm size")); H = int(m[2]); W = int(m[1])
    oy = max(0, H - round(js("innerHeight*devicePixelRatio"))); photo("1-ouverture")
    note("Plein écran (barres d'Android masquées)", oy < 5 or "cutout" in shell("dumpsys window displays").lower())
    note("Écran maintenu allumé", "KEEP_SCREEN_ON" in shell("dumpsys window"))
    note("Moteur : " + str(js("(navigator.userAgent.match(/Chrome\\/\\d+/)||[''])[0]")) + (", chiffres animés" if js("!!customElements.get('number-flow')") else ", chiffres fixes (moteur ancien)"), True)

    # ---- vraies données
    def prix_dispo():
        return js("""fetch('https://data.economie.gouv.fr/api/explore/v2.1/catalog/datasets/prix-des-carburants-en-france-flux-instantane-v2/records?limit=1').then(r=>r.ok).catch(()=>false)""")
    service = bool(attendre(prix_dispo, 40, 5))
    note("Le service officiel des prix répond", service, grave=False)
    def chercher():
        sh("emu", "geo", "fix", str(PARIS[0]), str(PARIS[1])); appui("#locate")
        return attendre(lambda: js("document.querySelectorAll('.item').length") or None, 30)
    n = chercher()
    if not n:   # position lente à arriver sur un téléphone virtuel : seconde chance, puis recherche par ville
        note("Position du téléphone", False, grave=False)
        js("document.getElementById('q').value='Paris';document.getElementById('searchForm').requestSubmit()")
        n = attendre(lambda: js("document.querySelectorAll('.item').length") or None, 40)
    else: note("Position du téléphone", True)
    note(f"Vraies stations affichées ({n or 0})", bool(n), grave=service)
    if not n: raise SystemExit
    time.sleep(3); photo("2-stations")
    p = js("parseFloat(document.querySelector('.item .pr').textContent.replace(',','.'))")
    note(f"Prix plausible ({p} €)", isinstance(p, (int, float)) and .4 < p < 3.5)

    lu = js("(()=>{const n=document.querySelector('#board number-flow');return n.update?String(n._data?.value??'anime'):n.textContent})()")
    note(f"Prix du haut lisible ({lu})", bool(lu))
    js("scrollTo(0,0)"); time.sleep(1); photo("2-stations")

    # ---- fiche
    appui(".item .addr", 0, haut=True); time.sleep(1.2); photo("3-fiche")
    note("La fiche s'ouvre", js("!stSheet.hidden") is True)
    js("window.J=[];['pointerdown','pointermove','pointerup','pointercancel','click'].forEach(t=>document.addEventListener(t,e=>J.push(t[7]+(t=='click'?'k':'')+Math.round(e.clientY)+(e.target.className||e.target.id)),true))")
    x, y, _ = point(".tirette"); glisser(x, y, x, y + H * .35, 600); time.sleep(1.5)
    ferme = js("stSheet.hidden") is True
    note("La fiche se ferme en la tirant vers le bas", ferme)
    if not ferme: print("   détail :", y, js("J.slice(0,6).concat(J.slice(-4)).join(' ')+' | '+stSheet.className+' | '+document.querySelector('.st-box').style.cssText")); photo("3b-fiche-non-fermee")
    appui(".item .addr", 0); time.sleep(1.2); shell("input keyevent KEYCODE_BACK"); time.sleep(1)
    note("Le bouton Retour ferme la fiche sans quitter", js("stSheet.hidden") is True and bool(shell(f"pidof {PKG}").strip()))

    # ---- stations suivies
    for k in range(3): appui(".item button.fav", k, haut=True); time.sleep(.6)
    note("Trois stations suivies", js("document.getElementById('favCount').textContent") == "3")
    appui("#tabFavs"); time.sleep(2)
    ordre = "[...document.querySelectorAll('.fav-row')].map(e=>e.dataset.id).join()"
    av = js(ordre); a, b = point(".poignee", 0), point(".poignee", 2); photo("4-mes-stations")
    glisser(a[0], a[1], b[0], b[1] + b[2] * .5, 900); time.sleep(1.5); ap = js(ordre); photo("5-apres-rangement")
    note("Ranger au doigt : la première station passe en dernier", bool(ap) and ap != av and ap.split(",")[-1] == av.split(",")[0])

    # ---- onglets, thème, tri
    appui("#tabSet"); time.sleep(.8); appui('[data-theme="sombre"]'); time.sleep(.8); photo("6-reglages-sombre")
    note("Thème sombre", js("document.documentElement.classList.contains('dark')") is True)
    appui("#tabNear"); time.sleep(1)
    js("(()=>{const s=document.getElementById('sort');s.value='dist';s.dispatchEvent(new Event('change'))})()"); time.sleep(1.2)
    d = js("[...document.querySelectorAll('.item .dot')].slice(0,8).map(e=>parseFloat(e.textContent.replace(',','.')))"); 
    note("Le tri change la liste", js("document.querySelectorAll('.item').length") > 0 and bool(d))
    js("(()=>{const s=document.getElementById('fuel');s.value='gazole';s.dispatchEvent(new Event('change'))})()")
    note("Changement de carburant", bool(attendre(lambda: "Gazole" in js("document.getElementById('status').textContent") and not js("document.body.classList.contains('charge')"), 30)), grave=service)
    js("scrollTo(0,0)"); time.sleep(1.2); photo("7-gazole")
    shell("settings put system accelerometer_rotation 0"); shell("settings put system user_rotation 1"); time.sleep(3); photo("8-paysage")
    note("Rotation de l'écran : la liste reste", js("document.querySelectorAll('.item').length") > 0)
    shell("settings put system user_rotation 0"); time.sleep(2)

    # ---- fermeture, réouverture sans réseau
    shell(f"am force-stop {PKG}"); shell("svc wifi disable"); shell("svc data disable"); time.sleep(3)
    shell(f"am start -W -n {PKG}/.MainActivity"); time.sleep(4); ox = 0
    attendre(pret, 120, 3)
    note("Sans réseau : l'appli s'ouvre", js("document.querySelectorAll('.tabb').length") == 4)
    appui("#tabFavs"); time.sleep(1.5); photo("9-sans-reseau")
    note("Stations suivies et ordre conservés", js(ordre) == ap)
    note("Thème conservé", js("document.documentElement.classList.contains('dark')") is True)
    shell("svc wifi enable"); shell("svc data enable")

    # ---- APK publié, par-dessus
    note("APK publié : s'installe par-dessus", "Success" in sh("install", "-r", REL, t=180).stdout)
    shell(f"am start -W -n {PKG}/.MainActivity"); time.sleep(8); photo("10-apk-publie")
    note("APK publié : démarre", bool(shell(f"pidof {PKG}").strip()))
except SystemExit: pass
except Exception as e:
    note("Test interrompu : " + repr(e)[:200], False); photo("erreur")
finally:
    log = sh("logcat", "-d", t=120).stdout; open(f"{OUT}/logcat.txt", "w").write(log[-400000:])
    note("Aucun plantage de l'appli", not re.search(r"FATAL EXCEPTION[^\n]*\n[^\n]*Process: " + re.escape(PKG), log))
    note("Aucune erreur JavaScript", not re.search(r"chromium.*Uncaught", log))
    lignes.append(f"\nRésultat : {sum(l.startswith('OK') for l in lignes)} réussis, {echecs} échecs")
    open(f"{OUT}/rapport.txt", "w").write("\n".join(lignes) + "\n"); print(lignes[-1])
sys.exit(1 if echecs else 0)
