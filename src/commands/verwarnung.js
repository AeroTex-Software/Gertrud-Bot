import {
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from 'discord.js';
import { warnMember } from '../lib/automod.js';
import { isStaff } from '../lib/roles.js';

export default {
  data: new SlashCommandBuilder()
    .setName('verwarnung')
    .setDescription('Mitglied verwarnen')
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .setDMPermission(false)
    .addUserOption((option) =>
      option.setName('mitglied').setDescription('Mitglied').setRequired(true),
    )
    .addStringOption((option) =>
      option
        .setName('grund')
        .setDescription('Grund')
        .setRequired(true)
        .setMaxLength(500),
    ),

  async execute(interaction) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    if (!isStaff(interaction.member)) {
      await interaction.editReply({ content: 'Keine Berechtigung.' });
      return;
    }

    const user = interaction.options.getUser('mitglied', true);
    const reason = interaction.options.getString('grund', true);

    if (user.bot) {
      await interaction.editReply({ content: 'Kein Bot.' });
      return;
    }

    if (user.id === interaction.user.id) {
      await interaction.editReply({ content: 'Nicht selbst.' });
      return;
    }

    const member = await interaction.guild.members.fetch(user.id).catch(() => null);
    if (!member) {
      await interaction.editReply({ content: 'Mitglied nicht gefunden.' });
      return;
    }

    const result = await warnMember({ member, moderator: interaction.user, reason });
    await interaction.editReply({
      content: result.delivered
        ? 'Verwarnung gespeichert.'
        : 'Verwarnung gespeichert. Hinweis nicht zugestellt.',
    });
  },
};
