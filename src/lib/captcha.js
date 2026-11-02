import { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle, MessageFlags } from 'discord.js';
import fs from 'node:fs';
import path from 'node:path';
import { rootDir } from '../config.js';
import * as store from './store.js';

const BANNER_PATH = path.join(rootDir, 'Media', 'verifizierung-banner.jpg');
const BANNER_NAME = 'verifizierung-banner.jpg';
const START_BUTTON_ID = 'captcha:start';
const TITLE_MARKER = 'Server-Verifizierung';

function captchaPayload() {
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(START_BUTTON_ID)
      .setLabel('Verifizierung starten 🚀')
      .setStyle(ButtonStyle.Primary),
  );

  const embed = new EmbedBuilder()
    .setColor(0x1e3a8a)
    .setTitle('<:verifizierung:1566507029835817111> Server-Verifizierung')
    .setDescription('Willkommen auf dem Server! Um sicherzustellen, dass du kein Bot bist, musst du eine kurze Verifizierung durchlaufen.\n\n**Was passiert jetzt?**\n1. Klicke auf den Button unten.\n2. Gib den generierten Code in das erscheinende Formular ein.\n3. Erhalte sofortigen Zugriff auf alle Kanäle.');

  const hasBanner = fs.existsSync(BANNER_PATH);
  if (hasBanner) embed.setImage(`attachment://${BANNER_NAME}`);

  return {
    embeds: [embed],
    components: [row],
    files: hasBanner ? [BANNER_PATH] : [],
    allowedMentions: { parse: [] },
  };
}

function isCaptchaMessage(message, botId) {
  if (message.author?.id !== botId) return false;

  const hasButton = message.components?.some((row) =>
    row.components?.some((component) => component.customId === START_BUTTON_ID),
  );
  const hasTitle = message.embeds?.some((embed) => (embed.title ?? '').includes(TITLE_MARKER));

  return Boolean(hasButton || hasTitle);
}

function isIntact(message, botId) {
  if (!isCaptchaMessage(message, botId)) return false;

  const row = message.components?.find((item) =>
    item.components?.some((component) => component.customId === START_BUTTON_ID),
  );
  if (!row) return false;

  const embed = message.embeds?.[0];
  if (!embed || !(embed.title ?? '').includes(TITLE_MARKER)) return false;
  if (!embed.description?.includes('Verifizierung')) return false;

  // Wenn ein Banner existiert, muss die Nachricht es auch anzeigen.
  if (fs.existsSync(BANNER_PATH)) {
    const hasBanner = message.attachments?.size > 0 ||
      Boolean(embed.image?.url?.includes(BANNER_NAME)) ||
      Boolean(embed.image?.url);
    if (!hasBanner) return false;
  }

  return true;
}

export async function sendCaptchaStart(channel) {
  const botId = channel.client.user.id;
  const payload = captchaPayload();

  const recent = await channel.messages.fetch({ limit: 100 }).catch(() => null);
  const captchaMessages = recent
    ? [...recent.values()].filter((message) => isCaptchaMessage(message, botId))
    : [];

  // Bestehende, intakte Nachricht: nichts tun. Keine Benachrichtigung.
  const intact = captchaMessages.find((message) => isIntact(message, botId));
  if (intact) {
    for (const duplicate of captchaMessages) {
      if (duplicate.id === intact.id) continue;
      await duplicate.delete().catch(() => {});
    }
    return { created: false, updated: false };
  }

  // Kaputte Nachricht vorhanden: reparieren, statt neu zu senden.
  if (captchaMessages.length > 0) {
    const [first, ...rest] = captchaMessages;
    const edited = await first
      .edit(payload)
      .then(() => true)
      .catch((error) => {
        console.error('Verifizierung, bearbeiten:', error.message);
        return false;
      });

    for (const extra of rest) {
      await extra.delete().catch(() => {});
    }

    if (edited) return { created: false, updated: true };
  }

  await channel.send(payload);
  return { created: true, updated: false };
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
