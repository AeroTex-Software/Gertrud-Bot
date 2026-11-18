import { markMemberLeft } from '../lib/supabase.js';
import { trackInviteLeave } from '../lib/invites.js';

export default async function guildMemberRemove(member) {
  try {
    await markMemberLeft(member.id);
    trackInviteLeave(member.id);
  } catch (error) {
    console.error('[Supabase] Fehler beim Markieren des Austritts:', error.message);
  }
}
