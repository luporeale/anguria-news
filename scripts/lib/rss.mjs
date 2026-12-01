// Parser minimale di feed RSS 2.0, RDF e Atom.
// Scritto a mano per non aggiungere dipendenze alla pipeline.

import { cleanText, toISO } from './util.mjs';

function matchAll(text, regex) {
  const out = [];
  regex.lastIndex = 0;
  let match = regex.exec(text);
  while (match !== null) {
    out.push(match[0]);
    match = regex.exec(text);
  }
  return out;
}

function unwrapCdata(value) {
  const trimmed = String(value || '').trim();
  const cdata = trimmed.match(/^<!\[CDATA\[([\s\S]*?)\]\]>$/);
  return (cdata ? cdata[1] : trimmed).trim();
}

function tagContent(block, names) {
  for (const name of names) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)</${escaped}>`, 'i');
    const match = block.match(regex);
    if (match && match[1] !== undefined) return unwrapCdata(match[1]);
  }
  return '';
}

function firstAttribute(block, names, attribute) {
  for (const name of names) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = block.match(new RegExp(`<${escaped}\\b([^>]*)\\/?\\s*>`, 'i'));
    if (!match) continue;
    const value = (match[1].match(new RegExp(`\\b${attribute}\\s*=\\s*["']([^"']+)["']`, 'i')) || [])[1];
    if (value) return value.trim();
  }
  return '';
}

function safeHttpUrl(value) {
  try {
    const url = new URL(String(value || '').trim());
    return ['http:', 'https:'].includes(url.protocol) ? url.toString() : '';
  } catch {
    return '';
  }
}

function imageOf(block) {
  const candidates = [
    firstAttribute(block, ['media:thumbnail', 'media:content'], 'url'),
    firstAttribute(block, ['enclosure'], 'url'),
    firstAttribute(block, ['image'], 'href'),
  ];
  for (const candidate of candidates) {
    const url = safeHttpUrl(candidate);
    if (url) return url;
  }
  return '';
}

function firstHref(block) {
  const tags = matchAll(block, /<link\b[^>]*\/?>/gi);
  let fallback = '';
  for (const tag of tags) {
    const href = (tag.match(/href\s*=\s*["']([^"']+)["']/i) || [])[1];
    if (!href) continue;
    const rel = (tag.match(/rel\s*=\s*["']([^"']+)["']/i) || [])[1] || 'alternate';
    if (rel === 'alternate') return href;
    if (!fallback && rel !== 'self') fallback = href;
  }
  return fallback;
}

function linkOf(block, isAtom) {
  if (isAtom) {
    const href = firstHref(block);
    if (href) return href;
  }
  const text = tagContent(block, ['link']);
  const cleaned = cleanText(text);
  if (cleaned && /^https?:\/\//i.test(cleaned)) return cleaned;
  const href = firstHref(block);
  return href || '';
}

function normalizeEntry(block, isAtom) {
  const title = cleanText(tagContent(block, ['title']));
  const link = linkOf(block, isAtom);
  const rawDescription = tagContent(block, [
    'content:encoded',
    'description',
    'summary',
    'content',
    'media:description',
  ]);
  const summary = cleanText(rawDescription).slice(0, 900);
  const rawDate = cleanText(tagContent(block, ['pubDate', 'published', 'updated', 'dc:date', 'date']));
  const author = cleanText(tagContent(block, ['dc:creator', 'author', 'creator', 'media:credit']));
  return {
    title,
    link,
    summary,
    date: toISO(rawDate),
    image: imageOf(block),
    author: author || null,
  };
}

export function parseFeed(xml) {
  const source = String(xml || '');
  if (!source.trim()) return [];
  const isAtom = /<feed[\s>]/i.test(source);
  const blocks = isAtom
    ? matchAll(source, /<entry[\s>][\s\S]*?<\/entry>/gi)
    : matchAll(source, /<item[\s>][\s\S]*?<\/item>/gi);
  const seen = new Set();
  const items = [];
  for (const block of blocks) {
    const item = normalizeEntry(block, isAtom);
    if (!item.title || !item.link || !/^https?:\/\//i.test(item.link)) continue;
    const key = `${item.link}|${item.title}`;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push(item);
  }
  return items;
}
