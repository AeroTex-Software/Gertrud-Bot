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
 * Legt eine Unterhaltung an, ohne sie als ungelesen zu markieren. Wird
 * genutzt, wenn im WebUI eine DM geöffnet oder gestartet wird.
 */
export function ensureDm({ userId, username = null, displayName = null, avatar = null }) {
  const inbox = { ...store.get('dmInbox', {}) };
  const existing = inbox[userId];

  if (existing) {
    let changed = false;
    if (username && existing.username !== username) {
      existing.username = username;
      changed = true;
    }
    if (displayName && existing.displayName !== displayName) {
      existing.displayName = displayName;
      changed = true;
    }
    if (avatar && existing.avatar !== avatar) {
      existing.avatar = avatar;
      changed = true;
    }
    if (changed) store.set('dmInbox', inbox);
    return existing;
  }

  const entry = {
    id: userId,
    username: username ?? userId,
    displayName: displayName ?? username ?? userId,
    avatar,
    lastAt: Date.now(),
    lastMessage: '',
    lastDirection: 'out',
    unread: 0,
  };

  inbox[userId] = entry;
  store.set('dmInbox', inbox);
  return entry;
}

export function unreadDmCount() {
  return listDms().reduce((sum, entry) => sum + (entry.unread ?? 0), 0);
}
