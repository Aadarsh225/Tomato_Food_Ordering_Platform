import { Router } from 'express';
import { cashInHand } from './cash.js';
import { query, transaction } from './db.js';
import { HttpError } from './errors.js';
import { isId, text } from './input.js';
import { notifyUser } from './live.js';
import { REPORTS } from './admin-reports.js';

// Weeks run Monday to Sunday in India, as on the payout and earnings pages. Only finished weeks can be paid.
const WEEKS = 8;
const lastMondays = async () => (await query(
  `SELECT to_char(date_trunc('week', now() AT TIME ZONE 'Asia/Kolkata')::date - 7 * n, 'YYYY-MM-DD') AS week FROM generate_series(1, $1) n`, [WEEKS],
)).rows.map((r) => r.week);
const sunday = (monday) => new Date(Date.parse(`${monday}T00:00:00Z`) + 6 * 86_400_000).toISOString().slice(0, 10);
const weekText = (monday) => new Date(`${monday}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });

/** What each restaurant and agent earned in one week, from the same sums as the reports. */
async function owed(monday) {
  const run = async ({ sql, map }) => (await query(sql, [monday, sunday(monday)])).rows.map(map);
  const [restaurants, agents] = await Promise.all([run(REPORTS.payouts), run(REPORTS.agents)]);
  return {
    restaurant: restaurants.map((r) => ({ id: r.id, name: r.restaurant, count: r.orders, amount: r.payout })),
    agent: agents.map((a) => ({ id: a.id, name: a.agent, count: a.deliveries, amount: a.total })),
  };
}

export const adminPayoutRoutes = Router();

adminPayoutRoutes.get('/', async (req, res) => {
  const weeks = await lastMondays();
  const week = weeks.includes(req.query.week) ? req.query.week : weeks[0];
  const [list, { rows: paid }] = await Promise.all([
    owed(week),
    query("SELECT kind, party_id, amount, cash_kept, reference, paid_at FROM payouts WHERE week = $1", [week]),
  ]);
  const withPaid = (kind) => list[kind].filter((p) => p.amount > 0 || paid.some((x) => x.kind === kind && x.party_id === p.id))
    .map((p) => ({ ...p, paid: paid.find((x) => x.kind === kind && x.party_id === p.id) ?? null }));
  // What each unpaid agent would get now, after the cash they hold comes off.
  const agents = withPaid('agent');
  const { rows: held } = await query(`SELECT u.id, ${cashInHand('u.id')} AS cash FROM users u WHERE u.id = ANY($1::int[])`, [agents.map((a) => a.id)]);
  for (const agent of agents) {
    agent.cash = Math.max(0, held.find((h) => h.id === agent.id)?.cash ?? 0);
    agent.to_send = agent.amount - Math.min(agent.cash, agent.amount);
  }
  res.json({ week, weeks, restaurants: withPaid('restaurant'), agents });
});

/** The amount is worked out here, never taken from the request. */
adminPayoutRoutes.post('/', async (req, res) => {
  const { kind, id, week } = req.body ?? {};
  const reference = text(req.body?.reference);
  if (!['restaurant', 'agent'].includes(kind) || !isId(id)) throw new HttpError(400, 'Choose a restaurant or agent.');
  if (!(await lastMondays()).includes(week)) throw new HttpError(400, `Choose one of the last ${WEEKS} finished weeks.`);
  if (reference.length > 80) throw new HttpError(400, 'Keep the payment reference under 80 characters.');
  const party = (await owed(week))[kind].find((p) => p.id === Number(id));
  if (!party) throw new HttpError(404, 'Not found.');
  if (party.amount <= 0) throw new HttpError(409, 'Nothing is owed for this week.');
  // An agent's earnings first cover the customers' cash they still hold, which then counts as deposited. Locking the
  // agent means a deposit at the same moment cannot be counted twice.
  const kept = await transaction(async (db) => {
    let cashKept = 0;
    if (kind === 'agent') {
      await db.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [party.id]);
      const { rows: [{ cash }] } = await db.query(`SELECT ${cashInHand('$1::int')} AS cash`, [party.id]);
      cashKept = Math.max(0, Math.min(cash, party.amount));
    }
    const { rowCount } = await db.query(
      'INSERT INTO payouts (kind, party_id, week, amount, cash_kept, reference, paid_by) VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT DO NOTHING',
      [kind, party.id, week, party.amount, cashKept, reference, req.user.id],
    );
    if (!rowCount) throw new HttpError(409, 'This week is already marked paid.');
    if (cashKept) await db.query('INSERT INTO agent_deposits (agent_id, amount, payout_week) VALUES ($1, $2, $3)', [party.id, cashKept, week]);
    return cashKept;
  });
  const sent = party.amount - kept;
  const { rows: [to] } = kind === 'agent' ? { rows: [{ user_id: party.id }] } : await query('SELECT owner_id AS user_id FROM restaurants WHERE id = $1', [party.id]);
  if (to?.user_id) {
    notifyUser(to.user_id, {
      title: `Tomato paid you ₹${sent.toLocaleString('en-IN')}`,
      body: `For the week from ${weekText(week)}${kept ? `. ₹${kept.toLocaleString('en-IN')} of your ₹${party.amount.toLocaleString('en-IN')} covered the customers' cash you held, which now counts as deposited` : ''}${reference ? `. Reference ${reference}` : ''}.`,
      url: kind === 'agent' ? '/agent/earnings' : '/kitchen/payouts',
    });
  }
  res.status(201).json({ amount: party.amount, cash_kept: kept, sent });
});
