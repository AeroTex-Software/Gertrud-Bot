import { guildId } from '../config.js';
import akte from '../commands/akte.js';
import auszeit from '../commands/auszeit.js';
import clear from '../commands/clear.js';
import gemeindeamt from '../commands/gemeindeamt.js';
import invite from '../commands/invite.js';
import regeln from '../commands/regeln.js';
import verwarnung from '../commands/verwarnung.js';
import einspruch from '../commands/einspruch.js';
 
export const commands = new Map(
  [regeln, gemeindeamt, verwarnung, auszeit, akte, clear, einspruch, invite].map((command) => [
    command.data.name,
    command,
  ]),
);

export async function registerCommands(client) {
  if (!client.application) {
    console.warn('Befehle: Anwendung nicht bereit.');
    return;
  }

  const body = [...commands.values()].map((command) => command.data.toJSON());

  if (guildId) {
    await client.application.commands.set(body, guildId);
  } else {
    await client.application.commands.set(body);
  }

  console.log(`Befehle: ${commands.size}`);
}
