import * as store from './store.js';

// Lokaler Ausweichspeicher fuer das Invite-System.
// Wird nur benutzt, wenn Supabase nicht schreiben kann (z. B. fehlende
// RLS-Policy). Dadurch funktionieren Links und Statistik trotzdem sofort.

const KEY_USERS = 'inviteFallbackUsers';
const KEY_JOINS = 'inviteFallbackJoins';
const KEY_SEQ = 'inviteFallbackSeq';

function userMap() {
  const value = store.get(KEY_USERS, {});
  return value && typeof value === 'object' ? value : {};
}

function joinList() {
  const value = store.get(KEY_JOINS, []);
  return Array.isArray(value) ? value : [];
}

export function saveLocalInvite(userId, code, url, channelId) {
  const map = { ...userMap() };
  const key = String(userId);
  const previous = map[key];
  map[key] = {
    user_id: key,
    code: String(code),
    url: String(url),
    channel_id: String(channelId ?? ''),
    created_at: previous?.created_at ?? new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  store.set(KEY_USERS, map);
  return true;
}

export function getLocalInvite(userId) {
  return userMap()[String(userId)] ?? null;
}

export function getLocalInviteByCode(code) {
  const wanted = String(code);
  return Object.values(userMap()).find((row) => row.code === wanted) ?? null;
}

export function deleteLocalInvite(userId) {
  const map = { ...userMap() };
  delete map[String(userId)];
  store.set(KEY_USERS, map);
}

export function recordLocalJoin(joinedUserId, joinedTag, inviterId, code) {
  const list = [...joinList()];
  const alreadyActive = list.some(
    (row) => row.joined_user_id === String(joinedUserId) && row.status === 'active',
  );
  if (alreadyActive) return;

  list.push({
    id: Number(store.get(KEY_SEQ, 1)),
    joined_user_id: String(joinedUserId),
    joined_tag: joinedTag ? String(joinedTag) : null,
    inviter_id: String(inviterId),
    code: String(code),
    joined_at: new Date().toISOString(),
    left_at: null,
    status: 'active',
  });

  store.set(KEY_SEQ, Number(store.get(KEY_SEQ, 1)) + 1);
  store.set(KEY_JOINS, list);
}

export function recordLocalLeave(joinedUserId) {
  const list = [...joinList()];
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const row = list[i];
    if (row.joined_user_id === String(joinedUserId) && row.status === 'active') {
      list[i] = { ...row, status: 'left', left_at: new Date().toISOString() };
      store.set(KEY_JOINS, list);
      return true;
    }
  }
  return false;
}

export function getLocalStats(inviterId, code) {
  const rows = joinList().filter(
    (row) => row.inviter_id === String(inviterId) && row.code === String(code),
  );
  const joins = rows
    .slice()
    .sort((a, b) => String(b.joined_at).localeCompare(String(a.joined_at)));

  return {
    total: joins.length,
    active: joins.filter((row) => row.status === 'active').length,
    left: joins.filter((row) => row.status === 'left').length,
    joins,
  };
}

export function getLocalActiveCount(inviterId) {
  return joinList().filter(
    (row) => row.inviter_id === String(inviterId) && row.status === 'active',
  ).length;
}
