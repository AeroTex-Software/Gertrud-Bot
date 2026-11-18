import { config } from '../config.js';
import { registerCommands } from '../lib/commands.js';
import { filterInfo } from '../lib/filter.js';
import { syncPanel, watchPanel } from '../lib/panel.js';
import { startPresence } from '../lib/presence.js';
import { syncGuildMembers } from '../lib/supabase.js';
import { syncRules, watchRules } from '../lib/rules.js';
import { processVulnerabilities } from '../lib/vuln.js';
import { syncInvitesPanel, loadInviteCache, watchInvitesPanel } from '../lib/invites.js';

let started = false;

export default async function ready(client) {
  console.log(`Online: ${client.user.tag}`);
  
  startPresence(client);
  
  if (started) return;
  started = true;

  // Invite-Cache zuerst laden, damit Beitritte korrekt zugeordnet werden.
  try {
    const guild = client.guilds.cache.first();
    if (guild) {
      const count = await loadInviteCache(guild);
      console.log(`[Ready] Invite-Cache geladen (${count}).`);
    }
  } catch (error) {
    console.error('[Ready] Fehler beim Laden des Invite-Cache:', error.message);
  }
  
  try {
    console.log('[Ready] Registriere Befehle...');
    await registerCommands(client);
    console.log('[Ready] Befehle registriert.');
  } catch (error) {
    console.error('[Ready] Fehler beim Registrieren der Befehle:', error.message);
  }
  
  try {
    console.log('[Ready] Synchronisiere Regeln...');
    const result = await syncRules(client);
    if (result.error) console.error('Regeln-Sync Fehler:', result.error);
    console.log('[Ready] Regeln synchronisiert.');
  } catch (error) {
    console.error('[Ready] Fehler bei syncRules:', error.message);
  }
  
  try {
    console.log('[Ready] Synchronisiere Gemeindeamt...');
    await syncPanel(client);
    console.log('[Ready] Gemeindeamt synchronisiert.');
  } catch (error) {
    console.error('[Ready] Fehler bei syncPanel:', error.message);
  }

  try {
    console.log('[Ready] Synchronisiere Invite-Panel...');
    const result = await syncInvitesPanel(client);
    console.log(`[Ready] Invite-Panel ${result.created ? 'angelegt' : result.edited ? 'aktualisiert' : 'unverändert'}.`);
  } catch (error) {
    console.error('[Ready] Fehler bei syncInvitesPanel:', error.message);
  }
  
  try {
    console.log('[Ready] Prüfe Sicherheitslücken...');
    await processVulnerabilities(client);
    console.log('[Ready] Sicherheitslücken geprüft.');
  } catch (error) {
    console.error('[Ready] Fehler bei processVulnerabilities:', error.message);
  }
  
  try {
    console.log('[Ready] Initialisiere Verifizierungsnachricht...');
    const captchaChannel = await client.channels.fetch('1566490391753265402').catch(() => null);
    if (captchaChannel) {
      const { sendCaptchaStart } = await import('../lib/captcha.js');
      const result = await sendCaptchaStart(captchaChannel);
      const status = result.created ? 'gesendet' : result.updated ? 'repariert' : 'unverändert';
      console.log(`[Ready] Verifizierungsnachricht ${status}.`);
    }
  } catch (error) {
    console.error('[Ready] Fehler bei Captcha-Startnachricht:', error.message);
  }
  
  try {
    console.log('[Ready] Starte Panel-Watcher...');
    watchPanel(client);
    console.log('[Ready] Panel-Watcher gestartet.');
  } catch (error) {
    console.error('[Ready] Fehler beim Starten des Panel-Watchers:', error.message);
  }
  
  try {
    console.log('[Ready] Starte Regeln-Watcher...');
    watchRules(client);
    console.log('[Ready] Regeln-Watcher gestartet.');
  } catch (error) {
    console.error('[Ready] Fehler beim Starten des Regeln-Watchers:', error.message);
  }

  try {
    console.log('[Ready] Starte Invite-Panel-Watcher...');
    watchInvitesPanel(client);
    console.log('[Ready] Invite-Panel-Watcher gestartet.');
  } catch (error) {
    console.error('[Ready] Fehler beim Starten des Invite-Panel-Watchers:', error.message);
  }
  
  // Dynamischer Import des Admin-Panels mit präziser Fehlerausgabe
  try {
    console.log('[Ready] Versuche WebUI zu laden...');
    const { initializeAdmin } = await import('../admin.js');
    await initializeAdmin(client);
    console.log('[Ready] WebUI erfolgreich geladen.');
  } catch (error) {
    console.error('[Ready] WebUI konnte nicht gestartet werden:');
    console.error(error);
    console.log('[Ready] Der Bot läuft trotzdem normal weiter.');
  }
  
  const minutes = Math.max(1, Number(config.rules?.refreshMinutes) || 15);
  setInterval(() => {
    syncRules(client).catch((error) => console.error('Regeln-Intervall Fehler:', error.message));
  }, minutes * 60_000);
  
  setInterval(() => {
    processVulnerabilities(client).catch((error) => console.error('Vulnerabilities-Intervall Fehler:', error.message));
  }, 10 * 60 * 1000);

  // Sorge dafuer, dass die Invite-Standardnachricht immer vorhanden bleibt.
  setInterval(() => {
    syncInvitesPanel(client).catch((error) => console.error('Invite-Panel-Intervall Fehler:', error.message));
  }, 10 * 60 * 1000);

  const guild = client.guilds.cache.first();
  if (guild) {
    syncGuildMembers(guild).catch((error) => console.error('Mitglieder-Sync Fehler:', error?.message ?? error));
    setInterval(() => {
      const g = client.guilds.cache.first();
      if (g) syncGuildMembers(g).catch((error) => console.error('Mitglieder-Sync Fehler:', error?.message ?? error));
    }, 60 * 60 * 1000);
  }
  
  const info = filterInfo();
  console.log(`Filter: ${info.de} ${info.en} ${info.severe} streng.`);
}