import { COLORS } from '../discord/responses.js';
import {
  NA,
  SIM,
  dateTime,
  embed,
  field,
  fraction,
  integerText,
  money,
  percentValue,
} from '../util/format.js';

export default {
  definition: {
    name: 'paper',
    description: 'Riepilogo paper trading SIMULATO',
    type: 1,
    dm_permission: false,
    options: [],
  },
  prepare() {
    return {};
  },
  async execute(_prepared, { travis, interactionId }) {
    const summary = await travis.getPaperSummary({ interactionId });
    const description = summary.simulated === false
      ? '**SIMULATO** — attenzione: il backend non dichiara `simulated: true`. Trattare i dati come non verificati.'
      : `**${SIM}** — nessun capitale reale.`;
    const fields = [
      field(`Equity paper (${SIM})`, money(summary.equitySol), true),
      field('Cash', money(summary.cashSol), true),
      field('PnL realizzato', money(summary.realizedSol, { signed: true }), true),
      field('PnL non realizzato', money(summary.unrealizedSol, { signed: true }), true),
      field('Posizioni aperte', integerText(summary.openPositions), true),
      field('Trade chiusi', integerText(summary.closedTrades), true),
      field('Win rate', fraction(summary.winRate), true),
      field('Max drawdown', percentValue(summary.maxDrawdownPct), true),
      field('Aggiornato', summary.updatedAt ? dateTime(summary.updatedAt) : NA, true),
    ];

    return {
      embeds: [embed({
        title: `Paper trading — ${SIM}`,
        description,
        color: summary.simulated === false ? COLORS.warn : COLORS.simulated,
        fields,
        footer: `${SIM} — nessun capitale reale`,
      })],
    };
  },
};
