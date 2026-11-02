import AdminJS from 'adminjs';
import AdminJSExpress from '@adminjs/express';
import express from 'express';
import session from 'express-session';
import passport from 'passport';
import OpenIDConnectStrategy from 'passport-openidconnect';
import fs from 'node:fs/promises';
import path from 'node:path';

// Load Admin Config
let adminConfig;
try {
  const content = await fs.readFile(path.join(process.cwd(), 'admin-config.json'), 'utf8');
  adminConfig = JSON.parse(content);
} catch (e) {
  console.error('[AdminJS] Config not found');
}

const app = express();

// Session config for Passport
app.use(session({
  secret: 'aerotex-admin-secret-key',
  resave: false,
  saveUninitialized: false,
  cookie: { secure: false } // Set to true if using HTTPS
}));

app.use(passport.initialize());
app.use(passport.session());

passport.serializeUser((user, done) => done(null, user));
passport.deserializeUser((obj, done) => done(null, obj));

// OpenID Connect Strategy
passport.use(new OpenIDConnectStrategy({
  issuer: adminConfig.auth.issuer,
  authorizationURL: adminConfig.auth.authorizationEndpoint,
  tokenURL: adminConfig.auth.tokenEndpoint,
  userInfoURL: adminConfig.auth.userInfoEndpoint,
  clientID: adminConfig.auth.clientId,
  clientSecret: adminConfig.auth.clientSecret,
  callbackURL: '/auth/callback'
}, (issuer, profile, done) => {
  return done(null, profile);
}));

// Auth Routes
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

// AdminJS Setup
const admin = new AdminJS({
  resources: [], // We will add resources (e.g. Supabase) later
  rootPath: '/admin',
});

const adminRouter = AdminJSExpress.buildRouter(admin);

// Middleware to protect AdminJS
app.use('/admin', (req, res, next) => {
  if (req.isAuthenticated()) {
    return next();
  }
  res.redirect('/auth/login');
});

app.use(adminRouter);

const PORT = adminConfig.port || 8080;
app.listen(PORT, () => {
  console.log(`[AdminJS] Web UI running on http://localhost:${PORT}/admin`);
});

export default app;