import { MessageFlags, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import { syncRules } from '../lib/rules.js';

export default {
  data: new SlashCommandBuilder()
    .setName('regeln')
    .setDescription('Regeln aus messages/Regeln.md neu einlesen')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setDMPermission(false),

  async execute(interaction) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const result = await syncRules(interaction.client);

    if (result.error) {
      await interaction.editReply({ content: result.error });
      return;
    }

    await interaction.editReply({
      content: `Neu: ${result.created}. Geändert: ${result.updated}. Entfernt: ${result.removed}.`,
    });
  },
};
