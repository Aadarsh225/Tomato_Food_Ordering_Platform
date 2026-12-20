/** Extra for each delivery finished in the lunch or dinner rush, by the hour in India. PEAK_PAY=0 in .env turns it off; the tests do. */
export const PEAK = { amount: Number(process.env.PEAK_PAY ?? 15), hours: [[12, 15], [19, 22]] };
/** Daily goals. Each bonus is paid once a day, on top of the ones before it. */
export const GOALS = [{ deliveries: 5, bonus: 50 }, { deliveries: 10, bonus: 100 }];

const INDIA_MINUTES = 330;
export const indiaHour = (date) => (((date.getTime() / 60_000 + INDIA_MINUTES) % 1440) + 1440) % 1440 / 60;
export const peakPay = (date, amount = PEAK.amount) => (peakUntil(date) === null ? 0 : amount);
/** The end of the rush now going on, as an hour in India, or null. */
export const peakUntil = (date) => PEAK.hours.find(([from, to]) => indiaHour(date) >= from && indiaHour(date) < to)?.[1] ?? null;

const TODAY = "(delivered_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date";

/** Pays rush-hour money and any daily goal just reached, as an order is delivered. Returns notes for the agent, to send after saving. */
export async function payIncentives(db, orderId) {
  const { rows: [order] } = await db.query('SELECT agent_id, delivered_at FROM orders WHERE id = $1', [orderId]);
  const notes = [];
  if (!order?.agent_id) return { agentId: null, notes };
  const peak = peakPay(order.delivered_at);
  if (peak) await db.query('UPDATE orders SET peak_pay = $1, agent_earning = agent_earning + $1 WHERE id = $2', [peak, orderId]);
  const { rows: [{ done }] } = await db.query(`SELECT count(*)::int AS done FROM orders WHERE agent_id = $1 AND status = 'delivered' AND ${TODAY}`, [order.agent_id]);
  for (const goal of GOALS.filter((g) => done >= g.deliveries)) {
    const { rowCount } = await db.query(
      "INSERT INTO agent_bonuses (agent_id, day, goal, amount) VALUES ($1, (now() AT TIME ZONE 'Asia/Kolkata')::date, $2, $3) ON CONFLICT DO NOTHING",
      [order.agent_id, goal.deliveries, goal.bonus],
    );
    if (rowCount) notes.push({ title: `Goal reached: ₹${goal.bonus} bonus`, body: `You finished ${goal.deliveries} deliveries today.`, url: '/agent/earnings' });
  }
  return { agentId: order.agent_id, notes };
}

/** Today's goals and the rush, for the agent's home page. */
export async function todaysIncentives(db, agentId, now = new Date()) {
  const { rows: [{ done }] } = await db.query(`SELECT count(*)::int AS done FROM orders WHERE agent_id = $1 AND status = 'delivered' AND ${TODAY}`, [agentId]);
  return {
    done, goals: GOALS.map((g) => ({ ...g, reached: done >= g.deliveries })),
    peak: { amount: PEAK.amount, hours: PEAK.hours, until: peakUntil(now) },
  };
}
