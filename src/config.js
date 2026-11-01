import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv } from './lib/env.js';

loadEnv();

export const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const messagesDir = path.join(rootDir, 'messages');
export const dataDir = path.join(rootDir, 'data');

const configFile = path.join(rootDir, 'config.json');
if (!fs.existsSync(configFile)) {
  console.error('config.json fehlt.');
  process.exit(1);
}

export const config = JSON.parse(fs.readFileSync(configFile, 'utf8'));
export const token = process.env.DISCORD_TOKEN ?? '';
export const guildId = process.env.GUILD_ID || config.guildId || '';

export function isSnowflake(value) {
  return typeof value === 'string' && /^\d{17,20}$/.test(value);
}

export function channelId(key) {
  const id = config.channels?.[key];
  return isSnowflake(id) ? id : null;
}
