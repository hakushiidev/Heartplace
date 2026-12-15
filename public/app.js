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
