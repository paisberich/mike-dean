# Deploy su un host gratuito

mike-dean è **un singolo servizio HTTP stateless**. Non serve un database, non
serve un disco persistente, non serve un worker separato.

## Requisiti dell'host

- Node.js **>= 22** (testato anche su Node 24).
- Un URL **HTTPS pubblico** con certificato valido.
- La piattaforma deve terminare TLS e inoltrare HTTP alla porta `PORT`.
- Risposta entro **3 secondi**: Discord chiude la richiesta oltre quel tempo.
- Il servizio deve poter usare `GET /healthz` come health check.
- Traffico in uscita HTTPS verso `discord.com` e verso `TRYN_API_URL`.
- **Una sola istanza**: deduplica e rate limit sono in memoria.
- Nessun bisogno di intents privilegiati, Gateway o connessioni persistente.

Sono adatti piani gratuiti di host tipo Render, Fly.io, Railway, Koyeb o
equivalenti. Evita le piattaforme che mettono l'istanza in sleep: un cold start
può superare i 3 secondi e far fallire l'interazione. Se il piano gratuito va in
sleep, imposta un keep-alive verso `/healthz` o passa a un'istanza sempre attiva.

> Nota: questo documento non assume un provider specifico. I comandi di deploy
> sono quelli dell'host scelto; servono solo start command, variabili e porta.

## 1. Prepara il repository

```bash
npm ci
npm test
npm run lint
```

Commit e push del codice sul tuo repository. Non committare `.env`.

## 2. Configura le variabili d'ambiente

Sulla dashboard dell'host, nella sezione *Environment* / *Secrets*:

| Variabile | Obbligatoria | Valore |
| --- | --- | --- |
| `DISCORD_APP_ID` | sì | Application ID |
| `DISCORD_PUBLIC_KEY` | sì | Public Key (64 hex) |
| `DISCORD_GUILD_ID` | sì | ID del server |
| `DISCORD_ALLOWED_USER_IDS` | sì | ID utente separati da virgola |
| `TRYN_API_URL` | sì | URL base TRAVIS, https |
| `TRYN_DISCORD_API_TOKEN` | sì | token emesso da TRAVIS |
| `PORT` | no | spesso lo impone l'host |
| `LOG_LEVEL` | no | `info` in produzione |
| `DISCORD_BOT_TOKEN` | **no** | non serve al servizio web; usalo solo per registrare i comandi |

Se l'host richiede un comando di start:

```bash
npm start
```

Il servizio ascolta su `0.0.0.0` e sulla porta `PORT`.

## 3. Deploy e verifica locale del servizio

Dopo il deploy apri:

```text
https://<host>/healthz
```

Deve rispondere esattamente:

```json
{"ok":true}
```

Se risponde `404`, il servizio non è partito o l'host inoltra a un altro path.
Se risponde `502`/`503`, guarda i log dell'host: la validazione env elenca i nomi
delle variabili mancanti e termina con codice 1.

Nei log devi vedere una riga tipo:

```json
{"ts":"...","level":"info","event":"server.listening","port":3000}
```

## 4. Collega Discord

1. Developer Portal → la tua applicazione → *General Information*.
2. **Interactions Endpoint URL**:

   ```text
   https://<host>/interactions
   ```

3. Salva. Discord invia un `PING` firmato: se la firma non è valida ricevi
   `401` e il salvataggio fallisce.
4. Se fallisce:
   - `401`: `DISCORD_PUBLIC_KEY` sbagliata o proxy che modifica il body;
   - timeout: host lento o in cold start;
   - `404`: path errato.

## 5. Registra i comandi

Serve `DISCORD_BOT_TOKEN` e va eseguito **una volta** (o dopo ogni modifica ai
comandi). È idempotente: sovrascrive l'elenco dei comandi di quella guild.

In locale:

```bash
DISCORD_APP_ID=... \
DISCORD_BOT_TOKEN=... \
DISCORD_GUILD_ID=... \
npm run register
```

Anteprima senza chiamare Discord:

```bash
DISCORD_APP_ID=... DISCORD_BOT_TOKEN=... DISCORD_GUILD_ID=... npm run register -- --dry-run
```

I comandi guild compaiono subito. Se compare un comando vecchio, rilancia
`npm run register`: l'elenco viene sostituito in blocco.

## 6. Verifica finale

1. `/health` → il bot risponde e mostra lo stato del backend.
2. `/status` → dati TRAVIS, altrimenti "dato non disponibile".
3. `/paper` → deve contenere **SIMULATO**.
4. `/pause` → deve mostrare `richiesta inviata` (o `acknowledged`), mai `fermato`
   senza conferma del backend.
5. `/resume` → deve dire che serve la conferma del proprietario su Telegram.
6. Con un utente non in allowlist → "Non autorizzato." in ephemeral.
7. Nei log: una riga `audit` per comando, senza token.

## 7. Passaggio al backend TRAVIS reale

Quando l'API esiste:

1. Implementa `docs/api-contract.md`.
2. Genera un token dedicato al bot.
3. Aggiorna `TRYN_API_URL` e `TRYN_DISCORD_API_TOKEN` nell'host.
4. Riavvia il servizio.
5. Verifica in ordine: `/health`, `/status`, `/paper`, `/alerts`, `/report`,
   `/wallet leaderboard`, poi un `/pause` di prova con il backend in stato sicuro.

Il bot non richiede modifiche: se il backend rispetta il contratto, i comandi
funzionano.

## 8. Note operative

- Non mettere mai token in variabili pubbliche, nel repo o nei log.
- Tieni `DISCORD_BOT_TOKEN` fuori dall'ambiente del servizio web se puoi: serve
  solo alla registrazione.
- Una sola istanza. Se l'host scala automaticamente, blocca il numero di istanze
  a 1 o usa routing sticky per interaction id.
- Dopo un riavvio, deduplica e rate limit ripartono vuoti: è accettabile, ma una
  raffica immediata può superare il limite nominale per pochi secondi.
- Per fermare tutto subito: rimuovi l'Interactions Endpoint URL nel portale e/o
  spegni il servizio. L'arresto di emergenza resta disponibile su Telegram e nel
  backend, indipendentemente da questo bot.
