// Small, memorable touches for adilmorshed.com (no libraries, no images).
(function () {
  var mm = function (q) { return window.matchMedia && window.matchMedia(q).matches; };
  var reduce = mm('(prefers-reduced-motion: reduce)');
  var fine = mm('(hover: hover) and (pointer: fine)');
  var root = document.documentElement;
  var clamp = function (v) { return Math.max(-1, Math.min(1, v)); };

  /* 4. Tab message when the visitor looks away */
  var title = document.title;
  document.addEventListener('visibilitychange', function () {
    document.title = document.hidden ? '\uD83D\uDC4B The reel\u2019s still waiting\u2026' : title;
  });

  /* 5. My local time */
  var times = document.querySelectorAll('[data-localtime]');
  if (times.length && window.Intl) {
    var fmt = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Dhaka' });
    var hr = new Intl.DateTimeFormat('en-US', { hour: 'numeric', hour12: false, timeZone: 'Asia/Dhaka' });
    var tick = function () {
      var d = new Date(); var h = parseInt(hr.format(d), 10) % 24;
      var icon = h >= 6 && h < 18 ? '\u2600\uFE0E' : '\u263E';
      times.forEach(function (el) {
        el.innerHTML = '<span class="lt-dot" aria-hidden="true"></span>Sylhet, Bangladesh \u00B7 <b>' + fmt.format(d) + '</b> <span class="lt-icon" aria-hidden="true">' + icon + '</span>';
        el.title = 'My local time';
      });
    };
    tick(); setInterval(tick, 20000);
  }

  /* 1. Interactive name: outline echoes follow the cursor (or the scroll on phones) */
  var h1 = document.querySelector('.hero-name');
  if (h1 && !reduce) {
    setTimeout(function () {
      if (!h1.querySelector('.echo')) return;
      h1.classList.add('settled');
      var hero = h1.closest('section') || h1;
      if (fine) {
        hero.addEventListener('pointermove', function (e) {
          var r = h1.getBoundingClientRect();
          h1.style.setProperty('--mx', clamp(((e.clientX - r.left) / r.width - 0.5) * 2).toFixed(3));
          h1.style.setProperty('--my', clamp(((e.clientY - r.top) / r.height - 0.5) * 2).toFixed(3));
          h1.classList.add('live');
        });
        hero.addEventListener('pointerleave', function () { h1.classList.remove('live'); });
      } else {
        var busy = false;
        window.addEventListener('scroll', function () {
          if (busy) return; busy = true;
          requestAnimationFrame(function () {
            busy = false; var k = Math.min(window.scrollY / 260, 1);
            h1.style.setProperty('--mx', 0); h1.style.setProperty('--my', (-k).toFixed(3));
            h1.classList.toggle('live', k > 0.02);
          });
        }, { passive: true });
      }
    }, 2600);
  }

  /* 2. Custom cursor (mouse only) */
  if (fine) {
    root.classList.add('has-cursor');
    var cur = document.createElement('div'); cur.className = 'cur'; cur.setAttribute('aria-hidden', 'true');
    cur.innerHTML = '<span class="cur-label"></span>'; document.body.appendChild(cur);
    var label = cur.firstChild; var x = -100, y = -100, tx = x, ty = y, seen = false, running = false;
    var loop = function () {
      var k = reduce ? 1 : 0.3; x += (tx - x) * k; y += (ty - y) * k;
      cur.style.transform = 'translate3d(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px,0)';
      if (Math.abs(tx - x) > 0.1 || Math.abs(ty - y) > 0.1) requestAnimationFrame(loop); else running = false;
    };
    document.addEventListener('pointermove', function (e) {
      if (e.pointerType && e.pointerType !== 'mouse') return;
      tx = e.clientX; ty = e.clientY;
      if (!seen) { x = tx; y = ty; seen = true; }
      cur.classList.add('on');
      if (!running) { running = true; requestAnimationFrame(loop); }
      var t = e.target.closest ? e.target.closest('.reel-play, .card .cover a, input, select, textarea, a, button, label, [role="button"]') : null;
      var mode = '', text = '';
      if (t) {
        if (t.matches('.reel-play')) { mode = 'big'; text = 'Play'; }
        else if (t.matches('.card .cover a')) { mode = 'big'; text = 'View'; }
        else if (t.matches('input, select, textarea')) mode = 'hide';
        else mode = 'link';
      }
      if (cur.dataset.mode !== mode) { cur.dataset.mode = mode; label.textContent = text; }
    });
    document.addEventListener('mouseout', function (e) { if (!e.relatedTarget || e.relatedTarget.tagName === 'IFRAME') cur.classList.remove('on'); });
    window.addEventListener('blur', function () { cur.classList.remove('on'); });
    document.addEventListener('pointerdown', function () { cur.classList.add('down'); });
    document.addEventListener('pointerup', function () { cur.classList.remove('down'); });
  }

  /* 6. Easter egg: type "adz" (or tap the logo 5 times on a phone) */
  var buf = '';
  document.addEventListener('keydown', function (e) {
    var t = e.target;
    if (e.ctrlKey || e.metaKey || e.altKey || !e.key || e.key.length !== 1) return;
    if (t && (t.isContentEditable || /INPUT|TEXTAREA|SELECT/.test(t.tagName))) return;
    buf = (buf + e.key.toLowerCase()).slice(-3);
    if (buf === 'adz') { buf = ''; egg(); }
  });
  var taps = [];
  var home = document.querySelector('header .home-link[href="#top"]');
  if (home) home.addEventListener('click', function () {
    var now = Date.now(); taps = taps.filter(function (t) { return now - t < 2500; }); taps.push(now);
    if (taps.length >= 5) { taps = []; egg(); }
  });
  function egg() {
    var logo = document.querySelector('header .logo-mark');
    if (logo) {
      logo.classList.remove('egg'); void logo.offsetWidth; logo.classList.add('egg');
      var r = logo.getBoundingClientRect();
      if (!reduce) burst(r.left + r.width / 2, r.top + r.height / 2);
    }
    var old = document.querySelector('.egg-toast'); if (old) old.remove();
    var t = document.createElement('div'); t.className = 'egg-toast'; t.setAttribute('role', 'status');
    t.textContent = '\u2726 You found the secret. Thanks for exploring!';
    document.body.appendChild(t);
    setTimeout(function () { t.classList.add('out'); }, 2800);
    setTimeout(function () { t.remove(); }, 3400);
  }
  function burst(cx, cy) {
    for (var i = 0; i < 16; i++) {
      var s = document.createElement('span'); s.className = 'egg-bit';
      var a = (i / 16) * Math.PI * 2, d = 50 + Math.random() * 60;
      s.style.left = cx + 'px'; s.style.top = cy + 'px';
      s.style.setProperty('--dx', (Math.cos(a) * d).toFixed(1) + 'px');
      s.style.setProperty('--dy', (Math.sin(a) * d).toFixed(1) + 'px');
      if (i % 3 === 0) s.style.background = '#E8E8E8';
      document.body.appendChild(s);
      setTimeout(s.remove.bind(s), 1000);
    }
  }
})();
