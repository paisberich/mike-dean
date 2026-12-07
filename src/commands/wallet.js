import { COLORS } from '../discord/responses.js';
import { buildControlEmbed } from '../util/control.js';
import { UserInputError } from '../util/errors.js';
import {
  NA,
  SIM,
  dateTime,
  embed,
  field,
  fmtNumber,
  fraction,
  integerText,
  money,
  stateLabel,
} from '../util/format.js';
import { normalizeAddress, shortAddress } from '../util/solana.js';

const SUBCOMMANDS = Object.freeze({
  inspect: 'Ispeziona un wallet (sola lettura)',
  leaderboard: 'Classifica wallet (SIMULATO)',
  status: 'Stato operativo di un wallet (sola lettura)',
  propose: 'Propone un wallet al backend (richiesta)',
  pause: 'Chiede la pausa di un wallet (richiesta)',
  retire: 'Chiede il ritiro di un wallet (richiesta)',
});

const ADDRESS_OPTION = Object.freeze({
  type: 3,
  name: 'address',
  description: 'Indirizzo Solana (base58, 32-44 caratteri)',
  required: true,
  min_length: 32,
  max_length: 44,
});

const ADDRESS_SUBCOMMANDS = new Set(['inspect', 'status', 'propose', 'pause', 'retire']);

/** @param {string} address */
function codeAddress(address) {
  return `\`${shortAddress(address)}\``;
}

/** @param {any} wallet @param {string} requestedAddress validated address from the user */
function inspectEmbed(wallet, requestedAddress) {
  return embed({
    title: 'Wallet — sola lettura',
    description: codeAddress(requestedAddress),
    color: COLORS.neutral,
    fields: [
      field('Etichetta', wallet.label ?? NA, true),
      field('Stato', stateLabel(wallet.state), true),
      field(`Paper equity (${SIM})`, money(wallet.paperEquitySol), true),
      field('Peso', wallet.weight == null ? NA : fraction(wallet.weight), true),
      field('Richieste in attesa', integerText(wallet.pendingRequests), true),
      field('Ultima attività', wallet.lastActivityAt ? dateTime(wallet.lastActivityAt) : NA, true),
    ],
    footer: 'Nessuna chiave privata · nessuna firma · sola lettura',
  });
}

export default {
  definition: {
    name: 'wallet',
    description: 'Wallet: ispeziona, classifica, proponi, metti in pausa o ritira',
    type: 1,
    dm_permission: false,
    options: Object.entries(SUBCOMMANDS).map(([name, description]) => ({
      type: 1,
      name,
      description,
      options: ADDRESS_SUBCOMMANDS.has(name) ? [{ ...ADDRESS_OPTION }] : [],
    })),
  },

  /** @param {{ name: string, subcommand: string | null, options: Record<string, string | number | boolean> }} parsed */
  prepare(parsed) {
    const sub = parsed.subcommand;
    if (!sub) {
      throw new UserInputError('Specifica un sottocomando: inspect, leaderboard, status, propose, pause, retire.');
    }
    if (!Object.hasOwn(SUBCOMMANDS, sub)) {
      throw new UserInputError('Sottocomando non valido.');
    }
    if (sub === 'leaderboard') return { sub };
    const address = normalizeAddress(parsed.options.address);
    if (!address) throw new UserInputError('Indirizzo Solana non valido.');
    return { sub, address };
  },

  /** @param {{ sub: string, address?: string }} prepared @param {any} deps */
  async execute(prepared, { travis, interactionId }) {
    const ctx = { interactionId };

    if (prepared.sub === 'leaderboard') {
      const board = await travis.getLeaderboard(ctx);
      if (board.items.length === 0) {
        return {
          embeds: [embed({
            title: `Leaderboard — ${SIM}`,
            description: 'Nessun wallet in classifica.',
            color: COLORS.simulated,
            footer: `${SIM} — nessun capitale reale`,
          })],
        };
      }
      const lines = board.items.slice(0, 10).map((entry) => {
        const who = entry.address ? codeAddress(entry.address) : (entry.label ?? NA);
        const score = entry.score == null ? NA : fmtNumber(entry.score, 3);
        const pnl = money(entry.pnlSol, { signed: true });
        return `${entry.rank}. ${who} — score ${score} · PnL ${pnl}`;
      });
      return {
        embeds: [embed({
          title: `Leaderboard — ${SIM}`,
          description: [`Periodo: ${board.window ?? NA}`, ...lines].join('\n'),
          color: COLORS.simulated,
          footer: `${SIM} — nessun capitale reale`,
        })],
      };
    }

    if (prepared.sub === 'inspect') {
      const wallet = await travis.getWallet(ctx, prepared.address);
      return { embeds: [inspectEmbed(wallet, prepared.address)] };
    }

    if (prepared.sub === 'status') {
      const status = await travis.getWalletStatus(ctx, prepared.address);
      const requests = status.pendingRequests;
      const requestsText = requests.length === 0
        ? 'nessuna'
        : requests.slice(0, 5).map((request) => {
            const parts = [request.type ?? NA];
            if (request.status) parts.push(request.status);
            if (request.requestedAt) parts.push(dateTime(request.requestedAt));
            return `• ${parts.join(' · ')}`;
          }).join('\n');
      return {
        embeds: [embed({
          title: 'Stato wallet — sola lettura',
          description: codeAddress(prepared.address),
          color: status.healthy === false ? COLORS.danger : COLORS.neutral,
          fields: [
            field('Stato', stateLabel(status.state), true),
            field('Salute', status.healthy == null ? NA : status.healthy ? 'sì' : 'no', true),
            field('Ultimo controllo', status.lastCheckAt ? dateTime(status.lastCheckAt) : NA, true),
            field('Richieste in attesa', requestsText, false),
          ],
          footer: 'Sola lettura',
        })],
      };
    }

    if (prepared.sub === 'propose') {
      const response = await travis.proposeWallet(ctx, prepared.address);
      return {
        embeds: [buildControlEmbed({
          title: 'Wallet — proposta',
          kind: 'propose',
          response,
        })],
      };
    }

    if (prepared.sub === 'pause') {
      const response = await travis.requestWalletPause(ctx, prepared.address);
      return {
        embeds: [buildControlEmbed({
          title: 'Wallet — pausa richiesta',
          kind: 'wallet-pause',
          response,
        })],
      };
    }

    const response = await travis.requestWalletRetire(ctx, prepared.address);
    return {
      embeds: [buildControlEmbed({
        title: 'Wallet — ritiro richiesto',
        kind: 'wallet-retire',
        response,
      })],
    };
  },
};
