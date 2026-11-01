import { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle, MessageFlags } from 'discord.js';
import { channelId, config } from '../config.js';
import { logMod } from './modlog.js';
import * as store from './store.js';
import path from 'node:path';
import { rootDir } from '../config.js';
import { deleteBotMessages } from './cleanup.js';

const BANNER_PATH = path.join(rootDir, 'Media', 'verifizierung-banner.jpg');
const BANNER_NAME = 'verifizierung-banner.jpg';

export async function sendCaptchaStart(channel) {
  // Lösche alle alten Bot-Nachrichten im Kanal, um nur eine einzige, saubere Startnachricht zu haben.
  await deleteBotMessages(channel, channel.client.user.id);

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('captcha:start')
      .setLabel('Verifizierung starten 🚀')
      .setStyle(ButtonStyle.Primary),
  );

  const embed = new EmbedBuilder()
    .setColor(0x1e3a8a)
    .setTitle('<:verifizierung:1566507029835817111> Server-Verifizierung')
    .setDescription('Willkommen auf dem Server! Um sicherzustellen, dass du kein Bot bist, musst du eine kurze Verifizierung durchlaufen.\n\n**Was passiert jetzt?**\n1. Klicke auf den Button unten.\n2. Gib den generierten Code in das erscheinende Formular ein.\n3. Erhalte sofortigen Zugriff auf alle Kanäle.')
    .setImage(`attachment://${BANNER_NAME}`);

  await channel.send({
    embeds: [embed],
    components: [row],
    files: [BANNER_PATH],
  });
}

export async function captcha(message) {
  // Nicht mehr benötigt, da Modal genutzt wird.
}

export async function handleCaptchaInteraction(interaction) {
  const member = interaction.member;
  const VERIFIED_ROLE = '1566487805364801657';

  // Prüfen, ob der Nutzer bereits verifiziert ist
  if (member.roles.cache.has(VERIFIED_ROLE)) {
    await interaction.reply({
      content: 'Du bist bereits verifiziert! Du hast bereits Zugriff auf den Server.',
      flags: [MessageFlags.Ephemeral],
    });
    return;
  }

  if (interaction.customId === 'captcha:start') {
    const code = Math.floor(1000 + Math.random() * 9000).toString();
    
    store.set(`captcha_${member.id}`, {
      code,
      timestamp: Date.now(),
    });

    const startRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('captcha:open_modal')
        .setLabel('Code jetzt eingeben ✍️')
        .setStyle(ButtonStyle.Secondary),
    );

    await interaction.reply({
      content: `Dein Verifizierungscode ist: **${code}**\n\nBitte klicke auf den Button, um das Eingabefeld zu öffnen.`,
      components: [startRow],
      flags: [MessageFlags.Ephemeral],
    });
    return;
  }

  if (interaction.customId === 'captcha:open_modal') {
    const modal = new ModalBuilder()
      .setCustomId('captcha:modal')
      .setTitle('Sicherheitsprüfung');

    const codeInput = new TextInputBuilder()
      .setCustomId('captcha_code')
      .setLabel('Gib den Code hier ein:')
      .setStyle(TextInputStyle.Short)
      .setPlaceholder('XXXX')
      .setRequired(true);

    const row = new ActionRowBuilder().addComponents(codeInput);
    modal.addComponents(row);

    await interaction.showModal(modal);
    return;
  }
}

export async function verifyCaptchaCode(message) {
  return false;
}
