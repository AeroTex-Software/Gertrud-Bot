import {
  ActionRowBuilder,
  MessageFlags,
  ModalBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
} from 'discord.js';
import { handleCaptchaInteraction } from '../lib/captcha.js';
import { openAppealTicket } from '../lib/tickets.js';
import { getUserActions } from '../lib/supabase.js';
import {
  handleCloseButton,
  handleRoleSelect,
  handleRolesButton,
  handleTicketButton,
  handleTicketModal,
} from '../lib/gemeindeamt.js';
import {
  handleInviteCreate,
  handleInviteReplace,
  handleInviteStats,
} from '../lib/invites.js';
import * as store from '../lib/store.js';

export default async function interactionCreate(interaction) {
  try {
    if (interaction.isButton()) {
      switch (interaction.customId) {
        case 'gm:roles':
          await handleRolesButton(interaction);
          return;
        case 'gm:ticket':
          await handleTicketButton(interaction);
          return;
        case 'ticket:close':
          await handleCloseButton(interaction);
          return;
        case 'mod:appeal':
          await handleAppealButton(interaction);
          return;
        case 'invite:create':
          await handleInviteCreate(interaction, interaction.guild);
          return;
        case 'invite:replace':
          await handleInviteReplace(interaction, interaction.guild);
          return;
        case 'invite:stats':
          await handleInviteStats(interaction);
          return;
        default:
          break;
      }

      if (interaction.customId.startsWith('captcha:')) {
        await handleCaptchaInteraction(interaction);
      }
      return;
    }

    if (interaction.isStringSelectMenu()) {
      if (interaction.customId === 'gm:roles:select') {
        await handleRoleSelect(interaction);
        return;
      }

      if (interaction.customId === 'mod:appeal_select') {
        await handleAppealSelect(interaction);
        return;
      }
      return;
    }

    if (interaction.isModalSubmit()) {
      if (interaction.customId === 'gm:ticket:modal') {
        await handleTicketModal(interaction);
        return;
      }

      if (interaction.customId.startsWith('mod:appeal_modal:')) {
        await handleAppealModal(interaction);
        return;
      }

      if (interaction.customId === 'captcha:modal') {
        await handleCaptchaModal(interaction);
        return;
      }
    }
  } catch (error) {
    console.error('Interaction Error:', error);
    await safeErrorReply(interaction);
  }
}

async function safeErrorReply(interaction) {
  const payload = {
    content: 'Es ist ein Fehler aufgetreten. Bitte versuche es erneut.',
    flags: MessageFlags.Ephemeral,
  };

  try {
    if (interaction.deferred || interaction.replied) {
      await interaction.followUp(payload);
    } else {
      await interaction.reply(payload);
    }
  } catch {}
}

async function handleAppealButton(interaction) {
  const guild = interaction.guild ?? interaction.client?.guilds?.cache?.first() ?? null;
  if (!guild) {
    await interaction.reply({
      content: '❌ Einspruch-Tickets können nur innerhalb des Servers erstellt werden.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const actions = await getUserActions(interaction.user.id);

  if (actions.length === 0) {
    await interaction.reply({
      content:
        'Wir konnten keine Moderationsaktionen für dich in der Datenbank finden. Bitte nutze `/einspruch` und beschreibe deinen Fall manuell.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const selectMenu = new StringSelectMenuBuilder()
    .setCustomId('mod:appeal_select')
    .setPlaceholder('Wähle die Aktion aus, gegen die du Einspruch einlegst')
    .addOptions(
      actions.slice(0, 25).map((action, index) => ({
        label: `${action.action} - ${(action.reason ?? 'Kein Grund').slice(0, 50)}`.slice(0, 100),
        description: `Datum: ${action.created_at?.split('T')[0] || 'Unbekannt'}`,
        value: `${index}`,
      })),
    );

  await interaction.reply({
    content: 'Bitte wähle die Aktion aus, gegen die du Einspruch einlegen möchtest:',
    components: [new ActionRowBuilder().addComponents(selectMenu)],
    flags: MessageFlags.Ephemeral,
  });
}

async function handleAppealSelect(interaction) {
  const selectedIndex = Number.parseInt(interaction.values[0], 10);
  const actions = await getUserActions(interaction.user.id);
  const action = actions[selectedIndex];

  if (!action) {
    await interaction.reply({ content: 'Aktion nicht gefunden.', flags: MessageFlags.Ephemeral });
    return;
  }

  const modal = new ModalBuilder()
    .setCustomId(`mod:appeal_modal:${selectedIndex}`)
    .setTitle('Einspruch einlegen');

  const reasonInput = new TextInputBuilder()
    .setCustomId('appeal_reason')
    .setLabel('Deine Begründung')
    .setPlaceholder('Warum war die Aktion unverhältnismäßig?')
    .setStyle(TextInputStyle.Paragraph)
    .setRequired(true);

  modal.addComponents(new ActionRowBuilder().addComponents(reasonInput));
  await interaction.showModal(modal);
}

async function handleAppealModal(interaction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const index = Number.parseInt(interaction.customId.split(':')[2], 10);
  const actions = await getUserActions(interaction.user.id);
  const action = actions[index];

  const caseType = action ? action.action : 'Unbekannte Aktion';
  const reason = interaction.fields.getTextInputValue('appeal_reason');

  try {
    const channelId = await openAppealTicket(interaction, caseType, reason);
    await interaction.editReply({
      content: `✅ Dein Einspruch wurde eingereicht.\nDas Team meldet sich in <#${channelId}> bei dir.`,
    });
  } catch (error) {
    console.error('Einspruch-Modal Fehler:', error);
    const errorMessage = error.message.includes('nur innerhalb eines Servers')
      ? 'Einspruch-Tickets können nur innerhalb eines Servers erstellt werden.'
      : 'Ein Fehler ist beim Erstellen des Einspruchs aufgetreten.';
    await interaction.editReply({ content: errorMessage });
  }
}

async function handleCaptchaModal(interaction) {
  const member = interaction.member;
  const inputCode = interaction.fields.getTextInputValue('captcha_code').trim();
  const stored = store.get(`captcha_${member?.id}`);

  if (!stored || typeof stored !== 'object') {
    await interaction.reply({
      content: 'Deine Verifizierung ist abgelaufen. Bitte starte sie erneut.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  // Code ist 10 Minuten gültig.
  if (Date.now() - stored.timestamp > 10 * 60 * 1000) {
    store.set(`captcha_${member.id}`, null);
    await interaction.reply({
      content: 'Dein Code ist abgelaufen. Bitte starte die Verifizierung erneut.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (inputCode !== stored.code) {
    await interaction.reply({
      content: 'Falscher Code! Bitte versuche es erneut.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const UNVERIFIED_ROLE = '1566489787953586328';
  const VERIFIED_ROLE = '1566487805364801657';

  try {
    await member.roles.add(VERIFIED_ROLE, 'Verifizierung erfolgreich');
    if (member.roles.cache.has(UNVERIFIED_ROLE)) {
      await member.roles.remove(UNVERIFIED_ROLE, 'Verifizierung erfolgreich');
    }

    store.set(`captcha_${member.id}`, null);

    await interaction.reply({
      content: 'Verifizierung erfolgreich! Du hast nun Zugriff auf den Server.',
      flags: MessageFlags.Ephemeral,
    });
  } catch (error) {
    console.error('Captcha-Rollen Fehler:', error);
    await interaction.reply({
      content:
        'Fehler beim Zuweisen der Rollen. Bitte wende dich an das Team – die Bot-Rolle muss über der Verifiziert-Rolle stehen.',
      flags: MessageFlags.Ephemeral,
    });
  }
}
