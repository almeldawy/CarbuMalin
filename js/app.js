(function () {
  "use strict";
  var API = "https://data.economie.gouv.fr/api/explore/v2.1/catalog/datasets/prix-des-carburants-en-france-flux-instantane-v2/records";
  var GEO = "https://data.geopf.fr/geocodage/search";       /* Géoplateforme IGN (remplace api-adresse.data.gouv.fr) */
  var OVERPASS = "https://overpass-api.de/api/interpreter";  /* enseignes : OpenStreetMap */
  var BRAND_MATCH_KM = 0.15;
  var BRAND_TIMEOUT = 30000;
  var BRAND_KEY = "carburant-enseignes-v1";
  var BRAND_TILE = 0.25;               /* taille d'une zone de cache, en degrés (≈ 20-28 km) */
  var BRAND_TTL = 7 * 24 * 36e5;       /* enseignes gardées 7 jours */
  var PAGE = 100;          /* maximum de lignes par requête de l'API */
  var MAX_ROWS = 1000;     /* stations analysées au maximum */
  var TIMEOUT = 20000;
  var STEP = 40;           /* stations affichées par tranche */
  var PRICE_MIN = 0.4, PRICE_MAX = 3.5;  /* en dehors : erreur de saisie probable */
  var FRESH_H = 72;
  var REFRESH_MS = 15 * 60 * 1000;
  var PREFS_KEY = "carburant-prefs", POS_KEY = "carburant-pos", FAV_KEY = "carburant-favoris";
  var FAV_MAX = 10;
  var OSRM = "https://router.project-osrm.org/table/v1/driving/";  /* distances par la route */
  var ROAD_TOP = 15;           /* stations dont on calcule la distance routière */
  var ROAD_TIMEOUT = 12000;
  var HIST_KEY = "carburant-historique", HIST_DAYS = 60, TREND_DAYS = 7;
  var PLACES_KEY = "carburant-lieux";
  var PLACES = { home: { icon: Mouv.icone("home"), name: "Domicile" }, work: { icon: Mouv.icone("work"), name: "Travail" } };
  var OSRM_ROUTE = "https://router.project-osrm.org/route/v1/driving/";   /* itinéraire complet */
  var TRIP_STEP_KM = 4;        /* un point de recherche tous les 4 km le long de la route */
  var TRIP_CHUNK = 14;         /* cercles par requête */
  var TRIP_MAX_KM = 1500;
  var TRIP_KEY = "carburant-trajet";
  var SITE_URL = "https://almeldawy.github.io/CarbuMalin/";   /* adresse publique (liens partagés depuis l'APK) */
  /* Appli Android : pont natif fourni par l'APK */
  var APP = window.CarbuAndroid || null;
  if (APP) document.documentElement.classList.add("in-app");

  var FUELS = {
    e10: { key: "e10", name: "E10", apiField: "e10_prix", majField: "e10_maj", rupField: "e10_rupture_type" },
    gazole: { key: "gazole", name: "Gazole", apiField: "gazole_prix", majField: "gazole_maj", rupField: "gazole_rupture_type" },
    sp95: { key: "sp95", name: "SP95", apiField: "sp95_prix", majField: "sp95_maj", rupField: "sp95_rupture_type" },
    sp98: { key: "sp98", name: "SP98", apiField: "sp98_prix", majField: "sp98_maj", rupField: "sp98_rupture_type" },
    e85: { key: "e85", name: "E85", apiField: "e85_prix", majField: "e85_maj", rupField: "e85_rupture_type" },
    gplc: { key: "gplc", name: "GPLc", apiField: "gplc_prix", majField: "gplc_maj", rupField: "gplc_rupture_type" }
  };
  var DAY_IDS = { lundi: 1, mardi: 2, mercredi: 3, jeudi: 4, vendredi: 5, samedi: 6, dimanche: 7 };
  var DAY_NAMES = ["", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"];

  var $ = function (id) { return document.getElementById(id); };
  var nf3 = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 3, maximumFractionDigits: 3 });
  var nfGap = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 3 });
  var eur = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" });
  var eur0 = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", maximumFractionDigits: 0 });
  var km1 = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

  var state = {
    lat: null, lon: null, label: "", q: "", stations: [], total: 0, ignored: 0, shown: STEP, selected: null, ctrl: null, loadedAt: 0,
    favs: [], favData: {}, favCtrl: null, favErr: false,
    road: {}, roadOrigin: "", roadBusy: false, places: {},
    mode: "near", trip: null, tripCtrl: null,
    filters: { brand: "", svc: [] }
  };
  var map = null, layer = null, markers = {};

  function getSelectedFuel() {
    var sel = $("fuel") ? $("fuel").value : "e10";
    return FUELS[sel] || FUELS.e10;
  }

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function lower(s) { return String(s || "").toLowerCase(); }
  function setStatus(msg, isErr) { var el = $("status"); el.textContent = msg || ""; el.className = "status" + (isErr ? " err" : ""); }
  function store(key, val) { try { localStorage.setItem(key, JSON.stringify(val)); return true; } catch (e) { return false; } }
  function recall(key) { try { return JSON.parse(localStorage.getItem(key) || "null"); } catch (e) { return null; } }
  function plural(n, one, many) { return n + " " + (n > 1 ? many : one); }

  function haversine(la1, lo1, la2, lo2) {
    var R = 6371, r = Math.PI / 180;
    var dLa = (la2 - la1) * r, dLo = (lo2 - lo1) * r;
    var a = Math.sin(dLa / 2) * Math.sin(dLa / 2) + Math.cos(la1 * r) * Math.cos(la2 * r) * Math.sin(dLo / 2) * Math.sin(dLo / 2);
    return 2 * R * Math.asin(Math.sqrt(a));
  }

  function ageHours(d) { return d && !isNaN(d) ? (Date.now() - d.getTime()) / 36e5 : null; }
  function ageLabel(d) {
    var h = ageHours(d);
    if (h == null) return null;
    if (h < 1) return "mis à jour il y a moins d’1 h";
    if (h < 24) return "mis à jour il y a " + Math.round(h) + " h";
    return "mis à jour il y a " + Math.round(h / 24) + " j";
  }

  function tfetch(url, signal, ms, body) {
    var c = new AbortController(), timedOut = false;
    var t = setTimeout(function () { timedOut = true; c.abort(); }, ms || TIMEOUT);
    function onAbort() { c.abort(); }
    function done() { clearTimeout(t); if (signal) signal.removeEventListener("abort", onAbort); }
    if (signal) { if (signal.aborted) c.abort(); else signal.addEventListener("abort", onAbort); }
    var opts = { signal: c.signal };
    if (body != null) { opts.method = "POST"; opts.body = body; opts.headers = { "Content-Type": "application/x-www-form-urlencoded" }; }
    return fetch(url, opts).then(function (res) {
      done();
      if (!res.ok) {
        return res.json().catch(function () { return {}; }).then(function (j) {
          var e = new Error("Erreur " + res.status + (j && j.message ? " : " + j.message : ""));
          e.status = res.status;
          throw e;
        });
      }
      return res.json();
    }).catch(function (e) {
      done();
      if (timedOut) throw new Error("Le service met trop de temps à répondre.");
      throw e;
    });
  }

  /* ---------- Requêtes prix ---------- */

  function buildUrl(where, offset) {
    var fuel = getSelectedFuel();
    var u = new URL(API);
    u.searchParams.set("where", where);
    u.searchParams.set("order_by", fuel.apiField + " asc");
    u.searchParams.set("limit", String(PAGE));
    u.searchParams.set("offset", String(offset));
    return u.toString();
  }
  function whereCircle(lat, lon, km) {
    var fuel = getSelectedFuel();
    return fuel.apiField + " is not null and within_distance(geom, geom'POINT(" + lon.toFixed(6) + " " + lat.toFixed(6) + ")', " + km + "km)";
  }
  function whereBox(lat, lon, km) {
    var fuel = getSelectedFuel();
    var dLa = km / 111, dLo = km / (111 * Math.max(Math.cos(lat * Math.PI / 180), 0.2));
    return fuel.apiField + " is not null and in_bbox(geom, " + (lat - dLa).toFixed(6) + ", " + (lon - dLo).toFixed(6) + ", " + (lat + dLa).toFixed(6) + ", " + (lon + dLo).toFixed(6) + ")";
  }

  function fetchStations(lat, lon, km, signal) {
    function run(where) {
      return tfetch(buildUrl(where, 0), signal).then(function (first) {
        var rows = (first && first.results) || [];
        var total = first && typeof first.total_count === "number" ? first.total_count : rows.length;
        var cap = Math.min(total, MAX_ROWS), jobs = [];
        for (var off = PAGE; off < cap; off += PAGE) jobs.push(tfetch(buildUrl(where, off), signal));
        return Promise.all(jobs).then(function (pages) {
          pages.forEach(function (p) { rows = rows.concat((p && p.results) || []); });
          return { rows: rows, total: total };
        });
      });
    }
    return run(whereCircle(lat, lon, km)).catch(function (e) {
      if (e && e.status === 400) return run(whereBox(lat, lon, km));
      throw e;
    });
  }

  /* ---------- Horaires d'ouverture ---------- */

  function toMin(v) {
    var m = String(v || "").match(/^(\d{1,2})\D?(\d{2})?/);
    if (!m) return null;
    var h = parseInt(m[1], 10), mn = parseInt(m[2] || "0", 10);
    if (h > 24 || mn > 59) return null;
    return h * 60 + mn;
  }
  /* Le champ « horaires » est un JSON : { "@automate-24-24": "1", "jour": [ { "@id": "1", "@nom": "Lundi", "@ferme": "",
     "horaire": { "@ouverture": "07.00", "@fermeture": "20.00" } ou [ {...}, {...} ] }, ... ] } */
  function parseHoraires(raw) {
    var j = raw;
    if (typeof j === "string") { try { j = JSON.parse(j); } catch (e) { return null; } }
    if (!j || typeof j !== "object" || !j.jour) return null;
    var list = Array.isArray(j.jour) ? j.jour : [j.jour], days = {}, n = 0;
    list.forEach(function (d) {
      if (!d) return;
      var id = parseInt(d["@id"], 10);
      if (!(id >= 1 && id <= 7)) id = DAY_IDS[lower(d["@nom"]).trim()];
      if (!id) return;
      var ferme = d["@ferme"];
      if (ferme === "1" || ferme === 1 || ferme === true || lower(ferme) === "oui") { days[id] = []; n++; return; }
      var h = d.horaire;
      if (!h) return;   /* jour sans horaire : inconnu */
      var slots = [];
      (Array.isArray(h) ? h : [h]).forEach(function (x) {
        var o = toMin(x && x["@ouverture"]), f = toMin(x && x["@fermeture"]);
        if (o != null && f != null) slots.push([o, f]);
      });
      if (slots.length) { days[id] = slots.sort(function (a, b) { return a[0] - b[0]; }); n++; }
    });
    return n ? days : null;
  }
  function dayId(d) { var g = d.getDay(); return g === 0 ? 7 : g; }
  function hm(min) {
    var h = Math.floor(min / 60) % 24, m = min % 60;
    if (min >= 1440 || (h === 0 && m === 0)) return "minuit";
    return h + " h" + (m ? " " + (m < 10 ? "0" : "") + m : "");
  }
  /* Renvoie { open: true|false|null, label } */
  function openInfo(s, now) {
    if (s.h24) return { open: true, label: "" };
    var days = s.sched;
    if (!days) return { open: null, label: "" };
    var id = dayId(now), t = now.getHours() * 60 + now.getMinutes();
    var prev = id === 1 ? 7 : id - 1;
    var today = days[id], yest = days[prev], i, o, f;
    if (yest) for (i = 0; i < yest.length; i++) {
      o = yest[i][0]; f = yest[i][1];
      if (f < o && t < f) return { open: true, label: "ouverte · ferme à " + hm(f) };
    }
    if (today) for (i = 0; i < today.length; i++) {
      o = today[i][0]; f = today[i][1];
      if (o === f || (o === 0 && f >= 1439)) return { open: true, label: "ouverte toute la journée" };
      if (o < f && t >= o && t < f) return { open: true, label: "ouverte · ferme à " + hm(f) };
      if (f < o && t >= o) return { open: true, label: "ouverte · ferme à " + hm(f) };
    }
    if (today === undefined) return { open: null, label: "" };
    /* Fermée : chercher la prochaine ouverture sur 7 jours */
    for (var k = 0; k < 7; k++) {
      var did = ((id - 1 + k) % 7) + 1, sl = days[did];
      if (!sl) continue;
      for (i = 0; i < sl.length; i++) {
        if (k === 0 && sl[i][0] <= t) continue;
        var when = k === 0 ? "" : k === 1 ? "demain " : DAY_NAMES[did] + " ";
        return { open: false, label: "fermée · ouvre " + when + "à " + hm(sl[i][0]) };
      }
    }
    return { open: false, label: "fermée" };
  }

  /* ---------- Normalisation ---------- */

  function normalize(r, lat0, lon0) {
    var la = r.geom ? (r.geom.lat != null ? r.geom.lat : r.geom.latitude) : null;
    var lo = r.geom ? (r.geom.lon != null ? r.geom.lon : r.geom.longitude) : null;
    if (la == null || lo == null) {
      la = parseFloat(r.latitude); lo = parseFloat(r.longitude);
      if (Math.abs(la) > 90) { la /= 1e5; lo /= 1e5; }
    }
    if (!isFinite(la) || !isFinite(lo)) return null;

    var prices = {}, majs = {}, ruptures = [];
    Object.keys(FUELS).forEach(function (k) {
      var f = FUELS[k];
      if (r[f.rupField]) { ruptures.push(k); return; }
      var p = Number(r[f.apiField]);
      if (r[f.apiField] != null && p >= PRICE_MIN && p <= PRICE_MAX) {
        prices[k] = p;
        majs[k] = r[f.majField] ? new Date(r[f.majField]) : null;
      }
    });

    var services = r.services_service;
    if (typeof services === "string") services = services.split("//").filter(Boolean);
    if (!Array.isArray(services)) services = [];
    var a24 = r.horaires_automate_24_24;
    var h24 = a24 === true || String(a24 || "").toLowerCase() === "oui";
    return {
      id: String(r.id), lat: la, lon: lo,
      prices: prices, majs: majs, ruptures: ruptures, price: null, maj: null,
      adresse: lower(r.adresse), ville: lower(r.ville), cp: r.cp || "",
      h24: h24, sched: parseHoraires(r.horaires), services: services, brand: "",
      dist: lat0 == null ? null : haversine(lat0, lon0, la, lo)
    };
  }
  function applyFuel(s, fuel) { s.price = s.prices[fuel.key] != null ? s.prices[fuel.key] : null; s.maj = s.majs[fuel.key] || null; return s; }

  /* ---------- Enseignes (OpenStreetMap) avec cache par zone ---------- */

  var brandMem = null;
  function brandStore() {
    if (!brandMem) {
      brandMem = recall(BRAND_KEY);
      if (!brandMem || typeof brandMem !== "object") brandMem = {};
    }
    return brandMem;
  }
  function saveBrandStore() {
    var c = brandMem, now = Date.now();
    Object.keys(c).forEach(function (k) { if (!c[k] || now - c[k].t > BRAND_TTL) delete c[k]; });
    while (!store(BRAND_KEY, c)) {
      /* Stockage plein : retirer les zones les plus anciennes */
      var keys = Object.keys(c).sort(function (a, b) { return c[a].t - c[b].t; });
      if (keys.length <= 1) { try { localStorage.removeItem(BRAND_KEY); } catch (e) {} return; }
      keys.slice(0, Math.ceil(keys.length / 4)).forEach(function (k) { delete c[k]; });
    }
  }
  /* Les enseignes sont rangées par zones de BRAND_TILE degrés. On ne demande à OpenStreetMap
     que les zones qui contiennent des stations et qui manquent au cache (utile sur un long trajet). */
  function fetchBrands(list, signal) {
    var T = BRAND_TILE, need = {};
    list.forEach(function (st) {
      /* zone de la station, et zone voisine si la station est près d'un bord */
      var i = Math.floor(st.lat / T), j = Math.floor(st.lon / T);
      need[i + ":" + j] = [i, j];
      var di = Math.floor((st.lat + 0.003) / T) !== i ? 1 : Math.floor((st.lat - 0.003) / T) !== i ? -1 : 0;
      var dj = Math.floor((st.lon + 0.004) / T) !== j ? 1 : Math.floor((st.lon - 0.004) / T) !== j ? -1 : 0;
      if (di) need[(i + di) + ":" + j] = [i + di, j];
      if (dj) need[i + ":" + (j + dj)] = [i, j + dj];
      if (di && dj) need[(i + di) + ":" + (j + dj)] = [i + di, j + dj];
    });
    var cache = brandStore(), now = Date.now(), keys = Object.keys(need);
    var missing = keys.filter(function (k) { var c = cache[k]; return !c || now - c.t > BRAND_TTL; });
    function collect() {
      var pts = [];
      keys.forEach(function (k) { var z = cache[k]; if (z) z.p.forEach(function (p) { pts.push({ lat: p[0], lon: p[1], name: p[2] }); }); });
      return pts;
    }
    if (!missing.length) return Promise.resolve(collect());
    /* une requête Overpass par paquet de 40 zones */
    var groups = [];
    for (var g = 0; g < missing.length; g += 40) groups.push(missing.slice(g, g + 40));
    return Promise.all(groups.map(function (grp) {
      var parts = grp.map(function (k) {
        var ij = need[k], b = [ij[0] * T, ij[1] * T, (ij[0] + 1) * T, (ij[1] + 1) * T];
        return 'nwr["amenity"="fuel"](' + b.map(function (x) { return x.toFixed(4); }).join(",") + ");";
      }).join("");
      var q = "[out:json][timeout:25];(" + parts + ");out center tags;";
      return tfetch(OVERPASS, signal, BRAND_TIMEOUT, "data=" + encodeURIComponent(q)).then(function (res) {
        var buckets = {};
        ((res && res.elements) || []).forEach(function (el) {
          var la = el.lat != null ? el.lat : el.center && el.center.lat;
          var lo = el.lon != null ? el.lon : el.center && el.center.lon;
          var t = el.tags || {};
          var name = String(t.brand || t.name || t.operator || "").trim();
          if (!name || la == null || lo == null) return;
          var k = Math.floor(la / T) + ":" + Math.floor(lo / T);
          (buckets[k] = buckets[k] || []).push([Math.round(la * 1e5) / 1e5, Math.round(lo * 1e5) / 1e5, name]);
        });
        var t0 = Date.now();
        grp.forEach(function (k) { cache[k] = { t: t0, p: buckets[k] || [] }; });
      });
    })).then(function () { saveBrandStore(); return collect(); });
  }
  function attachBrands(list, pts) {
    list.forEach(function (st) {
      var best = null, bd = BRAND_MATCH_KM;
      var kx = Math.cos(st.lat * Math.PI / 180) * 111.32;
      for (var i = 0; i < pts.length; i++) {
        var dx = (pts[i].lon - st.lon) * kx, dy = (pts[i].lat - st.lat) * 110.57;
        var d = Math.sqrt(dx * dx + dy * dy);
        if (d < bd) { bd = d; best = pts[i]; }
      }
      st.brand = best ? best.name : "";
    });
  }

  /* ---------- Calculs ---------- */

  function liters() { var v = parseFloat($("liters").value); return v > 0 ? v : 50; }
  function conso() { var v = parseFloat(String($("conso").value).replace(",", ".")); return v > 0 ? v : 6.5; }
  function tripKm(s) { return s.road != null ? s.road : s.dist; }
  function realCost(s) { return s.price * (liters() + 2 * tripKm(s) * conso() / 100); }
  function median(arr) {
    var a = arr.slice().sort(function (x, y) { return x - y; });
    var m = Math.floor(a.length / 2);
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
  }
  function byPrice(a, b) { return (a.price - b.price) || (a.dist - b.dist); }
  /* Nom d'enseigne regroupé : « TotalEnergies Access » → « TotalEnergies », « E.Leclerc » → « Leclerc »… */
  var BRAND_GROUPS = [
    [/total/i, "TotalEnergies"], [/leclerc/i, "Leclerc"], [/intermarch/i, "Intermarché"], [/carrefour/i, "Carrefour"],
    [/super ?u\b|hyper ?u\b|syst[eè]me ?u|march[eé] ?u\b|^u\b|station u\b/i, "Système U"], [/auchan/i, "Auchan"],
    [/\besso\b/i, "Esso"], [/\bbp\b/i, "BP"], [/\bshell\b/i, "Shell"], [/avia/i, "Avia"], [/\bagip\b|\beni\b/i, "Eni / Agip"],
    [/casino|g[eé]ant/i, "Casino"], [/netto/i, "Netto"], [/dyneff/i, "Dyneff"], [/elan\b/i, "Elan"], [/\bvito\b/i, "Vito"],
    [/cora\b/i, "Cora"], [/lidl/i, "Lidl"], [/\bq8\b/i, "Q8"], [/\bgulf\b/i, "Gulf"]
  ];
  function brandGroup(name) {
    if (!name) return "";
    for (var i = 0; i < BRAND_GROUPS.length; i++) if (BRAND_GROUPS[i][0].test(name)) return BRAND_GROUPS[i][1];
    return name.trim();
  }
  function hasSvc(s, svc) { return s.services.indexOf(svc) >= 0; }
  function filterCount() { return (state.filters.brand ? 1 : 0) + state.filters.svc.length; }
  function view() {
    var fresh = $("fresh").checked, only24 = $("only24").checked, openNow = $("openNow").checked, now = new Date();
    var brand = state.filters.brand, svc = state.filters.svc;
    return state.stations.filter(function (s) {
      if (fresh) { var h = ageHours(s.maj); if (h == null || h > FRESH_H) return false; }
      if (only24 && !s.h24) return false;
      if (openNow && openInfo(s, now).open === false) return false;
      if (brand && brandGroup(s.brand) !== brand) return false;
      for (var i = 0; i < svc.length; i++) if (!hasSvc(s, svc[i])) return false;
      return true;
    });
  }
  /* Met à jour la liste des enseignes et des services proposés, d'après les stations chargées */
  function renderFilterOptions() {
    var counts = {}, svcCounts = {};
    state.stations.forEach(function (s) {
      var b = brandGroup(s.brand);
      if (b) counts[b] = (counts[b] || 0) + 1;
      s.services.forEach(function (x) { svcCounts[x] = (svcCounts[x] || 0) + 1; });
    });
    var sel = $("brandSel"), cur = state.filters.brand;
    if (cur && !counts[cur]) counts[cur] = 0;
    sel.innerHTML = '<option value="">Toutes les enseignes</option>' + Object.keys(counts).sort(function (a, b) { return a.localeCompare(b, "fr"); }).map(function (b) {
      return '<option value="' + esc(b) + '"' + (b === cur ? " selected" : "") + '>' + esc(b) + ' (' + counts[b] + ')</option>';
    }).join("");
    var names = Object.keys(svcCounts).sort(function (a, b) { return svcCounts[b] - svcCounts[a] || a.localeCompare(b, "fr"); }).slice(0, 18);
    state.filters.svc.forEach(function (x) { if (names.indexOf(x) < 0) names.push(x); });
    $("svcList").innerHTML = names.length ? names.map(function (x, i) {
      var on = state.filters.svc.indexOf(x) >= 0;
      return '<label class="svc-chip"><input type="checkbox" data-svc="' + esc(x) + '"' + (on ? " checked" : "") + '>' + esc(x) + ' <small>' + (svcCounts[x] || 0) + '</small></label>';
    }).join("") : '<p class="hint">Aucun service déclaré par ces stations.</p>';
    var n = filterCount();
    $("filterCount").hidden = !n;
    $("filterCount").textContent = n;
  }
  function sorted(list) {
    var mode = $("sort").value;
    var key = mode === "dist" ? (state.mode === "trip" ? function (s) { return s.along; } : function (s) { return s.dist; }) : mode === "cout" ? realCost : function (s) { return s.price; };
    return list.slice().sort(function (a, b) { return (key(a) - key(b)) || (a.dist - b.dist); });
  }
  function gapLabel(p, best) {
    var d = p - best;
    if (Math.abs(d) < 0.0005) return { cls: "best", text: "meilleur prix" };
    return { cls: d > 0 ? "" : "best", text: (d > 0 ? "+" : "−") + nfGap.format(Math.abs(d)) + " €" };
  }

  function directions(s) { return "https://www.google.com/maps/dir/?api=1&destination=" + s.lat + "," + s.lon; }
  /* Lien « Itinéraire » : le choix de l'appli GPS se fait au clic (voir openNav) */
  function navAttrs(s, name) {
    return ' class="act nav" href="' + esc(directions(s)) + '" target="_blank" rel="noopener" data-lat="' + s.lat + '" data-lon="' + s.lon + '" data-name="' + esc(name || s.ville || "") + '"';
  }
  var UA = navigator.userAgent || "";
  var IS_ANDROID = /Android/i.test(UA);
  var IS_IOS = /iPad|iPhone|iPod/.test(UA) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  function navLinks(lat, lon) {
    var ll = lat + "," + lon;
    return [
      { name: "Plans (Apple)", url: "https://maps.apple.com/?daddr=" + ll + "&dirflg=d" },
      { name: "Google Maps", url: "https://www.google.com/maps/dir/?api=1&destination=" + ll + "&travelmode=driving" },
      { name: "Waze", url: "https://waze.com/ul?ll=" + ll + "&navigate=yes" }
    ];
  }
  var navReturn = null;
  function closeNav() {
    var sh = $("navSheet");
    if (sh.hidden) return;
    Mouv.fermer(sh);
    if (navReturn && navReturn.focus) navReturn.focus();
    navReturn = null;
  }
  function openNav(a) {
    var lat = a.getAttribute("data-lat"), lon = a.getAttribute("data-lon"), name = a.getAttribute("data-name") || "";
    if (IS_ANDROID) {
      /* Android affiche lui-même la liste des applis GPS installées */
      location.href = "geo:" + lat + "," + lon + "?q=" + lat + "," + lon + "(" + encodeURIComponent(name || "Station") + ")";
      return true;
    }
    if (!IS_IOS) return false;   /* ordinateur : lien Google Maps normal */
    navReturn = a;
    $("navTitle").textContent = "Itinéraire vers " + (name ? name.replace(/\b\p{L}/gu, function (c) { return c.toUpperCase(); }) : "la station");
    $("navList").innerHTML = navLinks(lat, lon).map(function (l) {
      return '<a class="btn" href="' + esc(l.url) + '" target="_blank" rel="noopener">' + esc(l.name) + '</a>';
    }).join("");
    Mouv.ouvrir($("navSheet"));
    var first = $("navList").querySelector("a");
    if (first) first.focus();
    return true;
  }
  function itemEl(id) {
    var els = document.querySelectorAll(".item");
    for (var i = 0; i < els.length; i++) if (els[i].getAttribute("data-id") === String(id)) return els[i];
    return null;
  }
  function smooth() { return !(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches); }
  function stationById(id) {
    for (var i = 0; i < state.stations.length; i++) if (state.stations[i].id === String(id)) return state.stations[i];
    return null;
  }
  function otherPrices(s, fuel) {
    return Object.keys(FUELS).filter(function (k) { return k !== fuel.key && s.prices[k] != null; })
      .map(function (k) { return FUELS[k].name + " " + nf3.format(s.prices[k]); }).join(" · ");
  }

  function select(id, fromList) {
    state.selected = id;
    var els = document.querySelectorAll(".item");
    for (var i = 0; i < els.length; i++) els[i].classList.toggle("sel", els[i].getAttribute("data-id") === String(id));
    var m = markers[id];
    if (fromList && m && map) {
      map.setView(m.getLatLng(), Math.max(map.getZoom(), 14));
      m.openPopup();
      $("map").scrollIntoView({ behavior: smooth() ? "smooth" : "auto", block: "nearest" });
    }
  }

  /* ---------- Partage ---------- */

  function publicBase() {
    if (APP || !/^https?:$/.test(location.protocol)) return SITE_URL;
    return location.origin + location.pathname;
  }
  function shareLink(title, url, okMsg) {
    if (APP && APP.shareText) { try { if (APP.shareText(title, url)) return; } catch (e) {} }
    if (navigator.share) { navigator.share({ title: title, url: url }).catch(function () {}); return; }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(function () { setStatus(okMsg || "Lien copié. Collez-le dans un message."); },
        function () { setStatus("Copiez ce lien pour le partager : " + url); });
    } else setStatus("Copiez ce lien pour le partager : " + url);
  }

  /* ---------- Fiche détaillée d'une station ---------- */

  var stReturn = null, stCurrent = null;
  function stationName(s) { return s.brand || s.ville || "Station"; }
  function hoursTable(s) {
    if (s.h24) return '<p class="st-note">Automate ouvert 24 h/24.</p>';
    if (!s.sched) return '<p class="st-note">Horaires non déclarés par la station.</p>';
    var today = dayId(new Date()), rows = "";
    for (var d = 1; d <= 7; d++) {
      var sl = s.sched[d], txt;
      if (sl === undefined) txt = "non indiqué";
      else if (!sl.length) txt = "fermée";
      else txt = sl.map(function (x) {
        if (x[0] === x[1] || (x[0] === 0 && x[1] >= 1439)) return "24 h/24";
        return hm(x[0]).replace("minuit", "0 h") + " – " + hm(x[1]);
      }).join(", ");
      rows += '<tr' + (d === today ? ' class="today"' : '') + '><td>' + DAY_NAMES[d] + (d === today ? " (aujourd’hui)" : "") + '</td><td>' + esc(txt) + '</td></tr>';
    }
    return '<table class="st-hours">' + rows + '</table>';
  }
  function openStation(id) {
    var s = stationById(id) || state.favData[String(id)];
    if (!s) return;
    stCurrent = s;
    var fuel = getSelectedFuel(), now = new Date(), oi = openInfo(s, now), fav = isFav(s.id);
    var zone = view(), best = {};
    Object.keys(FUELS).forEach(function (k) {
      zone.forEach(function (z) { if (z.prices[k] != null && (best[k] == null || z.prices[k] < best[k])) best[k] = z.prices[k]; });
    });
    var rows = Object.keys(FUELS).map(function (k) {
      var f = FUELS[k];
      if (s.ruptures.indexOf(k) >= 0) return '<tr class="rup"><th>' + esc(f.name) + '</th><td class="p">—</td><td class="a">rupture signalée</td></tr>';
      if (s.prices[k] == null) return "";
      var age = ageLabel(s.majs[k]), g = best[k] != null && zone.length > 1 ? gapLabel(s.prices[k], best[k]) : null;
      return '<tr' + (k === fuel.key ? ' class="cur"' : '') + '><th>' + esc(f.name) + '</th><td class="p">' + esc(nf3.format(s.prices[k])) + ' €</td>' +
        '<td class="a">' + (g ? esc(g.text === "meilleur prix" ? "le moins cher ici" : g.text + " / le moins cher") + '<br>' : '') + esc(age ? age.replace("mis à jour ", "") : "") + '</td></tr>';
    }).join("");
    var where = [];
    if (s.dist != null && state.mode === "near") where.push(km1.format(tripKm(s)) + " km" + (s.road != null ? " par la route" : ""));
    if (state.mode === "trip" && s.along != null) where.push("km " + Math.round(s.along) + " du trajet · détour ≈ " + km1.format(2 * s.dist) + " km");
    $("stBody").innerHTML =
      '<div class="st-head">' + (s.brand ? '<span class="brand">' + esc(s.brand) + '</span>' : '') +
        '<h2 id="stTitle">' + esc(s.ville || "Station") + '</h2>' +
        '<p class="st-addr">' + esc(s.adresse) + (s.cp ? " · " + esc(s.cp) : "") + '</p>' +
        (where.length ? '<p>' + esc(where.join(" · ")) + '</p>' : '') +
        (oi.label || s.h24 ? '<p><span class="chip' + (oi.open ? ' ok' : ' stale') + '">' + esc(s.h24 ? "24 h/24" : oi.label) + '</span></p>' : '') +
      '</div>' +
      '<div class="st-acts">' +
        '<a class="btn primary"' + navAttrs(s, stationName(s)).replace(' class="act nav"', ' data-navbtn="1"') + '>Itinéraire</a>' +
        '<button class="btn" type="button" data-stfav="' + esc(s.id) + '" aria-pressed="' + fav + '">' + (fav ? Mouv.icone("starf") + " Suivie" : Mouv.icone("star") + " Suivre") + '</button>' +
        '<button class="btn" type="button" data-stshare="' + esc(s.id) + '">Partager</button>' +
        (markers[s.id] ? '<button class="btn" type="button" data-stmap="' + esc(s.id) + '">Voir sur la carte</button>' : '') +
      '</div>' +
      '<div class="st-sec"><h3>Prix</h3><table class="st-prices">' + (rows || '<tr><td>Aucun prix déclaré.</td></tr>') + '</table></div>' +
      '<div class="st-sec"><h3>Horaires</h3>' + hoursTable(s) + '</div>' +
      (s.services.length ? '<div class="st-sec"><h3>Services</h3><div class="st-svc">' + s.services.map(function (x) { return '<span class="chip">' + esc(x) + '</span>'; }).join("") + '</div></div>' : '') +
      '<p class="st-note">Prix déclarés par la station au gouvernement ; ils peuvent différer à la pompe.</p>';
    /* le bouton Itinéraire de la fiche garde le comportement « choix du GPS » */
    var nb = $("stBody").querySelector("[data-navbtn]");
    if (nb) nb.classList.add("nav");
    var neuve = $("stSheet").hidden || $("stSheet").classList.contains("part");
    if (neuve) { stReturn = document.activeElement; Mouv.ouvrir($("stSheet")); }
    if (neuve) $("stSheet").querySelector(".st-box").scrollTop = 0;
    $("stX").focus({ preventScroll: true });
  }
  function closeStation() {
    if ($("stSheet").hidden || $("stSheet").classList.contains("part")) return false;
    Mouv.fermer($("stSheet"));
    stCurrent = null;
    if (stReturn && stReturn.focus) stReturn.focus();
    stReturn = null;
    return true;
  }
  function shareStation(s) {
    var fuel = getSelectedFuel();
    var url = publicBase() + "?station=" + encodeURIComponent(s.id) + "&fuel=" + fuel.key;
    var p = s.prices[fuel.key];
    var title = stationName(s) + " · " + s.ville.replace(/\b\p{L}/gu, function (c) { return c.toUpperCase(); }) +
      (p != null ? " : " + fuel.name + " à " + nf3.format(p) + " €/L" : "");
    shareLink(title, url, "Lien de la station copié.");
  }
  /* Ouvre une station partagée (?station=…) : charge sa fiche, puis les stations autour */
  function openSharedStation(id) {
    setStatus("Ouverture de la station partagée…");
    var u = new URL(API);
    u.searchParams.set("where", "id=" + id);
    u.searchParams.set("limit", "1");
    tfetch(u.toString(), null).then(function (j) {
      var r = j && j.results && j.results[0];
      var s = r && normalize(r, null, null);
      if (!s) { setStatus("Cette station n’existe plus dans les données officielles.", true); return; }
      state.pendingStation = s.id;
      setPosition(s.lat, s.lon, "Station partagée", "");
    }).catch(function () { setStatus("Impossible d’ouvrir la station partagée. Vérifiez votre connexion.", true); });
  }

  /* ---------- Stations sur un trajet ---------- */

  function geocodeOne(q, signal) {
    var u = new URL(GEO);
    u.searchParams.set("q", q);
    u.searchParams.set("limit", "1");
    return tfetch(u.toString(), signal).then(function (j) {
      var f = j && j.features && j.features[0];
      if (!f) { var e = new Error("Adresse introuvable : « " + q + " »."); e.user = true; throw e; }
      return { lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0], label: f.properties.label };
    });
  }
  function myPosition() {
    return new Promise(function (ok, ko) {
      if (!navigator.geolocation) { var e = new Error("Position indisponible : indiquez un lieu de départ."); e.user = true; ko(e); return; }
      navigator.geolocation.getCurrentPosition(function (p) { ok({ lat: p.coords.latitude, lon: p.coords.longitude, label: "Votre position" }); },
        function (err) {
          var e = new Error(err && err.code === 1 ? "Localisation refusée : indiquez un lieu de départ." : "Position introuvable : indiquez un lieu de départ.");
          e.user = true; ko(e);
        }, { enableHighAccuracy: false, timeout: 15000, maximumAge: 120000 });
    });
  }
  /* Point choisi dans les suggestions (coordonnées exactes), sinon recherche du texte */
  function resolvePlace(input, signal, allowMe) {
    var v = input.value.trim();
    if (!v && allowMe) return myPosition();
    if (!v) { var e = new Error("Indiquez une arrivée."); e.user = true; return Promise.reject(e); }
    var d = input.dataset;
    if (d.lat && d.label === v) return Promise.resolve({ lat: +d.lat, lon: +d.lon, label: v });
    var m = v.match(/^(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)$/);
    if (m) return Promise.resolve({ lat: +m[1], lon: +m[2], label: "Position partagée" });
    return geocodeOne(v, signal);
  }
  function fetchRoute(a, b, signal) {
    var url = OSRM_ROUTE + a.lon.toFixed(5) + "," + a.lat.toFixed(5) + ";" + b.lon.toFixed(5) + "," + b.lat.toFixed(5) +
      "?overview=full&geometries=geojson&alternatives=false&steps=false";
    return tfetch(url, signal, 25000).then(function (j) {
      var r = j && j.code === "Ok" && j.routes && j.routes[0];
      if (!r) { var e = new Error("Aucun itinéraire en voiture trouvé entre ces deux lieux."); e.user = true; throw e; }
      /* coordonnées [lat, lon], points trop proches retirés, distances cumulées en km */
      var raw = r.geometry.coordinates, pts = [], cum = [], last = null, total = 0;
      for (var i = 0; i < raw.length; i++) {
        var p = [raw[i][1], raw[i][0]];
        if (last) {
          var d = haversine(last[0], last[1], p[0], p[1]);
          if (d < 0.15 && i < raw.length - 1) continue;
          total += d;
        }
        pts.push(p); cum.push(total); last = p;
      }
      return { pts: pts, cum: cum, km: r.distance / 1000, min: r.duration / 60 };
    });
  }
  /* Un point tous les TRIP_STEP_KM le long de la route */
  function samplePoints(route) {
    var out = [], next = 0, pts = route.pts, cum = route.cum;
    for (var i = 0; i < pts.length; i++) {
      if (cum[i] >= next || i === pts.length - 1) { out.push(pts[i]); next = cum[i] + TRIP_STEP_KM; }
    }
    return out;
  }
  /* Distance d'une station à la route (km) et position sur la route (km depuis le départ) */
  function projectOnRoute(lat, lon, route) {
    var pts = route.pts, cum = route.cum, kx = Math.cos(lat * Math.PI / 180) * 111.32, ky = 110.57;
    var best = Infinity, along = 0;
    for (var i = 0; i < pts.length - 1; i++) {
      var ax = (pts[i][1] - lon) * kx, ay = (pts[i][0] - lat) * ky;
      var bx = (pts[i + 1][1] - lon) * kx, by = (pts[i + 1][0] - lat) * ky;
      var dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
      var t = L2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L2)) : 0;
      var px = ax + t * dx, py = ay + t * dy, d = px * px + py * py;
      if (d < best) { best = d; along = cum[i] + t * (cum[i + 1] - cum[i]); }
    }
    return { off: Math.sqrt(best), along: along };
  }
  function fetchTripRows(points, radius, signal, onProgress) {
    var fuel = getSelectedFuel(), chunks = [];
    for (var i = 0; i < points.length; i += TRIP_CHUNK) chunks.push(points.slice(i, i + TRIP_CHUNK));
    var rows = {}, done = 0, idx = 0;
    function where(ch) {
      return fuel.apiField + " is not null and (" + ch.map(function (p) {
        return "within_distance(geom, geom'POINT(" + p[1].toFixed(5) + " " + p[0].toFixed(5) + ")', " + radius + "km)";
      }).join(" or ") + ")";
    }
    function one(ch) {
      var w = where(ch);
      return tfetch(buildUrl(w, 0), signal).then(function (first) {
        ((first && first.results) || []).forEach(function (r) { rows[r.id] = r; });
        var total = first && first.total_count || 0, jobs = [];
        for (var off = PAGE; off < Math.min(total, 400); off += PAGE) jobs.push(tfetch(buildUrl(w, off), signal));
        return Promise.all(jobs).then(function (pages) {
          pages.forEach(function (p) { ((p && p.results) || []).forEach(function (r) { rows[r.id] = r; }); });
          done++;
          if (onProgress) onProgress(done, chunks.length);
        });
      });
    }
    /* 3 requêtes à la fois */
    function worker() {
      if (idx >= chunks.length) return Promise.resolve();
      var ch = chunks[idx++];
      return one(ch).then(worker);
    }
    var ws = [];
    for (var k = 0; k < Math.min(3, chunks.length); k++) ws.push(worker());
    return Promise.all(ws).then(function () { return Object.keys(rows).map(function (k) { return rows[k]; }); });
  }
  function hmDuration(min) {
    var h = Math.floor(min / 60), m = Math.round(min % 60);
    if (m === 60) { h++; m = 0; }
    return h ? h + " h" + (m ? " " + (m < 10 ? "0" : "") + m : "") : m + " min";
  }
  function loadTrip() {
    if (state.tripCtrl) state.tripCtrl.abort();
    if (state.ctrl) state.ctrl.abort();
    var ctrl = state.tripCtrl = state.ctrl = new AbortController();
    var fuel = getSelectedFuel(), maxOff = parseFloat($("detour").value) || 2;
    var fromIn = $("tripFrom"), toIn = $("tripTo");
    store(TRIP_KEY, { from: fromIn.value.trim(), to: toIn.value.trim(), fromLat: fromIn.dataset.lat || "", fromLon: fromIn.dataset.lon || "", toLat: toIn.dataset.lat || "", toLon: toIn.dataset.lon || "" });
    Mouv.attente(true, $("results"));
    setStatus("Recherche des lieux…");
    var A, B, route;
    Promise.all([resolvePlace(fromIn, ctrl.signal, true), resolvePlace(toIn, ctrl.signal, false)]).then(function (ab) {
      A = ab[0]; B = ab[1];
      if (haversine(A.lat, A.lon, B.lat, B.lon) < 1) { var e = new Error("Le départ et l’arrivée sont au même endroit."); e.user = true; throw e; }
      setStatus("Calcul de l’itinéraire…");
      return fetchRoute(A, B, ctrl.signal);
    }).then(function (r) {
      route = r;
      if (route.km > TRIP_MAX_KM) { var e = new Error("Trajet trop long (" + Math.round(route.km) + " km) : limitez-le à " + TRIP_MAX_KM + " km."); e.user = true; throw e; }
      var pts = samplePoints(route);
      var radius = Math.round((maxOff + 2.5) * 10) / 10;
      setStatus("Recherche des stations " + fuel.name + " le long des " + Math.round(route.km) + " km…");
      return fetchTripRows(pts, radius, ctrl.signal, function (d, n) {
        if (state.tripCtrl === ctrl && n > 2) setStatus("Recherche des stations " + fuel.name + " le long des " + Math.round(route.km) + " km… " + Math.round(d / n * 100) + " %");
      });
    }).then(function (rows) {
      if (state.tripCtrl !== ctrl) return;
      var list = [], ignored = 0;
      rows.forEach(function (r) {
        if (r[fuel.rupField]) return;
        var s = normalize(r, null, null);
        if (!s) return;
        if (s.prices[fuel.key] == null) { ignored++; return; }
        var pr = projectOnRoute(s.lat, s.lon, route);
        if (pr.off > maxOff) return;
        applyFuel(s, fuel);
        s.off = pr.off;
        s.along = pr.along;
        s.dist = pr.off * 1.3;     /* trajet estimé entre la route et la station (un sens) */
        s.road = null;
        list.push(s);
      });
      state.trip = { from: A, to: B, route: route, maxOff: maxOff };
      updateUrl();
      var base = plural(list.length, "station", "stations") + " avec du " + fuel.name + " à moins de " + maxOff + " km de la route · " +
        Math.round(route.km) + " km, " + hmDuration(route.min) + "." +
        (ignored ? " " + plural(ignored, "prix aberrant ignoré", "prix aberrants ignorés") + "." : "");
      afterLoad(list, rows.length, ctrl, base);
    }).catch(function (e) {
      if ((e && e.name === "AbortError") || state.tripCtrl !== ctrl) return;
      Mouv.attente(false, $("results"));
      setStatus(e && e.user ? e.message : "Impossible de calculer le trajet. " + (e && e.message ? e.message + " " : "") + "Vérifiez votre connexion et réessayez.", true);
    });
  }

  /* Suggestions d'adresses pour les champs du trajet */
  function attachAC(input, listEl) {
    var st = { items: [], active: -1, timer: 0, ctrl: null };
    function close() { listEl.hidden = true; input.setAttribute("aria-expanded", "false"); input.removeAttribute("aria-activedescendant"); st.active = -1; }
    function draw() {
      if (!st.items.length) { close(); return; }
      listEl.innerHTML = st.items.map(function (f, i) {
        var p = f.properties || {};
        return '<li role="option" id="' + listEl.id + '-' + i + '" data-i="' + i + '" aria-selected="' + (i === st.active) + '">' +
          esc(p.label) + (p.context ? '<small>' + esc(p.context) + '</small>' : '') + '</li>';
      }).join("");
      listEl.hidden = false;
      input.setAttribute("aria-expanded", "true");
      if (st.active >= 0) input.setAttribute("aria-activedescendant", listEl.id + "-" + st.active);
      else input.removeAttribute("aria-activedescendant");
    }
    function pick(i) {
      var f = st.items[i];
      if (!f || !f.geometry) return;
      input.value = f.properties.label;
      input.dataset.lat = f.geometry.coordinates[1];
      input.dataset.lon = f.geometry.coordinates[0];
      input.dataset.label = f.properties.label;
      st.items = [];
      close();
    }
    input.addEventListener("input", function () {
      delete input.dataset.lat; delete input.dataset.lon; delete input.dataset.label;
      clearTimeout(st.timer);
      var v = input.value.trim();
      if (v.length < 3) { st.items = []; if (st.ctrl) st.ctrl.abort(); close(); return; }
      st.timer = setTimeout(function () {
        if (st.ctrl) st.ctrl.abort();
        var c = st.ctrl = new AbortController(), u = new URL(GEO);
        u.searchParams.set("q", v); u.searchParams.set("limit", "6"); u.searchParams.set("autocomplete", "1");
        tfetch(u.toString(), c.signal, 8000).then(function (j) {
          if (st.ctrl !== c || document.activeElement !== input) return;
          st.items = ((j && j.features) || []).filter(function (f) { return f && f.geometry && f.properties; });
          st.active = -1;
          draw();
        }).catch(function () {});
      }, 250);
    });
    input.addEventListener("keydown", function (e) {
      var n = st.items.length, open = !listEl.hidden;
      if (e.key === "ArrowDown" && n) { e.preventDefault(); st.active = open ? (st.active + 1) % n : 0; draw(); }
      else if (e.key === "ArrowUp" && n) { e.preventDefault(); st.active = st.active <= 0 ? n - 1 : st.active - 1; draw(); }
      else if (e.key === "Enter" && open && st.active >= 0) { e.preventDefault(); pick(st.active); }
      else if (e.key === "Escape" && open) { e.preventDefault(); close(); }
    });
    input.addEventListener("blur", function () { setTimeout(close, 150); });
    listEl.addEventListener("mousedown", function (e) {
      e.preventDefault();
      var li = e.target.closest && e.target.closest("li[data-i]");
      if (li) pick(parseInt(li.getAttribute("data-i"), 10));
    });
  }

  /* Passer de « Autour de moi » à « Sur mon trajet » */
  function setMode(mode, quiet) {
    if (mode !== "trip") mode = "near";
    if (state.mode === mode && !quiet) return;
    var changed = state.mode !== mode;
    state.mode = mode;
    showView(mode);
    $("nearBox").hidden = mode !== "near";
    $("tripBox").hidden = mode !== "trip";
    $("sortDist").textContent = mode === "trip" ? "Ordre sur le trajet" : "Distance";
    if (!changed) return;
    if (state.ctrl) state.ctrl.abort();
    state.stations = []; state.selected = null; state.shown = STEP;
    savePrefs();
    if (quiet) return;
    if (mode === "near") { if (state.lat != null) load(); else { setStatus(""); render(false); } }
    else {
      if (state.trip && $("tripTo").value.trim()) loadTrip();
      else { setStatus(""); render(false); $("tripTo").focus(); }
    }
  }

  /* ---------- Onglets du bas et thème ---------- */

  function showView(v) {
    if (["near", "trip", "favs", "settings"].indexOf(v) < 0) v = "near";
    var change = state.view && state.view !== v;
    state.view = v;
    document.body.setAttribute("data-view", v);
    document.querySelector(".tabbar").style.setProperty("--i", ["near", "trip", "favs", "settings"].indexOf(v));
    if (change) Mouv.vue(document.querySelector("main"));
    document.querySelectorAll(".tabb").forEach(function (b) {
      if (b.getAttribute("data-view") === v) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
    });
    if (v === "favs") fetchFavs();
    if ((v === "near" || v === "trip") && map) setTimeout(function () { map.invalidateSize(); }, 50);
  }
  var THEME_KEY = "carburant-theme";
  function themeIsDark(t) { return t === "sombre" || (t === "auto" && window.matchMedia && matchMedia("(prefers-color-scheme: dark)").matches); }
  function applyTheme() {
    var t = recall(THEME_KEY) || "auto", dark = themeIsDark(t);
    document.documentElement.classList.toggle("dark", dark);
    document.querySelectorAll(".seg [data-theme]").forEach(function (b) { b.setAttribute("aria-checked", b.getAttribute("data-theme") === t); });
    document.querySelector(".seg").style.setProperty("--i", ["auto", "clair", "sombre"].indexOf(t));
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", dark ? "#0b0d16" : "#10b981");
    if (APP && APP.setDark) { try { APP.setDark(dark); } catch (e) {} }
  }
  function setTheme(t) { store(THEME_KEY, t); applyTheme(); }
  if (window.matchMedia) {
    var mqd = matchMedia("(prefers-color-scheme: dark)");
    var onSys = function () { if ((recall(THEME_KEY) || "auto") === "auto") applyTheme(); };
    if (mqd.addEventListener) mqd.addEventListener("change", onSys); else if (mqd.addListener) mqd.addListener(onSys);
  }

  /* ---------- Distance par la route (OSRM) ---------- */

  function originKey() { return state.lat.toFixed(4) + "," + state.lon.toFixed(4); }
  function applyRoad() {
    var key = originKey();
    if (state.roadOrigin !== key) { state.road = {}; state.roadOrigin = key; }
    state.stations.forEach(function (s) { s.road = state.road[s.id] != null ? state.road[s.id] : null; });
  }
  function fetchRoad(ctrl) {
    applyRoad();
    /* Les meilleures candidates au « coût réel », d'après la distance à vol d'oiseau */
    var cand = state.stations.slice().sort(function (a, b) {
      return (a.price * (liters() + 2 * a.dist * conso() / 100)) - (b.price * (liters() + 2 * b.dist * conso() / 100));
    }).slice(0, ROAD_TOP).filter(function (s) { return state.road[s.id] == null; });
    if (!cand.length) return Promise.resolve(false);
    var coords = [state.lon.toFixed(5) + "," + state.lat.toFixed(5)].concat(cand.map(function (s) { return s.lon.toFixed(5) + "," + s.lat.toFixed(5); }));
    var url = OSRM + coords.join(";") + "?sources=0&annotations=distance";
    var key = state.roadOrigin;
    return tfetch(url, ctrl.signal, ROAD_TIMEOUT).then(function (j) {
      if (state.ctrl !== ctrl || state.roadOrigin !== key) return false;
      var row = j && j.code === "Ok" && j.distances && j.distances[0];
      if (!row) return false;
      cand.forEach(function (s, i) {
        var m = row[i + 1];
        /* On ignore les valeurs absurdes (point non relié à la route) */
        if (typeof m === "number" && m >= 0 && m / 1000 < s.dist * 4 + 3) state.road[s.id] = Math.max(m / 1000, s.dist);
      });
      applyRoad();
      return true;
    });
  }

  /* ---------- Historique et tendance des prix (stations suivies) ---------- */

  var histMem = null;
  function hist() {
    if (!histMem) { histMem = recall(HIST_KEY); if (!histMem || typeof histMem !== "object") histMem = {}; }
    return histMem;
  }
  /* Enregistre le prix de chaque carburant, daté par sa date de mise à jour officielle */
  function recordHistory(s) {
    if (!s || !isFav(s.id)) return false;
    var hs = hist(), rec = hs[s.id] = hs[s.id] || {}, changed = false, limit = Date.now() - HIST_DAYS * 864e5;
    Object.keys(s.prices).forEach(function (k) {
      var d = s.majs[k], t = d && !isNaN(d) ? d.getTime() : Date.now();
      var arr = rec[k] = rec[k] || [], last = arr[arr.length - 1];
      if (last && t <= last[0]) return;                      /* déjà connu */
      if (last && Math.abs(last[1] - s.prices[k]) < 0.0005) return;   /* prix inchangé */
      arr.push([t, s.prices[k]]);
      changed = true;
    });
    Object.keys(rec).forEach(function (k) {
      var arr = rec[k];
      /* garder un point juste avant la fenêtre, pour connaître le prix au début de la période */
      while (arr.length > 1 && arr[1][0] < limit) { arr.shift(); changed = true; }
    });
    return changed;
  }
  function saveHistory() {
    var hs = hist();
    Object.keys(hs).forEach(function (id) { if (!isFav(id)) delete hs[id]; });
    store(HIST_KEY, hs);
  }
  function trendInfo(id, fuelKey, current) {
    var arr = (hist()[id] || {})[fuelKey];
    if (!arr || arr.length < 2 || current == null) return null;
    var now = Date.now(), ref = null;
    for (var i = arr.length - 1; i >= 0; i--) { if (arr[i][0] <= now - TREND_DAYS * 864e5) { ref = arr[i]; break; } }
    if (!ref) ref = arr[0];
    var days = Math.max(1, Math.round((now - ref[0]) / 864e5));
    var period = days >= TREND_DAYS ? TREND_DAYS : days;
    var d = current - ref[1];
    var res = { cls: "flat", text: "stable sur " + period + " j" };
    if (d >= 0.0005) res = { cls: "up", text: "↑ +" + nfGap.format(d) + " € en " + period + " j" };
    else if (d <= -0.0005) res = { cls: "down", text: "↓ −" + nfGap.format(-d) + " € en " + period + " j" };
    res.svg = sparkline(arr, current);
    return res;
  }
  /* Petite courbe en escalier sur 30 jours */
  function sparkline(arr, current) {
    var W = 60, H = 16, now = Date.now(), t0 = now - 30 * 864e5;
    var pts = arr.filter(function (p) { return p[0] >= t0; });
    var before = arr.filter(function (p) { return p[0] < t0; }).pop();
    if (before) pts.unshift([t0, before[1]]);
    if (pts.length < 2) return "";
    pts.push([now, current]);
    var start = pts[0][0];
    var lo = Math.min.apply(null, pts.map(function (p) { return p[1]; })), hi = Math.max.apply(null, pts.map(function (p) { return p[1]; }));
    var span = hi - lo || 1;
    function x(t) { return ((t - start) / (now - start || 1) * W).toFixed(1); }
    function y(v) { return (hi === lo ? H / 2 : H - (v - lo) / span * H).toFixed(1); }
    var d = "M" + x(pts[0][0]) + " " + y(pts[0][1]);
    for (var i = 1; i < pts.length; i++) d += "H" + x(pts[i][0]) + "V" + y(pts[i][1]);
    return '<svg width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" aria-hidden="true"><path d="' + d + '" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>';
  }

  /* ---------- Domicile / Travail ---------- */

  function renderPlaces() {
    var html = "";
    Object.keys(PLACES).forEach(function (k) {
      var P = PLACES[k], v = state.places[k];
      html += '<span class="place' + (v ? " set" : "") + '">' +
        '<button class="btn go-place" type="button" data-place="' + k + '" title="' + esc(v ? v.label : "Enregistrer la position affichée comme " + P.name.toLowerCase()) + '">' +
          P.icon + " " + esc(P.name) + (v ? "" : " +") + '</button>' +
        (v ? '<button class="btn forget" type="button" data-forget="' + k + '" aria-label="Oublier ' + esc(P.name.toLowerCase()) + '" title="Oublier">×</button>' : '') +
      '</span>';
    });
    $("places").innerHTML = html;
    /* même liste dans Réglages */
    $("placesSet").innerHTML = Object.keys(PLACES).map(function (k) {
      var P = PLACES[k], v = state.places[k];
      return '<div class="line"><span>' + P.icon + " " + esc(P.name) + '</span>' +
        (v ? '<b>' + esc(v.label) + '</b><button class="pill" type="button" data-forget="' + k + '">Oublier</button>' : '<span class="muted">non enregistré</span>') + '</div>';
    }).join("");
  }
  function usePlace(k) {
    var P = PLACES[k], v = state.places[k];
    if (v) { if (v.q) $("q").value = v.q; setPosition(v.lat, v.lon, P.name, v.q || ""); return; }
    if (state.lat == null) {
      setStatus("Cherchez d’abord votre adresse ou appuyez sur « Me localiser », puis sur « " + P.name + " + » pour l’enregistrer.", true);
      return;
    }
    state.places[k] = { lat: state.lat, lon: state.lon, label: state.label === "Votre position" || !state.label ? P.name : state.label, q: state.q };
    store(PLACES_KEY, state.places);
    renderPlaces();
    setStatus(P.name + " enregistré" + (state.label && state.label !== "Votre position" ? " : " + state.label : "") + ". Un appui suffira désormais pour y relancer la recherche.");
  }
  function forgetPlace(k) {
    delete state.places[k];
    store(PLACES_KEY, state.places);
    renderPlaces();
    setStatus(PLACES[k].name + " oublié.");
  }

  /* ---------- Favoris ---------- */

  function isFav(id) { id = String(id); return state.favs.some(function (f) { return f.id === id; }); }
  function saveFavs() { store(FAV_KEY, state.favs); }
  function toggleFav(id) {
    id = String(id);
    if (isFav(id)) {
      state.favs = state.favs.filter(function (f) { return f.id !== id; });
      delete state.favData[id];
    } else {
      var s = stationById(id) || state.favData[id];
      if (!s) return;
      if (state.favs.length >= FAV_MAX) { setStatus(FAV_MAX + " stations suivies au maximum. Retirez-en une avant d’en ajouter une autre.", true); return; }
      state.favs.push({ id: id, ville: s.ville, adresse: s.adresse, cp: s.cp, brand: s.brand, lat: s.lat, lon: s.lon });
      state.favData[id] = s;
      recordHistory(s);
    }
    saveFavs();
    saveHistory();
    render(true);
    if (isFav(id)) document.querySelectorAll('.act.fav[data-fav="' + id + '"] .i').forEach(Mouv.rebond);
  }
  function fetchFavs() {
    var ids = state.favs.map(function (f) { return f.id; }).filter(function (id) { return /^\d+$/.test(id); });
    if (!ids.length) { state.favData = {}; renderFavs(); return; }
    if (state.favCtrl) state.favCtrl.abort();
    var ctrl = state.favCtrl = new AbortController();
    function url(quoted) {
      var u = new URL(API);
      u.searchParams.set("where", ids.map(function (id) { return "id=" + (quoted ? '"' + id + '"' : id); }).join(" or "));
      u.searchParams.set("limit", String(Math.min(ids.length, PAGE)));
      return u.toString();
    }
    tfetch(url(false), ctrl.signal).catch(function (e) {
      if (e && e.status === 400) return tfetch(url(true), ctrl.signal);
      throw e;
    }).then(function (j) {
      if (state.favCtrl !== ctrl) return;
      var data = {};
      var changed = false;
      ((j && j.results) || []).forEach(function (r) { var s = normalize(r, null, null); if (s) { data[s.id] = s; if (recordHistory(s)) changed = true; } });
      if (changed) saveHistory();
      state.favData = data;
      state.favErr = false;
      renderFavs();
    }).catch(function (e) {
      if ((e && e.name === "AbortError") || state.favCtrl !== ctrl) return;
      state.favErr = true;
      renderFavs();
    });
  }
  function renderFavs() {
    if (Mouv.occupe()) return;   /* une station est en cours de déplacement : on redessine après */
    Mouv.oublierTri();
    Mouv.agencer($("favs"), ".fav-row", dessinerFavs);
    var ul = document.querySelector("#favs .fav-list");
    if (ul && state.view === "favs") Mouv.trier(ul, function (ids) {
      if (ids) { state.favs.sort(function (a, b) { return ids.indexOf(a.id) - ids.indexOf(b.id); }); saveFavs(); }
      renderFavs();
    });
  }
  function dessinerFavs() {
    var box = $("favs");
    $("favCount").hidden = !state.favs.length;
    $("favCount").textContent = state.favs.length;
    $("favsEmpty").hidden = !!state.favs.length;
    if (!state.favs.length) { box.innerHTML = ""; box.hidden = true; return; }
    box.hidden = false;
    var fuel = getSelectedFuel(), now = new Date();
    var area = state.lat != null ? view() : [];
    var best = area.length ? Math.min.apply(null, area.map(function (s) { return s.price; })) : null;
    var html = '<h2>Mes stations</h2><ul class="fav-list">';
    state.favs.forEach(function (f) {
      var d = stationById(f.id) || state.favData[f.id];
      var p = d && d.prices[fuel.key] != null ? d.prices[fuel.key] : null;
      var name = f.brand || f.ville;
      var dist = state.lat != null ? haversine(state.lat, state.lon, f.lat, f.lon) : null;
      var oi = d ? openInfo(d, now) : { open: null, label: "" };
      var tr = trendInfo(f.id, fuel.key, p);
      var sub = [];
      if (f.brand) sub.push('<span class="cap">' + esc(f.ville) + '</span>');
      sub.push('<span class="cap">' + esc(f.adresse) + '</span>');
      if (dist != null) sub.push(esc(km1.format(dist)) + " km");
      if (oi.label) sub.push(esc(oi.label));
      var priceHtml, note = "", noteCls = "";
      if (p != null) {
        priceHtml = esc(nf3.format(p)) + "<small>€/L</small>";
        if (best != null) {
          var g = gapLabel(p, best);
          note = g.cls === "best" && g.text === "meilleur prix" ? "meilleur prix du secteur" : g.text + " vs le moins cher";
          noteCls = g.cls === "best" ? "best" : "more";
        } else {
          var age = ageLabel(d.majs[fuel.key]);
          note = age ? age.replace("mis à jour ", "") : "";
        }
      } else {
        priceHtml = "—";
        note = d ? "pas de " + fuel.name : state.favErr ? "prix indisponible" : "chargement…";
      }
      html +=
        '<li class="fav-row" data-id="' + esc(f.id) + '" data-nom="' + esc(name) + '">' +
          '<div class="fcol"><button class="star" type="button" data-fav="' + esc(f.id) + '" title="Ne plus suivre" aria-label="Ne plus suivre ' + esc(name) + '">' + Mouv.icone("starf") + '</button>' +
            (state.favs.length > 1 ? '<button class="poignee" type="button" aria-label="Déplacer ' + esc(name) + '">' + Mouv.icone("grip") + '</button>' : '') + '</div>' +
          '<div class="addr"><b>' + esc(name) + '</b><span>' + sub.join(" · ") + '</span>' +
            (tr ? '<br><span class="trend ' + tr.cls + '" title="Évolution relevée lors de vos visites">' + tr.svg + esc(tr.text) + '</span>' : '') +
            '<br><a' + navAttrs(f, name) + '>Itinéraire</a></div>' +
          '<div class="fprice">' + priceHtml + (note ? '<span class="' + noteCls + '">' + esc(note) + '</span>' : '') + '</div>' +
        '</li>';
    });
    box.innerHTML = html + "</ul>";
  }

  /* ---------- Rendu ---------- */

  function kmYear() { var v = parseFloat($("kmYear").value); return v >= 0 ? v : 12000; }
  function quantile(sortedArr, q) {
    if (!sortedArr.length) return null;
    var pos = (sortedArr.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
    return sortedArr[lo] + (sortedArr[hi] - sortedArr[lo]) * (pos - lo);
  }
  function tierOf(p, tiers) {
    if (!tiers) return "";
    if (p <= tiers[0]) return "low";
    if (p >= tiers[1]) return "high";
    return "mid";
  }

  function heroIntro(trip) {
    return trip
      ? '<div class="intro">Le moins cher<br>sur votre route</div><p>Indiquez votre arrivée : CarbuMalin trace l’itinéraire et classe les stations proches de la route.</p>'
      : '<div class="intro">Le carburant<br>le moins cher</div><p>Prix officiels déclarés par les stations, mis à jour en continu.</p>';
  }
  function render(noFit) {
    document.body.classList.remove("charge");
    Mouv.agencer($("results"), ".item", function () { dessiner(noFit); });
  }
  function dessiner(noFit) {
    var fuel = getSelectedFuel(), trip = state.mode === "trip";
    $("headerTag").textContent = fuel.name;
    $("subText").textContent = trip ? "moins cher sur votre trajet" : "moins cher autour de vous";
    document.title = "CarbuMalin · " + fuel.name + " moins cher";
    var active = trip ? !!state.trip : state.lat != null;
    $("share").hidden = !active;
    $("refresh").hidden = !active;
    renderFavs();
    var board = $("board"), results = $("results"), stats = $("stats");
    $("legend").hidden = true;
    $("listHead").hidden = true;
    stats.hidden = true;
    if (!active) {
      board.innerHTML = heroIntro(trip);
      results.innerHTML = trip
        ? '<div class="empty"><strong>Où allez-vous ?</strong>Laissez « Départ » vide pour partir de votre position. Les stations à moins de ' + esc($("detour").value) + ' km de la route seront listées (réglable dans Réglages).</div>'
        : '<div class="empty"><strong>Où êtes-vous ?</strong>Touchez « Ma position » ou tapez une ville. Le prix du ' + esc(fuel.name) + ' s’affichera station par station, de la moins chère à la plus chère.</div>';
      drawMap([], null, false, null);
      return;
    }
    var all = view();
    if (!all.length) {
      board.innerHTML = heroIntro(trip);
      results.innerHTML = state.stations.length
        ? '<div class="empty"><strong>Aucune station ne correspond à vos filtres.</strong>Allégez-les dans Réglages : prix récents, ouverte maintenant, 24 h/24, enseigne ou services.</div>'
        : trip
          ? '<div class="empty"><strong>Aucune station avec du ' + esc(fuel.name) + ' près de cette route.</strong>Augmentez l’écart maximal de la route dans Réglages, ou choisissez un autre carburant.</div>'
          : '<div class="empty"><strong>Aucune station avec du ' + esc(fuel.name) + ' dans ce rayon.</strong>Agrandissez le rayon dans Réglages, ou choisissez un autre carburant.</div>';
      drawMap([], null, !noFit, null);
      return;
    }
    var now = new Date();
    var prices = all.map(function (s) { return s.price; }).sort(function (a, b) { return a - b; });
    var tiers = all.length >= 6 ? [quantile(prices, 1 / 3), quantile(prices, 2 / 3)] : null;
    if (tiers && tiers[1] - tiers[0] < 0.002) tiers = null;
    var cheapest = all.slice().sort(byPrice)[0];
    var med = median(prices);
    var saving = (med - cheapest.price) * liters();
    var yearly = (med - cheapest.price) * kmYear() * conso() / 100;
    var bestCost = all.slice().sort(function (a, b) { return (realCost(a) - realCost(b)) || (a.dist - b.dist); })[0];
    var gain = realCost(cheapest) - realCost(bestCost);
    var age = ageLabel(cheapest.maj);
    var where = trip ? "km " + Math.round(cheapest.along) + " du trajet" : km1.format(tripKm(cheapest)) + " km";
    /* le prix reste le même élément d'un affichage à l'autre : ses chiffres peuvent défiler */
    if (!board.querySelector(".p")) board.innerHTML = '<h2></h2><div class="p"><number-flow></number-flow><sup>€/L</sup></div><div class="w"></div>';
    board.querySelector("h2").textContent = trip ? "Le moins cher sur votre trajet" : "Le moins cher près de vous";
    Mouv.nombre(board.querySelector("number-flow"), cheapest.price, "p");
    board.querySelector(".w").innerHTML =
      esc(cheapest.brand || "") + (cheapest.brand ? " · " : "") + '<span class="cap">' + esc(cheapest.ville) + '</span> · ' + esc(where) +
        (age ? " · " + esc(age.replace("mis à jour ", "")) : "") +
        '<button class="open" type="button" data-open="' + esc(cheapest.id) + '">Fiche</button>';
    if (!stats.querySelector("number-flow")) stats.innerHTML = '<div><b><number-flow></number-flow><i hidden>—</i></b><span></span></div><div><b><number-flow></number-flow><i hidden>—</i></b><span>économisés par an</span></div><div class="wide"></div>';
    var cases = stats.children;
    cases[0].querySelector("span").textContent = "sur ce plein de " + liters() + " L";
    [[saving >= 0.05, -saving, "e"], [yearly >= 1, Math.round(yearly), "e0"]].forEach(function (x, n) {
      var nb = cases[n].querySelector("number-flow");
      nb.style.display = x[0] ? "" : "none";
      cases[n].querySelector("i").hidden = x[0];
      if (n === 1) nb.numberPrefix = "≈ ";
      if (x[0]) Mouv.nombre(nb, x[1], x[2]);
    });
    var st = "";
    if (bestCost.id !== cheapest.id && gain >= 0.3) {
      st = 'Détour compris, <b>' + esc(bestCost.brand || bestCost.ville) + '</b> (' + esc(nf3.format(bestCost.price)) + ' €, ' +
        (trip ? 'km ' + Math.round(bestCost.along) : esc(km1.format(tripKm(bestCost))) + ' km') + ') revient <b>' + esc(eur.format(gain)) + ' moins cher</b> sur le plein.';
    }
    cases[2].innerHTML = st;
    cases[2].hidden = !st;
    stats.hidden = false;

    var list = sorted(all);
    var shown = list.slice(0, state.shown);
    var head = trip
      ? plural(list.length, "station", "stations") + ' près de la route · ' + Math.round(state.trip.route.km) + ' km, ' + hmDuration(state.trip.route.min)
      : plural(list.length, "station", "stations") + ' à moins de ' + $("radius").value + ' km';
    if (filterCount()) head += ' · ' + plural(filterCount(), "filtre", "filtres");
    $("countText").textContent = head;
    $("listHead").hidden = false;
    var html = '<ol class="list">';
    shown.forEach(function (s) {
      var h = ageHours(s.maj), stale = h != null && h > FRESH_H;
      var lbl = ageLabel(s.maj);
      var oi = openInfo(s, now);
      var g = gapLabel(s.price, cheapest.price);
      var others = otherPrices(s, fuel);
      var fav = isFav(s.id);
      var tier = tierOf(s.price, tiers);
      var rup = s.ruptures.filter(function (k) { return k !== fuel.key; }).map(function (k) { return FUELS[k].name; });
      var dot = trip
        ? '<div class="dot t-' + (tier || "mid") + '" title="Position sur le trajet">' + Math.round(s.along) + '<small>km</small></div>'
        : '<div class="dot t-' + (tier || "mid") + '" title="' + (s.road != null ? "Distance par la route" : "Distance à vol d’oiseau") + '">' + esc(km1.format(tripKm(s))) + '<small>km</small></div>';
      var sub = trip ? "détour ≈ " + km1.format(2 * s.dist) + " km" : (s.road != null ? "par la route" : "à vol d’oiseau");
      html +=
        '<li class="item' + (state.selected === s.id ? " sel" : "") + '" data-id="' + esc(s.id) + '">' + dot +
          '<div class="addr" data-open="' + esc(s.id) + '">' + (s.brand ? '<span class="brand">' + esc(s.brand) + '</span>' : '') + '<b>' + esc(s.ville) + '</b>' +
            '<span class="a">' + esc(s.adresse) + '</span><span class="d">' + esc(sub) + '</span>' +
            (others ? '<span class="others">' + esc(others) + '</span>' : '') + '</div>' +
          '<div class="pr">' + esc(nf3.format(s.price)) + '<small class="u">€</small><span class="gap' + (g.cls ? " " + g.cls : "") + '">' + esc(g.text) + '</span></div>' +
          '<div class="foot">' +
            (s.h24 ? '<span class="chip ok">24 h/24</span>' : '') +
            (!s.h24 && oi.label ? '<span class="chip' + (oi.open ? ' ok' : ' stale') + '">' + esc(oi.label) + '</span>' : '') +
            (lbl ? '<span class="chip' + (stale ? ' stale' : '') + '">' + esc(lbl.replace("mis à jour ", "")) + '</span>' : '') +
            '<span class="chip">plein ≈ ' + esc(eur.format(realCost(s))) + '</span>' +
            (rup.length ? '<span class="chip rupture" title="Rupture signalée pour d’autres carburants">' + Mouv.icone("warn") + ' ' + esc(rup.join(", ")) + ' en rupture</span>' : '') +
            '<span class="acts">' +
              '<button class="act fav" type="button" data-fav="' + esc(s.id) + '" aria-pressed="' + fav + '">' + (fav ? Mouv.icone("starf") + " Suivie" : Mouv.icone("star") + " Suivre") + '</button>' +
              '<button class="act show" type="button" data-id="' + esc(s.id) + '">Carte</button>' +
              '<a' + navAttrs(s, stationName(s)) + '>Itinéraire</a>' +
            '</span>' +
          '</div>' +
        '</li>';
    });
    html += "</ol>";
    if (list.length > shown.length) {
      var rest = Math.min(STEP, list.length - shown.length);
      html += '<button class="btn more" id="more" type="button">Afficher ' + rest + ' de plus</button>';
    }
    if (!trip && state.total > MAX_ROWS) {
      html += '<p class="note">Zone très dense : seules les ' + MAX_ROWS + ' stations les moins chères du rayon sont analysées sur ' + state.total + '.</p>';
    }
    results.innerHTML = html;
    $("legend").hidden = !tiers || !map;
    drawMap(shown, cheapest, !noFit, tiers);
  }

  function initMap() {
    if (!window.L) { $("map").hidden = true; return; }
    map = L.map("map", { scrollWheelZoom: false }).setView([46.6, 2.4], 6);
    map.attributionControl.setPrefix('<a href="https://leafletjs.com/" target="_blank" rel="noopener">Leaflet</a>');
    L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}", {
      maxZoom: 19,
      attribution: 'Fond de carte &copy; <a href="https://www.esri.com/" target="_blank" rel="noopener">Esri</a> et ses partenaires'
    }).addTo(map);
    layer = L.layerGroup().addTo(map);
  }

  function drawMap(list, best, fit, tiers) {
    if (!map) return;
    layer.clearLayers();
    markers = {};
    var trip = state.mode === "trip" && state.trip;
    if (!trip && state.lat == null) { map.setView([46.6, 2.4], 6); return; }
    var pts = [];
    if (trip) {
      var line = L.polyline(state.trip.route.pts, { color: getComputedStyle(document.documentElement).getPropertyValue("--focus").trim() || "#0b5fd6", weight: 5, opacity: .75, interactive: false });
      line.addTo(layer);
      [[state.trip.from, "pin-me"], [state.trip.to, "pin-end"]].forEach(function (x) {
        L.marker([x[0].lat, x[0].lon], { icon: L.divIcon({ className: "pin " + x[1], html: "<span></span>", iconSize: [58, 24], iconAnchor: [29, 12] }), interactive: false, keyboard: false }).addTo(layer);
      });
      line.getLatLngs().forEach(function (ll) { pts.push([ll.lat, ll.lng]); });
    } else {
      pts.push([state.lat, state.lon]);
      L.marker([state.lat, state.lon], {
        icon: L.divIcon({ className: "pin pin-me", html: "<span></span>", iconSize: [58, 24], iconAnchor: [29, 12] }),
        interactive: false, keyboard: false
      }).addTo(layer);
    }
    var fuel = getSelectedFuel(), now = new Date();
    list.forEach(function (s) {
      var isBest = best && s.id === best.id, tier = tierOf(s.price, tiers);
      var m = L.marker([s.lat, s.lon], {
        icon: L.divIcon({
          className: "pin" + (isBest ? " pin-best" : tier ? " pin-" + tier : ""),
          html: "<span>" + esc(nf3.format(s.price)) + "</span>",
          iconSize: [58, 24], iconAnchor: [29, 12]
        }),
        zIndexOffset: isBest ? 1000 : tier === "low" ? 500 : 0,
        title: stationName(s) + " " + nf3.format(s.price) + " €/L"
      });
      var allPrices = Object.keys(FUELS).filter(function (k) { return s.prices[k] != null; }).map(function (k) {
        var l = esc(FUELS[k].name) + " : " + esc(nf3.format(s.prices[k])) + " €/L";
        return k === fuel.key ? "<b>" + l + "</b>" : l;
      }).join("<br>");
      var oi = openInfo(s, now);
      var pos = trip ? "km " + Math.round(s.along) + " · détour ≈ " + km1.format(2 * s.dist) + " km" : km1.format(tripKm(s)) + " km";
      m.bindPopup((s.brand ? "<strong>" + esc(s.brand) + "</strong><br>" : "") +
        "<span style='text-transform:capitalize'>" + esc(s.ville) + "</span> · " + esc(pos) +
        (s.h24 ? "<br>24 h/24" : oi.label ? "<br>" + esc(oi.label) : "") +
        "<div class='pop-prices'>" + allPrices + "</div>" +
        "<a" + navAttrs(s, stationName(s)) + ">Itinéraire</a> · <a href='#' class='pop-open' data-open='" + esc(s.id) + "'>Fiche</a>");
      m.on("click", function () {
        select(s.id, false);
        var el = itemEl(s.id);
        if (el) el.scrollIntoView({ behavior: smooth() ? "smooth" : "auto", block: "center" });
      });
      m.addTo(layer);
      markers[s.id] = m;
      if (!trip) pts.push([s.lat, s.lon]);
    });
    map.invalidateSize();
    if (fit && pts.length) map.fitBounds(pts, { padding: [30, 30], maxZoom: 14 });
  }

  /* ---------- Lien partageable ---------- */

  function updateUrl() {
    var p = new URLSearchParams();
    p.set("fuel", $("fuel").value);
    if (state.mode === "trip" && state.trip) {
      var f = state.trip.from, t = state.trip.to;
      p.set("de", f.label === "Votre position" ? f.lat.toFixed(4) + "," + f.lon.toFixed(4) : f.label);
      p.set("a", t.label);
      p.set("ecart", $("detour").value);
    } else {
      p.set("r", $("radius").value);
      if (state.q) p.set("q", state.q);
      else if (state.lat != null) { p.set("lat", state.lat.toFixed(4)); p.set("lon", state.lon.toFixed(4)); }
    }
    var qs = p.toString();
    if (!APP) { try { history.replaceState(null, "", location.pathname + "?" + qs + location.hash); } catch (e) {} }
    return qs;
  }
  function readUrl() {
    var out = {};
    try {
      var p = new URLSearchParams(location.search);
      if (FUELS[p.get("fuel")]) out.fuel = p.get("fuel");
      if (p.get("r")) out.r = p.get("r");
      if (p.get("q")) out.q = p.get("q").trim();
      if (p.get("a")) { out.tripTo = p.get("a").trim(); out.tripFrom = (p.get("de") || "").trim(); out.ecart = p.get("ecart"); }
      if (/^\d+$/.test(p.get("station") || "")) out.station = p.get("station");
      var la = parseFloat(p.get("lat")), lo = parseFloat(p.get("lon"));
      if (isFinite(la) && isFinite(lo) && Math.abs(la) <= 90 && Math.abs(lo) <= 180) { out.lat = la; out.lon = lo; }
    } catch (e) {}
    return out;
  }
  function share() {
    var qs = updateUrl(), fuel = getSelectedFuel();
    var url = publicBase() + "?" + qs;
    var title = state.mode === "trip" && state.trip
      ? fuel.name + " le moins cher entre " + state.trip.from.label + " et " + state.trip.to.label
      : fuel.name + " le moins cher" + (state.label && state.label !== "Votre position" ? " · " + state.label : "");
    shareLink(title, url, "Lien copié. Collez-le dans un message ou dans vos favoris.");
  }

  /* ---------- Chargement ---------- */

  function load() {
    if (state.mode === "trip") { if (state.trip) loadTrip(); return; }
    if (state.lat == null) return;
    if (state.ctrl) state.ctrl.abort();
    state.ctrl = new AbortController();
    var ctrl = state.ctrl;
    var fuel = getSelectedFuel();
    var radius = parseInt($("radius").value, 10);
    var lat = state.lat, lon = state.lon;
    updateUrl();
    Mouv.attente(true, $("results"));
    setStatus("Recherche des stations " + fuel.name + " dans un rayon de " + radius + " km…");
    fetchStations(lat, lon, radius, ctrl.signal).then(function (res) {
      var ignored = 0, list = [];
      res.rows.forEach(function (r) {
        if (r[fuel.rupField]) return;
        var s = normalize(r, lat, lon);
        if (!s) return;
        if (s.prices[fuel.key] == null) { ignored++; return; }
        applyFuel(s, fuel);
        if (s.dist <= radius) list.push(s);
      });
      var base = (state.label ? state.label + " · " : "") + plural(list.length, "station", "stations") + " avec du " + fuel.name + " à moins de " + radius + " km." +
        (ignored ? " " + plural(ignored, "prix aberrant ignoré", "prix aberrants ignorés") + "." : "");
      afterLoad(list, res.total, ctrl, base);
    }).catch(function (e) {
      if (e && e.name === "AbortError") return;
      if (state.ctrl === ctrl) Mouv.attente(false, $("results"));
      setStatus("Impossible de récupérer les prix. " + (e && e.message ? e.message + " " : "") + "Vérifiez votre connexion et réessayez.", true);
    });
  }

  /* Commun aux deux modes : enregistre les stations, puis ajoute distances routières et enseignes */
  function afterLoad(list, total, ctrl, base) {
    state.stations = list;
    state.total = total;
    state.shown = STEP;
    state.selected = null;
    state.loadedAt = Date.now();
    if (state.mode === "near") applyRoad();
    var histChanged = false;
    list.forEach(function (s) { if (recordHistory(s)) histChanged = true; });
    if (histChanged) saveHistory();
    if (navigator.onLine === false) base += " Hors ligne : derniers prix connus.";
    setStatus(base);
    renderFilterOptions();
    render(false);
    if (state.pendingStation) {
      var pid = state.pendingStation;
      state.pendingStation = null;
      if (stationById(pid)) { select(pid, true); openStation(pid); }
    }
    if (!list.length) return;
    if (state.mode === "near") fetchRoad(ctrl).then(function (ok) { if (ok && state.ctrl === ctrl) render(true); }).catch(function () {});
    fetchBrands(list, ctrl.signal).then(function (pts) {
      if (state.ctrl !== ctrl) return;
      attachBrands(list, pts);
      var changed = false;
      state.favs.forEach(function (f) {
        var s = stationById(f.id);
        if (s && s.brand && f.brand !== s.brand) { f.brand = s.brand; changed = true; }
      });
      if (changed) saveFavs();
      renderFilterOptions();
      render(true);
      if (stCurrent && stationById(stCurrent.id)) openStation(stCurrent.id);
    }).catch(function (e) {
      if ((e && e.name === "AbortError") || state.ctrl !== ctrl) return;
      setStatus(base + " Les enseignes sont indisponibles pour le moment.");
    });
  }

  function setPosition(lat, lon, label, q) {
    if (state.mode !== "near") setMode("near", true);
    state.lat = lat; state.lon = lon; state.label = label || ""; state.q = q || "";
    store(POS_KEY, { lat: lat, lon: lon, label: state.label, q: state.q });
    load();
  }

  function locate() {
    var btn = $("locate");
    if (!navigator.geolocation) { setStatus("La géolocalisation n’est pas disponible sur ce navigateur. Tapez une ville ou une adresse.", true); return; }
    btn.disabled = true;
    setStatus("Localisation en cours…");
    navigator.geolocation.getCurrentPosition(function (p) {
      btn.disabled = false;
      setPosition(p.coords.latitude, p.coords.longitude, "Votre position", "");
    }, function (err) {
      btn.disabled = false;
      var msg = err && err.code === 1
        ? "Localisation refusée. Autorisez-la dans votre navigateur, ou tapez une ville ou une adresse."
        : "Position introuvable. Tapez une ville ou une adresse. La localisation exige une page en HTTPS ou en localhost.";
      setStatus(msg, true);
    }, { enableHighAccuracy: false, timeout: 15000, maximumAge: 120000 });
  }

  function geocode(q) {
    setStatus("Recherche de l’adresse…");
    var u = new URL(GEO);
    u.searchParams.set("q", q);
    u.searchParams.set("limit", "1");
    tfetch(u.toString(), null).then(function (j) {
      var f = j && j.features && j.features[0];
      if (!f) { setStatus("Adresse introuvable. Essayez avec un nom de ville ou un code postal.", true); return; }
      setPosition(f.geometry.coordinates[1], f.geometry.coordinates[0], f.properties.label, q);
    }).catch(function () { setStatus("Le service d’adresses ne répond pas. Réessayez dans un instant.", true); });
  }

  /* ---------- Autocomplétion d'adresse ---------- */

  var ac = { items: [], active: -1, timer: 0, ctrl: null };
  function acClose() {
    $("acList").hidden = true;
    $("q").setAttribute("aria-expanded", "false");
    $("q").removeAttribute("aria-activedescendant");
    ac.active = -1;
  }
  function acRender() {
    var list = $("acList"), q = $("q");
    if (!ac.items.length) { acClose(); return; }
    list.innerHTML = ac.items.map(function (f, i) {
      var p = f.properties || {};
      return '<li role="option" id="ac-' + i + '" data-i="' + i + '" aria-selected="' + (i === ac.active) + '">' +
        esc(p.label) + (p.context ? '<small>' + esc(p.context) + '</small>' : '') + '</li>';
    }).join("");
    list.hidden = false;
    q.setAttribute("aria-expanded", "true");
    if (ac.active >= 0) {
      q.setAttribute("aria-activedescendant", "ac-" + ac.active);
      var el = $("ac-" + ac.active);
      if (el && el.scrollIntoView) el.scrollIntoView({ block: "nearest" });
    } else q.removeAttribute("aria-activedescendant");
  }
  function acPick(i) {
    var f = ac.items[i];
    if (!f || !f.geometry) return;
    var label = (f.properties && f.properties.label) || $("q").value;
    $("q").value = label;
    ac.items = [];
    acClose();
    if (ac.ctrl) ac.ctrl.abort();
    setPosition(f.geometry.coordinates[1], f.geometry.coordinates[0], label, label);
  }
  function acQuery(text) {
    if (ac.ctrl) ac.ctrl.abort();
    var c = ac.ctrl = new AbortController();
    var u = new URL(GEO);
    u.searchParams.set("q", text);
    u.searchParams.set("limit", "6");
    u.searchParams.set("autocomplete", "1");
    tfetch(u.toString(), c.signal, 8000).then(function (j) {
      if (ac.ctrl !== c || document.activeElement !== $("q")) return;
      ac.items = ((j && j.features) || []).filter(function (f) { return f && f.geometry && f.properties; });
      ac.active = -1;
      acRender();
    }).catch(function () {});
  }
  $("q").addEventListener("input", function () {
    clearTimeout(ac.timer);
    var v = this.value.trim();
    if (v.length < 3) { ac.items = []; if (ac.ctrl) ac.ctrl.abort(); acClose(); return; }
    ac.timer = setTimeout(function () { acQuery(v); }, 250);
  });
  $("q").addEventListener("keydown", function (e) {
    var n = ac.items.length, open = !$("acList").hidden;
    if (e.key === "ArrowDown" && n) { e.preventDefault(); ac.active = open ? (ac.active + 1) % n : 0; acRender(); }
    else if (e.key === "ArrowUp" && n) { e.preventDefault(); ac.active = ac.active <= 0 ? n - 1 : ac.active - 1; acRender(); }
    else if (e.key === "Enter" && open && ac.active >= 0) { e.preventDefault(); acPick(ac.active); }
    else if (e.key === "Escape" && open) { e.preventDefault(); acClose(); }
  });
  $("q").addEventListener("blur", function () { setTimeout(acClose, 150); });
  $("acList").addEventListener("mousedown", function (e) {
    e.preventDefault();
    var li = e.target.closest && e.target.closest("li[data-i]");
    if (li) acPick(parseInt(li.getAttribute("data-i"), 10));
  });

  /* ---------- Préférences ---------- */

  function savePrefs() {
    store(PREFS_KEY, { fuel: $("fuel").value, radius: $("radius").value, sort: $("sort").value, liters: $("liters").value, conso: $("conso").value, fresh: $("fresh").checked, only24: $("only24").checked, openNow: $("openNow").checked,
      kmYear: $("kmYear").value, detour: $("detour").value, mode: state.mode, brand: state.filters.brand, svc: state.filters.svc });
  }
  function setSelect(id, v) {
    var el = $(id), before = el.value;
    el.value = String(v);
    if (el.selectedIndex < 0) el.value = before;
  }
  function loadPrefs() {
    var p = recall(PREFS_KEY);
    if (!p || typeof p !== "object") return;
    if (p.fuel) setSelect("fuel", p.fuel);
    if (p.radius) setSelect("radius", p.radius);
    if (p.sort) setSelect("sort", p.sort);
    if (p.liters > 0) $("liters").value = p.liters;
    if (p.conso > 0) $("conso").value = p.conso;
    $("fresh").checked = p.fresh === true;
    $("only24").checked = p.only24 === true;
    $("openNow").checked = p.openNow === true;
    if (p.kmYear >= 0 && p.kmYear !== "") $("kmYear").value = p.kmYear;
    if (p.detour) setSelect("detour", p.detour);
    if (typeof p.brand === "string") state.filters.brand = p.brand;
    if (Array.isArray(p.svc)) state.filters.svc = p.svc.filter(function (x) { return typeof x === "string"; }).slice(0, 10);
    state.prefMode = p.mode === "trip" ? "trip" : "near";
  }

  /* ---------- Événements ---------- */

  $("locate").addEventListener("click", locate);
  $("share").addEventListener("click", share);
  $("searchForm").addEventListener("submit", function (e) {
    e.preventDefault();
    clearTimeout(ac.timer);
    if (ac.ctrl) ac.ctrl.abort();
    acClose();
    var q = $("q").value.trim();
    if (q) geocode(q);
  });
  $("fuel").addEventListener("change", function () { savePrefs(); if (state.lat != null) load(); else render(false); });
  $("radius").addEventListener("change", function () { savePrefs(); load(); });
  $("detour").addEventListener("change", function () { savePrefs(); if (state.mode === "trip" && state.trip) loadTrip(); });
  document.querySelector(".tabbar").addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest(".tabb");
    if (!b) return;
    var v = b.getAttribute("data-view");
    if (v === "near" || v === "trip") { if (state.mode === v) showView(v); else setMode(v); }
    else showView(v);
    window.scrollTo(0, 0);
  });
  $("placesSet").addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("[data-forget]");
    if (b) forgetPlace(b.getAttribute("data-forget"));
  });
  /* carburant : sélecteur de l'en-tête et celui des Réglages */
  $("fuel2").addEventListener("change", function () { $("fuel").value = this.value; $("fuel").dispatchEvent(new Event("change")); });
  $("fuel").addEventListener("change", function () { $("fuel2").value = this.value; });
  document.querySelectorAll(".seg [data-theme]").forEach(function (b) {
    b.addEventListener("click", function () { setTheme(b.getAttribute("data-theme")); });
  });
  $("tripBox").addEventListener("submit", function (e) { e.preventDefault(); $("tripFrom").blur(); $("tripTo").blur(); loadTrip(); });
  $("tripSwap").addEventListener("click", function () {
    var a = $("tripFrom"), b = $("tripTo"), va = a.value, vb = b.value, da = Object.assign({}, a.dataset), db = Object.assign({}, b.dataset);
    if (!va) { va = ""; }
    a.value = vb; b.value = va;
    ["lat", "lon", "label"].forEach(function (k) { delete a.dataset[k]; delete b.dataset[k]; if (db[k]) a.dataset[k] = db[k]; if (da[k]) b.dataset[k] = da[k]; });
    if (!b.value) b.focus();
  });
  attachAC($("tripFrom"), $("acFrom"));
  attachAC($("tripTo"), $("acTo"));
  $("refresh").addEventListener("click", function () { load(); fetchFavs(); });
  $("brandSel").addEventListener("change", function () { state.filters.brand = this.value; savePrefs(); state.shown = STEP; renderFilterOptions(); render(false); });
  $("svcList").addEventListener("change", function (e) {
    var x = e.target && e.target.getAttribute("data-svc");
    if (x == null) return;
    var i = state.filters.svc.indexOf(x);
    if (e.target.checked && i < 0) state.filters.svc.push(x);
    if (!e.target.checked && i >= 0) state.filters.svc.splice(i, 1);
    savePrefs(); state.shown = STEP;
    $("filterCount").hidden = !filterCount(); $("filterCount").textContent = filterCount();
    render(false);
  });
  $("clearFilters").addEventListener("click", function () { state.filters.brand = ""; state.filters.svc = []; savePrefs(); renderFilterOptions(); render(false); });
  /* fiche station : depuis la liste, le tableau du haut ou la carte */
  document.addEventListener("click", function (e) {
    var t = e.target && e.target.closest && e.target.closest("[data-open]");
    if (t && !e.target.closest("button.fav, button.show, a.nav")) { e.preventDefault(); openStation(t.getAttribute("data-open")); return; }
    var b = e.target && e.target.closest && e.target.closest("#stSheet button");
    if (b) {
      if (b.id === "stClose" || b.id === "stX") closeStation();
      else if (b.hasAttribute("data-stfav")) { toggleFav(b.getAttribute("data-stfav")); if (stCurrent) openStation(stCurrent.id); }
      else if (b.hasAttribute("data-stshare") && stCurrent) shareStation(stCurrent);
      else if (b.hasAttribute("data-stmap")) { var id = b.getAttribute("data-stmap"); closeStation(); select(id, true); }
      return;
    }
    if (e.target && e.target.id === "stSheet") closeStation();
  });
  ["sort", "fresh", "only24", "openNow"].forEach(function (id) {
    $(id).addEventListener("change", function () { savePrefs(); state.shown = STEP; render(false); });
  });
  ["liters", "conso", "kmYear"].forEach(function (id) {
    $(id).addEventListener("input", function () {
      savePrefs();
      if (!state.stations.length) return;
      if (state.mode === "trip") { render(true); return; }
      if (state.lat == null) return;
      render(true);
      clearTimeout(state.roadTimer);
      var c = state.ctrl;
      state.roadTimer = setTimeout(function () { if (c) fetchRoad(c).then(function (ok) { if (ok && state.ctrl === c) render(true); }).catch(function () {}); }, 600);
    });
  });
  $("results").addEventListener("click", function (e) {
    var t = e.target;
    if (!t || !t.closest) return;
    var fav = t.closest("button.fav");
    if (fav) { toggleFav(fav.getAttribute("data-fav")); return; }
    var show = t.closest("button.show");
    if (show) { select(show.getAttribute("data-id"), true); return; }
    if (t.closest("#more")) { state.shown += STEP; render(true); }
  });
  document.addEventListener("click", function (e) {
    var a = e.target && e.target.closest && e.target.closest("a.nav");
    if (a && openNav(a)) { e.preventDefault(); return; }
    var sh = $("navSheet");
    if (!sh.hidden && (e.target === sh || (e.target.closest && e.target.closest("#navCancel")))) closeNav();
    else if (!sh.hidden && e.target.closest && e.target.closest("#navList a")) setTimeout(closeNav, 300);
  });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") { closeNav(); closeStation(); } });
  $("places").addEventListener("click", function (e) {
    var t = e.target && e.target.closest && e.target.closest("button");
    if (!t) return;
    if (t.getAttribute("data-forget")) forgetPlace(t.getAttribute("data-forget"));
    else if (t.getAttribute("data-place")) usePlace(t.getAttribute("data-place"));
  });
  $("favs").addEventListener("click", function (e) {
    var b = e.target && e.target.closest && e.target.closest("button.star");
    if (b) toggleFav(b.getAttribute("data-fav"));
  });
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState !== "visible") return;
    var active = state.mode === "trip" ? !!state.trip : state.lat != null;
    if (active && state.loadedAt && Date.now() - state.loadedAt > REFRESH_MS) { load(); fetchFavs(); }
    else if (active) render(true);   /* met à jour « ouverte / fermée » */
  });

  /* ---------- Appli installable (PWA) ---------- */

  if (!APP && "serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) {
    window.addEventListener("load", function () { navigator.serviceWorker.register("sw.js").catch(function () {}); });
  }
  window.addEventListener("online", function () { load(); fetchFavs(); });

  /* ---------- Bouton « Installer l'application » ---------- */

  (function installButton() {
    var deferred = null, lastFocus = null;
    var btns = document.querySelectorAll("[data-install]");
    var ICON_SHARE = '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12"/><path d="M8 7l4-4 4 4"/><path d="M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1"/></svg>';
    var ICON_ADD = '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="4"/><path d="M12 8v8M8 12h8"/></svg>';
    var ICON_MENU = '<svg class="ico" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="12" cy="5" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="12" cy="19" r="2"/></svg>';

    function standalone() {
      return (window.matchMedia && (matchMedia("(display-mode: standalone)").matches || matchMedia("(display-mode: fullscreen)").matches || matchMedia("(display-mode: minimal-ui)").matches)) ||
        window.navigator.standalone === true || document.referrer.indexOf("android-app://") === 0;
    }
    /* Navigateurs qui proposent l'installation automatique (Chrome, Edge, Samsung Internet…) */
    var autoPrompt = "onbeforeinstallprompt" in window && !IS_IOS;
    var isMacSafari = !IS_IOS && /Macintosh/.test(UA) && /Safari\//.test(UA) && !/Chrome|Chromium|Edg|Firefox|OPR/.test(UA);
    var isMobile = IS_IOS || IS_ANDROID || /Mobi/i.test(UA);

    function show(on) {
      $("installRow").hidden = !on;
      for (var i = 0; i < btns.length; i++) if (btns[i].classList.contains("install-link")) btns[i].hidden = !on;
    }
    function installed() {
      deferred = null;
      show(false);
      closeSheet();
      $("installDoneRow").hidden = false;
    }
    function openSheet(html) {
      lastFocus = document.activeElement;
      $("installBody").innerHTML = html;
      Mouv.ouvrir($("installSheet"));
      $("installClose").focus();
    }
    function closeSheet() {
      if ($("installSheet").hidden) return;
      Mouv.fermer($("installSheet"));
      if (lastFocus && lastFocus.focus) lastFocus.focus();
      lastFocus = null;
    }
    function help() {
      if (IS_IOS) {
        var safari = /Safari\//.test(UA) && !/CriOS|FxiOS|EdgiOS|OPiOS/.test(UA);
        return '<ol class="steps">' +
          '<li><span>Touchez l’icône <b>Partager</b> ' + ICON_SHARE + ' (le carré avec une flèche vers le haut), ' + (IS_IOS && /iPad/.test(UA) ? "en haut de l’écran." : "en bas de l’écran.") + '</span></li>' +
          '<li><span>Faites défiler et choisissez <b>Sur l’écran d’accueil</b> ' + ICON_ADD + '.</span></li>' +
          '<li><span>Touchez <b>Ajouter</b>, en haut à droite.</span></li>' +
          '</ol>' +
          (safari ? '' : '<p class="sheet-text">Si vous ne trouvez pas ces options, ouvrez cette page dans Safari.</p>');
      }
      if (isMacSafari) {
        return '<ol class="steps">' +
          '<li><span>Dans la barre de menus, ouvrez <b>Fichier</b>.</span></li>' +
          '<li><span>Choisissez <b>Ajouter au Dock</b>.</span></li>' +
          '<li><span>Cliquez sur <b>Ajouter</b>.</span></li></ol>';
      }
      if (autoPrompt) {
        return '<ol class="steps">' +
          '<li><span>Ouvrez le menu du navigateur ' + ICON_MENU + '.</span></li>' +
          '<li><span>Choisissez <b>Installer CarbuMalin</b>' + (isMobile ? ' ou <b>Ajouter à l’écran d’accueil</b>' : ' (sur ordinateur, aussi via l’icône d’installation à droite de la barre d’adresse)') + '.</span></li>' +
          '<li><span>Confirmez avec <b>Installer</b>.</span></li></ol>';
      }
      if (isMobile) {
        return '<ol class="steps">' +
          '<li><span>Ouvrez le menu du navigateur ' + ICON_MENU + ' (en haut ou en bas à droite).</span></li>' +
          '<li><span>Choisissez <b>Installer</b> ou <b>Ajouter à l’écran d’accueil</b> ' + ICON_ADD + '.</span></li>' +
          '<li><span>Confirmez avec <b>Ajouter</b>.</span></li></ol>';
      }
      return '<p class="sheet-text">Ce navigateur ne sait pas installer les applications web. Ouvrez cette page dans <b>Chrome</b> ou <b>Edge</b> : un bouton d’installation apparaîtra ici. Vous pouvez aussi simplement ajouter la page à vos favoris.</p>';
    }

    if (APP || standalone()) return;   /* déjà ouverte en mode application (ou dans l'APK) : aucun bouton */

    window.addEventListener("beforeinstallprompt", function (e) {
      e.preventDefault();       /* pas de bandeau automatique : seul notre bouton propose l'installation */
      deferred = e;
      show(true);
    });
    window.addEventListener("appinstalled", installed);
    if (window.matchMedia) {
      var mq = matchMedia("(display-mode: standalone)");
      var onMode = function (ev) { if (ev.matches) { show(false); $("installDoneRow").hidden = true; } };
      if (mq.addEventListener) mq.addEventListener("change", onMode); else if (mq.addListener) mq.addListener(onMode);
    }

    /* iPhone, iPad, Firefox, Safari… : bouton visible tout de suite. Chrome/Edge : il attend « beforeinstallprompt ». */
    if (!autoPrompt) show(true);

    for (var i = 0; i < btns.length; i++) btns[i].addEventListener("click", function () {
      if (deferred) {
        var ev = deferred;
        deferred = null;          /* l'événement ne peut servir qu'une fois */
        ev.prompt();
        ev.userChoice.then(function (r) {
          if (r && r.outcome === "accepted") installed();
          /* refus : on laisse le bouton, sans rien rouvrir ; Chrome renverra un nouvel événement plus tard */
          else show(true);
        }).catch(function () {});
        return;
      }
      openSheet(help());
    });
    $("installClose").addEventListener("click", closeSheet);
    $("installSheet").addEventListener("click", function (e) { if (e.target === this) closeSheet(); });
    document.addEventListener("keydown", function (e) { if (e.key === "Escape") closeSheet(); });
  })();

  /* ---------- Appli Android (APK) ---------- */

  /* Bouton Retour du téléphone : ferme d'abord une fenêtre ouverte */
  window.carbuBack = function () {
    if (!$("stSheet").hidden) { closeStation(); return true; }
    if (!$("navSheet").hidden) { closeNav(); return true; }
    if (!$("installSheet").hidden) { Mouv.fermer($("installSheet")); return true; }
    if (map) { try { map.closePopup(); } catch (e) {} }
    return false;
  };
  /* Nouvelle version de l'APK disponible ? (vérifié une fois par jour) */
  function checkAppUpdate() {
    if (!APP || !APP.versionCode) return;
    var last = recall("carbu-maj-verif") || 0;
    if (Date.now() - last < 864e5 && !recall("carbu-maj-dispo")) return;
    store("carbu-maj-verif", Date.now());
    tfetch("https://api.github.com/repos/almeldawy/CarbuMalin/releases/latest", null, 10000).then(function (j) {
      var m = j && j.tag_name && String(j.tag_name).match(/(\d+)$/);
      var latest = m ? parseInt(m[1], 10) : 0, mine = APP.versionCode();
      store("carbu-maj-dispo", latest > mine ? latest : 0);
      if (latest > mine) showUpdate();
    }).catch(function () {});
  }
  function showUpdate() {
    var bar = $("updateBar");
    bar.innerHTML = '<span>Une nouvelle version de CarbuMalin est disponible.</span>' +
      '<a class="btn" href="https://github.com/almeldawy/CarbuMalin/releases/latest/download/CarbuMalin.apk">Télécharger</a>';
    bar.hidden = false;
  }

  /* ---------- Démarrage ---------- */

  applyTheme();
  Mouv.tirer($("stSheet"), closeStation);
  initMap();
  loadPrefs();
  $("fuel2").value = $("fuel").value;
  if (APP && APP.versionName) $("appInfo").textContent = "Appli Android, version " + APP.versionName();
  var favs = recall(FAV_KEY);
  state.favs = Array.isArray(favs) ? favs.filter(function (f) { return f && f.id != null && isFinite(f.lat) && isFinite(f.lon); }).map(function (f) { f.id = String(f.id); return f; }) : [];
  var places = recall(PLACES_KEY);
  if (places && typeof places === "object") Object.keys(PLACES).forEach(function (k) {
    var v = places[k];
    if (v && isFinite(v.lat) && isFinite(v.lon)) state.places[k] = v;
  });
  renderPlaces();
  /* dernier trajet saisi */
  var lastTrip = recall(TRIP_KEY);
  if (lastTrip && typeof lastTrip === "object") {
    [["tripFrom", "from", "fromLat", "fromLon"], ["tripTo", "to", "toLat", "toLon"]].forEach(function (x) {
      var el = $(x[0]), v = lastTrip[x[1]];
      if (typeof v !== "string" || !v) return;
      el.value = v;
      if (lastTrip[x[2]] && lastTrip[x[3]]) { el.dataset.lat = lastTrip[x[2]]; el.dataset.lon = lastTrip[x[3]]; el.dataset.label = v; }
    });
  }
  var fromUrl = readUrl();
  if (fromUrl.fuel) setSelect("fuel", fromUrl.fuel);
  if (fromUrl.r) setSelect("radius", fromUrl.r);
  if (fromUrl.ecart) setSelect("detour", fromUrl.ecart);
  renderFilterOptions();
  if (APP) checkAppUpdate();
  if (recall("carbu-maj-dispo") && APP && recall("carbu-maj-dispo") > APP.versionCode()) showUpdate();

  if (fromUrl.station) {
    setMode("near", true); render(false); fetchFavs();
    openSharedStation(fromUrl.station);
  } else if (fromUrl.tripTo) {
    setMode("trip", true);
    ["tripFrom", "tripTo"].forEach(function (id) { var el = $(id); delete el.dataset.lat; delete el.dataset.lon; delete el.dataset.label; });
    $("tripFrom").value = fromUrl.tripFrom || "";
    $("tripTo").value = fromUrl.tripTo;
    render(false); fetchFavs();
    loadTrip();
  } else if (fromUrl.q || fromUrl.lat != null) {
    setMode("near", true); render(false); fetchFavs();
    if (fromUrl.q) { $("q").value = fromUrl.q; geocode(fromUrl.q); }
    else setPosition(fromUrl.lat, fromUrl.lon, "Position partagée", "");
  } else if (state.prefMode === "trip") {
    setMode("trip", true);
    render(false); fetchFavs();
    if ($("tripTo").value.trim() && $("tripTo").dataset.lat && ($("tripFrom").dataset.lat || !$("tripFrom").value.trim())) {
      /* refait le dernier trajet seulement si les lieux sont connus (pas de demande de position sans action) */
      if ($("tripFrom").value.trim()) loadTrip();
    }
  } else {
    setMode("near", true);
    render(false); fetchFavs();
    var saved = recall(POS_KEY);
    if (saved && isFinite(saved.lat) && isFinite(saved.lon)) {
      state.lat = saved.lat; state.lon = saved.lon; state.label = saved.label || ""; state.q = saved.q || "";
      render(false);
      load();
    }
  }
})();
