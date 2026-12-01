import { markMemberLeft } from '../lib/supabase.js';
import { trackInviteLeave } from '../lib/invites.js';
import { recordActivity } from '../lib/activity.js';

export default async function guildMemberRemove(member) {
  try {
    await markMemberLeft(member.id);
    trackInviteLeave(member.id);
    recordActivity({
      kind: 'member',
      title: `${member.user.username} hat den Server verlassen.`,
      detail: `Mitgliederzahl: ${member.guild?.memberCount ?? '—'}`,
    });
  } catch (error) {
    console.error('[Supabase] Fehler beim Markieren des Austritts:', error.message);
  }
}
