import * as store from './store.js';

const MAX_CONVERSATIONS = 200;

/**
 * Merkt sich die letzte DM eines Nutzers, damit der Posteingang auch nach
 * einem Neustart noch weiß, mit wem der Bot geschrieben hat.
 */
export function recordDm({
  userId,
  username = null,
  displayName = null,
  avatar = null,
  content = '',
  at = Date.now(),
  direction = 'in',
}) {
  if (!userId) return null;

  const inbox = { ...store.get('dmInbox', {}) };
  const entry = inbox[userId] ?? { id: userId, unread: 0 };

  entry.username = username ?? entry.username ?? userId;
  entry.displayName = displayName ?? entry.displayName ?? entry.username;
  entry.avatar = avatar ?? entry.avatar ?? null;
  entry.lastAt = at;
  entry.lastMessage = String(content ?? '').replace(/\s+/g, ' ').slice(0, 180);
  entry.lastDirection = direction;

  if (direction === 'in') entry.unread = (entry.unread ?? 0) + 1;
  else entry.unread = entry.unread ?? 0;

  inbox[userId] = entry;

  const trimmed = Object.entries(inbox)
    .sort(([, a], [, b]) => (b.lastAt ?? 0) - (a.lastAt ?? 0))
    .slice(0, MAX_CONVERSATIONS);

  store.set('dmInbox', Object.fromEntries(trimmed));
  return entry;
}

export function listDms() {
  const inbox = store.get('dmInbox', {});
  return Object.values(inbox).sort((a, b) => (b.lastAt ?? 0) - (a.lastAt ?? 0));
}

export function markDmRead(userId) {
  const inbox = { ...store.get('dmInbox', {}) };
  if (!inbox[userId]) return;
  inbox[userId].unread = 0;
  store.set('dmInbox', inbox);
}

/**
 * Aktualisiert eine Unterhaltung (Vorschau, Zeitpunkt, Profilbild), ohne den
 * Ungelesen-Zähler zu verändern. Wird beim Öffnen einer DM im WebUI und beim
 * Übernehmen bekannter DM-Kanäle genutzt.
 */
export function refreshDm({
  userId,
  username = null,
  displayName = null,
  avatar = null,
  content = null,
  at = null,
  direction = null,
}) {
  if (!userId) return null;

  const inbox = { ...store.get('dmInbox', {}) };
  const entry = inbox[userId] ?? {
    id: userId,
    username: username ?? userId,
    displayName: displayName ?? username ?? userId,
    avatar: avatar ?? null,
    lastAt: 0,
    lastMessage: '',
    lastDirection: direction ?? 'in',
    unread: 0,
  };

  if (username) entry.username = username;
  if (displayName) entry.displayName = displayName;
  if (avatar) entry.avatar = avatar;
  if (content != null) {
    entry.lastMessage = String(content ?? '').replace(/\s+/g, ' ').slice(0, 180);
  }
  if (Number.isFinite(at)) entry.lastAt = at;
  if (direction) entry.lastDirection = direction;
  entry.unread = entry.unread ?? 0;

  inbox[userId] = entry;

  const trimmed = Object.entries(inbox)
    .sort(([, a], [, b]) => (b.lastAt ?? 0) - (a.lastAt ?? 0))
    .slice(0, MAX_CONVERSATIONS);

  store.set('dmInbox', Object.fromEntries(trimmed));
  return entry;
}

export function unreadDmCount() {
  return listDms().reduce((sum, entry) => sum + (entry.unread ?? 0), 0);
}
