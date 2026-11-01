import { MessageFlags, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import { canClear, clearConfirmPayload } from '../lib/clear.js';

export default {
  data: new SlashCommandBuilder()
    .setName('clear')
    .setDescription('Alle Nachrichten in diesem Kanal löschen')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
    .setDMPermission(false),

  async execute(interaction) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    if (!canClear(interaction.member)) {
      await interaction.editReply({ content: 'Keine Berechtigung.' });
      return;
    }

    const channel = interaction.channel;

    if (!channel?.isTextBased()) {
      await interaction.editReply({ content: 'Kein Textkanal.' });
      return;
    }

    const me = interaction.guild.members.me;
    const permissions = channel.permissionsFor
      ? channel.permissionsFor(me)
      : null;

    if (
      !me ||
      !permissions?.has([
        PermissionFlagsBits.ManageMessages,
        PermissionFlagsBits.ReadMessageHistory,
      ])
    ) {
      await interaction.editReply({ content: 'Rechte fehlen.' });
      return;
    }

    await interaction.editReply(clearConfirmPayload(channel.id, interaction.user.id));
  },
};
