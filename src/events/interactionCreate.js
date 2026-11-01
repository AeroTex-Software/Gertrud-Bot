import { handleCaptchaInteraction } from '../lib/captcha.js';
import * as store from '../lib/store.js';

export default async function interactionCreate(interaction) {
  try {
    if (interaction.isButton()) {
      if (interaction.customId === 'mod:appeal') {
        await interaction.reply({ 
          content: 'Um einen Einspruch einzulegen, nutze bitte den Befehl `/einspruch`. Dort kannst du angeben, um welche Maßnahme es geht und deine Begründung schreiben.', 
          ephemeral: true 
        });
        return;
      }
      await handleCaptchaInteraction(interaction);
    }

    if (interaction.isModalSubmit()) {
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
