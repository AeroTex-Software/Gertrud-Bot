import crypto from 'node:crypto';
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } from 'discord.js';
import { get, set } from './store.js';

/**
 * GitHub-Integration.
 *
 * Repositories werden in data/store.json unter dem Schlüssel `github`
 * abgelegt. Der Bot lauscht ausschließlich auf das GitHub-Event `release`
 * und postet nur veröffentlichte Releases in den konfigurierten Kanal.
 */

const STORE_KEY = 'github';
const DELIVERY_KEY = 'github.deliveries';
const MAX_DELIVERIES = 100;

const REPO_PATTERN = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;

/** Standardkanal für Release-Ankündigungen. */
export const DEFAULT_RELEASE_CHANNEL = '1578515063277486191';

function githubHeaders(token) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'Aerotex-Bot',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

/** Normalisiert eine Nutzereingabe zu `owner/repo` und prüft das Format. */
export function normalizeRepoInput(input) {
  const value = String(input ?? '')
    .trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/\/+$/, '');

  if (!REPO_PATTERN.test(value)) {
    throw new Error('Bitte das Repository als owner/repo angeben.');
  }
  return value;
}

/** Fragt öffentliche Metadaten zu einem Repository ab (optional mit Token). */
export async function fetchRepoMeta(fullName, token) {
  const res = await fetch(`https://api.github.com/repos/${fullName}`, {
    headers: githubHeaders(token),
  });
  if (!res.ok) return null;

  const data = await res.json();
  return {
    repoId: data.id ?? null,
    fullName: data.full_name ?? fullName,
    htmlUrl: data.html_url ?? `https://github.com/${fullName}`,
    description: data.description ?? null,
    private: Boolean(data.private),
  };
}

function readStore() {
  const value = get(STORE_KEY, { repos: [] });
  if (!value || typeof value !== 'object' || !Array.isArray(value.repos)) {
    return { repos: [] };
  }
  return value;
}

export function listRepos() {
  return readStore().repos;
}

export function getRepo(id) {
  return readStore().repos.find((repo) => repo.id === id) ?? null;
}

export async function addRepo({ fullName, channelId, addedBy, token } = {}) {
  const normalized = normalizeRepoInput(fullName);
  const store = readStore();

  if (store.repos.some((repo) => repo.fullName.toLowerCase() === normalized.toLowerCase())) {
    throw new Error('Dieses Repository ist bereits verknüpft.');
  }

  const meta = await fetchRepoMeta(normalized, token).catch(() => null);
  const [owner, name] = normalized.split('/');

  const repo = {
    id: crypto.randomUUID(),
    owner,
    name,
    fullName: meta?.fullName ?? normalized,
    repoId: meta?.repoId ?? null,
    htmlUrl: meta?.htmlUrl ?? `https://github.com/${normalized}`,
    description: meta?.description ?? null,
    private: meta?.private ?? false,
    secret: crypto.randomBytes(24).toString('hex'),
    channelId: String(channelId || DEFAULT_RELEASE_CHANNEL).trim(),
    addedAt: Date.now(),
    addedBy: addedBy ?? null,
  };

  set(STORE_KEY, { repos: [...store.repos, repo] });
  return repo;
}

export function removeRepo(id) {
  const store = readStore();
  const repo = store.repos.find((item) => item.id === id) ?? null;
  if (!repo) return null;

  set(STORE_KEY, { repos: store.repos.filter((item) => item.id !== id) });
  return repo;
}

/**
 * Aktualisiert einzelne Felder eines verknüpften Repositories (z. B. das
 * Webhook-Secret oder den Zielkanal). Gibt das aktualisierte Repository oder
 * `null` zurück, wenn die ID unbekannt ist.
 */
export function updateRepo(id, patch = {}) {
  const store = readStore();
  const repo = store.repos.find((item) => item.id === id) ?? null;
  if (!repo) return null;

  if (patch.secret != null) {
    const secret = String(patch.secret).trim();
    if (secret) repo.secret = secret;
  }
  if (patch.channelId != null) {
    const channelId = String(patch.channelId).trim();
    if (channelId) repo.channelId = channelId;
  }

  set(STORE_KEY, { repos: store.repos });
  return repo;
}

function normalizeHookUrl(value) {
  return String(value ?? '').trim().replace(/\/+$/, '').toLowerCase();
}

/**
 * Legt den GitHub-Webhook für ein Repository automatisch an oder aktualisiert
 * ihn, damit URL und Secret garantiert zum Bot passen. Benötigt einen
 * `GITHUB_TOKEN` mit Admin-Rechten auf dem Repository (`Administration`).
 */
export async function provisionWebhook(repo, { token, webhookUrl } = {}) {
  if (!token) {
    throw new Error(
      'GITHUB_TOKEN fehlt – der Webhook kann nicht automatisch eingerichtet werden. ' +
        'Token mit Repository-Administration in der .env setzen.',
    );
  }
  if (!webhookUrl) {
    throw new Error('Die öffentliche Webhook-URL ist nicht bekannt.');
  }

  const headers = { ...githubHeaders(token), 'Content-Type': 'application/json' };
  const hooksUrl = `https://api.github.com/repos/${repo.fullName}/hooks`;

  const listRes = await fetch(hooksUrl, { headers });
  if (listRes.status === 404) {
    throw new Error(`Repository ${repo.fullName} wurde nicht gefunden oder der Token hat keinen Zugriff.`);
  }
  if (listRes.status === 401) {
    throw new Error('Der GitHub-Token ist ungültig oder abgelaufen.');
  }
  if (listRes.status === 403) {
    throw new Error('Der GitHub-Token hat keine Rechte, Webhooks zu verwalten (Administration benötigt).');
  }
  if (!listRes.ok) {
    throw new Error(`GitHub-Webhooks konnten nicht geladen werden (HTTP ${listRes.status}).`);
  }

  const hooks = await listRes.json().catch(() => []);
  const existing = Array.isArray(hooks)
    ? hooks.find((hook) => normalizeHookUrl(hook?.config?.url) === normalizeHookUrl(webhookUrl))
    : null;

  const body = {
    name: 'web',
    active: true,
    events: ['release'],
    config: {
      url: webhookUrl,
      content_type: 'json',
      secret: repo.secret,
      insecure_ssl: '0',
    },
  };

  const res = existing
    ? await fetch(`${hooksUrl}/${existing.id}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify(body),
      })
    : await fetch(hooksUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      });

  if (res.status === 422) {
    throw new Error('GitHub hat den Webhook abgelehnt (ungültige Konfiguration).');
  }
  if (res.status === 403) {
    throw new Error('Der GitHub-Token hat keine Rechte, den Webhook zu verwalten.');
  }
  if (!res.ok) {
    throw new Error(`GitHub-Webhook konnte nicht gespeichert werden (HTTP ${res.status}).`);
  }

  const hook = await res.json().catch(() => null);
  return {
    hookId: hook?.id ?? existing?.id ?? null,
    created: !existing,
    url: webhookUrl,
  };
}

/** Findet das zum Webhook-Payload passende Repository (ID zuerst, dann Name). */
export function findRepoForPayload(payload) {
  const target = payload?.repository;
  if (!target) return null;

  const repos = listRepos();
  if (target.id != null) {
    const byId = repos.find((repo) => repo.repoId && String(repo.repoId) === String(target.id));
    if (byId) return byId;
  }

  const fullName = String(target.full_name ?? '').toLowerCase();
  return repos.find((repo) => repo.fullName.toLowerCase() === fullName) ?? null;
}

/**
 * Prüft die GitHub-Signatur gegen das Webhook-Secret. Unterstützt sowohl das
 * aktuelle `X-Hub-Signature-256` (sha256) als auch das ältere
 * `X-Hub-Signature` (sha1).
 */
export function verifySignature(secret, rawBody, signature) {
  if (!secret || !rawBody || !signature) return false;

  const match = /^(sha1|sha256)=([0-9a-f]+)$/i.exec(String(signature).trim());
  if (!match) return false;

  const algorithm = match[1].toLowerCase();
  const expected = crypto.createHmac(algorithm, secret).update(rawBody).digest('hex');
  const a = Buffer.from(expected);
  const b = Buffer.from(match[2].toLowerCase());
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/** Verhindert, dass GitHub-Zustellungen doppelt verarbeitet werden. */
export function isDuplicateDelivery(deliveryId) {
  if (!deliveryId) return false;
  const list = get(DELIVERY_KEY, []);
  return Array.isArray(list) && list.includes(deliveryId);
}

export function markDelivery(deliveryId) {
  if (!deliveryId) return;
  const list = get(DELIVERY_KEY, []);
  const next = [deliveryId, ...(Array.isArray(list) ? list : [])].slice(0, MAX_DELIVERIES);
  set(DELIVERY_KEY, next);
}

function truncate(value, max) {
  const text = String(value ?? '').trim();
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1).trimEnd()}…`;
}

/** Ermittelt den kurzen Repository-Namen (z. B. „ZackSSH“). */
function shortRepoName(repo) {
  if (repo?.name) return String(repo.name).trim();
  const full = String(repo?.fullName ?? '');
  return full.split('/').pop() || full || 'Repository';
}

/** Ermittelt den Owner-Namen (z. B. „definitelynotmaxx“). */
function repoOwner(repo) {
  if (repo?.owner) return String(repo.owner).trim();
  const full = String(repo?.fullName ?? '');
  return full.split('/')[0] || '';
}

/**
 * Baut die Discord-Nachricht für ein Release (Embed + Link-Button).
 *
 * Das Layout orientiert sich an der Release-Karte: Kopfzeile mit
 * Repository-Name, Titel, Untertitel, Kurzbeschreibung, einer
 * Info-Tabelle (Repository/Version/Status/Plattform), dem Abschnitt
 * „Release Notes“, einer Fußzeile und dem Button „Release ansehen“.
 */
export function buildReleaseMessage(repo, release) {
  const shortName = shortRepoName(repo);
  const owner = repoOwner(repo);
  const tag = release?.tag_name ?? '—';
  const body = release?.body?.trim();
  const prerelease = Boolean(release?.prerelease);

  const color = prerelease ? 0xd8b573 : 0x2ecc71;

  // Avatar des Owners als Kopf-Icon; fallback auf das Release-Autoren-Bild.
  const iconURL =
    (owner && `https://github.com/${owner}.png?size=256`)
    || release?.author?.avatar_url
    || undefined;

  const description = [
    '🟢 **NEW RELEASE**',
    'NEUE VERSION VERÖFFENTLICHT · GITHUB',
    '',
    `Eine neue Version von **${shortName}** ist verfügbar!`,
  ].join('\n');

  const notes = body
    ? truncate(body, 1024)
    : 'Hier erscheinen automatisch die Release-Beschreibung und Änderungen aus GitHub.';

  const embed = new EmbedBuilder()
    .setColor(color)
    .setAuthor({
      name: `${shortName} Releases`,
      url: repo.htmlUrl,
      iconURL,
    })
    .setTitle(`${shortName} ${tag}`)
    .setURL(release?.html_url ?? repo.htmlUrl)
    .setDescription(description)
    .addFields(
      { name: 'Repository', value: `\`${truncate(repo.fullName, 200)}\``, inline: true },
      { name: 'Version', value: `\`${truncate(tag, 200)}\``, inline: true },
      { name: 'Status', value: prerelease ? 'Pre-Release' : 'Published', inline: true },
      { name: 'Plattform', value: 'GitHub', inline: true },
      { name: 'Release Notes', value: notes, inline: false },
    )
    .setFooter({ text: `Automatische Benachrichtigung · ${shortName} Bot` })
    .setTimestamp(release?.published_at ? new Date(release.published_at) : new Date());

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setLabel('Release ansehen')
      .setStyle(ButtonStyle.Link)
      .setURL(release?.html_url ?? repo.htmlUrl),
  );

  return { embeds: [embed], components: [row] };
}

/** Sendet die Release-Nachricht in den hinterlegten Discord-Kanal. */
export async function postRelease(client, repo, release) {
  const channel =
    client?.channels?.cache?.get(repo.channelId)
    ?? (await client?.channels?.fetch(repo.channelId).catch(() => null));

  if (!channel?.isTextBased?.()) {
    throw new Error(`Discord-Kanal ${repo.channelId} wurde nicht gefunden.`);
  }

  const message = buildReleaseMessage(repo, release);
  return channel.send(message);
}
