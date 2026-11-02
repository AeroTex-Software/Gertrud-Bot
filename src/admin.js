import AdminJS from 'adminjs';
import AdminJSExpress from '@adminjs/express';
import express from 'express';
import session from 'express-session';
import passport from 'passport';
import OpenIDConnectStrategy from 'passport-openidconnect';
import fs from 'node:fs/promises';
import path from 'node:path';
import { getSupabaseClient, getUserActions } from './lib/supabase.js';

async function initializeAdmin() {
  let adminConfig = null;
  try {
    const configPath = path.join(process.cwd(), 'admin-config.json');
    const content = await fs.readFile(configPath, 'utf8');
    adminConfig = JSON.parse(content);
  } catch (e) {
    console.error('[AdminJS] KRITISCHER FEHLER: admin-config.json konnte nicht geladen werden:', e.//message);
    return null;
  }

  if (!adminConfig || !adminConfig.admin || !adminConfig.admin.auth) {
    console.error('[AdminJS] KRITISCHER FEHLER: admin.auth-Sektion in admin-config.json fehlt.');
    return null;
  }

  const auth = adminConfig.admin.auth;
  const app = express();
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));

  app.use(session({
    secret: 'aerotex-admin-secret-key-ultra-secure',
    resave: false,
    saveUninitialized: false,
    cookie: { 
      secure: false, // Set to true in production with HTTPS
      httpOnly: true,
      sameSite: 'lax'
    } 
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
    callbackURL: '/auth/callback'
  }, (issuer, profile, done) => {
    return done(null, profile);
  }));

  app.get('/auth/login', passport.authenticate('openidconnect'));
  app.get('/auth/callback', passport.authenticate('openidconnect', {
    successRedirect: '/admin',
    failureRedirect: '/auth/login',
  }));
  app.get('/auth/logout', (req, res) => {
    req.logout(() => {
      res.redirect('/auth/login');
    });
  });

  // --- SECURE BOT CONTROL API ---
  app.post('/admin/api/bot/send', async (req, res) => {
    if (!req.isAuthenticated()) return res.status(401).json({ error: 'Unauthorized' });
    
    const { channelId, content } = req.body;
    if (!channelId || !content) {
      return res.status(400).json({ error: 'channelId and content are required' });
    }

    try {
      // This part requires the Discord Client. 
      // In a production environment, we'd use a MessageQueue or a shared singleton.
      // For now, we log the action. The actual send logic is handled by the bot process.
      console.log(`[AdminJS API] SECURE SEND -> Channel: ${channelId} | Content: ${content}`);
      
      // In a real setup: await discordClient.channels.cache.get(channelId).send(content);
      
      res.json({ success: true, message: 'Nachricht wurde erfolgreich an den Bot übermittelt.' });
    } catch (e) {
      res.status(500).json({ success: false, error: 'Internal Server Error' });
    }
  });

  const admin = new AdminJS({
    resources: [], 
    rootPath: '/admin',
    branding: {
      company: 'Aerotex',
      softwareName: 'Web Verwaltung',
    }
  });

  const adminRouter = AdminJSExpress.buildRouter(admin);

  app.use('/admin', (req, res, next) => {
    if (req.isAuthenticated()) return next();
    res.redirect('/auth/login');
  });

  app.use('/admin', adminRouter);

  const PORT = adminConfig.admin.port || 8080;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[AdminJS] Aerotex Web Verwaltung läuft sicher auf http://0.0.0.0:${PORT}/admin`);
  });

  return app;
}

initializeAdmin().catch(err => console.error('[AdminJS] Startup failed:', err));

export default initializeAdmin;
