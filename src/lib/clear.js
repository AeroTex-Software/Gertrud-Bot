import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  PermissionFlagsBits,
} from 'discord.js';
import { config, isSnowflake } from '../config.js';
import { logMod } from './modlog.js';

const TWO_WEEKS = 13 * 24 * 60 * 60 * 1000;
const BULK_LIMIT = 100;
const MAX_SWEEPS = 3;
const PROGRESS_MS = 4000;

export function clearRoleIds() {
  return (config.commands?.clear?.roleIds ?? []).filter(isSnowflake);
}

export function canClear(member) {
  if (!member?.guild) return false;
  if (member.id === member.guild.ownerId) return true;

  const ids = clearRoleIds();
  return ids.some((id) => member.roles.cache.has(id));
}

export function clearConfirmPayload(channelId, userId) {
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`clear:ok:${userId}`)
      .setLabel('Löschen')
      .setStyle(ButtonStyle.Danger),
    new ButtonBuilder()
      .setCustomId(`clear:no:${userId}`)
      .setLabel('Abbrechen')
      .setStyle(ButtonStyle.Secondary),
  );

  return {
    content: `Alle Nachrichten in <#${channelId}> löschen?`,
    components: [row],
  };
}

async function deleteBatch(channel, messages, canBulk) {
  let deleted = 0;
  let failed = 0;

  const bulk = [];
  const single = [];

  for (const message of messages) {
    const recent = Date.now() - message.createdTimestamp < TWO_WEEKS;
    if (canBulk && !message.system && !message.pinned && recent) {
      bulk.push(message);
    } else {
      single.push(message);
    }
  }

  for (let index = 0; index < bulk.length; index += BULK_LIMIT) {
    const chunk = bulk.slice(index, index + BULK_LIMIT);
    const removed = await channel.bulkDelete(chunk, true).catch(() => null);
    deleted += removed?.size ?? 0;
    if (!removed) failed += chunk.length;
  }

  for (const message of single) {
    const ok = await message
      .delete()
      .then(() => true)
      .catch(() => false);
    if (ok) deleted += 1;
    else failed += 1;
  }

  return { deleted, failed };
}

export async function purgeChannel(channel, onProgress) {
  let deleted = 0;
  let failed = 0;
  const canBulk = typeof channel.bulkDelete === 'function';

  for (let sweep = 0; sweep < MAX_SWEEPS; sweep += 1) {
    let before = null;
    let sweepDeleted = 0;
    const seen = new Set();

    for (;;) {
      const batch = await channel.messages
        .fetch({ limit: BULK_LIMIT, ...(before ? { before } : {}) })
        .catch(() => null);

      if (!batch || batch.size === 0) break;

      const ordered = [...batch.values()].sort(
        (a, b) => b.createdTimestamp - a.createdTimestamp,
      );
      before = ordered[ordered.length - 1].id;

      const fresh = ordered.filter((message) => !seen.has(message.id));
      for (const message of fresh) seen.add(message.id);
      if (fresh.length === 0) break;

      const result = await deleteBatch(channel, fresh, canBulk);
      deleted += result.deleted;
      failed += result.failed;
      sweepDeleted += result.deleted;

      if (onProgress) await onProgress({ deleted, failed });
    }

    if (sweepDeleted === 0) break;
  }

  return { deleted, failed };
}

export async function handleClearButton(interaction) {
  const [, action, userId] = interaction.customId.split(':');

  if (action !== 'ok' && action !== 'no') return;

  if (interaction.user.id !== userId) {
    await interaction
      .reply({ content: 'Nicht deine Aktion.', flags: MessageFlags.Ephemeral })
      .catch(() => {});
    return;
  }

  if (action === 'no') {
    await interaction.update({ content: 'Abgebrochen.', components: [] });
    return;
  }

  if (!canClear(interaction.member)) {
    await interaction
      .reply({ content: 'Keine Berechtigung.', flags: MessageFlags.Ephemeral })
      .catch(() => {});
    return;
  }

  const channel = interaction.channel;
  const me = interaction.guild.members.me;
  const permissions = channel?.permissionsFor
    ? channel.permissionsFor(me)
    : null;

  if (
    !channel?.isTextBased() ||
    !me ||
    !permissions?.has([
      PermissionFlagsBits.ManageMessages,
      PermissionFlagsBits.ReadMessageHistory,
    ])
  ) {
    await interaction
      .reply({ content: 'Rechte fehlen.', flags: MessageFlags.Ephemeral })
      .catch(() => {});
    return;
  }

  await interaction.update({ content: 'Kanal wird geleert.', components: [] });

  let lastUpdate = Date.now();

  const result = await purgeChannel(channel, async ({ deleted }) => {
    if (Date.now() - lastUpdate < PROGRESS_MS) return;
    lastUpdate = Date.now();
    await interaction
      .editReply({ content: `Kanal wird geleert. ${deleted} gelöscht.` })
      .catch(() => {});
  }).catch((error) => {
    console.error('Clear:', error.message);
    return null;
  });

  if (!result) {
    await interaction
      .editReply({ content: 'Kanal nicht geleert.' })
      .catch(() => {});
    return;
  }

  const summary = result.failed
    ? `${result.deleted} Nachrichten gelöscht, ${result.failed} fehlgeschlagen.`
    : `${result.deleted} Nachrichten gelöscht.`;

  await interaction.editReply({ content: summary }).catch(() => {});

  await logMod(interaction.client, {
    kind: 'clear',
    action: 'Kanal geleert',
    moderatorId: interaction.user.id,
    channelId: channel.id,
    reason: summary,
  });
}
