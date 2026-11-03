import fs from 'node:fs/promises';
import path from 'node:path';

async function loadConfig() {
  try {
    const candidates = [
      path.join(process.cwd(), 'supabase-config.json'),
      path.join(process.cwd(), 'src', 'supabase-config.json'),
    ];

    let parsed = null;
    for (const filePath of candidates) {
      try {
        const content = await fs.readFile(filePath, 'utf8');
        parsed = JSON.parse(content);
        if (parsed) break;
      } catch {}
    }

    if (!parsed) {
      parsed = {
        url: process.env.SUPABASE_URL,
        anonKey: process.env.SUPABASE_ANON_KEY,
      };
    }

    const nested = parsed?.supabase ?? parsed?.config ?? null;
    const url =
      nested?.url ||
      parsed?.url ||
      parsed?.supabaseUrl ||
      parsed?.supabase_url ||
      process.env.SUPABASE_URL;
    const anonKey =
      nested?.anonKey ||
      nested?.anon_key ||
      nested?.key ||
      parsed?.anonKey ||
      parsed?.anon_key ||
      parsed?.key ||
      parsed?.supabaseAnonKey ||
      process.env.SUPABASE_ANON_KEY;

    if (!url || !anonKey) return null;
    return { url: String(url).replace(/\/$/, ''), anonKey };
  } catch (e) {
    console.error('[Supabase] Config file not found or invalid:', e?.message);
    return null;
  }
}

const configPromise = loadConfig();

export async function getSupabaseClient() {
  const config = await configPromise;
  if (!config || !config.url || !config.anonKey) {
    throw new Error('Supabase URL or Anon Key is missing in supabase-config.json');
  }
  return config;
}

async function request(pathSuffix, method = 'GET', body = null, extraHeaders = {}) {
  const config = await configPromise;
  if (!config) throw new Error('Supabase URL or Anon Key is missing in supabase-config.json');

  const url = `${config.url}/rest/v1${pathSuffix}`;
  const headers = {
    apikey: config.anonKey,
    Authorization: `Bearer ${config.anonKey}`,
    'Content-Type': 'application/json',
    ...extraHeaders,
  };

  const res = await fetch(url, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });

  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }

  if (!res.ok) {
    const message = data?.message || data?.error || res.statusText;
    throw new Error(`Supabase request failed (${res.status}): ${message}`);
  }

  return data;
}

export async function saveUser(userId, username) {
  try {
    await request('/users?on_conflict=user_id', 'POST', { user_id: String(userId), username }, { Prefer: 'resolution=merge-duplicates,return=minimal' });
  } catch (error) {
    console.error('[Supabase] saveUser Error:', error?.message ?? error);
  }
}

export async function saveModAction(userId, guildId, action, reason, duration = null, extra = {}) {
  try {
    const existing = await request(`/users?user_id=eq.${encodeURIComponent(String(userId))}&select=mod_history`, 'GET').catch(() => null);
    const history = Array.isArray(existing?.[0]?.mod_history) ? existing[0].mod_history : [];
    const newAction = {
      id: Date.now().toString(),
      action,
      reason,
      duration,
      extra,
      created_at: new Date().toISOString(),
      guild_id: guildId,
    };
    await request('/users?on_conflict=user_id', 'POST', { user_id: String(userId), mod_history: [...history, newAction] }, { Prefer: 'resolution=merge-duplicates,return=minimal' });
  } catch (error) {
    console.error('[Supabase] saveModAction Error:', error?.message ?? error);
  }
}

export async function getUserActions(userId) {
  try {
    const data = await request(`/users?user_id=eq.${encodeURIComponent(String(userId))}&select=mod_history`, 'GET');
    return Array.isArray(data?.[0]?.mod_history) ? data[0].mod_history : [];
  } catch (error) {
    console.error('[Supabase] getUserActions Error:', error?.message ?? error);
    return [];
  }
}

export async function upsertMember(member) {
  try {
    const userId = String(member.id);
    const username = member.user?.username ?? null;
    const displayName = member.displayName ?? member.user?.globalName ?? member.user?.username ?? null;
    const avatar = member.user?.displayAvatarURL?.({ extension: 'png', size: 128 }) ?? null;
    const joinedAt = member.joinedTimestamp ? new Date(member.joinedTimestamp).toISOString() : null;

    await request('/users?on_conflict=user_id', 'POST', {
      user_id: userId,
      username,
      display_name: displayName,
      avatar,
      joined_at: joinedAt,
      status: 'active',
      left_at: null,
      updated_at: new Date().toISOString(),
    }, { Prefer: 'resolution=merge-duplicates,return=minimal' });
  } catch (error) {
    console.error('[Supabase] upsertMember Error:', error?.message ?? error);
  }
}

export async function markMemberLeft(userId) {
  try {
    await request(`/users?user_id=eq.${encodeURIComponent(String(userId))}`, 'PATCH', {
      status: 'left',
      left_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }, { Prefer: 'return=minimal' });
  } catch (error) {
    console.error('[Supabase] markMemberLeft Error:', error?.message ?? error);
  }
}

export async function syncGuildMembers(guild) {
  try {
    if (guild.members.cache.size < guild.memberCount) {
      await guild.members.fetch().catch(() => null);
    }

    const members = [...guild.members.cache.values()].filter((m) => !m.user.bot);
    const activeIds = new Set(members.map((m) => String(m.id)));

    for (const member of members) {
      await upsertMember(member);
    }

    const data = await request('/users?select=user_id,status', 'GET').catch(() => []);
    for (const row of Array.isArray(data) ? data : []) {
      if (activeIds.has(String(row.user_id))) continue;
      if (row.status === 'left') continue;
      await markMemberLeft(row.user_id);
    }

    return { synced: members.length };
  } catch (error) {
    console.error('[Supabase] syncGuildMembers Error:', error?.message ?? error);
    return { synced: 0, error: error?.message };
  }
}

export async function loadDbProfiles() {
  try {
    const data = await request('/users?select=user_id,username,display_name,avatar,status,mod_history', 'GET');
    const map = new Map();
    for (const row of Array.isArray(data) ? data : []) {
      map.set(String(row.user_id), row);
    }
    return map;
  } catch (error) {
    console.warn('[WebUI] Datenbank nicht erreichbar:', error?.message ?? error);
    return new Map();
  }
}
