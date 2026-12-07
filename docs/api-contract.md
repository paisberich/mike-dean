# TRAVIS Discord API — contract v1

Single source of truth for the HTTP API that the TRAVIS backend exposes to
mike-dean. Implement this document; the bot is built against it.

- Status: required for `/api/discord/v1`
- Consumer: mike-dean (Discord interactions service), a **thin untrusted client**
- Owner: TRAVIS backend
- Language: English (code docs); user-facing bot text is Italian

The bot is not authoritative for anything. Every state it displays comes from
this API, and every action it performs is a **request** that the backend may
accept, acknowledge, reject or ignore.

---

## 1. Transport

| Item | Value |
| --- | --- |
| Base URL | `${TRYN_API_URL}/api/discord/v1` |
| Scheme | HTTPS only (the bot allows `http` only for loopback development) |
| Auth | `Authorization: Bearer <TRYN_DISCORD_API_TOKEN>` on every request |
| Request body (POST only) | JSON, `content-type: application/json`, `{"source":"discord-bot"}` |
| Response body | JSON, `content-type: application/json` (or `+json`) |
| Client timeout | 5 s per attempt |
| Response size cap | 256 KiB (larger responses are rejected) |
| Redirects | Refused by the client (`redirect: error`) |
| User-Agent | `mike-dean/1.0` |

The bearer token authenticates the **deployment**, not an end user. The bot does
not send Discord user ids or any other personal data. The backend must scope the
token to this integration and must never trust a Discord identity supplied in a
payload.

Responses that are not JSON, exceed the cap, or are malformed are classified as
`bad_response` and shown to users as "dato non disponibile". The bot never echoes
raw backend payloads to Discord.

---

## 2. Idempotency

Every `POST` carries:

```
Idempotency-Key: md1-<64 hex chars>
```

The key is `sha256("<interactionId>\n<METHOD>\n<path>")` with the `md1-`
prefix, where `<path>` is the API-relative path (for example
`/controls/pause-requests`). It is stable across retries of the same interaction
and distinct across interactions and endpoints. Treat the key as opaque.

Requirements for the backend:

1. Deduplicate by key for at least 24 hours.
2. Return the **original** status code and body for a repeated key. Do not
   return `409` for a simple retry.
3. A different payload with the same key may be rejected with `409`; the bot
   never changes its payload.
4. Retries are safe: the bot retries `POST` at most once, only when no HTTP
   response was received (network error or timeout), with the same key.

`GET` requests are idempotent; the bot retries them at most twice on network
errors, timeouts, `429` and `5xx`, with backoff.

---

## 3. Errors

Error responses use:

```json
{ "error": { "code": "unauthorized", "message": "..." } }
```

The bot classifies by **HTTP status**; the body is only for humans and is never
shown to Discord users.

| Status | Bot classification | User-facing message (Italian) |
| --- | --- | --- |
| `401` | `unauthorized` | Il backend ha rifiutato le credenziali del bot. |
| `403` | `forbidden` | Il backend ha rifiutato questa operazione. |
| `404` | `not_found` | Dato non disponibile. |
| `400`, `409`, `422` | `validation_error` | Il backend ha rifiutato la richiesta per dati non validi. |
| `429` | `rate_limited` | Troppe richieste al backend. Riprova tra poco. |
| `5xx` | `server_error` | Errore interno del backend. |
| network / timeout | `backend_down` | Backend non raggiungibile. Riprova tra poco. |

`GET /report` returning `404` is a normal, expected state: the bot replies
"Report non ancora disponibile." and does not treat it as an incident.

---

## 4. Data conventions

- Timestamps: ISO 8601 UTC strings, e.g. `2026-12-07T10:00:00Z`. Invalid values
  are ignored.
- Numbers: JSON numbers. Numeric strings are accepted defensively.
- Fractions vs percentages: `winRate` is a fraction (`0.55` = 55%);
  `maxDrawdownPct` is a percentage (`12.4` = 12.4%).
- Units: SOL unless the field says otherwise.
- Solana addresses: base58, 32-44 characters, decoding to exactly 32 bytes.
  The bot validates before calling; the backend must validate again.
- Optional fields: the bot tolerates missing or `null` optional fields and shows
  `dato non disponibile`. Do not remove required list/object roots.
- Unknown fields are ignored.
- Lists accept a bare JSON array or a wrapper key: `items`, `wallets`,
  `alerts`, `requests`, `jobs`.
- Objects accept a wrapper key where noted: `{ "wallet": { ... } }`,
  `{ "data": { ... } }`.

The following aliases are accepted (canonical name first):

| Canonical | Accepted aliases |
| --- | --- |
| `state` | `status` |
| `paperEquitySol` | `equitySol`, `equity` |
| `pnl.realizedSol` | top-level `realizedSol` |
| `pnl.unrealizedSol` | top-level `unrealizedSol` |
| `pnlSol` | `pnl` |
| `message` (alerts) | `text`, `title` |
| `createdAt` (alerts) | `at` |
| `lastCheckAt` | `checkedAt` |
| `pendingRequests[].type` | `kind` |

New aliases must not be invented silently; this table is the contract.

---

## 5. Endpoints

### 5.1 `GET /system/status`

Backend health and mode.

```json
{
  "state": "running",
  "mode": "paper",
  "paperOnly": true,
  "version": "1.2.0",
  "uptimeSeconds": 7325,
  "updatedAt": "2026-12-07T10:00:00Z",
  "scheduler": {
    "enabled": true,
    "nextRunAt": "2026-12-07T10:05:00Z",
    "lastRunAt": "2026-12-07T10:00:00Z"
  }
}
```

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `state` | string | yes | `running`, `paused`, `stopped`, `degraded` |
| `mode` | string | yes | `paper`; anything else is shown as-is |
| `paperOnly` | boolean | yes | if `false` the bot shows a warning |
| `version` | string | no | |
| `uptimeSeconds` | number | no | |
| `updatedAt` | timestamp | no | |
| `scheduler` | object | no | `enabled`, `nextRunAt`, `lastRunAt` |

`GET /health` from Discord maps to this endpoint; there is no separate health
resource. The bot's own `/healthz` probe is local and never calls TRAVIS.

### 5.2 `GET /scheduler`

```json
{
  "enabled": true,
  "nextRunAt": "2026-12-07T10:05:00Z",
  "lastRunAt": "2026-12-07T10:00:00Z",
  "lastResult": "ok",
  "jobs": [
    { "name": "scan", "enabled": true, "nextRunAt": "2026-12-07T10:05:00Z", "lastResult": "ok" }
  ]
}
```

All fields optional. `jobs` is capped at 20 by the client; the command shows 8.

### 5.3 `GET /paper/summary`

Paper trading only. The bot always labels this data **SIMULATO**.

```json
{
  "simulated": true,
  "equitySol": 10.5,
  "cashSol": 4.25,
  "pnl": { "realizedSol": 1.2, "unrealizedSol": -0.35 },
  "openPositions": 2,
  "closedTrades": 40,
  "winRate": 0.55,
  "maxDrawdownPct": 12.4,
  "updatedAt": "2026-12-07T09:59:00Z"
}
```

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `simulated` | boolean | yes | must be `true`; otherwise the bot displays a warning |
| `equitySol` | number | no | simulated equity |
| `cashSol` | number | no | |
| `pnl.realizedSol` | number | no | shown separately |
| `pnl.unrealizedSol` | number | no | shown separately |
| `openPositions` | integer | no | |
| `closedTrades` | integer | no | |
| `winRate` | fraction | no | 0..1 |
| `maxDrawdownPct` | percentage | no | 0..100 |

This data must never be presented as real profit. The backend must not return
real-money balances through this endpoint.

### 5.4 `GET /alerts`

```json
{
  "items": [
    {
      "id": "a1",
      "severity": "warning",
      "message": "Scheduler in ritardo",
      "code": "scheduler_late",
      "createdAt": "2026-12-07T09:50:00Z"
    }
  ]
}
```

`severity`: `info|notice|warning|critical|error` (aliases mapped for display).
`message` is free text, sanitised by the bot before display. The bot shows the
first 10 items of the list; return them newest first.

### 5.5 `GET /report`

The latest generated report. May return `404` until the first report exists.

```json
{
  "generatedAt": "2026-12-07T08:00:00Z",
  "period": "7d",
  "summary": "Settimana positiva sul paper.",
  "url": "https://travis.example.com/reports/2026-12-07"
}
```

`url` must be `https` to be displayed; it is rendered as non-clickable code.

`404` → bot replies "Report non ancora disponibile."

### 5.6 `GET /wallets`

```json
{
  "total": 2,
  "items": [
    {
      "address": "So11111111111111111111111111111111111111112",
      "label": "principale",
      "state": "active",
      "paperEquitySol": 7.5,
      "weight": 0.6,
      "lastActivityAt": "2026-12-07T09:30:00Z",
      "pendingRequests": 0
    }
  ]
}
```

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `items` | array | yes | or `wallets` |
| `total` | integer | no | defaults to list length |
| `address` | string | yes | base58, 32-byte Solana pubkey |
| `label` | string | no | display only |
| `state` | string | yes | `active`, `paused`, `retired`, `proposed` |
| `paperEquitySol` | number | no | simulated |
| `weight` | fraction | no | read-only; the bot cannot change it |
| `pendingRequests` | integer | no | count |

This is a **read-only registry owned by TRAVIS**. The bot never stores, merges
or trusts this list beyond rendering it.

### 5.7 `GET /wallets/{address}`

Same wallet object, directly or wrapped:

```json
{ "wallet": { "address": "...", "label": "...", "state": "active" } }
```

`404` if unknown.

### 5.8 `GET /wallets/{address}/status`

```json
{
  "address": "So11111111111111111111111111111111111111112",
  "state": "active",
  "healthy": true,
  "lastCheckAt": "2026-12-07T09:58:00Z",
  "pendingRequests": [
    { "type": "pause", "status": "pending", "requestedAt": "2026-12-07T09:40:00Z" }
  ]
}
```

`pendingRequests` may contain strings or objects; objects use
`type|kind`, `status`, `requestedAt|createdAt`.

### 5.9 `GET /leaderboard`

```json
{
  "window": "30d",
  "items": [
    { "rank": 1, "address": "...", "label": "principale", "score": 0.92, "pnlSol": 1.4 }
  ]
}
```

`rank` defaults to the array index + 1. `pnlSol` is **simulated** PnL.

### 5.10 Control requests

```http
POST /controls/pause-requests
POST /controls/stop-requests
POST /controls/resume-requests
```

These create **requests**. They must never be documented or implemented as
direct state changes that bypass the owner's approval policy.

Response shape (same for wallet request endpoints):

```json
{
  "requestId": "req_01JABCDEF",
  "status": "pending",
  "state": "running",
  "approval": { "required": true, "channel": "telegram" },
  "message": "Richiesta registrata, in attesa di approvazione",
  "createdAt": "2026-12-07T10:01:00Z"
}
```

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `requestId` | string | yes | correlate with backend audit |
| `status` | string | yes | `pending`, `acknowledged`, `rejected` |
| `state` | string | no | state **after** handling: `running`, `paused`, `stopped`, `degraded` |
| `approval.required` | boolean | no | true when the owner must confirm |
| `approval.channel` | string | no | e.g. `telegram` |
| `message` | string | no | free text, sanitised by the bot |
| `createdAt` | timestamp | no | |

HTTP status: `202` for `pending`, `200` for `acknowledged` or `rejected`. The
bot reads `status` from any `2xx` response.

**Status vocabulary** (aliases in parentheses):
`pending` (`requested`, `queued`), `acknowledged` (`accepted`, `completed`,
`applied`), `rejected` (`failed`, `error`).

**Bot label mapping** (the four mandated labels):

| Condition | Label |
| --- | --- |
| `status: rejected/failed/error` | `fallito` |
| `/stop` and `state: stopped` | `fermato` |
| `status: acknowledged/accepted/completed/applied` | `acknowledged` |
| anything else, including `pending` and unknown values | `richiesta inviata` |

`fermato` is never shown for `/pause`, `/wallet pause`, `/wallet retire` or any
response without `state: stopped`. Unknown statuses are treated as pending, never
as success.

`resume` semantics: the bot only creates the request and tells the user that the
**owner must confirm on Telegram**. There is no direct resume endpoint, by
design.

### 5.11 Wallet requests

```http
POST /wallets/{address}/propose-requests
POST /wallets/{address}/pause-requests
POST /wallets/{address}/retire-requests
```

Same response shape as §5.10. `propose` is a proposal only: the bot has no
promotion endpoint and must never be given one without an explicit product
decision and a new contract version.

Validation: invalid address → `400`/`422`. The bot already validates base58 and
32 bytes before calling.

---

## 6. Endpoints that must not exist

The following operations are intentionally absent from this contract and from
the bot:

- wallet promotion / weight change;
- kill-switch release;
- direct resume (only `resume-requests`);
- any signing, approval or transaction broadcast endpoint;
- any endpoint that returns private keys, seeds or signing material.

If TRAVIS exposes such endpoints elsewhere, they must require stronger
authorization than this bot's bearer token.

---

## 7. Security requirements for the backend

1. Authenticate the bearer token on every request; reject with `401`.
2. Bind the token to one integration; do not reuse the owner's main API token.
3. Rate limit per token; return `429` with `Retry-After` when possible.
4. Validate addresses and payloads server-side.
5. Never return secrets, private keys or signing material.
6. Treat requests as **untrusted input**, even though the bot is allowlisted.
7. Audit every accepted and rejected request with `requestId`.
8. Idempotency keys must be honoured; see §2.
9. Do not reflect request payloads into responses (avoids confused-deputy and
   injection surprises).
10. Keep `paperOnly: true` on this integration; return only simulated data.

---

## 8. Versioning

- Path version: `/api/discord/v1`.
- Additive optional fields are backwards compatible.
- Removing/renaming a field, changing a unit, or changing status semantics
  requires `/api/discord/v2` and a bot change.
- The bot tolerates unknown fields and missing optional fields by design, but it
  does **not** guess semantics.
