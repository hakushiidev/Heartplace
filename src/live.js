'use strict';

// Live-Aktualisierung per Server-Sent Events, je Paar ein Kanal.
// Läuft im Speicher des einen App-Containers; das reicht für Heartplace.

const channels = new Map();
const HEARTBEAT_MS = 25000;

function key(coupleId, topic) {
  return `${coupleId}:${topic}`;
}

/** Hält die Verbindung offen und meldet Änderungen an topic. */
function subscribe(req, res, coupleId, topic) {
  res.set({
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no', // nginx soll nicht puffern
  });
  res.flushHeaders();
  res.write('retry: 5000\n\n');

  const k = key(coupleId, topic);
  if (!channels.has(k)) channels.set(k, new Set());
  const set = channels.get(k);
  const client = { res, userId: String(req.user.id) };
  set.add(client);

  const beat = setInterval(() => res.write(': ping\n\n'), HEARTBEAT_MS);
  req.on('close', () => {
    clearInterval(beat);
    set.delete(client);
    if (set.size === 0) channels.delete(k);
  });
}

/** Benachrichtigt alle offenen Verbindungen des Paars (alle Geräte, auch die eigenen). */
function publish(coupleId, topic, data = {}) {
  const set = channels.get(key(coupleId, topic));
  if (!set) return 0;
  const payload = `event: change\ndata: ${JSON.stringify(data)}\n\n`;
  for (const client of set) client.res.write(payload);
  return set.size;
}

module.exports = { publish, subscribe };
