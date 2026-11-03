import express from 'express';
import session from 'express-session';
import passport from 'passport';
import OpenIDConnectStrategy from 'passport-openidconnect';
import fs from 'node:fs/promises';
import path from 'node:path';

const LOGGED_OUT_COOKIE = 'aerotex_logged_out';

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
  const app = express();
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
    secret: process.env.SESSION_SECRET || 'aerotex-admin-secret-key-ultra-secure',
    resave: false,
    saveUninitialized: false,
    cookie: {
      secure: false,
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
    callbackURL: '/auth/callback',
    scope: ['openid', 'profile', 'email'],
  }, (_issuer, profile, done) => done(null, profile)));

  app.get('/auth/login', (req, res, next) => {
    res.clearCookie(LOGGED_OUT_COOKIE, { path: '/' });
    passport.authenticate('openidconnect')(req, res, next);
  });
  app.get('/auth/callback', passport.authenticate('openidconnect', {
    successRedirect: '/',
    failureRedirect: '/auth/login',
  }));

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
    res.json({
      authenticated: true,
      user: {
        name: user.displayName ?? user.name ?? user.username ?? 'Administrator',
        email: user.emails?.[0]?.value ?? null,
        picture: user.photos?.[0]?.value ?? null,
      },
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
        ping: client?.ws?.ping ?? 0,
        uptime: client?.uptime ?? 0,
        ready: Boolean(client?.isReady?.()),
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
    console.log(`[WebUI] Aerotex Verwaltung läuft auf http://0.0.0.0:${PORT}/`);
  });

  return app;
}

export default initializeAdmin;
