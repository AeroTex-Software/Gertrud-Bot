import { AttachmentBuilder, EmbedBuilder } from 'discord.js';
import { channelId, config } from '../config.js';
import { buildWelcomeBanner } from '../lib/welcomeBanner.js';

function parseColor(value, fallback) {
  const hex = String(value ?? '')
    .replace('#', '')
    .trim();

  return /^[0-9a-fA-F]{6}$/.test(hex) ? Number.parseInt(hex, 16) : fallback;
}

export default async function guildMemberAdd(member) {
  try {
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
