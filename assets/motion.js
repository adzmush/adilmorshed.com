// Subtle motion for adilmorshed.com. Respects "reduce motion".
(function () {
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduce || !('IntersectionObserver' in window)) return;
  var root = document.documentElement;

  // hero name: letters rise in, outline echoes float up (like the showreel thumbnail)
  var h = document.querySelector('.hero-name');
  if (h) {
    var text = h.textContent; var i = 0; var html = '';
    text.split(' ').forEach(function (w, wi) {
      html += (wi ? ' ' : '') + '<span class="ln" aria-hidden="true">' + w.split('').map(function (c) { return '<span class="ch" style="--i:' + (i++) + '">' + c + '</span>'; }).join('') + '</span>';
    });
    for (var e = 1; e <= 3; e++) html += '<span class="echo" aria-hidden="true" style="--e:' + e + '">' + text + '</span>';
    h.innerHTML = html;
  }

  // reveal on scroll (with a small stagger for siblings)
  document.querySelectorAll('.work-head, .filters, .card, .contact .wrap > *').forEach(function (el) { el.setAttribute('data-reveal', ''); });
  var groups = new Map();
  document.querySelectorAll('[data-reveal]').forEach(function (el) {
    var p = el.parentElement; var n = groups.get(p) || 0; groups.set(p, n + 1);
    el.style.setProperty('--d', Math.min(n, 6) * 70 + 'ms');
  });
  root.classList.add('motion');
  var io = new IntersectionObserver(function (ents) {
    ents.forEach(function (en) {
      if (!en.isIntersecting) return;
      en.target.classList.add('in'); io.unobserve(en.target);
      var num = en.target.querySelector('[data-count]'); if (num) countUp(num);
    });
  }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });
  document.querySelectorAll('[data-reveal]').forEach(function (el) { io.observe(el); });

  // filtered-in cards should show immediately
  document.querySelectorAll('.filters button').forEach(function (b) {
    b.addEventListener('click', function () { document.querySelectorAll('.card').forEach(function (c) { c.classList.add('in'); }); });
  });

  function countUp(el) {
    var to = +el.dataset.count; var start = null; var dur = 1400;
    function step(t) {
      if (!start) start = t; var k = Math.min(1, (t - start) / dur); k = 1 - Math.pow(1 - k, 3);
      el.textContent = Math.round(to * k); if (k < 1) requestAnimationFrame(step);
    }
    el.textContent = '0'; requestAnimationFrame(step);
  }
})();
