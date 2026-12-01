# Anguria — notizie dalla Palestina

Sito statico di notizie sulla Palestina, in italiano, che si aggiorna da solo.
Nessun server, nessun database, nessun costo: GitHub Actions legge i feed, Gemini
riassume, il sito è pubblicato su GitHub Pages.

- **Linea editoriale**: pro-Palestina, critica verso il governo israeliano e le sue decisioni,
  sempre con fatti citati (atti giudiziari, rapporti ONU, dati OCHA, testimonianze raccolte
  dalle testate). Niente insulti, niente linguaggio d'odio.
- **Ogni notizia** mostra titolo, riassunto in italiano, testata e link all'articolo originale.
  Gli articoli non vengono copiati.
- **Notizia ≠ analisi**: la pipeline etichetta come `analisi` i pezzi di opinione, i blog,
  i commenti e i livestream, e il sito lo mostra su ogni scheda.
- **Quattordici lingue**: it, en, ar, fr, es, de, pt, tr, ru, zh, hi, ur, fa, he. L'interfaccia
  è tradotta a mano (`assets/i18n/`), i contenuti li traduce la pipeline (`data/i18n/`). Arabo,
  urdu, persiano ed ebraico girano da destra a sinistra.

## Come funziona

```
GitHub Actions (cron ogni 20 minuti)
   │
   ├─ scripts/update-news.mjs
   │     ├─ legge i 7 feed di config/feeds.json
   │     ├─ tiene solo le notizie sulla Palestina degli ultimi 4 giorni
   │     ├─ elimina i duplicati (URL canonico + somiglianza dei titoli)
   │     ├─ chiama Gemini (batch da 8, cache su data/cache.json, tetto giornaliero)
   │     ├─ aggiorna la rubrica «Smentite» (almeno 2 fonti diverse, altrimenti «non verificato»)
   │     └─ scrive data/news.json
   │
   └─ commit automatico su main → GitHub Pages ripubblica il sito
```

Se Gemini non risponde, non c'è chiave o la quota è finita:

1. le notizie precedenti restano online, il sito non si rompe mai;
2. le notizie nuove escono con il titolo originale e l'estratto della fonte, marcate
   «lingua originale»;
3. appena la chiave torna disponibile, la pipeline riassume anche quelle arretrate.

## Lingue

- L'interfaccia sta in `assets/i18n/<codice>.json`; l'elenco e la direzione del testo in
  `assets/i18n/languages.json`. Per correggere una parola basta modificare il file della lingua.
- I contenuti tradotti stanno in `data/i18n/<codice>.json` e li scrive la pipeline, poche voci
  per esecuzione (`MAX_TRANSLATE_CALLS_PER_RUN`, predefinito 3 chiamate a giro), ruotando le
  lingue in modo che nessuna resti indietro. Se una traduzione manca, il sito mostra il testo
  nella lingua originale con l'etichetta «lingua originale».
- Per aggiungere una lingua: una voce in `languages.json`, un file dell'interfaccia e uno di
  contenuti vuoto `{"items":{},"factchecks":{},"timeline":{}}`. Nessuna modifica al codice.

## Struttura

```
index.html                 il sito (una pagina, nessun build)
assets/css/style.css       stile, tema scuro/chiaro, RTL
assets/js/app.js           lingua, ricerca, filtri, smentite, cronologia, tema
assets/i18n/               testi dell'interfaccia nelle 14 lingue
data/i18n/                 contenuti tradotti dalla pipeline (generato)
assets/icons/              icone (i PNG sono generati dalla pipeline)
data/news.json             notizie + smentite + stato dei feed (generato)
data/sources.json          elenco fonti mostrato sul sito (generato)
data/timeline.json         cronologia curata a mano
data/cache.json            riassunti già fatti, per non richiamare l'IA
data/state.json            contatore chiamate IA e coda delle notizie in attesa
config/feeds.json          whitelist delle fonti e feed RSS
scripts/update-news.mjs    pipeline di aggiornamento
scripts/make-icons.mjs     genera le icone PNG (solo Node, zero dipendenze)
```

## Cose da sapere

- **Fonti**: solo quelle in `config/feeds.json`. Per aggiungerne una serve `id`, `name`,
  `site` e `feed`; il filtro di pertinenza e la whitelist dei domini sono automatici.
- **WAFA e Quds News Network** non hanno un feed RSS funzionante (verificato il 1 dicembre 2026:
  `/rss`, `/feed`, `/rss.xml`, `/rss.aspx` rispondono 404). Restano elencate tra le fonti di
  consultazione, ma non vengono lette in automatico. Se un giorno pubblicano un feed, basta
  mettere l'URL nel campo `feed`.
- **Modello**: predefinito `gemini-2.5-flash-lite` (piano gratuito). Per cambiarlo senza toccare
  il codice: GitHub → Settings → Secrets and variables → Actions → *Variables* → nuova variabile
  `GEMINI_MODEL` con valore per esempio `gemini-2.5-flash`.
- **Limiti gratuiti**: la pipeline si ferma da sola a 120 chiamate al giorno per i riassunti
  (`MAX_AI_CALLS_PER_DAY`) più 3 a giro per le traduzioni, e riprende il giorno dopo.
  Il contatore è in `data/state.json`.
- **Antiallucinazione**: le smentite possono citare solo URL presenti tra le notizie passate al
  modello, e servono almeno due testate diverse. Se il modello cita qualcosa che non esiste,
  la scheda viene scartata.
- **Senza chiave** il sito funziona lo stesso: mostra titoli originali e estratti.

## Cosa fare tu (una volta sola, da iPhone)

1. **Chiave Gemini gratis**: apri `https://aistudio.google.com/apikey` in Safari, accedi con
   Google, tocca *Create API key* e copia la chiave.
2. **Mettila nei segreti di GitHub**: apri il repository → *Settings* → *Secrets and variables*
   → *Actions* → *New repository secret*. Nome: `GEMINI_API_KEY`. Valore: incolla la chiave.
   Salva. Da quel momento la pipeline la usa; la chiave non compare mai nel codice.
3. **Pubblica il sito**: *Settings* → *Pages* → *Build and deployment* → *Source*: **GitHub Actions**.
   Se il workflow ha già pubblicato da solo, questo passo è già fatto.

Il sito è su `https://<tuo-utente>.github.io/anguria-news/`.

## Verifiche utili

- *Actions* → **Aggiorna notizie** → ultima esecuzione: in fondo c'è il riepilogo
  (notizie nuove, feed raggiungibili, chiamate IA usate).
- `data/feed-report.json` nell'ultimo commit dice, feed per feed, quanti elementi ha ricevuto
  e quanti ne ha tenuti.
- *Actions* → **Pubblica sito** → se fallisce su *configure-pages*, manca solo l'attivazione
  manuale di Pages (punto 3 qui sopra).
