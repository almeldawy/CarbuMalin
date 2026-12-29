/* CarbuMalin : service worker
   - l'appli (page, logo, icônes) est gardée en cache pour s'ouvrir sans réseau ;
   - Leaflet, polices et tuiles de carte : cache, mis à jour en arrière-plan ;
   - prix des carburants : réseau d'abord, derniers prix connus si hors ligne.
   Changez VERSION à chaque mise à jour de index.html pour forcer le rafraîchissement. */
var VERSION = "carbumalin-v5";
var SHELL = VERSION + "-app", RUNTIME = VERSION + "-runtime", DATA = VERSION + "-prix";
var SHELL_FILES = ["./", "./index.html", "./manifest.json", "./css/style.css", "./css/mouvement.css", "./js/app.js", "./js/mouvement.js",
  "./vendor/mouvement/number-flow.js", "./vendor/mouvement/dnd-kit.js",
  "./vendor/leaflet/leaflet.js", "./vendor/leaflet/leaflet.css",
  "./fonts/barlow-condensed-latin-600-normal.woff2", "./fonts/barlow-condensed-latin-700-normal.woff2",
  "./fonts/ibm-plex-sans-latin-400-normal.woff2", "./fonts/ibm-plex-sans-latin-500-normal.woff2", "./fonts/ibm-plex-sans-latin-600-normal.woff2",
  "./logo.png", "./favicon-32.png", "./apple-touch-icon.png", "./icon-192.png", "./icon-512.png", "./icon-maskable-512.png"];
var MAX_TILES = 300, MAX_DATA = 60;

self.addEventListener("install", function (e) {
  e.waitUntil(caches.open(SHELL).then(function (c) { /* « reload » : fichiers pris sur le serveur, jamais dans la mémoire du navigateur */
    return c.addAll(SHELL_FILES.map(function (f) { return new Request(f, { cache: "reload" }); })); }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener("activate", function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k.indexOf("carbumalin-") === 0 && k.indexOf(VERSION + "-") !== 0; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

function trim(name, max) {
  return caches.open(name).then(function (c) {
    return c.keys().then(function (keys) {
      if (keys.length <= max) return;
      return Promise.all(keys.slice(0, keys.length - max).map(function (k) { return c.delete(k); }));
    });
  });
}

self.addEventListener("fetch", function (e) {
  var req = e.request;
  if (req.method !== "GET") return;
  var url = new URL(req.url);

  /* Page de l'appli : réseau d'abord (pour avoir la dernière version), sinon cache */
  if (req.mode === "navigate" && url.origin === location.origin) {
    e.respondWith(fetch(req.url, { cache: "no-cache", credentials: "same-origin" }).then(function (res) {
      var copy = res.clone();
      if (res.ok) caches.open(SHELL).then(function (c) { c.put("./index.html", copy); });
      return res;
    }).catch(function () {
      return caches.match("./index.html", { ignoreSearch: true }).then(function (r) { return r || caches.match("./"); });
    }));
    return;
  }

  /* Fichiers de l'appli : cache d'abord, mis à jour en arrière-plan */
  if (url.origin === location.origin) {
    e.respondWith(caches.open(SHELL).then(function (c) {
      return c.match(req, { ignoreSearch: true }).then(function (hit) {
        var net = fetch(req).then(function (res) { if (res.ok) c.put(req, res.clone()); return res; }).catch(function () { return hit || Response.error(); });
        return hit || net;
      });
    }));
    return;
  }

  /* Prix des carburants : réseau d'abord, derniers prix connus si hors ligne */
  if (url.hostname === "data.economie.gouv.fr") {
    e.respondWith(fetch(req).then(function (res) {
      if (res.ok) {
        var copy = res.clone();
        caches.open(DATA).then(function (c) { c.put(req, copy); }).then(function () { trim(DATA, MAX_DATA); });
      }
      return res;
    }).catch(function () {
      return caches.match(req).then(function (r) { if (r) return r; throw new Error("hors ligne"); });
    }));
    return;
  }

  /* Leaflet, polices, tuiles de carte : cache puis mise à jour en arrière-plan */
  if (/(^|\.)arcgisonline\.com$/.test(url.hostname)) {
    e.respondWith(caches.open(RUNTIME).then(function (c) {
      return c.match(req).then(function (hit) {
        var net = fetch(req).then(function (res) {
          if (res.ok || res.type === "opaque") { c.put(req, res.clone()); trim(RUNTIME, MAX_TILES); }
          return res;
        }).catch(function () { return hit || Response.error(); });
        return hit || net;
      });
    }));
  }
  /* Le reste (adresses, enseignes, itinéraires) passe directement par le réseau */
});
