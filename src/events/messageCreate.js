import { isStaff } from '../lib/roles.js';
import { handleAutomod } from '../lib/automod.js';
import { channelId, config } from '../config.js';
import { detect } from '../lib/filter.js';

function isExempt(message) {
  const exemptChannels = new Set([
    ...(config.automod?.exemptChannelIds ?? []),
    channelId('modLog'),
  ].filter(Boolean));

  if (exemptChannels.has(message.channelId)) return true;
  if (message.channel?.isThread() && exemptChannels.has(message.channel.parentId)) return true;

  const ticketCategory = channelId('ticketCategory');
  if (ticketCategory && message.channel?.parentId === ticketCategory) return true;

  const member = message.member;
  if (!member) return false;
  if (isStaff(member)) return true;

  const roleIds = new Set(config.automod?.exemptRoleIds ?? []);
  const roleNames = new Set(
    (config.automod?.exemptRoleNames ?? []).map((name) => String(name).toLowerCase()),
  );

  for (const role of member.roles.cache.values()) {
    if (roleIds.has(role.id)) return true;
    if (roleNames.has(role.name.toLowerCase())) return true;
  }

  return false;
}

export default async function messageCreate(message) {
  try {
    if (config.automod?.enabled === false) return;
    if (!message.inGuild() || message.author.bot || message.system) return;
    if (!message.content) return;
    if (isExempt(message)) return;

    const result = detect(message.content);
    if (!result.normal && !result.severe) return;

    const member =
      message.member ??
      (await message.guild.members.fetch(message.author.id).catch(() => null));

    if (!member) return;

    await handleAutomod(message, result, member);
  } catch (error) {
    console.error('Automod:', error);
  }
}
