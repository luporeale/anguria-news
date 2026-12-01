/* Anguria — logica del sito. Nessuna dipendenza. */

(function () {
  'use strict';

  var DATA_URLS = {
    news: 'data/news.json',
    sources: 'data/sources.json',
    timeline: 'data/timeline.json',
  };

  var PAGE_SIZE = 9;

  var CATEGORY_COLORS = {
    Gaza: '#2bb673',
    Cisgiordania: '#d8a24a',
    'Diritti umani': '#d42b2b',
    Diplomazia: '#6aa8ff',
    'Aiuti umanitari': '#3ec1a7',
    'Giustizia internazionale': '#c792ea',
  };

  var state = {
    items: [],
    factchecks: [],
    meta: null,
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

  function fmtDateTime(iso) {
    try {
      var d = new Date(iso);
      if (Number.isNaN(d.getTime())) return '';
      return new Intl.DateTimeFormat('it-IT', {
        day: 'numeric',
        month: 'long',
        hour: '2-digit',
        minute: '2-digit',
      }).format(d);
    } catch (e) {
      return '';
    }
  }

  function fmtDate(iso) {
    try {
      var d = new Date(iso);
      if (Number.isNaN(d.getTime())) return '';
      return new Intl.DateTimeFormat('it-IT', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      }).format(d);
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

  /* ---------- Tema ---------- */

  function initTheme() {
    var btn = $('theme-toggle');
    var label = $('theme-toggle-text');
    var meta = $('meta-theme');
    var root = document.documentElement;

    function apply(theme) {
      root.setAttribute('data-theme', theme);
      try {
        localStorage.setItem('anguria-theme', theme);
      } catch (e) {}
      var light = theme === 'light';
      if (label) label.textContent = light ? 'Scuro' : 'Chiaro';
      if (btn) btn.setAttribute('aria-pressed', light ? 'true' : 'false');
      if (meta) meta.setAttribute('content', light ? '#f5f2ea' : '#0a0b0c');
    }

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
    apply(saved);

    if (btn) {
      btn.addEventListener('click', function () {
        apply(root.getAttribute('data-theme') === 'light' ? 'dark' : 'light');
      });
    }
  }

  /* ---------- Reveal + tilt ---------- */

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
      { threshold: 0.08, rootMargin: '0px 0px -4% 0px' }
    );
    var els = scope.querySelectorAll('.reveal');
    for (var j = 0; j < els.length; j++) io.observe(els[j]);

    // Rete di sicurezza: se l'osservatore non scatta (scheda in background,
    // browser in-app, stampa) il contenuto diventa visibile comunque.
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

  /* ---------- Contatori ---------- */

  function animateCount(el, target) {
    target = Number(target) || 0;
    // Il valore finale viene scritto subito: se i frame non arrivano
    // (scheda in background, risparmio energetico) il numero resta corretto.
    el.textContent = String(target);
    el.setAttribute('data-count', String(target));
    if (reduceMotion || document.hidden) return;

    var dur = 900;
    var t0 = null;
    function step(t) {
      if (!t0) t0 = t;
      var p = Math.min(1, (t - t0) / dur);
      var eased = 1 - Math.pow(1 - p, 3);
      el.textContent = String(Math.round(target * eased));
      if (p < 1) requestAnimationFrame(step);
      else el.textContent = String(target);
    }
    el.textContent = '0';
    requestAnimationFrame(step);

    // Rete di sicurezza: comunque vada, dopo un secondo e mezzo il numero è giusto.
    window.setTimeout(function () {
      el.textContent = String(target);
    }, 1500);
  }

  /* ---------- Filtri ---------- */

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

  function filteredItems() {
    var q = state.query.trim().toLowerCase();
    var out = state.items.filter(function (it) {
      if (state.category !== 'Tutte' && it.category !== state.category) return false;
      if (!q) return true;
      var hay = [it.title, it.summary, it.excerpt, it.source, it.category, (it.tags || []).join(' ')]
        .join(' ')
        .toLowerCase();
      return q.split(/\s+/).every(function (w) {
        return hay.indexOf(w) !== -1;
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

  function renderChips() {
    var box = $('chips');
    if (!box) return;
    var cats = ['Tutte'].concat(categoriesOf(state.items));
    box.innerHTML = '';
    cats.forEach(function (cat) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip';
      b.textContent = cat;
      b.setAttribute('aria-pressed', cat === state.category ? 'true' : 'false');
      b.addEventListener('click', function () {
        state.category = cat;
        state.shown = PAGE_SIZE;
        renderChips();
        renderFeed();
      });
      box.appendChild(b);
    });
  }

  function importanceDots(n) {
    n = Math.min(5, Math.max(1, Number(n) || 3));
    var s = '<span class="importance" title="Importanza ' + n + ' su 5" aria-label="Importanza ' + n + ' su 5">';
    for (var i = 1; i <= 5; i++) s += '<i class="' + (i <= n ? 'on' : '') + '"></i>';
    return s + '</span>';
  }

  function cardHTML(it) {
    var color = CATEGORY_COLORS[it.category] || '#2bb673';
    var summary = it.summary || it.excerpt || '';
    var kind = it.kind === 'analisi' ? 'Analisi' : 'Notizia';
    var noai = it.ai === false ? ' card--noai' : '';
    var badge = it.ai === false ? '<span class="badge">Testo originale</span>' : '';
    return (
      '<article class="card reveal' + noai + '" style="--cat:' + color + '">' +
      '<div class="card-top"><span class="cat">' + esc(it.category || 'Notizie') + '</span>' +
      '<span class="badge">' + kind + '</span>' + badge + '</div>' +
      '<h3 class="card-title"><a href="' + esc(it.url) + '" target="_blank" rel="noopener">' + esc(it.title) + '</a></h3>' +
      '<p class="card-summary">' + esc(summary) + '</p>' +
      '<div class="card-foot"><span class="source-name">' + esc(it.source || hostOf(it.url)) + '</span>' +
      '<span class="card-time">' + esc(fmtDateTime(it.published)) + '</span>' +
      importanceDots(it.importance) +
      '<a class="card-link" href="' + esc(it.url) + '" target="_blank" rel="noopener">Originale ↗</a></div>' +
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
      count.textContent = !active
        ? ''
        : list.length === 1
          ? '1 risultato'
          : list.length + ' risultati';
    }
    if (!list.length) {
      feed.innerHTML =
        '<p class="loading">Nessuna notizia trovata. Prova a cambiare categoria o ricerca — oppure apri direttamente le fonti qui sotto.</p>';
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
      if (remaining > 0) {
        more.textContent = 'Mostra altre notizie (' + remaining + (remaining === 1 ? ' rimasta' : ' rimaste') + ')';
      }
    }
  }

  function renderTicker(items) {
    var track = $('ticker');
    if (!track) return;
    var top = items.slice(0, 8);
    if (!top.length) {
      track.innerHTML = '<span class="ticker-item">Nessuna notizia al momento.</span>';
      return;
    }
    var html = top
      .map(function (it) {
        return (
          '<a class="ticker-item" href="' + esc(it.url) + '" target="_blank" rel="noopener">' +
          '<span>' + esc(it.category || 'Ora') + '</span><strong>' + esc(it.title) + '</strong>' +
          ' — ' + esc(it.source || '') + '</a>'
        );
      })
      .join('');
    // Duplica per un loop senza salti.
    track.innerHTML = html + html;
  }

  function renderFactchecks() {
    var box = $('factchecks');
    if (!box) return;
    if (!state.factchecks.length) {
      box.innerHTML =
        '<p class="loading">La rubrica si riempie da sola a ogni aggiornamento: confronta dichiarazioni ufficiali con almeno due fonti della whitelist, altrimenti scrive «non verificato». Torna tra poco.</p>';
      return;
    }
    box.innerHTML = state.factchecks
      .map(function (fc) {
        var verdict = fc.verdict || 'non verificato';
        var cls =
          verdict === 'smentito'
            ? 'verdict--smentito'
            : verdict === 'fuorviante'
              ? 'verdict--fuorviante'
              : 'verdict--non-verificato';
        var sources = (fc.sources || [])
          .map(function (s) {
            return '<li><a href="' + esc(s.url) + '" target="_blank" rel="noopener">' + esc(s.name || hostOf(s.url)) + ' ↗</a></li>';
          })
          .join('');
        return (
          '<article class="check reveal">' +
          '<div class="check-head"><span class="check-verdict ' + cls + '">' + esc(verdict) + '</span>' +
          '<span class="check-date">' + esc(fc.date ? fmtDate(fc.date) : '') + '</span></div>' +
          '<div class="check-body">' +
          '<div class="check-block check-block--claim"><span class="check-label">Affermazione</span>' +
          '<p class="check-claim">«' + esc(fc.claim) + '»</p>' +
          (fc.attribution ? '<p class="check-attribution">' + esc(fc.attribution) + '</p>' : '') +
          '</div>' +
          '<div class="check-block check-block--reality"><span class="check-label">Cosa risulta dalle fonti</span>' +
          '<p class="check-reality">' + esc(fc.reality) + '</p>' +
          (sources ? '<ul class="check-sources">' + sources + '</ul>' : '') +
          '</div>' +
          '</div></article>'
        );
      })
      .join('');
    initReveal(box);
  }

  function renderSources(list) {
    var box = $('sources');
    if (!box) return;
    if (!list || !list.length) {
      box.innerHTML = '<li class="loading">Elenco fonti non disponibile.</li>';
      return;
    }
    box.innerHTML = list
      .map(function (s) {
        var live = !!s.feed;
        return (
          '<li class="source-card reveal">' +
          '<span class="source-kind">' + esc(s.kind === 'organismo' ? 'Organismo · verifica' : 'Testata') + '</span>' +
          '<a href="' + esc(s.site) + '" target="_blank" rel="noopener">' + esc(s.name) + ' ↗</a>' +
          '<span class="feed-badge' + (live ? '' : ' feed-badge--off') + '">' +
          (live ? '● feed attivo' : '○ consultazione') + '</span>' +
          (s.note ? '<p class="source-note">' + esc(s.note) + '</p>' : '') +
          '</li>'
        );
      })
      .join('');
    initReveal(box);
  }

  function renderTimeline(list) {
    var box = $('timeline');
    if (!box) return;
    if (!list || !list.length) {
      box.innerHTML = '<p class="loading">Cronologia in preparazione.</p>';
      return;
    }
    box.innerHTML = list
      .map(function (ev) {
        return (
          '<div class="tl-item reveal"><div class="tl-year">' + esc(ev.year) + '</div>' +
          '<p class="tl-title">' + esc(ev.title) + '</p>' +
          '<p class="tl-text">' + esc(ev.text) + '</p>' +
          (ev.source
            ? '<span class="tl-source">Fonte: <a href="' + esc(ev.source.url) + '" target="_blank" rel="noopener">' + esc(ev.source.name) + ' ↗</a></span>'
            : '') +
          '</div>'
        );
      })
      .join('');
    initReveal(box);
  }

  /* ---------- Avvio ---------- */

  function setUpdated(meta) {
    var pill = $('update-text');
    var foot = $('footer-update');
    if (!meta || (!meta.lastUpdate && !meta.updatedAt)) {
      if (pill) pill.textContent = 'Aggiornamento non ancora disponibile.';
      if (foot) foot.textContent = '—';
      return;
    }
    var when = meta.lastUpdate || meta.updatedAt;
    var text = 'Ultimo aggiornamento: ' + fmtDateTime(when);
    if (pill) pill.textContent = text;
    try {
      if (foot) {
        foot.textContent = new Intl.DateTimeFormat('it-IT', {
          day: 'numeric',
          month: 'long',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        }).format(new Date(when));
      }
    } catch (e) {
      if (foot) foot.textContent = fmtDateTime(when);
    }
  }

  function setStats(meta, factCount, sourceCount) {
    var stats = $('stats');
    if (!stats) return;
    var values = stats.querySelectorAll('.stat-value');
    if (values[0]) animateCount(values[0], (meta && meta.totalItems) || state.items.length || 0);
    if (values[1]) animateCount(values[1], sourceCount || 0);
    if (values[2]) animateCount(values[2], factCount || 0);
  }

  function bindControls() {
    var search = $('search');
    var sort = $('sort');
    var more = $('more');
    if (search) {
      var t = null;
      search.addEventListener('input', function () {
        clearTimeout(t);
        t = setTimeout(function () {
          state.query = search.value || '';
          state.shown = PAGE_SIZE;
          renderFeed();
        }, 160);
      });
    }
    if (sort) {
      sort.addEventListener('change', function () {
        state.sort = sort.value;
        state.shown = PAGE_SIZE;
        renderFeed();
      });
    }
    if (more) {
      more.addEventListener('click', function () {
        state.shown += PAGE_SIZE;
        renderFeed();
      });
    }
  }

  function fetchJSON(url) {
    return fetch(url, { cache: 'no-store' }).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status + ' su ' + url);
      return res.json();
    });
  }

  function boot() {
    initTheme();
    bindControls();

    Promise.all([
      fetchJSON(DATA_URLS.news).catch(function () {
        return null;
      }),
      fetchJSON(DATA_URLS.sources).catch(function () {
        return null;
      }),
      fetchJSON(DATA_URLS.timeline).catch(function () {
        return null;
      }),
    ]).then(function (results) {
      var news = results[0] || {};
      var sources = results[1] || null;
      var timeline = results[2] || null;

      state.items = Array.isArray(news.items) ? news.items : [];
      state.factchecks = Array.isArray(news.factchecks) ? news.factchecks : [];
      state.meta = news.meta || null;

      var sourceList = sources && Array.isArray(sources.sources) ? sources.sources : null;
      if (!sourceList && news.meta && Array.isArray(news.meta.feeds)) {
        sourceList = news.meta.feeds.map(function (f) {
          return { id: f.id, name: f.name, kind: 'testata', site: '#fonti', feed: null, note: null };
        });
      }

      var timelineList = timeline && Array.isArray(timeline.events) ? timeline.events : timeline;

      setUpdated(state.meta);
      setStats(state.meta, state.factchecks.length, sourceList ? sourceList.length : 0);
      renderTicker(state.items);
      renderChips();
      renderFeed();
      renderFactchecks();
      renderSources(sourceList);
      renderTimeline(Array.isArray(timelineList) ? timelineList : []);

      if (!state.items.length) {
        var feed = $('feed');
        if (feed) {
          feed.innerHTML =
            '<p class="loading">Le notizie stanno arrivando: il primo aggiornamento automatico le pubblicherà qui. Intanto puoi leggere le fonti originali nella sezione «Fonti».</p>';
        }
      }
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
