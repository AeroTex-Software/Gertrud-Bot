import fs from 'node:fs/promises';
import path from 'node:path';
import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  MessageFlags,
  PermissionFlagsBits,
} from 'discord.js';
import { channelId, config, dataDir } from '../config.js';
import { logMod } from './modlog.js';
import { isStaff, staffRoleIds } from './roles.js';
import * as store from './store.js';
import { threadSlug, truncate } from './text.js';

function getTickets() {
  return store.get('tickets', {});
}

function saveTickets(tickets) {
  store.set('tickets', tickets);
}

function ticketChannelId() {
  return channelId('tickets') ?? channelId('gemeindeamt');
}

function findOpenTicket(guildId, userId) {
  const tickets = getTickets();
  for (const [threadId, ticket] of Object.entries(tickets)) {
    if (ticket.guildId === guildId && ticket.userId === userId && ticket.status === 'open') {
      return threadId;
    }
  }
  return null;
}

function getTicket(threadId) {
  return getTickets()[threadId] ?? null;
}

export async function openTicket(interaction, reason) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const guild = interaction.guild;
  const user = interaction.user;
  const cleanReason = truncate(reason.trim() || 'Kein Text.', 1000);

  const existingId = findOpenTicket(guild.id, user.id);
  if (existingId) {
    const existing = await guild.channels.fetch(existingId).catch(() => null);
    if (existing && !existing.archived) {
      await interaction.editReply({ content: `Offenes Ticket: <#${existing.id}>` });
      return;
    }

    const tickets = getTickets();
    if (tickets[existingId]) {
      tickets[existingId].status = 'closed';
      tickets[existingId].closedAt = Date.now();
      saveTickets(tickets);
    }
  }

  const parentId = ticketChannelId();
  const parent = await guild.channels.fetch(parentId).catch(() => null);
  if (!parent || typeof parent.threads?.create !== 'function') {
    await interaction.editReply({ content: 'Ticket-Kanal nicht gefunden.' });
    return;
  }

  const me = guild.members.me ?? (await guild.members.fetchMe().catch(() => null));
  const permissions = me ? parent.permissionsFor(me) : null;
  if (!permissions?.has(PermissionFlagsBits.CreatePrivateThreads)) {
    await interaction.editReply({ content: 'Ticket kann nicht erstellt werden.' });
    return;
  }

  let thread;
  try {
    thread = await parent.threads.create({
      name: `ticket-${threadSlug(user.username)}`,
      type: ChannelType.PrivateThread,
      invitable: false,
      autoArchiveDuration: 1440,
      reason: truncate(`Ticket von ${user.tag}`, 500),
    });
  } catch (error) {
    console.error('Ticket, erstellen:', error.message);
    await interaction.editReply({ content: 'Ticket kann nicht erstellt werden.' });
    return;
  }

  await thread.members.add(user.id).catch(() => {});

  const roleIds = staffRoleIds(guild);
  const staffMemberIds = new Set([guild.ownerId]);

  for (const roleId of roleIds) {
    const role = guild.roles.cache.get(roleId);
    if (!role) continue;
    for (const member of role.members.values()) staffMemberIds.add(member.id);
  }

  for (const id of [...staffMemberIds].slice(0, 50)) {
    if (id === user.id) continue;
    await thread.members.add(id).catch(() => {});
  }

  const closeRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('ticket:close')
      .setLabel('Schließen')
      .setStyle(ButtonStyle.Secondary),
  );

  const pingRole = config.tickets?.pingStaff ? roleIds[0] : null;
  const lines = [
    `[icon: inbox] Ticket von <@${user.id}>`,
    '',
    '**Anliegen**',
    ...cleanReason.split('\n').map((line) => `> ${line}`),
  ];
  if (pingRole) lines.push('', `<@&${pingRole}>`);

  let intro;
  try {
    intro = await thread.send({
      content: lines.join('\n'),
      components: [closeRow],
      allowedMentions: {
        users: [user.id],
        roles: pingRole ? [pingRole] : [],
      },
    });
  } catch (error) {
    console.error('Ticket, Nachricht:', error.message);
    await thread.setArchived(true).catch(() => {});
    await interaction.editReply({ content: 'Ticket kann nicht erstellt werden.' });
    return;
  }

  const tickets = getTickets();
  tickets[thread.id] = {
    guildId: guild.id,
    userId: user.id,
    openedAt: Date.now(),
    status: 'open',
    reason: cleanReason,
    introId: intro.id,
  };
  saveTickets(tickets);

  await logMod(interaction.client, {
    kind: 'ticket',
    action: 'Ticket geöffnet',
    userId: user.id,
    channelId: thread.id,
    reason: cleanReason,
  });

  await interaction.editReply({ content: `Ticket: <#${thread.id}>` });
}

async function collectMessages(thread) {
  const limit = Math.min(
    Math.max(Number(config.tickets?.transcriptLimit) || 500, 1),
    1000,
  );
  const messages = [];
  let before = null;

  while (messages.length < limit) {
    const batch = await thread.messages
      .fetch({
        limit: Math.min(100, limit - messages.length),
        ...(before ? { before } : {}),
      })
      .catch(() => null);

    if (!batch || batch.size === 0) break;
    messages.push(...batch.values());
    before = batch.last()?.id ?? null;
    if (batch.size < 100) break;
  }

  return messages.reverse();
}

function buildTranscript(thread, messages, ticket, closedBy) {
  const lines = [
    'Aerotex',
    `Ticket: ${thread.name}`,
    `Nutzer: ${ticket?.userId ?? 'unbekannt'}`,
    `Geschlossen von: ${closedBy.tag} (${closedBy.id})`,
    `Zeit: ${new Date().toISOString()}`,
    '',
  ];

  for (const message of messages) {
    const body = [message.content || ''];
    for (const attachment of message.attachments.values()) body.push(attachment.url);
    if (message.embeds.length > 0) body.push('[Embed]');

    lines.push(
      `[${message.createdAt.toISOString()}] ${message.author.tag} (${message.author.id}): ${body
        .filter(Boolean)
        .join(' ')}`,
    );
  }

  return lines.join('\n');
}

export async function closeTicket(interaction) {
  const thread = interaction.channel;
  if (!thread?.isThread()) {
    await interaction.reply({
      content: 'Kein Ticket.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const ticket = getTicket(thread.id);
  const staff = isStaff(interaction.member);
  const owner = ticket?.userId === interaction.user.id;
  const knownTicket =
    Boolean(ticket) ||
    (thread.name.toLowerCase().startsWith('ticket-') && thread.parentId === ticketChannelId());

  if (!knownTicket) {
    await interaction.reply({
      content: 'Kein Ticket.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (!staff && !owner) {
    await interaction.reply({
      content: 'Keine Berechtigung.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (ticket?.status === 'closed') {
    await interaction.reply({
      content: 'Ticket ist geschlossen.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const messages = await collectMessages(thread);
  const transcript = buildTranscript(thread, messages, ticket, interaction.user);

  const dir = path.join(dataDir, 'transcripts');
  const filePath = path.join(dir, `ticket-${thread.id}.txt`);
  await fs.mkdir(dir, { recursive: true });

  let file = null;
  try {
    await fs.writeFile(filePath, transcript, 'utf8');
    file = new AttachmentBuilder(filePath, { name: path.basename(filePath) });
  } catch (error) {
    console.error('Ticket, Protokoll:', error.message);
  }

  await logMod(interaction.client, {
    kind: 'ticket',
    action: 'Ticket geschlossen',
    userId: ticket?.userId,
    moderatorId: interaction.user.id,
    channelId: thread.id,
    reason: ticket?.reason,
    extra: [{ name: 'Nachrichten', value: String(messages.length), inline: true }],
    files: file ? [file] : [],
  });

  const tickets = getTickets();
  if (tickets[thread.id]) {
    tickets[thread.id].status = 'closed';
    tickets[thread.id].closedAt = Date.now();
    tickets[thread.id].closedBy = interaction.user.id;
    saveTickets(tickets);
  }

  await thread
    .send({ content: 'Ticket geschlossen.', allowedMentions: { parse: [] } })
    .catch(() => {});

  if (ticket?.userId) {
    await thread.members.remove(ticket.userId).catch(() => {});
  }

  await thread.setLocked(true).catch(() => {});
  const archived = await thread
    .setArchived(true)
    .then(() => true)
    .catch((error) => {
      console.error('Ticket, archivieren:', error.message);
      return false;
    });

  if (archived) {
    await interaction.editReply({ content: 'Ticket geschlossen.' });
  } else {
    await interaction.editReply({ content: 'Ticket konnte nicht archiviert werden.' });
  }
}
