import re
exec(open(__import__('os').path.join(__import__('os').path.dirname(__file__),'test_site.py')).read().split("ok = fail = 0")[0])
ok=fail=0
def check(n,c):
    global ok,fail
    print(("  ✓ " if c else "  ✗ ")+n); ok+=bool(c); fail+=(not c)
INIT = """window.__shared=[];window.CarbuAndroid={shareText:function(t,u){window.__shared.push([t,u]);return true},versionCode:function(){return 5},versionName:function(){return '2.5'},site:function(){return ''},copy:function(){return true},openUrl:function(){}};"""
with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    ctx = b.new_context(viewport={"width": 390, "height": 844}, user_agent="Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/130 Mobile Safari/537.36 CarbuMalinApp/2.5",
                        geolocation={"latitude": PARIS[0], "longitude": PARIS[1]}, permissions=["geolocation"], is_mobile=True, has_touch=True)
    ctx.add_init_script(INIT)
    pg = ctx.new_page(); errs=[]; pg.on("pageerror", lambda e: errs.append(str(e)))
    def h2(route):
        if "api.github.com" in route.request.url:
            return route.fulfill(status=200, content_type="application/json", headers={"Access-Control-Allow-Origin": "*"}, body='{"tag_name":"apk-9"}')
        return handle(route)
    pg.route(re.compile(r"^https://(?!127\.0\.0\.1).*"), h2)
    pg.goto("http://127.0.0.1:8765/index.html"); pg.wait_for_timeout(800)
    check("APK : pas de bouton Installer", not pg.is_visible("#installRow") and not pg.is_visible(".install-link"))
    check("APK : bandeau nouvelle version (9 > 5)", pg.is_visible("#updateBar"))
    pg.click("#locate"); pg.wait_for_timeout(1500)
    pg.click("#share"); 
    sh = pg.evaluate("window.__shared")
    check("APK : partage par Android avec lien du site", sh and sh[0][1].startswith("https://almeldawy.github.io/CarbuMalin/?"))
    pg.locator(".item .addr").first.click(); pg.wait_for_timeout(200)
    r = pg.evaluate("window.carbuBack()"); pg.wait_for_timeout(300)
    check("APK : Retour ferme la fiche", r is True and not pg.is_visible("#stSheet"))
    check("APK : Retour sans fenêtre → quitter", pg.evaluate("window.carbuBack()") is False)
    check("APK : aucune erreur", not errs)
    b.close()
srv.terminate()
print(ok, "réussis,", fail, "échoués")
