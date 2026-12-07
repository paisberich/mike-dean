# Runbook operativo

Regola generale: questo bot è una comodità, **non** un percorso di emergenza.
Se è rotto, Telegram e TRAVIS continuano a funzionare. Non aspettare il bot per
fermare qualcosa.

## Il bot non risponde su Discord

1. Apri `https://<host>/healthz`.
   - `{"ok":true}` → il processo è vivo; il problema è nella firma o nel path.
   - nessuna risposta / `502` → il servizio è giù: vai al punto 3.
2. Controlla i log per:
   - `interaction.signature_rejected` → `DISCORD_PUBLIC_KEY` errata o proxy che
     riscrive il body;
   - `interaction.wrong_application` → `DISCORD_APP_ID` errata;
   - `interaction.replay` in raffica → Discord sta ritentando; verifica che le
     risposte `200` arrivino entro 3 secondi.
3. Riavvia il servizio dall'host e controlla la riga `server.listening`.
4. Se l'host va in cold start, il primo comando può fallire: riprova e valuta un
   keep-alive o un piano sempre attivo.
5. Se il problema è solo un comando, verifica il backend con `/health`.

## Il bot risponde "Backend non raggiungibile"

1. Verifica `TRYN_API_URL` e che il backend risponda.
2. Controlla i log `travis.request_failed` con `kind`:
   - `backend_down` → rete, DNS, TLS, timeout;
   - `unauthorized` → token del bot errato o revocato;
   - `forbidden` → il backend rifiuta l'operazione;
   - `rate_limited` → il backend sta limitando il bot;
   - `bad_response` → risposta non JSON, troppo grande o malformata.
3. Non modificare il bot per aggirare un `401`: rigenera il token con TRAVIS.

## Token compromesso

### `DISCORD_BOT_TOKEN`

1. Developer Portal → *Bot* → *Reset Token*.
2. Aggiorna il token nel posto dove esegui `npm run register` (non serve al
   servizio web).
3. Rilancia `npm run register` per verificare che il nuovo token funzioni.
4. Controlla i log dell'host per attività anomala e, se serve, rimuovi il bot dal
   server e reinvitalo.

### `TRYN_DISCORD_API_TOKEN`

1. Revoca il token su TRAVIS e generane uno nuovo, dedicato a questo bot.
2. Aggiorna la variabile nell'host e riavvia.
3. Verifica `/health` e `/status`.
4. Chiedi a TRAVIS l'audit delle richieste ricevute con quel token.

### Public key / app Discord compromessa

La chiave privata di firma non è mai nel bot: se sospetti un accesso all'app,
rigenera i segreti nel portale Discord, aggiorna `DISCORD_PUBLIC_KEY`, riavvia e
ricontrolla l'Interactions Endpoint URL. Se l'app è compromessa, disabilitala dal
portale: è l'equivalente di un kill-switch per il bot.

## Comando sbagliato o mancante

1. Correggi `src/commands/`.
2. `npm test && npm run lint`.
3. `npm run register` (sostituisce in blocco i comandi della guild).
4. Se il comando non compare: verifica `DISCORD_GUILD_ID` e che il bot sia nel
   server.

## Comando rifiutato o utente non autorizzato

- Log `refused_unauthorized` con `reason`:
  - `direct_message` → i DM non sono ammessi;
  - `wrong_guild` → guild diversa da `DISCORD_GUILD_ID`;
  - `user_not_allowed` → utente fuori da `DISCORD_ALLOWED_USER_IDS`.
- La risposta all'utente è sempre generica, per non rivelare la configurazione.
- Non esistono ruoli o admin: solo l'allowlist.

## "Troppe richieste"

Limite: 10 comandi per utente ogni 60 secondi. Attendi un minuto. Il limite è una
costante nel codice (`src/config.js`, `DEFAULT_LIMITS`), non una variabile
d'ambiente: modificarlo richiede un deploy.

## Un'azione sembra non aver funzionato

1. Guarda l'etichetta nella risposta:
   - `richiesta inviata` → il backend ha ricevuto la richiesta, non l'ha ancora
     approvata;
   - `acknowledged` → il backend l'ha presa in carico;
   - `fermato` → solo se il backend dichiara `state: stopped` per `/stop`;
   - `fallito` → rifiutata o errore.
2. Cerca `requestId` nei log TRAVIS.
3. Non assumere che il bot abbia eseguito l'azione: non ne ha la capacità.

## Incidente: serve fermare tutto subito

1. **Non** dipendere dal bot.
2. Usa il comando di emergenza su Telegram o l'interfaccia TRAVIS.
3. Se vuoi anche silenziare il bot: rimuovi l'Interactions Endpoint URL nel
   portale Discord e/o spegni il servizio.

## Rollback

Il servizio non ha stato persistente né migrazioni. Per tornare indietro:

1. Redeploy del commit precedente.
2. `npm run register` se i comandi sono cambiati.
3. Verifica `/healthz` e `/health`.

Nessun dato da ripristinare: deduplica e rate limit ripartono vuoti.

## Checklist dopo ogni incidente

- [ ] `/healthz` risponde `{"ok":true}`
- [ ] `/health` mostra il backend raggiungibile
- [ ] `/status` e `/paper` mostrano dati coerenti (paper marcato SIMULATO)
- [ ] I log mostrano `audit` senza token né payload
- [ ] Token ruotati se c'era il minimo sospetto
- [ ] Una sola istanza attiva
