import fs from 'node:fs';
import path from 'node:path';
import {
  AttachmentBuilder,
  ContainerBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  SeparatorBuilder,
  TextDisplayBuilder,
} from 'discord.js';
import { channelId, config, messagesDir, rootDir } from '../config.js';
import { logMod } from './modlog.js';
import * as store from './store.js';
import { splitMessage } from './text.js';

// Layout der Regel-Nachricht: Banner, Überschrift, Zitat und eine Regel pro
// Abschnitt. Alles vom Server-Emoji bis zum Text kommt aus messages/Regeln.md.
const MAX_TEXT_CHARS = 3900;
const STORE_IDS = 'rulesMessageIds';
const STORE_STAMP = 'rulesBannerStamp';
// Unsichtbarer Marker, damit der Bot seine Regel-Nachrichten ohne Fusszeile
// wiedererkennt (z. B. nach einem Neustart oder wenn eine Seite geloescht wurde).
const RULES_MARKER = '\u200B';

const bannerPath = path.resolve(
  rootDir,
  config.rules?.banner?.file ?? 'Media/regeln-banner.png',
);
const bannerName = path.basename(bannerPath);

function quote(text) {
  return text
    .split('\n')
    .map((line) => (line.trim() ? `> ${line.trim()}` : '>'))
    .join('\n');
}

// Wandelt :Emoji_Name: in die Discord-Erwaehnung des Server-Emojis um.
function resolveEmojiShortcodes(text, guild) {
  const emojis = guild?.emojis?.cache;
  if (!emojis) return text;

  return text.replace(/:([A-Za-z0-9_]{2,32}):/g, (match, name) => {
    const emoji = emojis.find((item) => item.name === name);
    return emoji ? emoji.toString() : match;
  });
}

function parseRules(raw) {
  const parsed = { title: 'Regelwerk', intro: '', sections: [] };
  const introLines = [];
  let section = null;

  const flush = () => {
    if (!section) return;
    section.text = section.lines.join('\n').trim();
    delete section.lines;
    section = null;
  };

  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trimEnd();

    if (line.trim().startsWith('<!--')) continue;

    if (line.startsWith('# ')) {
      flush();
      parsed.title = line.slice(2).trim() || parsed.title;
      continue;
    }

    if (line.startsWith('### ') && section) {
      section.lines.push(`**${line.slice(4).trim()}**`);
      continue;
    }

    if (line.startsWith('## ')) {
      flush();
      section = { heading: line.slice(3).trim(), lines: [] };
      parsed.sections.push(section);
      continue;
    }

    if (section) section.lines.push(line);
    else introLines.push(line);
  }

  flush();
  parsed.intro = introLines.join('\n').trim();
  return parsed;
}

function renderSection(section) {
  if (!section.text) return `### ${section.heading}`;
  return `### ${section.heading}\n${section.text}`;
}

function buildPages(parsed) {
  const header = parsed.intro
    ? `# ${parsed.title}\n${quote(parsed.intro)}`
    : `# ${parsed.title}`;

  const blocks = parsed.sections
    .map(renderSection)
    .flatMap((block) => splitMessage(block, MAX_TEXT_CHARS));

  const pages = [];
  let page = { first: true, blocks: [], chars: header.length };

  for (const block of blocks) {
    const extra = block.length + 2;

    if (page.blocks.length > 0 && page.chars + extra > MAX_TEXT_CHARS) {
      pages.push(page);
      page = { first: false, blocks: [], chars: 0 };
    }

    page.blocks.push(block);
    page.chars += extra;
  }

  pages.push(page);

  return pages.map((entry) => ({
    first: entry.first,
    header: entry.first ? header : '',
    body: entry.blocks.join('\n\n'),
  }));
}

function bannerAttachment() {
  return fs.existsSync(bannerPath)
    ? new AttachmentBuilder(bannerPath, { name: bannerName })
    : null;
}

function bannerStamp() {
  try {
    const stat = fs.statSync(bannerPath);
    return `${stat.size}:${stat.mtimeMs}`;
  } catch {
    return 'none';
  }
}

function buildPayload(page) {
  const file = page.first ? bannerAttachment() : null;
  const container = new ContainerBuilder();

  if (page.first && file) {
    container.addMediaGalleryComponents(
      new MediaGalleryBuilder().addItems(
        new MediaGalleryItemBuilder().setURL(`attachment://${bannerName}`),
      ),
    );
  }

  if (page.header) {
    container.addTextDisplayComponents(
      new TextDisplayBuilder().setContent(`${page.header}${RULES_MARKER}`),
    );
    if (page.body) container.addSeparatorComponents(new SeparatorBuilder());
  }

  if (page.body) {
    container.addTextDisplayComponents(
      new TextDisplayBuilder().setContent(`${page.body}${RULES_MARKER}`),
    );
  }

  return {
    components: [container],
    files: file ? [file] : [],
    allowedMentions: { parse: [] },
    flags: MessageFlags.IsComponentsV2,
  };
}

function toJson(component) {
  return typeof component?.toJSON === 'function' ? component.toJSON() : component;
}

function componentTexts(components) {
  const texts = [];
  const walk = (node) => {
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (!node || typeof node !== 'object') return;
    if (node.type === 10 && typeof node.content === 'string') texts.push(node.content);
    if (node.components) walk(node.components);
    if (node.items) walk(node.items);
  };
  walk((components ?? []).map(toJson));
  return texts;
}

function fingerprint(components) {
  const types = [];
  const texts = [];

  const walk = (node) => {
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (!node || typeof node !== 'object') return;
    if (typeof node.type === 'number') types.push(node.type);
    if (node.type === 10 && typeof node.content === 'string') texts.push(node.content);
    if (node.components) walk(node.components);
    if (node.items) walk(node.items);
  };

  walk((components ?? []).map(toJson));
  return JSON.stringify({ types, texts });
}

function sameComponents(message, payload) {
  return fingerprint(message.components) === fingerprint(payload.components);
}

function isLegacyRules(message, brand) {
  return (message.embeds ?? []).some((embed) => {
    const footer = embed.footer?.text ?? '';
    return footer.includes(brand) && /•\s*\d+\s*\/\s*\d+\s*$/.test(footer);
  });
}

function isV2Rules(message) {
  if (!message.flags?.has(MessageFlags.IsComponentsV2)) return false;
  return componentTexts(message.components).some(
    (text) => text.includes(RULES_MARKER) || /© Copyright \d{4} \| .* • \d+\/\d+/.test(text),
  );
}

function isRulesMessage(message, botId, brand) {
  if (message.author?.id !== botId) return false;
  return isV2Rules(message) || isLegacyRules(message, brand);
}

export async function syncRules(client) {
  const channelKey = channelId('rules');
  if (!channelKey) {
    return {
      created: 0,
      updated: 0,
      removed: 0,
      pages: 0,
      changed: false,
      error: 'Regel-Kanal fehlt.',
    };
  }

  const file = path.join(messagesDir, 'Regeln.md');
  let raw = '';

  try {
    raw = fs.readFileSync(file, 'utf8').trim();
  } catch {
    return {
      created: 0,
      updated: 0,
      removed: 0,
      pages: 0,
      changed: false,
      error: 'messages/Regeln.md fehlt.',
    };
  }

  if (!raw) {
    return {
      created: 0,
      updated: 0,
      removed: 0,
      pages: 0,
      changed: false,
      error: 'Regeln sind leer.',
    };
  }

  const channel = await client.channels.fetch(channelKey).catch(() => null);
  if (!channel?.isTextBased() || !channel.guild) {
    return {
      created: 0,
      updated: 0,
      removed: 0,
      pages: 0,
      changed: false,
      error: 'Regel-Kanal nicht gefunden.',
    };
  }

  const brand = config.rules?.brand || 'Aerotex';
  const parsed = parseRules(resolveEmojiShortcodes(raw, channel.guild));
  const pages = buildPages(parsed);
  const payloads = pages.map((page) => buildPayload(page));
  const stamp = bannerStamp();
  const stampChanged = store.get(STORE_STAMP, null) !== stamp;
  const botId = client.user.id;

  // Bestehende Regel-Nachrichten ermitteln (gespeicherte IDs zuerst).
  const stored = store.get(STORE_IDS, []);
  const storedIds = Array.isArray(stored) ? stored : [];
  const existing = [];
  const legacy = [];
  const seen = new Set();

  const collect = (message) => {
    if (!message || seen.has(message.id) || !isRulesMessage(message, botId, brand)) return;
    seen.add(message.id);
    if (isV2Rules(message)) existing.push(message);
    else legacy.push(message);
  };

  for (const id of storedIds) {
    collect(await channel.messages.fetch(id).catch(() => null));
  }

  const recent = await channel.messages.fetch({ limit: 100 }).catch(() => null);
  if (recent) {
    for (const message of [...recent.values()].sort(
      (a, b) => a.createdTimestamp - b.createdTimestamp,
    )) {
      collect(message);
    }
  }

  // Wenn alles bereits exakt stimmt: nur alte Embed-Nachrichten aufräumen.
  if (
    existing.length === payloads.length &&
    !stampChanged &&
    existing.every((message, index) => sameComponents(message, payloads[index]))
  ) {
    let removed = 0;
    for (const message of legacy) {
      const ok = await message.delete().then(() => true).catch(() => false);
      if (ok) removed += 1;
    }

    store.set(STORE_IDS, existing.map((message) => message.id));
    store.set(STORE_STAMP, stamp);

    return {
      created: 0,
      updated: 0,
      removed,
      pages: payloads.length,
      changed: removed > 0,
    };
  }

  let edited = 0;
  let created = 0;
  let removed = 0;
  const nextIds = [];
  const paired = Math.min(existing.length, payloads.length);

  for (let index = 0; index < paired; index++) {
    const message = existing[index];
    const payload = payloads[index];
    const needsEdit =
      (index === 0 && stampChanged) || !sameComponents(message, payload);

    if (needsEdit) {
      const ok = await message
        .edit({ ...payload, attachments: [] })
        .then(() => true)
        .catch((error) => {
          console.error('Regeln, bearbeiten:', error.message);
          return false;
        });

      if (ok) edited += 1;
    }

    nextIds.push(message.id);
  }

  // Überzählige Seiten entfernen (nur echte Regel-Nachrichten).
  for (const surplus of existing.slice(payloads.length)) {
    const ok = await surplus.delete().then(() => true).catch(() => false);
    if (ok) removed += 1;
  }

  // Fehlende Seiten ergänzen.
  for (let index = paired; index < payloads.length; index++) {
    const message = await channel.send(payloads[index]).catch((error) => {
      console.error('Regeln, senden:', error.message);
      return null;
    });

    if (!message) continue;
    nextIds.push(message.id);
    created += 1;
  }

  // Alte Embed-Regeln ersetzen.
  for (const message of legacy) {
    const ok = await message.delete().then(() => true).catch(() => false);
    if (ok) removed += 1;
  }

  store.set(STORE_IDS, nextIds);
  store.set(STORE_STAMP, stamp);

  const changed = created + edited + removed > 0;
  if (changed) {
    await logMod(client, {
      kind: 'rules',
      action: 'Regeln aktualisiert',
      channelId: channel.id,
      reason: `${created} neu, ${edited} bearbeitet, ${removed} entfernt, ${payloads.length} Seiten.`,
    });
  }

  return {
    created,
    updated: edited,
    removed,
    pages: payloads.length,
    changed,
  };
}

export function watchRules(client) {
  let timer = null;
  const watcher = fs.watch(messagesDir, (_event, filename) => {
    if (filename && filename !== 'Regeln.md') return;

    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      syncRules(client).catch((error) => console.error('Regeln:', error.message));
    }, 750);
  });

  // Banner-Änderungen ebenfalls übernehmen.
  const bannerDir = path.dirname(bannerPath);
  let bannerWatcher = null;
  try {
    bannerWatcher = fs.watch(bannerDir, (_event, filename) => {
      if (filename && filename !== bannerName) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        syncRules(client).catch((error) => console.error('Regeln:', error.message));
      }, 750);
    });
  } catch {
    // Verzeichnis fehlt: nur Regeln.md beobachten.
  }

  watcher.on('error', (error) => console.error('Regeln, Watcher:', error.message));
  bannerWatcher?.on('error', (error) =>
    console.error('Regeln, Banner-Watcher:', error.message),
  );

  return {
    close() {
      watcher.close();
      bannerWatcher?.close();
    },
  };
}
