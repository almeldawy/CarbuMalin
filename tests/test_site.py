import json, re, math, sys, subprocess, time, urllib.parse
from playwright.sync_api import sync_playwright

ROOT = sys.argv[1] if len(sys.argv) > 1 else __import__("os").path.dirname(__import__("os").path.dirname(__import__("os").path.abspath(__file__)))
srv = subprocess.Popen(["python3", "-m", "http.server", "8765", "--bind", "127.0.0.1"], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1)

PARIS = (48.8566, 2.3522); LYON = (45.764, 4.8357)
hor = json.dumps({"@automate-24-24": "", "jour": [{"@id": str(i), "@nom": "x", "@ferme": "", "horaire": {"@ouverture": "06.00", "@fermeture": "22.00"}} for i in range(1, 8)]})
def st(i, lat, lon, e10, ville, svc, gaz=None):
    return {"id": i, "geom": {"lat": lat, "lon": lon}, "e10_prix": e10, "gazole_prix": gaz or round(e10 - 0.05, 3), "sp98_prix": round(e10 + 0.12, 3),
            "e10_maj": "2026-12-28T08:00:00+00:00", "gazole_maj": "2026-12-27T08:00:00+00:00", "sp98_maj": "2026-12-28T08:00:00+00:00",
            "ville": ville, "adresse": "%d RUE TEST" % i, "cp": "75001", "horaires": hor, "horaires_automate_24_24": "Non",
            "services_service": svc}
near = [st(1000 + k, PARIS[0] + 0.01 * math.sin(k), PARIS[1] + 0.012 * math.cos(k), round(1.62 + 0.013 * k, 3), "PARIS",
           ["Lavage automatique", "Boutique alimentaire"] if k % 2 else ["Station de gonflage"]) for k in range(12)]
# le long de Paris→Lyon (ligne droite simulée) : 10 stations sur la route, 5 loin (8 km)
trip = []
for k in range(15):
    t = (k + 0.5) / 15
    lat = PARIS[0] + (LYON[0] - PARIS[0]) * t; lon = PARIS[1] + (LYON[1] - PARIS[1]) * t
    off = 0.08 if k % 3 == 2 else 0.004
    trip.append(st(2000 + k, lat + off, lon, round(1.70 - 0.01 * k, 3), "VILLE%d" % k, ["Lavage automatique"]))
ALL = near + trip

def handle(route):
    u = route.request.url
    if "data.economie.gouv.fr" in u:
        q = urllib.parse.parse_qs(urllib.parse.urlparse(u).query)
        w = q.get("where", [""])[0]; off = int(q.get("offset", ["0"])[0])
        if w.startswith("id="):
            ids = [int(x) for x in re.findall(r'id="?(\d+)', w)]
            res = [s for s in ALL if s["id"] in ids]
        else:
            pts = [(float(b), float(a), float(r)) for a, b, r in re.findall(r"POINT\(([-\d.]+) ([-\d.]+)\)'\, ([\d.]+)km", w)]
            def d(la1, lo1, la2, lo2):
                return 6371 * 2 * math.asin(math.sqrt(math.sin(math.radians(la2 - la1) / 2) ** 2 + math.cos(math.radians(la1)) * math.cos(math.radians(la2)) * math.sin(math.radians(lo2 - lo1) / 2) ** 2))
            res = [s for s in ALL if any(d(p[0], p[1], s["geom"]["lat"], s["geom"]["lon"]) <= p[2] for p in pts)]
            res.sort(key=lambda s: s["e10_prix"])
        body = {"total_count": len(res), "results": res[off:off + 100]}
        return route.fulfill(status=200, content_type="application/json", headers={"Access-Control-Allow-Origin": "*"}, body=json.dumps(body))
    if "geopf.fr" in u:
        q = urllib.parse.parse_qs(urllib.parse.urlparse(u).query)["q"][0].lower()
        c = LYON if "lyon" in q else PARIS
        lab = "Lyon" if "lyon" in q else "Paris"
        return route.fulfill(status=200, content_type="application/json", headers={"Access-Control-Allow-Origin": "*"},
                             body=json.dumps({"features": [{"geometry": {"coordinates": [c[1], c[0]]}, "properties": {"label": lab, "context": "France"}}]}))
    if "router.project-osrm.org/route" in u:
        coords = [[PARIS[1] + (LYON[1] - PARIS[1]) * i / 400, PARIS[0] + (LYON[0] - PARIS[0]) * i / 400] for i in range(401)]
        return route.fulfill(status=200, content_type="application/json", headers={"Access-Control-Allow-Origin": "*"},
                             body=json.dumps({"code": "Ok", "routes": [{"distance": 465000, "duration": 16200, "geometry": {"coordinates": coords}}]}))
    if "router.project-osrm.org/table" in u:
        n = len(u.split("/driving/")[1].split("?")[0].split(";"))
        return route.fulfill(status=200, content_type="application/json", headers={"Access-Control-Allow-Origin": "*"},
                             body=json.dumps({"code": "Ok", "distances": [[0] + [2500 + 100 * i for i in range(n - 1)]]}))
    if "overpass" in u:
        el = [{"lat": s["geom"]["lat"], "lon": s["geom"]["lon"], "tags": {"brand": ["TotalEnergies", "E.Leclerc", "Intermarché"][s["id"] % 3]}} for s in ALL]
        return route.fulfill(status=200, content_type="application/json", headers={"Access-Control-Allow-Origin": "*"}, body=json.dumps({"elements": el}))
    if "arcgisonline" in u or "api.github.com" in u:
        return route.fulfill(status=404, body="")
    return route.continue_()

ok = fail = 0
def check(name, cond):
    global ok, fail
    if cond: ok += 1; print("  ✓", name)
    else: fail += 1; print("  ✗", name)

with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    for scheme in ["light", "dark"]:
        ctx = b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, color_scheme=scheme,
                            geolocation={"latitude": PARIS[0], "longitude": PARIS[1]}, permissions=["geolocation"], is_mobile=True, has_touch=True)
        pg = ctx.new_page()
        errs = []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.on("console", lambda m: errs.append(m.text) if m.type == "error" and "404" not in m.text and "Failed to load resource" not in m.text else None)
        pg.route(re.compile(r"^https://(?!127\.0\.0\.1).*"), handle)
        pg.goto("http://127.0.0.1:8765/index.html")
        print("== mode", scheme)
        pg.click("#locate"); pg.wait_for_timeout(1500)
        n = pg.locator(".item").count()
        check("autour de moi : stations listées (%d)" % n, n == 12)
        check("enseignes rattachées", pg.locator(".item .brand").count() == 12)
        check("route par la route affichée", "par la route" in pg.inner_text("#results"))
        check("économie annuelle", "par an" in pg.inner_text("#stats"))
        check("couleurs de prix sur la carte", pg.locator(".pin-low").count() > 0 and pg.locator(".pin-high").count() > 0)
        if scheme == "light": pg.screenshot(path="/tmp/t/near.png", full_page=False)
        # filtres
        pg.click("#tabSet")
        opts = pg.locator("#brandSel option").all_inner_texts()
        check("liste des enseignes : %s" % opts, any("Leclerc" in o for o in opts))
        pg.select_option("#brandSel", "Leclerc"); pg.wait_for_timeout(200)
        pg.click("#tabNear"); pg.wait_for_timeout(100)
        nb = pg.locator(".item").count()
        check("filtre enseigne (%d)" % nb, 0 < nb < 12 and all("leclerc" in t.lower() for t in pg.locator(".item .brand").all_inner_texts()))
        pg.click("#tabSet"); pg.click("#clearFilters")
        pg.locator(".svc-chip", has_text="Lavage automatique").click(); pg.wait_for_timeout(200)
        pg.click("#tabNear"); pg.wait_for_timeout(100)
        check("filtre service (%d)" % pg.locator(".item").count(), pg.locator(".item").count() == 6)
        check("badge filtres = 1", pg.inner_text("#filterCount") == "1")
        pg.click("#tabSet"); pg.click("#clearFilters")
        pg.click('.seg [data-theme="%s"]' % ("sombre" if scheme == "dark" else "clair"))
        check("thème appliqué", pg.evaluate("document.documentElement.classList.contains('dark')") == (scheme == "dark"))
        if scheme == "dark": pg.screenshot(path="/tmp/t/reglages.png", full_page=True)
        pg.click("#tabNear")
        # fiche station
        pg.locator(".item .addr").first.click(); pg.wait_for_timeout(200)
        check("fiche station ouverte", pg.is_visible("#stSheet"))
        txt = pg.inner_text("#stBody")
        check("fiche : prix, horaires, services", "Gazole" in txt and "SP98" in txt and "aujourd’hui" in txt)
        if scheme == "light": pg.screenshot(path="/tmp/t/fiche.png")
        if scheme == "dark": pg.screenshot(path="/tmp/t/fiche-dark.png")
        pg.click("#stClose"); pg.wait_for_timeout(300)
        check("fiche fermée", not pg.is_visible("#stSheet"))
        # trajet
        pg.click("#tabTrip")
        pg.wait_for_timeout(450); pg.fill("#tripFrom", "Paris"); pg.fill("#tripTo", "Lyon"); pg.evaluate("document.activeElement.blur()")
        pg.click("#tripBox button[type=submit]"); pg.wait_for_timeout(2500)
        ids = [int(x) for x in pg.locator(".item").evaluate_all("els => els.map(e => e.dataset.id)")]
        check("trajet : stations proches seulement (%d)" % len(ids), len(ids) == 22 and not any(2000 <= i < 2015 and (i - 2000) % 3 == 2 for i in ids))
        check("trajet : km et détour", "détour ≈" in pg.inner_text("#results") and "du trajet" in pg.inner_text("#board"))
        check("trajet : tracé sur la carte", pg.locator("path.leaflet-interactive, .leaflet-overlay-pane path").count() >= 1)
        pg.select_option("#sort", "dist"); pg.wait_for_timeout(200)
        al = pg.locator(".item .dot").all_inner_texts()
        nums = [int(x.split()[0]) for x in al]
        check("tri par ordre sur le trajet", nums == sorted(nums))
        if scheme == "light": pg.screenshot(path="/tmp/t/trip.png")
        if scheme == "dark": pg.screenshot(path="/tmp/t/trip-dark.png")
        check("lien partagé (trajet)", "a=Lyon" in pg.url and "de=Paris" in pg.url)
        # favori + rechargement → mode trajet gardé
        pg.locator(".item button.fav").first.click()
        check("favori ajouté", pg.locator("#favs .fav-row").count() == 1 and pg.inner_text("#favCount") == "1")
        pg.goto("http://127.0.0.1:8765/index.html?station=1003&fuel=e10"); pg.wait_for_timeout(1800)
        check("station partagée : fiche ouverte", pg.is_visible("#stSheet") and "1003 rue test" in pg.inner_text("#stBody").lower())
        check("aucune erreur JS", not errs)
        if errs: print(errs[:5])
        ctx.close()
    # PC
    ctx = b.new_context(viewport={"width": 1280, "height": 900}, geolocation={"latitude": PARIS[0], "longitude": PARIS[1]}, permissions=["geolocation"])
    pg = ctx.new_page(); pg.route(re.compile(r"^https://(?!127\.0\.0\.1).*"), handle)
    pg.goto("http://127.0.0.1:8765/index.html?fuel=e10&a=Lyon&de=Paris"); pg.wait_for_timeout(2500)
    print(pg.inner_text("#status")); check("PC : trajet par lien partagé", pg.locator(".item").count() == 22)
    pg.screenshot(path="/tmp/t/pc.png", full_page=True)
    b.close()
srv.terminate()
print("%d réussis, %d échoués" % (ok, fail))
