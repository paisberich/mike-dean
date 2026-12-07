# Security model and review

mike-dean is a **thin, untrusted** client of TRAVIS. It has no trading path, no
keys and no authority. This document records what is protected, how, and what
remains exposed.

---

## 1. Assets

| Asset | Why it matters |
| --- | --- |
| `DISCORD_BOT_TOKEN` | can register commands and act as the application |
| `TRYN_DISCORD_API_TOKEN` | authenticates the bot to TRAVIS |
| Discord interaction signing key | only Discord holds the private key; the bot holds the public key |
| Interaction tokens | short-lived, let the app post the deferred reply |
| Control-plane integrity | only *requests* may be created; the backend/owner decides |
| Wallet registry | owned by TRAVIS; the bot has a read-only view |
| Service availability | a dead bot removes a convenience, never the emergency stop |

The emergency stop does **not** depend on this bot. Telegram and TRAVIS can act
independently, and the bot says so in `/pause` and `/stop` replies.

---

## 2. Trust boundaries

1. **Discord → bot**: authenticated by Ed25519 over the raw request bytes. Treated
   as trusted transport, but the payload is still parsed defensively.
2. **Bot → TRAVIS**: the backend is **untrusted input**. Every string is
   sanitised and every shape validated; every action is a request.
3. **Operator → process**: environment variables are trusted configuration,
   validated at startup, never logged.
4. **End user → commands**: untrusted. Only the configured guild and an explicit
   user allowlist may execute commands; there is no role-based trust.

---

## 3. Threat model

| Threat | Control | Residual risk |
| --- | --- | --- |
| Forged interaction | Ed25519 verification over `timestamp + rawBody` before JSON parsing; 64-hex public key validated at startup | None without Discord's private key |
| Signature bypass via body rewriting | Raw bytes are read once, capped, and verified before parsing; no body-parser middleware | A reverse proxy that rewrites the body breaks verification (fails closed with 401) |
| Stale/replayed request | 5-minute timestamp window; interaction-id replay cache (10 min TTL, bounded) | Replay across multiple instances (see §6) |
| Unauthorized user | Exact guild match; user-id allowlist; DMs rejected; identical generic refusal | A compromised allowlisted Discord account |
| Command abuse | Per-user fixed-window limit: 10 commands / 60 s | A second allowlisted account doubles the quota |
| SSRF / token exfiltration | Fixed backend origin and route table; no user-controlled host or path; address validated and percent-encoded; `redirect: error`; origin assertion after URL build | A compromised operator env can point the client elsewhere |
| Backend response injection | Mentions neutralised, masked links broken, backticks replaced at the schema boundary; `allowed_mentions: { parse: [] }`; URLs rendered as code | Backend can still lie about facts; the bot labels provenance, not truth |
| Log leakage | Structured logger with key/value redaction and a secret list; no headers, payloads or interaction tokens logged; webhook errors log only the error name | Host-level log access is outside the bot's control |
| Oversized input/output | 64 KiB request cap (413); 256 KiB response cap; dedupe cache response cap; embed clamps (4096/1024/6000/25) | None material |
| Slowloris / hung requests | `headersTimeout` 10 s, `requestTimeout` 15 s, backend timeout 5 s | Provider-level limits still apply |
| Client disconnect during body read | `sendJson` skips destroyed responses; an oversized `413` flushes before the socket is dropped; aborted requests log at debug | None material |
| Unhandled rejection / crash | Handler catch-all; `unhandledRejection` and `uncaughtException` logging; stateless restart is safe | In-flight replies are lost on crash; Discord retries the interaction |
| Malformed envelope | Interaction id digits ≤ 25, type check, `application_id` check, interaction-token charset check | None material |
| Prototype pollution via options | Collected options use a null-prototype object; no object merging | None material |
| Path traversal in webhook URL | Interaction-token charset `[A-Za-z0-9._-]` rejects `..` and `/` | None material |
| Accidental privileged intents / Gateway | No Gateway connection at all; HTTP interactions only; no intents requested | None |

---

## 4. Request pipeline (fixed order)

1. Bounded raw body read (64 KiB).
2. `X-Signature-Ed25519` + `X-Signature-Timestamp` verified over the raw bytes;
   timestamp within ±300 s. Failure → `401`.
3. JSON parse + envelope validation. Failure → `400`.
4. `application_id` must equal `DISCORD_APP_ID` when present. Failure → `401`.
5. Interaction-id replay check. A hit returns the cached response without
   re-running the command.
6. `PING` → `PONG`.
7. Type must be `APPLICATION_COMMAND`; the interaction token must be URL-safe.
8. Guild must match; DMs rejected; user must be allowlisted.
9. Per-user rate limit.
10. Command parse and input validation (Solana address before any HTTP call).
11. Immediate ephemeral deferred acknowledgement; execution continues in the
    background and the result is delivered by editing `@original` via the
    configured Discord API base.

Every command logs exactly one audit line: timestamp, interaction id, user id,
guild id, command/subcommand, outcome class, duration. No payloads, no tokens.

---

## 5. Backend client rules

- Origin and API prefix come only from `TRYN_API_URL`; paths come only from the
  client's route table.
- Wallet addresses are validated (base58, 32 bytes) before interpolation and
  percent-encoded.
- `redirect: 'error'` prevents the bearer token from following a redirect.
- The final URL's origin is asserted to equal the configured origin.
- Responses must be JSON and at most 256 KiB.
- `GET`: at most 2 retries on network error, timeout, `429`, `5xx`.
- `POST`: at most 1 retry, only when no HTTP response was received, always with
  the same `Idempotency-Key`.
- Error bodies are never shown to users and never logged verbatim.

---

## 6. Known limitations

1. **Single instance.** Replay protection and rate limiting are in memory. Running
   two instances means:
   - a replayed interaction may be processed twice if it hits a different
     instance;
   - the effective rate limit becomes roughly `N × limit`.
   Mitigation: run exactly one instance, or use sticky routing by interaction id.
2. **No durable audit.** Audit lines live in the host logs only. Retention is the
   provider's.
3. **Truth is not verifiable.** The bot can only report what TRAVIS says. It never
   converts a claim into a stronger claim (for example it never writes `fermato`
   without `state: stopped`), but a compromised backend can still mislead users.
4. **Discord delivery.** If Discord's webhook edit fails, the deferred message
   ends in an error state. The bot logs it and does not retry indefinitely.
5. **Cold starts.** A sleeping free host can miss the 3-second interaction
   deadline. Discord retries; the replay cache makes retries safe, but the user
   may see a failure.
6. **`DISCORD_API_BASE`.** Optional override for a Discord-compatible proxy or the
   e2e test. It is operator-controlled; leave it unset in production. An attacker
   who can change environment variables already controls the deployment.

---

## 7. Phase C review — findings fixed

| # | Finding | Fix |
| --- | --- | --- |
| 1 | Webhook fetch errors could include the full webhook URL, leaking the interaction token into logs | Log only the error name, never the message |
| 2 | Interaction token was interpolated into a URL path without charset validation (`..` possible) | `^[A-Za-z0-9._-]{8,512}$`, plus `encodeURIComponent` |
| 3 | Backend free text could inject Discord masked links or open a code block inside embeds | `sanitizeUntrustedText` applied to every backend string in `travis/schemas.js`: mentions, `](`, backticks |
| 4 | Wallet display preferred the backend-provided address over the validated one | Display the validated request address; backend values remain data |
| 5 | Interaction options used a plain object; an option named `__proto__` could confuse assignment | Null-prototype options object |
| 6 | No `application_id` check on a signed payload | Reject with `401` when present and mismatched |
| 7 | Endpoint path with a trailing slash returned `404` | Routes normalise trailing slashes |
| 8 | Backend `severity`/`state` were interpolated into bold markdown | Backend strings are sanitised at the schema boundary; unknown severity/state values are additionally stripped of markdown control characters |

No unresolved high-severity finding was found. The items above are defence in
depth; the primary controls (signature, allowlist, rate limit, request-only
writes) were already in place.

---

## 8. Invariants enforced in code

| Invariant | Enforcement |
| --- | --- |
| No trading, signing or broadcasting | No blockchain library, key handling or RPC code exists |
| No wallet promotion | No command, no client method, no route; `wallet prepare` rejects unknown subcommands |
| No weight changes | No endpoint and no command |
| No kill-switch release | No endpoint and no command |
| No direct resume | Only `POST /controls/resume-requests`; the reply says the owner must confirm on Telegram |
| Never claim success | Four labels; unknown statuses map to `richiesta inviata`; `fermato` only from `state: stopped` on `/stop` |
| Bot token not in the web process | `DISCORD_BOT_TOKEN` is optional for the server and required only by the registration script |

---

## 9. Operational guidance

- Rotate `DISCORD_BOT_TOKEN` and `TRYN_DISCORD_API_TOKEN` on a schedule and after
  any suspicion; see `docs/runbook.md`.
- Keep the bot's TRAVIS token separate from the owner's main API token, scoped
  to read + request creation.
- Set `LOG_LEVEL=info` in production; `debug` may log request paths.
- Restrict host access to the deployment and its secret store.
- Keep exactly one instance unless replay/rate-limit state is externalised.
- Never expose the service over plain HTTP to the internet; the host must
  terminate TLS.
