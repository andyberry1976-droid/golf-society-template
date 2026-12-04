(function () {
  'use strict';
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }

  document.documentElement.classList.remove('no-js');

  /* Results dropdown (desktop): click/Enter/Space toggles, hover opens, Escape or clicking away closes */
  $$('[data-dd]').forEach(function (dd) {
    var b = $('.dd-b', dd), m = $('.dd-m', dd), t;
    function set(o) { dd.classList.toggle('open', o); b.setAttribute('aria-expanded', String(o)); }
    b.addEventListener('click', function () { set(!dd.classList.contains('open')); });
    b.addEventListener('keydown', function (e) { if (e.key === 'ArrowDown') { e.preventDefault(); set(true); var a = $('a', m); if (a) a.focus(); } });
    m.addEventListener('keydown', function (e) {
      var as = $$('a', m), i = as.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') { e.preventDefault(); as[(i + 1) % as.length].focus(); }
      if (e.key === 'ArrowUp') { e.preventDefault(); as[(i - 1 + as.length) % as.length].focus(); }
    });
    if (window.matchMedia && window.matchMedia('(hover: hover)').matches) {
      dd.addEventListener('mouseenter', function () { clearTimeout(t); set(true); });
      dd.addEventListener('mouseleave', function () { t = setTimeout(function () { set(false); }, 180); });
    }
    dd.addEventListener('focusout', function (e) { if (!dd.contains(e.relatedTarget)) set(false); });
    document.addEventListener('click', function (e) { if (!dd.contains(e.target)) set(false); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && dd.classList.contains('open')) { set(false); b.focus(); } });
  });
  /* Results group in the mobile menu: keep aria-expanded in step with <details> */
  $$('details.msub').forEach(function (d) {
    var s = $('summary', d);
    d.addEventListener('toggle', function () { s.setAttribute('aria-expanded', String(d.open)); });
  });

  /* mobile nav */
  var tg = $('#nav-toggle'), mn = $('#mobile-nav');
  if (tg && mn) {
    tg.addEventListener('click', function () {
      var o = mn.classList.toggle('open');
      tg.setAttribute('aria-expanded', String(o));
      tg.setAttribute('aria-label', o ? 'Close menu' : 'Open menu');
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && mn.classList.contains('open')) { mn.classList.remove('open'); tg.setAttribute('aria-expanded', 'false'); tg.focus(); }
    });
  }

  /* confetti burst (skipped for reduced motion) */
  function burst(el) {
    if (reduced || !el || !el.animate) return;
    var r = el.getBoundingClientRect(), cx = r.left + Math.min(r.width, 300) / 2, cy = r.top + r.height / 2;
    var cols = ['#d4168f', '#ffd23f', '#0a7a55', '#6d28d9', '#38bdf8', '#ff9f43', '#fff'];
    for (var i = 0; i < 44; i++) {
      var s = document.createElement('span');
      s.className = 'cf'; s.setAttribute('aria-hidden', 'true');
      s.style.left = cx + 'px'; s.style.top = cy + 'px'; s.style.background = cols[i % cols.length];
      if (i % 3 === 0) { s.style.borderRadius = '50%'; s.style.width = '10px'; s.style.height = '10px'; }
      document.body.appendChild(s);
      var a = Math.random() * Math.PI * 2, v = 90 + Math.random() * 190, dx = Math.cos(a) * v, dy = Math.sin(a) * v - 120;
      var an = s.animate([{ transform: 'translate(0,0) rotate(0)', opacity: 1 }, { transform: 'translate(' + dx + 'px,' + (dy + 260) + 'px) rotate(' + (Math.random() * 720 - 360) + 'deg)', opacity: 0 }], { duration: 1000 + Math.random() * 900, easing: 'cubic-bezier(.2,.7,.4,1)' });
      an.onfinish = (function (n) { return function () { n.remove(); }; })(s);
    }
  }
  var cf = $('[data-confetti]');
  if (cf) burst(cf);
  $$('[data-burst]').forEach(function (b) { b.addEventListener('click', function () { burst(b); }); });

  /* countdown to the next event */
  var cd = $('[data-countdown]');
  if (cd) {
    var parts = cd.getAttribute('data-countdown').split(/[-T:]/).map(Number); // local time: YYYY-MM-DDTHH:MM
    var target = new Date(parts[0], parts[1] - 1, parts[2], parts[3] || 0, parts[4] || 0).getTime();
    var p2 = function (n) { return (n < 10 ? '0' : '') + n; };
    var tick = function () {
      var t = Math.max(0, target - Date.now()), s = Math.floor(t / 1000);
      $('[data-cd=d]', cd).textContent = p2(Math.floor(s / 86400));
      $('[data-cd=h]', cd).textContent = p2(Math.floor(s % 86400 / 3600));
      $('[data-cd=m]', cd).textContent = p2(Math.floor(s % 3600 / 60));
      $('[data-cd=s]', cd).textContent = p2(s % 60);
    };
    tick();
    if (!reduced) setInterval(tick, 1000); else setInterval(tick, 30000);
  }

  /* auto-submit filter selects */
  $$('select[data-autosubmit]').forEach(function (sel) {
    sel.addEventListener('change', function () { sel.form.submit(); });
  });

  /* Ryder Cup: old /ryder-cup#y2010 links open that year */
  var rcy = $('#rc-year');
  if (rcy) {
    var hm = /^#y(\d{4})$/.exec(location.hash);
    if (hm && hm[1] !== rcy.getAttribute('data-current') && !/[?&]year=/.test(location.search) && rcy.querySelector('option[value="' + hm[1] + '"]')) location.replace('/ryder-cup?year=' + hm[1] + location.hash);
  }

  /* Ryder Cup: a year's voice clip plays once when the page opens (or on the first interaction if autoplay is blocked); the speaker button replays it */
  var rca = $('#rc-audio');
  if (rca) {
    // play() only succeeds after a real gesture (click/tap/key); scroll/touchstart attempts that are refused keep listening
    var played = false, busy = false, evs = ['pointerdown', 'pointerup', 'touchend', 'keydown', 'click', 'scroll'];
    var off = function () { evs.forEach(function (e) { window.removeEventListener(e, first, true); }); };
    var on = function () { evs.forEach(function (e) { window.addEventListener(e, first, { capture: true, passive: true }); }); };
    var first = function (e) {
      if (played || busy) return;
      if (e && e.target && e.target.closest && e.target.closest('#rc-say')) return;
      busy = true; rca.currentTime = 0;
      var p = rca.play();
      if (p && p.then) p.then(function () { played = true; busy = false; off(); }, function () { busy = false; });
      else { played = true; off(); }
    };
    if (rca.hasAttribute('data-autoplay')) {
      var p0 = rca.play();
      if (p0 && p0.then) p0.then(function () { played = true; }, on); else played = true;
    }
    var say = $('#rc-say');
    if (say) say.addEventListener('click', function () { played = true; off(); rca.currentTime = 0; var p = rca.play(); if (p && p.catch) p.catch(function () {}); });
  }

  /* event form: pick sensible defaults when the format changes */
  var fmt = $('#f-format');
  if (fmt) {
    fmt.addEventListener('change', function () {
      var o = fmt.options[fmt.selectedIndex];
      var basis = $('#f-scoring_basis'), hc = $('#f-counts_handicap');
      if (basis && o.dataset.basis) basis.value = o.dataset.basis;
      if (hc && o.dataset.hcp !== undefined) hc.checked = o.dataset.hcp === '1';
    });
  }

  /* results entry: tint rows that have a score */
  $$('.rentry tbody tr').forEach(function (tr) {
    var inputs = $$('input[data-score]', tr);
    var upd = function () { tr.classList.toggle('played', inputs.some(function (i) { return i.value.trim() !== ''; })); };
    inputs.forEach(function (i) { i.addEventListener('input', upd); });
    upd();
  });

  /* confirm destructive actions */
  $$('form[data-confirm]').forEach(function (f) {
    f.addEventListener('submit', function (e) { if (!window.confirm(f.getAttribute('data-confirm'))) e.preventDefault(); });
  });
  /* festive login splash: auto-slides away, click/tap/Esc skips; sessionStorage = once per tab */
  (function splash() {
    var KEY = 'festive-splash';
    var cfgEl = $('#splash-cfg');
    var tpl = $('#splash-tpl');
    var skip = $('#splash-skip');
    function seenKey() {
      try {
        var c = cfgEl && cfgEl.textContent ? JSON.parse(cfgEl.textContent) : null;
        return c ? KEY + ':' + (c.start || '') + ':' + (c.end || '') + ':' + (c.title || '') : KEY;
      } catch (e) { return KEY; }
    }
    function mark() { try { sessionStorage.setItem(seenKey(), '1'); } catch (e) {} }
    function already() { try { return sessionStorage.getItem(seenKey()) === '1'; } catch (e) { return false; } }
    function fadeRemove(el, ms) {
      var t0 = (window.performance && performance.now()) || Date.now();
      var tick = function (now) {
        var p = Math.min(1, (now - t0) / ms);
        el.style.opacity = String(1 - p);
        if (p < 1) requestAnimationFrame(tick); else el.remove();
      };
      requestAnimationFrame(tick);
    }
    function dismiss(el) {
      if (!el || el.classList.contains('is-out') || el.dataset.done) return;
      el.dataset.done = '1';
      mark();
      if (skip) skip.checked = true;
      if (reduced) return fadeRemove(el, 280);
      el.classList.add('is-out');
      var done = function () { if (el && el.parentNode) el.remove(); };
      el.addEventListener('animationend', done, { once: true });
      setTimeout(done, 800);
    }
    function wire(el) {
      if (!el) return;
      mark();
      var skipAt = reduced ? 3500 : 4400;
      var t = setTimeout(function () { dismiss(el); }, skipAt);
      var go = function (e) { if (e) e.preventDefault(); clearTimeout(t); dismiss(el); };
      el.addEventListener('click', go);
      document.addEventListener('keydown', function onk(e) {
        if (e.key === 'Escape') { document.removeEventListener('keydown', onk); go(e); }
      });
    }
    var live = $('#festive-splash');
    if (live) { wire(live); return; }
    if (!cfgEl || !tpl || already()) return;
    var node = tpl.content && tpl.content.querySelector('[data-splash]');
    if (!node) return;
    var el = node.cloneNode(true);
    el.id = 'festive-splash';
    var host = skip && skip.parentNode ? skip.parentNode : document.body;
    if (skip && skip.nextSibling) host.insertBefore(el, skip.nextSibling);
    else host.appendChild(el);
    wire(el);
  })();

})();
