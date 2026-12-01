import express from 'express';
import session from 'express-session';
import passport from 'passport';
import OpenIDConnectStrategy from 'passport-openidconnect';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
} from 'discord.js';
import { addWarning, getStrikes, getWarnings } from './lib/automod.js';
import { listDms, markDmRead, recordDm, refreshDm, unreadDmCount } from './lib/inbox.js';
import { logMod } from './lib/modlog.js';
import { getSupabaseClient, loadDbProfiles as loadSupabaseProfiles, saveModAction, saveUser } from './lib/supabase.js';

const LOGGED_OUT_COOKIE = 'aerotex_logged_out';
const MEMBER_CACHE_TTL = 60_000;
const MAX_TIMEOUT_MINUTES = 40_320;

function readCookie(req, name) {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return decodeURIComponent(rest.join('='));
  }
  return null;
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

  if (!adminConfig || !adminConfig.admin || !adminConfig.admin.auth) {
    console.error('[WebUI] KRITISCHER FEHLER: admin.auth-Sektion in admin-config.json fehlt.');
    return null;
  }

  const auth = adminConfig.admin.auth;

  // Öffentliche Adresse der Verwaltung. Steht die Oberfläche hinter einem
  // Reverse Proxy, muss diese URL für den OIDC-Redirect und sichere Cookies
  // bekannt sein. Reihenfolge: Umgebungsvariable, admin-config.json, Standard.
  const publicUrl = String(
    process.env.ADMIN_PUBLIC_URL
      || adminConfig.admin.publicUrl
      || 'https://management.aerotex.maximilian-grimm.de',
  ).replace(/\/+$/, '');
  const secureCookies = adminConfig.admin.secureCookies ?? publicUrl.startsWith('https://');
  const trustProxy = adminConfig.admin.trustProxy ?? 1;

  if (publicUrl.startsWith('http://') && !/^http:\/\/(localhost|127\.0\.0\.1)/.test(publicUrl)) {
    console.warn(
      `[WebUI] WARNUNG: publicUrl ist ${publicUrl} (http). Der OIDC-Callback wird aus der Anfrage abgeleitet; ` +
      'für sichere Cookies sollte in admin-config.json bzw. ADMIN_PUBLIC_URL die https-Adresse stehen.',
    );
  }

  const app = express();
  app.set('trust proxy', trustProxy);
  app.use(express.json());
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

  app.use(passport.initialize());
  app.use(passport.session());

  passport.serializeUser((user, done) => done(null, user));
  passport.deserializeUser((obj, done) => done(null, obj));

  passport.use(new OpenIDConnectStrategy({
    issuer: auth.issuer,
    authorizationURL: auth.authorizationEndpoint,
    tokenURL: auth.tokenEndpoint,
    userInfoURL: auth.userInfoEndpoint,
    clientID: auth.clientId,
    clientSecret: auth.clientSecret,
    callbackURL: `${publicUrl}/auth/callback`,
    proxy: true,
    // "openid" hängt passport-openidconnect selbst an, sonst steht es doppelt
    // in der Authorize-URL.
    scope: ['profile', 'email'],
  }, (_issuer, profile, done) => done(null, profile)));

  // Der OIDC-Callback muss exakt der URL entsprechen, die im Browser
  // aufgerufen wurde – sonst lehnt der Identity Provider mit 401 ab. Er wird
  // deshalb aus der Anfrage abgeleitet (trust proxy -> https über
  // X-Forwarded-Proto) und nicht aus einem evtl. veralteten publicUrl.
  const callbackUrlFor = (req) => `${req.protocol}://${req.get('host')}/auth/callback`;

  app.get('/auth/login', (req, res, next) => {
    res.clearCookie(LOGGED_OUT_COOKIE, { path: '/' });
    passport.authenticate('openidconnect', { callbackURL: callbackUrlFor(req) })(req, res, next);
  });
  app.get('/auth/callback', (req, res, next) => {
    passport.authenticate('openidconnect', {
      callbackURL: callbackUrlFor(req),
      successRedirect: '/',
      failureRedirect: '/auth/login',
    })(req, res, next);
  });

  // Nur die lokale Sitzung beenden – der Identity Provider bleibt angemeldet.
  app.get('/auth/logout', (req, res) => {
    const finish = () => {
      const done = () => {
        res.clearCookie('connect.sid', { path: '/', httpOnly: true, sameSite: 'lax' });
        // Marker, damit ein erneuter Aufruf von "/" nicht sofort wieder
        // über die SSO-Sitzung des IdP einloggt.
        res.cookie(LOGGED_OUT_COOKIE, '1', {
          path: '/',
          httpOnly: true,
          sameSite: 'lax',
          secure: secureCookies,
          maxAge: 60 * 60 * 1000,
        });
        res.redirect('/logged-out');
      };
      if (req.session) req.session.destroy(done);
      else done();
    };

    if (typeof req.logout === 'function') req.logout(finish);
    else finish();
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
    if (req.isAuthenticated()) return next();
    if (req.path.startsWith('/api/')) return res.status(401).json({ error: 'Unauthorized' });
    if (readCookie(req, LOGGED_OUT_COOKIE)) return res.redirect('/logged-out');
    return res.redirect('/auth/login');
  };

  // --- API --------------------------------------------------------------

  app.get('/api/session', requireAuth, (req, res) => {
    const user = req.user ?? {};
    const guild = client?.guilds?.cache?.first() ?? null;
    res.json({
      authenticated: true,
      user: {
        name: user.displayName ?? user.name ?? user.username ?? 'Administrator',
        email: user.emails?.[0]?.value ?? null,
        picture: user.photos?.[0]?.value ?? null,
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
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[WebUI] Aerotex Verwaltung läuft auf ${publicUrl}/ (intern http://0.0.0.0:${PORT}/)`);
  });

  return app;
}

export default initializeAdmin;
