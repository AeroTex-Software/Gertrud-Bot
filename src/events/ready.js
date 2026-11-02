import { config } from '../config.js';
import { registerCommands } from '../lib/commands.js';
import { filterInfo } from '../lib/filter.js';
import { syncPanel, watchPanel } from '../lib/panel.js';
import { startPresence } from '../lib/presence.js';
import { syncRules, watchRules } from '../lib/rules.js';
import { processVulnerabilities } from '../lib/vuln.js';

let started = false;

export default async function ready(client) {
  console.log(`Online: ${client.user.tag}`);
  
  startPresence(client);
  
  if (started) return;
  started = true;
  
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
      await sendCaptchaStart(captchaChannel);
      console.log('[Ready] Verifizierungsnachricht gesendet.');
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
  
  // Dynamischer Import des Admin-Panels, um Abstürze durch Node.js Versionskonflikte zu verhindern
  try {
    console.log('[Ready] Versuche AdminJS WebUI zu laden...');
    await import('../admin.js');
    console.log('[Ready] AdminJS WebUI erfolgreich geladen.');
  } catch (error) {
    console.error('[Ready] AdminJS WebUI konnte nicht gestartet werden. Grund: Node.js Version v19 unterstützt die benötigten Import-Attribute von AdminJS nicht.');
    console.error('[Ready] Der Bot läuft trotzdem normal weiter.');
  }
  
  const minutes = Math.max(1, Number(config.rules?.refreshMinutes) || 15);
  setInterval(() => {
    syncRules(client).catch((error) => console.error('Regeln-Intervall Fehler:', error.message));
  }, minutes * 60_000);
  
  setInterval(() => {
    processVulnerabilities(client).catch((error) => console.error('Vulnerabilities-Intervall Fehler:', error.message));
  }, 10 * 60 * 1000);
  
  const info = filterInfo();
  console.log(`Filter: ${info.de} ${info.en} ${info.severe} streng.`);
}