import { handleCaptchaInteraction } from '../lib/captcha.js';

export default async function interactionCreate(interaction) {
  try {
    if (!interaction.isButton()) return;
    await handleCaptchaInteraction(interaction);
  } catch (error) {
    console.error('Interaction Error:', error);
  }
}
