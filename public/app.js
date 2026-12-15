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
