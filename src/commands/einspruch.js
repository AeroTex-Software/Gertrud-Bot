import { SlashCommandBuilder, PermissionFlagsBits, MessageFlags } from 'discord.js';
import { openAppealTicket } from '../lib/tickets.js';

export default {
  data: new SlashCommandBuilder()
    .setName('einspruch')
    .setDescription('Einspruch gegen eine Moderationsmaßnahme einlegen')
    .addStringOption(option => 
      option.setName('fall')
        .setDescription('Welche Maßnahme (z.B. Timeout, Bann)?')
        .setRequired(true)
    )
    .addStringOption(option => 
      option.setName('nachricht')
        .setDescription('Deine Begründung')
        .setRequired(true)
    )
    .setDMPermission(true),

  async execute(interaction) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    
    const fall = interaction.options.getString('fall');
    const nachricht = interaction.options.getString('nachricht');

    try {
      const channelId = await openAppealTicket(interaction, fall, nachricht);
      await interaction.editReply({ 
        content: `Dein Einspruch wurde eingereicht. Das Team wird sich in <#${channelId}> bei dir melden.` 
      });
    } catch (error) {
      console.error('Einspruch-Ticket Fehler:', error);
      await interaction.editReply({ content: 'Ein Fehler ist beim Erstellen des Einspruchs aufgetreten.' });
    }
  },
};
