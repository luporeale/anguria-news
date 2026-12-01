// Traduzione di notizie, smentite e cronologia nelle lingue del sito.
// Ogni lingua ha un suo file in data/i18n/: si traducono solo le voci che
// mancano, poche per esecuzione, così la quota gratuita di Gemini basta.

import fs from 'node:fs';
import path from 'node:path';

import { generateJSON, parseJSONLoose } from './gemini.mjs';
import { cleanText, truncate } from './util.mjs';

const MAX_ITEMS_PER_CALL = 6;
const MAX_FACTCHECKS_PER_CALL = 4;
const MAX_TIMELINE_PER_CALL = 12;

const ITEM_FIELDS = [['title', 140], ['summary', 400]];
const FACTCHECK_FIELDS = [['claim', 300], ['attribution', 200], ['reality', 700]];
const TIMELINE_FIELDS = [['title', 160], ['text', 600]];

function readJSON(target, fallback) {
  try {
    return JSON.parse(fs.readFileSync(target, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJSON(target, value) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function loadLanguages(root) {
  const list = readJSON(path.join(root, 'assets', 'i18n', 'languages.json'), []);
  return Array.isArray(list) ? list.filter((entry) => entry && entry.code) : [];
}

function bookPath(root, code) {
  return path.join(root, 'data', 'i18n', `${code}.json`);
}

function loadBook(root, code) {
  const book = readJSON(bookPath(root, code), {});
  return {
    updatedAt: book.updatedAt || null,
    items: book.items && typeof book.items === 'object' ? book.items : {},
    factchecks: book.factchecks && typeof book.factchecks === 'object' ? book.factchecks : {},
    timeline: book.timeline && typeof book.timeline === 'object' ? book.timeline : {},
  };
}

function buildPrompt(targetName, records, fields) {
  const payload = records.map((record, index) => {
    const entry = { i: index };
    for (const [key] of fields) entry[key] = record[key] || '';
    return entry;
  });

  const limits = fields.map(([key, max]) => `- "${key}": massimo ${max} caratteri`).join('\n');
  const shape = `{"items":[{"i":0,${fields.map(([key]) => `"${key}":"..."`).join(',')}}]}`;

  return [
    `Traduci dall'italiano verso questa lingua: ${targetName}.`,
    'Rispondi SOLO con JSON valido, esattamente in questa forma:',
    shape,
    '',
    'Regole:',
    '- traduzione fedele e naturale, con una lunghezza simile all’originale;',
    '- non aggiungere fatti, opinioni, nomi o dettagli che non ci sono;',
    '- mantieni invariati nomi propri, sigle (Onu, Cpi, Ocha, Ong) e cifre;',
    '- nessun commento, nessuna virgoletta attorno ai testi;',
    '- una voce per ogni indice ricevuto, nello stesso ordine;',
    'Limiti di lunghezza:',
    limits,
    '',
    'Testi da tradurre:',
    JSON.stringify(payload),
  ].join('\n');
}

async function translateBatch({ apiKey, model, systemInstruction, targetName, records, fields, onRequest }) {
  const prompt = buildPrompt(targetName, records, fields);
  const text = await generateJSON({
    apiKey,
    model,
    systemInstruction,
    prompt,
    temperature: 0.15,
    onRequest,
  });
  const parsed = parseJSONLoose(text);
  const list = Array.isArray(parsed) ? parsed : parsed?.items;
  if (!Array.isArray(list)) throw new Error('il modello non ha restituito traduzioni');

  const out = [];
  for (const raw of list) {
    const index = Number(raw?.i);
    if (!Number.isInteger(index) || index < 0 || index >= records.length) continue;
    const entry = {};
    let complete = true;
    for (const [key, max] of fields) {
      const value = truncate(cleanText(String(raw?.[key] || '')), max);
      if (!value) {
        complete = false;
        break;
      }
      entry[key] = value;
    }
    if (!complete) continue;
    out.push({ record: records[index], entry });
  }
  return out;
}

export async function runTranslations({
  root,
  languages,
  apiKey,
  model,
  systemInstruction,
  items,
  factchecks,
  timeline,
  state,
  maxCalls,
  log = () => {},
  warn = () => {},
}) {
  if (!apiKey) return { translated: 0, calls: 0 };

  const targets = (languages || []).filter((language) => language && language.code && language.code !== 'it' && language.prompt);
  if (!targets.length) return { translated: 0, calls: 0 };

  const wanted = new Set((items || []).map((item) => item.id).filter(Boolean));
  const wantedFactchecks = new Set((factchecks || []).map((fc) => fc.id).filter(Boolean));
  const wantedTimeline = new Set((timeline || []).map((event) => event.id).filter(Boolean));

  let calls = 0;
  let translated = 0;
  let visited = 0;
  const changed = [];
  const callLimit = Math.max(0, Math.floor(Number(maxCalls) || 0));
  const reserveRequest = () => {
    if (calls >= callLimit) {
      const error = new Error('tetto giornaliero raggiunto');
      error.dailyLimit = true;
      throw error;
    }
    calls += 1;
    state.calls = (Number(state.calls) || 0) + 1;
  };
  const cursor = Math.floor(Number(state.langCursor) || 0);
  const start = ((cursor % targets.length) + targets.length) % targets.length;

  for (let step = 0; step < targets.length; step += 1) {
    if (calls >= callLimit) break;
    visited = step + 1;

    const index = (start + step) % targets.length;
    const target = targets[index];
    const book = loadBook(root, target.code);

    const missingItems = (items || []).filter((item) => item && item.id && !book.items[item.id] && !item.translations?.[target.code]).slice(0, MAX_ITEMS_PER_CALL);
    const missingFactchecks = (factchecks || [])
      .filter((fc) => fc && fc.id && !book.factchecks[fc.id])
      .slice(0, MAX_FACTCHECKS_PER_CALL);
    const missingTimeline = (timeline || [])
      .filter((event) => event && event.id && event.title && !book.timeline[event.id])
      .slice(0, MAX_TIMELINE_PER_CALL);

    const jobs = [];
    if (missingItems.length) {
      jobs.push({
        records: missingItems.map((item) => ({
          id: item.id,
          title: item.title || '',
          summary: item.summary || item.excerpt || '',
        })),
        fields: ITEM_FIELDS,
        store: book.items,
      });
    }
    if (missingFactchecks.length) {
      jobs.push({
        records: missingFactchecks.map((fc) => ({
          id: fc.id,
          claim: fc.claim || '',
          attribution: fc.attribution || '',
          reality: fc.reality || '',
        })),
        fields: FACTCHECK_FIELDS,
        store: book.factchecks,
      });
    }
    if (missingTimeline.length) {
      jobs.push({
        records: missingTimeline.map((event) => ({
          id: event.id,
          title: event.title || '',
          text: event.text || '',
        })),
        fields: TIMELINE_FIELDS,
        store: book.timeline,
      });
    }

    if (!jobs.length) continue;

    let touched = false;

    for (const job of jobs) {
      if (calls >= maxCalls) break;
      try {
        const results = await translateBatch({
          apiKey,
          model,
          systemInstruction,
          targetName: target.prompt,
          records: job.records,
          fields: job.fields,
          onRequest: reserveRequest,
        });
        for (const { record, entry } of results) {
          if (!record.id) continue;
          job.store[record.id] = entry;
          translated += 1;
          touched = true;
        }
      } catch (error) {
        warn(`[lingue] ${target.code}: ${error?.message || error}`);
        break;
      }
    }

    if (touched) {
      book.updatedAt = new Date().toISOString();
      writeJSON(bookPath(root, target.code), {
        updatedAt: book.updatedAt,
        items: Object.fromEntries(Object.entries(book.items).filter(([id]) => wanted.has(id))),
        factchecks: Object.fromEntries(Object.entries(book.factchecks).filter(([id]) => wantedFactchecks.has(id))),
        timeline: Object.fromEntries(Object.entries(book.timeline).filter(([id]) => wantedTimeline.has(id))),
      });
      changed.push(target.code);
    }
  }

  state.langCursor = (start + visited) % targets.length;

  if (changed.length) log(`[lingue] aggiornate: ${changed.join(', ')} (${translated} testi)`);

  return { translated, calls };
}
