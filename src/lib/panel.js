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
  `<:rolle:1566507026828230818> **Ping-Rollen**`,
  'Neuigkeiten, Giveaway oder Umfragen: Wähle, worüber du benachrichtigt werden möchtest. Erneutes Anklicken entfernt die Rolle.',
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
      .setLabel('Ping-Rollen')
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

function panelButtonIds(message) {
  const ids = new Set();
  for (const row of message.components ?? []) {
    for (const component of row.components ?? []) {
      if (component.customId) ids.add(component.customId);
    }
  }
  return ids;
}

function isPanelMessage(message, botId) {
  if (message.author?.id !== botId) return false;
  const ids = panelButtonIds(message);
  return ids.has('gm:roles') && ids.has('gm:ticket');
}

function isPanelIntact(message, botId) {
  if (!isPanelMessage(message, botId)) return false;

  const textEmbed = (message.embeds ?? []).find(
    (embed) => embed.description && embed.description.length > 0,
  );
  if (!textEmbed) return false;
  if ((textEmbed.description ?? '').trim() !== panelText().trim()) return false;

  if (fs.existsSync(BANNER_PATH)) {
    const hasBanner =
      (message.attachments?.size ?? 0) > 0 ||
      (message.embeds ?? []).some((embed) => Boolean(embed.image?.url));
    if (!hasBanner) return false;
  }

  const rules = channelId('rules');
  if (rules) {
    const hasRulesLink = [...(message.components ?? [])].some((row) =>
      row.components?.some(
        (component) =>
          component.style === ButtonStyle.Link && (component.url ?? '').includes(rules),
      ),
    );
    if (!hasRulesLink) return false;
  }

  return true;
}

export async function syncPanel(client) {
  const id = channelId('gemeindeamt');
  if (!id) throw new Error('Gemeindeamt-Kanal fehlt.');

  const channel = await client.channels.fetch(id).catch(() => null);
  if (!channel?.isTextBased() || !channel.guild) {
    throw new Error('Gemeindeamt-Kanal nicht gefunden.');
  }

  const guild = channel.guild;
  const botId = client.user.id;
  const signature = panelSignature(guild);
  const payload = panelPayload(guild);

  const recent = await channel.messages.fetch({ limit: 100 }).catch(() => null);
  const candidates = recent
    ? [...recent.values()].filter((message) => isPanelMessage(message, botId))
    : [];

  const storedId = store.get('panelMessageId', null);
  const current =
    candidates.find((message) => message.id === storedId) ?? candidates[0] ?? null;

  // Nachricht ist vorhanden und inhaltlich korrekt: nichts senden.
  if (current && isPanelIntact(current, botId)) {
    const duplicateCount = candidates.length - 1;
    for (const duplicate of candidates) {
      if (duplicate.id === current.id) continue;
      await duplicate.delete().catch(() => {});
    }

    store.set('panelMessageId', current.id);
    store.set('panelSignature', signature);

    return {
      created: false,
      edited: false,
      removed: duplicateCount,
      changed: duplicateCount > 0,
    };
  }

  // Vorhandene, aber fehlerhafte Nachricht: bearbeiten statt neu senden.
  if (current) {
    const edited = await current
      .edit(payload)
      .then(() => true)
      .catch((error) => {
        console.error('Gemeindeamt, bearbeiten:', error.message);
        return false;
      });

    if (edited) {
      for (const duplicate of candidates) {
        if (duplicate.id === current.id) continue;
        await duplicate.delete().catch(() => {});
      }

      store.set('panelMessageId', current.id);
      store.set('panelSignature', signature);

      return {
        created: false,
        edited: true,
        removed: Math.max(0, candidates.length - 1),
        changed: true,
      };
    }
  }

  // Keine passende Nachricht vorhanden: eine neue anlegen.
  for (const candidate of candidates) {
    await candidate.delete().catch(() => {});
  }

  const message = await channel.send(payload);
  store.set('panelMessageId', message.id);
  store.set('panelSignature', signature);

  return {
    created: true,
    edited: false,
    removed: candidates.length,
    changed: true,
  };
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
