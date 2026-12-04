import fs from 'node:fs/promises';
import path from 'node:path';
import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  MessageFlags,
  OverwriteType,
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

function ticketCategoryId() {
  return channelId('ticketCategory');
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

/** Gespeicherten Ticket-Datensatz zu einem Kanal liefern (oder null). */
export function getTicketRecord(channelId) {
  return getTicket(channelId);
}

/** Alle gespeicherten Ticket-Datensätze (channelId -> Datensatz). */
export function listTicketRecords() {
  return getTickets();
}

/**
 * Legt einen Ticket-Kanal samt Intro-Nachricht an und speichert den Datensatz.
 * Wird sowohl vom Slash-Command als auch vom WebUI genutzt.
 */
export async function createTicketChannel(guild, user, reason, { sendIntro = true } = {}) {
  const cleanReason = truncate(String(reason ?? '').trim() || 'Kein Text.', 1000);

  const categoryId = ticketCategoryId();
  const category = categoryId
    ? await guild.channels.fetch(categoryId).catch(() => null)
    : null;

  if (!category || category.type !== ChannelType.GuildCategory) {
    throw new Error('Ticket-Kategorie nicht gefunden.');
  }

  const me = guild.members.me ?? (await guild.members.fetchMe().catch(() => null));
  const permissions = me ? category.permissionsFor(me) : null;
  if (
    !me ||
    !permissions?.has(PermissionFlagsBits.ManageChannels) ||
    !permissions?.has(PermissionFlagsBits.ManageRoles)
  ) {
    throw new Error('Ticket kann nicht erstellt werden.');
  }

  const roleIds = staffRoleIds(guild);
  const teamRole = roleIds[0];
  const overwrites = [
    {
      id: guild.roles.everyone.id,
      type: OverwriteType.Role,
      deny: [PermissionFlagsBits.ViewChannel],
    },
    {
      id: user.id,
      type: OverwriteType.Member,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.ReadMessageHistory,
        PermissionFlagsBits.AttachFiles,
      ],
    },
    {
      id: me.id,
      type: OverwriteType.Member,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.ReadMessageHistory,
        PermissionFlagsBits.AttachFiles,
        PermissionFlagsBits.ManageMessages,
        PermissionFlagsBits.ManageChannels,
      ],
    },
  ];

  for (const roleId of roleIds) {
    if (roleId === guild.roles.everyone.id) continue;
    overwrites.push({
      id: roleId,
      type: OverwriteType.Role,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.ReadMessageHistory,
        PermissionFlagsBits.AttachFiles,
        PermissionFlagsBits.ManageMessages,
      ],
    });
  }

  let ticketChannel;
  try {
    ticketChannel = await guild.channels.create({
      name: `ticket-${threadSlug(user.username)}`,
      type: ChannelType.GuildText,
      parent: category.id,
      topic: truncate(`Ticket von ${user.tag ?? user.username}`, 1024),
      permissionOverwrites: overwrites,
      reason: truncate(`Ticket von ${user.tag ?? user.username}`, 500),
    });
  } catch (error) {
    console.error('Ticket, erstellen:', error.message);
    throw new Error('Ticket kann nicht erstellt werden.');
  }

  let intro = null;
  if (sendIntro) {
    const closeRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('ticket:close')
        .setLabel('Schließen')
        .setStyle(ButtonStyle.Secondary),
    );

    const lines = [
      `🎫 Ticket von <@${user.id}>`,
      '',
      '**Anliegen**',
      ...cleanReason.split('\n').map((line) => `> ${line}`),
    ];
    if (teamRole) lines.push('', `<@&${teamRole}>`);

    try {
      intro = await ticketChannel.send({
        content: lines.join('\n'),
        components: [closeRow],
        allowedMentions: {
          users: [user.id],
          roles: teamRole ? [teamRole] : [],
        },
      });
    } catch (error) {
      console.error('Ticket, Nachricht:', error.message);
      await ticketChannel.delete().catch(() => {});
      throw new Error('Ticket kann nicht erstellt werden.');
    }
  }

  const tickets = getTickets();
  tickets[ticketChannel.id] = {
    guildId: guild.id,
    userId: user.id,
    openedAt: Date.now(),
    status: 'open',
    reason: cleanReason,
    introId: intro?.id ?? null,
  };
  saveTickets(tickets);

  await logMod(guild.client, {
    kind: 'ticket',
    action: 'Ticket geöffnet',
    userId: user.id,
    channelId: ticketChannel.id,
    reason: cleanReason,
  }).catch(() => {});

  return ticketChannel;
}

export async function openTicket(interaction, reason) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const guild = interaction.guild;
  const user = interaction.user;
  const cleanReason = truncate(reason.trim() || 'Kein Text.', 1000);

  const existingId = findOpenTicket(guild.id, user.id);
  if (existingId) {
    const existing = await guild.channels.fetch(existingId).catch(() => null);
    const usable =
      existing &&
      existing.type === ChannelType.GuildText &&
      existing.parentId === ticketCategoryId();

    if (usable) {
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

  let channel;
  try {
    channel = await createTicketChannel(guild, user, cleanReason);
  } catch (error) {
    await interaction.editReply({ content: error.message });
    return;
  }

  await interaction.editReply({ content: `Ticket: <#${channel.id}>` });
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
    `Geschlossen von: ${closedBy?.tag ?? closedBy?.username ?? 'unbekannt'} (${closedBy?.id ?? '—'})`,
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
  const channel = interaction.channel;
  if (!channel || channel.type !== ChannelType.GuildText) {
    await interaction.reply({
      content: 'Kein Ticket.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  
  const ticket = getTicket(channel.id);
  const staff = isStaff(interaction.member);
  const owner = ticket?.userId === interaction.user.id;
  const knownTicket =
    Boolean(ticket) ||
    (channel.name.toLowerCase().startsWith('ticket-') &&
      channel.parentId === ticketCategoryId());
  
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

  const result = await closeTicketChannel(channel, interaction.user);

  await interaction.editReply({ content: 'Ticket geschlossen.' });

  if (!result.deleted) {
    await interaction
      .followUp({
        content: 'Ticket geschlossen, Kanal konnte nicht gelöscht werden.',
        flags: MessageFlags.Ephemeral,
      })
      .catch(() => {});
  }
}

/** Schließt ein Ticket: Protokoll schreiben, loggen, Kanal löschen bzw. umbenennen. */
export async function closeTicketChannel(channel, closedBy) {
  const ticket = getTicket(channel.id);
  const messages = await collectMessages(channel);
  const transcript = buildTranscript(channel, messages, ticket, closedBy);
  
  const dir = path.join(dataDir, 'transcripts');
  const filePath = path.join(dir, `ticket-${channel.id}.txt`);
  await fs.mkdir(dir, { recursive: true });
  
  let file = null;
  try {
    await fs.writeFile(filePath, transcript, 'utf8');
    file = new AttachmentBuilder(filePath, { name: path.basename(filePath) });
  } catch (error) {
    console.error('Ticket, Protokoll:', error.message);
  }
  
  await logMod(channel.client, {
    kind: 'ticket',
    action: 'Ticket geschlossen',
    userId: ticket?.userId,
    moderatorId: closedBy?.id,
    channelId: channel.id,
    reason: ticket?.reason,
    extra: [{ name: 'Nachrichten', value: String(messages.length), inline: true }],
    files: file ? [file] : [],
  }).catch(() => {});
  
  const tickets = getTickets();
  if (tickets[channel.id]) {
    tickets[channel.id].status = 'closed';
    tickets[channel.id].closedAt = Date.now();
    tickets[channel.id].closedBy = closedBy?.id ?? null;
    saveTickets(tickets);
  }
  
  await channel
    .send({ content: 'Ticket geschlossen.', allowedMentions: { parse: [] } })
    .catch(() => {});
  
  if (ticket?.userId) {
    await channel.permissionOverwrites.delete(ticket.userId).catch(() => {});
  }
  
  const deleted = await channel
    .delete('Ticket geschlossen')
    .then(() => true)
    .catch((error) => {
      console.error('Ticket, löschen:', error.message);
      return false;
    });
  
  if (!deleted) {
    await channel.setName(`closed-${channel.name}`.slice(0, 100)).catch(() => {});
  }
  
  return { deleted, messages: messages.length };
}

export async function openAppealTicket(interaction, caseType, message) {
  const guild = interaction.guild ?? interaction.client?.guilds?.cache?.first() ?? null;
  if (!guild) {
    throw new Error('Einspruch-Tickets können nur innerhalb eines Servers erstellt werden.');
  }
  const user = interaction.user;
  const cleanReason = truncate(`Einspruch gegen ${caseType}\n\n${message}`, 1000);

  const categoryId = ticketCategoryId();
  const category = categoryId
    ? await guild.channels.fetch(categoryId).catch(() => null)
    : null;

  if (!category || category.type !== ChannelType.GuildCategory) {
    throw new Error('Ticket-Kategorie nicht gefunden.');
  }

  const me = guild.members.me ?? (await guild.members.fetchMe().catch(() => null));
  const roleIds = staffRoleIds(guild);
  const teamRole = roleIds[0];

  const overwrites = [
    { id: guild.roles.everyone.id, type: OverwriteType.Role, deny: [PermissionFlagsBits.ViewChannel] },
    { id: user.id, type: OverwriteType.Member, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] },
    { id: me.id, type: OverwriteType.Member, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ManageMessages, PermissionFlagsBits.ManageChannels] },
  ];

  for (const roleId of roleIds) {
    if (roleId === guild.roles.everyone.id) continue;
    overwrites.push({ id: roleId, type: OverwriteType.Role, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory], });
  }

  const ticketChannel = await guild.channels.create({
    name: `einspruch-${threadSlug(user.username)}`,
    type: ChannelType.GuildText,
    parent: category.id,
    permissionOverwrites: overwrites,
    reason: 'Einspruch-Ticket',
  });

  const closeRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('ticket:close').setLabel('Schließen').setStyle(ButtonStyle.Secondary),
  );

  const appealEmbed = new EmbedBuilder()
    .setColor(0xff5a4e)
    .setTitle('⚖️ Neuer Einspruch')
    .setDescription(`Einspruch von <@${user.id}>`)
    .addFields(
      { name: 'Fall', value: caseType, inline: true },
      { name: 'Begründung', value: message, inline: false },
    )
    .setFooter({ text: 'Aerotex Moderation · Einspruch' })
    .setTimestamp();

  await ticketChannel.send({
    content: teamRole ? `<@&${teamRole}>` : null,
    embeds: [appealEmbed],
    components: [closeRow],
    allowedMentions: {
      users: [user.id],
      roles: teamRole ? [teamRole] : [],
    },
  });

  return ticketChannel.id;
}
