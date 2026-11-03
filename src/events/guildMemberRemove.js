import { markMemberLeft } from '../lib/supabase.js';

export default async function guildMemberRemove(member) {
  try {
    await markMemberLeft(member.id);
  } catch (error) {
    console.error('[Supabase] Fehler beim Markieren des Austritts:', error.message);
  }
}
