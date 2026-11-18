import { Client, Events, GatewayIntentBits, Partials } from 'discord.js';
import { token } from './config.js';
import { flush } from './lib/store.js';
import directMessage from './events/directMessage.js';
import guildMemberAdd from './events/guildMemberAdd.js';
import guildMemberRemove from './events/guildMemberRemove.js';
import interactionCreate from './events/interactionCreate.js';
import messageCreate from './events/messageCreate.js';
import messageUpdate from './events/messageUpdate.js';
import ready from './events/ready.js';

if (!token) {
  console.error('DISCORD_TOKEN fehlt.');
  process.exit(1);
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.GuildInvites,
    GatewayIntentBits.DirectMessages,
    GatewayIntentBits.MessageContent,
  ],
  partials: [Partials.Channel, Partials.GuildMember, Partials.Message, Partials.User],
  allowedMentions: { parse: [] },
});

client.on(Events.Error, (error) => console.error('Client:', error.message));

client.once(Events.ClientReady, (readyClient) => {
  ready(readyClient).catch((error) => console.error('Start:', error));
});

client.on(Events.GuildMemberAdd, (member) => {
  guildMemberAdd(member).catch((error) => console.error('Willkommen:', error));
});

client.on(Events.GuildMemberRemove, (member) => {
  guildMemberRemove(member).catch((error) => console.error('Austritt:', error));
});

client.on(Events.MessageCreate, (message) => {
  if (!message.inGuild()) {
    directMessage(message).catch((error) => console.error('Posteingang:', error.message));
    return;
  }
  messageCreate(message).catch((error) => console.error('Automod:', error));
});

client.on(Events.MessageUpdate, (oldMessage, newMessage) => {
  messageUpdate(oldMessage, newMessage).catch((error) => console.error('Automod:', error));
});

client.on(Events.InteractionCreate, (interaction) => {
  interactionCreate(interaction).catch((error) => console.error('Interaktion:', error));
});

let closing = false;

async function shutdown() {
  if (closing) return;
  closing = true;

  try {
    flush();
  } catch (error) {
    console.error('Speicher:', error.message);
  }

  try {
    client.destroy();
  } catch {}

  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.on('exit', () => {
  try {
    flush();
  } catch {}
});

client.login(token).catch((error) => {
  console.error('Login:', error.message);
  process.exit(1);
});
