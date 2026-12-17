// A wallet is a list of amounts in and out. The balance is always their sum, so the two cannot disagree.

/** Spend only after this, so two requests cannot use the same money. */
export async function lockCustomer(db, id) {
  const { rows } = await db.query('SELECT id, gold_until FROM users WHERE id = $1 FOR NO KEY UPDATE', [id]);
  return rows[0];
}

export async function walletBalance(db, userId) {
  const { rows } = await db.query('SELECT coalesce(sum(amount), 0)::int AS balance FROM wallet_entries WHERE user_id = $1', [userId]);
  return rows[0].balance;
}

/** Returns false when this entry was already made, as each kind is allowed once per order. */
export async function addEntry(db, userId, amount, kind, orderId = null) {
  const { rowCount } = await db.query(
    'INSERT INTO wallet_entries (user_id, amount, kind, order_id) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING',
    [userId, amount, kind, orderId],
  );
  return rowCount > 0;
}

export const INVITE_REWARD = 50;

/** Rewards an invited customer and whoever invited them, once the customer's first order is delivered. */
export async function rewardInvite(db, orderId) {
  const { rows: [customer] } = await db.query('SELECT u.id, u.invited_by FROM orders o JOIN users u ON u.id = o.customer_id WHERE o.id = $1', [orderId]);
  if (!customer.invited_by || !await addEntry(db, customer.id, INVITE_REWARD, 'welcome', orderId)) return;
  await addEntry(db, customer.invited_by, INVITE_REWARD, 'invite', orderId);
}
