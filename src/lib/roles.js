import { PermissionFlagsBits } from 'discord.js';
import { config, isSnowflake } from '../config.js';

export function staffRoleIds(guild) {
  const ids = new Set();

  for (const id of config.roles?.staffIds ?? []) {
    if (isSnowflake(id)) ids.add(id);
  }

  const names = new Set(
    (config.roles?.staffNames ?? []).map((name) => String(name).toLowerCase()),
  );

  for (const role of guild.roles.cache.values()) {
    if (names.has(role.name.toLowerCase())) ids.add(role.id);
  }

  return [...ids];
}

export function isStaff(member) {
  if (!member?.guild) return false;
  if (member.id === member.guild.ownerId) return true;

  const permissions = member.permissions;
  if (
    permissions.has(PermissionFlagsBits.Administrator) ||
    permissions.has(PermissionFlagsBits.ManageGuild) ||
    permissions.has(PermissionFlagsBits.ManageMessages) ||
    permissions.has(PermissionFlagsBits.ModerateMembers)
  ) {
    return true;
  }

  return staffRoleIds(member.guild).some((id) => member.roles.cache.has(id));
}

export function resolveSelfRoles(guild) {
  const me = guild.members.me;
  if (!me) return [];

  const roles = [];
  const seen = new Set();

  for (const entry of config.roles?.selfAssignable ?? []) {
    let role = null;

    if (isSnowflake(entry.roleId)) role = guild.roles.cache.get(entry.roleId) ?? null;
    if (!role && entry.roleName) {
      const name = String(entry.roleName).toLowerCase();
      role = guild.roles.cache.find((item) => item.name.toLowerCase() === name) ?? null;
    }

    if (!role) {
      console.warn(
        `[Rollen] Rolle "${entry.roleName ?? entry.roleId}" nicht gefunden. Prüfe ID/Name und Server.`,
      );
      continue;
    }

    if (seen.has(role.id)) continue;

    if (role.id === guild.id || role.managed) {
      console.warn(`[Rollen] "${role.name}" kann nicht vergeben werden (Server-Rolle oder verwaltet).`);
      continue;
    }

    if (role.position >= me.roles.highest.position) {
      console.warn(
        `[Rollen] "${role.name}" steht in der Hierarchie nicht unter der Bot-Rolle.`,
      );
      continue;
    }

    seen.add(role.id);
    roles.push(role);
  }

  return roles;
}

export function canManageRoles(guild) {
  return Boolean(guild.members.me?.permissions.has(PermissionFlagsBits.ManageRoles));
}
