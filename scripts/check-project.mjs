import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (...parts) => JSON.parse(fs.readFileSync(path.join(ROOT, ...parts), 'utf8'));
const fail = (message) => { throw new Error(message); };
const requiredLanguages = ['it', 'en', 'ar', 'fr', 'es', 'de', 'tr', 'pt', 'ru', 'id', 'ur'];
const languages = read('assets', 'i18n', 'languages.json');
const codes = languages.map((language) => language.code);
if (JSON.stringify(codes) !== JSON.stringify(requiredLanguages)) fail('Elenco lingue non conforme: ' + codes.join(', '));

const baseStrings = read('assets', 'i18n', 'it.json');
for (const code of codes) {
  const strings = read('assets', 'i18n', code + '.json');
  const missing = Object.keys(baseStrings).filter((key) => typeof strings[key] !== 'string' || !strings[key]);
  if (missing.length) fail(code + ': chiavi UI mancanti: ' + missing.join(', '));
  const book = read('data', 'i18n', code + '.json');
  if (!book.items || !book.factchecks || !book.timeline) fail(code + ': archivio traduzioni non valido');
}

const sourceDoc = read('data', 'sources.json');
const sources = sourceDoc.sources || [];
const sourceById = new Map(sources.map((source) => [source.id, source]));
const hostsForSource = (source) => [source.feed, source.site].filter(Boolean).map((value) => new URL(value).hostname.replace(/^www\./, ''));
if (sources.filter((source) => source.feed).length < 5) fail('Whitelist feed troppo corta.');
const news = read('data', 'news.json');
for (const item of news.items || []) {
  const source = sourceById.get(item.source_id);
  if (!source) fail('Notizia con fonte fuori whitelist: ' + item.id);
  let article;
  try { article = new URL(item.url); } catch { fail('Link notizia non valido: ' + item.id); }
  if (article.protocol !== 'https:' || article.username || article.password) fail('Il link notizia deve usare HTTPS senza credenziali: ' + item.url);
  const hostname = article.hostname.replace(/^www\./, '');
  if (!hostsForSource(source).some((host) => hostname === host || hostname.endsWith('.' + host))) fail('URL non appartenente alla fonte dichiarata: ' + item.url);
  if (!item.source || !item.title || !item.summary || !Number.isFinite(new Date(item.published).getTime())) fail('Notizia incompleta: ' + item.id);
  if (item.pipeline_version === 2) {
    const missing = requiredLanguages.filter((code) => !item.translations || !item.translations[code]?.title || !item.translations[code]?.summary);
    if (missing.length) fail('Traduzioni incomplete per ' + item.id + ': ' + missing.join(', '));
  }
}
for (const check of news.factchecks || []) {
  const distinctSources = new Set((check.sources || []).map((source) => source.source_id));
  if (distinctSources.size !== (check.sources || []).length) fail('Fonti duplicate nella verifica: ' + check.id);
  if (check.verdict !== 'non verificato' && distinctSources.size < 2) fail('Verifica senza due fonti indipendenti: ' + check.id);
}
for (const file of ['index.html', 'assets/icons/pressine.svg', 'assets/illustrations/dispatch.svg', 'assets/illustrations/territories.svg', 'assets/illustrations/gaza.svg', 'assets/illustrations/olive-groves.svg', 'assets/illustrations/documents.svg']) {
  if (!fs.existsSync(path.join(ROOT, file))) fail('File richiesto mancante: ' + file);
}
console.log('PRESSINE: lingue, archivi, feed whitelist, notizie, verifiche e asset validi.');
