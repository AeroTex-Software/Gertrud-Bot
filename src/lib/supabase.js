import { createClient } from '@supabase/supabase-js';
import { config } from './config.js';
import fs from 'node:fs/promises';
import path from 'node:path';

// Load Supabase config from a separate file to avoid committing secrets to main config if possible
// but for now we use the provided credentials.
let supabaseConfig;
try {
  const content = await fs.readFile(path.join(process.cwd(), 'supabase-config.json'), 'utf8');
  supabaseConfig = JSON.parse(content);
} catch (e) {
  console.error('[Supabase] Config file not found');
}

export const supabase = createClient(
  supabaseConfig?.url,
  supabaseConfig?.anonKey
);

export async function saveModAction(userId, guildId, action, reason, duration = null, extra = {}) {
  const { data, error } = await supabase
    .from('mod_actions')
    .insert([
      { 
        user_id: userId, 
        guild_id: guildId, 
        action: action, 
        reason: reason, 
        duration: duration, 
        extra: extra,
        created_at: new Date().toISOString() 
      },
    ]);
  if (error) console.error('[Supabase] saveModAction Error:', error);
  return data;
}

export async function getUserActions(userId) {
  const { data, error } = await supabase
    .from('mod_actions')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false });
  if (error) console.error('[Supabase] getUserActions Error:', error);
  return data || [];
}

export async function saveUser(userId, username) {
  const { data, error } = await supabase
    .from('users')
    .upsert({ user_id: userId, username: username }, { onConflict: 'user_id' });
  if (error) console.error('[Supabase] saveUser Error:', error);
  return data;
}