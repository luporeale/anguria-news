/* PRESSINE — interfaccia multilingue, aggiornamento live e cache locale. */
(function () {
  'use strict';

  var LANGS_URL = 'assets/i18n/languages.json';
  var I18N_URL = 'assets/i18n/';
  var DATA = { news: 'data/news.json', sources: 'data/sources.json', timeline: 'data/timeline.json' };
  var PAGE_SIZE = 9;
  var CATEGORY_KEYS = {
    Gaza: 'cat_gaza',
    Cisgiordania: 'cat_cisgiordania',
    'Diritti umani': 'cat_diritti',
    Diplomazia: 'cat_diplomazia',
    'Aiuti umanitari': 'cat_aiuti',
    'Giustizia internazionale': 'cat_giustizia',
  };
  var CATEGORY_COLORS = {
    Gaza: '#b52e2d',
    Cisgiordania: '#136746',
    'Diritti umani': '#627e89',
    Diplomazia: '#a27b42',
    'Aiuti umanitari': '#23885c',
    'Giustizia internazionale': '#765a7e',
  };
  var SOURCE_NOTE_KEYS = {
    wafa: 'src_note_wafa',
    'quds-news': 'src_note_quds',
    'aljazeera-en': 'src_note_aljazeera',
    ocha: 'src_note_ocha',
  };
  var ARROW = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M7 17 17 7M9 7h8v8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  var T = {};
  var LANGS = [];
  var currentLang = 'it';
  var uiCache = {};
  var i18nItems = {};
  var i18nFactchecks = {};
  var i18nTimeline = {};
  var extraBook = null;
  var extraBooks = {};
  var extraLoading = {};
  var extraRetryAfter = {};
  var refreshing = false;
  var state = {
    items: [], factchecks: [], meta: null, timeline: [], sources: [],
    category: 'Tutte', query: '', sort: 'recent', shown: PAGE_SIZE,
  };

  function $(id) { return document.getElementById(id); }

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function t(key, fallback) {
    if (T && typeof T[key] === 'string' && T[key]) return T[key];
    return fallback == null ? key : fallback;
  }

  function fill(text, values) {
    var out = String(text == null ? '' : text);
    Object.keys(values || {}).forEach(function (key) {
      out = out.split('{' + key + '}').join(String(values[key]));
    });
    return out;
  }

  function normalizeLocaleStrings(strings) {
    var out = Object.assign({}, strings || {});
    ['page_title', 'foot_rights'].forEach(function (key) {
      if (typeof out[key] === 'string') out[key] = out[key].replace(/Anguria/g, 'PRESSINE');
    });
    ['hero_kicker', 'foot_next_val'].forEach(function (key) {
      if (typeof out[key] === 'string') out[key] = out[key].replace(/20/g, '15');
    });
    return out;
  }

  function fmtDate(iso, withTime) {
    try {
      var date = new Date(iso);
      if (Number.isNaN(date.getTime())) return '';
      return new Intl.DateTimeFormat(currentLang, withTime
        ? { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }
        : { day: 'numeric', month: 'short', year: 'numeric' }).format(date);
    } catch (error) { return ''; }
  }

  function hostOf(url) {
    try { return new URL(url).hostname.replace(/^www\./, ''); } catch (error) { return ''; }
  }

  function currentTheme() {
    return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
  }

  function syncThemeUi() {
    var dark = currentTheme() === 'dark';
    var label = $('theme-toggle-text');
    if (label) label.textContent = dark ? t('theme_to_light', 'Chiaro') : t('theme_to_dark', 'Scuro');
    var button = $('theme-toggle');
    if (button) button.setAttribute('aria-pressed', dark ? 'true' : 'false');
    var meta = $('meta-theme');
    if (meta) meta.setAttribute('content', dark ? '#111a15' : '#f1efe7');
  }

  function setTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    try { localStorage.setItem('pressine-theme', theme); } catch (error) {}
    syncThemeUi();
  }

  function initTheme() {
    var saved = null;
    try { saved = localStorage.getItem('pressine-theme'); } catch (error) {}
    if (saved !== 'light' && saved !== 'dark') {
      saved = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
    document.documentElement.setAttribute('data-theme', saved);
    syncThemeUi();
    var button = $('theme-toggle');
    if (button) button.addEventListener('click', function () {
      setTheme(currentTheme() === 'dark' ? 'light' : 'dark');
    });
  }

  function fetchJSON(url) {
    return fetch(url, { cache: 'no-store', credentials: 'same-origin' }).then(function (response) {
      if (!response.ok) throw new Error('HTTP ' + response.status + ' su ' + url);
      return response.json();
    });
  }

  function pickInitialLang(codes) {
    var saved = null;
    try { saved = localStorage.getItem('pressine-lang'); } catch (error) {}
    if (saved && (codes.indexOf(saved) !== -1 || /^[a-z]{2,3}(?:-[a-z]{2,4})?$/i.test(saved))) return saved;
    var candidates = (navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || 'it'])
      .map(function (value) { return String(value || '').toLowerCase(); });
    for (var i = 0; i < candidates.length; i += 1) {
      var base = candidates[i].split('-')[0];
      if (codes.indexOf(base) !== -1) return base;
    }
    return codes.indexOf('it') !== -1 ? 'it' : codes[0];
  }

  function applyDir(code) {
    var entry = LANGS.find(function (language) { return language.code === code; });
    var base = String(code || '').toLowerCase().split('-')[0];
    var rtl = entry ? entry.dir === 'rtl' : ['ar', 'fa', 'ur', 'he', 'ps', 'dv', 'ku', 'yi'].indexOf(base) !== -1;
    document.documentElement.setAttribute('lang', code || 'it');
    document.documentElement.setAttribute('dir', rtl ? 'rtl' : 'ltr');
  }

  function supportedLanguage(code) {
    return LANGS.some(function (language) { return language.code === code; });
  }

  function loadExtraBook(code) {
    if (extraBooks[code]) return extraBooks[code];
    var empty = { ui: {}, items: {}, factchecks: {}, timeline: {} };
    try {
      var parsed = JSON.parse(localStorage.getItem('pressine-translations-' + code) || '{}');
      parsed = parsed && typeof parsed === 'object' ? parsed : {};
      extraBooks[code] = {
        ui: parsed.ui && typeof parsed.ui === 'object' ? parsed.ui : {},
        items: parsed.items && typeof parsed.items === 'object' ? parsed.items : {},
        factchecks: parsed.factchecks && typeof parsed.factchecks === 'object' ? parsed.factchecks : {},
        timeline: parsed.timeline && typeof parsed.timeline === 'object' ? parsed.timeline : {},
      };
    } catch (error) { extraBooks[code] = empty; }
    return extraBooks[code];
  }

  function saveExtraBook(code, book) {
    try { localStorage.setItem('pressine-translations-' + code, JSON.stringify(book)); } catch (error) {}
  }

  function applyExtraBook(book) {
    extraBook = book;
    T = Object.assign({}, normalizeLocaleStrings(uiCache.it || {}), book.ui || {});
    i18nItems = book.items || {};
    i18nFactchecks = book.factchecks || {};
    i18nTimeline = book.timeline || {};
  }

  function missingTranslationRecords(code, records) {
    var book = loadExtraBook(code);
    return records.map(function (record) {
      var found = record.type === 'ui' ? book.ui[record.id] : book[record.type][record.id];
      var fields = {};
      Object.keys(record.fields || {}).forEach(function (key) {
        var value = record.fields[key];
        if (typeof value === 'string' && value.trim() && !(found && found[key])) fields[key] = value;
      });
      return { type: record.type, id: record.id, fields: fields };
    }).filter(function (record) { return Object.keys(record.fields).length > 0; });
  }

  function customTranslationRecords(code) {
    var records = [];
    var ui = uiCache.it || {};
    var uiKeys = Object.keys(ui);
    for (var i = 0; i < uiKeys.length; i += 16) {
      var uiFields = {};
      uiKeys.slice(i, i + 16).forEach(function (key) { uiFields[key] = ui[key]; });
      records.push({ type: 'ui', id: 'chrome-' + Math.floor(i / 16), fields: uiFields });
    }
    state.items.slice(0, Math.max(PAGE_SIZE, Math.min(state.shown, 18))).forEach(function (item) {
      if (item && item.id) records.push({ type: 'items', id: item.id, fields: { title: item.title || '', summary: item.summary || item.excerpt || '' } });
    });
    state.factchecks.slice(0, 8).forEach(function (item) {
      if (item && item.id) records.push({ type: 'factchecks', id: item.id, fields: { claim: item.claim || '', attribution: item.attribution || '', reality: item.reality || '' } });
    });
    state.timeline.slice(0, 12).forEach(function (item) {
      if (item && item.id) records.push({ type: 'timeline', id: item.id, fields: { title: item.title || '', text: item.text || '' } });
    });
    return missingTranslationRecords(code, records);
  }

  function extraStatus(message, isError) {
    var node = $('translation-status');
    if (!node) return;
    node.textContent = message || '';
    node.classList.toggle('is-error', Boolean(isError));
  }

  function requestExtraTranslations(code, records) {
    if (extraLoading[code] || !records.length || Date.now() < (extraRetryAfter[code] || 0)) return Promise.resolve(false);
    var book = loadExtraBook(code);
    extraLoading[code] = true;
    if (currentLang === code) extraStatus(t('translation_pending', 'Traduzione in corso…'), false);
    var batches = [];
    for (var i = 0; i < records.length; i += 8) batches.push(records.slice(i, i + 8));

    var chain = Promise.resolve();
    batches.forEach(function (batch) {
      chain = chain.then(function () {
        return fetch('/api/translate', {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ language: code, records: batch.map(function (record) {
            return { id: record.type + ':' + record.id, fields: record.fields };
          }) }),
        }).then(function (response) {
          return response.json().catch(function () { return {}; }).then(function (payload) {
            if (!response.ok) throw new Error(payload.error || 'HTTP ' + response.status);
            var translated = payload.translations || {};
            batch.forEach(function (record) {
              var result = translated[record.type + ':' + record.id];
              if (!result || typeof result !== 'object') return;
              if (record.type === 'ui') Object.assign(book.ui, result);
              else book[record.type][record.id] = Object.assign({}, book[record.type][record.id] || {}, result);
            });
          });
        });
      });
    });

    return chain.then(function () {
      saveExtraBook(code, book);
      extraRetryAfter[code] = 0;
      if (currentLang === code) extraStatus('', false);
      return true;
    }).catch(function (error) {
      extraRetryAfter[code] = Date.now() + 60000;
      if (currentLang === code) extraStatus(t('translation_unavailable', 'Traduzione su richiesta non disponibile. I testi originali restano accessibili.'), true);
      return false;
    }).then(function (success) {
      delete extraLoading[code];
      if (currentLang === code) {
        applyExtraBook(book);
        syncChrome();
        renderAll();
      }
      return success;
    });
  }

  function languageDisplayName(code) {
    try { return new Intl.DisplayNames(['it'], { type: 'language' }).of(code) || code; } catch (error) { return code; }
  }

  function loadLanguage(code) {
    applyDir(code);
    if (!supportedLanguage(code)) {
      currentLang = code;
      extraBook = loadExtraBook(code);
      applyExtraBook(extraBook);
      return requestExtraTranslations(code, customTranslationRecords(code));
    }

    if (!uiCache[code]) {
      uiCache[code] = fetchJSON(I18N_URL + code + '.json').then(normalizeLocaleStrings).catch(function () { return null; });
    }
    var contentPromise = code === 'it' ? Promise.resolve(null) : fetchJSON('data/i18n/' + code + '.json').catch(function () { return null; });
    return Promise.all([uiCache[code], contentPromise]).then(function (results) {
      var strings = results[0];
      var book = results[1];
      T = strings && typeof strings === 'object' ? strings : normalizeLocaleStrings(uiCache.it || {});
      currentLang = code;
      i18nItems = book && book.items && typeof book.items === 'object' ? book.items : {};
      i18nFactchecks = book && book.factchecks && typeof book.factchecks === 'object' ? book.factchecks : {};
      i18nTimeline = book && book.timeline && typeof book.timeline === 'object' ? book.timeline : {};
      var select = $('lang-select');
      if (select) select.value = code;
    });
  }

  function syncChrome() {
    document.title = t('page_title', 'PRESSINE — notizie dalla Palestina');
    document.querySelectorAll('[data-i18n]').forEach(function (node) {
      var key = node.getAttribute('data-i18n');
      if (key) node.textContent = t(key, node.textContent);
    });
    document.querySelectorAll('[data-i18n-placeholder]').forEach(function (node) {
      node.setAttribute('placeholder', t(node.getAttribute('data-i18n-placeholder'), ''));
    });
    document.querySelectorAll('[data-i18n-aria]').forEach(function (node) {
      node.setAttribute('aria-label', t(node.getAttribute('data-i18n-aria'), ''));
    });
    document.querySelectorAll('[data-i18n-alt]').forEach(function (node) {
      node.setAttribute('alt', t(node.getAttribute('data-i18n-alt'), node.getAttribute('alt') || ''));
    });
    var langSelect = $('lang-select');
    if (langSelect) langSelect.setAttribute('aria-label', t('lang_label', 'Lingua'));
    syncThemeUi();
  }

  function addLanguageOption(select, code, label) {
    if (!select || Array.prototype.some.call(select.options, function (option) { return option.value === code; })) return;
    var option = document.createElement('option');
    option.value = code;
    option.textContent = label;
    select.insertBefore(option, select.querySelector('option[value="__other__"]'));
  }

  function showLanguageDialog() {
    var dialog = $('language-dialog');
    var field = $('extra-language-code');
    if (dialog && typeof dialog.showModal === 'function') {
      dialog.showModal();
      if (field) { field.value = ''; window.setTimeout(function () { field.focus(); }, 30); }
      return;
    }
    var value = window.prompt(t('lang_code_help', 'Codice lingua, per esempio ja o sw'));
    if (value) activateExtraLanguage(value);
  }

  function activateExtraLanguage(value) {
    var code = String(value || '').trim().toLowerCase();
    if (!/^[a-z]{2,3}(?:-[a-z]{2,4})?$/.test(code) || supportedLanguage(code)) return false;
    var select = $('lang-select');
    addLanguageOption(select, code, languageDisplayName(code));
    if (select) select.value = code;
    try { localStorage.setItem('pressine-lang', code); } catch (error) {}
    loadLanguage(code).then(function () { syncChrome(); renderAll(); });
    return true;
  }

  function buildLangSelect() {
    var select = $('lang-select');
    if (!select) return;
    select.innerHTML = '';
    LANGS.forEach(function (language) {
      var option = document.createElement('option');
      option.value = language.code;
      option.textContent = language.name || language.code;
      select.appendChild(option);
    });
    var saved = null;
    try { saved = localStorage.getItem('pressine-lang'); } catch (error) {}
    if (saved && !supportedLanguage(saved)) addLanguageOption(select, saved, languageDisplayName(saved));
    var other = document.createElement('option');
    other.value = '__other__';
    other.textContent = t('lang_more', 'Altra lingua…');
    select.appendChild(other);
    select.value = supportedLanguage(currentLang) || Array.prototype.some.call(select.options, function (option) { return option.value === currentLang; }) ? currentLang : 'it';
    select.addEventListener('change', function () {
      var code = select.value;
      if (code === '__other__') {
        select.value = currentLang;
        showLanguageDialog();
        return;
      }
      try { localStorage.setItem('pressine-lang', code); } catch (error) {}
      loadLanguage(code).then(function () { syncChrome(); renderAll(); });
    });
  }

  function translationFor(record, key, fallback) {
    return record && typeof record[key] === 'string' && record[key] ? record[key] : fallback || '';
  }

  function baseLangOf(item) { return item && item.ai === false ? 'en' : 'it'; }

  function viewItem(item) {
    var baseLang = baseLangOf(item);
    var record = currentLang !== baseLang
      ? ((item.translations && item.translations[currentLang]) || i18nItems[item.id])
      : null;
    var translated = Boolean(record && record.title);
    return {
      title: translationFor(record, 'title', item.title),
      summary: translationFor(record, 'summary', item.summary || item.excerpt || ''),
      showBadge: !translated && baseLang !== currentLang,
    };
  }

  function viewFactcheck(item) {
    var record = currentLang !== 'it' ? i18nFactchecks[item.id] : null;
    return {
      claim: translationFor(record, 'claim', item.claim),
      attribution: translationFor(record, 'attribution', item.attribution),
      reality: translationFor(record, 'reality', item.reality),
    };
  }

  function viewEvent(item) {
    var record = currentLang !== 'it' ? i18nTimeline[item.id] : null;
    return { title: translationFor(record, 'title', item.title), text: translationFor(record, 'text', item.text) };
  }

  function categoriesOf(items) {
    var order = Object.keys(CATEGORY_KEYS);
    var found = {};
    items.forEach(function (item) { if (item.category) found[item.category] = true; });
    return order.filter(function (category) { return found[category]; });
  }

  function filteredItems() {
    var query = state.query.trim().toLowerCase();
    var list = state.items.filter(function (item) {
      if (state.category !== 'Tutte' && item.category !== state.category) return false;
      if (!query) return true;
      var view = viewItem(item);
      var haystack = [view.title, view.summary, item.title, item.summary, item.excerpt, item.source, item.category, (item.tags || []).join(' ')].join(' ').toLowerCase();
      return query.split(/\s+/).every(function (word) { return haystack.indexOf(word) !== -1; });
    });
    list.sort(function (a, b) {
      if (state.sort === 'important') {
        var difference = (b.importance || 0) - (a.importance || 0);
        if (difference) return difference;
      }
      return new Date(b.published) - new Date(a.published);
    });
    return list;
  }

  function renderUpdate() {
    var pill = $('update-text');
    var footer = $('footer-update');
    var meta = state.meta;
    if (!meta || (!meta.lastUpdate && !meta.updatedAt)) {
      if (pill) pill.textContent = t('upd_none', 'Aggiornamento non ancora disponibile.');
      if (footer) footer.textContent = '—';
      return;
    }
    var date = meta.lastUpdate || meta.updatedAt;
    if (pill) pill.textContent = fill(t('upd_prefix', 'Ultimo aggiornamento: {date}'), { date: fmtDate(date, true) });
    if (footer) footer.textContent = fmtDate(date, true);
  }

  function renderStats() {
    var stats = $('stats');
    if (!stats) return;
    var values = stats.querySelectorAll('.stat-value');
    if (values[0]) values[0].textContent = String((state.meta && state.meta.totalItems) || state.items.length || 0);
    if (values[1]) values[1].textContent = String(state.sources.length);
    if (values[2]) values[2].textContent = String(state.factchecks.length);
  }

  function renderTicker() {
    var track = $('ticker');
    if (!track) return;
    var top = state.items.slice(0, 8);
    if (!top.length) {
      track.innerHTML = '<span class="ticker-item">' + esc(t('ticker_empty', 'Nessuna notizia al momento.')) + '</span>';
      return;
    }
    var html = top.map(function (item) {
      var view = viewItem(item);
      return '<a class="ticker-item" href="' + esc(item.url) + '" target="_blank" rel="noopener noreferrer"><span>' +
        esc(t(CATEGORY_KEYS[item.category] || '', item.category || '')) + '</span><strong>' + esc(view.title) + '</strong><span>' +
        esc(item.source || '') + '</span></a>';
    }).join('');
    track.innerHTML = html + html;
  }

  function renderCoverage() {
    var chart = $('coverage-chart');
    if (!chart) return;
    if (!state.items.length) {
      chart.innerHTML = '<p class="loading">' + esc(t('loading_news', 'Carico le notizie…')) + '</p>';
      return;
    }
    var counts = {};
    state.items.forEach(function (item) { if (item.category) counts[item.category] = (counts[item.category] || 0) + 1; });
    var total = state.items.length;
    var categories = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; });
    chart.innerHTML = categories.map(function (category) {
      var amount = counts[category];
      var percent = Math.max(4, Math.round((amount / total) * 100));
      var label = t(CATEGORY_KEYS[category] || '', category);
      return '<div class="coverage-row"><span class="coverage-name">' + esc(label) + '</span><span class="coverage-track" aria-hidden="true"><i class="coverage-bar" style="--coverage:' + percent + '%;--bar:' + (CATEGORY_COLORS[category] || '#136746') + '"></i></span><span class="coverage-count">' + amount + '</span></div>';
    }).join('');
    chart.setAttribute('aria-label', fill(t('coverage_aria', 'Notizie per tema: {n}'), { n: total }));
  }

  function renderChips() {
    var box = $('chips');
    if (!box) return;
    var html = '<button type="button" class="chip" data-cat="" aria-pressed="' + (state.category === 'Tutte' ? 'true' : 'false') + '">' + esc(t('chip_all', 'Tutte')) + '</button>';
    html += categoriesOf(state.items).map(function (category) {
      return '<button type="button" class="chip" data-cat="' + esc(category) + '" aria-pressed="' +
        (state.category === category ? 'true' : 'false') + '">' + esc(t(CATEGORY_KEYS[category] || '', category)) + '</button>';
    }).join('');
    box.innerHTML = html;
    box.querySelectorAll('.chip').forEach(function (button) {
      button.addEventListener('click', function () {
        state.category = button.getAttribute('data-cat') || 'Tutte';
        state.shown = PAGE_SIZE;
        renderChips();
        renderFeed();
      });
    });
  }

  function importanceDots(value) {
    var amount = Math.min(5, Math.max(1, Number(value) || 3));
    var label = fill(t('importance_label', 'Importanza {n} su 5'), { n: amount });
    var html = '<span class="importance" title="' + esc(label) + '" aria-label="' + esc(label) + '">';
    for (var i = 1; i <= 5; i += 1) html += '<i class="' + (i <= amount ? 'on' : '') + '"></i>';
    return html + '</span>';
  }

  function illustrationFor(item) {
    if (item.category === 'Gaza' || item.category === 'Aiuti umanitari') return 'assets/illustrations/gaza.svg';
    if (item.category === 'Cisgiordania') return 'assets/illustrations/olive-groves.svg';
    return 'assets/illustrations/documents.svg';
  }

  function cardHTML(item) {
    var view = viewItem(item);
    var kind = item.kind === 'analisi' ? t('kind_analysis', 'Analisi') : t('kind_news', 'Notizia');
    var badge = view.showBadge ? '<span class="badge badge--warn">' + esc(t('badge_original', 'Lingua originale')) + '</span>' : '';
    var categoryColor = CATEGORY_COLORS[item.category] || '#136746';
    return '<article class="card' + (view.showBadge ? ' card--noai' : '') + '" style="--cat:' + categoryColor + '">' +
      '<div class="card-media"><img src="' + illustrationFor(item) + '" alt="" loading="lazy" width="600" height="338"></div>' +
      '<div class="card-content"><div class="card-top"><span class="cat">' + esc(t(CATEGORY_KEYS[item.category] || '', item.category || '')) + '</span>' +
      '<span class="badge">' + esc(kind) + '</span>' + badge + '</div>' +
      '<h3 class="card-title"><a href="' + esc(item.url) + '" target="_blank" rel="noopener noreferrer">' + esc(view.title) + '</a></h3>' +
      '<p class="card-summary">' + esc(view.summary) + '</p>' +
      '<div class="card-foot"><span class="source-name">' + esc(item.source || hostOf(item.url)) + '</span>' +
      '<time class="card-time" datetime="' + esc(item.published) + '">' + esc(fmtDate(item.published, false)) + '</time>' +
      importanceDots(item.importance) + '<a class="card-link" href="' + esc(item.url) + '" target="_blank" rel="noopener noreferrer">' +
      esc(t('card_link', 'Originale')) + ARROW + '</a></div></div></article>';
  }

  function requestVisibleTranslations(list) {
    if (!currentLang || supportedLanguage(currentLang)) return;
    var records = list.slice(0, state.shown).map(function (item) {
      return { type: 'items', id: item.id, fields: { title: item.title || '', summary: item.summary || item.excerpt || '' } };
    });
    records = missingTranslationRecords(currentLang, records);
    if (records.length) requestExtraTranslations(currentLang, records);
  }

  function renderFeed() {
    var feed = $('feed');
    var more = $('more');
    var count = $('search-count');
    if (!feed) return;
    var list = filteredItems();
    if (count) count.textContent = state.query.trim() || state.category !== 'Tutte' ? fill(t('results', 'Risultati: {n}'), { n: list.length }) : '';
    if (!list.length) {
      feed.innerHTML = '<p class="loading">' + esc(t('no_results', 'Nessuna notizia trovata.')) + '</p>';
      if (more) more.hidden = true;
      return;
    }
    var visible = list.slice(0, state.shown);
    feed.innerHTML = visible.map(cardHTML).join('');
    if (more) {
      var remaining = Math.max(0, list.length - state.shown);
      more.hidden = remaining === 0;
      if (remaining) more.textContent = fill(t('more', 'Mostra altre ({n})'), { n: remaining });
    }
    requestVisibleTranslations(list);
  }

  function renderFactchecks() {
    var box = $('factchecks');
    if (!box) return;
    if (!state.factchecks.length) {
      box.innerHTML = '<p class="loading">' + esc(t('checks_empty', 'Nessuna verifica pubblicata al momento.')) + '</p>';
      return;
    }
    box.innerHTML = state.factchecks.map(function (item) {
      var view = viewFactcheck(item);
      var verdict = item.verdict || 'non verificato';
      var verdictLabel = t(verdict === 'smentito' ? 'verdict_smentito' : verdict === 'fuorviante' ? 'verdict_fuorviante' : 'verdict_nv', verdict);
      var cls = verdict === 'smentito' ? 'verdict--smentito' : verdict === 'fuorviante' ? 'verdict--fuorviante' : 'verdict--non-verificato';
      var sources = (item.sources || []).map(function (source) {
        return '<li><a href="' + esc(source.url) + '" target="_blank" rel="noopener noreferrer">' + esc(source.name || hostOf(source.url)) + ARROW + '</a></li>';
      }).join('');
      return '<article class="check"><div class="check-head"><span class="check-verdict ' + cls + '">' + esc(verdictLabel) + '</span><time class="check-date">' +
        esc(item.date ? fmtDate(item.date, false) : '') + '</time></div><div class="check-body"><div class="check-block check-block--claim"><span class="check-label">' +
        esc(t('label_claim', 'Affermazione')) + '</span><p class="check-claim">«' + esc(view.claim) + '»</p>' +
        (view.attribution ? '<p class="check-attribution">' + esc(view.attribution) + '</p>' : '') + '</div><div class="check-block check-block--reality"><span class="check-label">' +
        esc(t('label_reality', 'Cosa risulta dalle fonti')) + '</span><p class="check-reality">' + esc(view.reality) + '</p>' +
        (sources ? '<ul class="check-sources">' + sources + '</ul>' : '') + '</div></div></article>';
    }).join('');
  }

  function renderTimeline() {
    var box = $('timeline');
    if (!box) return;
    if (!state.timeline.length) {
      box.innerHTML = '<p class="loading">' + esc(t('tl_loading', 'Cronologia in preparazione.')) + '</p>';
      return;
    }
    box.innerHTML = state.timeline.map(function (item) {
      var view = viewEvent(item);
      return '<article class="tl-item"><div class="tl-year">' + esc(item.year) + '</div><h3 class="tl-title">' + esc(view.title) + '</h3><p class="tl-text">' +
        esc(view.text) + '</p>' + (item.source ? '<span class="tl-source">' + esc(t('tl_source', 'Fonte')) + ': <a href="' + esc(item.source.url) +
        '" target="_blank" rel="noopener noreferrer">' + esc(item.source.name) + '</a></span>' : '') + '</article>';
    }).join('');
  }

  function renderSources() {
    var box = $('sources');
    if (!box) return;
    if (!state.sources.length) {
      box.innerHTML = '<li class="loading">' + esc(t('loading_news', 'Carico le fonti…')) + '</li>';
      return;
    }
    box.innerHTML = state.sources.map(function (source) {
      var live = Boolean(source.feed);
      var noteKey = SOURCE_NOTE_KEYS[source.id];
      var note = noteKey ? t(noteKey, source.note || '') : source.note || '';
      return '<li class="source-card"><span class="source-kind">' + esc(t(source.kind === 'organismo' ? 'src_org' : 'src_media', '')) +
        '</span><a href="' + esc(source.site) + '" target="_blank" rel="noopener noreferrer">' + esc(source.name) + ARROW + '</a>' +
        '<span class="feed-badge' + (live ? '' : ' feed-badge--off') + '">' + (live ? '● ' : '○ ') + esc(t(live ? 'feed_on' : 'feed_off', '')) +
        '</span>' + (note ? '<p class="source-note">' + esc(note) + '</p>' : '') + '</li>';
    }).join('');
  }

  function renderAll() {
    syncChrome();
    renderUpdate();
    renderStats();
    renderTicker();
    renderCoverage();
    renderChips();
    renderFeed();
    renderFactchecks();
    renderTimeline();
    renderSources();
    if (currentLang && !supportedLanguage(currentLang)) {
      requestExtraTranslations(currentLang, customTranslationRecords(currentLang));
    }
  }

  function refreshData() {
    if (refreshing || document.hidden) return;
    refreshing = true;
    var stamp = Date.now();
    Promise.all([
      fetchJSON(DATA.news + '?v=' + stamp),
      fetchJSON(DATA.sources + '?v=' + stamp),
      fetchJSON(DATA.timeline + '?v=' + stamp),
    ]).then(function (results) {
      var news = results[0] || {};
      var sourcesDoc = results[1] || {};
      var timelineDoc = results[2] || {};
      if (!Array.isArray(news.items) || !Array.isArray(sourcesDoc.sources)) return;
      var nextItems = news.items;
      var nextFactchecks = Array.isArray(news.factchecks) ? news.factchecks : [];
      var nextSources = sourcesDoc.sources;
      var nextTimeline = Array.isArray(timelineDoc.events) ? timelineDoc.events : Array.isArray(timelineDoc) ? timelineDoc : [];
      var changed = !state.meta || !news.meta || state.meta.updatedAt !== news.meta.updatedAt ||
        JSON.stringify(state.items) !== JSON.stringify(nextItems) ||
        JSON.stringify(state.factchecks) !== JSON.stringify(nextFactchecks) ||
        JSON.stringify(state.sources) !== JSON.stringify(nextSources) ||
        JSON.stringify(state.timeline) !== JSON.stringify(nextTimeline);
      if (!changed) return;
      state.items = nextItems;
      state.factchecks = nextFactchecks;
      state.meta = news.meta || null;
      state.sources = nextSources;
      state.timeline = nextTimeline;
      renderAll();
    }).catch(function () {
      /* La copia già mostrata resta disponibile se la rete non risponde. */
    }).then(function () { refreshing = false; });
  }

  function bindControls() {
    var search = $('search');
    if (search) {
      var timer = null;
      search.addEventListener('input', function () {
        clearTimeout(timer);
        timer = window.setTimeout(function () { state.query = search.value || ''; state.shown = PAGE_SIZE; renderFeed(); }, 140);
      });
    }
    var sort = $('sort');
    if (sort) sort.addEventListener('change', function () { state.sort = sort.value; state.shown = PAGE_SIZE; renderFeed(); });
    var more = $('more');
    if (more) more.addEventListener('click', function () { state.shown += PAGE_SIZE; renderFeed(); });

    var form = $('extra-language-form');
    if (form) form.addEventListener('submit', function (event) {
      event.preventDefault();
      var field = $('extra-language-code');
      if (!field || !field.reportValidity()) return;
      var activated = activateExtraLanguage(field.value);
      if (!activated) { field.setCustomValidity(t('lang_code_help', 'Inserisci un codice lingua non presente nella lista.')); field.reportValidity(); field.setCustomValidity(''); return; }
      var dialog = $('language-dialog');
      if (dialog && dialog.open) dialog.close();
    });
    ['language-dialog-cancel', 'language-dialog-cancel-bottom'].forEach(function (id) {
      var button = $(id);
      if (button) button.addEventListener('click', function () { var dialog = $('language-dialog'); if (dialog) dialog.close(); });
    });
  }

  function boot() {
    initTheme();
    bindControls();
    Promise.all([
      fetchJSON(LANGS_URL).catch(function () { return []; }),
      fetchJSON(I18N_URL + 'it.json').catch(function () { return {}; }),
      fetchJSON(DATA.news).catch(function () { return {}; }),
      fetchJSON(DATA.sources).catch(function () { return {}; }),
      fetchJSON(DATA.timeline).catch(function () { return {}; }),
    ]).then(function (results) {
      LANGS = Array.isArray(results[0]) ? results[0] : [];
      uiCache.it = normalizeLocaleStrings(results[1] || {});
      var news = results[2] || {};
      var sourcesDoc = results[3] || {};
      var timelineDoc = results[4] || {};
      state.items = Array.isArray(news.items) ? news.items : [];
      state.factchecks = Array.isArray(news.factchecks) ? news.factchecks : [];
      state.meta = news.meta || null;
      state.sources = Array.isArray(sourcesDoc.sources) ? sourcesDoc.sources : [];
      state.timeline = Array.isArray(timelineDoc.events) ? timelineDoc.events : Array.isArray(timelineDoc) ? timelineDoc : [];
      var codes = LANGS.map(function (language) { return language.code; }).filter(Boolean);
      if (!codes.length) codes = ['it'];
      var start = pickInitialLang(codes);
      currentLang = supportedLanguage(start) ? start : 'it';
      T = uiCache.it || {};
      buildLangSelect();
      loadLanguage(start).then(function () {
        syncChrome();
        renderAll();
        if (!state.items.length) {
          var feed = $('feed');
          if (feed) feed.innerHTML = '<p class="loading">' + esc(t('loading_first', 'La prima raccolta automatica delle notizie apparirà qui.')) + '</p>';
        }
      });
      window.setInterval(refreshData, 60000);
      document.addEventListener('visibilitychange', function () { if (!document.hidden) refreshData(); });
      window.addEventListener('focus', refreshData);
    });

    if ('serviceWorker' in navigator && /^https?:/.test(window.location.protocol)) {
      window.addEventListener('load', function () { navigator.serviceWorker.register('sw.js').catch(function () {}); });
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
