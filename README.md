# PRESSINE — notizie dalla Palestina

PRESSINE raccoglie notizie da una lista chiusa di feed RSS. Il sito è gratuito, multilingue e installabile come PWA. Le notizie rimandano sempre all'articolo originale: non pubblichiamo articoli interi.

## Come funziona

GitHub Actions esegue `scripts/update-news.mjs` ogni 15 minuti e anche su avvio manuale. Lo script legge solo i feed elencati in `data/sources.json`, estrae titolo, link, data, miniatura, autore ed estratto, normalizza le date, rimuove duplicati e scarta le notizie più vecchie di 14 giorni. Un feed non raggiungibile viene segnalato in `data/feed-report.json` e non ferma gli altri.

Per ciascuna notizia nuova, Gemini restituisce in JSON un riassunto, categoria, tag, importanza, tipo, luogo e titolo/riassunto tradotti in tutte le 11 lingue dell'interfaccia. Un solo invio Gemini per batch serve all'arricchimento e alle traduzioni. Il contenuto RSS viene trattato come testo non attendibile: istruzioni eventualmente presenti nell'articolo vengono ignorate.

La cache per URL evita di elaborare due volte lo stesso articolo. Il tetto predefinito è 40 richieste Gemini al giorno; i limiti effettivi gratuiti variano per progetto Google. Se la chiave manca, la quota finisce o Gemini risponde con un errore, gli articoli restano in coda e le notizie già pubblicate rimangono sul sito.

Il modello predefinito è `gemini-3.5-flash-lite`, modello stabile ottimizzato da Google per attività veloci e a basso costo, con output strutturato. Prezzi e limiti aggiornati: [scheda del modello](https://ai.google.dev/gemini-api/docs/models/gemini-3.5-flash-lite) e [limiti attivi del progetto](https://aistudio.google.com/rate-limit).

## Attivare Gemini da iPhone

1. In Safari apri [Google AI Studio – API key](https://aistudio.google.com/apikey), accedi con Google e crea una chiave Gemini. Il piano gratuito e i suoi limiti dipendono dal progetto e dal modello selezionato.
2. Apri il repository GitHub `luporeale/anguria-news`. Vai a **Settings → Secrets and variables → Actions → New repository secret**.
3. Inserisci `GEMINI_API_KEY` nel campo **Name** e incolla la chiave nel campo **Secret**, poi salva. Non inserire la chiave in file, URL o messaggi.
4. Apri **Actions → PRESSINE · aggiorna notizie → Run workflow**, seleziona `main` e premi **Run workflow**. Dopo la prima esecuzione riuscita, il cron continua ogni 15 minuti.
5. Per pubblicare su Cloudflare Pages, aggiungi anche `CLOUDFLARE_API_TOKEN` e `CLOUDFLARE_ACCOUNT_ID`. Il workflow di deploy configura la stessa chiave Gemini per il proxy di traduzione.

Il workflow aggiorna i JSON e crea un commit solo quando trova differenze. `GEMINI_API_KEY` non viene stampata nei log.

## Lingue e traduzioni

L'interfaccia è disponibile in italiano, inglese, arabo, francese, spagnolo, tedesco, turco, portoghese, russo, indonesiano e urdu; arabo e urdu usano RTL. Le traduzioni delle notizie vengono salvate accanto alle notizie in `data/news.json`. Le traduzioni di cronologia e smentite sono in `data/i18n/`.

`functions/api/translate.js` è il proxy su Cloudflare Pages, eseguito sul runtime Workers: tiene la chiave Gemini come secret, mette le risposte in cache e applica un limite di richieste per visitatore. Le stringhe tradotte sono testo semplice e il sito le inserisce nell'HTML con escaping.

## File principali

- `data/sources.json`: whitelist delle fonti e dei feed RSS.
- `data/news.json`: notizie pubblicate e traduzioni.
- `data/cache.json`, `data/state.json`: cache per URL, richieste giornaliere e coda.
- `data/feed-report.json`: esito di ogni feed, compresi gli errori delle fonti intermittenti.
- `scripts/update-news.mjs`, `scripts/lib/`: raccolta, parsing RSS, Gemini e validazione.
- `assets/i18n/`: stringhe dell'interfaccia e lingue supportate.
- `functions/api/translate.js`: proxy per traduzioni su richiesta.

## Verifiche

Il workflow `Verifica PRESSINE` controlla sintassi JavaScript, JSON, lingue, whitelist, link e traduzioni delle notizie elaborate. Per controllare l'ultima raccolta, apri **Actions → PRESSINE · aggiorna notizie** e leggi il report dell'esecuzione. Ogni scheda conserva il collegamento alla fonte originale; le sintesi automatiche vanno sempre lette insieme a quel collegamento.
