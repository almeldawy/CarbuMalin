/* CarbuMalin : mouvements. Chargé avant app.js, qui l'appelle par « Mouv ». */
var Mouv = (function () {
  "use strict";
  var NF = { p: { minimumFractionDigits: 3, maximumFractionDigits: 3 }, e: { style: "currency", currency: "EUR" }, e0: { style: "currency", currency: "EUR", maximumFractionDigits: 0 } };
  function calme() { return !!(window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches); }
  function jeton(n) { return getComputedStyle(document.documentElement).getPropertyValue(n).trim() || "ease-out"; }
  function icone(n) { return '<svg class="i" aria-hidden="true"><use href="#i-' + n + '"/></svg>'; }

  /* Chiffres qui défilent comme à la pompe */
  function nombre(el, v, fmt) {
    if (!el) return;
    if (!el.update) { el.textContent = (el.numberPrefix || "") + new Intl.NumberFormat("fr-FR", NF[fmt]).format(v); return; }
    if (!el.dataset.pret) { el.locales = "fr-FR"; el.format = NF[fmt]; el.dataset.pret = "1"; }
    el.update(v);
  }

  /* Avant / après : les cartes (data-id) glissent vers leur nouvelle place, même si la liste a été réécrite */
  function agencer(boite, sel, changer) {
    var avant = {}, H = window.innerHeight, avait = false;
    boite.querySelectorAll(sel).forEach(function (e) { var r = e.getBoundingClientRect(); if (r.height) { avant[e.getAttribute("data-id")] = r; avait = true; } });
    changer();
    if (calme() || !document.body.animate) return;
    var k = 0, doux = jeton("--ressort-doux"), sortie = jeton("--sortie"), els = boite.querySelectorAll(sel), apres = [];
    els.forEach(function (e) { apres.push(e.getBoundingClientRect()); });
    els.forEach(function (e, n) {
      var b = apres[n], a = avant[e.getAttribute("data-id")];
      if (!b.height) return;
      var visible = b.top < H && b.bottom > 0;
      if (a) {
        var dy = a.top - b.top, dx = a.left - b.left;
        if ((Math.abs(dy) < 1 && Math.abs(dx) < 1) || (!visible && !(a.top < H && a.bottom > 0))) return;
        dy = Math.max(-H, Math.min(H, dy));
        e.animate([{ transform: "translate(" + dx + "px," + dy + "px)" }, { transform: "none" }], { duration: 520, easing: doux });
      } else if (visible) {
        e.animate([{ opacity: 0, transform: "translateY(" + (avait ? 0 : 18) + "px)" }, { opacity: 1, transform: "none" }], { duration: 340, easing: sortie, delay: avait ? 0 : Math.min(k++, 7) * 45, fill: "backwards" });
      }
    });
  }

  /* Fenêtres */
  function ouvrir(s) { clearTimeout(s._t); s.classList.remove("part"); s.style.removeProperty("--tire"); var b = s.querySelector(".sheet-box"); if (b) b.style.transform = ""; s.hidden = false; }
  function fermer(s) {
    if (s.hidden || s.classList.contains("part")) return;
    if (calme()) { s.hidden = true; return; }
    s.classList.add("part");
    s._t = setTimeout(function () { ouvrir(s); s.hidden = true; }, 200);
  }
  /* Tirer la fiche vers le bas pour la fermer */
  function tirer(s, clore) {
    var boite = s.querySelector(".sheet-box"), poig = document.createElement("div"), y0 = null, y = 0, t0 = 0;
    poig.className = "tirette"; poig.setAttribute("aria-hidden", "true"); boite.prepend(poig);
    poig.addEventListener("pointerdown", function (e) { y0 = e.clientY; y = 0; t0 = Date.now(); boite.style.animation = "none"; poig.setPointerCapture(e.pointerId); });
    poig.addEventListener("pointermove", function (e) { if (y0 === null) return; y = Math.max(0, e.clientY - y0); boite.style.transform = "translateY(" + y + "px)"; });
    function lacher(e) {
      if (y0 === null) return;
      if (e.type === "pointerup") y = Math.max(0, e.clientY - y0);   /* geste très bref : la dernière position compte */
      y0 = null;
      boite.style.animation = "";
      var vite = y > 24 && y / Math.max(1, Date.now() - t0) > .5;
      if (y > 110 || vite) { s.style.setProperty("--tire", y + "px"); clore(); return; }
      boite.style.animation = "none"; boite.style.transform = "";
      if (y && !calme()) boite.animate([{ transform: "translateY(" + y + "px)" }, { transform: "none" }], { duration: 520, easing: jeton("--ressort-doux") });
    }
    poig.addEventListener("pointerup", lacher); poig.addEventListener("pointercancel", lacher);
  }

  /* Changement d'onglet : le contenu arrive en douceur (la carte ne bouge pas) */
  function vue(main) {
    if (calme() || !main.animate) return;
    [].forEach.call(main.children, function (e) { if (e.offsetHeight && !e.classList.contains("mapbox")) e.animate([{ opacity: 0, transform: "translateY(10px)" }, { opacity: 1, transform: "none" }], { duration: 340, easing: jeton("--sortie") }); });
  }
  function rebond(el) { if (el && !calme()) el.animate([{ transform: "scale(.5)" }, { transform: "none" }], { duration: 520, easing: jeton("--ressort-vif") }); }

  /* Chargement : cartes fantômes si la liste est vide, sinon la liste s'estompe */
  function attente(on, res) {
    document.body.classList.toggle("charge", on);
    if (on && !res.querySelector(".item")) res.innerHTML = new Array(4).fill('<div class="fantome" aria-hidden="true"><i></i><i></i><i></i><i></i></div>').join("");
    if (!on && res.querySelector(".fantome")) res.innerHTML = "";
  }

  /* Ranger « Mes stations » : dnd kit n'est chargé qu'au premier besoin */
  var nettoyer = null, enCours = false, charge = null;
  function dnd() {
    if (window.DndKit) return Promise.resolve();
    return charge || (charge = new Promise(function (ok, ko) { var s = document.createElement("script"); s.src = "vendor/mouvement/dnd-kit.js"; s.onload = ok; s.onerror = function () { charge = null; ko(); }; document.head.append(s); }));
  }
  function oublierTri() { if (nettoyer) { nettoyer(); nettoyer = null; } }
  function trier(liste, fin) {
    if (liste.children.length < 2) return;
    dnd().then(function () {
      if (!liste.isConnected || nettoyer) return;
      var K = window.DndKit, nom = function (s) { return (s && s.element && s.element.dataset.nom) || "Station"; };
      var m = new K.DragDropManager({
        /* au doigt, la poignée répond tout de suite (sans réglage : appui prolongé d'un quart de seconde) */
        sensors: function (d) { return d.map(function (s) { return s === K.PointerSensor ? s.configure({ activationConstraints: [new K.PointerActivationConstraints.Distance({ value: 4 })] }) : s; }); },
        plugins: function (d) {
        return d.filter(function (p) { return p !== K.Accessibility; }).concat(K.Accessibility.configure({
          screenReaderInstructions: { draggable: "Espace pour prendre, flèches pour déplacer, Espace pour poser, Échap pour annuler." },
          announcements: { dragstart: function (e) { return nom(e.operation.source) + " : prise"; }, dragover: function (e) { return e.operation.source ? nom(e.operation.source) + " : position " + (e.operation.source.index + 1) : ""; }, dragend: function (e) { return e.canceled ? "Déplacement annulé" : nom(e.operation.source) + " : posée"; } }
        })); } });
      var it = [].map.call(liste.children, function (el, i) {
        return new K.Sortable({ id: el.dataset.id, index: i, element: el, handle: el.querySelector(".poignee"), transition: { duration: calme() ? 0 : 340, easing: jeton("--sortie") } }, m);
      });
      m.monitor.addEventListener("dragstart", function () { enCours = true; });
      m.monitor.addEventListener("dragend", function (e) {
        var ids = it.slice().sort(function (a, b) { return a.index - b.index; }).map(function (s) { return s.id; });
        setTimeout(function () { enCours = false; fin(e.canceled ? null : ids); }, 380);
      });
      nettoyer = function () { it.forEach(function (s) { s.destroy(); }); m.destroy(); };
    }).catch(function () {});
  }
  return { nombre: nombre, agencer: agencer, ouvrir: ouvrir, fermer: fermer, tirer: tirer, vue: vue, rebond: rebond, attente: attente, trier: trier, oublierTri: oublierTri, occupe: function () { return enCours; }, icone: icone };
})();
