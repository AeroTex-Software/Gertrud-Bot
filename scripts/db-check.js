import { loadEnv } from '../src/lib/env.js';

loadEnv();
const { getSupabaseClient } = await import('../src/lib/supabase.js');

const config = await getSupabaseClient();
console.log(`Supabase: ${config.url}`);
console.log(`Schluessel: ${config.usesServiceKey ? 'Service-Role (RLS wird umgangen)' : 'Anon (RLS-Policies noetig)'}`);
console.log('');

async function call(pathSuffix, method = 'GET', body = null, extra = {}) {
  const response = await fetch(`${config.url}/rest/v1${pathSuffix}`, {
    method,
    headers: {
      apikey: config.anonKey,
      Authorization: `Bearer ${config.anonKey}`,
      'Content-Type': 'application/json',
      ...extra,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  return { status: response.status, text };
}

const id = `__aerotex_db_check_${Date.now()}__`;
let failures = 0;

async function check(name, pathSuffix, body, cleanupSuffix) {
  const write = await call(pathSuffix, 'POST', body, { Prefer: 'return=minimal' });
  const ok = write.status >= 200 && write.status < 300;
  console.log(`${ok ? 'OK  ' : 'FEHL'} ${name}: HTTP ${write.status}${ok ? '' : ` – ${write.text.slice(0, 160)}`}`);
  if (!ok) failures += 1;
  if (cleanupSuffix) {
    await call(cleanupSuffix, 'DELETE', null, { Prefer: 'return=minimal' });
  }
  return ok;
}

await check(
  'users (Mitglieder speichern)',
  '/users',
  { user_id: id, username: 'db-check', status: 'active', updated_at: new Date().toISOString() },
  `/users?user_id=eq.${encodeURIComponent(id)}`,
);

await check(
  'user_invites (Invite speichern)',
  '/user_invites',
  {
    user_id: id,
    code: `CHECK${Date.now()}`,
    url: 'https://discord.gg/check',
    channel_id: '0',
    updated_at: new Date().toISOString(),
  },
  `/user_invites?user_id=eq.${encodeURIComponent(id)}`,
);

await check(
  'invite_joins (Beitritt speichern)',
  '/invite_joins',
  {
    joined_user_id: id,
    joined_tag: 'db-check',
    inviter_id: id,
    code: 'CHECK',
    joined_at: new Date().toISOString(),
    status: 'active',
    updated_at: new Date().toISOString(),
  },
  `/invite_joins?joined_user_id=eq.${encodeURIComponent(id)}`,
);

console.log('');
if (failures === 0) {
  console.log('Datenbank ist beschreibbar. Alles bereit.');
} else {
  console.log(`${failures} Schreibtest(s) fehlgeschlagen.`);
  console.log('Loesung: supabase-setup.sql im Supabase SQL Editor ausfuehren (Run).');
  console.log('Alternativ: serviceRoleKey in supabase-config.json setzen.');
  process.exitCode = 1;
}
