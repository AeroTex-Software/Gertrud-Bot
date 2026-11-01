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

// check:allow-emoji
// Voruebergehend Unicode-Emojis. Spaeter koennen hier Server-Emojis stehen.
const EMOJI = {
  gemeindeamt: '🏛️',
  rollen: '🎭',
  ticket: '🎫',
  regeln: '📜',
};

const COLOR = 0x1e3a8a;
const BANNER_NAME = 'gemeindeamt-banner.jpg';
const BANNER_PATH = path.join(rootDir, 'Media', BANNER_NAME);
const PANEL_FILE = path.join(messagesDir, 'Gemeindeamt.md');

const DEFAULT_TEXT = [
  `### ${EMOJI.gemeindeamt} Willkommen im Gemeindeamt`,
  'Hier bekommst du deine Rollen und erreichst das Team direkt.',
  '',
  `${EMOJI.rollen} **Rollen**`,
  'Wähle deine Rollen selbst aus. Erneutes Anklicken entfernt sie wieder.',
  '',
  `${EMOJI.ticket} **Ticket**`,
  'Schildere dein Anliegen. Es entsteht ein privater Thread mit dem Team.',
  '',
  `${EMOJI.regeln} **Regeln**`,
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
      .setDescription(panelText())
      .setFooter({ text: 'Aerotex · Gemeindeamt' }),
  );

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('gm:roles')
      .setLabel('Rollen')
      .setEmoji(EMOJI.rollen)
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId('gm:ticket')
      .setLabel('Ticket')
      .setEmoji(EMOJI.ticket)
      .setStyle(ButtonStyle.Secondary),
  );

  const rules = channelId('rules');
  if (guild && rules) {
    row.addComponents(
      new ButtonBuilder()
        .setLabel('Regeln')
        .setEmoji(EMOJI.regeln)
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

export async function syncPanel(client) {
  const id = channelId('gemeindeamt');
  if (!id) throw new Error('Gemeindeamt-Kanal fehlt.');

  const channel = await client.channels.fetch(id).catch(() => null);
  if (!channel?.isTextBased() || !channel.guild) {
    throw new Error('Gemeindeamt-Kanal nicht gefunden.');
  }

  const guild = channel.guild;
  const payload = panelPayload(guild);

  const existingId = store.get('panelMessageId', null);
  if (existingId) {
    const message = await channel.messages.fetch(existingId).catch(() => null);
    if (message) {
      // Alte Banner-Anhaenge entfernen, sonst sammeln sie sich bei jedem Update.
      await message.edit({ ...payload, attachments: [] });
      return { created: false, edited: true };
    }
  }

  const message = await channel.send(payload);
  store.set('panelMessageId', message.id);
  await message.pin().catch(() => {});

  return { created: true, edited: false };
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
