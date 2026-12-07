import test from 'node:test';
import assert from 'node:assert/strict';
import { commandDefinitions } from '../src/commands/index.js';
import { PATHS, WALLET_A } from './helpers/mock-backend.js';
import {
  interactionPayload,
  postInteraction,
  runCommand,
  startHarness,
} from './helpers/harness.js';

const SIM = 'SIMULATO';

function embedOf(edit) {
  assert.equal(Array.isArray(edit.embeds), true);
  assert.ok(edit.embeds.length >= 1);
  return edit.embeds[0];
}

function fieldValue(embed, name) {
  const field = (embed.fields ?? []).find((entry) => entry.name === name);
  return field ? field.value : undefined;
}

test('only the intended commands exist (no promotion, weight or kill-switch release)', () => {
  const names = commandDefinitions().map((definition) => definition.name).sort();
  assert.deepEqual(names, ['alerts', 'health', 'paper', 'pause', 'report', 'resume', 'scheduler', 'status', 'stop', 'wallet']);
  for (const forbidden of ['promote', 'weight', 'release', 'kill-switch', 'unpause']) {
    assert.equal(names.includes(forbidden), false);
  }
  const wallet = commandDefinitions().find((definition) => definition.name === 'wallet');
  const subcommands = wallet.options.map((option) => option.name).sort();
  assert.deepEqual(subcommands, ['inspect', 'leaderboard', 'pause', 'propose', 'retire', 'status']);
});

test('/status renders the backend state', async (t) => {
  const harness = await startHarness();
  t.after(() => harness.close());

  const { response, edit } = await runCommand(harness, { name: 'status' });
  assert.equal(response.json.type, 5);
  assert.equal(response.json.data.flags, 64);
  const embed = embedOf(edit);
  assert.equal(embed.title, 'Stato TRAVIS');
  assert.equal(fieldValue(embed, 'Stato'), 'attivo');
  assert.equal(fieldValue(embed, 'Modalità'), 'PAPER');
  assert.deepEqual(edit.allowed_mentions, { parse: [] });
});

test('/health reports bot and backend', async (t) => {
  const harness = await startHarness();
  t.after(() => harness.close());

  const { edit } = await runCommand(harness, { name: 'health' });
  const embed = embedOf(edit);
  assert.equal(embed.title, 'Salute');
  assert.match(fieldValue(embed, 'Bot'), /^ok · uptime /);
  assert.equal(fieldValue(embed, 'Backend'), 'attivo');
});

test('/scheduler lists jobs', async (t) => {
  const harness = await startHarness();
  t.after(() => harness.close());

  const { edit } = await runCommand(harness, { name: 'scheduler' });
  const embed = embedOf(edit);
  assert.equal(embed.title, 'Scheduler TRAVIS');
  assert.equal(fieldValue(embed, 'Scheduler'), 'attivo');
  assert.match(fieldValue(embed, 'Job'), /scan/);
});

test('/paper is always labelled SIMULATO with split PnL', async (t) => {
  const harness = await startHarness();
  t.after(() => harness.close());

  const { edit } = await runCommand(harness, { name: 'paper' });
  const embed = embedOf(edit);
  assert.match(embed.title, new RegExp(SIM));
  assert.match(embed.description, new RegExp(SIM));
  assert.equal(fieldValue(embed, 'PnL realizzato'), '+1,2 SOL');
  assert.equal(fieldValue(embed, 'PnL non realizzato'), '-0,35 SOL');
  assert.equal(embed.footer.text.includes(SIM), true);
});

test('/alerts lists recent alerts', async (t) => {
  const harness = await startHarness();
  t.after(() => harness.close());

  const { edit } = await runCommand(harness, { name: 'alerts' });
  const embed = embedOf(edit);
  assert.equal(embed.title, 'Alert (2)');
  assert.match(embed.description, /Scheduler in ritardo/);
});

test('/report returns the latest report', async (t) => {
  const harness = await startHarness();
  t.after(() => harness.close());

  const { edit } = await runCommand(harness, { name: 'report' });
  const embed = embedOf(edit);
  assert.equal(embed.title, 'Report TRAVIS');
  assert.equal(embed.description, 'Settimana positiva sul paper.');
  assert.match(fieldValue(embed, 'Link'), /https:\/\/travis\.example\.com\/reports\//);
});

test('/report maps 404 to "non ancora disponibile"', async (t) => {
  const harness = await startHarness({ backend: { behaviors: { [PATHS.report]: 'not_found' } } });
  t.after(() => harness.close());

  const { edit } = await runCommand(harness, { name: 'report' });
  assert.equal(embedOf(edit).description, 'Report non ancora disponibile.');
});

test('/wallet inspect renders a read-only wallet view', async (t) => {
  const harness = await startHarness();
  t.after(() => harness.close());

  const { edit } = await runCommand(harness, {
    name: 'wallet',
    subcommand: 'inspect',
    options: { address: WALLET_A },
  });
  const embed = embedOf(edit);
  assert.equal(embed.title, 'Wallet — sola lettura');
  assert.equal(fieldValue(embed, 'Etichetta'), 'principale');
  assert.equal(fieldValue(embed, 'Stato'), 'attivo');
  assert.match(fieldValue(embed, `Paper equity (${SIM})`), /7,5 SOL/);
  assert.match(embed.footer.text, /Nessuna chiave privata/);
  assert.equal(harness.backend.requests.at(-1).path, PATHS.walletA);
});

test('/wallet inspect validates the address before any backend call', async (t) => {
  const harness = await startHarness();
  t.after(() => harness.close());

  const response = await postInteraction(harness, interactionPayload({
    name: 'wallet',
    subcommand: 'inspect',
    options: { address: 'not-a-solana-address' },
  }));
  assert.equal(response.status, 200);
  assert.equal(response.json.type, 4);
  assert.equal(response.json.data.content, 'Indirizzo Solana non valido.');
  assert.equal(harness.backend.requests.length, 0);
});

test('/wallet leaderboard is labelled SIMULATO', async (t) => {
  const harness = await startHarness();
  t.after(() => harness.close());

  const { edit } = await runCommand(harness, { name: 'wallet', subcommand: 'leaderboard' });
  const embed = embedOf(edit);
  assert.match(embed.title, new RegExp(SIM));
  assert.match(embed.description, /30d/);
  assert.match(embed.description, /1\. /);
});

test('/wallet status shows pending requests', async (t) => {
  const harness = await startHarness();
  t.after(() => harness.close());

  const { edit } = await runCommand(harness, {
    name: 'wallet',
    subcommand: 'status',
    options: { address: WALLET_A },
  });
  const embed = embedOf(edit);
  assert.equal(embed.title, 'Stato wallet — sola lettura');
  assert.equal(fieldValue(embed, 'Salute'), 'sì');
  assert.match(fieldValue(embed, 'Richieste in attesa'), /pause/);
});

test('/wallet propose and retire only send requests', async (t) => {
  const harness = await startHarness();
  t.after(() => harness.close());

  const propose = await runCommand(harness, {
    name: 'wallet',
    subcommand: 'propose',
    options: { address: WALLET_A },
  });
  assert.equal(embedOf(propose.edit).title, 'Wallet — proposta');
  assert.match(embedOf(propose.edit).description, /richiesta inviata/);
  assert.match(embedOf(propose.edit).description, /promozione del wallet non è disponibile/);

  const retire = await runCommand(harness, {
    name: 'wallet',
    subcommand: 'retire',
    options: { address: WALLET_A },
  });
  assert.match(embedOf(retire.edit).description, /richiesta inviata/);

  const paths = harness.backend.requests.map((request) => request.path);
  assert.ok(paths.includes(PATHS.walletAPropose));
  assert.ok(paths.includes(PATHS.walletARetire));
});

test('wallet promotion is not implemented and never reaches the backend', async (t) => {
  const harness = await startHarness();
  t.after(() => harness.close());

  const response = await postInteraction(harness, interactionPayload({
    name: 'wallet',
    subcommand: 'promote',
    options: { address: WALLET_A },
  }));
  assert.equal(response.json.type, 4);
  assert.equal(response.json.data.content, 'Sottocomando non valido.');
  assert.equal(harness.backend.requests.length, 0);
});

test('/wallet without a subcommand is refused immediately', async (t) => {
  const harness = await startHarness();
  t.after(() => harness.close());

  const response = await postInteraction(harness, interactionPayload({ name: 'wallet' }));
  assert.equal(response.json.type, 4);
  assert.match(response.json.data.content, /Specifica un sottocomando/);
  assert.equal(harness.backend.requests.length, 0);
});

test('/pause reports "richiesta inviata" and never "fermato"', async (t) => {
  const harness = await startHarness();
  t.after(() => harness.close());

  const { edit } = await runCommand(harness, { name: 'pause' });
  const embed = embedOf(edit);
  assert.equal(embed.title, 'Comando pausa');
  assert.match(embed.description, /richiesta inviata/);
  assert.equal(embed.description.includes('fermato'), false);
  assert.match(embed.description, /Telegram e il backend possono eseguire la stessa azione in modo indipendente/);
  assert.match(fieldValue(embed, 'Approvazione'), /richiesta \(telegram\)/);
});

test('/stop with a pending backend response does not claim "fermato"', async (t) => {
  const harness = await startHarness();
  t.after(() => harness.close());

  const { edit } = await runCommand(harness, { name: 'stop' });
  assert.match(embedOf(edit).description, /richiesta inviata/);
  assert.equal(embedOf(edit).description.includes('fermato'), false);
});

test('/stop says "fermato" only when the backend reports the stopped state', async (t) => {
  const harness = await startHarness();
  t.after(() => harness.close());
  harness.backend.setFixture(PATHS.stop, {
    requestId: 'req_stop_1',
    status: 'acknowledged',
    state: 'stopped',
    approval: { required: true, channel: 'telegram' },
  });

  const { edit } = await runCommand(harness, { name: 'stop' });
  assert.match(embedOf(edit).description, /fermato/);
  assert.equal(fieldValue(embedOf(edit), 'Stato dichiarato'), 'fermo');
});

test('/pause acknowledged but not stopped stays "acknowledged"', async (t) => {
  const harness = await startHarness();
  t.after(() => harness.close());
  harness.backend.setFixture(PATHS.pause, {
    requestId: 'req_pause_1',
    status: 'acknowledged',
    state: 'paused',
  });

  const { edit } = await runCommand(harness, { name: 'pause' });
  assert.match(embedOf(edit).description, /acknowledged/);
  assert.equal(embedOf(edit).description.includes('fermato'), false);
});

test('/resume requires owner confirmation on Telegram', async (t) => {
  const harness = await startHarness();
  t.after(() => harness.close());

  const { edit } = await runCommand(harness, { name: 'resume' });
  const embed = embedOf(edit);
  assert.match(embed.description, /richiesta inviata/);
  assert.match(embed.description, /confermata dal proprietario su Telegram/);
  assert.equal(harness.backend.requests.at(-1).path, PATHS.resume);
  assert.equal(harness.backend.requests.at(-1).method, 'POST');
});

test('a rejected backend request is labelled "fallito"', async (t) => {
  const harness = await startHarness();
  t.after(() => harness.close());
  harness.backend.setFixture(PATHS.pause, {
    requestId: 'req_pause_2',
    status: 'rejected',
    state: 'running',
    message: 'Richiesta rifiutata dal proprietario',
  });

  const { edit } = await runCommand(harness, { name: 'pause' });
  assert.match(embedOf(edit).description, /fallito/);
});

test('backend failures produce a generic message without stack traces', async (t) => {
  const harness = await startHarness({ backend: { behaviors: { [PATHS.systemStatus]: 'server_error' } } });
  t.after(() => harness.close());

  const { edit } = await runCommand(harness, { name: 'status' });
  const embed = embedOf(edit);
  assert.equal(embed.title, 'Operazione non riuscita');
  assert.equal(embed.description, 'Errore interno del backend.');
  assert.equal(JSON.stringify(edit).includes('TravisError'), false);
  assert.equal(JSON.stringify(edit).includes(' at '), false);
  assert.equal(harness.backend.requests.length, 3);
});

test('oversized output is truncated to Discord limits', async (t) => {
  const harness = await startHarness();
  t.after(() => harness.close());
  harness.backend.setFixture(PATHS.alerts, {
    items: [{ severity: 'critical', message: 'x'.repeat(5000), createdAt: '2026-12-07T09:50:00.000Z' }],
  });

  const { edit } = await runCommand(harness, { name: 'alerts' });
  const embed = embedOf(edit);
  const descriptionLength = Array.from(embed.description).length;
  assert.ok(descriptionLength <= 4096, `description length ${descriptionLength}`);
  const total = [embed.title, embed.description, embed.footer?.text, ...(embed.fields ?? []).flatMap((field) => [field.name, field.value])]
    .filter(Boolean)
    .reduce((sum, value) => sum + Array.from(value).length, 0);
  assert.ok(total <= 6000, `total embed length ${total}`);
});

test('mention syntax from the backend is neutralised', async (t) => {
  const harness = await startHarness();
  t.after(() => harness.close());
  harness.backend.setFixture(PATHS.alerts, {
    items: [{ severity: 'warning', message: '@everyone <@123456789012345678> <@&987654321098765432>', createdAt: '2026-12-07T09:50:00.000Z' }],
  });

  const { edit } = await runCommand(harness, { name: 'alerts' });
  const description = embedOf(edit).description;
  assert.equal(description.includes('@everyone'), false);
  assert.equal(description.includes('<@'), false);
  assert.ok(description.includes('@utente'));
  assert.deepEqual(edit.allowed_mentions, { parse: [] });
});

test('masked links and backticks from the backend are neutralised', async (t) => {
  const harness = await startHarness();
  t.after(() => harness.close());
  harness.backend.setFixture(PATHS.alerts, {
    items: [{
      severity: 'warning',
      message: '[clicca qui](https://evil.example) e `codice`',
      createdAt: '2026-12-07T09:50:00.000Z',
    }],
  });

  const { edit } = await runCommand(harness, { name: 'alerts' });
  const description = embedOf(edit).description;
  assert.equal(description.includes('](https://evil.example)'), false);
  assert.ok(description.includes('] (https://evil.example)'));
  assert.equal(description.includes('`'), false);
});

test('logs never contain configured secrets or interaction tokens', async (t) => {
  const harness = await startHarness({ env: { LOG_LEVEL: 'debug' } });
  t.after(() => harness.close());

  await runCommand(harness, { name: 'pause' });
  await postInteraction(harness, interactionPayload({ name: 'wallet', subcommand: 'inspect', options: { address: WALLET_A } }));
  await harness.app.idle();

  const logs = harness.logs.join('\n');
  assert.ok(logs.length > 0);
  assert.equal(logs.includes(harness.config.travis.token), false);
  assert.equal(logs.includes('interaction-token-abc123'), false);
  assert.equal(logs.includes('x-signature-ed25519'), false);
});

test('control POSTs carry a stable idempotency key derived from the interaction', async (t) => {
  const harness = await startHarness();
  t.after(() => harness.close());

  await runCommand(harness, { name: 'pause' });
  await runCommand(harness, { name: 'pause' });

  const pauseRequests = harness.backend.requests.filter((request) => request.path === PATHS.pause);
  assert.equal(pauseRequests.length, 2);
  const firstKey = pauseRequests[0].headers['idempotency-key'];
  const secondKey = pauseRequests[1].headers['idempotency-key'];
  assert.match(firstKey, /^md1-[0-9a-f]{64}$/);
  assert.notEqual(firstKey, secondKey);
  assert.equal(pauseRequests[0].body, JSON.stringify({ source: 'discord-bot' }));
});

test('unknown commands are refused with an ephemeral message', async (t) => {
  const harness = await startHarness();
  t.after(() => harness.close());

  const response = await postInteraction(harness, interactionPayload({ name: 'notacommand' }));
  assert.equal(response.json.type, 4);
  assert.equal(response.json.data.content, 'Comando non riconosciuto.');
  assert.equal(harness.backend.requests.length, 0);
});
