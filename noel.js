/* Thème de fin d'année : s'active tout seul du 1er décembre au 3 janvier.
   Pour le tester hors période : ajoutez ?noel=1 à l'adresse. Pour le couper : ?noel=0 (mémorisé sur l'appareil). */
(function () {
  var d = new Date(), m = d.getMonth(), day = d.getDate();
  var inSeason = m === 11 || (m === 0 && day <= 3);
  var force = null;
  try {
    var q = new URLSearchParams(location.search).get('noel');
    if (q === '1' || q === '0') localStorage.setItem('noel', q);
    force = localStorage.getItem('noel');
  } catch (e) { /* stockage indisponible : on suit la date */ }
  if (force === '0' || (force !== '1' && !inSeason)) return;

  document.documentElement.classList.add('noel');
  var tc = document.querySelector('meta[name="theme-color"]'); if (tc) tc.setAttribute('content', '#12352B');

  if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) return;   // pas d'animation si l'appareil la déconseille
  var box = document.createElement('div'); box.className = 'snow'; box.setAttribute('aria-hidden', 'true');
  for (var i = 0; i < 26; i++) {
    var f = document.createElement('i'), s = 4 + Math.random() * 6;
    f.style.cssText = 'left:' + (Math.random() * 100).toFixed(1) + '%;width:' + s.toFixed(1) + 'px;height:' + s.toFixed(1) +
      'px;animation-duration:' + (9 + Math.random() * 10).toFixed(1) + 's;animation-delay:-' + (Math.random() * 18).toFixed(1) +
      's;opacity:' + (0.45 + Math.random() * 0.45).toFixed(2);
    box.appendChild(f);
  }
  document.body.appendChild(box);
})();
