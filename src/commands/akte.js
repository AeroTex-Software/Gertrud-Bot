import {
  EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from 'discord.js';
import { getStrikes, getWarnings } from '../lib/automod.js';
import { isStaff } from '../lib/roles.js';
import { truncate } from '../lib/text.js';

function timestamp(value) {
  return `<t:${Math.floor(value / 1000)}:f>`;
}

export default {
  data: new SlashCommandBuilder()
    .setName('akte')
    .setDescription('Verwahrungen und Verwarnungen anzeigen')
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .setDMPermission(false)
    .addUserOption((option) =>
      option.setName('mitglied').setDescription('Mitglied').setRequired(true),
    ),

  async execute(interaction) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    if (!isStaff(interaction.member)) {
      await interaction.editReply({ content: 'Keine Berechtigung.' });
      return;
    }

    const user = interaction.options.getUser('mitglied', true);
    const strikes = getStrikes(interaction.guild.id, user.id);
    const warnings = getWarnings(interaction.guild.id, user.id).slice(-5).reverse();

    const strikeText =
      strikes.length > 0
        ? strikes.map((value) => timestamp(value)).join('\n')
        : 'keine';

    const warningText =
      warnings.length > 0
        ? warnings
            .map((warning) => {
              const reason = String(warning.reason ?? '').replace(/\s+/g, ' ');
              return `${timestamp(warning.at)} ${truncate(reason, 120)}`;
            })
            .join('\n')
        : 'keine';

    const embed = new EmbedBuilder()
      .setColor(0x334155)
      .setTitle('Akte')
      .setDescription(`<@${user.id}>`)
      .addFields(
        {
          name: 'Verwahrungen',
          value: truncate(strikeText, 1024),
          inline: true,
        },
        {
          name: 'Verwarnungen',
          value: truncate(warningText, 1024),
          inline: true,
        },
      )
      .setFooter({ text: '[icon: folder] Aerotex' });

    await interaction.editReply({
      embeds: [embed],
      allowedMentions: { parse: [] },
    });
  },
};
