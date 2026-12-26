import { query } from './db.js';

// Apart from payouts.js, which needs the reports, so the kitchen and earnings pages can read it without an import loop.
/** The paid weeks of one restaurant or agent, by Monday. */
export async function paidWeeks(kind, partyId) {
  const { rows } = await query(
    "SELECT to_char(week, 'YYYY-MM-DD') AS week, amount, cash_kept, reference, paid_at FROM payouts WHERE kind = $1 AND party_id = $2", [kind, partyId],
  );
  return Object.fromEntries(rows.map(({ week, ...paid }) => [week, paid]));
}
