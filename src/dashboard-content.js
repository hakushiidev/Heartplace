'use strict';

// Tagesfragen und Gedanken für das Dashboard. Jeden Tag erscheint
// automatisch der nächste Eintrag.

const QUESTIONS = [
  'Was war heute dein schönster Moment?',
  'Wofür bist du mir gerade dankbar?',
  'Welche gemeinsame Erinnerung bringt dich immer zum Lächeln?',
  'Wohin würdest du morgen mit mir verreisen, wenn alles ginge?',
  'Was möchtest du dieses Jahr unbedingt noch mit mir erleben?',
  'Wann hast du dich zuletzt besonders geliebt gefühlt?',
  'Welches Lied erinnert dich an uns?',
  'Was ist eine Kleinigkeit, die ich tue und die du liebst?',
  'Wie sähe für dich ein perfekter gemeinsamer Sonntag aus?',
  'Was hast du an mir zuerst bemerkt?',
  'Welche Eigenschaft von mir bewunderst du?',
  'Worauf freust du dich in den nächsten Wochen am meisten?',
  'Welches Gericht sollten wir zusammen kochen lernen?',
  'Was war unser lustigster gemeinsamer Moment?',
  'Was gibt dir gerade Kraft?',
  'Welche Tradition möchtest du mit mir beginnen?',
  'Was würdest du gern öfter mit mir machen?',
  'Wie können wir uns diese Woche gegenseitig unterstützen?',
  'Welcher Ort fühlt sich für dich nach „uns“ an?',
  'Was hast du in unserer Beziehung gelernt?',
  'Welches Abenteuer steht ganz oben auf deiner Liste?',
  'Was war ein Wendepunkt in unserer Geschichte?',
  'Welcher Film passt am besten zu uns?',
  'Wofür möchtest du dich heute selbst loben?',
  'Was macht dich gerade neugierig?',
  'Wie würdest du unsere Beziehung in drei Worten beschreiben?',
  'Was möchtest du mir schon lange einmal sagen?',
  'Welche Überraschung würde dir gerade gut tun?',
  'Was war heute schwieriger als gedacht?',
  'Welches Date sollten wir unbedingt wiederholen?',
  'Wo siehst du uns in fünf Jahren?',
  'Was bedeutet Zuhause für dich?',
  'Welche Gewohnheit möchtest du gemeinsam ändern?',
  'Welches Kompliment hast du zuletzt bekommen, das dich gefreut hat?',
  'Was möchtest du an diesem Wochenende auf keinen Fall verpassen?',
  'Welches Buch oder welche Serie sollten wir zusammen anfangen?',
  'Wann hast du zuletzt laut gelacht?',
  'Welche drei Dinge machen dich gerade glücklich?',
  'Was ist dein liebstes Foto von uns – und warum?',
  'Welchen Traum hast du noch nie laut ausgesprochen?',
  'Wie können wir unseren Alltag ein bisschen schöner machen?',
  'Was war dein erster Gedanke, als wir uns kennengelernt haben?',
  'Welches Geschenk hat dir am meisten bedeutet?',
  'Was ist dir in einer Beziehung am wichtigsten?',
  'Wann fühlst du dich mir am nächsten?',
  'Was würdest du gern einmal ganz spontan mit mir machen?',
  'Welche Jahreszeit ist unsere – und warum?',
  'Was möchtest du heute Abend noch erleben?',
  'Welches kleine Ritual zwischen uns magst du am liebsten?',
  'Worüber hast du dich heute gefreut?',
];

const QUOTES = [
  'Liebe ist, wenn aus „ich“ und „du“ ganz leise ein „wir“ wird.',
  'Die schönsten Pläne sind die, die man zu zweit schmiedet.',
  'Ein Zuhause ist kein Ort, sondern ein Mensch.',
  'Kleine Gesten erzählen die größten Geschichten.',
  'Zusammen ist man weniger allein – und viel öfter glücklich.',
  'Gute Tage werden doppelt so schön, wenn man sie teilt.',
  'Manche Menschen machen den Alltag zu einem Abenteuer.',
  'Lachen ist die kürzeste Verbindung zwischen zwei Herzen.',
  'Die beste Zeit ist die, die wir uns füreinander nehmen.',
  'Liebe wächst mit jedem „Ich hab an dich gedacht“.',
  'Nicht die großen Momente zählen, sondern die vielen kleinen.',
  'Wer zusammen träumt, findet gemeinsame Wege.',
  'Ein Lächeln am Morgen ist der schönste Kalendereintrag.',
  'Erinnerungen sind die Fotos, die das Herz macht.',
  'Wir sind die beste Idee, die wir je hatten.',
  'Zuhören ist eine der leisesten Arten zu lieben.',
  'Jeder Tag mit dir ist eine neue Seite in unserer Geschichte.',
  'Liebe ist ein Verb – sie lebt davon, dass man sie tut.',
  'Das Glück liegt oft in einer Tasse Kaffee für zwei.',
  'Mit dir wird selbst der Regen zum Spaziergang.',
  'Vertrauen ist das stillste Versprechen.',
  'Das Schönste an Plänen ist, sie gemeinsam umzuwerfen.',
  'Gemeinsam ist der Weg das Ziel.',
  'Ein „Danke“ zur rechten Zeit wiegt mehr als jedes Geschenk.',
  'Wo Liebe wohnt, ist immer Platz für noch ein Abenteuer.',
  'Zwei Herzen, ein Kalender, unzählige Möglichkeiten.',
  'Manchmal ist das größte Geschenk einfach Zeit.',
  'Liebe ist, die Lieblingssocken zu kennen.',
  'Heute ist ein guter Tag, um „Ich liebe dich“ zu sagen.',
  'Die besten Geschichten beginnen mit „Weißt du noch …?“',
];

function dayIndex(date, length, offset = 0) {
  const days = Math.floor(Date.parse(`${date}T00:00:00Z`) / 86400000);
  return (((days + offset) % length) + length) % length;
}

const questionFor = (date) => QUESTIONS[dayIndex(date, QUESTIONS.length)];
const quoteFor = (date) => QUOTES[dayIndex(date, QUOTES.length, 7)];

const MOODS = [
  { value: 'gluecklich', emoji: '😊', label: 'Glücklich' },
  { value: 'verliebt', emoji: '🥰', label: 'Verliebt' },
  { value: 'entspannt', emoji: '😌', label: 'Entspannt' },
  { value: 'aufgeregt', emoji: '🤩', label: 'Aufgeregt' },
  { value: 'muede', emoji: '😴', label: 'Müde' },
  { value: 'gestresst', emoji: '😣', label: 'Gestresst' },
  { value: 'traurig', emoji: '😢', label: 'Traurig' },
  { value: 'krank', emoji: '🤒', label: 'Krank' },
  { value: 'vermisse', emoji: '🥺', label: 'Vermisse dich' },
];

module.exports = { MOODS, QUESTIONS, QUOTES, questionFor, quoteFor };
