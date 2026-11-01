import { SlashCommandBuilder, PermissionFlagsBits, MessageFlags } from 'discord.js';
import { openAppealTicket } from '../lib/tickets.js';

export default {
  data: new SlashCommandBuilder()
    .setName('einspruch')
    .setDescription('Einspruch gegen eine Moderationsmaßnahme einlegen')
    .addStringOption({
      name: 'fall',
      description: 'Welche Maßnahme (z.B. Timeout, Bann)?',
      required: true,
    })
    .addStringOption({
      name: 'nachricht',
      description: 'Deine Begründung',
      required: true,
    }),

  async execute(interaction) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    
    const interaction = interaction.interaction;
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
