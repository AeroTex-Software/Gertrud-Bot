import { EmbedBuilder } from 'discord.js';
import { channelId } from '../config.js';
import { escapeSpoiler, truncate } from './text.js';

const COLORS = {
  automod: 0xb45309,
  severe: 0x9a3412,
  warn: 0xca8a04,
  timeout: 0x9a3412,
  ticket: 0x334155,
  roles: 0x334155,
  rules: 0x334155,
  clear: 0x334155,
  error: 0x7f1d1d,
};

export async function logMod(client, entry) {
  const id = channelId('modLog');
  if (!id) return;

  const channel = await client.channels.fetch(id).catch(() => null);
  if (!channel?.isTextBased()) {
    console.warn('Mod-Log Kanal nicht gefunden.');
    return;
  }

  const embed = new EmbedBuilder()
    .setColor(COLORS[entry.kind] ?? COLORS.ticket)
    .setTitle('Moderation')
    .setTimestamp()
    .setFooter({ text: '[icon: gavel] Aerotex' });

  embed.addFields({ name: 'Aktion', value: truncate(entry.action, 1024), inline: true });

  if (entry.userId) {
    embed.addFields({
      name: 'Nutzer',
      value: `<@${entry.userId}>\n${entry.userId}`,
      inline: true,
    });
  }

  if (entry.moderatorId) {
    embed.addFields({
      name: 'Von',
      value: `<@${entry.moderatorId}>`,
      inline: true,
    });
  }

  if (entry.channelId) {
    embed.addFields({ name: 'Kanal', value: `<#${entry.channelId}>`, inline: true });
  }

  if (entry.duration) {
    embed.addFields({ name: 'Dauer', value: truncate(entry.duration, 1024), inline: true });
  }

  if (entry.strikes !== undefined && entry.strikes !== null) {
    embed.addFields({ name: 'Verwahrungen', value: String(entry.strikes), inline: true });
  }

  if (entry.matched) {
    embed.addFields({
      name: 'Treffer',
      value: `||${escapeSpoiler(truncate(entry.matched, 200))}||`,
      inline: true,
    });
  }

  if (entry.reason) {
    embed.addFields({ name: 'Grund', value: truncate(entry.reason, 1024) });
  }

  if (entry.content) {
    embed.addFields({
      name: 'Inhalt',
      value: `||${escapeSpoiler(truncate(entry.content, 300))}||`,
    });
  }

  for (const field of entry.extra ?? []) {
    if (embed.data.fields?.length >= 25) break;
    embed.addFields({
      name: truncate(field.name, 256),
      value: truncate(field.value, 1024),
      inline: Boolean(field.inline),
    });
  }

  await channel
    .send({
      embeds: [embed],
      files: entry.files ?? [],
      allowedMentions: { parse: [] },
    })
    .catch((error) => console.error('Mod-Log:', error.message));
}
