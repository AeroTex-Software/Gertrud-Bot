import fs from 'node:fs/promises';
import path from 'node:path';

const SOURCES = {
  de: 'https://raw.githubusercontent.com/LDNOOBW/List-of-Dirty-Naughty-Obscene-and-Otherwise-Bad-Words/master/de',
  en: 'https://raw.githubusercontent.com/LDNOOBW/List-of-Dirty-Naughty-Obscene-and-Otherwise-Bad-Words/master/en',
};

const SUPPLEMENT = {
  de: [
    'arschgeige',
    'drecksau',
    'hurensoehne',
    'missgeburt',
    'pissnelke',
    'schwanz',
    'spast',
    'spasti',
  ],
  en: [],
};

function normalize(value) {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

async function load(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return response.text();
}

function clean(raw, lang) {
  const words = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map(normalize)
    .filter((line) => {
      if (line.length < 2 || line.length > 64) return false;
      if (/^[0-9 ]+$/.test(line)) return false;
      if (line.split(' ').length > 6) return false;
      return true;
    });

  return [...new Set([...words, ...SUPPLEMENT[lang]])].sort();
}

const root = process.cwd();
const dataDir = path.join(root, 'data');
await fs.mkdir(dataDir, { recursive: true });

for (const [lang, url] of Object.entries(SOURCES)) {
  const raw = await load(url);
  const words = clean(raw, lang);
  if (words.length < 10) throw new Error(`Liste zu kurz: ${lang}`);
  const target = path.join(dataDir, `profanity-${lang}.txt`);
  await fs.writeFile(target, `${words.join('\n')}\n`, 'utf8');
  console.log(`${lang}: ${words.length} Wörter -> ${target}`);
}
