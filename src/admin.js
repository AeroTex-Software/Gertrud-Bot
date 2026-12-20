import express from 'express';
import session from 'express-session';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  OverwriteType,
  PermissionFlagsBits,
} from 'discord.js';
import { channelId as configChannelId, isSnowflake, token as discordToken } from './config.js';
import { listActivity, recordActivity } from './lib/activity.js';
import { addWarning, getStrikes, getWarnings } from './lib/automod.js';
import {
  DEFAULT_RELEASE_CHANNEL,
  addRepo as addGithubRepo,
  findRepoForPayload,
  getRepo as getGithubRepo,
  isDuplicateDelivery,
  listRepos as listGithubRepos,
  markDelivery,
  postRelease as postGithubRelease,
  provisionWebhook as provisionGithubWebhook,
  removeRepo as removeGithubRepo,
  updateRepo as updateGithubRepo,
  verifySignature,
} from './lib/github.js';
import { listDms, markDmRead, recordDm, refreshDm, unreadDmCount } from './lib/inbox.js';
import { logMod } from './lib/modlog.js';
import { get, set } from './lib/store.js';
import { getSupabaseClient, loadDbProfiles as loadSupabaseProfiles, saveModAction, saveUser } from './lib/supabase.js';
import { closeTicketChannel, createTicketChannel, listTicketRecords } from './lib/tickets.js';

const LOGGED_OUT_COOKIE = 'aerotex_logged_out';
const MEMBER_CACHE_TTL = 60_000;
const MAX_TIMEOUT_MINUTES = 40_320;

// GitHub-Webhook. Der Pfad wird auch GitHub gegenüber angezeigt.
const GITHUB_WEBHOOK_PATH = '/webhooks/github';
const GITHUB_RELEASE_CHANNEL = configChannelId('github') || DEFAULT_RELEASE_CHANNEL;

// Auslastungs-Messwerte für das Dashboard. Alle zwei Minuten wird ein echter
// Messpunkt (CPU-Last des Hosts, Gateway-Ping, Mitgliederzahl) gespeichert.
const METRICS_KEY = 'metrics';
const METRICS_INTERVAL = 120_000;
const METRICS_WINDOW = 7 * 24 * 60 * 60 * 1000;
const ACTIVITY_CACHE_TTL = 60_000;

function hostCpuLoad() {
  try {
    const cores = os.cpus()?.length || 1;
    const load = os.loadavg()[0];
    // loadavg() liefert unter Windows immer 0 – dort gibt es keine Messwerte.
    if (!load) return null;
    return Math.max(0, Math.min(100, Math.round((load / cores) * 100)));
  } catch {
    return null;
  }
}

function sampleMetrics(client) {
  const guild = client?.guilds?.cache?.first() ?? null;
  const now = Date.now();
  const points = get(METRICS_KEY, []);
  points.push({
    t: now,
    cpu: hostCpuLoad(),
    ping: client?.ws?.ping ?? null,
    members: guild?.memberCount ?? null,
  });
  set(METRICS_KEY, points.filter((point) => point.t >= now - METRICS_WINDOW));
}

function cleanDiscordMentions(value, guild) {
  return String(value ?? '')
    .replace(/<@!?(\d+)>/g, (_, id) => {
      const member = guild?.members?.cache?.get(id);
      const name = member?.displayName ?? member?.user?.username;
      return name ? `@${name}` : 'ein Mitglied';
    })
    .replace(/<@&(\d+)>/g, (_, id) => `@${guild?.roles?.cache?.get(id)?.name ?? 'Rolle'}`)
    .replace(/<#(\d+)>/g, (_, id) => `#${guild?.channels?.cache?.get(id)?.name ?? id}`);
}

let modlogCache = { at: 0, items: [] };

async function modlogActivity(client, limit) {
  if (Date.now() - modlogCache.at < ACTIVITY_CACHE_TTL) return modlogCache.items.slice(0, limit);

  const channelId = configChannelId('modLog');
  if (!channelId) return [];

  const channel = await client?.channels?.fetch(channelId).catch(() => null);
  if (!channel?.isTextBased?.()) return [];

  const messages = await channel.messages.fetch({ limit: 20 }).catch(() => null);
  if (!messages) return [];

  const guild = client.guilds?.cache?.first() ?? null;
  const items = [...messages.values()]
    .map((message) => {
      const fields = {};
      for (const field of message.embeds?.[0]?.fields ?? []) fields[field.name] = field.value;

      const action = cleanDiscordMentions(fields.Aktion ?? 'Moderation', guild);
      const reason = fields.Grund ? cleanDiscordMentions(fields.Grund, guild) : '';
      const actorMatch = /<@!?(\d+)>/.exec(fields.Von ?? '');
      const actor = actorMatch ? cleanDiscordMentions(actorMatch[0], guild) : '';

      return {
        at: message.createdTimestamp,
        kind: 'mod',
        title: action,
        detail: reason || (actor ? `von ${actor}` : ''),
      };
    })
    .filter((item) => item.title && item.at);

  modlogCache = { at: Date.now(), items };
  return items.slice(0, limit);
}

function discordAvatarUrl(client) {
  if (!client?.user) return null;
  return client.user.displayAvatarURL({ extension: 'png', size: 256 });
}

function channelGroupedStructure(client) {
  const guild = client?.guilds?.cache?.first();
  if (!guild) return null;

  const channels = guild.channels.cache
    .filter((channel) =>
      channel.type === 0 || channel.type === 5 || channel.type === 15 || channel.type === 16,
    )
    .map((channel) => ({
      id: channel.id,
      name: channel.name,
      type: channel.type,
      parentId: channel.parentId ?? null,
      position: channel.position ?? 0,
      writable: channel.type === 0 || channel.type === 5,
    }))
    .sort((a, b) => a.position - b.position);

  const categories = guild.channels.cache
    .filter((channel) => channel.type === 4)
    .map((channel) => ({
      id: channel.id,
      name: channel.name,
      position: channel.position ?? 0,
    }))
    .sort((a, b) => a.position - b.position);

  const groups = categories.map((category) => ({
    id: category.id,
    name: category.name,
    channels: channels.filter((channel) => channel.parentId === category.id),
  }));

  const orphans = channels.filter((channel) => !channel.parentId);
  if (orphans.length > 0) {
    groups.unshift({ id: 'none', name: 'Ohne Kategorie', channels: orphans });
  }

  return {
    guild: {
      id: guild.id,
      name: guild.name,
      icon: guild.iconURL({ extension: 'png', size: 128 }),
      memberCount: guild.memberCount,
    },
    groups,
    emojis: [...guild.emojis.cache.values()].map((emoji) => ({
      id: emoji.id,
      name: emoji.name,
      animated: Boolean(emoji.animated),
      url: emoji.imageURL({ extension: emoji.animated ? 'gif' : 'png', size: 32 }),
    })),
  };
}

function mapMessage(message) {
  const mentions = message.mentions;
  return {
    id: message.id,
    content: message.content ?? '',
    createdTimestamp: message.createdTimestamp,
    author: {
      id: message.author?.id ?? null,
      username: message.author?.username ?? 'Unbekannt',
      displayName:
        message.member?.displayName ?? message.author?.globalName ?? message.author?.username ?? 'Unbekannt',
      avatar: message.author?.displayAvatarURL
        ? message.author.displayAvatarURL({ extension: 'png', size: 64 })
        : null,
      bot: Boolean(message.author?.bot),
    },
    users: mentions?.users
      ? [...mentions.users.values()].map((user) => ({
          id: user.id,
          name: user.globalName ?? user.username ?? user.id,
        }))
      : [],
    channels: mentions?.channels
      ? [...mentions.channels.values()].map((channel) => ({
          id: channel.id,
          name: channel.name ?? channel.id,
        }))
      : [],
    roles: mentions?.roles
      ? [...mentions.roles.values()].map((role) => ({
          id: role.id,
          name: role.name ?? role.id,
        }))
      : [],
    reactions: [...(message.reactions?.cache?.values() ?? [])].slice(0, 8).map((reaction) => ({
      emoji: reaction.emoji.id
        ? {
            id: reaction.emoji.id,
            name: reaction.emoji.name,
            animated: Boolean(reaction.emoji.animated),
            url: reaction.emoji.imageURL?.({
              extension: reaction.emoji.animated ? 'gif' : 'png',
              size: 32,
            }) ?? null,
          }
        : { id: null, name: reaction.emoji.name, animated: false, url: null },
      count: reaction.count,
      me: Boolean(reaction.me),
    })),
    attachments: [...(message.attachments?.values() ?? [])].map((attachment) => ({
      url: attachment.url,
      name: attachment.name,
      contentType: attachment.contentType ?? null,
      width: attachment.width ?? null,
      height: attachment.height ?? null,
    })),
    embeds: (message.embeds ?? []).slice(0, 3).map((embed) => ({
      title: embed.title ?? null,
      description: embed.description ?? null,
      color: embed.color ?? null,
      image: embed.image?.url ?? null,
      thumbnail: embed.thumbnail?.url ?? null,
      footer: embed.footer?.text ?? null,
    })),
  };
}

async function fetchMessages(channel, { limit = 50, after = null } = {}) {
  const options = { limit };
  if (after) options.after = after;
  const collection = await channel.messages.fetch(options);
  return [...collection.values()]
    .sort((a, b) => a.createdTimestamp - b.createdTimestamp)
    .map(mapMessage);
}

/* ---------- Mitglieder & Moderation ---------------------------------- */

let memberCache = { at: 0, data: null };

function roleColor(role) {
  return role.hexColor === '#000000' ? null : role.hexColor;
}

async function loadDbProfiles() {
  return loadSupabaseProfiles();
}

function memberPayload(member, guild, dbMap) {
  const roles = [...member.roles.cache.values()]
    .filter((role) => role.id !== guild.id)
    .sort((a, b) => b.position - a.position)
    .map((role) => ({
      id: role.id,
      name: role.name,
      color: roleColor(role),
      position: role.position,
    }));

  const row = dbMap.get(member.id);
  const history = Array.isArray(row?.mod_history) ? row.mod_history : [];
  const warnings = getWarnings(guild.id, member.id);
  const strikes = getStrikes(guild.id, member.id).length;
  const last = history[history.length - 1] ?? null;

  return {
    id: member.id,
    username: member.user.username,
    displayName: member.displayName ?? member.user.globalName ?? member.user.username,
    handle: `@${member.user.username}`,
    avatar: member.user.displayAvatarURL?.({ extension: 'png', size: 64 }) ?? null,
    bot: Boolean(member.user.bot),
    status: row?.status ?? 'active',
    leftAt: row?.left_at ?? null,
    joinedAt: member.joinedTimestamp ?? null,
    createdAt: member.user.createdTimestamp ?? null,
    roles,
    highestRoleId: roles[0]?.id ?? null,
    db: {
      known: Boolean(row),
      username: row?.username ?? null,
      actions: history.length,
      warnings: warnings.length,
      strikes,
      lastAction: last
        ? {
            action: last.action ?? null,
            reason: last.reason ?? null,
            duration: last.duration ?? null,
            at: last.created_at ?? null,
          }
        : null,
    },
  };
}

function appealRow() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('mod:appeal')
      .setLabel('Einspruch einlegen')
      .setStyle(ButtonStyle.Danger)
      .setEmoji('⚖️'),
  );
}

async function sendMemberNotice(member, { title, color, reason, duration = null }) {
  const embed = new EmbedBuilder()
    .setColor(color)
    .setTitle(title)
    .setDescription(`**Grund:**\n${String(reason).slice(0, 2000)}`)
    .setFooter({ text: 'Aerotex Moderation' });

  if (duration) embed.addFields({ name: 'Dauer', value: duration, inline: true });

  return member
    .send({
      embeds: [embed],
      components: [appealRow()],
      allowedMentions: { parse: [] },
    })
    .then(() => true)
    .catch(() => false);
}

function actorName(req) {
  return 'NotMaxx';
}

function formatMinutes(minutes) {
  if (minutes >= 1440 && minutes % 1440 === 0) return `${minutes / 1440} Tag(e)`;
  if (minutes >= 60 && minutes % 60 === 0) return `${minutes / 60} Std`;
  return `${minutes} Min`;
}

export async function initializeAdmin(client) {
  let adminConfig = null;
  try {
    const configPath = path.join(process.cwd(), 'admin-config.json');
    const content = await fs.readFile(configPath, 'utf8');
    adminConfig = JSON.parse(content);
  } catch (e) {
    console.error('[WebUI] KRITISCHER FEHLER: admin-config.json konnte nicht geladen werden:', e.message);
    return null;
  }

  if (!adminConfig?.admin) {
    console.error('[WebUI] KRITISCHER FEHLER: admin-Sektion in admin-config.json fehlt.');
    return null;
  }

  // Öffentliche Adresse der Verwaltung. Steht die Oberfläche hinter einem
  // Reverse Proxy, muss diese URL für sichere Cookies bekannt sein.
  // Reihenfolge: Umgebungsvariable, admin-config.json, Standard.
  const publicUrl = String(
    process.env.ADMIN_PUBLIC_URL
      || adminConfig.admin.publicUrl
      || 'https://management.aerotex.maximilian-grimm.de',
  ).replace(/\/+$/, '');
  const secureCookies = adminConfig.admin.secureCookies ?? publicUrl.startsWith('https://');
  const trustProxy = adminConfig.admin.trustProxy ?? 1;

  if (publicUrl.startsWith('http://') && !/^http:\/\/(localhost|127\.0\.0\.1)/.test(publicUrl)) {
    console.warn(
      `[WebUI] WARNUNG: publicUrl ist ${publicUrl} (http). Für sichere Cookies sollte in ` +
      'admin-config.json bzw. ADMIN_PUBLIC_URL die https-Adresse stehen.',
    );
  }

  // --- Discord-Login -----------------------------------------------------
  // Der Zugang läuft ausschließlich über Discord. Zutritt bekommen nur die
  // IDs aus admin.discord.allowedUserIds bzw. der Umgebungsvariable
  // ADMIN_DISCORD_IDS. Die Client-ID ist standardmäßig die Bot-Application.
  const DEFAULT_ADMIN_DISCORD_IDS = ['1414700262941130927'];
  const discordCfg = adminConfig.admin.discord ?? {};
  const discordClientId = String(
    process.env.DISCORD_CLIENT_ID || discordCfg.clientId || client?.user?.id || '',
  ).trim();
  const discordClientSecret = String(
    process.env.DISCORD_CLIENT_SECRET || discordCfg.clientSecret || '',
  ).trim();
  const allowedDiscordIds = String(process.env.ADMIN_DISCORD_IDS || '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);
  if (allowedDiscordIds.length === 0) {
    const configured = Array.isArray(discordCfg.allowedUserIds) ? discordCfg.allowedUserIds : [];
    allowedDiscordIds.push(...(configured.length ? configured : DEFAULT_ADMIN_DISCORD_IDS));
  }
  const discordConfigured = Boolean(discordClientId && discordClientSecret);

  if (!discordConfigured) {
    console.error(
      '[WebUI] Discord-Login ist nicht konfiguriert. Bitte in admin-config.json unter ' +
      'admin.discord.clientSecret das OAuth2-Client-Secret der Bot-Application eintragen ' +
      '(oder DISCORD_CLIENT_SECRET setzen).',
    );
  }
  if (adminConfig.admin.auth) {
    console.warn('[WebUI] admin.auth wird nicht mehr verwendet – der Login läuft jetzt über Discord (admin.discord).');
  }

  const app = express();
  app.set('trust proxy', trustProxy);
  // Rohdaten des Bodys aufbewahren, damit die GitHub-Webhook-Signatur
  // gegen die unveränderten Bytes geprüft werden kann.
  app.use(
    express.json({
      limit: '2mb',
      verify: (req, _res, buf) => {
        req.rawBody = buf;
      },
    }),
  );
  app.use(express.urlencoded({ extended: true }));

  // Kein Caching der Verwaltungsoberfläche: nach dem Abmelden darf der
  // Browser weder die Seite noch API-Antworten aus dem Cache zeigen.
  app.use((req, res, next) => {
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.set('Pragma', 'no-cache');
    next();
  });

  app.use(session({
    secret: process.env.SESSION_SECRET || adminConfig.admin.sessionSecret || 'aerotex-admin-secret-key-ultra-secure',
    resave: false,
    saveUninitialized: false,
    cookie: {
      secure: secureCookies,
      httpOnly: true,
      sameSite: 'lax',
    },
  }));

  // Discord-Redirect immer aus der echten Anfrage ableiten, damit ein
  // veralteter publicUrl nicht zu einem ungültigen redirect_uri führt.
  const discordRedirectUriFor = (req) =>
    String(process.env.DISCORD_REDIRECT_URI || '').trim()
    || `${req.protocol}://${req.get('host')}/auth/discord/callback`;
  const loginUrl = (error) => (error ? `/login?error=${encodeURIComponent(error)}` : '/login');

  app.get('/login', async (req, res) => {
    if (req.session?.user) return res.redirect('/');
    res.clearCookie(LOGGED_OUT_COOKIE, { path: '/' });
    try {
      const html = await fs.readFile(path.join(process.cwd(), 'src', 'login.html'), 'utf8');
      res.type('html').send(html);
    } catch {
      res.status(500).send('Login-Seite nicht gefunden.');
    }
  });

  // Alte Links und Bookmarks weiter unterstützen.
  app.get('/auth/login', (req, res) => res.redirect('/login'));

  app.get('/auth/discord', (req, res) => {
    if (!discordConfigured) return res.redirect(loginUrl('config'));

    const state = crypto.randomUUID();
    req.session.oauthState = state;

    const authorizeUrl = 'https://discord.com/oauth2/authorize?' + new URLSearchParams({
      response_type: 'code',
      client_id: discordClientId,
      redirect_uri: discordRedirectUriFor(req),
      scope: 'identify',
      state,
      prompt: 'consent',
    }).toString();

    req.session.save(() => res.redirect(authorizeUrl));
  });

  app.get('/auth/discord/callback', async (req, res) => {
    const fail = (code) => res.redirect(loginUrl(code));
    if (!discordConfigured) return fail('config');

    const { code, state } = req.query;
    const expectedState = req.session?.oauthState;
    if (typeof code !== 'string' || typeof state !== 'string' || !expectedState || state !== expectedState) {
      return fail('state');
    }
    delete req.session.oauthState;

    try {
      const tokenRes = await fetch('https://discord.com/api/oauth2/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: discordClientId,
          client_secret: discordClientSecret,
          grant_type: 'authorization_code',
          code,
          redirect_uri: discordRedirectUriFor(req),
        }),
      });
      if (!tokenRes.ok) {
        console.error('[WebUI] Discord-Token-Austausch fehlgeschlagen:', tokenRes.status, await tokenRes.text());
        return fail('token');
      }
      const token = await tokenRes.json();

      const userRes = await fetch('https://discord.com/api/users/@me', {
        headers: { Authorization: `Bearer ${token.access_token}` },
      });
      if (!userRes.ok) {
        console.error('[WebUI] Discord-Profil konnte nicht geladen werden:', userRes.status);
        return fail('profile');
      }
      const profile = await userRes.json();

      if (!allowedDiscordIds.includes(profile.id)) {
        console.warn(`[WebUI] Discord-Login verweigert für ${profile.username} (${profile.id}).`);
        return fail('forbidden');
      }

      req.session.user = {
        id: profile.id,
        username: profile.username,
        displayName: profile.global_name ?? profile.username,
        avatar: profile.avatar
          ? `https://cdn.discordapp.com/avatars/${profile.id}/${profile.avatar}.png?size=128`
          : 'https://cdn.discordapp.com/embed/avatars/0.png',
      };
      recordActivity({
        kind: 'login',
        title: `${req.session.user.displayName} hat sich eingeloggt.`,
        detail: 'Discord-Anmeldung im Control Center',
      });
      req.session.save(() => res.redirect('/'));
    } catch (error) {
      console.error('[WebUI] Discord-Login fehlgeschlagen:', error.message);
      fail('error');
    }
  });

  app.get('/auth/logout', (req, res) => {
    const done = () => {
      res.clearCookie('connect.sid', { path: '/', httpOnly: true, sameSite: 'lax' });
      res.clearCookie(LOGGED_OUT_COOKIE, { path: '/' });
      res.redirect('/logged-out');
    };
    if (req.session) req.session.destroy(done);
    else done();
  });

  app.get('/logged-out', async (req, res) => {
    try {
      const html = await fs.readFile(path.join(process.cwd(), 'src', 'logged-out.html'), 'utf8');
      res.type('html').send(html);
    } catch {
      res.status(500).send('Abmelde-Seite nicht gefunden.');
    }
  });

  const requireAuth = (req, res, next) => {
    if (req.session?.user) return next();
    if (req.path.startsWith('/api/')) return res.status(401).json({ error: 'Unauthorized' });
    return res.redirect(loginUrl());
  };

  // --- API --------------------------------------------------------------

  app.get('/api/session', requireAuth, (req, res) => {
    const user = req.session?.user ?? {};
    const guild = client?.guilds?.cache?.first() ?? null;
    res.json({
      authenticated: true,
      user: {
        id: user.id ?? null,
        name: user.displayName ?? user.username ?? 'Administrator',
        email: null,
        picture: user.avatar ?? null,
      },
      guild: guild
        ? {
            id: guild.id,
            name: guild.name,
            icon: guild.iconURL?.({ extension: 'png', size: 128 }) ?? null,
          }
        : null,
      bot: client?.user
        ? {
            id: client.user.id,
            tag: client.user.tag,
            username: client.user.username,
            avatar: discordAvatarUrl(client),
            inviteUrl: `https://discord.com/oauth2/authorize?client_id=${client.user.id}&permissions=8&scope=bot%20applications.commands`,
          }
        : null,
    });
  });

  app.get('/api/stats', requireAuth, async (req, res) => {
    try {
      const guild = client?.guilds?.cache?.first();
      let tickets = 0;
      try {
        const mod = await import('./lib/store.js');
        const openTickets = mod.get('tickets', {});
        tickets = Object.values(openTickets).filter((ticket) => ticket.status === 'open').length;
      } catch {}
      res.json({
        guilds: client?.guilds?.cache?.size ?? 0,
        members: guild?.memberCount ?? 0,
        channels: guild?.channels?.cache?.size ?? 0,
        tickets,
        inbox: unreadDmCount(),
        ping: client?.ws?.ping ?? 0,
        uptime: client?.uptime ?? 0,
        ready: Boolean(client?.isReady?.()),
        guild: guild
          ? {
              id: guild.id,
              name: guild.name,
              icon: guild.iconURL?.({ extension: 'png', size: 128 }) ?? null,
            }
          : null,
      });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  app.get('/api/activity', requireAuth, async (req, res) => {
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 10));

    let modEvents = [];
    try {
      modEvents = await modlogActivity(client, limit);
    } catch (error) {
      console.error('[WebUI] Mod-Log konnte nicht gelesen werden:', error.message);
    }

    const events = [...listActivity(limit), ...modEvents]
      .sort((a, b) => b.at - a.at)
      .slice(0, limit);

    res.json({ events });
  });

  app.get('/api/metrics', requireAuth, (req, res) => {
    const range = ['1h', '24h', '7d'].includes(String(req.query.range)) ? String(req.query.range) : '24h';
    const span = range === '1h' ? 3_600_000 : range === '24h' ? 86_400_000 : 604_800_000;
    const since = Date.now() - span;

    const raw = get(METRICS_KEY, []).filter(
      (point) => point.t >= since && typeof point.cpu === 'number',
    );

    // Für die 7-Tage-Ansicht auf höchstens 180 Punkte ausdünnen.
    const bucketSize = Math.max(1, Math.ceil(raw.length / 180));
    const points = [];
    for (let i = 0; i < raw.length; i += bucketSize) {
      const bucket = raw.slice(i, i + bucketSize);
      const cpu = bucket.reduce((sum, point) => sum + point.cpu, 0) / bucket.length;
      points.push({ t: bucket[bucket.length - 1].t, cpu: Math.round(cpu * 10) / 10 });
    }

    res.json({
      range,
      unit: '%',
      points,
      totals: {
        cpu: points.length ? points[points.length - 1].cpu : null,
        peak: points.length ? Math.max(...points.map((point) => point.cpu)) : null,
      },
    });
  });

  // --- GitHub-Webhook ---------------------------------------------------
  // Öffentlicher Endpunkt ohne Login. GitHub signiert den Body mit dem
  // Webhook-Secret; nur veröffentlichte Releases werden weitergegeben.
  app.post(GITHUB_WEBHOOK_PATH, async (req, res) => {
    try {
      const event = String(req.get('x-github-event') ?? '');
      const payload = req.body ?? {};

      if (event === 'ping') return res.json({ ok: true, message: 'pong' });
      if (event !== 'release') return res.status(204).end();

      const repo = findRepoForPayload(payload);
      if (!repo) return res.status(404).json({ error: 'Repository ist nicht verknüpft.' });

      const secret = process.env.GITHUB_WEBHOOK_SECRET || repo.secret;
      const signature = req.get('x-hub-signature-256') || req.get('x-hub-signature');
      if (secret) {
        if (!verifySignature(secret, req.rawBody, signature)) {
          if (!signature) {
            console.warn(
              `[WebUI] GitHub-Webhook für ${repo.fullName} ohne Signatur-Header empfangen. ` +
                'In GitHub muss ein Webhook-Secret gesetzt sein.',
            );
          } else {
            console.warn(
              `[WebUI] GitHub-Signatur ungültig für ${repo.fullName}. ` +
                'Das Webhook-Secret in GitHub muss dem im Control Center angezeigten Secret entsprechen.',
            );
          }
          return res.status(401).json({
            error: 'Signatur ungültig.',
            hint: 'Webhook-Secret in GitHub an das im Control Center angezeigte Secret anpassen.',
          });
        }
      } else {
        console.warn(
          `[WebUI] GitHub-Webhook für ${repo.fullName} ohne hinterlegtes Secret – Signatur wird nicht geprüft.`,
        );
      }

      const delivery = req.get('x-github-delivery');
      if (isDuplicateDelivery(delivery)) {
        return res.json({ ok: true, duplicate: true });
      }

      const action = String(payload.action ?? '');
      const release = payload.release;
      if (!release || release.draft) return res.status(204).end();
      if (action !== 'published' && action !== 'released') return res.status(204).end();

      markDelivery(delivery);
      await postGithubRelease(client, repo, release);

      recordActivity({
        kind: 'system',
        title: `GitHub-Release ${repo.fullName}`,
        detail: release.tag_name || release.name || 'Neues Release',
      });
      console.log(`[WebUI] GitHub-Release ${repo.fullName} ${release.tag_name} veröffentlicht.`);
      res.json({ ok: true });
    } catch (error) {
      console.error('[WebUI] GitHub-Webhook fehlgeschlagen:', error.message);
      res.status(500).json({ error: 'Release konnte nicht veröffentlicht werden.' });
    }
  });

  const githubWebhookUrl = `${publicUrl}${GITHUB_WEBHOOK_PATH}`;

  // Richtet den GitHub-Webhook automatisch ein bzw. repariert ihn, sofern ein
  // GITHUB_TOKEN mit Repository-Administration vorhanden ist. Ohne Token muss
  // das Secret manuell in GitHub hinterlegt werden.
  async function tryProvisionWebhook(repo) {
    if (!process.env.GITHUB_TOKEN) {
      return {
        configured: false,
        error:
          'Kein GITHUB_TOKEN gesetzt. Webhook-URL und Secret manuell in GitHub eintragen ' +
          '(Settings → Webhooks → Add webhook).',
      };
    }

    try {
      const result = await provisionGithubWebhook(repo, {
        token: process.env.GITHUB_TOKEN,
        webhookUrl: githubWebhookUrl,
      });
      console.log(
        `[WebUI] GitHub-Webhook für ${repo.fullName} ${result.created ? 'angelegt' : 'aktualisiert'}.`,
      );
      return { configured: true, error: null };
    } catch (error) {
      console.warn(
        `[WebUI] GitHub-Webhook für ${repo.fullName} konnte nicht eingerichtet werden: ${error.message}`,
      );
      return { configured: false, error: error.message };
    }
  }

  // Ist ein GitHub-Token hinterlegt, bestehende Webhooks beim Start angleichen,
  // damit URL und Secret auch ohne manuellen Eingriff passen.
  if (process.env.GITHUB_TOKEN) {
    for (const repo of listGithubRepos()) {
      tryProvisionWebhook(repo).catch(() => {});
    }
  }

  app.get('/api/github/repos', requireAuth, (req, res) => {
    const repos = listGithubRepos().map((repo) => ({
      id: repo.id,
      fullName: repo.fullName,
      htmlUrl: repo.htmlUrl,
      description: repo.description ?? null,
      private: Boolean(repo.private),
      channelId: repo.channelId,
      secret: repo.secret,
      addedAt: repo.addedAt ?? null,
      addedBy: repo.addedBy ?? null,
    }));
    res.json({ repos, webhookUrl: githubWebhookUrl, defaultChannelId: GITHUB_RELEASE_CHANNEL });
  });

  app.post('/api/github/repos', requireAuth, async (req, res) => {
    const fullName = String(req.body?.fullName ?? '').trim();
    const channelId = String(req.body?.channelId ?? '').trim() || GITHUB_RELEASE_CHANNEL;

    if (!isSnowflake(channelId)) {
      return res.status(400).json({ error: 'Bitte eine gültige Discord-Kanal-ID angeben.' });
    }

    try {
      const repo = await addGithubRepo({
        fullName,
        channelId,
        addedBy: req.session?.user?.displayName ?? 'Verwaltung',
        token: process.env.GITHUB_TOKEN,
      });
      recordActivity({
        kind: 'system',
        title: 'GitHub-Repository verknüpft',
        detail: repo.fullName,
      });
      const webhook = await tryProvisionWebhook(repo);
      res.json({ repo: { ...repo, webhookUrl: githubWebhookUrl }, webhook });
    } catch (error) {
      res.status(400).json({ error: error.message });
    }
  });

  // Secret bzw. Zielkanal eines verknüpften Repositories anpassen. So lässt
  // sich ein bereits in GitHub hinterlegtes Secret übernehmen.
  app.patch('/api/github/repos/:id', requireAuth, (req, res) => {
    const repo = updateGithubRepo(req.params.id, {
      secret: req.body?.secret,
      channelId: req.body?.channelId,
    });
    if (!repo) return res.status(404).json({ error: 'Repository nicht gefunden.' });

    recordActivity({
      kind: 'system',
      title: 'GitHub-Repository aktualisiert',
      detail: repo.fullName,
    });
    res.json({ repo: { ...repo, webhookUrl: githubWebhookUrl } });
  });

  // Webhook in GitHub anlegen oder aktualisieren (benötigt GITHUB_TOKEN).
  app.post('/api/github/repos/:id/webhook', requireAuth, async (req, res) => {
    const repo = getGithubRepo(req.params.id);
    if (!repo) return res.status(404).json({ error: 'Repository nicht gefunden.' });

    const result = await tryProvisionWebhook(repo);
    if (!result.configured) {
      return res.status(400).json({
        error: result.error,
        webhookUrl: githubWebhookUrl,
        secret: repo.secret,
      });
    }
    res.json({ ok: true });
  });

  app.delete('/api/github/repos/:id', requireAuth, (req, res) => {
    const removed = removeGithubRepo(req.params.id);
    if (!removed) return res.status(404).json({ error: 'Repository nicht gefunden.' });

    recordActivity({
      kind: 'system',
      title: 'GitHub-Repository entfernt',
      detail: removed.fullName,
    });
    res.json({ ok: true });
  });

  app.post('/api/github/repos/:id/test', requireAuth, async (req, res) => {
    const repo = getGithubRepo(req.params.id);
    if (!repo) return res.status(404).json({ error: 'Repository nicht gefunden.' });

    const sample = {
      tag_name: 'v0.0.0-test',
      name: 'Test-Release',
      body: 'Dies ist eine Testnachricht aus dem AeroTex Control Center.\n\n- Formatierung\n- Button zum Release',
      html_url: repo.htmlUrl,
      prerelease: false,
      draft: false,
      published_at: new Date().toISOString(),
      author: { login: 'aerotex', avatar_url: null },
    };

    try {
      await postGithubRelease(client, repo, sample);
      res.json({ ok: true });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post('/api/bot/restart', requireAuth, (req, res) => {
    if (!client?.isReady?.()) {
      return res.status(503).json({ error: 'Der Bot ist derzeit nicht verbunden.' });
    }
    if (!discordToken) {
      return res.status(500).json({ error: 'Kein Discord-Token konfiguriert.' });
    }

    const actor = req.session?.user?.displayName ?? 'Verwaltung';
    res.json({ ok: true });

    recordActivity({
      kind: 'system',
      title: 'Bot-Verbindung neu aufgebaut.',
      detail: `ausgelöst von ${actor}`,
    });

    // Discord-Verbindung trennen und neu aufbauen. Die Verwaltung bleibt
    // erreichbar, weil der Node-Prozess weiterläuft.
    setTimeout(() => {
      try {
        client.destroy();
      } catch {}

      client.login(discordToken)
        .then(() => console.log('[WebUI] Bot-Verbindung erfolgreich neu aufgebaut.'))
        .catch((error) => console.error('[WebUI] Neustart fehlgeschlagen:', error.message));
    }, 250);
  });

  app.get('/api/discord/structure', requireAuth, (req, res) => {
    const structure = channelGroupedStructure(client);
    if (!structure) return res.status(503).json({ error: 'Bot ist noch nicht bereit.' });
    res.json(structure);
  });

  app.get('/api/channels/:channelId/messages', requireAuth, async (req, res) => {
    const { channelId } = req.params;
    const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 100);
    const after = typeof req.query.after === 'string' && /^\d{5,25}$/.test(req.query.after)
      ? req.query.after
      : null;

    try {
      const channel = await client.channels.fetch(channelId).catch(() => null);
      if (!channel?.isTextBased?.()) {
        return res.status(404).json({ error: 'Kanal nicht gefunden.' });
      }

      const messages = await fetchMessages(channel, { limit, after });
      res.json({
        channel: { id: channel.id, name: channel.name },
        messages,
      });
    } catch (error) {
      console.error('[WebUI] Nachrichten laden fehlgeschlagen:', error.message);
      res.status(500).json({ error: 'Nachrichten konnten nicht geladen werden.' });
    }
  });

  app.post('/api/bot/send', requireAuth, async (req, res) => {
    const { channelId, content } = req.body ?? {};
    if (!channelId || !content) {
      return res.status(400).json({ error: 'channelId und content sind erforderlich.' });
    }
    try {
      const channel = await client.channels.fetch(channelId).catch(() => null);
      if (!channel?.isTextBased?.()) {
        return res.status(404).json({ error: 'Kanal nicht gefunden oder nicht beschreibbar.' });
      }
      const message = await channel.send(String(content).slice(0, 2000));
      res.json({ success: true, messageId: message.id });
    } catch (error) {
      console.error('[WebUI] Senden fehlgeschlagen:', error.message);
      res.status(500).json({ error: 'Nachricht konnte nicht gesendet werden.' });
    }
  });

  // --- Mitglieder -------------------------------------------------------

  const guildOf = () => client?.guilds?.cache?.first() ?? null;

  async function resolveMember(userId) {
    const guild = guildOf();
    if (!guild) return { error: 'Bot ist noch nicht bereit.', status: 503 };
    const member = await guild.members.fetch(userId).catch(() => null);
    if (!member) return { error: 'Mitglied nicht gefunden.', status: 404 };
    return { guild, member };
  }

  app.get('/api/members', requireAuth, async (req, res) => {
    const guild = guildOf();
    if (!guild) return res.status(503).json({ error: 'Bot ist noch nicht bereit.' });

    try {
      const force = req.query.force === '1';
      let members;

      if (!force && memberCache.data && Date.now() - memberCache.at < MEMBER_CACHE_TTL) {
        members = memberCache.data;
      } else {
        let collected = [...guild.members.cache.values()];
        if (collected.length < guild.memberCount) {
          const fetched = await guild.members.fetch().catch(() => null);
          if (fetched) collected = [...fetched.values()];
        }

        const dbMap = await loadDbProfiles();
        members = collected
          .filter((member) => !member.user.bot)
          .map((member) => memberPayload(member, guild, dbMap))
          .sort((a, b) => {
            const posA = a.roles[0]?.position ?? -1;
            const posB = b.roles[0]?.position ?? -1;
            if (posA !== posB) return posB - posA;
            return a.displayName.localeCompare(b.displayName, 'de');
          });

        const activeIds = new Set(members.map((member) => String(member.id)));
        for (const [uid, row] of dbMap) {
          if (activeIds.has(String(uid))) continue;
          if (row.status !== 'left') continue;

          const history = Array.isArray(row.mod_history) ? row.mod_history : [];
          members.push({
            id: String(uid),
            username: row.username ?? String(uid),
            displayName: row.display_name ?? row.username ?? String(uid),
            handle: `@${row.username ?? uid}`,
            avatar: row.avatar ?? null,
            bot: false,
            joinedAt: row.joined_at ? new Date(row.joined_at).getTime() : null,
            createdAt: null,
            roles: [],
            highestRoleId: null,
            status: 'left',
            leftAt: row.left_at ? new Date(row.left_at).getTime() : null,
            db: {
              known: true,
              username: row.username ?? null,
              actions: history.length,
              warnings: 0,
              strikes: 0,
              lastAction: null,
            },
          });
        }

        memberCache = { at: Date.now(), data: members };
      }

      const counts = new Map();
      for (const member of members) {
        for (const role of member.roles) {
          counts.set(role.id, (counts.get(role.id) ?? 0) + 1);
        }
      }

      const roles = [...guild.roles.cache.values()]
        .filter((role) => role.id !== guild.id)
        .sort((a, b) => b.position - a.position)
        .map((role) => ({
          id: role.id,
          name: role.name,
          color: roleColor(role),
          position: role.position,
          count: counts.get(role.id) ?? 0,
        }))
        .filter((role) => role.count > 0);

      res.json({
        guild: {
          id: guild.id,
          name: guild.name,
          icon: guild.iconURL?.({ extension: 'png', size: 128 }) ?? null,
          memberCount: guild.memberCount,
        },
        total: members.length,
        roles,
        members,
        cachedAt: memberCache.at,
      });
    } catch (error) {
      console.error('[WebUI] Mitglieder laden fehlgeschlagen:', error.message);
      res.status(500).json({ error: 'Mitglieder konnten nicht geladen werden.' });
    }
  });

  app.get('/api/members/:userId/history', requireAuth, async (req, res) => {
    const { userId } = req.params;
    const resolved = await resolveMember(userId);
    if (resolved.error) return res.status(resolved.status).json({ error: resolved.error });

    try {
      const dbMap = await loadDbProfiles();
      const row = dbMap.get(userId);
      const history = Array.isArray(row?.mod_history) ? row.mod_history : [];

      res.json({
        member: memberPayload(resolved.member, resolved.guild, dbMap),
        warnings: getWarnings(resolved.guild.id, userId),
        strikes: getStrikes(resolved.guild.id, userId).length,
        history: history.map((entry) => ({
          action: entry.action ?? null,
          reason: entry.reason ?? null,
          duration: entry.duration ?? null,
          at: entry.created_at ?? null,
        })),
        known: Boolean(row),
      });
    } catch (error) {
      console.error('[WebUI] Akte laden fehlgeschlagen:', error.message);
      res.status(500).json({ error: 'Akte konnte nicht geladen werden.' });
    }
  });

  app.post('/api/members/:userId/warn', requireAuth, async (req, res) => {
    const reason = String(req.body?.reason ?? '').trim();
    if (!reason) return res.status(400).json({ error: 'Grund ist erforderlich.' });

    const resolved = await resolveMember(req.params.userId);
    if (resolved.error) return res.status(resolved.status).json({ error: resolved.error });

    const { guild, member } = resolved;
    if (member.id === guild.ownerId) {
      return res.status(400).json({ error: 'Der Serverinhaber kann nicht verwarnt werden.' });
    }

    try {
      const trimmed = reason.slice(0, 500);
      const warnings = addWarning(guild.id, member.id, null, trimmed);
      const delivered = await sendMemberNotice(member, {
        title: '⚠️ Verwarnung',
        color: 0xca8a04,
        reason: trimmed,
      });

      await saveUser(member.id, member.user.username).catch(() => {});
      await saveModAction(member.id, guild.id, 'warn', trimmed).catch(() => {});
      await logMod(client, {
        kind: 'warn',
        action: 'Verwarnung (WebUI)',
        userId: member.id,
        reason: trimmed,
        extra: [
          { name: 'Von', value: actorName(req), inline: true },
          { name: 'Verwarnungen', value: String(warnings.length), inline: true },
          { name: 'Hinweis', value: delivered ? 'zugestellt' : 'nicht zugestellt', inline: true },
        ],
      });

      memberCache = { at: 0, data: null };
      recordDm({
        userId: member.id,
        username: member.user.username,
        displayName: member.displayName,
        avatar: member.user.displayAvatarURL?.({ extension: 'png', size: 64 }) ?? null,
        content: `Verwarnung: ${trimmed}`,
        direction: 'out',
      });

      res.json({ ok: true, warnings: warnings.length, delivered });
    } catch (error) {
      console.error('[WebUI] Verwarnung fehlgeschlagen:', error.message);
      res.status(500).json({ error: 'Verwarnung konnte nicht gespeichert werden.' });
    }
  });

  app.post('/api/members/:userId/timeout', requireAuth, async (req, res) => {
    const minutes = Math.min(
      Math.max(Math.round(Number(req.body?.minutes) || 0), 1),
      MAX_TIMEOUT_MINUTES,
    );
    const reason = String(req.body?.reason ?? '').trim() || 'Ohne Begründung';

    const resolved = await resolveMember(req.params.userId);
    if (resolved.error) return res.status(resolved.status).json({ error: resolved.error });

    const { guild, member } = resolved;
    if (member.id === guild.ownerId) {
      return res.status(400).json({ error: 'Der Serverinhaber kann keine Auszeit erhalten.' });
    }

    try {
      await member.timeout(minutes * 60_000, reason.slice(0, 400));
      const duration = formatMinutes(minutes);
      const delivered = await sendMemberNotice(member, {
        title: '⏳ Auszeit',
        color: 0x9a3412,
        reason,
        duration,
      });

      await saveUser(member.id, member.user.username).catch(() => {});
      await saveModAction(member.id, guild.id, 'timeout', reason, duration).catch(() => {});
      await logMod(client, {
        kind: 'timeout',
        action: 'Auszeit (WebUI)',
        userId: member.id,
        reason,
        duration,
        extra: [{ name: 'Von', value: actorName(req), inline: true }],
      });

      memberCache = { at: 0, data: null };
      res.json({ ok: true, delivered, duration });
    } catch (error) {
      console.error('[WebUI] Auszeit fehlgeschlagen:', error.message);
      res.status(500).json({ error: 'Auszeit konnte nicht gesetzt werden.' });
    }
  });

  app.post('/api/members/:userId/kick', requireAuth, async (req, res) => {
    const reason = String(req.body?.reason ?? '').trim() || 'Ohne Begründung';

    const resolved = await resolveMember(req.params.userId);
    if (resolved.error) return res.status(resolved.status).json({ error: resolved.error });

    const { guild, member } = resolved;
    if (member.id === guild.ownerId) {
      return res.status(400).json({ error: 'Der Serverinhaber kann nicht gekickt werden.' });
    }

    const me = guild.members.me;
    if (me && member.roles.highest.position >= me.roles.highest.position) {
      return res.status(403).json({ error: 'Die Bot-Rolle steht nicht über diesem Mitglied.' });
    }

    try {
      const delivered = await sendMemberNotice(member, {
        title: '👋 Vom Server entfernt',
        color: 0xb45309,
        reason,
      });
      await member.kick(reason.slice(0, 400));

      await saveUser(member.id, member.user.username).catch(() => {});
      await saveModAction(member.id, guild.id, 'kick', reason).catch(() => {});
      await logMod(client, {
        kind: 'warn',
        action: 'Kick (WebUI)',
        userId: member.id,
        reason,
        extra: [{ name: 'Von', value: actorName(req), inline: true }],
      });

      memberCache = { at: 0, data: null };
      res.json({ ok: true, delivered });
    } catch (error) {
      console.error('[WebUI] Kick fehlgeschlagen:', error.message);
      res.status(500).json({ error: 'Mitglied konnte nicht gekickt werden.' });
    }
  });

  app.post('/api/members/:userId/ban', requireAuth, async (req, res) => {
    const reason = String(req.body?.reason ?? '').trim() || 'Ohne Begründung';
    const deleteSeconds = Math.min(Math.max(Math.round(Number(req.body?.deleteSeconds) || 0), 0), 604_800);

    const resolved = await resolveMember(req.params.userId);
    if (resolved.error) return res.status(resolved.status).json({ error: resolved.error });

    const { guild, member } = resolved;
    if (member.id === guild.ownerId) {
      return res.status(400).json({ error: 'Der Serverinhaber kann nicht gebannt werden.' });
    }

    const me = guild.members.me;
    if (me && member.roles.highest.position >= me.roles.highest.position) {
      return res.status(403).json({ error: 'Die Bot-Rolle steht nicht über diesem Mitglied.' });
    }

    try {
      const delivered = await sendMemberNotice(member, {
        title: '🔨 Bann',
        color: 0x7f1d1d,
        reason,
      });

      await member.ban({ reason: reason.slice(0, 400), deleteMessageSeconds: deleteSeconds });

      await saveUser(member.id, member.user.username).catch(() => {});
      await saveModAction(member.id, guild.id, 'ban', reason).catch(() => {});
      await logMod(client, {
        kind: 'severe',
        action: 'Bann (WebUI)',
        userId: member.id,
        reason,
        extra: [{ name: 'Von', value: actorName(req), inline: true }],
      });

      memberCache = { at: 0, data: null };
      res.json({ ok: true, delivered });
    } catch (error) {
      console.error('[WebUI] Bann fehlgeschlagen:', error.message);
      res.status(500).json({ error: 'Mitglied konnte nicht gebannt werden.' });
    }
  });

  // --- Posteingang (DMs) ------------------------------------------------

  app.get('/api/inbox', requireAuth, async (req, res) => {
    // DM-Kanäle, die Discord noch im Cache hat, in den Posteingang übernehmen.
    for (const channel of client?.channels?.cache?.values?.() ?? []) {
      if (channel.type !== ChannelType.DM || !channel.recipient) continue;
      const recipient = channel.recipient;
      if (recipient.bot || recipient.id === client?.user?.id) continue;
      const last = channel.lastMessage ?? null;
      refreshDm({
        userId: recipient.id,
        username: recipient.username,
        displayName: recipient.globalName ?? recipient.username,
        avatar: recipient.displayAvatarURL?.({ extension: 'png', size: 64 }) ?? null,
        content: last ? last.content : null,
        at: last ? last.createdTimestamp : null,
        direction: last ? (last.author?.id === client?.user?.id ? 'out' : 'in') : null,
      });
    }

    const conversations = listDms()
      .map((entry) => {
        const member = guildOf()?.members?.cache?.get(entry.id) ?? null;
        const username = entry.username ?? entry.id;
        return {
          id: entry.id,
          username,
          displayName: entry.displayName ?? username,
          handle: `@${username}`,
          avatar:
            member?.user?.displayAvatarURL?.({ extension: 'png', size: 64 }) ?? entry.avatar ?? null,
          lastAt: entry.lastAt ?? null,
          lastMessage: entry.lastMessage ?? '',
          lastDirection: entry.lastDirection ?? 'in',
          unread: entry.unread ?? 0,
          inGuild: Boolean(member),
        };
      })
      .sort((a, b) => (b.lastAt ?? 0) - (a.lastAt ?? 0));

    res.json({ conversations, unread: unreadDmCount() });
  });

  app.get('/api/inbox/:userId/messages', requireAuth, async (req, res) => {
    const { userId } = req.params;
    if (!/^\d{5,25}$/.test(userId)) {
      return res.status(400).json({ error: 'Ungültige Nutzer-ID.' });
    }

    try {
      const user = await client.users.fetch(userId).catch(() => null);
      if (!user) return res.status(404).json({ error: 'Nutzer nicht gefunden.' });

      const channel = await user.createDM().catch(() => null);
      if (!channel) {
        return res.status(403).json({ error: 'DM-Kanal konnte nicht geöffnet werden.' });
      }

      const messages = await fetchMessages(channel, { limit: 50 });
      markDmRead(userId);

      const last = messages[messages.length - 1];
      refreshDm({
        userId: user.id,
        username: user.username,
        displayName: user.globalName ?? user.username,
        avatar: user.displayAvatarURL?.({ extension: 'png', size: 64 }) ?? null,
        content: last ? last.content : null,
        at: last ? last.createdTimestamp : Date.now(),
        direction: last ? (last.author?.id === client?.user?.id ? 'out' : 'in') : null,
      });

      res.json({
        user: {
          id: user.id,
          username: user.username,
          displayName: user.globalName ?? user.username,
          avatar: user.displayAvatarURL?.({ extension: 'png', size: 64 }) ?? null,
        },
        channelId: channel.id,
        messages,
      });
    } catch (error) {
      console.error('[WebUI] DM laden fehlgeschlagen:', error.message);
      res.status(500).json({ error: 'Nachrichten konnten nicht geladen werden.' });
    }
  });

  app.post('/api/inbox/:userId/send', requireAuth, async (req, res) => {
    const { userId } = req.params;
    const content = String(req.body?.content ?? '').trim();
    if (!content) return res.status(400).json({ error: 'Nachricht ist leer.' });

    try {
      const user = await client.users.fetch(userId).catch(() => null);
      if (!user) return res.status(404).json({ error: 'Nutzer nicht gefunden.' });

      const channel = await user.createDM().catch(() => null);
      if (!channel) {
        return res.status(403).json({ error: 'DM-Kanal konnte nicht geöffnet werden.' });
      }

      const message = await channel.send({ content: content.slice(0, 2000), allowedMentions: { parse: [] } });

      recordDm({
        userId: user.id,
        username: user.username,
        displayName: user.globalName ?? user.username,
        avatar: user.displayAvatarURL?.({ extension: 'png', size: 64 }) ?? null,
        content,
        direction: 'out',
      });

      res.json({ ok: true, messageId: message.id });
    } catch (error) {
      console.error('[WebUI] DM senden fehlgeschlagen:', error.message);
      res.status(500).json({ error: 'Nachricht konnte nicht gesendet werden.' });
    }
  });

  // --- Tickets ----------------------------------------------------------

  const TICKET_CATEGORY_ID = configChannelId('ticketCategory');

  // Baut einen einheitlichen Listeneintrag für ein Ticket – aus dem gespeicherten
  // Datensatz und/oder dem Discord-Kanal (z. B. Einspruch-Tickets ohne Datensatz).
  async function ticketListItem(guild, channelId, record, channel) {
    let ownerId = record?.userId ?? null;

    if (!ownerId && channel?.permissionOverwrites?.cache) {
      const botId = guild.members.me?.id ?? client?.user?.id;
      for (const [id, overwrite] of channel.permissionOverwrites.cache) {
        if (overwrite.type !== OverwriteType.Member) continue;
        if (id === botId) continue;
        if (overwrite.allow.has(PermissionFlagsBits.ViewChannel)) {
          ownerId = id;
          break;
        }
      }
    }

    let user = null;
    if (ownerId) {
      user =
        client?.users?.cache?.get(ownerId) ??
        (await client.users.fetch(ownerId).catch(() => null));
    }

    return {
      id: channelId,
      channelId,
      name: channel?.name ?? null,
      status: record?.status ?? (channel ? 'open' : 'closed'),
      reason: record?.reason ?? null,
      openedAt: record?.openedAt ?? channel?.createdTimestamp ?? null,
      closedAt: record?.closedAt ?? null,
      userId: ownerId,
      username: user?.username ?? null,
      displayName: user?.globalName ?? user?.username ?? null,
      handle: user ? `@${user.username}` : null,
      avatar: user?.displayAvatarURL?.({ extension: 'png', size: 64 }) ?? null,
      inGuild: ownerId ? guild.members.cache.has(ownerId) : false,
      exists: Boolean(channel),
    };
  }

  app.get('/api/tickets', requireAuth, async (req, res) => {
    const guild = guildOf();
    if (!guild) return res.status(503).json({ error: 'Bot ist noch nicht bereit.' });

    try {
      const records = listTicketRecords();
      const channelIds = new Set(Object.keys(records));

      for (const channel of guild.channels.cache.values()) {
        if (TICKET_CATEGORY_ID && channel.parentId === TICKET_CATEGORY_ID) {
          channelIds.add(channel.id);
        }
      }

      const tickets = [];
      for (const channelId of channelIds) {
        const record = records[channelId] ?? null;
        if (record?.guildId && guild.id && record.guildId !== guild.id) continue;
        const channel = guild.channels.cache.get(channelId) ?? null;
        // Ohne Kanal gibt es nichts anzuzeigen (gelöschte/geschlossene Tickets).
        if (!channel) continue;
        tickets.push(await ticketListItem(guild, channelId, record, channel));
      }

      tickets.sort((a, b) => {
        if (a.status !== b.status) return a.status === 'open' ? -1 : 1;
        return (b.openedAt ?? 0) - (a.openedAt ?? 0);
      });

      res.json({ tickets });
    } catch (error) {
      console.error('[WebUI] Tickets laden fehlgeschlagen:', error.message);
      res.status(500).json({ error: 'Tickets konnten nicht geladen werden.' });
    }
  });

  app.get('/api/tickets/:channelId/messages', requireAuth, async (req, res) => {
    const guild = guildOf();
    if (!guild) return res.status(503).json({ error: 'Bot ist noch nicht bereit.' });

    const { channelId } = req.params;
    if (!isSnowflake(channelId)) return res.status(400).json({ error: 'Ungültige Kanal-ID.' });

    try {
      const channel = await guild.channels.fetch(channelId).catch(() => null);
      if (!channel || !channel.isTextBased?.()) {
        return res.status(404).json({ error: 'Ticket nicht gefunden.' });
      }

      const record = listTicketRecords()[channelId] ?? null;
      const messages = await fetchMessages(channel, { limit: 50 });

      res.json({
        ticket: await ticketListItem(guild, channelId, record, channel),
        messages,
      });
    } catch (error) {
      console.error('[WebUI] Ticket laden fehlgeschlagen:', error.message);
      res.status(500).json({ error: 'Nachrichten konnten nicht geladen werden.' });
    }
  });

  app.post('/api/tickets/:channelId/send', requireAuth, async (req, res) => {
    const guild = guildOf();
    if (!guild) return res.status(503).json({ error: 'Bot ist noch nicht bereit.' });

    const { channelId } = req.params;
    const content = String(req.body?.content ?? '').trim();
    if (!content) return res.status(400).json({ error: 'Nachricht ist leer.' });
    if (!isSnowflake(channelId)) return res.status(400).json({ error: 'Ungültige Kanal-ID.' });

    try {
      const channel = await guild.channels.fetch(channelId).catch(() => null);
      if (!channel || !channel.isTextBased?.()) {
        return res.status(404).json({ error: 'Ticket nicht gefunden.' });
      }

      const message = await channel.send({
        content: content.slice(0, 2000),
        allowedMentions: { parse: [] },
      });

      res.json({ ok: true, messageId: message.id });
    } catch (error) {
      console.error('[WebUI] Ticket senden fehlgeschlagen:', error.message);
      res.status(500).json({ error: 'Nachricht konnte nicht gesendet werden.' });
    }
  });

  app.post('/api/tickets', requireAuth, async (req, res) => {
    const guild = guildOf();
    if (!guild) return res.status(503).json({ error: 'Bot ist noch nicht bereit.' });

    const userId = String(req.body?.userId ?? '').trim();
    const reason = String(req.body?.reason ?? '').trim();
    if (!isSnowflake(userId)) return res.status(400).json({ error: 'Ungültige Nutzer-ID.' });

    try {
      const user = await client.users.fetch(userId).catch(() => null);
      if (!user) return res.status(404).json({ error: 'Nutzer nicht gefunden.' });

      const existingId = Object.entries(listTicketRecords()).find(
        ([, ticket]) =>
          ticket.guildId === guild.id && ticket.userId === user.id && ticket.status === 'open',
      )?.[0];

      if (existingId && guild.channels.cache.has(existingId)) {
        return res.status(409).json({
          error: 'Für dieses Mitglied ist bereits ein Ticket offen.',
          channelId: existingId,
        });
      }

      const channel = await createTicketChannel(guild, user, reason || 'Über das WebUI erstellt.');
      res.json({ ok: true, channelId: channel.id });
    } catch (error) {
      console.error('[WebUI] Ticket erstellen fehlgeschlagen:', error.message);
      res.status(500).json({ error: error.message || 'Ticket konnte nicht erstellt werden.' });
    }
  });

  app.post('/api/tickets/:channelId/close', requireAuth, async (req, res) => {
    const guild = guildOf();
    if (!guild) return res.status(503).json({ error: 'Bot ist noch nicht bereit.' });

    const { channelId } = req.params;
    if (!isSnowflake(channelId)) return res.status(400).json({ error: 'Ungültige Kanal-ID.' });

    try {
      const channel = await guild.channels.fetch(channelId).catch(() => null);
      if (!channel) return res.status(404).json({ error: 'Ticket nicht gefunden.' });

      const sessionUser = req.session?.user ?? null;
      const closedBy = {
        id: sessionUser?.id ?? client?.user?.id ?? null,
        tag: sessionUser?.username ?? client?.user?.username ?? 'WebUI',
        username: sessionUser?.username ?? client?.user?.username ?? 'WebUI',
      };

      await closeTicketChannel(channel, closedBy);
      res.json({ ok: true });
    } catch (error) {
      console.error('[WebUI] Ticket schließen fehlgeschlagen:', error.message);
      res.status(500).json({ error: 'Ticket konnte nicht geschlossen werden.' });
    }
  });

  // --- Pages ------------------------------------------------------------

  app.get('/', requireAuth, async (req, res) => {
    try {
      const html = await fs.readFile(path.join(process.cwd(), 'src', 'admin-dashboard.html'), 'utf8');
      res.type('html').send(html);
    } catch (e) {
      res.status(500).send('Dashboard-Datei nicht gefunden.');
    }
  });

  const PORT = adminConfig.admin.port || 8080;
  // Auslastung sofort und danach regelmäßig messen.
  sampleMetrics(client);
  const metricsTimer = setInterval(() => sampleMetrics(client), METRICS_INTERVAL);
  metricsTimer.unref?.();

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[WebUI] Aerotex Verwaltung läuft auf ${publicUrl}/ (intern http://0.0.0.0:${PORT}/)`);
  });

  return app;
}

export default initializeAdmin;
