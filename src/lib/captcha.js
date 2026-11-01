import { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } from 'discord.js';
import { channelId, config } from '../config.js';
import { logMod } from './modlog.js';
import * as store from './store.js';

export async function sendCaptchaStart(channel) {
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('captcha:start')
      .setLabel('Verifizierung starten 🚀')
      .setStyle(ButtonStyle.Primary),
  );

  const embed = new EmbedBuilder()
    .setColor(0x1e3a8a)
    .setTitle('Willkommen beim Verifizierungsprozess')
    .setDescription('Um Zugriff auf den Server zu erhalten, musst du beweisen, dass du kein Bot bist.\n\nKlicke auf den Button unten, um mit der Verifizierung zu beginnen.');

  await channel.send({
    embeds: [embed],
    components: [row],
  });
}

export async function captcha(message) {
  const member = message.member;
  if (!member) return;

  // Generiere eine zufällige Zahl zwischen 1000 und 9999
  const code = Math.floor(1000 + Math.random() * 9000).toString();
  
  // Speichere den Code im Store für diesen User
  store.set(`captcha_${member.id}`, {
    code,
    timestamp: Date.now(),
  });

  const embed = new EmbedBuilder()
    .setColor(0x1e3a8a)
    .setTitle('Captcha Verifizierung')
    .setDescription(`Bitte schreibe die folgende Zahl in den Chat, um dich zu verifizieren:\n\n**${code}**\n\n(Diese Nachricht wird gelöscht)`);

  await message.channel.send({
    embeds: [embed],
  });

  // Lösche die ursprüngliche Nachricht des Users
  await message.delete().catch(() => {});
}

export async function handleCaptchaInteraction(interaction) {
  if (interaction.customId === 'captcha:start') {
    const member = interaction.member;
    const code = Math.floor(1000 + Math.random() * 9000).toString();
    
    store.set(`captcha_${member.id}`, {
      code,
      timestamp: Date.now(),
    });

    const embed = new EmbedBuilder()
      .setColor(0x1e3a8a)
      .setTitle('Captcha Verifizierung')
      .setDescription(`Bitte schreibe die folgende Zahl als Nachricht in den Kanal, um dich zu verifizieren:\n\n**${code}**`);

    await interaction.reply({
      embeds: [embed],
      ephemeral: true,
    });
    return;
  }

  // Die eigentliche Verifizierung erfolgt nun in messageCreate über verifyCaptchaCode
}

export async function verifyCaptchaCode(message) {
  const member = message.member;
  if (!member) return false;

  const stored = store.get(`captcha_${member.id}`);
  if (!stored) return false;

  // Code prüfen
  if (message.content === stored.code) {
    const UNVERIFIED_ROLE = '1566489787953586328';
    const VERIFIED_ROLE = '1566487805364801657';

    try {
      await member.roles.add(VERIFIED_ROLE);
      await member.roles.remove(UNVERIFIED_ROLE);
      
      await message.reply({ 
        content: 'Verifizierung erfolgreich! Du hast nun Zugriff auf den Server.', 
      });
      
      store.set(`captcha_${member.id}`, null); // Code löschen
      return true;
    } catch (error) {
      console.error('Captcha-Rollen Fehler:', error);
    }
  }
  
  return false;
}
