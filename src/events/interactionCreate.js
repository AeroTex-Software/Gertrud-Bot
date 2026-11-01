import { MessageFlags } from 'discord.js';
import { handleClearButton } from '../lib/clear.js';
import { commands } from '../lib/commands.js';
import {
  handleCloseButton,
  handleRoleSelect,
  handleRolesButton,
  handleTicketButton,
  handleTicketModal,
} from '../lib/gemeindeamt.js';

async function replyError(interaction) {
  if (!interaction.isRepliable()) return;

  if (interaction.deferred || interaction.replied) {
    await interaction.editReply({ content: 'Fehler.' }).catch(() => {});
  } else {
    await interaction
      .reply({ content: 'Fehler.', flags: MessageFlags.Ephemeral })
      .catch(() => {});
  }
}

export default async function interactionCreate(interaction) {
  try {
    if (!interaction.inGuild()) {
      if (interaction.isRepliable()) {
        await interaction
          .reply({ content: 'Nur im Server.', flags: MessageFlags.Ephemeral })
          .catch(() => {});
      }
      return;
    }

    if (interaction.isChatInputCommand()) {
      const command = commands.get(interaction.commandName);
      if (command) await command.execute(interaction);
      return;
    }

    if (interaction.isButton()) {
      if (interaction.customId === 'gm:roles') await handleRolesButton(interaction);
      else if (interaction.customId === 'gm:ticket') await handleTicketButton(interaction);
      else if (interaction.customId === 'ticket:close') await handleCloseButton(interaction);
      else if (interaction.customId.startsWith('clear:')) {
        await handleClearButton(interaction);
      }
      return;
    }

    if (interaction.isStringSelectMenu()) {
      if (interaction.customId === 'gm:roles:select') await handleRoleSelect(interaction);
      return;
    }

    if (interaction.isModalSubmit()) {
      if (interaction.customId === 'gm:ticket:modal') await handleTicketModal(interaction);
    }
  } catch (error) {
    console.error('Interaktion:', error);
    await replyError(interaction);
  }
}
