import { ActivityType } from 'discord.js';
import { config } from '../config.js';

const TYPES = {
  playing: ActivityType.Playing,
  watching: ActivityType.Watching,
  listening: ActivityType.Listening,
  competing: ActivityType.Competing,
};

const state = { timer: null, pool: [], last: null };

export function presenceActivities() {
  return (config.presence?.activities ?? [])
    .map((value) => String(value).trim())
    .filter(Boolean);
}

function shuffle(items) {
  const list = [...items];

  for (let index = list.length - 1; index > 0; index -= 1) {
    const target = Math.floor(Math.random() * (index + 1));
    [list[index], list[target]] = [list[target], list[index]];
  }

  return list;
}

export function nextPresenceText() {
  const list = presenceActivities();
  if (list.length === 0) return null;

  if (state.pool.length === 0) {
    state.pool = shuffle(list);
    if (state.pool.length > 1 && state.pool[0] === state.last) {
      [state.pool[0], state.pool[1]] = [state.pool[1], state.pool[0]];
    }
  }

  const text = state.pool.shift();
  state.last = text;
  return text;
}

function activityType() {
  const value = String(config.presence?.type ?? 'watching').toLowerCase();
  return TYPES[value] ?? ActivityType.Watching;
}

export function applyPresence(client, text) {
  if (!client.user || !text) return;

  client.user.setPresence({
    activities: [{ name: text, type: activityType() }],
    status: config.presence?.status ?? 'online',
  });
}

export function startPresence(client) {
  if (config.presence?.enabled === false) return;

  const list = presenceActivities();
  if (list.length === 0) return;

  stopPresence();
  state.pool = [];
  state.last = null;

  applyPresence(client, nextPresenceText());

  const minutes = Math.max(1, Number(config.presence?.intervalMinutes) || 10);
  state.timer = setInterval(() => {
    applyPresence(client, nextPresenceText());
  }, minutes * 60_000);

  state.timer.unref?.();
}

export function stopPresence() {
  if (state.timer) clearInterval(state.timer);
  state.timer = null;
}
