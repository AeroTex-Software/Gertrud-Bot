import { createClient } from '@supabase/supabase-js';
import fs from 'node:fs/promises';
import path from 'node:path';

async function loadConfig() {
  try {
    const content = await fs.readFile(path.join(process.cwd(), 'supabase-config.json'), 'utf8');
    return JSON.parse(content);
  } catch (e) {
    console.error('[Supabase] Config file not found or invalid');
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
    .upsert({ user_id: userId, username: username }, { onConflict: 'user_id' });
  if (error) console.error('[Supabase] saveUser Error:', error);
  return data;
}