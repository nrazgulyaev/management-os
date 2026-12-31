/*
 * Arconique booking widget. A company puts this on its own website:
 *
 *   <div data-arconique-booking="company-address"></div>
 *   <script async src="https://os.arconique.com/book/widget.js"></script>
 *
 * Options on the div: data-view="button" (one button instead of the search bar),
 * data-villa="<id>" (one villa), data-lang="en|ru|id" (otherwise the page's
 * language), data-color="#112233" (button colour).
 *
 * It draws the search bar and opens our booking pages in a window over the
 * website. Prices, free dates and the booking itself live on those pages.
 * While the company's booking site is switched off, nothing is drawn.
 */
(function () {
  "use strict";
  if (window.ArconiqueBooking) return window.ArconiqueBooking.scan();

  var ORIGIN = new URL(document.currentScript ? document.currentScript.src : "https://os.arconique.com").origin;
  var LOCALE = { en: "en-GB", ru: "ru-RU", id: "id-ID" };
  var DAY = 864e5;
  // Inside a site builder's own frame a window cannot cover the page: open a tab.
  var FRAMED = window.self !== window.top;

  var CSS =
    ":host{display:block;font-family:inherit;color:#2b211a}*{box-sizing:border-box}" +
    "button{font:inherit;color:inherit;border:0;background:none;padding:0;margin:0;cursor:pointer;-webkit-tap-highlight-color:transparent}" +
    ":focus-visible{outline:2px solid var(--c);outline-offset:2px}" +
    ".wrap{container-type:inline-size}" +
    ".bar{display:grid;grid-template-columns:minmax(0,1fr) auto auto;align-items:stretch;gap:0;padding:8px;border:1px solid #e6dfd4;border-radius:22px;background:#fff;box-shadow:0 18px 40px -28px rgba(43,33,26,.45);font-size:16px;line-height:1.3}" +
    ".dates{display:grid;grid-template-columns:1fr 1fr;min-width:0;border-radius:15px;text-align:left;transition:background .2s}" +
    ".dates:hover{background:#f7f3ec}" +
    ".cell{display:block;min-width:0;padding:11px 18px}.cell+.cell{border-left:1px solid #eee7dc}" +
    ".cap{display:block;font-size:13px;color:#75695e}.val{display:block;margin-top:3px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.val.none{font-weight:400;color:#75695e}" +
    ".guests{display:flex;align-items:center;gap:16px;padding:8px 20px;border-left:1px solid #eee7dc}" +
    ".step{display:flex;align-items:center;gap:10px}.step b{min-width:20px;text-align:center;font-weight:600}" +
    ".step button{width:34px;height:34px;border-radius:50%;background:#f4efe6;font-size:19px;line-height:1}.step button:disabled{opacity:.4;cursor:default}" +
    ".go{min-height:52px;padding:0 28px;border-radius:15px;background:var(--c);color:var(--on);font-weight:600;white-space:nowrap;transition:filter .2s,transform .2s}.go:hover{filter:brightness(.93)}.go:active{transform:scale(.98)}" +
    ".one{display:inline-block;font-size:16px}" +
    "@container(max-width:680px){.bar{grid-template-columns:minmax(0,1fr)}.guests{justify-content:space-between;border-left:0;border-top:1px solid #eee7dc;padding:12px 18px}.go{width:100%}.cell{padding:11px 14px}}" +
    ".cal{position:fixed;inset:auto;margin:0;padding:20px;width:max-content;max-width:calc(100vw - 24px);max-height:calc(100dvh - 24px);overflow:auto;border:1px solid #e6dfd4;border-radius:22px;background:#fff;color:#2b211a;box-shadow:0 30px 70px -30px rgba(43,33,26,.55);font-size:15px}" +
    ".months{display:flex;gap:32px}.month{width:294px}.month+.month{display:none}@media(min-width:760px){.month+.month{display:block}}" +
    ".top{display:flex;align-items:center;justify-content:space-between;height:36px;margin-bottom:10px;font-weight:600}.top span{flex:1;text-align:center}.top span::first-letter{text-transform:uppercase}" +
    ".nav{width:36px;height:36px;border-radius:50%;font-size:20px;line-height:1}.nav:hover{background:#f4efe6}.nav:disabled{visibility:hidden}.gap{width:36px}" +
    ".grid{display:grid;grid-template-columns:repeat(7,42px)}.wd{height:28px;text-align:center;font-size:12.5px;color:#75695e}" +
    ".day{height:42px;border-radius:12px}.day:hover:not(:disabled){box-shadow:inset 0 0 0 1.5px var(--c)}.day:disabled{color:#c3b9ad;cursor:default}" +
    ".day.in{background:#f4efe6;border-radius:0}.day.end{background:var(--c);color:var(--on);font-weight:600}" +
    ".foot{display:flex;align-items:center;justify-content:space-between;gap:16px;margin-top:14px;font-size:14px;color:#75695e}.foot button{text-decoration:underline;text-underline-offset:3px}" +
    "dialog{width:min(1140px,calc(100vw - 48px));height:min(900px,calc(100dvh - 48px));max-width:none;max-height:none;padding:0;border:0;border-radius:26px;overflow:hidden;background:#fbf8f3;color:#2b211a}" +
    "dialog[open]{display:flex;flex-direction:column;animation:up .28s cubic-bezier(.2,.8,.2,1)}dialog::backdrop{background:rgba(30,22,16,.55)}" +
    "@keyframes up{from{opacity:0;transform:translateY(18px)}}@media(prefers-reduced-motion:reduce){dialog[open]{animation:none}}" +
    ".head{display:flex;align-items:center;justify-content:space-between;gap:16px;flex:none;height:60px;padding:0 12px 0 24px;background:#fff;border-bottom:1px solid #e6dfd4;font-size:17px;font-weight:600}.head span{min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}" +
    ".x{flex:none;width:44px;height:44px;border-radius:50%;font-size:26px;font-weight:400;line-height:1}.x:hover{background:#f4efe6}" +
    ".body{position:relative;flex:1;min-height:0}iframe{position:absolute;inset:0;width:100%;height:100%;border:0}" +
    ".spin{position:absolute;left:50%;top:40%;width:34px;height:34px;margin-left:-17px;border:3px solid #e6dfd4;border-top-color:var(--c);border-radius:50%;animation:r .8s linear infinite}@keyframes r{to{transform:rotate(1turn)}}" +
    "@media(max-width:760px){dialog{width:100vw;height:100dvh;border-radius:0}.head{padding-left:18px}}";

  function el(tag, attrs, kids) {
    var node = document.createElement(tag);
    for (var k in attrs || {}) {
      if (k === "on") for (var e in attrs.on) node.addEventListener(e, attrs.on[e]);
      else if (attrs[k] === true) node.setAttribute(k, "");
      else if (attrs[k] !== false && attrs[k] != null) node.setAttribute(k, attrs[k]);
    }
    // Strings become text, never markup.
    (kids || []).forEach(function (c) { node.append(c); });
    return node;
  }

  var iso = function (ms) { return new Date(ms).toISOString().slice(0, 10); };
  var at = function (day) { return Date.parse(day + "T00:00:00Z"); };
  var monthStart = function (day, plus) {
    var d = new Date(at(day.slice(0, 7) + "-01"));
    d.setUTCMonth(d.getUTCMonth() + (plus || 0));
    return iso(d.getTime());
  };
  /** Black or white text, whichever reads better on the colour. */
  function textOn(hex) {
    var lin = [1, 3, 5].map(function (i) {
      var v = parseInt(hex.slice(i, i + 2), 16) / 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2] > 0.3 ? "#1d1712" : "#fff";
  }

  function build(host, cfg) {
    var opt = host.dataset;
    var lang = [opt.lang, document.documentElement.lang.slice(0, 2).toLowerCase(), cfg.language].filter(function (l) { return cfg.text[l]; })[0] || "en";
    var t = cfg.text[lang];
    var color = /^#[0-9a-f]{6}$/i.test(opt.color || "") ? opt.color : cfg.color;
    var fmt = function (o) { return new Intl.DateTimeFormat(LOCALE[lang], Object.assign({ timeZone: "UTC" }, o)); };
    var state = { in: "", out: "", guests: 2, month: monthStart(cfg.today) };
    var root = host.shadowRoot || host.attachShadow({ mode: "open" });
    root.replaceChildren(el("style", {}, [CSS]));
    host.lang = lang;
    host.style.setProperty("--c", color);
    host.style.setProperty("--on", textOn(color));

    // ── the window with the booking pages ──
    var frame, dialog, opened;
    function address() {
      var q = new URLSearchParams({ guests: state.guests, lang: lang });
      if (state.in && state.out) { q.set("in", state.in); q.set("out", state.out); }
      return ORIGIN + "/book/" + encodeURIComponent(cfg.slug) + (opt.villa ? "/villa/" + encodeURIComponent(opt.villa) : "") + "?" + q;
    }
    function open() {
      var url = address();
      if (FRAMED || !window.HTMLDialogElement) { window.open(url, "_blank", "noopener"); return; }
      if (!dialog) {
        var close = function () { dialog.close(); };
        var spin = el("div", { class: "spin" });
        frame = el("iframe", { title: cfg.title, allow: "clipboard-write; web-share; payment", on: { load: function () { spin.remove(); } } });
        dialog = el("dialog", { "aria-label": cfg.title, on: {
          click: function (e) { if (e.target === dialog) close(); },
          close: function () { document.documentElement.style.overflow = dialog.was; },
        } }, [
          el("div", { class: "head" }, [el("span", {}, [cfg.title]), el("button", { type: "button", class: "x", "aria-label": t.close, on: { click: close } }, ["×"])]),
          el("div", { class: "body" }, [spin, frame]),
        ]);
        root.append(dialog);
      }
      // The same search again brings the guest back to where they stopped.
      if (opened !== url) { frame.src = url; opened = url; }
      dialog.was = document.documentElement.style.overflow;
      document.documentElement.style.overflow = "hidden";
      dialog.showModal();
    }

    if (opt.view === "button") {
      root.append(el("button", { type: "button", class: "go one", "aria-haspopup": "dialog", on: { click: open } }, [t.book]));
      return;
    }

    // ── search bar ──
    var inVal = el("span", { class: "val" }), outVal = el("span", { class: "val" }), count = el("b", { "aria-live": "polite" });
    var dates = el("button", { type: "button", class: "dates", "aria-haspopup": "dialog", "aria-expanded": "false" }, [
      el("span", { class: "cell" }, [el("span", { class: "cap" }, [t.checkIn]), inVal]),
      el("span", { class: "cell" }, [el("span", { class: "cap" }, [t.checkOut]), outVal]),
    ]);
    var turn = function (n) { return function () { state.guests = Math.min(50, Math.max(1, state.guests + n)); show(); }; };
    var less = el("button", { type: "button", "aria-label": t.fewer, on: { click: turn(-1) } }, ["−"]);
    var more = el("button", { type: "button", "aria-label": t.more, on: { click: turn(1) } }, ["+"]);
    var go = el("button", { type: "button", class: "go", on: { click: function () { state.out ? open() : toggle(true); } } }, [t.check]);
    var cal = el("div", { class: "cal", role: "dialog", "aria-label": t.dates });
    root.append(el("div", { class: "wrap" }, [
      el("div", { class: "bar", role: "group", "aria-label": cfg.title }, [
        dates,
        el("div", { class: "guests" }, [el("span", { class: "cap" }, [t.guests]), el("span", { class: "step" }, [less, count, more])]),
        go,
      ]),
    ]), cal);

    function show() {
      [[inVal, state.in], [outVal, state.out]].forEach(function (p) {
        p[0].textContent = p[1] ? fmt({ day: "numeric", month: "short", weekday: "short" }).format(at(p[1])) : t.addDate;
        p[0].className = p[1] ? "val" : "val none";
      });
      count.textContent = state.guests;
      less.disabled = state.guests <= 1;
      more.disabled = state.guests >= 50;
    }

    // ── calendar ──
    var isOpen = false;
    cal.hidden = true;
    if (cal.showPopover) cal.setAttribute("popover", "manual");
    function place() {
      var r = dates.getBoundingClientRect(), w = cal.offsetWidth, h = cal.offsetHeight, vw = document.documentElement.clientWidth;
      var top = r.bottom + 18;
      if (top + h > innerHeight - 12) top = r.top - h - 18 >= 12 ? r.top - h - 18 : Math.max(12, innerHeight - h - 12);
      cal.style.top = top + "px";
      cal.style.left = Math.max(12, Math.min(r.left - 8, vw - w - 12)) + "px";
    }
    function outside(e) { if (e.composedPath().indexOf(cal) < 0 && e.composedPath().indexOf(dates) < 0 && e.composedPath().indexOf(go) < 0) toggle(false); }
    function escape(e) { if (e.key === "Escape") { toggle(false); dates.focus(); } }
    function toggle(want) {
      if (want === isOpen) return;
      isOpen = want;
      dates.setAttribute("aria-expanded", String(want));
      cal.hidden = !want;
      var bind = want ? "addEventListener" : "removeEventListener";
      document[bind]("pointerdown", outside, true);
      document[bind]("keydown", escape, true);
      window[bind]("scroll", place, true);
      window[bind]("resize", place);
      if (want) { draw(); if (cal.showPopover) cal.showPopover(); place(); focusDay(state.in || cfg.today); }
      else if (cal.hidePopover) cal.hidePopover();
    }
    dates.addEventListener("click", function () { toggle(!isOpen); });

    function focusDay(day) {
      var b = cal.querySelector('[data-day="' + day + '"]:not(:disabled)');
      if (b) b.focus({ preventScroll: true });
    }
    function move(plus) { state.month = monthStart(state.month, plus); draw(); }
    function pick(day) {
      if (!state.in || state.out || day <= state.in || (at(day) - at(state.in)) / DAY > cfg.maxNights) { state.in = day; state.out = ""; }
      else state.out = day;
      show();
      if (state.out) { toggle(false); go.focus({ preventScroll: true }); } else { draw(); focusDay(day); }
    }
    function arrows(e) {
      var step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key], from = e.target.dataset && e.target.dataset.day;
      if (!step || !from) return;
      e.preventDefault();
      var to = iso(at(from) + step * DAY);
      if (to < cfg.today || to > cfg.lastDay) return;
      if (!cal.querySelector('[data-day="' + to + '"]')) move(step > 0 ? 1 : -1);
      focusDay(to);
    }
    cal.addEventListener("keydown", arrows);

    function month(first, n) {
      var next = monthStart(first, 1);
      var grid = el("div", { class: "grid" });
      for (var i = 0; i < 7; i++) grid.append(el("span", { class: "wd", "aria-hidden": "true" }, [fmt({ weekday: "short" }).format(Date.UTC(2024, 0, 1 + i))]));
      for (var g = (new Date(at(first)).getUTCDay() + 6) % 7; g > 0; g--) grid.append(el("span"));
      for (var ms = at(first); ms < at(next); ms += DAY) {
        (function (day) {
          var end = day === state.in || day === state.out;
          grid.append(el("button", {
            type: "button", "data-day": day, disabled: day < cfg.today || day > cfg.lastDay, "aria-pressed": String(end),
            class: "day" + (end ? " end" : state.out && day > state.in && day < state.out ? " in" : ""),
            "aria-label": fmt({ day: "numeric", month: "long", year: "numeric" }).format(at(day)),
            on: { click: function () { pick(day); } },
          }, [String(Number(day.slice(8)))]));
        })(iso(ms));
      }
      var back = el("button", { type: "button", class: "nav", "aria-label": t.earlier, disabled: state.month <= cfg.today, on: { click: function () { move(-1); } } }, ["‹"]);
      var ahead = el("button", { type: "button", class: "nav", "aria-label": t.later, disabled: next > cfg.lastDay, on: { click: function () { move(1); } } }, ["›"]);
      return el("div", { class: "month" }, [el("div", { class: "top" }, [n ? el("i", { class: "gap" }) : back, el("span", {}, [fmt({ month: "long", year: "numeric" }).format(at(first))]), ahead]), grid]);
    }
    function draw() {
      var hint = !state.in || state.out ? t.pickIn : t.pickOut;
      cal.replaceChildren(
        el("div", { class: "months" }, [month(state.month, 0), month(monthStart(state.month, 1), 1)]),
        el("div", { class: "foot" }, [el("span", { role: "status" }, [hint]), state.in ? el("button", { type: "button", on: { click: function () { state.in = state.out = ""; show(); draw(); } } }, [t.clear]) : ""])
      );
      // On a wide screen the right month carries the arrow.
      var first = cal.querySelector(".month .nav:last-child");
      if (matchMedia("(min-width:760px)").matches) first.style.visibility = "hidden";
    }
    show();
  }

  function mount(host) {
    var slug = (host.dataset.arconiqueBooking || "").trim();
    if (!slug) return;
    host.dataset.arconiqueReady = "1";
    var url = ORIGIN + "/book/" + encodeURIComponent(slug) + "/widget.json" + ("preview" in host.dataset ? "?preview=1" : "");
    fetch(url)
      .then(function (r) { return r.ok ? r.json() : { on: false }; })
      .then(function (cfg) {
        if (cfg.on) build(host, cfg);
        else console.info("Arconique booking: direct booking is switched off for “" + slug + "”, the widget stays hidden.");
      })
      .catch(function (e) { console.warn("Arconique booking: the widget could not load.", e); });
  }
  function scan() { document.querySelectorAll("[data-arconique-booking]:not([data-arconique-ready])").forEach(mount); }

  window.ArconiqueBooking = { scan: scan, mount: mount };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", scan);
  else scan();
})();
