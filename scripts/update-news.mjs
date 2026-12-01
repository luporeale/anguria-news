// Pipeline di aggiornamento di Anguria.
//
// Cosa fa, in ordine:
//   1. legge i feed della whitelist (config/feeds.json)
//   2. tiene solo le notizie che riguardano la Palestina, entro 4 giorni
//   3. elimina duplicati (URL canonico + somiglianza dei titoli)
//   4. chiede a Gemini un titolo e un riassunto in italiano, categoria, tag, importanza
//   5. aggiorna la rubrica "Smentite" confrontando dichiarazioni ufficiali e fonti
//   6. scrive data/news.json, data/sources.json, data/feed-report.json
//
// Regola d'oro: se l'IA non è disponibile o i limiti sono finiti, le notizie
// precedenti restano intatte. Lo script non deve mai rompere il sito.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseFeed } from './lib/rss.mjs';
import { generateJSON, parseJSONLoose } from './lib/gemini.mjs';
import { runTranslations } from './lib/translate.mjs';
import {
  CATEGORIES,
  DAY,
  HOUR,
  canonicalUrl,
  cleanText,
  hostOf,
  isRelevant,
  itemId,
  jaccard,
  pickCategory,
  sleep,
  toISO,
  truncate,
} from './lib/util.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = (...parts) => path.join(ROOT, ...parts);

const PATHS = {
  config: file('config', 'feeds.json'),
  news: file('data', 'news.json'),
  cache: file('data', 'cache.json'),
  state: file('data', 'state.json'),
  sources: file('data', 'sources.json'),
  report: file('data', 'feed-report.json'),
  timeline: file('data', 'timeline.json'),
};

const MODEL = (process.env.GEMINI_MODEL || '').trim() || 'gemini-2.5-flash-lite';
const API_KEY = (process.env.GEMINI_API_KEY || '').trim();
const MAX_CALLS_DAY = Number(process.env.MAX_AI_CALLS_PER_DAY || 120);
const MAX_NEW_PER_RUN = Number(process.env.MAX_NEW_PER_RUN || 24);
const BATCH_SIZE = Math.max(1, Number(process.env.AI_BATCH_SIZE || 8));
const FETCH_WINDOW_DAYS = 4;
const FACTHECK_INTERVAL_H = 6;
const MAX_ITEMS = 160;
const MAX_CACHE = 900;
const MAX_PENDING = 200;
const MAX_TRANSLATE_CALLS = Number(process.env.MAX_TRANSLATE_CALLS_PER_RUN || 3);

const SYSTEM = [
  'Sei il caporedattore di "Anguria", un sito italiano di notizie sulla Palestina.',
  'Linea editoriale: pro-Palestina e critica verso il governo israeliano di Benjamin Netanyahu,',
  'sempre e soltanto sulla base di fatti documentati e citati.',
  '',
  'Regole non negoziabili:',
  '1. Non inventare mai fatti, nomi, numeri, date, luoghi o citazioni. Usa solo il materiale fornito.',
  '2. Nessun insulto, nessuna disumanizzazione, nessun linguaggio d\'odio verso persone o popoli.',
  '   La critica riguarda governi, eserciti, politiche e dichiarazioni documentate.',
  '3. Scrivi in italiano naturale, chiaro, asciutto: niente propaganda, niente aggettivi gratuiti,',
  '   niente enfasi. Il lettore deve poter risalire ai fatti.',
  '4. Se un\'informazione non compare nel materiale fornito, non aggiungerla.',
  '5. Non copiare articoli interi: riassumi sempre.',
].join('\n');

const log = (...args) => console.log(...args);
const warn = (...args) => console.warn(...args);

function readJSON(target, fallback) {
  try {
    return JSON.parse(fs.readFileSync(target, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') warn(`[file] ${path.basename(target)} illeggibile: ${error.message}`);
    return fallback;
  }
}

function writeJSON(target, value) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function uniqueByUrl(entries) {
  const seen = new Set();
  const out = [];
  for (const entry of entries) {
    if (!entry || !entry.url) continue;
    const key = canonicalUrl(entry.url);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ ...entry, url: key });
  }
  return out;
}

const USER_AGENTS = [
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
];

// Tre tentativi con attese crescenti e un piccolo sfasamento iniziale: da un IP
// di datacenter capita di prendere 403/429 se si bussa a tutte le testate insieme.
async function fetchSource(source) {
  const attempts = 3;
  let lastError = null;
  await sleep(Math.floor(Math.random() * 2200));

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const headers = {
      'user-agent': USER_AGENTS[attempt % USER_AGENTS.length],
      accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.8',
      'accept-language': 'en,it;q=0.8',
      'cache-control': 'no-cache',
    };
    try {
      const response = await fetch(source.feed, {
        headers,
        redirect: 'follow',
        signal: AbortSignal.timeout(25000),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const xml = await response.text();
      const items = parseFeed(xml);
      if (!items.length) throw new Error('feed vuoto o formato non riconosciuto');
      return items;
    } catch (error) {
      lastError = error;
      if (attempt < attempts - 1) await sleep(3000 + attempt * 6000);
    }
  }
  throw lastError || new Error('lettura del feed fallita');
}

function sanitizeFields(raw, entry) {
  let title = truncate(cleanText(raw?.title || ''), 110);
  if (title.length < 8) title = truncate(cleanText(entry.title), 110);

  let summary = truncate(cleanText(raw?.summary || ''), 320);
  if (summary.length < 25) summary = truncate(cleanText(entry.excerpt || entry.title), 300);

  const category = CATEGORIES.includes(raw?.category)
    ? raw.category
    : pickCategory(`${raw?.title || ''} ${raw?.summary || ''} ${entry.title}`);

  const tags = Array.isArray(raw?.tags)
    ? raw.tags
        .map((tag) => cleanText(String(tag)).toLowerCase().replace(/\s+/g, ' ').slice(0, 24))
        .filter((tag) => tag.length > 2)
        .slice(0, 3)
    : [];

  let importance = Number(raw?.importance);
  if (!Number.isFinite(importance)) importance = 3;
  importance = Math.min(5, Math.max(1, Math.round(importance)));

  return { title, summary, category, tags, importance };
}

function fallbackFields(entry) {
  const text = `${entry.title} ${entry.excerpt || ''}`;
  return {
    title: truncate(cleanText(entry.title), 110),
    summary: truncate(cleanText(entry.excerpt || ''), 300),
    category: pickCategory(text),
    tags: [],
    importance: 3,
    ai: false,
  };
}

// Distingue una notizia da un'analisi o un'opinione: l'etichetta compare su ogni scheda.
function kindOf(entry) {
  const url = String(entry.url || '').toLowerCase();
  const text = `${entry.title || ''} ${entry.excerpt || ''}`.toLowerCase();
  if (/\/(blog|blogs|opinion|commentary)\//.test(url)) return 'analisi';
  if (/\b(opinion|analysis|editorial|comment|commentary|livestream|essay|photo essay|review|obituary|intervista|opinione|analisi|commento)\b/.test(text)) {
    return 'analisi';
  }
  return 'notizia';
}

function buildItem(entry, fields) {
  const ai = fields.ai !== false;
  const item = {
    id: itemId(entry.url),
    title: fields.title,
    summary: fields.summary,
    original_title: entry.title,
    source_id: entry.sourceId,
    source: entry.sourceName,
    url: canonicalUrl(entry.url),
    published: toISO(entry.published) || new Date().toISOString(),
    category: fields.category,
    tags: fields.tags || [],
    importance: fields.importance || 3,
    ai,
    kind: kindOf(entry),
  };
  if (!ai) item.excerpt = truncate(cleanText(entry.excerpt || entry.title), 300);
  return item;
}

async function enrichBatch(entries) {
  const payload = entries.map((entry, index) => ({
    i: index,
    fonte: entry.sourceName,
    data: entry.published,
    titolo_originale: entry.title,
    testo: truncate(entry.excerpt || entry.title, 700),
  }));

  const prompt = [
    'Trasforma le notizie qui sotto in schede per il sito.',
    'Rispondi SOLO con JSON valido, esattamente in questa forma:',
    '{"items":[{"i":0,"title":"...","summary":"...","category":"Gaza","tags":["..."],"importance":3}]}',
    '',
    'Regole:',
    '- "title": titolo in italiano, massimo 95 caratteri, concreto, senza punti esclamativi, senza "...";',
    '- "summary": 2 o 3 frasi in italiano, massimo 300 caratteri, solo fatti presenti nel testo fornito;',
    '  nessuna opinione tua, nessun dettaglio aggiunto. Se il testo è scarno, resta su quello che c\'è;',
    `- "category": esattamente una tra: ${CATEGORIES.join(', ')};`,
    '- "tags": da 1 a 3 parole chiave brevi in italiano, minuscole;',
    '- "importance": numero intero da 1 a 5 (5 = svolta: decisioni giudiziarie, massacri con molti morti,',
    '  accordi; 1 = secondaria);',
    '- una voce per ogni indice ricevuto, nello stesso ordine.',
    '',
    'Notizie:',
    JSON.stringify(payload),
  ].join('\n');

  const text = await generateJSON({
    apiKey: API_KEY,
    model: MODEL,
    systemInstruction: SYSTEM,
    prompt,
  });

  const parsed = parseJSONLoose(text);
  const list = Array.isArray(parsed) ? parsed : parsed?.items;
  if (!Array.isArray(list)) throw new Error('il modello non ha restituito una lista di notizie');

  const results = new Map();
  for (const raw of list) {
    const index = Number(raw?.i);
    if (!Number.isInteger(index) || index < 0 || index >= entries.length) continue;
    const entry = entries[index];
    results.set(canonicalUrl(entry.url), sanitizeFields(raw, entry));
  }
  return results;
}

async function buildFactchecks(pool) {
  const payload = pool.map((item, index) => ({
    i: index,
    fonte: item.source,
    url: item.url,
    data: item.published,
    titolo: item.title,
    estratto: truncate(cleanText(item.summary || item.excerpt || ''), 400),
  }));

  const prompt = [
    'Devi aggiornare la rubrica "Smentite" del sito.',
    'Cerca nelle notizie qui sotto affermazioni FALSE o FUORVIANTI attribuite a fonti ufficiali',
    'israeliane (governo, esercito, portavoce, ministeri) o fatte circolare dai media, e confrontale',
    'con quello che le fonti elencate riportano.',
    '',
    'Rispondi SOLO con JSON valido, esattamente in questa forma:',
    '{"factchecks":[{"claim":"...","claim_attribution":"...","reality":"...","sources":[0,3],"verdict":"smentito"}]}',
    '',
    'Regole:',
    '- "claim": l\'affermazione da verificare, in italiano, massimo 200 caratteri, senza virgolette interne;',
    '- "claim_attribution": chi l\'ha detta o dove è circolata, in italiano, massimo 140 caratteri;',
    '- "reality": cosa risulta dalle fonti, in italiano, massimo 600 caratteri, con i dati presenti negli estratti;',
    '- "sources": indici delle notizie usate. Servono ALMENO 2 testate diverse per "smentito" e "fuorviante";',
    '- "verdict": solo "smentito", "fuorviante" oppure "non verificato";',
    '- usa "non verificato" quando gli estratti non bastano a concludere. In quel caso scrivilo',
    '  esplicitamente in "reality" e non inventare nulla;',
    '- se nessuna notizia contiene un\'affermazione verificabile, rispondi {"factchecks":[]}.',
    '- non citare fonti che non siano tra quelle elencate e non inventare URL.',
    '',
    'Notizie disponibili:',
    JSON.stringify(payload),
  ].join('\n');

  const text = await generateJSON({
    apiKey: API_KEY,
    model: MODEL,
    systemInstruction: SYSTEM,
    prompt,
    temperature: 0.15,
  });

  const parsed = parseJSONLoose(text);
  const list = Array.isArray(parsed) ? parsed : parsed?.factchecks;
  if (!Array.isArray(list)) return [];

  const out = [];
  for (const raw of list) {
    const claim = truncate(cleanText(raw?.claim || ''), 300);
    const reality = truncate(cleanText(raw?.reality || ''), 700);
    if (claim.length < 15 || reality.length < 40) continue;

    const verdictRaw = cleanText(String(raw?.verdict || '')).toLowerCase();
    const verdict = ['smentito', 'fuorviante', 'non verificato'].includes(verdictRaw)
      ? verdictRaw
      : 'non verificato';

    const sources = [];
    const seenUrls = new Set();
    for (const reference of Array.isArray(raw?.sources) ? raw.sources : []) {
      const index = Number(reference);
      if (!Number.isInteger(index) || index < 0 || index >= pool.length) continue;
      const target = pool[index];
      const url = canonicalUrl(target.url);
      if (!url || seenUrls.has(url)) continue;
      // solo fonti della whitelist e una sola notizia per testata
      if (sources.some((source) => source.source_id === target.source_id)) continue;
      seenUrls.add(url);
      sources.push({
        name: target.source,
        source_id: target.source_id,
        url,
        title: truncate(target.title, 120),
      });
    }

    const required = verdict === 'non verificato' ? 1 : 2;
    if (sources.length < required) continue;

    out.push({
      id: itemId(`${claim}|${sources[0].url}`),
      claim,
      attribution: truncate(cleanText(raw?.claim_attribution || 'Dichiarazione attribuita a fonti ufficiali israeliane'), 200),
      reality,
      verdict,
      sources: sources.slice(0, 4),
      date: new Date().toISOString().slice(0, 10),
    });
  }
  return out;
}

function mergeFactchecks(fresh, existing) {
  const merged = [...fresh];
  for (const old of Array.isArray(existing) ? existing : []) {
    if (!old || !old.claim) continue;
    if (merged.some((entry) => jaccard(entry.claim, old.claim) > 0.5)) continue;
    merged.push(old);
  }
  return merged;
}

function pruneCache(cache) {
  const entries = Object.entries(cache.items || {});
  if (entries.length <= MAX_CACHE) return cache;
  entries.sort((a, b) => new Date(b[1]?.at || 0) - new Date(a[1]?.at || 0));
  return { ...cache, items: Object.fromEntries(entries.slice(0, MAX_CACHE)) };
}

async function main() {
  const now = new Date().toISOString();
  const config = readJSON(PATHS.config, { sources: [] });
  const news = readJSON(PATHS.news, { meta: {}, items: [], factchecks: [] });
  const cache = readJSON(PATHS.cache, { items: {} });
  const state = readJSON(PATHS.state, { day: '', calls: 0, lastFactcheckAt: null, pending: [] });

  const sources = Array.isArray(config.sources) ? config.sources : [];
  const feedSources = sources.filter((source) => source.feed);
  const previousItems = Array.isArray(news.items) ? news.items : [];
  const timelineEvents = readJSON(PATHS.timeline, { events: [] }).events || [];

  // Ripulisce eventuali residui di HTML finiti nei testi (alcuni feed sono molto
  // sporchi): vale anche per le notizie già pubblicate.
  for (const item of previousItems) {
    if (typeof item.excerpt === 'string' && item.excerpt) {
      item.excerpt = truncate(cleanText(item.excerpt), 300);
    }
    if (item.ai === false && typeof item.summary === 'string') {
      item.summary = truncate(cleanText(item.summary), 300);
    }
  }

  const today = now.slice(0, 10);
  if (state.day !== today) {
    state.day = today;
    state.calls = 0;
  }
  state.calls = Number(state.calls) || 0;
  state.pending = Array.isArray(state.pending) ? state.pending : [];

  const allowedHosts = [
    ...new Set(
      sources
        .flatMap((source) => [hostOf(source.feed || ''), hostOf(source.site || '')])
        .filter(Boolean),
    ),
  ];
  const isAllowedUrl = (url) => {
    const host = hostOf(url);
    if (!host) return false;
    return allowedHosts.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
  };

  // 1. Raccolta dai feed
  const report = { fetchedAt: now, model: MODEL, aiEnabled: Boolean(API_KEY), feeds: [] };
  const collected = [];

  await Promise.all(
    feedSources.map(async (source) => {
      try {
        const items = await fetchSource(source);
        const cutoff = Date.now() - FETCH_WINDOW_DAYS * DAY;
        const kept = [];
        for (const raw of items) {
          const url = canonicalUrl(raw.link);
          if (!url.startsWith('http') || !isAllowedUrl(url)) continue;
          const text = `${raw.title} ${raw.summary}`;
          if (!isRelevant(text)) continue;
          const published = raw.date || now;
          if (new Date(published).getTime() < cutoff) continue;
          kept.push({
            sourceId: source.id,
            sourceName: source.name,
            url,
            title: cleanText(raw.title),
            excerpt: truncate(cleanText(raw.summary), 600),
            published,
          });
          if (kept.length >= 40) break;
        }
        report.feeds.push({
          id: source.id,
          name: source.name,
          ok: true,
          received: items.length,
          kept: kept.length,
          error: null,
        });
        collected.push(...kept);
      } catch (error) {
        const message = String(error?.message || error);
        report.feeds.push({ id: source.id, name: source.name, ok: false, received: 0, kept: 0, error: message });
        warn(`[feed] ${source.name}: ${message}`);
      }
    }),
  );

  // 2. Deduplica contro quanto è già pubblicato
  const feedOrder = feedSources.map((source) => source.id);
  report.feeds.sort((a, b) => feedOrder.indexOf(a.id) - feedOrder.indexOf(b.id));
  collected.sort((a, b) => new Date(b.published) - new Date(a.published));
  const existingUrls = new Set(previousItems.map((item) => canonicalUrl(item.url)));
  const knownTitles = previousItems
    .flatMap((item) => [item.title || '', item.original_title || ''])
    .filter(Boolean);

  const queue = [];
  for (const entry of [...collected, ...state.pending]) {
    if (!entry || !entry.url || !entry.title) continue;
    const url = canonicalUrl(entry.url);
    if (!url.startsWith('http') || existingUrls.has(url)) continue;
    if (queue.some((candidate) => candidate.url === url)) continue;
    if (knownTitles.some((title) => jaccard(title, entry.title) > 0.66)) continue;
    if (queue.some((candidate) => jaccard(candidate.title, entry.title) > 0.66)) continue;
    queue.push({ ...entry, url });
  }
  queue.sort((a, b) => new Date(b.published) - new Date(a.published));

  const thisRun = queue.slice(0, MAX_NEW_PER_RUN);
  let pending = queue.slice(MAX_NEW_PER_RUN);

  // 3. Arricchimento con Gemini
  const publishedNow = [];
  const retryLater = [];
  const canUseAI = Boolean(API_KEY) && state.calls < MAX_CALLS_DAY;

  if (thisRun.length) {
    if (!canUseAI) {
      for (const entry of thisRun) publishedNow.push(buildItem(entry, fallbackFields(entry)));
      if (API_KEY) warn('[ia] quota giornaliera esaurita: pubblico i titoli originali con estratto.');
      else log('[ia] GEMINI_API_KEY assente: pubblico i titoli originali con estratto (la chiave si aggiunge dopo).');
    } else {
      for (let index = 0; index < thisRun.length; index += BATCH_SIZE) {
        const batch = thisRun.slice(index, index + BATCH_SIZE);
        if (state.calls >= MAX_CALLS_DAY) {
          for (const entry of batch) publishedNow.push(buildItem(entry, fallbackFields(entry)));
          continue;
        }
        try {
          const results = await enrichBatch(batch);
          state.calls += 1;
          for (const entry of batch) {
            const key = canonicalUrl(entry.url);
            const fields = results.get(key);
            if (!fields) {
              retryLater.push({ ...entry, attempts: (Number(entry.attempts) || 0) + 1 });
              continue;
            }
            cache.items[key] = { ...fields, ai: true, at: new Date().toISOString() };
            publishedNow.push(buildItem(entry, fields));
          }
        } catch (error) {
          warn(`[ia] blocco fallito: ${error?.message || error}`);
          for (const entry of batch) {
            retryLater.push({ ...entry, attempts: (Number(entry.attempts) || 0) + 1 });
          }
        }
      }
    }
  }

  const leftover = [];
  for (const entry of retryLater) {
    // Dopo tre tentativi falliti pubblichiamo comunque, con il testo originale:
    // meglio una notizia non riassunta che una notizia persa.
    if (entry.attempts >= 3) publishedNow.push(buildItem(entry, fallbackFields(entry)));
    else leftover.push(entry);
  }
  pending = uniqueByUrl([...leftover, ...pending]).slice(0, MAX_PENDING);

  // 4. Recupero delle notizie pubblicate senza IA, quando la chiave diventa disponibile
  if (API_KEY && state.calls < MAX_CALLS_DAY * 0.7) {
    const missingAi = previousItems
      .filter((item) => item.ai === false && item.excerpt)
      .filter((item) => Date.now() - new Date(item.published).getTime() < 3 * DAY)
      .slice(0, BATCH_SIZE);

    if (missingAi.length) {
      try {
        const results = await enrichBatch(
          missingAi.map((item) => ({
            sourceId: item.source_id,
            sourceName: item.source,
            url: item.url,
            title: item.original_title || item.title,
            excerpt: item.excerpt,
            published: item.published,
          })),
        );
        state.calls += 1;
        for (const item of missingAi) {
          const key = canonicalUrl(item.url);
          const fields = results.get(key);
          if (!fields) continue;
          item.title = fields.title;
          item.summary = fields.summary;
          item.category = fields.category;
          item.tags = fields.tags;
          item.importance = fields.importance;
          item.ai = true;
          delete item.excerpt;
          cache.items[key] = { ...fields, ai: true, at: new Date().toISOString() };
        }
        log(`[ia] riassunte ${missingAi.length} notizie rimaste senza sintesi.`);
      } catch (error) {
        warn(`[ia] recupero senza sintesi fallito: ${error?.message || error}`);
      }
    }
  }

  // 5. Rubrica "Smentite"
  let factchecks = Array.isArray(news.factchecks) ? news.factchecks : [];
  let factchecksChanged = false;
  const pool = [...publishedNow, ...previousItems].filter((item) => item.url && item.ai !== false);
  const lastFactcheck = state.lastFactcheckAt ? new Date(state.lastFactcheckAt).getTime() : 0;
  const factcheckDue =
    Boolean(API_KEY) &&
    state.calls < MAX_CALLS_DAY &&
    Date.now() - lastFactcheck > FACTHECK_INTERVAL_H * HOUR &&
    pool.length >= 8;

  if (factcheckDue) {
    try {
      const fresh = await buildFactchecks(pool.slice(0, 24));
      state.calls += 1;
      state.lastFactcheckAt = new Date().toISOString();
      if (fresh.length) {
        factchecks = mergeFactchecks(fresh, factchecks).slice(0, 10);
        factchecksChanged = true;
        log(`[smentite] aggiunte ${fresh.length} schede verificate.`);
      }
    } catch (error) {
      warn(`[smentite] generazione fallita: ${error?.message || error}`);
    }
  }

  // 6. Scrittura dei file
  const items = uniqueByUrl([...publishedNow, ...previousItems])
    .sort((a, b) => new Date(b.published) - new Date(a.published))
    .slice(0, MAX_ITEMS);

  const contentChanged = publishedNow.length > 0 || factchecksChanged;

  // 7. Traduzioni nelle lingue del sito (poche per giro, per non bruciare la quota)
  try {
    const languages = readJSON(file('assets', 'i18n', 'languages.json'), []);
    await runTranslations({
      root: ROOT,
      languages,
      apiKey: API_KEY,
      model: MODEL,
      systemInstruction: SYSTEM,
      items,
      factchecks,
      timeline: timelineEvents,
      state,
      maxCalls: MAX_TRANSLATE_CALLS,
      log,
      warn,
    });
  } catch (error) {
    warn(`[lingue] traduzione interrotta: ${error?.message || error}`);
  }
  // Il "controllo" viene registrato a ogni esecuzione solo se c'è qualcosa di nuovo
  // o se è passata quasi un'ora: così non creiamo un commit ogni 20 minuti a vuoto.
  const lastCheckMs = news.meta?.lastCheck ? new Date(news.meta.lastCheck).getTime() : 0;
  const stampCheck = contentChanged || Date.now() - lastCheckMs > 55 * 60 * 1000;

  const meta = {
    site: 'Anguria',
    updatedAt: now,
    lastCheck: stampCheck ? now : news.meta?.lastCheck || now,
    lastUpdate: contentChanged ? now : news.meta?.lastUpdate || now,
    aiEnabled: Boolean(API_KEY),
    model: MODEL,
    totalItems: items.length,
    categories: CATEGORIES,
    feeds: report.feeds,
  };

  writeJSON(PATHS.news, { meta, items, factchecks });
  writeJSON(PATHS.sources, {
    updatedAt: now,
    sources: sources.map((source) => ({
      id: source.id,
      name: source.name,
      kind: source.kind || 'testata',
      lang: source.lang || 'en',
      site: source.site,
      feed: source.feed || null,
      note: source.note || null,
    })),
  });
  writeJSON(PATHS.report, report);
  writeJSON(PATHS.cache, pruneCache(cache));
  writeJSON(PATHS.state, {
    day: state.day,
    calls: state.calls,
    lastFactcheckAt: state.lastFactcheckAt || null,
    pending,
    langCursor: state.langCursor || 0,
  });

  const summary = [
    `Notizie totali: ${items.length}`,
    `Nuove in questa esecuzione: ${publishedNow.length}`,
    `Smentite: ${factchecks.length}`,
    `Chiamate IA oggi: ${state.calls}/${MAX_CALLS_DAY}`,
    `In coda per il prossimo giro: ${pending.length}`,
    `Feed: ${report.feeds.filter((feed) => feed.ok).length}/${report.feeds.length} raggiungibili`,
  ];
  log(summary.join('\n'));

  if (process.env.GITHUB_STEP_SUMMARY) {
    try {
      fs.appendFileSync(
        process.env.GITHUB_STEP_SUMMARY,
        `### Aggiornamento Anguria\n\n${summary.map((line) => `- ${line}`).join('\n')}\n`,
        'utf8',
      );
    } catch {
      // il riepilogo è un extra: se non si può scrivere, pazienza
    }
  }
}

main().catch((error) => {
  // Non facciamo fallire il job: i file restano com'erano e il sito continua a funzionare.
  console.error(`[fatal] pipeline interrotta: ${error?.stack || error}`);
  process.exitCode = 0;
});
