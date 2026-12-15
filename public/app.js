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

// Benutzermenü schließen, wenn man daneben klickt
document.addEventListener('click', (event) => {
  for (const menu of document.querySelectorAll('details.usermenu[open]')) {
    if (!menu.contains(event.target)) menu.open = false;
  }
});

// Sicherheitsabfrage vor dem Löschen
document.addEventListener('submit', (event) => {
  const button = event.submitter;
  const message = button?.dataset.confirm || event.target.dataset.confirm;
  if (message && !window.confirm(message)) event.preventDefault();
});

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
  if (e.target.closest('input, textarea, select, dialog') || e.altKey || e.metaKey || e.ctrlKey) return;
  const link = document.querySelector(`[data-key="${e.key}"]`);
  if (link) link.click();
});

// Live-Listen (Einkaufsliste): Formulare per fetch absenden, Liste bei
// Änderungen (auch vom Partner) neu laden.
for (const holder of document.querySelectorAll('[data-live-list]')) {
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
          if (el.name && el.type !== 'hidden' && !el.hasAttribute('data-keep')) el.value = '';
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
