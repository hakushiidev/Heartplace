// Richtung der Seitenübergänge (View Transitions) bestimmen.
// Läuft blockierend im <head>, damit "pagereveal" sicher abgefangen wird.
(() => {
  const KEY = 'hp-vt';
  const root = document.documentElement;
  const cur = {
    sec: Number(root.dataset.sec),
    sub: Number(root.dataset.sub),
    depth: Number(root.dataset.depth),
    path: location.pathname,
  };

  function direction(prev) {
    if (!prev || prev.path === cur.path) return 'fade';
    if (prev.sec !== cur.sec && prev.sec >= 0 && cur.sec >= 0) return cur.sec > prev.sec ? 'forward' : 'back';
    if (prev.sec === cur.sec && prev.sub !== cur.sub) return cur.sub > prev.sub ? 'forward' : 'back';
    if (prev.depth !== cur.depth) return cur.depth > prev.depth ? 'deeper' : 'up';
    return 'fade';
  }

  let prev = null;
  try { prev = JSON.parse(sessionStorage.getItem(KEY) || 'null'); } catch { prev = null; }
  // Wischgeste kann die Richtung vorgeben.
  let forced = null;
  try { forced = sessionStorage.getItem(`${KEY}-dir`); sessionStorage.removeItem(`${KEY}-dir`); } catch { forced = null; }

  window.addEventListener('pagereveal', (e) => {
    if (!e.viewTransition) return;
    const dir = forced || direction(prev);
    try { e.viewTransition.types.add(dir); } catch { /* ältere Browser ohne types */ }
    // Abgebrochene Übergänge (z. B. Drehen des Handys) sind kein Fehler.
    e.viewTransition.ready.catch(() => {});
    e.viewTransition.finished.catch(() => {});
  });

  try { sessionStorage.setItem(KEY, JSON.stringify(cur)); } catch { /* privat-Modus */ }
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) try { sessionStorage.setItem(KEY, JSON.stringify(cur)); } catch { /* ignore */ }
  });
})();
