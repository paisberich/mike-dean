# mike-dean

Interfaccia Discord per **TRAVIS**, il sistema di ricerca sul trading **solo carta (paper)**.

mike-dean è un client **non fidato** del backend: legge dati e invia **richieste**.
Non fa trading, non firma transazioni, non custodisce chiavi, non approva nulla.

## Cosa può fare

| Comando | Effetto |
| --- | --- |
| `/status` | Stato del backend (sola lettura) |
| `/health` | Salute del bot e raggiungibilità del backend |
| `/scheduler` | Stato dello scheduler (sola lettura) |
| `/paper` | Riepilogo paper trading, sempre marcato **SIMULATO** |
| `/alerts` | Ultimi alert |
| `/report` | Ultimo report, se disponibile |
| `/wallet inspect <address>` | Dettaglio wallet (sola lettura) |
| `/wallet leaderboard` | Classifica wallet (**SIMULATO**) |
| `/wallet status <address>` | Stato operativo wallet (sola lettura) |
| `/wallet propose <address>` | Invia una **richiesta** di proposta |
| `/wallet pause <address>` | Invia una **richiesta** di pausa |
| `/wallet retire <address>` | Invia una **richiesta** di ritiro |
| `/pause` | Invia una **richiesta** di pausa al backend |
| `/stop` | Invia una **richiesta** di stop al backend |
| `/resume` | Invia una **richiesta** di ripresa: serve la conferma del proprietario su Telegram |

## Cosa non può fare, per progetto

- promuovere wallet o cambiare pesi;
- rilasciare un kill-switch;
- riprendere direttamente l'attività;
- firmare, approvare o trasmettere transazioni;
- tenere un registro wallet autorevole.

Il backend decide sempre. Il bot riporta quattro esiti distinti:
`richiesta inviata`, `acknowledged`, `fermato`, `fallito`.
Scrive `fermato` **solo** quando il backend dichiara lo stato `stopped` per `/stop`.

## Setup da zero (anche da telefono)

1. **Crea l'app Discord** su <https://discord.com/developers/applications>.
   Da *General Information* copia **Application ID** e **Public Key**.
2. **Crea il bot**: sezione *Bot* → *Reset Token* → copia il token.
   Tienilo solo per registrare i comandi, non serve al servizio web.
3. **Invita il bot** nel tuo server con i soli scope necessari:
   `https://discord.com/oauth2/authorize?client_id=APP_ID&scope=bot%20applications.commands&permissions=0`
4. **Copia gli ID** (Impostazioni Discord → Avanzate → Modalità sviluppatore):
   tasto destro sul server → *Copia ID server*; tasto destro sul tuo profilo → *Copia ID utente*.
5. **Compila `.env`** partendo da `.env.example` (è già in `.gitignore`).
6. **Installa e verifica**:

   ```bash
   npm ci
   npm test
   npm run lint
   npm run register
   ```

7. **Pubblica il servizio** e collega l'endpoint:
   vedi [docs/deployment.md](docs/deployment.md). In sintesi: URL HTTPS pubblico
   `https://<host>/interactions` nella sezione *General Information → Interactions Endpoint URL*.

## Variabili d'ambiente

| Variabile | Obbligatoria | Note |
| --- | --- | --- |
| `DISCORD_APP_ID` | sì | Application ID (17-20 cifre) |
| `DISCORD_PUBLIC_KEY` | sì | 64 caratteri esadecimali |
| `DISCORD_BOT_TOKEN` | solo per `npm run register` | mai usato dal servizio web |
| `DISCORD_GUILD_ID` | sì | unico server autorizzato |
| `DISCORD_ALLOWED_USER_IDS` | sì | ID utente separati da virgola |
| `TRYN_API_URL` | sì | base URL TRAVIS; https obbligatorio (http solo localhost) |
| `TRYN_DISCORD_API_TOKEN` | sì | Bearer token emesso dal backend |
| `PORT` | no | default `3000` |
| `LOG_LEVEL` | no | `debug`, `info`, `warn`, `error` (default `info`) |
| `DISCORD_API_BASE` | no | solo proxy Discord compatibili o test e2e; default `https://discord.com/api/v10` |

I nomi `TRYN_*` sono quelli richiesti dalle specifiche del progetto, anche se il
backend si chiama TRAVIS.

Nessun valore viene stampato: la validazione iniziale elenca solo i **nomi** dei
problemi e termina con codice 1.

## Prova in locale senza backend reale

```bash
npm run mock-backend          # contratto finto su http://127.0.0.1:8787
```

Poi avvia il servizio con `TRYN_API_URL=http://127.0.0.1:8787` e le altre
variabili. Discord non può raggiungere `localhost`: per una prova reale serve un
tunnel HTTPS, altrimenti usa la suite di test (che simula richieste firmate).

## Test e controlli

```bash
npm test        # node:test, nessuna dipendenza
npm run lint    # controllo senza dipendenze
npm audit       # 0 dipendenze runtime
```

Copertura verificata: firma valida/non valida/mancante, timestamp scaduto,
replay, utente e guild non autorizzati, DM, rate limit, PING, ogni comando
(happy path e guasti), validazione indirizzi, defer, idempotenza, retry,
troncamento, neutralizzazione menzioni, etichette di onestà, report 404,
avvio con env mancante e interazione firmata end-to-end.

## Limiti noti

- Stato in memoria (deduplica, rate limit): **una sola istanza** o sticky routing.
  Vedi [docs/security.md](docs/security.md).
- Nessun database e nessuna cronologia: l'audit è nei log del servizio.
- Un cold start del provider può superare i 3 secondi richiesti da Discord:
  serve un'istanza sempre attiva (vedi [docs/deployment.md](docs/deployment.md)).
- Il bot non è necessario per un arresto di emergenza: Telegram e il backend
  possono agire in modo indipendente.

## Documenti

- [docs/api-contract.md](docs/api-contract.md) — contratto che il backend TRAVIS deve implementare (inglese)
- [docs/security.md](docs/security.md) — modello di minaccia, decisioni, rischi residui (inglese)
- [docs/deployment.md](docs/deployment.md) — deploy generico su host gratuito
- [docs/runbook.md](docs/runbook.md) — cosa fare quando qualcosa va storto

## Struttura

```text
src/
  app.js            endpoint /interactions e /healthz
  server.js         avvio, validazione env, shutdown
  config.js logger.js
  discord/          firma, autorizzazione, rate limit, risposte, webhook
  travis/           client HTTP, classificazione errori, schemi
  commands/         comandi slash
  util/             testo, formattazione, base58, cache TTL
scripts/            registrazione comandi, lint
test/               suite node:test e backend finto
docs/               contratto, sicurezza, deploy, runbook
```
