import fs from 'node:fs';
import path from 'node:path';
import { EmbedBuilder } from 'discord.js';
import { channelId, config, messagesDir } from '../config.js';
import { logMod } from './modlog.js';
import * as store from './store.js';
import { splitMessage } from './text.js';

const COLOR = 0x6d4aff;
const MAX_DESCRIPTION = 3900;
const MAX_EMBEDS = 10;
const MAX_MESSAGE_CHARS = 5800;

function quote(text) {
  return text
    .split('\n')
    .map((line) => (line.trim() ? `> ${line.trim()}` : '>'))
    .join('\n');
}

function parseRules(raw) {
  const parsed = { title: 'Regelwerk', sections: [] };
  let section = null;
  let subsection = null;
  let buffer = [];

  const flush = () => {
    const text = buffer.join('\n').trim();
    buffer = [];
    if (!text) return;

    if (subsection) subsection.lines.push(text);
    else if (section) section.intro.push(text);
  };

  for (const line of raw.split(/\r?\n/)) {
    if (line.startsWith('# ')) {
      flush();
      parsed.title = line.slice(2).trim() || parsed.title;
      continue;
    }

    if (line.startsWith('## ')) {
      flush();
      section = { heading: line.slice(3).trim(), intro: [], subsections: [] };
      parsed.sections.push(section);
      subsection = null;
      continue;
    }

    if (line.startsWith('### ')) {
      flush();
      if (!section) {
        section = { heading: '', intro: [], subsections: [] };
        parsed.sections.push(section);
      }
      subsection = { heading: line.slice(4).trim(), lines: [] };
      section.subsections.push(subsection);
      continue;
    }

    buffer.push(line);
  }

  flush();
  return parsed;
}

function renderSection(section) {
  const blocks = [];

  if (section.heading) blocks.push(`**${section.heading}**`);

  const intro = section.intro.join('\n').trim();
  if (intro) blocks.push(quote(intro));

  for (const subsection of section.subsections) {
    const parts = [];
    if (subsection.heading) parts.push(`• **${subsection.heading}**`);

    const text = subsection.lines.join('\n').trim();
    if (text) parts.push(quote(text));

    if (parts.length > 0) blocks.push(parts.join('\n'));
  }

  return blocks.join('\n\n');
}

function rulesEmoji(guild) {
  const emoji = guild.emojis.cache.find((item) => item.name === 'regeln');
  return emoji?.toString() ?? '[icon: regeln]';
}

function buildEmbeds(parsed, guild) {
  const brand = config.rules?.brand || 'Aerotex';
  const year = new Date().getFullYear();
  const sections = parsed.sections
    .map((section) => renderSection(section))
    .filter((description) => description.trim());

  if (sections.length === 0) {
    return [
      new EmbedBuilder()
        .setColor(COLOR)
        .setTitle(`${rulesEmoji(guild)} ${parsed.title}`)
        .setDescription('Keine Regeln hinterlegt.')
        .setFooter({ text: `© Copyright ${year} | ${brand} • 1/1` }),
    ];
  }

  const pages = sections.flatMap((description) =>
    splitMessage(description, MAX_DESCRIPTION),
  );

  return pages.map((description, index) => {
    const embed = new EmbedBuilder()
      .setColor(COLOR)
      .setDescription(description)
      .setFooter({
        text: `© Copyright ${year} | ${brand} • ${index + 1}/${pages.length}`,
      });

    if (index === 0) embed.setTitle(`${rulesEmoji(guild)} ${parsed.title}`);
    return embed;
  });
}

function embedSize(embed) {
  const json = embed.toJSON();
  return (
    (json.title?.length ?? 0) +
    (json.description?.length ?? 0) +
    (json.footer?.text?.length ?? 0)
  );
}

function groupEmbeds(embeds) {
  const groups = [];
  let group = [];
  let size = 0;

  for (const embed of embeds) {
    const length = embedSize(embed);

    if (
      group.length >= MAX_EMBEDS ||
      (group.length > 0 && size + length > MAX_MESSAGE_CHARS)
    ) {
      groups.push(group);
      group = [];
      size = 0;
    }

    group.push(embed);
    size += length;
  }

  if (group.length > 0) groups.push(group);
  return groups;
}

function signature(embed) {
  const json = typeof embed.toJSON === 'function' ? embed.toJSON() : embed;
  return JSON.stringify([
    json.title ?? '',
    json.description ?? '',
    json.color ?? null,
    json.footer?.text ?? '',
  ]);
}

function sameMessage(existing, desired) {
  if (existing.length !== desired.length) return false;
  return existing.every((embed, index) => signature(embed) === signature(desired[index]));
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

  const parsed = parseRules(raw);
  const embeds = buildEmbeds(parsed, channel.guild);
  const groups = groupEmbeds(embeds);
  const brand = config.rules?.brand || 'Aerotex';
  const botId = client.user.id;

  const isRulesMessage = (message) => {
    if (message.author?.id !== botId) return false;
    return (message.embeds ?? []).some((embed) => {
      const footer = embed.footer?.text ?? '';
      return footer.includes(brand) && /•\s*\d+\s*\/\s*\d+\s*$/.test(footer);
    });
  };

  // Bestehende Regel-Nachrichten ermitteln (gespeicherte IDs zuerst).
  const stored = store.get('rulesMessageIds', []);
  const storedIds = Array.isArray(stored) ? stored : [];
  const existing = [];
  const seen = new Set();

  for (const id of storedIds) {
    const message = await channel.messages.fetch(id).catch(() => null);
    if (!message || !isRulesMessage(message)) continue;
    seen.add(message.id);
    existing.push(message);
  }

  const recent = await channel.messages.fetch({ limit: 100 }).catch(() => null);
  if (recent) {
    const detected = [...recent.values()]
      .filter((message) => isRulesMessage(message) && !seen.has(message.id))
      .sort((a, b) => a.createdTimestamp - b.createdTimestamp);

    for (const message of detected) {
      seen.add(message.id);
      existing.push(message);
    }
  }

  // Wenn alles bereits exakt stimmt: nichts anfassen.
  if (existing.length === groups.length) {
    const identical = existing.every((message, index) =>
      sameMessage(message.embeds, groups[index]),
    );

    if (identical) {
      store.set('rulesMessageIds', existing.map((message) => message.id));
      return {
        created: 0,
        updated: 0,
        removed: 0,
        pages: embeds.length,
        changed: false,
      };
    }
  }

  // Vorhandene Nachrichten bearbeiten (löst keine Benachrichtigung aus).
  let edited = 0;
  let created = 0;
  let removed = 0;
  const nextIds = [];

  const paired = Math.min(existing.length, groups.length);

  for (let index = 0; index < paired; index++) {
    const message = existing[index];

    if (!sameMessage(message.embeds, groups[index])) {
      const ok = await message
        .edit({ content: '', embeds: groups[index] })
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
  for (const surplus of existing.slice(groups.length)) {
    const ok = await surplus.delete().then(() => true).catch(() => false);
    if (ok) removed += 1;
  }

  // Fehlende Seiten ergänzen.
  for (let index = paired; index < groups.length; index++) {
    const message = await channel
      .send({ content: '', embeds: groups[index] })
      .catch((error) => {
        console.error('Regeln, senden:', error.message);
        return null;
      });

    if (!message) continue;
    nextIds.push(message.id);
    created += 1;
  }

  store.set('rulesMessageIds', nextIds);

  const changed = created + edited + removed > 0;
  if (changed) {
    await logMod(client, {
      kind: 'rules',
      action: 'Regeln aktualisiert',
      channelId: channel.id,
      reason: `${created} neu, ${edited} bearbeitet, ${removed} entfernt, ${embeds.length} Seiten.`,
    });
  }

  return {
    created,
    updated: edited,
    removed,
    pages: embeds.length,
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

  watcher.on('error', (error) => console.error('Regeln, Watcher:', error.message));
  return watcher;
}
