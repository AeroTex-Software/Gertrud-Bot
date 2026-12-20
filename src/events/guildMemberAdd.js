import { AttachmentBuilder, EmbedBuilder } from 'discord.js';
import { channelId, config } from '../config.js';
import { recordActivity } from '../lib/activity.js';
import { buildWelcomeBanner } from '../lib/welcomeBanner.js';
import { saveUser, upsertMember } from '../lib/supabase.js';
import { trackMemberJoin } from '../lib/invites.js';

function parseColor(value, fallback) {
  const hex = String(value ?? '')
    .replace('#', '')
    .trim();

  return /^[0-9a-fA-F]{6}$/.test(hex) ? Number.parseInt(hex, 16) : fallback;
}

export default async function guildMemberAdd(member) {
  try {
    // 1. Nutzer in Supabase DB speichern (beim Beitritt)
    try {
      await upsertMember(member);
    } catch (e) {
      console.error('[Supabase] Fehler beim Speichern des neuen Nutzers:', e.message);
    }

    // 2. Verifizierungssystem entfernt: Mitglieder erhalten direkt die
    //    Zugriffsrolle, damit niemand ohne Verifizierung ausgesperrt bleibt.
    const MEMBER_ROLE = '1566487805364801657';
    await member.roles.add(MEMBER_ROLE).catch(() => {});

    recordActivity({
      kind: 'member',
      title: `${member.user.username} ist dem Server beigetreten.`,
      detail: `Mitgliederzahl: ${member.guild.memberCount}`,
    });

    // 3. Invite-Tracking: Prüfen, ob jemand über einen persönlichen Link beigetreten ist
    try {
      await trackMemberJoin(member);
    } catch (error) {
      console.error('[Invites] Fehler beim Tracking des Beitritts:', error.message);
    }

    if (config.welcome?.enabled === false) return;

    const id = channelId('welcome');
    if (!id) return;

    const channel = await member.guild.channels.fetch(id).catch(() => null);
    if (!channel?.isTextBased()) return;

    const rules = channelId('rules');
    let text = String(config.welcome?.text ?? '');

    if (!rules) {
      text = text
        .split('\n')
        .filter((line) => !line.includes('{rules}'))
        .join('\n');
    }

    text = text
      .replaceAll('{mention}', `<@${member.id}>`)
      .replaceAll('{count}', String(member.guild.memberCount))
      .replaceAll('{server}', member.guild.name)
      .replaceAll('{rules}', rules ?? '');

    if (!text.trim()) return;

    const embed = new EmbedBuilder()
      .setColor(parseColor(config.welcome?.color, 0x1e293b))
      .setTitle(String(config.welcome?.title ?? 'Willkommen'))
      .setDescription(text);

    const footer = String(config.welcome?.footer ?? '').trim();
    if (footer) embed.setFooter({ text: footer });

    const icon = member.guild.iconURL({ size: 128 });
    if (icon) {
      embed.setAuthor({ name: member.guild.name, iconURL: icon });
    }

    const files = [];

    try {
      const banner = await buildWelcomeBanner(member);
      const name = 'welcome.png';
      embed.setImage(`attachment://${name}`);
      files.push(new AttachmentBuilder(banner, { name }));
    } catch (error) {
      console.error('Willkommen, Banner:', error.message);
    }

    await channel.send({
      embeds: [embed],
      files,
      allowedMentions: { users: [member.id] },
    });
  } catch (error) {
    console.error('Willkommen:', error.message);
  }
}