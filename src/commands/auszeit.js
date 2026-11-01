import {
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from 'discord.js';
import { timeoutMember } from '../lib/automod.js';
import { isStaff } from '../lib/roles.js';

export default {
  data: new SlashCommandBuilder()
    .setName('auszeit')
    .setDescription('Mitglied eine Auszeit geben')
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .setDMPermission(false)
    .addUserOption((option) =>
      option.setName('mitglied').setDescription('Mitglied').setRequired(true),
    )
    .addIntegerOption((option) =>
      option
        .setName('minuten')
        .setDescription('Dauer in Minuten')
        .setRequired(true)
        .setMinValue(1)
        .setMaxValue(40320),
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
    const minutes = interaction.options.getInteger('minuten', true);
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

    if (!member.moderatable) {
      await interaction.editReply({ content: 'Auszeit nicht möglich.' });
      return;
    }

    try {
      await timeoutMember({ member, moderator: interaction.user, minutes, reason });
      await interaction.editReply({ content: 'Auszeit gesetzt.' });
    } catch (error) {
      console.error('Auszeit:', error.message);
      await interaction.editReply({ content: 'Auszeit nicht möglich.' });
    }
  },
};
