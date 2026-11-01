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
    await registerCommands(client);
  } catch (error) {
    console.error('Befehle:', error.message);
  }

  try {
    const result = await syncRules(client);
    if (result.error) console.error('Regeln:', result.error);
  } catch (error) {
    console.error('Regeln:', error.message);
  }
  
  try {
    await syncPanel(client);
  } catch (error) {
    console.error('Gemeindeamt:', error.message);
  }

  try {
    await processVulnerabilities(client);
  } catch (error) {
    console.error('Sicherheitslücken, Initialisierung:', error.message);
  }

  // Verifizierungsnachricht im Captcha-Kanal sicherstellen
  try {
    const captchaChannel = await client.channels.fetch('1566490391753265402').catch(() => null);
    if (captchaChannel) {
      const messages = await captchaChannel.messages.fetch({ limit: 10 }).catch(() => []);
      const hasStartMessage = messages.some(m => m.embeds[0]?.title === 'Willkommen beim Verifizierungsprozess');
      
      if (!hasStartMessage) {
        const { sendCaptchaStart } = await import('../lib/captcha.js');
        await sendCaptchaStart(captchaChannel);
      }
    }
  } catch (error) {
    console.error('Captcha-Startnachricht Fehler:', error.message);
  }

  try {
    watchPanel(client);
  } catch (error) {
    console.error('Gemeindeamt, Watcher:', error.message);
  }

  try {
    watchRules(client);
  } catch (error) {
    console.error('Regeln, Watcher:', error.message);
  }

  const minutes = Math.max(1, Number(config.rules?.refreshMinutes) || 15);
  setInterval(() => {
    syncRules(client).catch((error) => console.error('Regeln:', error.message));
  }, minutes * 60_000);

  // Sicherheitslücken alle 10 Minuten prüfen
  setInterval(() => {
    processVulnerabilities(client).catch((error) => console.error('Vulnerabilities:', error.message));
  }, 10 * 60 * 1000);

  const info = filterInfo();
  console.log(`Filter: ${info.de} de, ${info.en} en, ${info.severe} streng.`);
}
