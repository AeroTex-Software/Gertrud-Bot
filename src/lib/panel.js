import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
} from 'discord.js';
import { channelId, messagesDir, rootDir } from '../config.js';
import * as store from './store.js';
import { truncate } from './text.js';
import { deleteBotMessages } from './cleanup.js';

// check:allow-emoji
// Voruebergehend Unicode-Emojis. Spaeter koennen hier Server-Emojis stehen.
const EMOJI = {
  gemeindeamt: '1566507029835817111',
  rollen: '1566507026828230818',
  ticket: '1566507028388520131',
  regeln: '1566507025435861074',
};

const COLOR = 0x1e3a8a;
const BANNER_NAME = 'gemeindeamt-banner.jpg';
const BANNER_PATH = path.join(rootDir, 'Media', BANNER_NAME);
const PANEL_FILE = path.join(messagesDir, 'Gemeindeamt.md');

const DEFAULT_TEXT = [
  `<:verifizierung:1566507029835817111> **Willkommen im Gemeindeamt**`,
  'Hier bekommst du deine Rollen und erreichst das Team direkt.',
  '',
  `<:rolle:1566507026828230818> **Rollen**`,
  'Wähle deine Rollen selbst aus. Erneutes Anklicken entfernt sie wieder.',
  '',
  `<:ticket:1566507028388520131> **Ticket**`,
  'Schildere dein Anliegen. Es entsteht ein eigener privater Kanal mit dem Team.',
  '',
  `<:regeln:1566507025435861074> **Regeln**`,
  'Bitte lies sie dir vor deinem ersten Beitrag durch.',
].join('\n');

function panelText() {
  try {
    const raw = fs.readFileSync(PANEL_FILE, 'utf8').trim();
    if (raw) return truncate(raw, 3900);
  } catch {
    // Datei fehlt: Standardtext verwenden.
  }

  return DEFAULT_TEXT;
}

function bannerAttachment() {
  return fs.existsSync(BANNER_PATH)
    ? new AttachmentBuilder(BANNER_PATH, { name: BANNER_NAME })
    : null;
}

export function panelPayload(guild) {
  const file = bannerAttachment();
  const embeds = [];

  if (file) {
    embeds.push(
      new EmbedBuilder()
        .setColor(COLOR)
        .setImage(`attachment://${BANNER_NAME}`),
    );
  }

  embeds.push(
    new EmbedBuilder()
      .setColor(COLOR)
      .setDescription(panelText()),
  );

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('gm:roles')
      .setLabel('Rollen')
      .setEmoji('1566507026828230818')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId('gm:ticket')
      .setLabel('Ticket')
      .setEmoji('1566507028388520131')
      .setStyle(ButtonStyle.Secondary),
  );

  const rules = channelId('rules');
  if (guild && rules) {
    row.addComponents(
      new ButtonBuilder()
        .setLabel('Regeln')
        .setEmoji('1566507025435861074')
        .setStyle(ButtonStyle.Link)
        .setURL(`https://discord.com/channels/${guild.id}/${rules}`),
    );
  }

  return {
    embeds,
    components: [row],
    files: file ? [file] : [],
    allowedMentions: { parse: [] },
  };
}

function panelSignature(guild) {
  let banner = 'none';
  try {
    const stat = fs.statSync(BANNER_PATH);
    banner = `${stat.size}:${stat.mtimeMs}`;
  } catch {
    // Kein Banner: Signatur bleibt konstant.
  }

  return crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        text: panelText(),
        banner,
        emoji: EMOJI,
        rules: channelId('rules') ?? null,
        guildId: guild?.id ?? null,
      }),
    )
    .digest('hex');
}

export async function syncPanel(client) {
  const id = channelId('gemeindeamt');
  if (!id) throw new Error('Gemeindeamt-Kanal fehlt.');

  const channel = await client.channels.fetch(id).catch(() => null);
  if (!channel?.isTextBased() || !channel.guild) {
    throw new Error('Gemeindeamt-Kanal nicht gefunden.');
  }

  const guild = channel.guild;
  const signature = panelSignature(guild);
  const existingId = store.get('panelMessageId', null);

  if (existingId && store.get('panelSignature', null) === signature) {
    const existing = await channel.messages.fetch(existingId).catch(() => null);
    if (existing) {
      const recent = await channel.messages.fetch({ limit: 100 }).catch(() => null);
      const botMessages = recent
        ? [...recent.values()].filter(
            (message) => message.author.id === client.user.id && !message.system,
          ).length
        : 0;

      if (botMessages === 1) {
        return { created: false, edited: false, removed: 0, changed: false };
      }
    }
  }

  const payload = panelPayload(guild);
  
  // Vor dem Update alle alten Bot-Nachrichten im Kanal entfernen.
  const removed = await deleteBotMessages(channel, client.user.id);
  
  const message = await channel.send(payload);
  store.set('panelMessageId', message.id);
  store.set('panelSignature', signature);
  
  return { created: removed === 0, edited: removed > 0, removed, changed: true };
}

export function watchPanel(client) {
  let timer = null;

  const watcher = fs.watch(messagesDir, (_event, filename) => {
    if (filename && filename !== 'Gemeindeamt.md') return;

    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      syncPanel(client).catch((error) => console.error('Gemeindeamt:', error.message));
    }, 750);
  });

  watcher.on('error', (error) => console.error('Gemeindeamt, Watcher:', error.message));
  return watcher;
}
