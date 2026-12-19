import { HttpError } from './errors.js';
import { lockAgent } from './order-actions.js';

/** Above this, an agent gets no more cash-on-delivery orders until they deposit what they hold. */
export const CASH_LIMIT = 2500;

/** SQL for the cash an agent holds: what customers paid them at the door, less what they deposited. */
export const cashInHand = (agentId) => `(
  (SELECT coalesce(sum(c.total), 0) FROM orders c WHERE c.agent_id = ${agentId} AND c.payment_method = 'cod' AND c.status = 'delivered')
  - (SELECT coalesce(sum(d.amount), 0) FROM agent_deposits d WHERE d.agent_id = ${agentId}))::int`;

/** Pays in everything the agent holds. Locking the agent means a double tap deposits once. */
export async function depositCash(db, agentId) {
  await lockAgent(db, agentId);
  const { rows: [{ cash }] } = await db.query(`SELECT ${cashInHand('$1::int')} AS cash`, [agentId]);
  if (cash <= 0) throw new HttpError(409, 'You have no cash to deposit.');
  await db.query('INSERT INTO agent_deposits (agent_id, amount) VALUES ($1, $2)', [agentId, cash]);
  return cash;
}
