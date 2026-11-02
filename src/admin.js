import AdminJS from 'adminjs';
import AdminJSExpress from '@adminjs/express';
import express from 'express';
import session from 'express-session';
import passport from 'passport';
import OpenIDConnectStrategy from 'passport-openidconnect';
import fs from 'node:fs/promises';
import path from 'node:path';

async function initializeAdmin() {
  let adminConfig = null;
  try {
    const configPath = path.join(process.cwd(), 'admin-config.json');
    const content = await fs.readFile(configPath, 'utf8');
    adminConfig = JSON.parse(content);
  } catch (e) {
    console.error('[AdminJS] KRITISCHER FEHLER: admin-config.json konnte nicht geladen werden:', e.message);
    return null;
  }

  if (!adminConfig || !adminConfig.admin || !adminConfig.admin.auth) {
    console.error('[AdminJS] KRITISCHER FEHLER: admin.auth-Sektion in admin-config.json fehlt.');
    return null;
  }

  const auth = adminConfig.admin.auth;
  const app = express();

  app.use(session({
    secret: 'aerotex-admin-secret-key',
    resave: false,
    saveUninitialized: false,
    cookie: { secure: false } 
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

  const admin = new AdminJS({
    resources: [], 
    rootPath: '/admin',
  });

  const adminRouter = AdminJSExpress.buildRouter(admin);

  // Middleware: Nur authentifizierte Nutzer dürfen auf /admin zugreifen
  app.use('/admin', (req, res, next) => {
    if (req.isAuthenticated()) {
      return next();
    }
    res.redirect('/auth/login');
  });

  // Mount AdminJS an /admin
  app.use('/admin', adminRouter);

  const PORT = adminConfig.admin.port || 8080;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[AdminJS] Web UI running on http://0.0.0.0:${PORT}/admin`);
  });

  return app;
}

initializeAdmin().catch(err => console.error('[AdminJS] Startup failed:', err));

export default initializeAdmin;
