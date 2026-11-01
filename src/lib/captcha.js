import { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } from 'discord.js';
import { channelId, config } from '../config.js';
import { logMod } from './modlog.js';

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
  if (!message.content) return;
  
  // Einfaches Captcha-System: Der User muss ein bestimmtes Wort senden oder einen Button klicken.
  // Da hier kein komplexes Image-Captcha vorliegt, implementieren wir eine Button-Verifizierung.
  
  const member = message.member;
  if (!member) return;

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('captcha:verify')
      .setLabel('Ich bin kein Bot 🤖')
      .setStyle(ButtonStyle.Success),
  );

  const embed = new EmbedBuilder()
    .setColor(0x1e3a8a)
    .setTitle('Verifizierung')
    .setDescription('Bitte klicke auf den Button unten, um deinen Account zu verifizieren und Zugriff auf den Server zu erhalten.');

  await message.channel.send({
    embeds: [embed],
    components: [row],
  });
}

export async function handleCaptchaInteraction(interaction) {
  if (interaction.customId === 'captcha:start') {
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('captcha:verify')
        .setLabel('Ich bin kein Bot 🤖')
        .setStyle(ButtonStyle.Success),
    );

    const embed = new EmbedBuilder()
      .setColor(0x1e3a8a)
      .setTitle('Verifizierung')
      .setDescription('Bitte klicke auf den Button unten, um deinen Account zu verifizieren und Zugriff auf den Server zu erhalten.');

    await interaction.reply({
      embeds: [embed],
      components: [row],
      ephemeral: true,
    });
    return;
  }

  if (interaction.customId !== 'captcha:verify') return;

  const member = interaction.member;
  const UNVERIFIED_ROLE = '1566489787953586328';
  const VERIFIED_ROLE = '1566487805364801657';

  try {
    await member.roles.add(VERIFIED_ROLE);
    await member.roles.remove(UNVERIFIED_ROLE);
    
    await interaction.reply({ 
      content: 'Verifizierung erfolgreich! Du hast nun Zugriff auf den Server.', 
      ephemeral: true 
    });
  } catch (error) {
    console.error('Captcha-Verifizierung Fehler:', error);
    await interaction.reply({ 
      content: 'Ein Fehler ist aufgetreten. Bitte wende dich an das Team.', 
      ephemeral: true 
    });
  }
}
