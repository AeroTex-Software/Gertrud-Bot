import {
  ActionRowBuilder,
  MessageFlags,
  ModalBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
} from 'discord.js';
import { logMod } from './modlog.js';
import { canManageRoles, resolveSelfRoles } from './roles.js';
import { closeTicket, openTicket } from './tickets.js';

export function roleMenuPayload(guild, member) {
  // check:allow-emoji – voruebergehend Unicode-Emojis.
  const content = [
    '🔔 Ping-Rollen',
    'Wähle, worüber du benachrichtigt werden möchtest. Erneutes Anklicken entfernt die Rolle wieder.',
    '',
    'Neuigkeiten · Giveaway · Umfragen',
  ].join('\n');
  const roles = resolveSelfRoles(guild);

  if (roles.length === 0) {
    return {
      content: [
        'Keine Ping-Rollen verfügbar.',
        '',
        'Die Rollen müssen auf dem Server existieren und **unter** der Bot-Rolle stehen.',
      ].join('\n'),
      components: [],
      allowedMentions: { parse: [] },
    };
  }

  const select = new StringSelectMenuBuilder()
    .setCustomId('gm:roles:select')
    .setPlaceholder('Ping-Rollen auswählen')
    .setMinValues(1)
    .setMaxValues(Math.min(roles.length, 25));

  for (const role of roles.slice(0, 25)) {
    select.addOptions({
      label: role.name.slice(0, 100),
      value: role.id,
      description: member.roles.cache.has(role.id) ? 'Aktiv – erneut wählen zum Entfernen' : 'Inaktiv – wählen zum Aktivieren',
    });
  }

  return {
    content,
    components: [new ActionRowBuilder().addComponents(select)],
    allowedMentions: { parse: [] },
  };
}

export async function handleRolesButton(interaction) {
  if (!canManageRoles(interaction.guild)) {
    await interaction.reply({
      content: 'Rollenverwaltung fehlt.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const member = await interaction.guild.members
    .fetch(interaction.user.id)
    .catch(() => null);

  if (!member) {
    await interaction.reply({
      content: 'Mitglied nicht gefunden.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  await interaction.reply({
    ...roleMenuPayload(interaction.guild, member),
    flags: MessageFlags.Ephemeral,
  });
}

export async function handleRoleSelect(interaction) {
  if (!canManageRoles(interaction.guild)) {
    await interaction.reply({
      content: 'Rollenverwaltung fehlt.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const guild = interaction.guild;
  const member = await guild.members
    .fetch(interaction.user.id)
    .catch(() => null);

  if (!member) {
    await interaction.reply({
      content: 'Mitglied nicht gefunden.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const roles = new Map(resolveSelfRoles(guild).map((role) => [role.id, role]));
  const changes = [];

  for (const roleId of interaction.values) {
    const role = roles.get(roleId);
    if (!role) continue;

    try {
      if (member.roles.cache.has(roleId)) {
        await member.roles.remove(role, 'Gemeindeamt');
        changes.push(`${role.name}: entnommen`);
      } else {
        await member.roles.add(role, 'Gemeindeamt');
        changes.push(`${role.name}: gegeben`);
      }
    } catch (error) {
      console.error('Rollen:', error.message);
      changes.push(`${role.name}: fehlgeschlagen`);
    }
  }

  const fresh =
    (await guild.members
      .fetch({ user: interaction.user.id, force: true })
      .catch(() => null)) ?? member;

  const payload = roleMenuPayload(guild, fresh);
  const summary = changes.length > 0 ? changes.join('\n') : 'Keine Änderung.';

  await interaction.update({
    ...payload,
    content: `${payload.content}\n\n${summary}`,
  });

  const applied = changes.filter((entry) => !entry.endsWith('fehlgeschlagen'));
  if (applied.length > 0) {
    await logMod(interaction.client, {
      kind: 'roles',
      action: 'Rollen aktualisiert',
      userId: interaction.user.id,
      reason: applied.join(', '),
    });
  }
}

export async function handleTicketButton(interaction) {
  const modal = new ModalBuilder()
    .setCustomId('gm:ticket:modal')
    .setTitle('Ticket')
    .addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('anliegen')
          .setLabel('Anliegen')
          .setStyle(TextInputStyle.Paragraph)
          .setMinLength(3)
          .setMaxLength(1000)
          .setRequired(true),
      ),
    );

  await interaction.showModal(modal);
}

export async function handleTicketModal(interaction) {
  const reason = interaction.fields.getTextInputValue('anliegen');
  await openTicket(interaction, reason);
}

export async function handleCloseButton(interaction) {
  await closeTicket(interaction);
}
