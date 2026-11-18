import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { detect } from '../src/lib/filter.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const failures = [];

function walk(directory) {
  const entries = fs.readdirSync(directory, { withFileTypes: true });
  const files = [];

  for (const entry of entries) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...walk(full));
    else if (entry.name.endsWith('.js')) files.push(full);
  }

  return files;
}

const files = [...walk(path.join(root, 'src')), ...walk(path.join(root, 'scripts'))];

const assetConfig = JSON.parse(fs.readFileSync(path.join(root, 'config.json'), 'utf8'));
for (const file of [
  assetConfig.welcome?.banner?.file,
  assetConfig.welcome?.banner?.font,
  assetConfig.rules?.banner?.file,
]) {
  if (file && !fs.existsSync(path.resolve(root, file))) {
    failures.push(`Datei fehlt: ${file}`);
  }
}


for (const file of files) {
  const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (result.status !== 0) {
    failures.push(`${file}: ${result.stderr.trim()}`);
  }
}

const cases = [
  ['Du Arschloch', true, false],
  ['Riesenarschloch', true, false],
  ['hur3nsohn', true, true],
  ['4rschloch', true, false],
  ['Du Neger', true, true],
  ['faggot', true, true],
  ['heil hitler', false, true],
  ['1488', false, true],
  ['hallo welt', false, false],
  ['class', false, false],
  ['therapist', false, false],
  ['typische', false, false],
  ['Dokumentation', false, false],
  ['Sexualität', false, false],
  ['Penistone', false, false],
  ['Analverkehr', true, false],
  ['Pferdeschwanz', false, false],
  ['Mosel', false, false],
  ['Klassenfahrt', false, false],
  ['pass auf', false, false],
  ['Spices', false, false],
];

for (const [text, normal, severe] of cases) {
  const result = detect(text);
  if (Boolean(result.normal) !== normal) {
    failures.push(`Filter normal: ${text} -> ${result.normal}`);
  }
  if (Boolean(result.severe) !== severe) {
    failures.push(`Filter streng: ${text} -> ${result.severe}`);
  }
}

const emoji = /\p{Extended_Pictographic}/u;
const textFiles = [
  ...files,
  path.join(root, 'config.json'),
  path.join(root, 'package.json'),
  path.join(root, 'README.md'),
  path.join(root, 'messages', 'Regeln.md'),
  path.join(root, 'data', 'severe.txt'),
  path.join(root, '.env.example'),
].filter((file) => fs.existsSync(file));

for (const file of textFiles) {
  const content = fs.readFileSync(file, 'utf8').replace(/©/g, '');
  if (content.includes('check:allow-emoji')) continue;
  if (emoji.test(content)) failures.push(`Emoji gefunden: ${file}`);
}

if (failures.length > 0) {
  console.error(failures.join('\n'));
  process.exit(1);
}

console.log(`OK: ${files.length} Dateien, ${cases.length} Filtertests.`);
