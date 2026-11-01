import { MessageFlags, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import { syncPanel } from '../lib/panel.js';

export default {
  data: new SlashCommandBuilder()
    .setName('gemeindeamt')
    .setDescription('Gemeindeamt-Beitrag anlegen oder aktualisieren')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setDMPermission(false),

  async execute(interaction) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    try {
      const result = await syncPanel(interaction.client);
      await interaction.editReply({
        content: !result.changed
          ? 'Gemeindeamt unverändert.'
          : result.created
            ? 'Gemeindeamt angelegt.'
            : 'Gemeindeamt aktualisiert.',
      });
    } catch (error) {
      await interaction.editReply({ content: error.message });
    }
  },
};
