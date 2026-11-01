import { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } from 'discord.js';
import { config } from '../config.js';
import { logMod } from './modlog.js';
import * as store from './store.js';
import { formatMinutes, truncate } from './text.js';
import { saveModAction, saveUser } from './supabase.js';

const DAY = 86_400_000;
const MAX_TIMEOUT_MINUTES = 40_320;

export function strikeWindowMs() {
  const days = Number(config.automod?.severe?.resetAfterDays);
  return (Number.isFinite(days) && days > 0 ? days : 30) * DAY;
}

export function getStrikes(guildId, userId) {
  const all = store.get('strikes', {});
  const list = all[guildId]?.[userId] ?? [];
  const now = Date.now();
  return list.filter((timestamp) => Number.isFinite(timestamp) && now - timestamp < strikeWindowMs());
}

export function addStrike(guildId, userId) {
  const all = store.get('strikes', {});
  all[guildId] ??= {};

  const now = Date.now();
  const list = (all[guildId][userId] ?? []).filter(
    (timestamp) => Number.isFinite(timestamp) && now - timestamp < strikeWindowMs(),
  );

  list.push(now);
  all[guildId][userId] = list;
  store.set('strikes', all);
  return list;
}

export function getWarnings(guildId, userId) {
  const all = store.get('warnings', {});
  return all[guildId]?.[userId] ?? [];
}

export function addWarning(guildId, userId, moderatorId, reason) {
  const all = store.get('warnings', {});
  all[guildId] ??= {};

  const list = all[guildId][userId] ?? [];
  list.push({ at: Date.now(), by: moderatorId, reason: truncate(reason, 500) });
  all[guildId][userId] = list.slice(-50);
  store.set('warnings', all);
  return all[guildId][userId];
}

export function pickTimeout(strikes) {
  if (strikes < 2) return 0; // 1. Mal: Nur Verwarnung (0 Min)
  if (strikes === 2) return 20; // 2. Mal: 20 Min
  if (strikes === 3) return 120; // 3. Mal: 2 Std (120 Min)
  return 1440; // Ab 4. Mal: 24 Std (1440 Min)
}

function createAppealButton() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('mod:appeal')
      .setLabel('Einspruch einlegen')
      .setStyle(ButtonStyle.Danger)
      .setEmoji('⚖️')
  );
}

async function sendVerwahrung(user, { severe, minutes, channelName, guildId }) {
  const embed = new EmbedBuilder()
    .setColor(severe ? 0x9a3412 : 0x334155)
    .setTitle('⚠️ Verwahrung')
    .setDescription('Deine Nachricht wurde aufgrund eines Regelverstoßes entfernt.')
    .addFields(
      { name: '📍 Kanal', value: `#${channelName}`, inline: true },
      { name: '📝 Grund', value: severe ? 'Grobe Sprache' : 'Sprache', inline: true },
      { name: '📜 Regel', value: 'Regel 1', inline: true },
    )
    .setFooter({ text: 'Aerotex Moderation' });

  if (minutes > 0) {
    embed.addFields({ name: '⏳ Auszeit', value: formatMinutes(minutes), inline: true });
  }

  const delivered = await user
    .send({ 
      embeds: [embed], 
      components: [createAppealButton()],
      allowedMentions: { parse: [] } 
    })
    .then(() => true)
    .catch(() => false);

  if (delivered && guildId) {
    await saveUser(user.id, user.username);
    await saveModAction(user.id, guildId, severe ? 'severe' : 'automod', severe ? 'Grobe Sprache' : 'Sprache', minutes > 0 ? formatMinutes(minutes) : null, { channel: channelName });
  }

  return delivered;
}

export async function handleAutomod(message, result, member) {
  const severe = Boolean(result.severe);

  let deleted = false;
  try {
    await message.delete();
    deleted = true;
  } catch (error) {
    console.error('Automod, Löschen:', error.message);
  }

  let strikes = null;
  let minutes = 0;
  let timedOut = false;

  if (severe && config.automod?.severe?.enabled !== false && member) {
    strikes = addStrike(message.guild.id, member.id).length;
    minutes = pickTimeout(strikes);

    if (minutes > 0) {
      try {
        await member.timeout(minutes * 60_000, 'Automod: grobe Sprache');
        timedOut = true;
      } catch (error) {
        console.error('Automod, Auszeit:', error.message);
      }
    }
  }

  const delivered = await sendVerwahrung(member?.user ?? message.author, {
    severe,
    minutes: timedOut ? minutes : 0,
    channelName: message.channel?.name ?? 'Kanal',
    guildId: message.guild?.id,
  });

  const extra = [
    { name: 'Entfernt', value: deleted ? 'ja' : 'nein', inline: true },
    { name: 'Hinweis', value: delivered ? 'zugestellt' : 'nicht zugestellt', inline: true },
  ];

  if (severe && !timedOut) {
    extra.push({
      name: 'Auszeit',
      value: minutes > 0 ? 'konnte nicht gesetzt werden' : 'nicht konfiguriert',
      inline: true,
    });
  }

  await logMod(message.client, {
    kind: severe ? 'severe' : 'automod',
    action: severe
      ? timedOut
        ? 'Automod, Auszeit'
        : 'Automod, Auszeit fehlgeschlagen'
      : 'Automod, Verwahrung',
    userId: message.author.id,
    channelId: message.channelId,
    reason: severe ? 'Grobe Sprache' : 'Sprache',
    duration: timedOut ? formatMinutes(minutes) : null,
    strikes,
    matched: result.severe ?? result.normal,
    content: message.content,
    extra,
  });

  return { deleted, timedOut, minutes, strikes, delivered };
}

export async function warnMember({ member, moderator, reason }) {
  const warnings = addWarning(member.guild.id, member.id, moderator.id, reason);

  const delivered = await member
    .send({
      embeds: [
        new EmbedBuilder()
          .setColor(0xca8a04)
          .setTitle('⚠️ Verwarnung')
          .setDescription(`**Grund:**\n${truncate(reason, 2000)}`)
          .setFooter({ text: 'Aerotex Moderation' }),
      ],
      components: [createAppealButton()],
      allowedMentions: { parse: [] },
    })
    .then(() => true)
    .catch(() => false);

  if (delivered) {
    await saveUser(member.user.id, member.user.username);
    await saveModAction(member.id, member.guild.id, 'warn', reason);
  }

  await logMod(member.client, {
    kind: 'warn',
    action: 'Verwarnung',
    userId: member.id,
    moderatorId: moderator.id,
    reason,
    extra: [
      { name: 'Verwarnungen', value: String(warnings.length), inline: true },
      {
        name: 'Hinweis',
        value: delivered ? 'zugestellt' : 'nicht zugestellt',
        inline: true,
      },
    ],
  });

  return { warnings: warnings.length, delivered };
}

export async function timeoutMember({ member, moderator, minutes, reason }) {
  await member.timeout(minutes * 60_000, truncate(reason, 400));

  const delivered = await member
    .send({
      embeds: [
        new EmbedBuilder()
          .setColor(0x9a3412)
          .setTitle('⏳ Auszeit')
          .setDescription(`**Grund:**\n${truncate(reason, 2000)}`)
          .addFields({ name: 'Dauer', value: formatMinutes(minutes), inline: true })
          .setFooter({ text: 'Aerotex Moderation' }),
      ],
      components: [createAppealButton()],
      allowedMentions: { parse: [] },
    })
    .then(() => true)
    .catch(() => false);

  if (delivered) {
    await saveUser(member.user.id, member.user.username);
    await saveModAction(member.id, member.guild.id, 'timeout', reason, formatMinutes(minutes));
  }

  await logMod(member.client, {
    kind: 'timeout',
    action: 'Auszeit',
    userId: member.id,
    moderatorId: moderator.id,
    reason,
    duration: formatMinutes(minutes),
    extra: [
      {
        name: 'Hinweis',
        value: delivered ? 'zugestellt' : 'nicht zugestellt',
        inline: true,
      },
    ],
  });

  return { delivered };
}
