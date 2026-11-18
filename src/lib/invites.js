import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  EmbedBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  SeparatorBuilder,
  TextDisplayBuilder,
} from 'discord.js';
// check:allow-emoji – voruebergehend Unicode-Emojis in der Standardnachricht.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  channelId,
  messagesDir,
  rootDir,
} from '../config.js';
import * as store from './store.js';
import {
  saveDbUserInvite,
  deleteDbUserInvite,
  getDbUserInvite,
  getInviteOwnerByCode,
  recordDbInviteJoin,
  recordDbInviteLeave,
  getInviteStats,
  getActiveInviteCount,
  upsertMember,
} from './supabase.js';
import {
  saveLocalInvite,
  getLocalInvite,
  getLocalInviteByCode,
  deleteLocalInvite,
  recordLocalJoin,
  recordLocalLeave,
  getLocalStats,
  getLocalActiveCount,
} from './inviteStore.js';

const INVITE_CHANNEL_ID = '1571908676812280019';
const PANEL_FILE = path.join(messagesDir, 'Invites.md');
const BANNER_NAME = 'invites-banner.png';
const BANNER_PATH = path.join(rootDir, 'Media', BANNER_NAME);
const STORE_KEY = 'invitesPanelMessageId';
const STORE_SIGNATURE = 'invitesPanelSignature';

const COLOR = 0x1e3a8a;

// Verhindert Doppelklicks: pro Nutzer nur eine gleichzeitige Link-Erstellung.
const creatingUsers = new Set();

function inviteLinkEmbed(invite) {
  return new EmbedBuilder()
    .setColor(COLOR)
    .setTitle('Dein persönlicher Invite')
    .setDescription(
      'Dein persönlicher Invite-Link:\n'
      + `\`\`\`\n${invite.url}\n\`\`\`\n`
      + 'Teile ihn mit deinen Freunden.',
    )
    .addFields(
      { name: 'Erstellt am', value: new Date().toLocaleString(), inline: true },
    );
}

function statsRow() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('invite:stats')
      .setLabel('Statistik anzeigen')
      .setStyle(ButtonStyle.Secondary),
  );
}

// Supabase ist die primaere Quelle. Lokal wird nur ausgeholfen, wenn die
// Datenbank nicht schreiben kann (z. B. fehlende RLS-Policy).
async function findInvite(userId) {
  const db = await getDbUserInvite(userId);
  if (db) return { row: db, source: 'db' };
  const local = getLocalInvite(userId);
  if (local) return { row: local, source: 'local' };
  return { row: null, source: null };
}

async function findInviteByCode(code) {
  const db = await getInviteOwnerByCode(code);
  if (db) return { row: db, source: 'db' };
  const local = getLocalInviteByCode(code);
  if (local) return { row: local, source: 'local' };
  return { row: null, source: null };
}

async function persistInvite(userId, invite) {
  const saved = await saveDbUserInvite(userId, invite.code, invite.url, invite.channelId);
  if (saved) return 'db';

  saveLocalInvite(userId, invite.code, invite.url, invite.channelId);
  console.warn('[Invites] Supabase nicht beschreibbar – Link lokal gespeichert. Bitte supabase-members.sql ausfuehren.');
  return 'local';
}

const DEFAULT_TEXT = '➥ Lade Freunde auf den Server ein und sichere dir exklusive Belohnungen.';

function panelText() {
  try {
    const raw = fs.readFileSync(PANEL_FILE, 'utf8').trim();
    if (raw) return raw;
  } catch {}
  return DEFAULT_TEXT;
}

function bannerAttachment() {
  return fs.existsSync(BANNER_PATH)
    ? new AttachmentBuilder(BANNER_PATH, { name: BANNER_NAME })
    : null;
}

function panelSections() {
  return {
    intro: panelText(),
    linkTitle: '## 🔗 × Dein Invite-Link',
    linkText: 'Klicke auf den Button, um deinen persönlichen Link zu erstellen oder anzuzeigen. Du kannst maximal einen Link besitzen.',
    statsTitle: '## 📊 × Deine Statistiken',
    statsText: 'Klicke auf den Button, um alle Beitritte über deinen Link mit Datum und Status zu sehen.',
    rewardsTitle: '## 🏆 × Belohnungen',
    rewardsText: 'Erreiche Einladungsziele und schalte exklusive Rollen frei.',
  };
}

function invitesPanelPayload(guild) {
  const file = bannerAttachment();
  const s = panelSections();
  const container = new ContainerBuilder().setAccentColor(0x2563eb);

  if (file) {
    container.addMediaGalleryComponents(
      new MediaGalleryBuilder().addItems(
        new MediaGalleryItemBuilder().setURL(`attachment://${BANNER_NAME}`),
      ),
    );
  }

  container
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(`## 🎁 × Invite-System\n${s.intro}`),
    )
    .addSeparatorComponents(new SeparatorBuilder())
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(`${s.linkTitle}\n${s.linkText}`),
    )
    .addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('invite:create')
          .setLabel('Link erstellen')
          .setEmoji('🔗')
          .setStyle(ButtonStyle.Secondary),
      ),
    )
    .addSeparatorComponents(new SeparatorBuilder())
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(`${s.statsTitle}\n${s.statsText}`),
    )
    .addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('invite:stats')
          .setLabel('Statistik anzeigen')
          .setEmoji('📊')
          .setStyle(ButtonStyle.Secondary),
      ),
    )
    .addSeparatorComponents(new SeparatorBuilder())
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(`${s.rewardsTitle}\n${s.rewardsText}`),
    );

  return {
    components: [container],
    files: file ? [file] : [],
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: { parse: [] },
  };
}

function panelSignature(guild) {
  let banner = 'none';
  try {
    const stat = fs.statSync(BANNER_PATH);
    banner = `${stat.size}:${stat.mtimeMs}`;
  } catch {}

  return crypto
    .createHash('sha256')
    .update(JSON.stringify({
      layout: 2,
      sections: panelSections(),
      banner,
      guildId: guild?.id ?? null,
    }))
    .digest('hex');
}

function collectCustomIds(components, ids = new Set()) {
  for (const component of components ?? []) {
    const id = component.customId ?? component.custom_id;
    if (id) ids.add(id);
    if (component.components) collectCustomIds(component.components, ids);
    if (component.component) collectCustomIds([component.component], ids);
    if (Array.isArray(component.items)) collectCustomIds(component.items, ids);
  }
  return ids;
}

function isInvitesMessage(message, botId) {
  if (message.author?.id !== botId) return false;
  const ids = collectCustomIds(message.components);
  return ids.has('invite:create') && ids.has('invite:stats');
}

function isInvitesIntact(message, botId, signature) {
  if (!isInvitesMessage(message, botId)) return false;
  if (!message.flags?.has(MessageFlags.IsComponentsV2)) return false;
  if (store.get(STORE_SIGNATURE, null) !== signature) return false;
  return true;
}

export async function syncInvitesPanel(client) {
  const channel = await client.channels.fetch(INVITE_CHANNEL_ID).catch(() => null);
  if (!channel?.isTextBased() || !channel.guild) {
    throw new Error('Invite-Kanal nicht gefunden.');
  }

  const guild = channel.guild;
  const botId = client.user.id;
  const signature = panelSignature(guild);
  const payload = invitesPanelPayload(guild);

  const storedId = store.get(STORE_KEY, null);
  const recent = await channel.messages.fetch({ limit: 100 }).catch(() => null);
  const list = recent ? [...recent.values()] : [];

  // Falls die Nachricht aelter als die letzten 100 ist, gezielt nachladen.
  if (storedId && !list.some((message) => message.id === storedId)) {
    const stored = await channel.messages.fetch(storedId).catch(() => null);
    if (stored) list.push(stored);
  }

  const candidates = list.filter((message) => isInvitesMessage(message, botId));
  const current =
    candidates.find((message) => message.id === storedId) ?? candidates[0] ?? null;

  if (current && isInvitesIntact(current, botId, signature)) {
    const duplicateCount = candidates.length - 1;
    for (const duplicate of candidates) {
      if (duplicate.id === current.id) continue;
      await duplicate.delete().catch(() => {});
    }
    store.set(STORE_KEY, current.id);
    store.set(STORE_SIGNATURE, signature);
    return { created: false, edited: false, removed: duplicateCount, changed: duplicateCount > 0 };
  }

  if (current && current.flags?.has(MessageFlags.IsComponentsV2)) {
    const edited = await current
      .edit(payload)
      .then(() => true)
      .catch((error) => {
        console.error('Invites, bearbeiten:', error.message);
        return false;
      });
    if (edited) {
      for (const duplicate of candidates) {
        if (duplicate.id === current.id) continue;
        await duplicate.delete().catch(() => {});
      }
      store.set(STORE_KEY, current.id);
      store.set(STORE_SIGNATURE, signature);
      return { created: false, edited: true, removed: Math.max(0, candidates.length - 1), changed: true };
    }
  }

  for (const candidate of candidates) {
    await candidate.delete().catch(() => {});
  }

  const message = await channel.send(payload);
  store.set(STORE_KEY, message.id);
  store.set(STORE_SIGNATURE, signature);

  return { created: true, edited: false, removed: candidates.length, changed: true };
}

export function watchInvitesPanel(client) {
  let timer = null;
  const watcher = fs.watch(messagesDir, (_event, filename) => {
    if (filename && filename !== 'Invites.md') return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      syncInvitesPanel(client).catch((error) => console.error('Invites:', error.message));
    }, 750);
  });
  watcher.on('error', (error) => console.error('Invites, Watcher:', error.message));
  return watcher;
}

// Invite tracking cache
const inviteCache = new Map(); // code -> { uses }
let inviteCacheLoaded = false;

export async function loadInviteCache(guild) {
  try {
    const invites = await guild.invites.fetch();
    inviteCache.clear();
    for (const [code, invite] of invites) {
      inviteCache.set(code, { uses: invite.uses ?? 0 });
    }
    inviteCacheLoaded = true;
    return inviteCache.size;
  } catch (error) {
    console.error('[Invites] Fehler beim Laden des Invite-Cache:', error.message);
    return 0;
  }
}

export function getInviteCache() {
  return inviteCache;
}

// Ordnet einen Invite-Code dem Mitglied zu, das ihn erstellt hat.
// Wichtig: Discord setzt als "inviter" den Bot, weil der Bot den Link erzeugt.
export async function resolveInviterForCode(code) {
  const { row } = await findInviteByCode(code);
  return row?.user_id ?? null;
}

// Wird beim Beitritt eines Mitglieds aufgerufen.
export async function trackMemberJoin(member) {
  if (!member || member.user?.bot || !member.guild) return;
  try {
    const guild = member.guild;
    const cache = getInviteCache();
    const after = await guild.invites.fetch();

    // Beim allerersten Beitritt nach dem Start ist noch kein Vergleichsstand
    // vorhanden. Dann nur den Cache aufbauen, aber nicht falsch zuordnen.
    if (!inviteCacheLoaded) {
      cache.clear();
      for (const [code, invite] of after) {
        cache.set(code, { uses: invite.uses ?? 0 });
      }
      inviteCacheLoaded = true;
      return;
    }

    let matchedCode = null;
    for (const [code, invite] of after) {
      const prev = cache.get(code);
      if ((invite.uses ?? 0) > (prev?.uses ?? 0)) {
        matchedCode = code;
        break;
      }
    }

    // Cache immer aktualisieren
    cache.clear();
    for (const [code, invite] of after) {
      cache.set(code, { uses: invite.uses ?? 0 });
    }

    if (!matchedCode) return;

    const { row, source } = await findInviteByCode(matchedCode);
    const inviterId = row?.user_id ?? null;
    if (!inviterId || inviterId === member.id) return;

    if (source === 'local') {
      recordLocalJoin(member.id, member.user.tag, inviterId, matchedCode);
    } else {
      const saved = await recordDbInviteJoin(member.id, member.user.tag, inviterId, matchedCode);
      if (!saved) recordLocalJoin(member.id, member.user.tag, inviterId, matchedCode);
    }

    const inviter = guild.members.cache.get(inviterId)
      ?? await guild.members.fetch(inviterId).catch(() => null);
    await syncInviteRewards(inviter);
  } catch (error) {
    console.error('[Invites] Fehler beim Tracking des Beitritts:', error.message);
  }
}

function inviteTargetChannel(guild) {
  const configured = channelId('invite');
  if (configured) {
    const channel = guild.channels.cache.get(configured);
    if (channel?.isTextBased() && !channel.isThread()) return channel;
  }
  return guild.channels.cache.find((c) => c.isTextBased() && !c.isThread()) ?? null;
}

// Handle invite creation button
export async function handleInviteCreate(interaction, guild) {
  const userId = interaction.user.id;

  if (creatingUsers.has(userId)) {
    await interaction.reply({
      content: 'Dein Link wird bereits erstellt. Bitte warte einen Moment.',
      flags: [MessageFlags.Ephemeral],
    });
    return;
  }

  creatingUsers.add(userId);
  try {
    // Zuerst nachsehen (Supabase, dann lokal): pro Mitglied nur ein Link.
    const { row: existing } = await findInvite(userId);

    if (existing) {
      // Vorhandenen Link anzeigen, keinen neuen erstellen.
      const embed = new EmbedBuilder()
        .setColor(COLOR)
        .setTitle('Du hast bereits einen persönlichen Invite')
        .setDescription(
          'Du kannst maximal **einen** persönlichen Invite-Link besitzen.\n\n'
          + 'Dein aktueller Link:\n'
          + `\`\`\`\n${existing.url}\n\`\`\`\n`
          + 'Mit dem Button unten kannst du einen neuen Link erstellen. Der alte wird dabei gelöscht.',
        )
        .addFields(
          { name: 'Erstellt am', value: new Date(existing.created_at).toLocaleString(), inline: true },
        );

      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('invite:replace')
          .setLabel('Neuen Link erstellen (alten löschen)')
          .setStyle(ButtonStyle.Danger),
        new ButtonBuilder()
          .setCustomId('invite:stats')
          .setLabel('Statistik anzeigen')
          .setStyle(ButtonStyle.Secondary),
      );

      await interaction.reply({
        embeds: [embed],
        components: [row],
        flags: [MessageFlags.Ephemeral],
      });
      return;
    }

    const textChannel = inviteTargetChannel(guild);
    if (!textChannel) {
      await interaction.reply({ content: 'Kein passender Textkanal gefunden.', flags: [MessageFlags.Ephemeral] });
      return;
    }

    await upsertMember(interaction.member).catch(() => {});

    const invite = await textChannel.createInvite({
      maxUses: 0,
      maxAge: 0,
      temporary: false,
      unique: true,
      reason: `Persönlicher Invite für ${interaction.user.tag}`,
    });

    await persistInvite(userId, invite);

    await interaction.reply({
      embeds: [inviteLinkEmbed(invite)],
      components: [statsRow()],
      flags: [MessageFlags.Ephemeral],
    });
  } catch (error) {
    console.error('[Invites] Fehler beim Erstellen:', error.message);
    if (!interaction.replied && !interaction.deferred) {
      await interaction.reply({
        content: 'Der Link konnte nicht erstellt werden. Bitte versuche es später erneut.',
        flags: [MessageFlags.Ephemeral],
      }).catch(() => {});
    }
  } finally {
    creatingUsers.delete(userId);
  }
}

// Handle invite replace button
export async function handleInviteReplace(interaction, guild) {
  const userId = interaction.user.id;

  if (creatingUsers.has(userId)) {
    await interaction.reply({
      content: 'Dein Link wird bereits erstellt. Bitte warte einen Moment.',
      flags: [MessageFlags.Ephemeral],
    });
    return;
  }

  creatingUsers.add(userId);
  try {
    const { row: existing, source } = await findInvite(userId);
    if (!existing) {
      await interaction.reply({ content: 'Du hast keinen bestehenden Invite-Link.', flags: [MessageFlags.Ephemeral] });
      return;
    }

    const textChannel = inviteTargetChannel(guild);
    if (!textChannel) {
      await interaction.reply({ content: 'Kein passender Textkanal gefunden.', flags: [MessageFlags.Ephemeral] });
      return;
    }

    await upsertMember(interaction.member).catch(() => {});

    const invite = await textChannel.createInvite({
      maxUses: 0,
      maxAge: 0,
      temporary: false,
      unique: true,
      reason: `Persönlicher Invite (Ersatz) für ${interaction.user.tag}`,
    });

    // Erst den neuen Link speichern, danach den alten entfernen.
    const savedAs = await persistInvite(userId, invite);

    // Falls die Quelle gewechselt hat, den alten Eintrag aufraeumen,
    // damit nicht weiterhin der alte Link angezeigt wird.
    if (savedAs === 'local' && source === 'db') {
      await deleteDbUserInvite(userId);
    }
    if (savedAs === 'db' && source === 'local') {
      deleteLocalInvite(userId);
    }

    await guild.invites.delete(existing.code, 'Ersetzt durch neuen persönlichen Invite').catch(() => {});

    await interaction.reply({
      embeds: [inviteLinkEmbed(invite)],
      components: [statsRow()],
      flags: [MessageFlags.Ephemeral],
    });
  } catch (error) {
    console.error('[Invites] Fehler beim Ersetzen:', error.message);
    if (!interaction.replied && !interaction.deferred) {
      await interaction.reply({
        content: 'Der neue Link konnte nicht erstellt werden. Bitte versuche es später erneut.',
        flags: [MessageFlags.Ephemeral],
      }).catch(() => {});
    }
  } finally {
    creatingUsers.delete(userId);
  }
}

// Handle invite stats button
export async function handleInviteStats(interaction) {
  const userId = interaction.user.id;
  const { row: existing, source } = await findInvite(userId);

  if (!existing) {
    await interaction.reply({
      content: 'Du hast noch keinen persönlichen Invite-Link. Erstelle zuerst einen.',
      flags: [MessageFlags.Ephemeral],
    });
    return;
  }

  const stats = source === 'local'
    ? getLocalStats(userId, existing.code)
    : await getInviteStats(userId, existing.code);

  const embed = new EmbedBuilder()
    .setColor(COLOR)
    .setTitle('Deine Invite-Statistiken')
    .setDescription(`Dein Invite-Link:\n\`\`\`\n${existing.url}\n\`\`\``)
    .addFields(
      { name: 'Insgesamt', value: String(stats.total ?? 0), inline: true },
      { name: 'Aktiv', value: String(stats.active ?? 0), inline: true },
      { name: 'Verlassen', value: String(stats.left ?? 0), inline: true },
    );

  if (stats.joins && stats.joins.length > 0) {
    const joinsText = stats.joins
      .map((j) => {
        const date = new Date(j.joined_at).toLocaleString('de-DE');
        const status = j.status === 'left' ? ' (verlassen)' : '';
        return `• <@${j.joined_user_id}> – ${date}${status}`;
      })
      .join('\n');
    embed.addFields({ name: 'Mitglieder', value: joinsText.slice(0, 1024) });
  } else {
    embed.addFields({ name: 'Mitglieder', value: 'Noch niemand ist über deinen Link beigetreten.' });
  }

  await interaction.reply({
    embeds: [embed],
    flags: [MessageFlags.Ephemeral],
  });
}

// Handle invite leave tracking
export async function trackInviteLeave(joinedUserId) {
  try {
    await recordDbInviteLeave(joinedUserId);
  } catch (error) {
    console.error('[Invites] Fehler beim Tracken von Invite-Exit:', error.message);
  }
  // Lokal ebenfalls markieren (No-op, wenn dort kein aktiver Join liegt).
  recordLocalLeave(joinedUserId);
}

// Handle invite join tracking (called from guildMemberAdd)
export async function trackInviteJoin(joinedUserId, joinedTag, inviterId, code) {
  try {
    const { source } = await findInviteByCode(code);
    if (source === 'local') {
      recordLocalJoin(joinedUserId, joinedTag, inviterId, code);
      return;
    }
    const saved = await recordDbInviteJoin(joinedUserId, joinedTag, inviterId, code);
    if (!saved) recordLocalJoin(joinedUserId, joinedTag, inviterId, code);
  } catch (error) {
    console.error('[Invites] Fehler beim Tracken von Invite-Join:', error.message);
  }
}

// Award roles based on active invite count
export async function syncInviteRewards(member) {
  if (!member?.guild) return;
  try {
    const { config } = await import('../config.js');
    const rewards = config.inviteRewards ?? [];
    if (rewards.length === 0) return;

    const dbCount = await getActiveInviteCount(member.id);
    const activeCount = Math.max(dbCount, getLocalActiveCount(member.id));
    for (const reward of rewards) {
      if (activeCount >= Number(reward.invites) && reward.roleId) {
        const role = member.guild.roles.cache.get(String(reward.roleId));
        if (role && !member.roles.cache.has(role.id)) {
          await member.roles.add(role, `Invite-Belohnung: ${reward.label ?? reward.invites}`).catch(() => {});
        }
      }
    }
  } catch (error) {
    console.error('[Invites] Fehler bei der Belohnungsvergabe:', error.message);
  }
}