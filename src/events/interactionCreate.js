import { handleCaptchaInteraction } from '../lib/captcha.js';
import { ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder, StringSelectMenuBuilder } from 'discord.js';
import { openAppealTicket } from '../lib/tickets.js';
import { getUserActions } from '../lib/supabase.js';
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

        const actions = await getUserActions(interaction.user.id);
        
        if (actions.length === 0) {
          await interaction.reply({ 
            content: 'Wir konnten keine Moderationsaktionen für dich in der Datenbank finden. Bitte nutze `/einspruch` und beschreibe deinen Fall manuell.', 
            ephemeral: true 
          });
          return;
        }

        const selectMenu = new StringSelectMenuBuilder()
          .setCustomId('mod:appeal_select')
          .setPlaceholder('Wähle die Aktion aus, gegen die du Einspruch einlegst')
          .addOptions(
            actions.slice(0, 25).map((action, index) => ({
              label: `${action.action} - ${action.reason?.slice(0, 50) || 'Kein Grund'}`,
              description: `Datum: ${action.created_at?.split('T')[0] || 'Unbekannt'}`,
              value: `${index}`,
            }))
          );

        const row = new ActionRowBuilder().addComponents(selectMenu);

        await interaction.reply({ 
          content: 'Bitte wähle die Aktion aus, gegen die du Einspruch einlegen möchtest:', 
          components: [row], 
          ephemeral: true 
        });
        return;
      }
      await handleCaptchaInteraction(interaction);
    }

    if (interaction.isStringSelectMenu()) {
      if (interaction.customId === 'mod:appeal_select') {
        const selectedIndex = parseInt(interaction.values[0]);
        
        const actions = await getUserActions(interaction.user.id);
        const action = actions[selectedIndex];

        if (!action) {
          await interaction.reply({ content: 'Aktion nicht gefunden.', ephemeral: true });
          return;
        }

        const modal = new ModalBuilder()
          .setCustomId(`mod:appeal_modal:${selectedIndex}`)
          .setTitle('Einspruch einlegen');

        const reasonInput = new TextInputBuilder()
          .setCustomId('appeal_reason')
          .setLabel('Deine Begründung')
          .setPlaceholder('Warum war die Aktion unverhältnismäßig?')
          .setStyle(TextInputStyle.Paragraph)
          .setRequired(true);

        const row = new ActionRowBuilder().addComponents(reasonInput);
        modal.addComponents(row);

        await interaction.showModal(modal);
        return;
      }
    }

    if (interaction.isModalSubmit()) {
      if (interaction.customId.startsWith('mod:appeal_modal:')) {
        await interaction.deferReply({ ephemeral: true });
        
        const index = parseInt(interaction.customId.split(':')[2]);
        const actions = await getUserActions(interaction.user.id);
        const action = actions[index];
        
        const caseType = action ? action.action : 'Unbekannte Aktion';
        const reason = interaction.fields.getTextInputValue('appeal_reason');

        try {
          const channelId = await openAppealTicket(interaction, caseType, reason);
          await interaction.editReply({ 
            content: `Dein Einspruch wurde eingereicht. Das Team wird sich in <#${channelId}> bei dir melden.` 
          });
        } catch (error) {
          console.error('Einspruch-Modal Fehler:', error);
          const errorMessage = error.message.includes('nur innerhalb eines Servers') 
            ? 'Einspruch-Tickets können nur innerhalb eines Servers erstellt werden.'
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