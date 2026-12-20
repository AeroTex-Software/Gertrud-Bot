import { EmbedBuilder, ChannelType } from 'discord.js';
import Parser from 'rss-parser';
import fs from 'node:fs';
import path from 'node:path';
import { dataDir } from '../config.js';

const parser = new Parser();
const STORE_FILE = path.join(dataDir, 'vulnerabilities.json');

// Konfiguration der Feeds
const FEEDS = [
  { name: 'Vuln.today (KEV)', url: 'https://vuln.today/feed.xml?kev=true' },
  {
    name: 'BSI CERT-Bund',
    url: 'https://wid.cert-bund.de/content/public/securityAdvisory/rss',
  },
];
const FORUM_CHANNEL_ID = '1566474033036402809';

function loadSeen() {
  try {
    if (!fs.existsSync(STORE_FILE)) return {};
    return JSON.parse(fs.readFileSync(STORE_FILE, 'utf8'));
  } catch {
    return {};
  }
}

function saveSeen(seen) {
  fs.writeFileSync(STORE_FILE, JSON.stringify(seen, null, 2), 'utf8');
}

function cleanText(text) {
  if (!text) return '';
  return text
    .replace(/<[^>]*>/g, '') // HTML Tags entfernen
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

function smartTruncate(text, max) {
  if (!text || text.length <= max) return text;
  const truncated = text.slice(0, max - 3);
  return truncated.slice(0, truncated.lastIndexOf(' ')) + '...';
}

/**
 * Manche Feeds (z. B. der BSI CERT-Bund) enthalten ungültige, nicht escapte
 * `&`-Zeichen. Der XML-Parser bricht dann mit "Invalid character in entity
 * name" ab. Hier werden nur echte Entitäten stehen gelassen und alle übrigen
 * `&` zu `&amp;` korrigiert, außerdem unzulässige Steuerzeichen entfernt.
 */
function sanitizeXml(xml) {
  return String(xml)
    .replace(
      /&(?!(?:[a-zA-Z][a-zA-Z0-9]{1,31}|#\d{1,7}|#x[0-9a-fA-F]{1,6});)/g,
      '&amp;',
    )
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
}

async function fetchFeed(url) {
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'Aerotex-Bot',
      Accept: 'application/rss+xml, application/xml, text/xml, */*',
    },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);

  const xml = await res.text();
  return parser.parseString(sanitizeXml(xml));
}

function getSeverityInfo(text) {
  const lower = text.toLowerCase();
  if (lower.includes('critical') || lower.includes('kritisch')) {
    return { label: 'Critical', color: 0x8b0000, tag: 'Critical', emoji: '🔴' };
  }
  if (lower.includes('high') || lower.includes('hoch')) {
    return { label: 'High', color: 0xff0000, tag: 'High', emoji: '🟠' };
  }
  if (lower.includes('medium') || lower.includes('mittel')) {
    return { label: 'Medium', color: 0xffa500, tag: 'Medium', emoji: '🟡' };
  }
  if (lower.includes('low') || lower.includes('niedrig')) {
    return { label: 'Low', color: 0xffff00, tag: 'Low', emoji: '🟢' };
  }
  return { label: 'Unknown', color: 0x808080, tag: 'Unknown', emoji: '⚪' };
}

async function processVulnerabilities(client) {
  const forum = await client.channels.fetch(FORUM_CHANNEL_ID).catch(() => null);
  if (!forum || forum.type !== ChannelType.GuildForum) {
    console.error('Forum-Kanal nicht gefunden oder falsch konfiguriert.');
    return;
  }

  const seen = loadSeen();
  let newItems = [];

  for (const feedCfg of FEEDS) {
    try {
      const feed = await fetchFeed(feedCfg.url);
      for (const item of feed.items) {
        const id = item.guid || item.link;
        if (!id || seen[id]) continue;

        newItems.push({
          id,
          title: item.title || 'Unbekannter Titel',
          link: item.link,
          content: item.contentSnippet || item.content || '',
          date: item.pubDate || new Date().toISOString(),
          feedName: feedCfg.name,
        });
      }
    } catch (e) {
      console.error(`Fehler beim Lesen von ${feedCfg.name}:`, e.message);
    }
  }

  // Max 10 pro Durchlauf
  const batch = newItems.slice(0, 10);
  
  for (const item of batch) {
    try {
      const severity = getSeverityInfo(item.title + ' ' + item.content);
      const cveMatch = item.title.match(/CVE-\d{4}-\d+/i);
      const cveId = cveMatch ? cveMatch[0].toUpperCase() : 'N/A';
      
      const postTitle = smartTruncate(`${severity.emoji} [${severity.label}] ${cveId !== 'N/A' ? cveId + ' – ' : ''}${item.title}`, 100);
      
      const embed = new EmbedBuilder()
        .setTitle(smartTruncate(item.title, 256))
        .setURL(item.link)
        .setDescription(smartTruncate(cleanText(item.content), 1000))
        .setColor(severity.color)
        .addFields(
          { name: 'CVE-ID', value: cveId, inline: true },
          { name: 'Severity', value: severity.label, inline: true },
          { name: 'Quelle', value: item.feedName, inline: true },
          { name: 'Datum', value: `<t:${Math.floor(new Date(item.date).getTime() / 1000)}:F>`, inline: false }
        )
        .setFooter({ text: item.feedName });

      // Tags auflösen
      const tag = forum.availableTags.find(t => t.name === severity.tag);
      const appliedTags = tag ? [tag.id] : [];

      await forum.threads.create({
        name: postTitle,
        message: { embeds: [embed] },
        appliedTags: appliedTags,
      });

      seen[item.id] = { postedAt: new Date().toISOString() };
      saveSeen(seen);
      await new Promise(resolve => setTimeout(resolve, 2000));
    } catch (e) {
      console.error(`Fehler beim Posten von ${item.title}:`, e.message);
    }
  }
}

export { processVulnerabilities };
