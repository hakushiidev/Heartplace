// Libido-Selbsttest: Darstellung und Bedienung.
// Antworten existieren nur in dieser Variablen im Arbeitsspeicher des
// Browsers – kein Speichern, kein Senden, kein Tracking.
(function () {
  'use strict';

  const root = document.querySelector('[data-libido-test]');
  if (!root || !window.LibidoQuestions || !window.LibidoScore) return;
  const data = window.LibidoQuestions;
  const score = window.LibidoScore;
  const Q = data.QUESTIONS;
  const stage = root.querySelector('[data-libido-stage]');
  const intro = root.querySelector('[data-libido-intro]');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');

  let answers = {};
  let index = 0;

  const el = (tag, attrs = {}, ...children) => {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') node.className = v;
      else if (k === 'text') node.textContent = v;
      else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else if (v !== false && v !== null && v !== undefined) node.setAttribute(k, v === true ? '' : v);
    }
    for (const c of children.flat()) if (c) node.append(c);
    return node;
  };

  function swap(node, dir = 'forward') {
    stage.replaceChildren(node);
    if (!reduced.matches) {
      node.classList.add('lt-enter', `lt-${dir}`);
      requestAnimationFrame(() => requestAnimationFrame(() => node.classList.remove('lt-enter')));
    }
    const top = root.getBoundingClientRect().top;
    if (top < 0 || top > window.innerHeight * 0.4) root.scrollIntoView({ block: 'start', behavior: reduced.matches ? 'auto' : 'smooth' });
    const focus = node.querySelector('[data-focus]');
    if (focus) focus.focus({ preventScroll: true });
  }

  // Gleicher Bestätigungsdialog wie im Rest der App
  function ask(message, onOk) {
    const dialog = document.querySelector('[data-confirm-dialog]');
    if (!dialog || typeof dialog.showModal !== 'function') { if (window.confirm(message)) onOk(); return; }
    dialog.querySelector('[data-confirm-text]').textContent = message;
    dialog.querySelector('[data-confirm-ok]').textContent = 'Ja, neu starten';
    dialog.returnValue = '';
    dialog.showModal();
    dialog.addEventListener('close', () => { if (dialog.returnValue === 'ok') onOk(); }, { once: true });
  }

  function restart() {
    answers = {};
    index = 0;
    intro.hidden = false;
    stage.replaceChildren();
    root.classList.remove('is-running');
    intro.querySelector('button')?.focus();
  }

  function answeredCount() {
    return Q.filter((q) => answers[q.id] !== undefined).length;
  }

  function choose(q, value) {
    answers[q.id] = value;
    // Auswahl sichtbar machen, dann weiter
    for (const b of stage.querySelectorAll('.lt-option')) {
      const on = Number(b.dataset.value) === value;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-checked', String(on));
    }
    stage.querySelector('[data-next]').disabled = false;
    setTimeout(() => {
      if (stage.querySelector(`[data-q="${q.id}"]`)) next();
    }, reduced.matches ? 0 : 260);
  }

  function next() {
    const q = Q[index];
    if (answers[q.id] === undefined) return;
    if (index < Q.length - 1) { index += 1; showQuestion('forward'); return; }
    showResult();
  }

  function prev() {
    if (index > 0) { index -= 1; showQuestion('back'); }
  }

  function showQuestion(dir) {
    const q = Q[index];
    const options = [...data.SCALES[q.scale]];
    if (q.allowNA) options.push(data.NOT_APPLICABLE);
    const done = answeredCount();
    const pct = Math.round((index / Q.length) * 100);
    const current = answers[q.id];

    const group = el('div', { class: 'lt-options', role: 'radiogroup', 'aria-labelledby': `lt-q-${q.id}` },
      options.map((o, i) => el('button', {
        type: 'button', role: 'radio', class: `lt-option${o.value === 0 ? ' is-na' : ''}${current === o.value ? ' is-on' : ''}`,
        'data-value': o.value, 'aria-checked': String(current === o.value),
        'data-focus': (current === undefined ? i === 0 : current === o.value) || null,
        onclick: () => choose(q, o.value),
      }, o.value ? el('span', { class: 'lt-dot', 'aria-hidden': 'true', text: String(o.value) }) : null, el('span', { text: o.label }))));

    // Pfeiltasten innerhalb der Antworten
    group.addEventListener('keydown', (e) => {
      const btns = [...group.querySelectorAll('.lt-option')];
      const i = btns.indexOf(document.activeElement);
      if (['ArrowDown', 'ArrowRight'].includes(e.key)) { e.preventDefault(); btns[(i + 1) % btns.length].focus(); }
      if (['ArrowUp', 'ArrowLeft'].includes(e.key)) { e.preventDefault(); btns[(i - 1 + btns.length) % btns.length].focus(); }
    });

    const card = el('section', { class: 'lt-card', 'data-q': q.id, 'aria-live': 'polite' },
      el('div', { class: 'lt-progress-row' },
        el('span', { class: 'lt-count', text: `Frage ${index + 1} von ${Q.length}` }),
        el('span', { class: 'lt-count muted', text: `${done} beantwortet` })),
      el('div', { class: 'progress lt-progress', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(pct), 'aria-label': 'Fortschritt' },
        el('span', { style: `width: ${pct}%` })),
      el('p', { class: 'lt-period', text: `Bezugszeitraum: ${data.PERIOD}` }),
      el('h2', { class: 'lt-question', id: `lt-q-${q.id}`, text: q.text }),
      q.hint ? el('p', { class: 'lt-hint muted small', text: q.hint }) : null,
      group,
      el('div', { class: 'lt-nav' },
        el('button', { type: 'button', class: 'button button-secondary button-small', disabled: index === 0, onclick: prev, text: '← Zurück' }),
        el('button', { type: 'button', class: 'link-button lt-reset', onclick: () => ask('Alle Antworten verwerfen und neu starten?', restart), text: 'Neu starten' }),
        el('button', { type: 'button', class: 'button button-small', 'data-next': true, disabled: current === undefined, onclick: next,
          text: index === Q.length - 1 ? 'Auswerten' : 'Weiter →' })));
    swap(card, dir);
  }

  function bar(label, percent, text, key) {
    return el('div', { class: `lt-domain lt-domain-${key}` },
      el('div', { class: 'lt-domain-head' }, el('strong', { text: label }), el('span', { class: 'lt-domain-pct', text: percent === null ? '–' : `${percent} %` })),
      el('div', { class: 'progress lt-bar', role: 'img', 'aria-label': `${label}: ${percent === null ? 'keine Angabe' : `${percent} Prozent`}` },
        el('span', { style: `--w: ${percent || 0}%` })),
      el('p', { class: 'muted small', text }));
  }

  function showResult() {
    if (!score.isComplete(Q, answers)) {
      const first = Q.findIndex((q) => answers[q.id] === undefined);
      index = Math.max(0, first);
      showQuestion('back');
      return;
    }
    const r = score.evaluate(data, answers);
    const D = data.DOMAINS;
    const order = ['spontaneous', 'responsive', 'thoughts', 'desire'];

    const card = el('section', { class: `lt-card lt-result cat-${r.category.key}`, 'aria-live': 'polite' },
      el('p', { class: 'cycle-label', text: 'Dein Ergebnis' }),
      el('div', { class: 'lt-score' },
        el('div', { class: 'lt-ring', style: `--p: ${r.percent}`, role: 'img', 'aria-label': `Gesamtwert ${r.percent} von 100` },
          el('span', { class: 'lt-ring-inner' }, el('span', { class: 'lt-ring-big', text: String(r.percent) }), el('span', { class: 'lt-ring-small', text: 'von 100' }))),
        el('div', {},
          el('h2', { class: 'lt-category', tabindex: '-1', 'data-focus': true, text: r.category.label }),
          el('p', { text: r.category.text }),
          el('p', { class: 'muted small', text: `${r.points} von ${r.maxPoints} möglichen Punkten · ${Q.filter((q) => q.scored !== false).length} gewertete Fragen` }))),
      el('div', { class: 'lt-scale', 'aria-hidden': 'true' },
        score.CATEGORIES.map((c) => el('span', { class: c.key === r.category.key ? 'is-on' : '', text: c.label.replace(' sexuelles Verlangen', '') }))),

      el('h3', { class: 'cycle-label cycle-label-gap', text: 'Teilbereiche' }),
      el('div', { class: 'lt-domains' }, order.map((k) => bar(D[k].label, r.domains[k].percent, `${D[k].text} Bei dir: ${r.domains[k].text}.`, k))),

      el('div', { class: `lt-profile is-${r.profile.key}` },
        el('h3', { text: `Spontan oder responsiv? ${r.profile.label}` }),
        r.profile.text ? el('p', { text: r.profile.text }) : null,
        el('p', { class: 'small muted', text: 'Spontane Lust entsteht von selbst, oft schon vor jeder Berührung. Responsive Lust entsteht erst als Antwort – wenn es zärtlich wird oder ein Reiz da ist. Viele Menschen, besonders in längeren Beziehungen, erleben vor allem responsive Lust. Beides ist gesund und kein Zeichen von „zu wenig“ Libido.' })),

      r.arousal !== null ? el('p', { class: 'small lt-arousal', text: `Körperliche Erregbarkeit (nicht im Gesamtwert): ${r.arousal} %. Verlangen und körperliche Erregung hängen zusammen, sind aber nicht dasselbe – Schwierigkeiten mit der Erregung bedeuten nicht automatisch wenig Lust.` }) : null,

      el('div', { class: 'lt-disclaimer' },
        el('p', {}, el('strong', { text: 'Wichtig: ' }), 'Dies ist ein selbst entwickelter, nicht klinisch validierter Selbsttest zur Orientierung. Die Kategorien sind keine medizinischen Grenzwerte und der Test ersetzt keine Diagnose.'),
        el('p', { text: 'Libido ist von Mensch zu Mensch sehr verschieden und schwankt mit Stress, Gesundheit, Medikamenten, Hormonen, Beziehung und Lebensphase. Einen allgemeingültigen „Normalwert“ gibt es nicht.' }),
        el('p', { text: 'Wenn dich deine Lust (oder ihr Fehlen) belastet, kann ein Gespräch mit einer Ärztin, einem Arzt oder einer Sexualberatung helfen.' })),

      el('p', { class: 'muted small', text: 'Deine Antworten wurden nur in diesem Browserfenster berechnet und nicht gespeichert. Beim Verlassen der Seite sind sie weg.' }),
      el('div', { class: 'lt-nav' },
        el('button', { type: 'button', class: 'button button-secondary button-small', onclick: () => { index = Q.length - 1; showQuestion('back'); }, text: '← Antworten ändern' }),
        el('button', { type: 'button', class: 'button button-small', onclick: restart, text: 'Neu starten' })));
    swap(card, 'deeper');
    // Balken nach dem Einblenden füllen
    requestAnimationFrame(() => setTimeout(() => card.classList.add('is-shown'), reduced.matches ? 0 : 120));
  }

  root.querySelector('[data-libido-start]').addEventListener('click', () => {
    intro.hidden = true;
    root.classList.add('is-running');
    index = 0;
    showQuestion('forward');
  });
}());
