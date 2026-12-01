/* Anguria — logica del sito. Nessuna dipendenza esterna.
   Multilingua: l'interfaccia usa assets/i18n/<lingua>.json, i contenuti
   tradotti stanno in data/i18n/<lingua>.json (se mancano, resta l'originale). */

(function () {
  'use strict';

  var LANGS_URL = 'assets/i18n/languages.json';
  var I18N_URL = 'assets/i18n/';
  var DATA = {
    news: 'data/news.json',
    sources: 'data/sources.json',
    timeline: 'data/timeline.json',
  };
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
    Gaza: '#2bb673',
    Cisgiordania: '#d8a24a',
    'Diritti umani': '#d42b2b',
    Diplomazia: '#6aa8ff',
    'Aiuti umanitari': '#3ec1a7',
    'Giustizia internazionale': '#c792ea',
  };

  var SOURCE_NOTE_KEYS = {
    wafa: 'src_note_wafa',
    'quds-news': 'src_note_quds',
    'aljazeera-en': 'src_note_aljazeera',
    ocha: 'src_note_ocha',
  };

  var ARROW =
    '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M7 17 17 7M9 7h8v8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  var T = {};
  var LANGS = [];
  var currentLang = 'it';
  var uiCache = {};
  var i18nItems = {};
  var i18nFactchecks = {};
  var i18nTimeline = {};

  var state = {
    items: [],
    factchecks: [],
    meta: null,
    timeline: [],
    sources: [],
    category: 'Tutte',
    query: '',
    sort: 'recent',
    shown: PAGE_SIZE,
  };

  function $(id) {
    return document.getElementById(id);
  }

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function tr(record, key, fallback) {
    if (record && typeof record[key] === 'string' && record[key]) return record[key];
    return fallback == null ? '' : fallback;
  }

  function t(key, fallback) {
    if (T && typeof T[key] === 'string' && T[key]) return T[key];
    return fallback == null ? key : fallback;
  }

  function fill(text, values) {
    var out = String(text == null ? '' : text);
    for (var key in values) {
      if (Object.prototype.hasOwnProperty.call(values, key)) {
        out = out.split('{' + key + '}').join(String(values[key]));
      }
    }
    return out;
  }

  function fmtDate(iso, withTime) {
    try {
      var d = new Date(iso);
      if (Number.isNaN(d.getTime())) return '';
      return new Intl.DateTimeFormat(currentLang, withTime
        ? { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }
        : { day: 'numeric', month: 'short', year: 'numeric' }).format(d);
    } catch (e) {
      return '';
    }
  }

  function hostOf(url) {
    try {
      return new URL(url).hostname.replace(/^www\./, '');
    } catch (e) {
      return '';
    }
  }

  function currentTheme() {
    return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
  }

  /* ---------- Tema ---------- */

  function syncThemeUi() {
    var light = currentTheme() === 'light';
    var label = $('theme-toggle-text');
    if (label) label.textContent = light ? t('theme_to_dark', 'Scuro') : t('theme_to_light', 'Chiaro');
    var btn = $('theme-toggle');
    if (btn) btn.setAttribute('aria-pressed', light ? 'true' : 'false');
    var meta = $('meta-theme');
    if (meta) meta.setAttribute('content', light ? '#f5f2ea' : '#0a0b0c');
  }

  function setTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem('anguria-theme', theme);
    } catch (e) {}
    syncThemeUi();
  }

  function initTheme() {
    var saved = null;
    try {
      saved = localStorage.getItem('anguria-theme');
    } catch (e) {}
    if (!saved) {
      saved =
        window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches
          ? 'light'
          : 'dark';
    }
    document.documentElement.setAttribute('data-theme', saved);
    syncThemeUi();
    var btn = $('theme-toggle');
    if (btn) {
      btn.addEventListener('click', function () {
        setTheme(currentTheme() === 'light' ? 'dark' : 'light');
      });
    }
  }

  /* ---------- Movimento ---------- */

  var reduceMotion =
    window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function initReveal(scope) {
    if (reduceMotion || !('IntersectionObserver' in window)) {
      var all = scope.querySelectorAll('.reveal');
      for (var i = 0; i < all.length; i++) all[i].classList.add('is-in');
      return;
    }
    var io = new IntersectionObserver(
      function (entries) {
        for (var k = 0; k < entries.length; k++) {
          if (entries[k].isIntersecting) {
            entries[k].target.classList.add('is-in');
            io.unobserve(entries[k].target);
          }
        }
      },
      { threshold: 0.08, rootMargin: '0px 0px -4% 0px' },
    );
    var els = scope.querySelectorAll('.reveal');
    for (var j = 0; j < els.length; j++) io.observe(els[j]);

    window.setTimeout(function () {
      var pending = scope.querySelectorAll('.reveal:not(.is-in)');
      for (var p = 0; p < pending.length; p++) pending[p].classList.add('is-in');
    }, 1400);
  }

  function initTilt(scope) {
    if (reduceMotion || !window.matchMedia('(pointer: fine)').matches) return;
    var cards = scope.querySelectorAll('.card');
    for (var i = 0; i < cards.length; i++) {
      (function (card) {
        card.addEventListener('mousemove', function (ev) {
          var r = card.getBoundingClientRect();
          var x = (ev.clientX - r.left) / r.width - 0.5;
          var y = (ev.clientY - r.top) / r.height - 0.5;
          card.style.transform =
            'perspective(900px) rotateX(' + (-y * 3).toFixed(2) + 'deg) rotateY(' + (x * 4).toFixed(2) + 'deg) translateY(-2px)';
        });
        card.addEventListener('mouseleave', function () {
          card.style.transform = '';
        });
      })(cards[i]);
    }
  }

  function animateCount(el, target) {
    target = Number(target) || 0;
    el.textContent = String(target);
    el.setAttribute('data-count', String(target));
    if (reduceMotion || document.hidden) return;

    var dur = 900;
    var t0 = null;
    function step(ts) {
      if (!t0) t0 = ts;
      var p = Math.min(1, (ts - t0) / dur);
      var eased = 1 - Math.pow(1 - p, 3);
      el.textContent = String(Math.round(target * eased));
      if (p < 1) requestAnimationFrame(step);
      else el.textContent = String(target);
    }
    el.textContent = '0';
    requestAnimationFrame(step);

    window.setTimeout(function () {
      el.textContent = String(target);
    }, 1500);
  }

  /* ---------- Lingua ---------- */

  function fetchJSON(url) {
    return fetch(url, { cache: 'no-store' }).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status + ' su ' + url);
      return res.json();
    });
  }

  function pickInitialLang(codes) {
    var saved = null;
    try {
      saved = localStorage.getItem('anguria-lang');
    } catch (e) {}
    if (saved && codes.indexOf(saved) !== -1) return saved;

    var list = (navigator.languages && navigator.languages.length
      ? navigator.languages
      : [navigator.language || 'it']
    ).map(function (x) {
      return String(x || '').toLowerCase();
    });
    for (var i = 0; i < list.length; i += 1) {
      var base = list[i].split('-')[0];
      if (codes.indexOf(base) !== -1) return base;
    }
    return codes.indexOf('it') !== -1 ? 'it' : codes[0];
  }

  function applyDir(code) {
    var entry = null;
    for (var i = 0; i < LANGS.length; i++) {
      if (LANGS[i].code === code) entry = LANGS[i];
    }
    var dir = entry && entry.dir === 'rtl' ? 'rtl' : 'ltr';
    document.documentElement.setAttribute('lang', code);
    document.documentElement.setAttribute('dir', dir);
  }

  function loadLanguage(code) {
    applyDir(code);

    if (!uiCache[code]) {
      uiCache[code] = fetchJSON(I18N_URL + code + '.json').catch(function () {
        return null;
      });
    }

    var contentPromise =
      code === 'it'
        ? Promise.resolve(null)
        : fetchJSON('data/i18n/' + code + '.json').catch(function () {
            return null;
          });

    return Promise.all([uiCache[code], contentPromise]).then(function (results) {
      var strings = results[0];
      var book = results[1];

      T = strings && typeof strings === 'object' ? strings : uiCache.it || {};
      currentLang = code;

      i18nItems = book && book.items && typeof book.items === 'object' ? book.items : {};
      i18nFactchecks = book && book.factchecks && typeof book.factchecks === 'object' ? book.factchecks : {};
      i18nTimeline = book && book.timeline && typeof book.timeline === 'object' ? book.timeline : {};

      var select = $('lang-select');
      if (select) select.value = code;
    });
  }

  function syncChrome() {
    document.title = t('page_title', 'Anguria');

    var nodes = document.querySelectorAll('[data-i18n]');
    for (var i = 0; i < nodes.length; i++) {
      var key = nodes[i].getAttribute('data-i18n');
      if (key) nodes[i].textContent = t(key, nodes[i].textContent);
    }

    var placeholders = document.querySelectorAll('[data-i18n-placeholder]');
    for (var p = 0; p < placeholders.length; p++) {
      var pkey = placeholders[p].getAttribute('data-i18n-placeholder');
      if (pkey) placeholders[p].setAttribute('placeholder', t(pkey, ''));
    }

    var ariaNodes = document.querySelectorAll('[data-i18n-aria]');
    for (var a = 0; a < ariaNodes.length; a++) {
      var akey = ariaNodes[a].getAttribute('data-i18n-aria');
      if (akey) ariaNodes[a].setAttribute('aria-label', t(akey, ''));
    }

    var skip = document.querySelector('.skip-link');
    if (skip) skip.textContent = t('skip_link', skip.textContent);

    var langSelect = $('lang-select');
    if (langSelect) langSelect.setAttribute('aria-label', t('lang_label', 'Lingua'));

    syncThemeUi();
  }

  function buildLangSelect() {
    var select = $('lang-select');
    if (!select) return;
    select.innerHTML = '';
    for (var i = 0; i < LANGS.length; i++) {
      var option = document.createElement('option');
      option.value = LANGS[i].code;
      option.textContent = LANGS[i].name || LANGS[i].code;
      select.appendChild(option);
    }
    select.value = currentLang;
    select.addEventListener('change', function () {
      var code = select.value;
      try {
        localStorage.setItem('anguria-lang', code);
      } catch (e) {}
      loadLanguage(code).then(function () {
        syncChrome();
        renderAll();
      });
    });
  }

  /* ---------- Dati ---------- */

  function categoriesOf(items) {
    var order = [
      'Gaza',
      'Cisgiordania',
      'Diritti umani',
      'Diplomazia',
      'Aiuti umanitari',
      'Giustizia internazionale',
    ];
    var seen = {};
    items.forEach(function (it) {
      if (it.category) seen[it.category] = true;
    });
    return order.filter(function (c) {
      return seen[c];
    });
  }

  function baseLangOf(item) {
    return item && item.ai === false ? 'en' : 'it';
  }

  function viewItem(item) {
    var baseLang = baseLangOf(item);
    var record = currentLang !== baseLang ? i18nItems[item.id] : null;
    var hasTranslation = Boolean(record && record.title);
    return {
      raw: item,
      title: tr(record, 'title', item.title),
      summary: tr(record, 'summary', item.summary || item.excerpt || ''),
      translated: hasTranslation,
      showBadge: !hasTranslation && baseLang !== currentLang,
    };
  }

  function viewFactcheck(fc) {
    var record = currentLang !== 'it' ? i18nFactchecks[fc.id] : null;
    return {
      raw: fc,
      claim: tr(record, 'claim', fc.claim),
      attribution: tr(record, 'attribution', fc.attribution),
      reality: tr(record, 'reality', fc.reality),
    };
  }

  function viewEvent(event) {
    var record = currentLang !== 'it' ? i18nTimeline[event.id] : null;
    return {
      raw: event,
      title: tr(record, 'title', event.title),
      text: tr(record, 'text', event.text),
    };
  }

  function filteredItems() {
    var q = state.query.trim().toLowerCase();
    var out = state.items.filter(function (item) {
      if (state.category !== 'Tutte' && item.category !== state.category) return false;
      if (!q) return true;
      var v = viewItem(item);
      var hay = [
        v.title,
        v.summary,
        item.title,
        item.summary,
        item.excerpt,
        item.source,
        item.category,
        (item.tags || []).join(' '),
      ]
        .join(' ')
        .toLowerCase();
      return q.split(/\s+/).every(function (word) {
        return hay.indexOf(word) !== -1;
      });
    });
    out.sort(function (a, b) {
      if (state.sort === 'important') {
        var d = (b.importance || 0) - (a.importance || 0);
        if (d) return d;
      }
      return new Date(b.published) - new Date(a.published);
    });
    return out;
  }

  /* ---------- Rendering ---------- */

  function renderUpdate() {
    var pill = $('update-text');
    var foot = $('footer-update');
    var meta = state.meta;
    if (!meta || (!meta.lastUpdate && !meta.updatedAt)) {
      if (pill) pill.textContent = t('upd_none', '—');
      if (foot) foot.textContent = '—';
      return;
    }
    var when = meta.lastUpdate || meta.updatedAt;
    if (pill) pill.textContent = fill(t('upd_prefix', 'Ultimo aggiornamento: {date}'), { date: fmtDate(when, true) });
    if (foot) foot.textContent = fmtDate(when, true);
  }

  function renderStats() {
    var stats = $('stats');
    if (!stats) return;
    var values = stats.querySelectorAll('.stat-value');
    var sourceCount = state.sources.length;
    var newsCount = (state.meta && state.meta.totalItems) || state.items.length || 0;
    if (values[0]) animateCount(values[0], newsCount);
    if (values[1]) animateCount(values[1], sourceCount);
    if (values[2]) animateCount(values[2], state.factchecks.length);
  }

  function renderTicker() {
    var track = $('ticker');
    if (!track) return;
    var top = state.items.slice(0, 8);
    if (!top.length) {
      track.innerHTML = '<span class="ticker-item">' + esc(t('ticker_empty', '')) + '</span>';
      return;
    }
    var html = top
      .map(function (item) {
        var v = viewItem(item);
        return (
          '<a class="ticker-item" href="' + esc(item.url) + '" target="_blank" rel="noopener">' +
          '<span>' + esc(t(CATEGORY_KEYS[item.category] || '', item.category || '')) + '</span>' +
          '<strong>' + esc(v.title) + '</strong> — ' + esc(item.source || '') +
          '</a>'
        );
      })
      .join('');
    track.innerHTML = html + html;
  }

  function renderChips() {
    var box = $('chips');
    if (!box) return;
    var cats = categoriesOf(state.items);
    var html = '<button type="button" class="chip" data-cat="" aria-pressed="' +
      (state.category === 'Tutte' ? 'true' : 'false') + '">' + esc(t('chip_all', 'Tutte')) + '</button>';
    html += cats
      .map(function (cat) {
        return (
          '<button type="button" class="chip" data-cat="' + esc(cat) + '" aria-pressed="' +
          (state.category === cat ? 'true' : 'false') + '">' +
          esc(t(CATEGORY_KEYS[cat] || '', cat)) +
          '</button>'
        );
      })
      .join('');
    box.innerHTML = html;

    var buttons = box.querySelectorAll('.chip');
    for (var i = 0; i < buttons.length; i++) {
      buttons[i].addEventListener('click', function (event) {
        var value = event.currentTarget.getAttribute('data-cat');
        state.category = value ? value : 'Tutte';
        state.shown = PAGE_SIZE;
        renderChips();
        renderFeed();
      });
    }
  }

  function importanceDots(n) {
    n = Math.min(5, Math.max(1, Number(n) || 3));
    var label = fill(t('importance_label', 'Importanza {n} su 5'), { n: n });
    var out = '<span class="importance" title="' + esc(label) + '" aria-label="' + esc(label) + '">';
    for (var i = 1; i <= 5; i += 1) out += '<i class="' + (i <= n ? 'on' : '') + '"></i>';
    return out + '</span>';
  }

  function cardHTML(item) {
    var v = viewItem(item);
    var color = CATEGORY_COLORS[item.category] || '#2bb673';
    var kind = item.kind === 'analisi' ? t('kind_analysis', 'Analisi') : t('kind_news', 'Notizia');
    var badge = v.showBadge ? '<span class="badge badge--warn">' + esc(t('badge_original', '')) + '</span>' : '';
    return (
      '<article class="card reveal' + (v.showBadge ? ' card--noai' : '') + '" style="--cat:' + color + '">' +
      '<div class="card-top"><span class="cat">' + esc(t(CATEGORY_KEYS[item.category] || '', item.category || '')) + '</span>' +
      '<span class="badge">' + esc(kind) + '</span>' + badge + '</div>' +
      '<h3 class="card-title"><a href="' + esc(item.url) + '" target="_blank" rel="noopener">' + esc(v.title) + '</a></h3>' +
      '<p class="card-summary">' + esc(v.summary) + '</p>' +
      '<div class="card-foot"><span class="source-name">' + esc(item.source || hostOf(item.url)) + '</span>' +
      '<span class="card-time">' + esc(fmtDate(item.published, false)) + '</span>' +
      importanceDots(item.importance) +
      '<a class="card-link" href="' + esc(item.url) + '" target="_blank" rel="noopener">' +
      esc(t('card_link', 'Originale')) + ARROW + '</a></div>' +
      '</article>'
    );
  }

  function renderFeed() {
    var feed = $('feed');
    var more = $('more');
    var count = $('search-count');
    if (!feed) return;

    var list = filteredItems();
    if (count) {
      var active = state.query.trim() !== '' || state.category !== 'Tutte';
      count.textContent = active ? fill(t('results', 'Risultati: {n}'), { n: list.length }) : '';
    }

    if (!list.length) {
      feed.innerHTML = '<p class="loading">' + esc(t('no_results', '')) + '</p>';
      if (more) more.hidden = true;
      return;
    }

    var visible = list.slice(0, state.shown);
    feed.innerHTML = visible.map(cardHTML).join('');
    initReveal(feed);
    initTilt(feed);

    if (more) {
      var remaining = Math.max(0, list.length - state.shown);
      more.hidden = remaining === 0;
      if (remaining > 0) more.textContent = fill(t('more', 'Mostra altre ({n})'), { n: remaining });
    }
  }

  function renderFactchecks() {
    var box = $('factchecks');
    if (!box) return;
    if (!state.factchecks.length) {
      box.innerHTML = '<p class="loading">' + esc(t('checks_empty', '')) + '</p>';
      return;
    }
    box.innerHTML = state.factchecks
      .map(function (fc) {
        var v = viewFactcheck(fc);
        var verdict = fc.verdict || 'non verificato';
        var verdictLabel = t(
          verdict === 'smentito' ? 'verdict_smentito' : verdict === 'fuorviante' ? 'verdict_fuorviante' : 'verdict_nv',
          verdict,
        );
        var cls =
          verdict === 'smentito'
            ? 'verdict--smentito'
            : verdict === 'fuorviante'
              ? 'verdict--fuorviante'
              : 'verdict--non-verificato';
        var sources = (fc.sources || [])
          .map(function (source) {
            return (
              '<li><a href="' + esc(source.url) + '" target="_blank" rel="noopener">' +
              esc(source.name || hostOf(source.url)) + ARROW + '</a></li>'
            );
          })
          .join('');
        return (
          '<article class="check reveal">' +
          '<div class="check-head"><span class="check-verdict ' + cls + '">' + esc(verdictLabel) + '</span>' +
          '<span class="check-date">' + esc(fc.date ? fmtDate(fc.date, false) : '') + '</span></div>' +
          '<div class="check-body">' +
          '<div class="check-block check-block--claim"><span class="check-label">' + esc(t('label_claim', '')) + '</span>' +
          '<p class="check-claim">«' + esc(v.claim) + '»</p>' +
          (v.attribution ? '<p class="check-attribution">' + esc(v.attribution) + '</p>' : '') +
          '</div>' +
          '<div class="check-block check-block--reality"><span class="check-label">' + esc(t('label_reality', '')) + '</span>' +
          '<p class="check-reality">' + esc(v.reality) + '</p>' +
          (sources ? '<ul class="check-sources">' + sources + '</ul>' : '') +
          '</div></div></article>'
        );
      })
      .join('');
    initReveal(box);
  }

  function renderTimeline() {
    var box = $('timeline');
    if (!box) return;
    if (!state.timeline.length) {
      box.innerHTML = '<p class="loading">' + esc(t('tl_loading', '')) + '</p>';
      return;
    }
    box.innerHTML = state.timeline
      .map(function (event) {
        var v = viewEvent(event);
        return (
          '<div class="tl-item reveal"><div class="tl-year">' + esc(event.year) + '</div>' +
          '<p class="tl-title">' + esc(v.title) + '</p>' +
          '<p class="tl-text">' + esc(v.text) + '</p>' +
          (event.source
            ? '<span class="tl-source">' + esc(t('tl_source', 'Fonte')) + ': <a href="' + esc(event.source.url) +
              '" target="_blank" rel="noopener">' + esc(event.source.name) + ARROW + '</a></span>'
            : '') +
          '</div>'
        );
      })
      .join('');
    initReveal(box);
  }

  function renderSources() {
    var box = $('sources');
    if (!box) return;
    if (!state.sources.length) {
      box.innerHTML = '<li class="loading">' + esc(t('loading_news', '')) + '</li>';
      return;
    }
    box.innerHTML = state.sources
      .map(function (source) {
        var live = Boolean(source.feed);
        var noteKey = SOURCE_NOTE_KEYS[source.id];
        var note = noteKey ? t(noteKey, source.note || '') : source.note || '';
        return (
          '<li class="source-card reveal">' +
          '<span class="source-kind">' + esc(t(source.kind === 'organismo' ? 'src_org' : 'src_media', '')) + '</span>' +
          '<a href="' + esc(source.site) + '" target="_blank" rel="noopener">' + esc(source.name) + ARROW + '</a>' +
          '<span class="feed-badge' + (live ? '' : ' feed-badge--off') + '">' +
          (live ? '● ' : '○ ') + esc(t(live ? 'feed_on' : 'feed_off', '')) +
          '</span>' +
          (note ? '<p class="source-note">' + esc(note) + '</p>' : '') +
          '</li>'
        );
      })
      .join('');
    initReveal(box);
  }

  function renderAll() {
    syncChrome();
    renderUpdate();
    renderStats();
    renderTicker();
    renderChips();
    renderFeed();
    renderFactchecks();
    renderTimeline();
    renderSources();
  }

  /* ---------- Avvio ---------- */

  function bindControls() {
    var search = $('search');
    if (search) {
      var timer = null;
      search.addEventListener('input', function () {
        clearTimeout(timer);
        timer = setTimeout(function () {
          state.query = search.value || '';
          state.shown = PAGE_SIZE;
          renderFeed();
        }, 160);
      });
    }

    var sort = $('sort');
    if (sort) {
      sort.addEventListener('change', function () {
        state.sort = sort.value;
        state.shown = PAGE_SIZE;
        renderFeed();
      });
    }

    var more = $('more');
    if (more) {
      more.addEventListener('click', function () {
        state.shown += PAGE_SIZE;
        renderFeed();
      });
    }
  }

  function boot() {
    initTheme();
    bindControls();

    var langsPromise = fetchJSON(LANGS_URL).catch(function () {
      return null;
    });

    var italianPromise = fetchJSON(I18N_URL + 'it.json').catch(function () {
      return null;
    });

    Promise.all([
      langsPromise,
      italianPromise,
      fetchJSON(DATA.news).catch(function () {
        return null;
      }),
      fetchJSON(DATA.sources).catch(function () {
        return null;
      }),
      fetchJSON(DATA.timeline).catch(function () {
        return null;
      }),
    ]).then(function (results) {
      LANGS = Array.isArray(results[0]) ? results[0] : [];
      uiCache.it = results[1] || {};

      var news = results[2] || {};
      var sourcesDoc = results[3] || {};
      var timelineDoc = results[4] || {};

      state.items = Array.isArray(news.items) ? news.items : [];
      state.factchecks = Array.isArray(news.factchecks) ? news.factchecks : [];
      state.meta = news.meta || null;
      state.sources = Array.isArray(sourcesDoc.sources) ? sourcesDoc.sources : [];
      state.timeline = Array.isArray(timelineDoc.events)
        ? timelineDoc.events
        : Array.isArray(timelineDoc)
          ? timelineDoc
          : [];

      var codes = LANGS
        .map(function (entry) {
          return entry.code;
        })
        .filter(Boolean);
      if (!codes.length) codes = ['it'];

      var start = pickInitialLang(codes);
      buildLangSelect();

      loadLanguage(start).then(function () {
        renderAll();
        var feed = $('feed');
        if (feed && !state.items.length) {
          feed.innerHTML = '<p class="loading">' + esc(t('loading_first', '')) + '</p>';
        }
      });
    });

    if ('serviceWorker' in navigator && window.location.protocol.indexOf('http') === 0) {
      window.addEventListener('load', function () {
        navigator.serviceWorker.register('sw.js').catch(function () {});
      });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
