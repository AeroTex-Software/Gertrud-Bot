import fs from 'node:fs';
import path from 'node:path';
import { dataDir } from '../config.js';

const file = path.join(dataDir, 'store.json');
let state = load();
let timer = null;

function load() {
  try {
    const raw = fs.readFileSync(file, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (error) {
    if (error.code !== 'ENOENT') {
      console.error('Speicher konnte nicht gelesen werden:', error.message);
      try {
        fs.copyFileSync(file, `${file}.bak`);
      } catch {}
    }
    return {};
  }
}

export function get(key, fallback = null) {
  return state[key] ?? fallback;
}

export function set(key, value) {
  state[key] = value;
  scheduleSave();
}

export function flush() {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }

  fs.mkdirSync(dataDir, { recursive: true });
  const temp = `${file}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(state, null, 2), 'utf8');
  fs.renameSync(temp, file);
}

function scheduleSave() {
  if (timer) return;
  timer = setTimeout(() => {
    timer = null;
    try {
      flush();
    } catch (error) {
      console.error('Speicher konnte nicht geschrieben werden:', error.message);
    }
  }, 150);
}
