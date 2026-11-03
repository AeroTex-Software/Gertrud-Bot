import { ChannelType } from 'discord.js';
import { recordDm } from '../lib/inbox.js';

/**
 * Zeichnet eingehende DMs auf, damit der Posteingang im WebUI sie anzeigen
 * kann. Läuft nur für Direktnachrichten; Guild-Nachrichten übernimmt automod.
 */
export default async function directMessage(message) {
  if (!message?.channel || message.channel.type !== ChannelType.DM) return;
  if (message.system) return;

  const author = message.author;
  if (!author) return;

  recordDm({
    userId: author.id,
    username: author.username,
    displayName: author.globalName ?? author.username,
    avatar: author.displayAvatarURL?.({ extension: 'png', size: 64 }) ?? null,
    content: message.content ?? '',
    at: message.createdTimestamp ?? Date.now(),
    direction: author.bot ? 'out' : 'in',
  });
}
