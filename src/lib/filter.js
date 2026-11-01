import fs from 'node:fs';
import path from 'node:path';
import { config, dataDir, rootDir } from '../config.js';

const LEET = {
  0: 'o',
  1: 'i',
  3: 'e',
  4: 'a',
  5: 's',
  7: 't',
  8: 'b',
  9: 'g',
  '@': 'a',
  $: 's',
  '!': 'i',
  '|': 'i',
  '+': 't',
};

function normalize(value) {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function normalizeLeet(value) {
  let mapped = '';
  for (const char of String(value ?? '').toLowerCase().replace(/ß/g, 'ss')) {
    mapped += LEET[char] ?? char;
  }

  return mapped
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function squash(value) {
  return value.replace(/(.)\1+/g, '$1');
}

function readWords(file) {
  try {
    return fs
      .readFileSync(file, 'utf8')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('#'))
      .map(normalize)
      .filter(Boolean);
  } catch (error) {
    console.warn(`Wortliste fehlt: ${file}`);
    return [];
  }
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function build(terms, whitelist, minPrefix, minAnywhere) {
  const exact = new Set();
  const prefixes = [];
  const anywhere = [];
  const phrases = [];

  for (const term of new Set(terms)) {
    if (!term) continue;

    if (term.includes(' ')) {
      phrases.push(term);
      continue;
    }

    if (term.length < 2) continue;
    exact.add(term);

    if (term !== 'anal' && term.length >= minPrefix) prefixes.push(term);
    if (term.length >= minAnywhere) anywhere.push(term);
  }

  const sorted = (list) => [...new Set(list)].sort((a, b) => b.length - a.length);
  const prefixList = sorted(prefixes);
  const anywhereList = sorted(anywhere);

  return {
    exact,
    phrases,
    whitelist,
    prefix: prefixList.length
      ? new RegExp(
          `(?<![a-z0-9])(?:${prefixList.map(escapeRegExp).join('|')})[a-z0-9]*`,
          'g',
        )
      : null,
    anywhere: anywhereList.length
      ? new RegExp(`(?:${anywhereList.map(escapeRegExp).join('|')})`, 'g')
      : null,
  };
}

function check(text, compiled) {
  if (!text) return null;

  const tokens = text
    .split(' ')
    .filter((token) => token && !compiled.whitelist.has(token));

  if (tokens.length === 0) return null;
  const filtered = tokens.join(' ');

  for (const token of tokens) {
    if (compiled.exact.has(token)) return token;
  }

  if (compiled.prefix) {
    compiled.prefix.lastIndex = 0;
    const match = compiled.prefix.exec(filtered);
    if (match) return match[0];
  }

  if (compiled.anywhere) {
    compiled.anywhere.lastIndex = 0;
    const match = compiled.anywhere.exec(filtered);
    if (match) return match[0];
  }

  const padded = ` ${filtered} `;
  for (const phrase of compiled.phrases) {
    if (padded.includes(` ${phrase} `)) return phrase;
  }

  return null;
}

const deTerms = [
  ...readWords(path.join(dataDir, 'profanity-de.txt')),
  ...readWords(path.join(rootDir, 'badwords.txt')),
];
const enTerms = readWords(path.join(dataDir, 'profanity-en.txt'));
const severeTerms = readWords(path.join(dataDir, 'severe.txt'));
const extraTerms = (config.automod?.extraWords ?? []).map(normalize).filter(Boolean);
const extraSevere = (config.automod?.severe?.extraWords ?? []).map(normalize).filter(Boolean);

const whitelistBase = new Set(
  (config.automod?.whitelist ?? []).map(normalize).filter(Boolean),
);
const whitelistLeet = new Set([...whitelistBase].map(normalizeLeet));
const whitelistSquash = new Set([...whitelistBase].map(squash));

const severeAll = [...severeTerms, ...extraSevere];

const normalBase = [
  build(deTerms, whitelistBase, 4, 7),
  build(enTerms, whitelistBase, 5, 7),
  build(extraTerms, whitelistBase, 4, 7),
];

const normalLeet = [
  build(deTerms, whitelistLeet, 4, 7),
  build(enTerms, whitelistLeet, 5, 7),
  build(extraTerms, whitelistLeet, 4, 7),
];

const squashDe = deTerms.map(squash).filter((term) => term.length >= 4);
const squashEn = enTerms.map(squash).filter((term) => term.length >= 5);
const squashExtra = extraTerms.map(squash).filter((term) => term.length >= 4);
const squashSevere = severeAll.map(squash).filter((term) => term.length >= 4);

const normalSquash = [
  build(squashDe, whitelistSquash, 4, 7),
  build(squashEn, whitelistSquash, 5, 7),
  build(squashExtra, whitelistSquash, 4, 7),
];

const severeBase = [build(severeAll, whitelistBase, 4, 7)];
const severeLeet = [build(severeAll, whitelistLeet, 4, 7)];
const severeSquash = [build(squashSevere, whitelistSquash, 4, 7)];

function find(text, groups) {
  for (const group of groups) {
    const hit = check(text, group);
    if (hit) return hit;
  }
  return null;
}

export function detect(raw) {
  const base = normalize(raw);
  const leet = normalizeLeet(raw);
  const squashed = squash(base);

  return {
    normal:
      find(base, normalBase) ??
      find(leet, normalLeet) ??
      find(squashed, normalSquash) ??
      null,
    severe:
      find(base, severeBase) ??
      find(leet, severeLeet) ??
      find(squashed, severeSquash) ??
      null,
  };
}

export function filterInfo() {
  return {
    de: deTerms.length,
    en: enTerms.length,
    severe: severeTerms.length,
    whitelist: whitelistBase.size,
  };
}
