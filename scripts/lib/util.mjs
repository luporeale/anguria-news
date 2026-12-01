// Funzioni di supporto condivise dalla pipeline di aggiornamento.
// Nessuna dipendenza esterna: solo Node 20+.

import crypto from 'node:crypto';

export const HOUR = 3600 * 1000;
export const DAY = 24 * HOUR;

export const CATEGORIES = [
  'Gaza',
  'Cisgiordania',
  'Diritti umani',
  'Diplomazia',
  'Aiuti umanitari',
  'Giustizia internazionale',
];

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function sha1(value) {
  return crypto.createHash('sha1').update(String(value), 'utf8').digest('hex');
}

export function itemId(url) {
  return sha1(canonicalUrl(url)).slice(0, 12);
}

const TRACKING_PARAMS = /^(utm_|fbclid$|gclid$|mc_cid$|mc_eid$|traffic_source$|ref_|ref$|ito$|s_cid$|cmpid$|__twitter_impression$)/i;

export function canonicalUrl(raw) {
  const input = String(raw || '').trim();
  if (!input) return '';
  try {
    const url = new URL(input);
    url.hash = '';
    for (const key of [...url.searchParams.keys()]) {
      if (TRACKING_PARAMS.test(key)) url.searchParams.delete(key);
    }
    let out = url.toString();
    out = out.replace(/\/+$/, '');
    return out;
  } catch {
    return input;
  }
}

export function hostOf(raw) {
  try {
    return new URL(String(raw)).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

const NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  sbquo: '‚',
  hellip: '…',
  laquo: '«',
  raquo: '»',
  eacute: 'é',
  egrave: 'è',
  agrave: 'à',
  ograve: 'ò',
  ugrave: 'ù',
  igrave: 'ì',
  ccedil: 'ç',
  deg: '°',
  euro: '€',
  pound: '£',
  times: '×',
  middot: '·',
  bull: '•',
  rarr: '→',
  larr: '←',
  copy: '©',
  reg: '®',
  trade: '™',
  half: '½',
  frac12: '½',
};

function fromCodePoint(code) {
  try {
    return String.fromCodePoint(code);
  } catch {
    return '';
  }
}

export function decodeEntities(input) {
  return String(input || '')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => fromCodePoint(parseInt(hex, 16)))
    .replace(/&#([0-9]+);/g, (_, dec) => fromCodePoint(parseInt(dec, 10)))
    .replace(/&([a-zA-Z][a-zA-Z0-9]{1,10});/g, (match, name) => {
      const found = NAMED_ENTITIES[name.toLowerCase()];
      return found === undefined ? match : found;
    });
}

// Rimuove i tag rispettando le virgolette: dentro un attributo possono comparire
// "<" e ">" (es. data-image-caption="&lt;p&gt;...&lt;/p&gt;") e un semplice /<[^>]*>/
// lascerebbe a schermo pezzi di HTML.
export function stripTags(input) {
  const text = String(input || '');
  let out = '';
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch !== '<') {
      out += ch;
      i += 1;
      continue;
    }
    // cerca la fine del tag, senza fermarsi sui ">" dentro le virgolette
    let j = i + 1;
    let quote = '';
    let closed = false;
    const limit = Math.min(text.length, i + 4000);
    while (j < limit) {
      const c = text[j];
      if (quote) {
        if (c === quote) quote = '';
      } else if (c === '"' || c === "'") {
        quote = c;
      } else if (c === '>') {
        closed = true;
        break;
      }
      j += 1;
    }
    if (!closed) {
      // non è un tag: è un "<" qualsiasi, lo teniamo
      out += ch;
      i += 1;
      continue;
    }
    out += ' ';
    i = j + 1;
  }
  return out;
}

export function stripHtml(html) {
  let out = String(html || '');
  out = out.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ');
  out = out.replace(/<!--[\s\S]*?-->/g, ' ');
  out = stripTags(out);
  out = out.replace(/<br\s*\/?>/gi, ' ');
  return out.replace(/\s+/g, ' ').trim();
}

// Decodifica e ripulisce in due passaggi: molti feed incapsulano l'HTML come
// testo (`&lt;p&gt;`), quindi dopo la decodifica possono comparire nuovi tag.
export function cleanText(html) {
  let text = stripHtml(decodeEntities(String(html || '')));
  text = stripHtml(decodeEntities(text));
  return text.replace(/\s+/g, ' ').trim();
}

export function truncate(text, max) {
  const value = String(text || '').trim();
  if (value.length <= max) return value;
  const cut = value.slice(0, max);
  const lastSpace = cut.lastIndexOf(' ');
  const base = lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut;
  return `${base.replace(/[,;:.\-–—\s]+$/, '')}…`;
}

const STOP_WORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'on', 'for', 'with', 'at', 'by',
  'from', 'as', 'is', 'are', 'was', 'were', 'be', 'been', 'its', 'it', 'this', 'that',
  'di', 'il', 'lo', 'la', 'le', 'gli', 'un', 'una', 'e', 'ed', 'che', 'del', 'della',
  'dei', 'delle', 'per', 'con', 'su', 'da', 'in', 'al', 'alla', 'sono', 'ha', 'hanno',
]);

export function tokens(text) {
  return new Set(
    String(text || '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .split(/\s+/)
      .filter((word) => word.length > 2 && !STOP_WORDS.has(word)),
  );
}

export function jaccard(a, b) {
  const setA = tokens(a);
  const setB = tokens(b);
  if (!setA.size || !setB.size) return 0;
  let intersection = 0;
  for (const word of setA) {
    if (setB.has(word)) intersection += 1;
  }
  return intersection / (setA.size + setB.size - intersection);
}

const STRONG_TERMS = /\b(palestin\w*|palestine|gaza\w*|west bank|cisgiordania|east jerusalem|gerusalemme est|rafah|khan younis|jabalia|jabaliya|jenin|nablus|hebron|jericho|nakba|intifada|unrwa|gaza strip|striscia di gaza)\b/i;
const SOFT_TERMS = /\b(israel\w*|netanyahu|idf|zionis\w*|settler\w*|coloni|occupazione|occupation|hamas|icj|icc|cpi)\b/i;

// Tiene solo le notizie che parlano davvero di Palestina: i feed generalisti
// (Al Jazeera "all", Anadolu) pubblicano anche molto altro.
export function isRelevant(text) {
  const value = String(text || '');
  if (STRONG_TERMS.test(value)) return true;
  return SOFT_TERMS.test(value) && /(palestin|gaza|cisgiordania|west bank|occupa)/i.test(value);
}

const CATEGORY_HINTS = {
  'Giustizia internazionale': [
    'icc', 'cpi', 'icj', 'corte internazionale', 'international court', 'international criminal court',
    'arrest warrant', 'mandato di arresto', 'genocide ruling', 'tribunal', 'tribunale', 'advisory opinion',
    'parere consultivo', 'proceedings', 'war crimes', 'crimini di guerra',
  ],
  'Aiuti umanitari': [
    'aid', 'aiuti', 'humanitarian', 'umanitari', 'famine', 'carestia', 'malnutrition', 'food', 'cibo',
    'water', 'acqua', 'health', 'sanitar', 'hospital', 'ospedale', 'medicine', 'medicin', 'unicef',
    'wfp', 'ocha', 'shelter', 'rifugi', 'displacement camp', 'tende', 'flour', 'farina',
  ],
  'Diritti umani': [
    'human rights', 'diritti umani', 'hrw', 'amnesty', 'btselem', 'prisoner', 'detenut', 'detention',
    'torture', 'tortura', 'death penalty', 'pena di morte', 'journalist', 'giornalist', 'child',
    'bambin', 'children', 'women', 'donne', 'apartheid', 'discrimination', 'free speech', 'censura',
  ],
  Cisgiordania: [
    'west bank', 'cisgiordania', 'ramallah', 'nablus', 'jenin', 'hebron', 'jericho', 'gerico',
    'settler', 'coloni', 'colonizzazione', 'settlement', 'olive', 'uliv', 'checkpoint', 'posto di blocco',
    'bethlehem', 'betlemme', 'tulkarem', 'qalqilya', 'jordan valley', 'valle del giordano',
  ],
  Gaza: ['gaza', 'rafah', 'khan younis', 'jabalia', 'jabaliya', 'deir al-balah', 'nuseirat', 'strip'],
  Diplomazia: [
    'ceasefire', 'cessate il fuoco', 'tregua', 'negotiat', 'negoziat', 'talks', 'colloqui', 'summit',
    'security council', 'consiglio di sicurezza', 'united nations', 'nazioni unite', 'sanction', 'sanzion',
    'recognition', 'riconoscimento', 'statehood', 'stato palestinese', 'two-state', 'due stati',
    'board of peace', 'trump', 'netanyahu', 'coalition', 'governo', 'foreign minister', 'ministro degli esteri',
  ],
};

export function pickCategory(text) {
  const value = String(text || '').toLowerCase();
  let best = null;
  let bestScore = 0;
  for (const [category, hints] of Object.entries(CATEGORY_HINTS)) {
    let score = 0;
    for (const hint of hints) {
      if (value.includes(hint)) score += hint.length > 6 ? 2 : 1;
    }
    if (score > bestScore) {
      bestScore = score;
      best = category;
    }
  }
  if (best && bestScore >= 2) return best;
  if (/\bgaza\b/.test(value)) return 'Gaza';
  return 'Diritti umani';
}

export function toISO(value) {
  if (!value) return null;
  let date = new Date(String(value).trim());
  if (Number.isNaN(date.getTime())) {
    // Alcuni feed usano formati tipo "2026-11-30 22:10:00"
    const cleaned = String(value).replace(' ', 'T');
    date = new Date(cleaned);
  }
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

export function normalizeTitle(title) {
  return String(title || '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
}
