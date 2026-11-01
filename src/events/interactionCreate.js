import { handleCaptchaInteraction } from '../lib/captcha.js';
import { ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder } from 'discord.js';
import { openAppealTicket } from '../lib/tickets.js';
import * as store from '../lib/store.js';

export default async function interactionCreate(interaction) {
  try {
    if (interaction.isButton()) {
      if (interaction.customId === 'mod:appeal') {
        if (!interaction.guild) {
          await interaction.reply({ 
            content: 'Einspruch-Tickets können nur innerhalb des Servers erstellt werden. Bitte nutze den Button dort oder schreibe uns direkt.', 
            ephemeral: true 
          });
          return;
        }

        const modal = new ModalBuilder()
          .setCustomId('mod:appeal_modal')
          .setTitle('Einspruch einlegen');

        const caseInput = new TextInputBuilder()
          .setCustomId('appeal_case')
          .setLabel('Auf was legst du Einspruch ein?')
          .setPlaceholder('z.B. Auszeit, Bann, Verwarnung...')
          .setStyle(TextInputStyle.Short)
          .setRequired(true);

        const reasonInput = new TextInputBuilder()
          .setCustomId('appeal_reason')
          .setLabel('Deine Begründung')
          .setPlaceholder('Warum war die Aktion unverhältnismäßig?')
          .setStyle(TextInputStyle.Paragraph)
          .setRequired(true);

        const firstRow = new ActionRowBuilder().addComponents(caseInput);
        const secondRow = new ActionRowBuilder().addComponents(reasonInput);

        modal.addComponents(firstRow, secondRow);

        await interaction.showModal(modal);
        return;
      }
      await handleCaptchaInteraction(interaction);
    }

    if (interaction.isModalSubmit()) {
      if (interaction.customId === 'mod:appeal_modal') {
        await interaction.deferReply({ ephemeral: true });
        
        const caseType = interaction.fields.getTextInputValue('appeal_case');
        const reason = interaction.fields.getTextInputValue('appeal_reason');

        try {
          const channelId = await openAppealTicket(interaction, caseType, reason);
          await interaction.editReply({ 
            content: `Dein Einspruch wurde eingereicht. Das Team wird sich in <#${channelId}> bei dir melden.` 
          });
        } catch (error) {
          console.error('Einspruch-Modal Fehler:', error);
          const errorMessage = error.message.includes('nur innerhalb eines Servers') 
            ? 'Einspruch-Tickets können nur innerhalb des Servers erstellt werden.'
            : 'Ein Fehler ist beim Erstellen des Einspruchs aufgetreten.';
          await interaction.editReply({ content: errorMessage });
        }
        return;
      }

      if (interaction.customId === 'captcha:modal') {
        const member = interaction.member;
        const inputCode = interaction.fields.getTextInputValue('captcha_code');
        const stored = store.get(`captcha_${member.id}`);

        if (stored && inputCode === stored.code) {
          const UNVERIFIED_ROLE = '1566489787953586328';
          const VERIFIED_ROLE = '1566487805364801657';

          try {
            await member.roles.add(VERIFIED_ROLE);
            await member.roles.remove(UNVERIFIED_ROLE);
            
            await interaction.reply({ 
              content: 'Verifizierung erfolgreich! Du hast nun Zugriff auf den Server.', 
              ephemeral: true 
            });
            store.set(`captcha_${member.id}`, null);
          } catch (error) {
            console.error('Captcha-Rollen Fehler:', error);
            await interaction.reply({ content: 'Fehler beim Zuweisen der Rollen.', ephemeral: true });
          }
        } else {
          await interaction.reply({ content: 'Falscher Code! Bitte versuche es erneut.', ephemeral: true });
        }
      }
    }
  } catch (error) {
    console.error('Interaction Error:', error);
  }
}
