'use strict';

// Live-Aktualisierung per Server-Sent Events. Kanäle je Paar und Thema
// ("12:shopping", "12:sync") und je Person ("u:7" für Benachrichtigungen).
// Läuft im Speicher des einen App-Containers; das reicht für Heartplace.

const channels = new Map();
const HEARTBEAT_MS = 25000;

function key(coupleId, topic) {
  return `${coupleId}:${topic}`;
}

/** Hält die Verbindung offen und meldet Änderungen aller angegebenen Kanäle. */
function subscribeKeys(req, res, keys) {
  res.set({
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no', // nginx soll nicht puffern
  });
  res.flushHeaders();
  res.write('retry: 5000\n\n');

  const client = { res, userId: String(req.user.id) };
  for (const k of keys) {
    if (!channels.has(k)) channels.set(k, new Set());
    channels.get(k).add(client);
  }

  const beat = setInterval(() => res.write(': ping\n\n'), HEARTBEAT_MS);
  beat.unref?.();
  req.on('close', () => {
    clearInterval(beat);
    for (const k of keys) {
      const set = channels.get(k);
      if (!set) continue;
      set.delete(client);
      if (set.size === 0) channels.delete(k);
    }
  });
}

function subscribe(req, res, coupleId, topic) {
  subscribeKeys(req, res, [key(coupleId, topic)]);
}

function send(k, event, data) {
  const set = channels.get(k);
  if (!set) return 0;
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const client of set) client.res.write(payload);
  return set.size;
}

/** Benachrichtigt alle offenen Verbindungen des Paars (alle Geräte, auch die eigenen). */
function publish(coupleId, topic, data = {}) {
  return send(key(coupleId, topic), 'change', data);
}

/** Meldet eine Änderung an einem Bereich (path) an alle Seiten des Paars. */
function sync(coupleId, path, byUserId) {
  if (!coupleId) return 0;
  return send(key(coupleId, 'sync'), 'sync', { path, by: String(byUserId) });
}

/** Neue Benachrichtigung für eine Person. */
function publishUser(userId, data = {}) {
  return send(`u:${userId}`, 'notify', data);
}

module.exports = { key, publish, publishUser, subscribe, subscribeKeys, sync };
