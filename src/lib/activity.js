import { get, set } from './store.js';

const MAX_ENTRIES = 150;

/**
 * Ereignis-Verlauf der Verwaltung. Wird im bestehenden Store abgelegt und
 * überlebt damit einen Neustart des Bots.
 *
 * kind: login | mod | member | dm | system
 */
export function recordActivity(entry) {
  const list = get('activity', []);
  const next = [
    {
      at: Date.now(),
      kind: 'system',
      title: '',
      detail: '',
      ...entry,
    },
    ...list,
  ].slice(0, MAX_ENTRIES);

  set('activity', next);
  return next[0];
}

export function listActivity(limit = 20) {
  return get('activity', []).slice(0, Math.max(0, limit));
}
