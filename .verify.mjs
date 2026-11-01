import fs from 'node:fs';

const env = fs.readFileSync('.env', 'utf8');
const token = env
  .split(/\r?\n/)
  .find((line) => line.startsWith('DISCORD_TOKEN='))
  ?.slice('DISCORD_TOKEN='.length)
  .trim();

const res = await fetch(
  'https://discord.com/api/v10/channels/1541101902085755010/messages/1566479758626136086',
  { headers: { Authorization: `Bot ${token}` } },
);
console.log(JSON.stringify(await res.json(), null, 2));
