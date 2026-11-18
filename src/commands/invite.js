import { PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import { handleInviteCreate } from '../lib/invites.js';

export default {
  data: new SlashCommandBuilder()
    .setName('invite')
    .setDescription('Erstelle deinen persönlichen Einladungslink')
    .setDefaultMemberPermissions(PermissionFlagsBits.SendMessages)
    .setDMPermission(false),

  async execute(interaction) {
    await handleInviteCreate(interaction, interaction.guild);
  },
};
