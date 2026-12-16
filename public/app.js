// Kopieren-Buttons: nur anzeigen, wenn die Zwischenablage verfügbar ist
for (const button of document.querySelectorAll('[data-copy]')) {
  const target = document.querySelector(button.dataset.copy);
  if (!target || !navigator.clipboard) continue;
  button.hidden = false;
  const label = button.textContent;
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(target.value);
      button.textContent = 'Kopiert';
    } catch {
      target.select();
      button.textContent = 'Bitte manuell kopieren';
    }
    setTimeout(() => (button.textContent = label), 2000);
  });
}

// Einladungslink beim Antippen komplett markieren
for (const input of document.querySelectorAll('.share-link')) {
  input.addEventListener('focus', () => input.select());
}

// Datei-Auswahl lädt sofort hoch (z. B. Profilbild)
for (const input of document.querySelectorAll('input[type=file][data-autosubmit]')) {
  input.addEventListener('change', () => {
    if (!input.files.length) return;
    input.closest('label')?.classList.add('is-busy');
    input.form.requestSubmit();
  });
}

// Menüs (Benutzer, Schnell erstellen) schließen, wenn man daneben klickt oder Esc drückt
document.addEventListener('click', (event) => {
  for (const menu of document.querySelectorAll('details.usermenu[open], details[data-menu][open]')) {
    if (!menu.contains(event.target)) menu.open = false;
  }
});
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  for (const menu of document.querySelectorAll('details[data-menu][open]')) {
    menu.open = false;
    menu.querySelector('summary')?.focus();
  }
});

// Einheitlicher Bestätigungsdialog (statt window.confirm)
(() => {
  const dialog = document.querySelector('[data-confirm-dialog]');
  let confirmed = null;
  document.addEventListener('submit', (event) => {
    const form = event.target;
    const button = event.submitter;
    const message = button?.dataset.confirm || form.dataset.confirm;
    if (!message) return;
    if (confirmed === form) { confirmed = null; return; }
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!dialog || typeof dialog.showModal !== 'function') {
      if (window.confirm(message)) { confirmed = form; form.requestSubmit(button || undefined); }
      return;
    }
    dialog.querySelector('[data-confirm-text]').textContent = message;
    const ok = dialog.querySelector('[data-confirm-ok]');
    ok.textContent = /lösch|entfern/i.test(message) ? 'Ja, löschen' : 'Ja, weiter';
    dialog.returnValue = '';
    dialog.showModal();
    dialog.addEventListener('close', () => {
      if (dialog.returnValue === 'ok') { confirmed = form; form.requestSubmit(button || undefined); }
    }, { once: true });
  }, true);
})();

// Upload-Formulare: Knopf während des Hochladens sperren
for (const form of document.querySelectorAll('[data-upload-form]')) {
  form.addEventListener('submit', () => {
    const button = form.querySelector('[data-busy-label]');
    if (!button) return;
    setTimeout(() => {
      button.disabled = true;
      button.textContent = button.dataset.busyLabel;
    });
  });
}

// Vorschau ausgewählter Bilder
for (const input of document.querySelectorAll('input[type=file][data-preview]')) {
  const list = document.querySelector(input.dataset.preview);
  const zone = input.closest('.dropzone');
  const show = () => {
    list.replaceChildren();
    for (const file of [...input.files].slice(0, 20)) {
      const li = document.createElement('li');
      const img = document.createElement('img');
      img.alt = file.name;
      img.src = URL.createObjectURL(file);
      img.onload = () => URL.revokeObjectURL(img.src);
      li.append(img);
      list.append(li);
    }
    if (input.files.length > 20) {
      const li = document.createElement('li');
      li.className = 'thumbs-more';
      li.textContent = `Nur 20 von ${input.files.length} werden hochgeladen`;
      list.append(li);
    }
  };
  input.addEventListener('change', show);
  if (zone) {
    zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('is-over'); });
    zone.addEventListener('dragleave', () => zone.classList.remove('is-over'));
    zone.addEventListener('drop', (e) => {
      e.preventDefault();
      zone.classList.remove('is-over');
      if (e.dataTransfer?.files.length) {
        input.files = e.dataTransfer.files;
        show();
      }
    });
  }
}

// Lightbox mit Vollbild und Slideshow
const lightbox = (() => {
  let dialog, img, caption, counter, playButton, items = [], index = 0, timer = null, touchX = null;

  function build() {
    dialog = document.createElement('dialog');
    dialog.className = 'lightbox';
    dialog.setAttribute('aria-label', 'Bildansicht');
    dialog.innerHTML = `
      <div class="lightbox-bar">
        <span class="lightbox-counter" aria-live="polite"></span>
        <div class="lightbox-tools">
          <button type="button" class="lightbox-btn" data-act="play">Slideshow</button>
          <button type="button" class="lightbox-btn" data-act="full" aria-label="Vollbild">⤢</button>
          <a class="lightbox-btn" data-act="detail" href="#">Details</a>
          <button type="button" class="lightbox-btn" data-act="close" aria-label="Schließen">✕</button>
        </div>
      </div>
      <button type="button" class="lightbox-nav lightbox-prev" data-act="prev" aria-label="Vorheriges Bild">‹</button>
      <figure class="lightbox-figure"><img alt=""><figcaption></figcaption></figure>
      <button type="button" class="lightbox-nav lightbox-next" data-act="next" aria-label="Nächstes Bild">›</button>`;
    document.body.append(dialog);
    img = dialog.querySelector('img');
    caption = dialog.querySelector('figcaption');
    counter = dialog.querySelector('.lightbox-counter');
    playButton = dialog.querySelector('[data-act=play]');
    dialog.addEventListener('click', (e) => {
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (act === 'prev') go(-1);
      else if (act === 'next') go(1);
      else if (act === 'close') dialog.close();
      else if (act === 'play') toggle();
      else if (act === 'full') fullscreen();
      else if (e.target === dialog) dialog.close();
    });
    dialog.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft') go(-1);
      if (e.key === 'ArrowRight') go(1);
      if (e.key === ' ' && e.target === dialog) { e.preventDefault(); toggle(); }
    });
    dialog.addEventListener('close', () => {
      stop();
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    });
    dialog.addEventListener('touchstart', (e) => { touchX = e.touches[0].clientX; }, { passive: true });
    dialog.addEventListener('touchend', (e) => {
      if (touchX === null) return;
      const dx = e.changedTouches[0].clientX - touchX;
      if (Math.abs(dx) > 50) go(dx < 0 ? 1 : -1);
      touchX = null;
    });
  }

  function render() {
    const item = items[index];
    img.src = item.full;
    img.alt = item.caption || '';
    caption.textContent = item.caption || '';
    counter.textContent = `${index + 1} / ${items.length}`;
    const detail = dialog.querySelector('[data-act=detail]');
    detail.hidden = !item.detail;
    if (item.detail) detail.href = item.detail;
    dialog.querySelector('.lightbox-prev').hidden = items.length < 2;
    dialog.querySelector('.lightbox-next').hidden = items.length < 2;
    playButton.hidden = items.length < 2;
    // nächstes Bild vorladen
    if (items.length > 1) new Image().src = items[(index + 1) % items.length].full;
  }

  function go(step) {
    index = (index + step + items.length) % items.length;
    render();
    if (timer) restart();
  }

  function restart() {
    clearInterval(timer);
    timer = setInterval(() => go(1), 4000);
  }

  function toggle() {
    if (timer) stop();
    else {
      restart();
      playButton.textContent = 'Pause';
      playButton.setAttribute('aria-pressed', 'true');
    }
  }

  function stop() {
    clearInterval(timer);
    timer = null;
    if (playButton) {
      playButton.textContent = 'Slideshow';
      playButton.setAttribute('aria-pressed', 'false');
    }
  }

  function fullscreen() {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else dialog.requestFullscreen?.().catch(() => {});
  }

  return {
    open(list, start = 0, play = false) {
      if (!dialog) build();
      items = list;
      index = start;
      render();
      if (!dialog.open) dialog.showModal();
      if (play && items.length > 1) toggle();
    },
  };
})();

function lightboxItems(container) {
  return [...container.querySelectorAll('a[data-full]')].map((a) => ({
    full: a.dataset.full, caption: a.dataset.caption, detail: a.dataset.detail,
  }));
}

for (const container of document.querySelectorAll('[data-lightbox]')) {
  container.addEventListener('click', (e) => {
    const link = e.target.closest('a[data-full]');
    if (!link || e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    const links = [...container.querySelectorAll('a[data-full]')];
    lightbox.open(lightboxItems(container), links.indexOf(link));
  });
}
for (const link of document.querySelectorAll('[data-lightbox-single]')) {
  link.addEventListener('click', (e) => {
    e.preventDefault();
    lightbox.open([{ full: link.dataset.full, caption: link.dataset.caption }]);
  });
}
for (const button of document.querySelectorAll('[data-slideshow]')) {
  const container = document.querySelector(button.dataset.slideshow);
  button.addEventListener('click', () => lightbox.open(lightboxItems(container), 0, true));
}

// Pfeiltasten auf der Fotodetailseite
document.addEventListener('keydown', (e) => {
  if (e.target.closest('input, textarea, select, dialog, .dd-list, .dd-button') || e.altKey || e.metaKey || e.ctrlKey) return;
  const link = document.querySelector(`[data-key="${e.key}"]`);
  if (link) link.click();
});

// Live-Listen (Einkaufsliste): Formulare per fetch absenden, Liste bei
// Änderungen (auch vom Partner) neu laden.
for (const holder of document.querySelectorAll('[data-live-list]')) {
  window.heartplaceOwnLive = true;
  const listUrl = holder.dataset.liveList;
  const status = document.querySelector('[data-live-status]');
  let loading = null;

  const refresh = async () => {
    if (loading) return loading;
    loading = (async () => {
      try {
        const res = await fetch(listUrl, { headers: { Accept: 'text/html' }, credentials: 'same-origin' });
        if (res.ok && res.headers.get('content-type')?.includes('text/html')) {
          const html = await res.text();
          const focusedAction = document.activeElement?.closest('form')?.getAttribute('action');
          holder.innerHTML = html;
          if (focusedAction) holder.querySelector(`form[action="${focusedAction}"] button`)?.focus();
        }
      } finally {
        loading = null;
      }
    })();
    return loading;
  };

  document.addEventListener('submit', async (event) => {
    const form = event.target;
    if (!form.matches('form[data-live]') || event.defaultPrevented) return;
    event.preventDefault();
    const body = new URLSearchParams(new FormData(form));
    try {
      const res = await fetch(form.action, {
        method: 'POST',
        body,
        headers: { 'x-live': '1' },
        credentials: 'same-origin',
      });
      if (!res.ok && res.status !== 204) throw new Error(String(res.status));
      if (form.hasAttribute('data-reset')) {
        for (const el of form.elements) {
          if (el.name && el.type !== 'hidden' && !el.hasAttribute('data-keep')) { el.value = ''; el._ddSync?.(); }
        }
        form.querySelector('input[type=text]')?.focus();
      }
      await refresh();
    } catch {
      form.submit(); // Fallback ohne JavaScript-Weg
    }
  });

  if ('EventSource' in window) {
    const source = new EventSource(holder.dataset.liveEvents);
    source.addEventListener('change', () => refresh());
    source.addEventListener('open', () => { if (status) status.hidden = false; });
    source.addEventListener('error', () => { if (status) status.hidden = true; });
    window.addEventListener('pagehide', () => source.close());
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
}

// Dashboard: Widgets per Ziehen sortieren (im Bearbeitungsmodus)
for (const grid of document.querySelectorAll('[data-dash-sortable]')) {
  const csrf = document.querySelector('input[name=_csrf]')?.value;
  let dragged = null;
  grid.addEventListener('dragstart', (e) => {
    dragged = e.target.closest('.widget');
    if (!dragged) return;
    dragged.classList.add('is-dragging');
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', dragged.dataset.type);
  });
  grid.addEventListener('dragover', (e) => {
    if (!dragged) return;
    e.preventDefault();
    const over = e.target.closest('.widget');
    if (!over || over === dragged) return;
    const rect = over.getBoundingClientRect();
    const after = (e.clientY - rect.top) / rect.height > 0.5 || (e.clientX - rect.left) / rect.width > 0.6;
    over.parentNode.insertBefore(dragged, after ? over.nextSibling : over);
  });
  grid.addEventListener('dragend', async () => {
    if (!dragged) return;
    dragged.classList.remove('is-dragging');
    dragged = null;
    const order = [...grid.querySelectorAll('.widget')].map((w) => w.dataset.type);
    try {
      const res = await fetch('/dashboard/order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf },
        body: JSON.stringify({ order }),
        credentials: 'same-origin',
      });
      if (!res.ok) throw new Error();
      location.reload(); // Pfeil-Knöpfe aktualisieren
    } catch {
      location.reload();
    }
  });
}

// Unternavigation: aktiven Punkt sichtbar machen (schmale Bildschirme)
document.querySelector('.subnav [aria-current="page"]')?.scrollIntoView({ block: 'nearest', inline: 'center' });

// ======================================================================
// Hinweise (Toasts)
// ======================================================================
function toast(html, { action = null, timeout = 6000 } = {}) {
  const region = document.querySelector('[data-toasts]');
  if (!region) return;
  const el = document.createElement('div');
  el.className = 'toast';
  el.innerHTML = html;
  if (action) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'button button-small';
    b.textContent = action.label;
    b.addEventListener('click', () => { action.run(); el.remove(); });
    el.append(b);
  }
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'icon-button';
  close.setAttribute('aria-label', 'Hinweis schließen');
  close.textContent = '×';
  close.addEventListener('click', () => el.remove());
  el.append(close);
  region.append(el);
  if (timeout) setTimeout(() => el.remove(), timeout);
}

// ======================================================================
// Seiteninhalt neu laden, ohne die ganze Seite zu wechseln
// ======================================================================
let dirty = false;
document.addEventListener('input', (e) => { if (e.target.closest('main form')) dirty = true; });
document.addEventListener('submit', () => { dirty = false; });

async function refreshMain({ force = false } = {}) {
  const main = document.querySelector('main#main');
  if (!main) return;
  const busy = document.activeElement && document.activeElement.closest('main') &&
    (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName) || document.activeElement.matches('.dd-button'))
    || document.activeElement?.closest('.dd-list');
  if (!force && (dirty || busy || document.querySelector('dialog[open]'))) {
    toast('Dein Gegenüber hat hier gerade etwas geändert.', { action: { label: 'Neu laden', run: () => location.reload() } });
    return;
  }
  try {
    const res = await fetch(location.href, { credentials: 'same-origin', headers: { Accept: 'text/html' } });
    if (!res.ok || res.redirected) return;
    const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
    const next = doc.querySelector('main#main');
    if (!next) return;
    const scroll = window.scrollY;
    main.replaceWith(next);
    window.scrollTo(0, scroll);
    initDynamic(next);
  } catch { /* offline o. ä.: beim nächsten Mal */ }
}

// Formulare mit data-live (außerhalb der Einkaufsliste): per fetch senden
document.addEventListener('submit', async (event) => {
  const form = event.target;
  if (!form.matches('form[data-live]') || event.defaultPrevented || form.closest('[data-live-list]')) return;
  event.preventDefault();
  try {
    const res = await fetch(form.action, {
      method: 'POST', body: new URLSearchParams(new FormData(form)), headers: { 'x-live': '1' }, credentials: 'same-origin',
    });
    if (!res.ok) throw new Error(String(res.status));
    await refreshMain({ force: true });
  } catch {
    form.submit();
  }
});

// ======================================================================
// Live-Kanal: Abgleich zwischen euch beiden und Benachrichtigungen
// ======================================================================
(() => {
  const me = document.body.dataset.user;
  if (!me || !('EventSource' in window)) return;
  const bell = document.querySelector('[data-bell]');
  const count = document.querySelector('[data-bell-count]');

  const updateBell = async (announce) => {
    try {
      const res = await fetch('/notifications/peek', { credentials: 'same-origin' });
      if (!res.ok) return;
      const data = await res.json();
      if (count) {
        count.textContent = data.unread > 99 ? '99+' : String(data.unread);
        count.hidden = !data.unread || data.quiet;
      }
      if (bell) bell.classList.toggle('has-unread', data.unread > 0);
      const first = data.items.find((i) => i.unread);
      if (announce && first && !data.quiet) {
        const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
        toast(`<a href="/notifications/${first.id}/open"><strong>${esc(first.title)}</strong>${first.body ? `<br><span class="small">${esc(first.body)}</span>` : ''}</a>`);
      }
    } catch { /* egal */ }
  };

  let source;
  const connect = () => {
    source = new EventSource('/live');
    source.addEventListener('notify', (e) => {
      const data = JSON.parse(e.data || '{}');
      updateBell(!data.read);
    });
    source.addEventListener('sync', (e) => {
      const data = JSON.parse(e.data || '{}');
      if (data.by === me || window.heartplaceOwnLive) return;
      const here = location.pathname;
      const related = here === data.path || here.startsWith(`${data.path}/`) || (data.path.startsWith(here) && here !== '/');
      if (related) refreshMain();
    });
  };
  connect();
  window.addEventListener('pagehide', () => source && source.close());
})();

// ======================================================================
// Dynamische Bereiche (werden nach dem Neuladen von <main> neu verbunden)
// ======================================================================
function initDynamic(root = document) {
  initWheel(root);
  initPuzzle(root);
  initPet(root);
  initMaps(root);
  initQuizForm(root);
  initDropzones(root);
  initFilterbars(root);
  enhanceSelects(root);
  // Zeitleisten zeigen zuerst das Neueste (rechts)
  for (const el of root.querySelectorAll('[data-scroll-end]')) el.scrollLeft = el.scrollWidth;
  // Beim ersten Laden verbindet das schon der Code ganz oben
  for (const input of root === document ? [] : root.querySelectorAll('input[type=file][data-autosubmit]')) {
    if (input.dataset.bound) continue;
    input.dataset.bound = '1';
    input.addEventListener('change', () => { if (input.files.length) input.form.requestSubmit(); });
  }
}

// ---------- Entscheidungsrad ----------
function initWheel(root) {
  for (const stage of root.querySelectorAll('[data-wheel]')) {
    const form = stage.querySelector('[data-wheel-form]');
    const disc = stage.querySelector('[data-wheel-disc]');
    const result = stage.querySelector('[data-wheel-result]');
    const n = Number(stage.dataset.count);
    let turns = 0;
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const button = form.querySelector('button');
      button.disabled = true;
      result.textContent = 'Dreht …';
      try {
        const res = await fetch(stage.dataset.spinUrl, {
          method: 'POST', body: new URLSearchParams(new FormData(form)), headers: { 'x-live': '1' }, credentials: 'same-origin',
        });
        const data = await res.json();
        const seg = 360 / n;
        turns += 5;
        const target = turns * 360 + (360 - (data.index * seg + seg / 2)) + (Math.random() - 0.5) * seg * 0.6;
        const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        disc.style.transition = reduce ? 'none' : 'transform 4.2s cubic-bezier(.17,.84,.25,1)';
        disc.style.transform = `rotate(${target}deg)`;
        setTimeout(() => {
          result.innerHTML = '';
          const strong = document.createElement('strong');
          strong.textContent = data.result;
          result.append('Das Rad sagt: ', strong, ' ✨');
          result.classList.add('is-new');
          button.disabled = false;
        }, reduce ? 50 : 4300);
      } catch {
        form.submit();
      }
    });
  }
}

// ---------- Puzzle: zwei Teile antippen, um sie zu tauschen ----------
function initPuzzle(root) {
  for (const board of root.querySelectorAll('[data-puzzle]')) {
    let first = null;
    board.addEventListener('submit', async (event) => {
      event.preventDefault();
      const tile = event.submitter || event.target.querySelector('button');
      if (!tile || tile.disabled) return;
      if (first === null) {
        first = Number(tile.dataset.pos);
        tile.classList.add('is-selected');
        return;
      }
      const second = Number(tile.dataset.pos);
      const a = first;
      first = null;
      board.querySelector('.is-selected')?.classList.remove('is-selected');
      if (a === second) return;
      const body = new URLSearchParams({ _csrf: event.target.querySelector('[name=_csrf]').value, a, b: second });
      // Sofort tauschen (fühlt sich schneller an), danach mit dem Server abgleichen
      const tA = board.querySelector(`[data-pos="${a}"]`);
      const bgA = tA.style.backgroundPosition;
      tA.style.backgroundPosition = tile.style.backgroundPosition;
      tile.style.backgroundPosition = bgA;
      try {
        await fetch(board.dataset.swapUrl, { method: 'POST', body, headers: { 'x-live': '1' }, credentials: 'same-origin' });
      } finally {
        refreshMain({ force: true });
      }
    });
  }
}

// ---------- Haustier: Animationen ohne Neuladen ----------
function initPet(root) {
  const actor = root.querySelector('[data-pet-actor]');
  if (!actor) return;
  for (const link of root.querySelectorAll('[data-pet-anim]')) {
    link.addEventListener('click', (event) => {
      event.preventDefault();
      actor.className = actor.className.replace(/pet-anim-\w+/, `pet-anim-${link.dataset.petAnim}`);
      for (const l of root.querySelectorAll('[data-pet-anim]')) l.setAttribute('aria-pressed', String(l === link));
      history.replaceState(null, '', `?anim=${link.dataset.petAnim}`);
    });
  }
}

// ---------- Quiz: Antwortmöglichkeiten nur bei Multiple Choice ----------
function initQuizForm(root) {
  for (const form of root.querySelectorAll('[data-quiz-form]')) {
    const box = form.querySelector('[data-options]');
    const sync = () => { box.hidden = form.querySelector('[name=kind]:checked')?.value !== 'choice'; };
    form.addEventListener('change', sync);
    sync();
  }
}

// ---------- Karten (Leaflet, lokal ausgeliefert) ----------
let leafletLoading = null;
function loadLeaflet() {
  if (window.L) return Promise.resolve(window.L);
  if (!leafletLoading) {
    leafletLoading = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = '/vendor/leaflet/leaflet.js';
      s.onload = () => resolve(window.L);
      s.onerror = reject;
      document.head.append(s);
    });
  }
  return leafletLoading;
}

const TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const TILE_ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';

function heartIcon(L, fav) {
  return L.divIcon({
    className: `map-heart${fav ? ' is-fav' : ''}`,
    html: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21 3.5 12.7a5.3 5.3 0 0 1 7.5-7.5L12 6.2l1-1a5.3 5.3 0 0 1 7.5 7.5Z"/></svg>',
    iconSize: [30, 30],
    iconAnchor: [15, 27],
    popupAnchor: [0, -24],
  });
}

function initMaps(root) {
  const maps = root.querySelectorAll('[data-map]');
  const pickers = root.querySelectorAll('[data-map-picker]');
  if (!maps.length && !pickers.length) return;
  loadLeaflet().then((L) => {
    for (const el of maps) {
      if (el.dataset.bound) continue;
      el.dataset.bound = '1';
      const points = JSON.parse(el.dataset.points || '[]');
      const map = L.map(el, { scrollWheelZoom: false }).setView([51.1, 10.4], 5);
      L.tileLayer(TILE_URL, { maxZoom: 19, attribution: TILE_ATTR }).addTo(map);
      const markers = {};
      for (const p of points) {
        const m = L.marker([p.lat, p.lng], { icon: heartIcon(L, p.fav), title: p.title }).addTo(map);
        const box = document.createElement('div');
        box.className = 'map-popup';
        if (p.img) { const img = document.createElement('img'); img.src = p.img; img.alt = ''; box.append(img); }
        const a = document.createElement('a');
        a.href = `/places/${p.id}`;
        a.textContent = p.title;
        box.append(a);
        if (p.sub) { const s = document.createElement('span'); s.textContent = p.sub; box.append(s); }
        m.bindPopup(box);
        markers[p.id] = m;
      }
      if (points.length === 1) map.setView([points[0].lat, points[0].lng], 13);
      else if (points.length > 1) map.fitBounds(L.latLngBounds(points.map((p) => [p.lat, p.lng])), { padding: [40, 40] });
      const focus = el.dataset.focus && markers[el.dataset.focus];
      if (focus) { map.setView(focus.getLatLng(), 14); focus.openPopup(); }
      for (const link of root.querySelectorAll('[data-place]')) {
        link.addEventListener('mouseenter', () => markers[link.dataset.place]?.openPopup());
      }
    }
    for (const el of pickers) {
      if (el.dataset.bound) continue;
      el.dataset.bound = '1';
      const lat = document.querySelector(el.dataset.lat);
      const lng = document.querySelector(el.dataset.lng);
      const address = document.querySelector(el.dataset.address);
      const canvas = el.querySelector('[data-map-canvas]');
      const num = (v) => Number(String(v).replace(',', '.'));
      const has = lat.value && lng.value && Number.isFinite(num(lat.value)) && Number.isFinite(num(lng.value));
      const map = L.map(canvas).setView(has ? [num(lat.value), num(lng.value)] : [51.1, 10.4], has ? 13 : 5);
      L.tileLayer(TILE_URL, { maxZoom: 19, attribution: TILE_ATTR }).addTo(map);
      let marker = has ? L.marker([num(lat.value), num(lng.value)], { icon: heartIcon(L, false) }).addTo(map) : null;
      const set = (ll, zoom) => {
        lat.value = ll.lat.toFixed(6).replace('.', ',');
        lng.value = ll.lng.toFixed(6).replace('.', ',');
        if (marker) marker.setLatLng(ll); else marker = L.marker(ll, { icon: heartIcon(L, false) }).addTo(map);
        if (zoom) map.setView(ll, zoom);
      };
      map.on('click', (e) => set(e.latlng));
      const query = el.querySelector('[data-map-query]');
      const list = el.querySelector('[data-map-results]');
      const find = async () => {
        const q = query.value.trim();
        if (q.length < 3) return;
        list.hidden = false;
        list.innerHTML = '<li class="muted small">Suche …</li>';
        try {
          const res = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=5&accept-language=de&q=${encodeURIComponent(q)}`);
          const results = await res.json();
          list.innerHTML = '';
          if (!results.length) list.innerHTML = '<li class="muted small">Nichts gefunden.</li>';
          for (const r of results) {
            const li = document.createElement('li');
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'link-button';
            b.textContent = r.display_name;
            b.addEventListener('click', () => {
              set({ lat: Number(r.lat), lng: Number(r.lon) }, 15);
              if (address && !address.value) address.value = r.display_name.slice(0, 300);
              list.hidden = true;
            });
            li.append(b);
            list.append(li);
          }
        } catch {
          list.innerHTML = '<li class="muted small">Die Suche ist gerade nicht erreichbar. Tippe stattdessen auf die Karte.</li>';
        }
      };
      el.querySelector('[data-map-find]').addEventListener('click', find);
      query.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); find(); } });
    }
  }).catch(() => {
    for (const el of [...maps, ...pickers]) el.classList.add('map-failed');
  });
}

// ---------- Upload-Felder: Dateinamen anzeigen, Ziehen hervorheben ----------
function initDropzones(root) {
  for (const zone of root.querySelectorAll('.dropzone')) {
    if (zone.dataset.dz) continue;
    zone.dataset.dz = '1';
    const input = zone.querySelector('input[type=file]');
    const names = zone.querySelector('[data-file-names]');
    if (!input) continue;
    if (!input.hasAttribute('data-preview')) {
      zone.addEventListener('dragenter', () => zone.classList.add('is-over'));
      zone.addEventListener('dragleave', (e) => { if (!zone.contains(e.relatedTarget)) zone.classList.remove('is-over'); });
      zone.addEventListener('drop', () => zone.classList.remove('is-over'));
    }
    if (names) {
      input.addEventListener('change', () => {
        const files = [...input.files];
        names.hidden = !files.length;
        names.textContent = files.length === 1 ? files[0].name : `${files.length} Bilder ausgewählt`;
        zone.classList.toggle('has-files', files.length > 0);
      });
    }
  }
}

// ---------- Eigene Auswahlmenüs statt der Browser-Dropdowns ----------
// Das echte <select> bleibt im Formular (Absenden, Validierung, Change-Events),
// sichtbar ist nur ein Knopf mit einer eigenen Liste.
const dropdown = (() => {
  let open = null; // { select, button, list }
  let counter = 0;

  const close = (focusButton = false) => {
    if (!open) return;
    const { button, list } = open;
    list.remove();
    button.setAttribute('aria-expanded', 'false');
    button.closest('.dd')?.classList.remove('is-open');
    if (focusButton) button.focus();
    open = null;
  };

  const place = () => {
    if (!open) return;
    const { button, list } = open;
    const r = button.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    const vh = window.innerHeight;
    list.style.minWidth = `${Math.min(Math.max(r.width, 176), vw - 16)}px`;
    list.style.maxWidth = `${Math.min(vw - 16, 360)}px`;
    const width = list.offsetWidth;
    list.style.left = `${Math.max(8, Math.min(r.left, vw - width - 8))}px`;
    const nav = document.querySelector('.bottomnav');
    const navTop = nav && getComputedStyle(nav).position === 'fixed' ? nav.getBoundingClientRect().top : vh;
    const below = Math.min(vh, navTop) - r.bottom - 12;
    const above = r.top - 12;
    const wanted = Math.min(list.scrollHeight, 288);
    const up = below < Math.min(wanted, 180) && above > below;
    const max = Math.max(120, Math.min(288, up ? above : below));
    list.style.maxHeight = `${max}px`;
    if (up) { list.style.top = ''; list.style.bottom = `${vh - r.top + 6}px`; }
    else { list.style.bottom = ''; list.style.top = `${r.bottom + 6}px`; }
    list.classList.toggle('dd-up', up);
  };

  const options = () => [...open.list.querySelectorAll('[role=option]:not([aria-disabled=true])')];

  const choose = (select, index) => {
    if (select.selectedIndex !== index) {
      select.selectedIndex = index;
      select.dispatchEvent(new Event('input', { bubbles: true }));
      select.dispatchEvent(new Event('change', { bubbles: true }));
    }
    sync(select);
  };

  const show = (select, button) => {
    close();
    const list = document.createElement('ul');
    list.className = 'dd-list';
    list.setAttribute('role', 'listbox');
    list.id = `dd-list-${++counter}`;
    list.setAttribute('aria-labelledby', button.id);
    for (const [i, opt] of [...select.options].entries()) {
      if (opt.hidden) continue;
      const li = document.createElement('li');
      li.setAttribute('role', 'option');
      li.tabIndex = -1;
      li.dataset.index = String(i);
      li.textContent = opt.textContent;
      li.setAttribute('aria-selected', String(i === select.selectedIndex));
      if (opt.disabled) li.setAttribute('aria-disabled', 'true');
      list.append(li);
    }
    list.addEventListener('mousedown', (e) => e.preventDefault());
    list.addEventListener('click', (e) => {
      const li = e.target.closest('[role=option]');
      if (!li || li.getAttribute('aria-disabled') === 'true') return;
      choose(select, Number(li.dataset.index));
      close(true);
    });
    let typed = '', typedAt = 0;
    list.addEventListener('keydown', (e) => {
      const items = options();
      const at = items.indexOf(document.activeElement);
      const go = (n) => { e.preventDefault(); items[Math.max(0, Math.min(items.length - 1, n))]?.focus(); };
      if (e.key === 'ArrowDown') go(at + 1);
      else if (e.key === 'ArrowUp') go(at - 1);
      else if (e.key === 'Home' || e.key === 'PageUp') go(0);
      else if (e.key === 'End' || e.key === 'PageDown') go(items.length - 1);
      else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        if (items[at]) choose(select, Number(items[at].dataset.index));
        close(true);
      } else if (e.key === 'Escape') { e.preventDefault(); close(true); }
      else if (e.key === 'Tab') close(false);
      else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const now = Date.now();
        typed = (now - typedAt > 700 ? '' : typed) + e.key.toLowerCase();
        typedAt = now;
        const hit = items.find((li) => li.textContent.trim().toLowerCase().startsWith(typed));
        if (hit) hit.focus();
      }
    });
    document.body.append(list);
    open = { select, button, list };
    button.setAttribute('aria-expanded', 'true');
    button.closest('.dd')?.classList.add('is-open');
    place();
    const current = list.querySelector('[aria-selected=true]') || options()[0];
    current?.focus({ preventScroll: true });
    current?.scrollIntoView({ block: 'nearest' });
  };

  const sync = (select) => {
    const button = select._ddButton;
    if (!button) return;
    const opt = select.options[select.selectedIndex];
    button.querySelector('.dd-value').textContent = opt ? opt.textContent : '';
    button.classList.toggle('is-placeholder', !opt || opt.value === '');
    button.disabled = select.disabled;
  };

  const enhance = (select) => {
    if (select._ddButton || select.multiple || select.size > 1 || select.hasAttribute('data-native')) return;
    const wrap = document.createElement('span');
    wrap.className = 'dd';
    select.before(wrap);
    wrap.append(select);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'dd-button';
    button.id = `dd-button-${++counter}`;
    button.setAttribute('aria-haspopup', 'listbox');
    button.setAttribute('aria-expanded', 'false');
    const label = select.labels?.[0];
    const labelText = (label?.querySelector(':scope > span:not(.dd), :scope > .field-label')?.textContent
      || select.getAttribute('aria-label') || label?.textContent || '').trim();
    if (labelText) button.dataset.label = labelText;
    const value = document.createElement('span');
    value.className = 'dd-value';
    button.append(value);
    button.insertAdjacentHTML('beforeend', '<svg class="dd-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>');
    button.setAttribute('aria-label', labelText ? `${labelText}: ` : '');
    wrap.append(button);
    select._ddButton = button;
    select.tabIndex = -1;
    select.setAttribute('aria-hidden', 'true');
    select.classList.add('dd-native');
    const updateLabel = () => {
      const opt = select.options[select.selectedIndex];
      button.setAttribute('aria-label', `${labelText ? labelText + ': ' : ''}${opt ? opt.textContent : ''}`);
    };
    const origSync = () => { sync(select); updateLabel(); };
    select._ddSync = origSync;
    origSync();

    button.addEventListener('click', () => (open?.button === button ? close(true) : show(select, button)));
    button.addEventListener('keydown', (e) => {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) { e.preventDefault(); show(select, button); }
    });
    select.addEventListener('change', origSync);
    select.addEventListener('focus', () => button.focus());
    select.addEventListener('invalid', () => button.classList.add('is-invalid'));
    select.form?.addEventListener('reset', () => setTimeout(origSync));
    select.form?.addEventListener('submit', () => setTimeout(origSync));
  };

  document.addEventListener('pointerdown', (e) => {
    if (open && !open.list.contains(e.target) && !open.button.contains(e.target)) close(false);
  });
  window.addEventListener('resize', () => close(false));
  window.addEventListener('scroll', place, { passive: true });

  return { enhance };
})();

// ---------- Filterleisten: Suche sichtbar, Rest einklappbar, sofort anwenden ----------
function initFilterbars(root) {
  for (const form of root.querySelectorAll('form.filterbar')) {
    if (form.dataset.enhanced) continue;
    form.dataset.enhanced = '1';
    const search = form.querySelector('.filter-search');
    const submit = form.querySelector('button[type=submit]');
    const reset = [...form.querySelectorAll('a.quiet-link')].find((a) => /zurücksetzen/i.test(a.textContent));
    const rest = [...form.children].filter((el) => el !== search && el !== submit && el !== reset
      && !(el.matches('input[type=hidden]')) && !el.matches('.tag-active'));
    if (!rest.length) continue;

    const selects = rest.flatMap((el) => (el.matches('select') ? [el] : [...el.querySelectorAll('select')]));
    const checks = rest.flatMap((el) => [...el.querySelectorAll('input[type=checkbox], input[type=radio]:checked')]);
    const others = rest.flatMap((el) => [...el.querySelectorAll('input:not([type=checkbox]):not([type=radio]):not([type=hidden])')]);
    const active = selects.filter((s) => s.selectedIndex > 0).length
      + checks.filter((c) => c.type === 'checkbox' && c.checked).length
      + others.filter((i) => i.value).length;

    const panel = document.createElement('div');
    panel.className = 'filter-more';
    panel.id = `filter-more-${Math.random().toString(36).slice(2, 8)}`;
    for (const el of rest) panel.append(el);

    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'filter-toggle';
    toggle.setAttribute('aria-controls', panel.id);
    toggle.setAttribute('aria-expanded', 'false');
    toggle.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M7 12h10M10 18h4"/></svg>'
      + `<span>Filter</span>${active ? `<b class="filter-count">${active}</b>` : ''}`;
    toggle.addEventListener('click', () => {
      const open = form.classList.toggle('is-open');
      toggle.setAttribute('aria-expanded', String(open));
    });

    if (search) search.after(toggle); else form.prepend(toggle);
    toggle.after(panel);
    if (reset) { reset.classList.add('filter-reset'); panel.after(reset); }
    if (submit) { submit.classList.add('filter-submit'); panel.append(submit); }
    form.classList.add('is-enhanced');

    // Auswahl wirkt sofort – der Knopf „Filtern“ entfällt.
    form.addEventListener('change', (e) => {
      if (e.target.matches('select, input[type=checkbox], input[type=radio], input[type=date], input[type=month]')) form.requestSubmit();
    });
  }
}

function enhanceSelects(root) {
  for (const select of root.querySelectorAll('select')) dropdown.enhance(select);
}

initDynamic(document);

// ---------- Wischgeste (mobil): zwischen Tabs bzw. Bereichen wechseln ----------
(() => {
  if (!document.getElementById('main') || !('ontouchstart' in window)) return;
  let main = null;
  const mobile = window.matchMedia('(max-width: 52rem)');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const BLOCK = 'input, textarea, select, [contenteditable], .leaflet-container, canvas, .dd-list, .subnav, '
    + '[data-no-swipe], [data-wheel], [data-puzzle], .puzzle-board, [data-pet], dialog';

  function scrollsSideways(el) {
    for (; el && el !== main; el = el.parentElement) {
      if (el.scrollWidth > el.clientWidth + 2) {
        const ox = getComputedStyle(el).overflowX;
        if (ox === 'auto' || ox === 'scroll') return true;
      }
    }
    return false;
  }

  // Liste, in der geblättert wird: Tabs des Bereichs oder die Hauptbereiche.
  function targets() {
    const here = location.pathname.replace(/\/$/, '') || '/';
    const same = (a) => (new URL(a.href).pathname.replace(/\/$/, '') || '/') === here;
    const sub = [...document.querySelectorAll('.subnav a')];
    if (sub.length && sub.some(same)) return { links: sub, index: sub.findIndex(same) };
    const nav = [...document.querySelectorAll('.bottomnav a')];
    if (nav.some(same)) return { links: nav, index: nav.findIndex(same) };
    return null;
  }

  let start = null;
  let dx = 0;
  let locked = null;

  document.addEventListener('touchstart', (e) => {
    start = null;
    main = e.target.closest && e.target.closest('main#main');
    if (!main) return;
    if (!mobile.matches || e.touches.length !== 1 || document.querySelector('dialog[open]')) return;
    const t = e.target;
    if (t.closest(BLOCK) || scrollsSideways(t)) return;
    const list = targets();
    if (!list) return;
    start = { x: e.touches[0].clientX, y: e.touches[0].clientY, list };
    dx = 0;
    locked = null;
  }, { passive: true });

  document.addEventListener('touchmove', (e) => {
    if (!start) return;
    const x = e.touches[0].clientX - start.x;
    const y = e.touches[0].clientY - start.y;
    if (!locked) {
      if (Math.abs(x) < 12 && Math.abs(y) < 12) return;
      locked = Math.abs(x) > Math.abs(y) * 1.4 ? 'x' : 'y';
      if (locked === 'y') { start = null; return; }
      document.documentElement.classList.add('is-swiping');
    }
    dx = x;
    const { links, index } = start.list;
    const edge = (x > 0 && index <= 0) || (x < 0 && index >= links.length - 1);
    if (!reduced.matches) {
      const pull = edge ? x * 0.12 : x * 0.35;
      main.style.transform = `translateX(${pull}px)`;
      main.style.opacity = String(1 - Math.min(Math.abs(pull) / 400, 0.35));
    }
  }, { passive: true });

  function release(go) {
    document.documentElement.classList.remove('is-swiping');
    main.classList.add('swipe-release');
    main.style.transform = '';
    main.style.opacity = '';
    setTimeout(() => main.classList.remove('swipe-release'), 250);
    if (go) {
      try { sessionStorage.setItem('hp-vt-dir', go.dir); } catch { /* ignore */ }
      window.location.href = go.href;
    }
  }

  document.addEventListener('touchend', () => {
    if (!start || locked !== 'x') { start = null; return; }
    const { links, index } = start.list;
    start = null;
    const threshold = Math.min(90, window.innerWidth * 0.22);
    let go = null;
    if (dx <= -threshold && index < links.length - 1) go = { href: links[index + 1].href, dir: 'forward' };
    if (dx >= threshold && index > 0) go = { href: links[index - 1].href, dir: 'back' };
    release(go);
  });
  document.addEventListener('touchcancel', () => { if (start) release(null); start = null; });
})();
