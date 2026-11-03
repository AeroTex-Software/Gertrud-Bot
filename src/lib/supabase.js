import { createClient } from '@supabase/supabase-js';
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
    return { url, anonKey };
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
  return createClient(config.url, config.anonKey);
}

export async function saveModAction(userId, guildId, action, reason, duration = null, extra = {}) {
  const client = await getSupabaseClient();
  
  // Wir holen erst den aktuellen Nutzer, um seine Historie zu laden
  const { data: user } = await client
    .from('users')
    .select('mod_history')
    .eq('user_id', userId)
    .single();

  const history = user?.mod_history || [];
  const newAction = {
    id: Date.now().toString(),
    action,
    reason,
    duration,
    extra,
    created_at: new Date().toISOString(),
    guild_id: guildId
  };

  const { error } = await client
    .from('users')
    .upsert({ 
      user_id: userId, 
      mod_history: [...history, newAction] 
    }, { onConflict: 'user_id' });

  if (error) console.error('[Supabase] saveModAction Error:', error);
}

export async function getUserActions(userId) {
  const client = await getSupabaseClient();
  const { data, error } = await client
    .from('users')
    .select('mod_history')
    .eq('user_id', userId)
    .single();
  
  if (error) console.error('[Supabase] getUserActions Error:', error);
  return data?.mod_history || [];
}

export async function saveUser(userId, username) {
  const client = await getSupabaseClient();
  const { data, error } = await client
    .from('users')
    .upsert({ user_id: String(userId), username: username }, { onConflict: 'user_id' });
  if (error) console.error('[Supabase] saveUser Error:', error);
  return data;
}

export async function upsertMember(member) {
  const client = await getSupabaseClient();

  const userId = String(member.id);
  const username = member.user?.username ?? null;
  const displayName = member.displayName ?? member.user?.globalName ?? member.user?.username ?? null;
  const avatar = member.user?.displayAvatarURL?.({ extension: 'png', size: 128 }) ?? null;
  const joinedAt = member.joinedTimestamp ? new Date(member.joinedTimestamp).toISOString() : null;

  const { error } = await client
    .from('users')
    .upsert(
      {
        user_id: userId,
        username,
        display_name: displayName,
        avatar,
        joined_at: joinedAt,
        status: 'active',
        left_at: null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id' },
    );

  if (error) console.error('[Supabase] upsertMember Error:', error);
}

export async function markMemberLeft(userId) {
  const client = await getSupabaseClient();

  const { error } = await client
    .from('users')
    .update({ status: 'left', left_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq('user_id', String(userId));

  if (error) console.error('[Supabase] markMemberLeft Error:', error);
}

export async function syncGuildMembers(guild) {
  const client = await getSupabaseClient();

  try {
    if (guild.members.cache.size < guild.memberCount) {
      await guild.members.fetch().catch(() => null);
    }

    const members = [...guild.members.cache.values()].filter((m) => !m.user.bot);
    const activeIds = new Set(members.map((m) => String(m.id)));

    for (const member of members) {
      await upsertMember(member);
    }

    const { data, error } = await client.from('users').select('user_id,status').limit(5000);
    if (error) throw error;

    for (const row of data ?? []) {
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
