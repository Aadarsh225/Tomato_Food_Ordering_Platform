CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  name          TEXT NOT NULL,
  email         TEXT NOT NULL,
  phone         TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('customer', 'agent', 'admin')),
  -- New delivery agents stay 'pending' until an admin approves them.
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'pending', 'blocked')),
  is_online     BOOLEAN NOT NULL DEFAULT FALSE,
  vehicle       TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email_key ON users (lower(email));

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS addresses (
  id      SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
  label   TEXT NOT NULL,
  line    TEXT NOT NULL,
  area    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS restaurants (
  id           SERIAL PRIMARY KEY,
  name         TEXT NOT NULL UNIQUE,
  cuisines     TEXT NOT NULL,
  area         TEXT NOT NULL,
  image        TEXT NOT NULL,
  eta_minutes  INTEGER NOT NULL CHECK (eta_minutes > 0),
  cost_for_two INTEGER NOT NULL CHECK (cost_for_two >= 0),
  pure_veg     BOOLEAN NOT NULL DEFAULT FALSE,
  is_open      BOOLEAN NOT NULL DEFAULT TRUE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS menu_items (
  id            SERIAL PRIMARY KEY,
  restaurant_id INTEGER NOT NULL REFERENCES restaurants ON DELETE CASCADE,
  category      TEXT NOT NULL,
  name          TEXT NOT NULL,
  description   TEXT NOT NULL DEFAULT '',
  price         INTEGER NOT NULL CHECK (price > 0),
  image         TEXT,
  is_veg        BOOLEAN NOT NULL,
  is_bestseller BOOLEAN NOT NULL DEFAULT FALSE,
  is_available  BOOLEAN NOT NULL DEFAULT TRUE
);
CREATE INDEX IF NOT EXISTS menu_items_restaurant_idx ON menu_items (restaurant_id);

CREATE TABLE IF NOT EXISTS coupons (
  code         TEXT PRIMARY KEY,
  description  TEXT NOT NULL,
  percent_off  INTEGER NOT NULL CHECK (percent_off BETWEEN 1 AND 100),
  max_discount INTEGER NOT NULL CHECK (max_discount > 0),
  min_order    INTEGER NOT NULL DEFAULT 0,
  is_active    BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS orders (
  id             SERIAL PRIMARY KEY,
  customer_id    INTEGER NOT NULL REFERENCES users,
  restaurant_id  INTEGER NOT NULL REFERENCES restaurants,
  status         TEXT NOT NULL DEFAULT 'placed' CHECK (status IN
                 ('placed', 'confirmed', 'preparing', 'ready', 'picked_up', 'delivered', 'cancelled')),
  agent_id       INTEGER REFERENCES users,
  -- When set, only this agent sees the delivery offer.
  offered_to     INTEGER REFERENCES users,
  address        TEXT NOT NULL,
  area           TEXT NOT NULL,
  note           TEXT NOT NULL DEFAULT '',
  payment_method TEXT NOT NULL CHECK (payment_method IN ('cod', 'online')),
  payment_status TEXT NOT NULL DEFAULT 'pending' CHECK (payment_status IN ('pending', 'paid', 'refunded')),
  subtotal       INTEGER NOT NULL,
  discount       INTEGER NOT NULL DEFAULT 0,
  delivery_fee   INTEGER NOT NULL,
  tax            INTEGER NOT NULL,
  total          INTEGER NOT NULL,
  coupon_code    TEXT,
  agent_earning  INTEGER NOT NULL DEFAULT 0,
  delivery_code  TEXT NOT NULL,
  code_attempts  INTEGER NOT NULL DEFAULT 0,
  cancel_reason  TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  delivered_at   TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS orders_customer_idx ON orders (customer_id);
CREATE INDEX IF NOT EXISTS orders_agent_idx ON orders (agent_id);
CREATE INDEX IF NOT EXISTS orders_status_idx ON orders (status);

-- Name and price are copied so later menu edits do not change past orders.
CREATE TABLE IF NOT EXISTS order_items (
  id           SERIAL PRIMARY KEY,
  order_id     INTEGER NOT NULL REFERENCES orders ON DELETE CASCADE,
  menu_item_id INTEGER REFERENCES menu_items ON DELETE SET NULL,
  name         TEXT NOT NULL,
  price        INTEGER NOT NULL,
  quantity     INTEGER NOT NULL CHECK (quantity > 0),
  is_veg       BOOLEAN NOT NULL
);
CREATE INDEX IF NOT EXISTS order_items_order_idx ON order_items (order_id);

CREATE TABLE IF NOT EXISTS order_events (
  id         SERIAL PRIMARY KEY,
  order_id   INTEGER NOT NULL REFERENCES orders ON DELETE CASCADE,
  status     TEXT NOT NULL,
  message    TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS order_events_order_idx ON order_events (order_id);

CREATE TABLE IF NOT EXISTS order_rejections (
  order_id   INTEGER NOT NULL REFERENCES orders ON DELETE CASCADE,
  agent_id   INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (order_id, agent_id)
);

CREATE TABLE IF NOT EXISTS reviews (
  order_id      INTEGER PRIMARY KEY REFERENCES orders ON DELETE CASCADE,
  restaurant_id INTEGER NOT NULL REFERENCES restaurants ON DELETE CASCADE,
  rating        INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  agent_rating  INTEGER CHECK (agent_rating BETWEEN 1 AND 5),
  comment       TEXT NOT NULL DEFAULT '',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Identifies one checkout attempt, so a retried request cannot create a second order.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS request_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS orders_request_key ON orders (customer_id, request_id);
CREATE INDEX IF NOT EXISTS addresses_user_idx ON addresses (user_id);
CREATE INDEX IF NOT EXISTS reviews_restaurant_idx ON reviews (restaurant_id);

-- Map pins. Rows saved before pins existed have none. An order keeps its own copy, so moving
-- an address later does not move past orders.
ALTER TABLE addresses ADD COLUMN IF NOT EXISTS lat DOUBLE PRECISION, ADD COLUMN IF NOT EXISTS lng DOUBLE PRECISION;
ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS lat DOUBLE PRECISION, ADD COLUMN IF NOT EXISTS lng DOUBLE PRECISION;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS lat DOUBLE PRECISION, ADD COLUMN IF NOT EXISTS lng DOUBLE PRECISION;

-- The road from restaurant to customer, as [[lat, lng], ...], and where the agent is now.
-- The agent's position is removed when the delivery ends or goes to someone else.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS route JSONB;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS agent_lat DOUBLE PRECISION, ADD COLUMN IF NOT EXISTS agent_lng DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS agent_seen_at TIMESTAMPTZ;

-- Where an online agent is, so nearby orders are offered to them first. Removed when they go offline.
ALTER TABLE users ADD COLUMN IF NOT EXISTS lat DOUBLE PRECISION, ADD COLUMN IF NOT EXISTS lng DOUBLE PRECISION;
-- Kilometres from restaurant to customer when ordered. It sets the delivery fee and the agent's pay.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS distance_km DOUBLE PRECISION;
-- Set on automatic offers only; an admin's own offer does not run out.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS offer_expires_at TIMESTAMPTZ;
-- TRUE when the agent did not answer in time. They can still take the order once it is open to everyone.
ALTER TABLE order_rejections ADD COLUMN IF NOT EXISTS missed BOOLEAN NOT NULL DEFAULT FALSE;

-- Restaurants can have one login of their own, created by an admin.
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('customer', 'agent', 'admin', 'restaurant'));
ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS owner_id INTEGER UNIQUE REFERENCES users ON DELETE SET NULL;
-- When the kitchen expects the food to be ready.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS ready_by TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS orders_restaurant_idx ON orders (restaurant_id);

-- Choices for a dish, as [{"name", "price"}, ...]. A size has its own full price and menu_items.price is
-- the smallest one; an add-on costs extra. NULL until the dish is first saved or given sample choices.
ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS sizes JSONB, ADD COLUMN IF NOT EXISTS addons JSONB;
-- What was chosen. The price of an order item already includes it.
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS size TEXT, ADD COLUMN IF NOT EXISTS addons TEXT[] NOT NULL DEFAULT '{}';

CREATE TABLE IF NOT EXISTS favourites (
  user_id       INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
  restaurant_id INTEGER NOT NULL REFERENCES restaurants ON DELETE CASCADE,
  PRIMARY KEY (user_id, restaurant_id)
);

-- Part of the total. All of it goes to the delivery agent, and agent_earning includes it.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS tip INTEGER NOT NULL DEFAULT 0;
-- For orders booked ahead: when the customer wants the food, and when the kitchen can start.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS scheduled_for TIMESTAMPTZ, ADD COLUMN IF NOT EXISTS starts_at TIMESTAMPTZ;

-- FALSE until the people concerned have been told. Events from before notifications existed count as told.
ALTER TABLE order_events ADD COLUMN IF NOT EXISTS notified BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE order_events ALTER COLUMN notified SET DEFAULT FALSE;
CREATE INDEX IF NOT EXISTS order_events_new_idx ON order_events (id) WHERE NOT notified;
-- The agent last told about this order's offer.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS offer_told INTEGER;

-- Chat between a customer and the agent on their order. A new agent does not see the previous one's messages.
CREATE TABLE IF NOT EXISTS messages (
  id         SERIAL PRIMARY KEY,
  order_id   INTEGER NOT NULL REFERENCES orders ON DELETE CASCADE,
  agent_id   INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
  from_agent BOOLEAN NOT NULL,
  text       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  read_at    TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS messages_order_idx ON messages (order_id);

-- Orders paid online. They wait in 'awaiting_payment', unseen by the restaurant, until the payment is confirmed.
ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_status_check;
ALTER TABLE orders ADD CONSTRAINT orders_status_check CHECK (status IN
  ('awaiting_payment', 'placed', 'confirmed', 'preparing', 'ready', 'picked_up', 'delivered', 'cancelled'));
-- 'refund_due' until Razorpay has accepted the refund.
ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_payment_status_check;
ALTER TABLE orders ADD CONSTRAINT orders_payment_status_check CHECK (payment_status IN ('pending', 'paid', 'refund_due', 'refunded'));
-- 'razorpay', 'demo', or 'wallet' when nothing else was left to pay. NULL for cash, and for demo payments made before they had a payment page.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS gateway TEXT, ADD COLUMN IF NOT EXISTS gateway_order_id TEXT, ADD COLUMN IF NOT EXISTS gateway_payment_id TEXT;

-- Links sent by email to choose a new password. Only the hash is stored.
CREATE TABLE IF NOT EXISTS password_resets (
  token_hash TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL
);

-- A coupon for one restaurant only. NULL works everywhere.
ALTER TABLE coupons ADD COLUMN IF NOT EXISTS restaurant_id INTEGER REFERENCES restaurants ON DELETE CASCADE;

-- A hidden review still counts in the rating, but its words, photos and reply are not public.
ALTER TABLE reviews ADD COLUMN IF NOT EXISTS photos TEXT[] NOT NULL DEFAULT '{}', ADD COLUMN IF NOT EXISTS reply TEXT,
  ADD COLUMN IF NOT EXISTS is_hidden BOOLEAN NOT NULL DEFAULT FALSE;
CREATE TABLE IF NOT EXISTS dish_ratings (
  menu_item_id INTEGER NOT NULL REFERENCES menu_items ON DELETE CASCADE,
  order_id     INTEGER NOT NULL REFERENCES reviews ON DELETE CASCADE,
  rating       INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  PRIMARY KEY (menu_item_id, order_id)
);

-- Money in (+) and out (-) of each customer's wallet. The balance is the sum.
CREATE TABLE IF NOT EXISTS wallet_entries (
  id         SERIAL PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
  amount     INTEGER NOT NULL CHECK (amount <> 0),
  kind       TEXT NOT NULL CHECK (kind IN ('added', 'order', 'refund', 'gold', 'welcome', 'invite')),
  order_id   INTEGER REFERENCES orders ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS wallet_entries_user_idx ON wallet_entries (user_id);
CREATE UNIQUE INDEX IF NOT EXISTS wallet_entries_once_idx ON wallet_entries (order_id, kind);
CREATE UNIQUE INDEX IF NOT EXISTS wallet_entries_welcome_idx ON wallet_entries (user_id) WHERE kind = 'welcome';
ALTER TABLE users ADD COLUMN IF NOT EXISTS gold_until TIMESTAMPTZ, ADD COLUMN IF NOT EXISTS invite_code TEXT UNIQUE,
  ADD COLUMN IF NOT EXISTS invited_by INTEGER REFERENCES users ON DELETE SET NULL;
-- orders.total is what is left to pay after wallet_used. gold_saved also counts the delivery fee.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS wallet_used INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS gold_discount INTEGER NOT NULL DEFAULT 0, ADD COLUMN IF NOT EXISTS gold_saved INTEGER NOT NULL DEFAULT 0;

-- A customer's request for help with an order. item_ids are rows of order_items.
CREATE TABLE IF NOT EXISTS support_requests (
  id         SERIAL PRIMARY KEY,
  order_id   INTEGER NOT NULL REFERENCES orders ON DELETE CASCADE,
  problem    TEXT NOT NULL CHECK (problem IN ('missing', 'wrong', 'quality', 'late', 'other')),
  item_ids   INTEGER[] NOT NULL DEFAULT '{}',
  photos     TEXT[] NOT NULL DEFAULT '{}',
  is_open    BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS support_requests_open_idx ON support_requests (order_id) WHERE is_open;
CREATE INDEX IF NOT EXISTS support_requests_order_idx ON support_requests (order_id);
CREATE TABLE IF NOT EXISTS support_messages (
  id         SERIAL PRIMARY KEY,
  request_id INTEGER NOT NULL REFERENCES support_requests ON DELETE CASCADE,
  from_admin BOOLEAN NOT NULL,
  text       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS support_messages_request_idx ON support_messages (request_id);
ALTER TABLE wallet_entries DROP CONSTRAINT IF EXISTS wallet_entries_kind_check;
ALTER TABLE wallet_entries ADD CONSTRAINT wallet_entries_kind_check CHECK (kind IN ('added', 'order', 'refund', 'gold', 'welcome', 'invite', 'support'));

-- Opening hours in India time. The same opening and closing time means open all day; closing earlier than opening runs past midnight.
ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS opens_at TIME NOT NULL DEFAULT '00:00';
ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS closes_at TIME NOT NULL DEFAULT '00:00';
ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS packaging_fee INTEGER NOT NULL DEFAULT 0 CHECK (packaging_fee BETWEEN 0 AND 100);
CREATE OR REPLACE FUNCTION open_at(opens TIME, closes TIME, t TIME) RETURNS BOOLEAN LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN opens = closes THEN TRUE WHEN opens < closes THEN t >= opens AND t < closes ELSE t >= opens OR t < closes END
$$;
-- Charges besides food, delivery, tax and tip, as [{"name": ..., "amount": ...}]. They are part of the total.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS fees JSONB NOT NULL DEFAULT '[]';
-- The late night and rain fees. Like the tip, they go to the delivery agent and are not counted as sales.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS agent_bonus INTEGER NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS settings (
  id          BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
  rain_fee_on BOOLEAN NOT NULL DEFAULT FALSE
);
INSERT INTO settings DEFAULT VALUES ON CONFLICT DO NOTHING;

-- How to find the address, such as a landmark. Each order keeps a copy.
ALTER TABLE addresses ADD COLUMN IF NOT EXISTS directions TEXT NOT NULL DEFAULT '';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS directions TEXT NOT NULL DEFAULT '';
-- Chosen from INSTRUCTIONS in server/orders.js.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS instructions TEXT[] NOT NULL DEFAULT '{}';
-- Set when the food is for someone else. The agent delivers to them; the order is still the customer's.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS recipient_name TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS recipient_phone TEXT;

-- Dining out: a customer asks for a table, the restaurant confirms or declines it.
CREATE TABLE IF NOT EXISTS table_bookings (
  id            SERIAL PRIMARY KEY,
  customer_id   INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
  restaurant_id INTEGER NOT NULL REFERENCES restaurants ON DELETE CASCADE,
  starts_at     TIMESTAMPTZ NOT NULL,
  guests        INTEGER NOT NULL CHECK (guests BETWEEN 1 AND 20),
  note          TEXT NOT NULL DEFAULT '',
  code          TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'confirmed', 'declined', 'cancelled')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS table_bookings_once_idx ON table_bookings (customer_id, restaurant_id, starts_at) WHERE status IN ('requested', 'confirmed');
CREATE INDEX IF NOT EXISTS table_bookings_restaurant_idx ON table_bookings (restaurant_id, starts_at);
CREATE INDEX IF NOT EXISTS table_bookings_customer_idx ON table_bookings (customer_id, starts_at);

-- A customer's foodie profile lists their reviews for anyone to see, unless they hide it.
ALTER TABLE users ADD COLUMN IF NOT EXISTS profile_public BOOLEAN NOT NULL DEFAULT TRUE;

-- Food Rescue: food cancelled after cooking began is offered to nearby customers for a short time.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS rescue_until TIMESTAMPTZ;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS rescue_price INTEGER;
-- On the new order. Unique, so a cancelled order is rescued once.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS rescued_from INTEGER UNIQUE REFERENCES orders;

-- Gift cards are bought with the wallet or a payment, and redeemed once into someone's wallet.
CREATE TABLE IF NOT EXISTS gift_cards (
  id              SERIAL PRIMARY KEY,
  code            TEXT NOT NULL UNIQUE,
  amount          INTEGER NOT NULL CHECK (amount BETWEEN 250 AND 5000),
  sender_id       INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
  recipient_name  TEXT NOT NULL,
  recipient_email TEXT,
  message         TEXT NOT NULL DEFAULT '',
  redeemed_by     INTEGER REFERENCES users ON DELETE SET NULL,
  redeemed_at     TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS gift_cards_sender_idx ON gift_cards (sender_id);
CREATE INDEX IF NOT EXISTS gift_cards_redeemed_idx ON gift_cards (redeemed_by);
ALTER TABLE wallet_entries DROP CONSTRAINT IF EXISTS wallet_entries_kind_check;
ALTER TABLE wallet_entries ADD CONSTRAINT wallet_entries_kind_check CHECK (kind IN ('added', 'order', 'refund', 'gold', 'welcome', 'invite', 'support', 'gift_sent', 'gift'));

-- Restaurant owners apply here. Approving creates the restaurant and the owner's login.
CREATE TABLE IF NOT EXISTS restaurant_applications (
  id            SERIAL PRIMARY KEY,
  -- The restaurant's details, checked as the admin's restaurant form checks them, in insert order.
  details       JSONB NOT NULL,
  owner_name    TEXT NOT NULL,
  email         TEXT NOT NULL,
  phone         TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  reject_reason TEXT,
  restaurant_id INTEGER REFERENCES restaurants ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS restaurant_applications_pending_idx ON restaurant_applications (email) WHERE status = 'pending';

-- Notifications are kept, so people can look back at them. Chat messages are not; the chat keeps those.
CREATE TABLE IF NOT EXISTS notifications (
  id         SERIAL PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
  title      TEXT NOT NULL,
  body       TEXT NOT NULL DEFAULT '',
  url        TEXT NOT NULL DEFAULT '/',
  read_at    TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS notifications_user_idx ON notifications (user_id, id DESC);
-- A tip added after delivery. It goes to the agent like the tip at checkout, and is not part of the order's total.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS tip_after INTEGER NOT NULL DEFAULT 0;
ALTER TABLE wallet_entries DROP CONSTRAINT IF EXISTS wallet_entries_kind_check;
ALTER TABLE wallet_entries ADD CONSTRAINT wallet_entries_kind_check CHECK (kind IN ('added', 'order', 'refund', 'gold', 'welcome', 'invite', 'support', 'gift_sent', 'gift', 'tip'));

-- A restaurant's own deal, taken off automatically. The restaurant pays for it, so it comes off its payout.
ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS deal_kind TEXT CHECK (deal_kind IN ('percent', 'flat', 'free_dish'));
ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS deal_amount INTEGER;
ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS deal_max INTEGER;
ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS deal_min INTEGER NOT NULL DEFAULT 0;
ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS deal_dish_id INTEGER REFERENCES menu_items ON DELETE SET NULL;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS deal_discount INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS deal_text TEXT;

-- A busy kitchen adds minutes to its delivery time for an hour, or stops new orders for half an hour.
ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS busy_minutes INTEGER NOT NULL DEFAULT 0;
ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS busy_until TIMESTAMPTZ;
ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS paused_until TIMESTAMPTZ;

-- A bill paid at the restaurant's table through Tomato, with the dining discount.
CREATE TABLE IF NOT EXISTS dining_bills (
  id            SERIAL PRIMARY KEY,
  customer_id   INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
  restaurant_id INTEGER NOT NULL REFERENCES restaurants ON DELETE CASCADE,
  amount        INTEGER NOT NULL CHECK (amount BETWEEN 100 AND 20000),
  -- The dining discount is the restaurant's; the Gold discount is Tomato's.
  discount      INTEGER NOT NULL,
  gold_discount INTEGER NOT NULL DEFAULT 0,
  paid          INTEGER NOT NULL,
  paid_from     TEXT NOT NULL CHECK (paid_from IN ('wallet', 'demo')),
  request_id    TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (customer_id, request_id)
);
CREATE INDEX IF NOT EXISTS dining_bills_restaurant_idx ON dining_bills (restaurant_id, id DESC);
ALTER TABLE wallet_entries DROP CONSTRAINT IF EXISTS wallet_entries_kind_check;
ALTER TABLE wallet_entries ADD CONSTRAINT wallet_entries_kind_check CHECK (kind IN ('added', 'order', 'refund', 'gold', 'welcome', 'invite', 'support', 'gift_sent', 'gift', 'tip', 'dining'));

-- Paid by Tomato to agents: extra for each delivery in the lunch and dinner rush, and bonuses for daily goals.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS peak_pay INTEGER NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS agent_bonuses (
  agent_id   INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
  day        DATE NOT NULL,
  goal       INTEGER NOT NULL,
  amount     INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (agent_id, day, goal)
);

-- Banners at the top of the customer home page, shown from their first day to their last, in India.
CREATE TABLE IF NOT EXISTS banners (
  id         SERIAL PRIMARY KEY,
  title      TEXT NOT NULL,
  subtitle   TEXT NOT NULL DEFAULT '',
  image      TEXT NOT NULL,
  link       TEXT NOT NULL,
  starts_on  DATE NOT NULL,
  ends_on    DATE NOT NULL CHECK (ends_on >= starts_on),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- What a dish is like (spicy, healthy) and what it contains (nuts, dairy, gluten), and its calories if known.
ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS tags TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS calories INTEGER CHECK (calories BETWEEN 10 AND 3000);

-- A secret link anyone can use to follow an order while it is on its way, without logging in.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS share_token TEXT UNIQUE;

-- Cash an agent collected on cash-on-delivery orders and then paid in to Tomato.
CREATE TABLE IF NOT EXISTS agent_deposits (
  id         SERIAL PRIMARY KEY,
  agent_id   INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
  amount     INTEGER NOT NULL CHECK (amount > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS agent_deposits_agent_idx ON agent_deposits (agent_id);

-- How far a restaurant delivers, in a straight line from its pin.
ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS delivery_km INTEGER NOT NULL DEFAULT 12 CHECK (delivery_km BETWEEN 1 AND 30);

-- A dish the kitchen ran out of after the order came in: waiting for the customer's answer, or removed and refunded.
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS ran_out TEXT CHECK (ran_out IN ('waiting', 'removed'));
ALTER TABLE orders ADD COLUMN IF NOT EXISTS items_refund INTEGER NOT NULL DEFAULT 0;

-- Cash orders this customer refused at the door since an admin last allowed cash. At the limit, they must pay online.
ALTER TABLE users ADD COLUMN IF NOT EXISTS cod_refusals INTEGER NOT NULL DEFAULT 0;

-- Shifts agents book ahead (lunch, evening, dinner, by the day in India). Agents on a booked shift are offered orders first.
CREATE TABLE IF NOT EXISTS agent_shifts (
  agent_id   INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
  day        DATE NOT NULL,
  shift      TEXT NOT NULL CHECK (shift IN ('lunch', 'evening', 'dinner')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (agent_id, day, shift)
);
CREATE INDEX IF NOT EXISTS agent_shifts_day_idx ON agent_shifts (day, shift);

-- The restaurant's food licence (FSSAI, 14 digits) and its latest hygiene inspection, entered by an admin.
ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS fssai_licence TEXT CHECK (fssai_licence ~ '^[0-9]{14}$');
ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS hygiene_rating TEXT CHECK (hygiene_rating IN ('excellent', 'very_good', 'good', 'needs_improvement'));
ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS hygiene_checked_on DATE;

-- One login code per phone number at a time. Only the code's hash is stored.
CREATE TABLE IF NOT EXISTS login_codes (
  phone      TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
  code_hash  TEXT NOT NULL,
  attempts   INTEGER NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL
);

-- Friends add dishes to one order through a shared link. The host checks out and pays.
CREATE TABLE IF NOT EXISTS group_orders (
  id            SERIAL PRIMARY KEY,
  token         TEXT NOT NULL UNIQUE,
  host_id       INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
  restaurant_id INTEGER NOT NULL REFERENCES restaurants ON DELETE CASCADE,
  locked        BOOLEAN NOT NULL DEFAULT false,
  order_id      INTEGER REFERENCES orders ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS group_order_members (
  group_id   INTEGER NOT NULL REFERENCES group_orders ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
  items      JSONB NOT NULL DEFAULT '[]',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (group_id, user_id)
);

-- The city a delivery agent works in. Agents from before there was more than one city work in Bhubaneswar.
ALTER TABLE users ADD COLUMN IF NOT EXISTS city TEXT;
UPDATE users SET city = 'bhubaneswar' WHERE role = 'agent' AND city IS NULL;
-- Set once the sample restaurants for the other cities were added, so deleting them does not bring them back.
ALTER TABLE settings ADD COLUMN IF NOT EXISTS city_samples_added BOOLEAN NOT NULL DEFAULT FALSE;

-- A week's pay sent to a restaurant or a delivery agent, marked by an admin. The amount is kept as it was paid.
CREATE TABLE IF NOT EXISTS payouts (
  kind      TEXT NOT NULL CHECK (kind IN ('restaurant', 'agent')),
  party_id  INTEGER NOT NULL,
  week      DATE NOT NULL CHECK (extract(isodow FROM week) = 1),
  amount    INTEGER NOT NULL CHECK (amount > 0),
  reference TEXT NOT NULL DEFAULT '',
  paid_by   INTEGER REFERENCES users ON DELETE SET NULL,
  paid_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (kind, party_id, week)
);

-- Takeaway: the customer collects the order at the restaurant, so it has no address, delivery fee or agent.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS pickup BOOLEAN NOT NULL DEFAULT FALSE;

-- Day 55: each delivery order promises an arrival time. Much later than that, the customer gets wallet credit.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS promised_by TIMESTAMPTZ;
ALTER TABLE wallet_entries DROP CONSTRAINT IF EXISTS wallet_entries_kind_check;
ALTER TABLE wallet_entries ADD CONSTRAINT wallet_entries_kind_check CHECK (kind IN ('added', 'order', 'refund', 'gold', 'welcome', 'invite', 'support', 'gift_sent', 'gift', 'tip', 'dining', 'late'));

-- Day 56: each person's share of a group order, and when they paid it to the host from their wallet.
ALTER TABLE group_order_members ADD COLUMN IF NOT EXISTS share INTEGER;
ALTER TABLE group_order_members ADD COLUMN IF NOT EXISTS paid_at TIMESTAMPTZ;
ALTER TABLE wallet_entries DROP CONSTRAINT IF EXISTS wallet_entries_kind_check;
ALTER TABLE wallet_entries ADD CONSTRAINT wallet_entries_kind_check CHECK (kind IN ('added', 'order', 'refund', 'gold', 'welcome', 'invite', 'support', 'gift_sent', 'gift', 'tip', 'dining', 'late', 'split_sent', 'split'));

-- Day 57: dishes served only at some times of day, in India time, such as breakfast. The same time twice means all day.
ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS served_from TIME NOT NULL DEFAULT '00:00';
ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS served_until TIME NOT NULL DEFAULT '00:00';

-- Day 59: the customer asked for no cutlery, to cut waste.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS no_cutlery BOOLEAN NOT NULL DEFAULT false;

-- Day 60: how many of a dish the kitchen can make each day. Empty means no limit.
ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS daily_stock INTEGER CHECK (daily_stock BETWEEN 1 AND 10000);
CREATE INDEX IF NOT EXISTS order_items_menu_item_idx ON order_items (menu_item_id);

-- Day 61: when the agent started waiting at the door for a customer who does not answer.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS waiting_since TIMESTAMPTZ;

-- Day 62: every change an admin makes, for checking later who did what.
CREATE TABLE IF NOT EXISTS admin_log (
  id         SERIAL PRIMARY KEY,
  admin_id   INTEGER REFERENCES users ON DELETE SET NULL,
  method     TEXT NOT NULL,
  path       TEXT NOT NULL,
  details    JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS admin_log_created_idx ON admin_log (created_at DESC);

-- Day 63: an admin's second login step. Only hashes are kept: of the token the browser holds, and of the code sent.
CREATE TABLE IF NOT EXISTS admin_login_codes (
  token_hash TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
  code_hash  TEXT NOT NULL,
  attempts   INTEGER NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL
);

-- Day 64: when a customer deleted their account. Their personal details are wiped, and orders stay without them.
ALTER TABLE users ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

-- Day 65: days a restaurant is closed, such as a festival, in India dates.
ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS closed_dates DATE[] NOT NULL DEFAULT '{}';

-- Day 66: support staff, who help with orders, help requests and customers but cannot see money or settings.
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('customer', 'agent', 'admin', 'restaurant', 'support'));

-- Day 67: a restaurant featured at the top of the home page in its city for one week, Monday to Sunday in India.
-- The fee is taken off that week's payout once an admin approves.
CREATE TABLE IF NOT EXISTS sponsorships (
  id            SERIAL PRIMARY KEY,
  restaurant_id INTEGER NOT NULL REFERENCES restaurants ON DELETE CASCADE,
  week          DATE NOT NULL,
  fee           INTEGER NOT NULL CHECK (fee > 0),
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'declined')),
  requested_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_at    TIMESTAMPTZ,
  decided_by    INTEGER REFERENCES users ON DELETE SET NULL,
  UNIQUE (restaurant_id, week)
);
CREATE INDEX IF NOT EXISTS sponsorships_week_idx ON sponsorships (week) WHERE status = 'approved';

-- Day 68: when the customer was reminded to rate a delivered order, so it happens once.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS rating_reminded_at TIMESTAMPTZ;

-- Day 69: an agent asking for help in an emergency. One open alert per agent, until staff mark it handled or the agent says they are safe.
CREATE TABLE IF NOT EXISTS help_alerts (
  id          SERIAL PRIMARY KEY,
  agent_id    INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
  order_id    INTEGER REFERENCES orders ON DELETE SET NULL,
  lat         DOUBLE PRECISION,
  lng         DOUBLE PRECISION,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at   TIMESTAMPTZ,
  closed_by   INTEGER REFERENCES users ON DELETE SET NULL,
  note        TEXT NOT NULL DEFAULT ''
);
CREATE UNIQUE INDEX IF NOT EXISTS help_alerts_open_key ON help_alerts (agent_id) WHERE closed_at IS NULL;

-- Day 70: an agent's driving licence and vehicle registration. The photo is kept apart from public uploads.
-- reminded_for is the expiry date the agent was last reminded about, so each expiry is reminded once.
CREATE TABLE IF NOT EXISTS agent_documents (
  agent_id     INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
  kind         TEXT NOT NULL CHECK (kind IN ('licence', 'vehicle')),
  number       TEXT NOT NULL,
  expires_on   DATE NOT NULL,
  file         TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'declined')),
  note         TEXT NOT NULL DEFAULT '',
  uploaded_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed_at  TIMESTAMPTZ,
  reviewed_by  INTEGER REFERENCES users ON DELETE SET NULL,
  reminded_for DATE,
  PRIMARY KEY (agent_id, kind)
);

-- Day 71: kitchen staff. A restaurant login with restaurant_id set is staff of that restaurant; the owner is restaurants.owner_id.
ALTER TABLE users ADD COLUMN IF NOT EXISTS restaurant_id INTEGER REFERENCES restaurants ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS users_restaurant_idx ON users (restaurant_id) WHERE restaurant_id IS NOT NULL;

-- Day 72: who saw and who tapped a sponsored card, once each per person and week. viewer is 'u:<user id>', or 'v:<random id>' kept by a logged-out browser.
CREATE TABLE IF NOT EXISTS sponsor_events (
  sponsorship_id INTEGER NOT NULL REFERENCES sponsorships ON DELETE CASCADE,
  kind           TEXT NOT NULL CHECK (kind IN ('view', 'tap')),
  viewer         TEXT NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (sponsorship_id, kind, viewer)
);

-- Day 73: how many recent orders the learned time below came from.
ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS learned_from INTEGER;

-- Day 74: what a customer is allergic to, from the dish tags. Dishes with these are flagged for them.
ALTER TABLE users ADD COLUMN IF NOT EXISTS allergies TEXT[] NOT NULL DEFAULT '{}';

-- Day 75: the kitchen's own time, from order placed to picked up, learned from recent orders. Riding time is added per customer's distance.
-- It replaces Day 73's order-to-door time, which mixed in how far away customers lived; that is worked out again within 10 minutes.
ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS learned_kitchen INTEGER;
ALTER TABLE restaurants DROP COLUMN IF EXISTS learned_eta;

-- Day 76: a daily lunch plan. On its weekdays, two hours before lunch, Tomato books the dish for that time and pays from the wallet.
CREATE TABLE IF NOT EXISTS lunch_plans (
  id            SERIAL PRIMARY KEY,
  customer_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id INTEGER NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  menu_item_id  INTEGER NOT NULL REFERENCES menu_items(id) ON DELETE CASCADE,
  quantity      SMALLINT NOT NULL DEFAULT 1 CHECK (quantity BETWEEN 1 AND 5),
  address_id    INTEGER NOT NULL REFERENCES addresses(id) ON DELETE CASCADE,
  weekdays      SMALLINT[] NOT NULL CHECK (cardinality(weekdays) BETWEEN 1 AND 7 AND weekdays <@ ARRAY[1,2,3,4,5,6,7]::SMALLINT[]),
  deliver_at    TIME NOT NULL,
  paused        BOOLEAN NOT NULL DEFAULT FALSE,
  skip_on       DATE,
  last_run_on   DATE,
  last_order_id INTEGER REFERENCES orders(id) ON DELETE SET NULL,
  last_error    TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS lunch_plans_customer ON lunch_plans (customer_id);

-- Day 77: who in the kitchen did what: accepting, rejecting and readying orders, sold-out switches, busy and pause. The owner reads it.
CREATE TABLE IF NOT EXISTS kitchen_activity (
  id            SERIAL PRIMARY KEY,
  restaurant_id INTEGER NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  action        TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS kitchen_activity_restaurant ON kitchen_activity (restaurant_id, id);

-- Day 78: how the emergency alert reached staff away from Tomato: text message, email, or neither.
ALTER TABLE help_alerts ADD COLUMN IF NOT EXISTS sent_outside TEXT;

-- Day 79: a combo is a dish made of 2 to 4 of the restaurant's other dishes, in this order, at one lower price.
ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS combo_of INTEGER[] CHECK (cardinality(combo_of) BETWEEN 2 AND 4);

-- Day 83: when an admin last cleared a customer's refund flag. Refunds and complaints are counted from then.
ALTER TABLE users ADD COLUMN IF NOT EXISTS risk_cleared_at TIMESTAMPTZ;

-- Day 84: a short note for the kitchen on one ordered dish, such as "less spicy".
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS note TEXT;

-- Day 85: the photo an agent takes of food left at the door.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS door_photo TEXT;

-- Day 86: the restaurant's answer to a complaint about its dishes, which support reads before refunding.
ALTER TABLE support_requests ADD COLUMN IF NOT EXISTS kitchen_answer TEXT;
ALTER TABLE support_requests ADD COLUMN IF NOT EXISTS kitchen_disputes BOOLEAN;
ALTER TABLE support_requests ADD COLUMN IF NOT EXISTS kitchen_answered_at TIMESTAMPTZ;

-- Day 89: cash an agent still held, kept back from their weekly payout and counted as deposited.
ALTER TABLE payouts ADD COLUMN IF NOT EXISTS cash_kept INTEGER NOT NULL DEFAULT 0;
ALTER TABLE agent_deposits ADD COLUMN IF NOT EXISTS payout_week DATE;

-- Day 90: a customer asks to be told once a closed restaurant takes orders again.
CREATE TABLE IF NOT EXISTS open_alerts (
  user_id       INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
  restaurant_id INTEGER NOT NULL REFERENCES restaurants ON DELETE CASCADE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, restaurant_id)
);

-- Day 91: egg dishes, marked apart from veg and non-veg as is usual in India. An egg dish is not veg.
ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS is_egg BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS is_egg BOOLEAN NOT NULL DEFAULT FALSE;

-- An admin's note on a restaurant warning, which hides that warning for 30 days.
CREATE TABLE IF NOT EXISTS restaurant_warning_dismissals (
  id            SERIAL PRIMARY KEY,
  restaurant_id INTEGER NOT NULL REFERENCES restaurants ON DELETE CASCADE,
  kind          TEXT NOT NULL CHECK (kind IN ('rejected', 'ran_out', 'complaints')),
  note          TEXT NOT NULL,
  dismissed_by  INTEGER REFERENCES users ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS restaurant_warning_dismissals_idx ON restaurant_warning_dismissals (restaurant_id, created_at);

-- Two orders on one trip: the order delivered just before this one, by the same agent.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS trip_after INTEGER REFERENCES orders ON DELETE SET NULL;
-- How much longer the second order on a trip rides because of the stop before it, in km.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS trip_extra_km REAL;

-- Today's special: one dish a restaurant shows first on its menu, for the India day it was chosen.
ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS special_item_id INTEGER REFERENCES menu_items ON DELETE SET NULL;
ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS special_on DATE;

-- Each change to a dish's price, for admins.
CREATE TABLE IF NOT EXISTS price_changes (
  id            SERIAL PRIMARY KEY,
  menu_item_id  INTEGER NOT NULL REFERENCES menu_items ON DELETE CASCADE,
  restaurant_id INTEGER NOT NULL REFERENCES restaurants ON DELETE CASCADE,
  old_price     INTEGER NOT NULL,
  new_price     INTEGER NOT NULL,
  changed_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS price_changes_restaurant_idx ON price_changes (restaurant_id, changed_at DESC);

-- An online agent on a short break is offered no orders until this time.
ALTER TABLE users ADD COLUMN IF NOT EXISTS break_until TIMESTAMPTZ;

-- Replies a restaurant owner keeps for answering reviews. {name} stands for the customer's first name.
CREATE TABLE IF NOT EXISTS reply_templates (
  id            SERIAL PRIMARY KEY,
  restaurant_id INTEGER NOT NULL REFERENCES restaurants ON DELETE CASCADE,
  text          TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS reply_templates_restaurant_idx ON reply_templates (restaurant_id);

-- Dishes a customer saved, to add to the cart again in one tap.
CREATE TABLE IF NOT EXISTS favourite_dishes (
  user_id      INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
  menu_item_id INTEGER NOT NULL REFERENCES menu_items ON DELETE CASCADE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, menu_item_id)
);

-- A deal can run only in a restaurant's quiet hours, in India time. Both NULL means all day.
ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS deal_from TIME;
ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS deal_until TIME;

-- The last India day admins were told about, so each day's summary goes out once.
ALTER TABLE settings ADD COLUMN IF NOT EXISTS day_summary_for DATE NOT NULL DEFAULT ((now() AT TIME ZONE 'Asia/Kolkata')::date - 1);

-- Messages an admin sends to every active delivery agent or every restaurant login, through the notification bell.
CREATE TABLE IF NOT EXISTS announcements (
  id         SERIAL PRIMARY KEY,
  audience   TEXT NOT NULL CHECK (audience IN ('agents', 'restaurants')),
  title      TEXT NOT NULL,
  body       TEXT NOT NULL DEFAULT '',
  recipients INTEGER NOT NULL,
  sent_by    INTEGER REFERENCES users ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Deliveries in a whole city stopped for a while by an admin, such as for heavy rain. Over once `until` has passed.
CREATE TABLE IF NOT EXISTS city_pauses (
  city       TEXT PRIMARY KEY,
  reason     TEXT NOT NULL,
  until      TIMESTAMPTZ NOT NULL,
  paused_by  INTEGER REFERENCES users ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- A restaurant's stamp card: every `stamp_every`th order from the same customer gets `stamp_reward` rupees off, paid by the restaurant.
ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS stamp_every INTEGER CHECK (stamp_every BETWEEN 3 AND 10),
  ADD COLUMN IF NOT EXISTS stamp_reward INTEGER CHECK (stamp_reward BETWEEN 20 AND 500);

-- An owner's request to hide one review, and the admin's answer: hidden or kept.
CREATE TABLE IF NOT EXISTS review_reports (
  order_id      INTEGER PRIMARY KEY REFERENCES reviews ON DELETE CASCADE,
  restaurant_id INTEGER NOT NULL REFERENCES restaurants ON DELETE CASCADE,
  reason        TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'hidden', 'kept')),
  decided_by    INTEGER REFERENCES users ON DELETE SET NULL,
  decided_at    TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Restaurants a customer chose to hide from their home page.
CREATE TABLE IF NOT EXISTS hidden_restaurants (
  user_id       INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
  restaurant_id INTEGER NOT NULL REFERENCES restaurants ON DELETE CASCADE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, restaurant_id)
);

-- Who closed a help request and when, and the customer's rating of the help they got, given within a week of closing.
ALTER TABLE support_requests ADD COLUMN IF NOT EXISTS closed_by INTEGER REFERENCES users ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS closed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS help_rating INTEGER CHECK (help_rating BETWEEN 1 AND 5),
  ADD COLUMN IF NOT EXISTS help_comment TEXT,
  ADD COLUMN IF NOT EXISTS rated_at TIMESTAMPTZ;

-- When the delivery agent said they were at the restaurant, so the kitchen knows they are waiting and slow handovers show up.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS agent_arrived_at TIMESTAMPTZ;
ALTER TABLE restaurant_warning_dismissals DROP CONSTRAINT IF EXISTS restaurant_warning_dismissals_kind_check;
ALTER TABLE restaurant_warning_dismissals ADD CONSTRAINT restaurant_warning_dismissals_kind_check CHECK (kind IN ('rejected', 'ran_out', 'complaints', 'agents_waited'));

-- Short notes a restaurant sends a customer about an order on its way, such as a swapped drink.
CREATE TABLE IF NOT EXISTS kitchen_notes (
  id         SERIAL PRIMARY KEY,
  order_id   INTEGER NOT NULL REFERENCES orders ON DELETE CASCADE,
  text       TEXT NOT NULL,
  sent_by    INTEGER REFERENCES users ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS kitchen_notes_order_idx ON kitchen_notes (order_id);

-- A gift card that gives Tomato Gold for this many days, instead of wallet money. Its amount is what the sender paid.
ALTER TABLE gift_cards ADD COLUMN IF NOT EXISTS gold_days INTEGER;
ALTER TABLE gift_cards DROP CONSTRAINT IF EXISTS gift_cards_amount_check;
ALTER TABLE gift_cards ADD CONSTRAINT gift_cards_amount_check CHECK ((amount BETWEEN 250 AND 5000) OR (gold_days IS NOT NULL AND amount > 0));

-- Spice level: on a dish that allows it, the customer chooses mild, medium or hot. Null means as the kitchen makes it.
ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS spice_levels BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS spice TEXT CHECK (spice IN ('Mild', 'Medium', 'Hot'));

-- Wrong map pin: the agent says the customer's pin is in the wrong place. The saved address keeps the warning until its pin moves.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS pin_reported_at TIMESTAMPTZ;
ALTER TABLE addresses ADD COLUMN IF NOT EXISTS pin_reported_at TIMESTAMPTZ;

-- Monthly food budget: what the customer means to spend on Tomato each month, in India time. Null means none.
ALTER TABLE users ADD COLUMN IF NOT EXISTS monthly_budget INTEGER CHECK (monthly_budget BETWEEN 500 AND 100000);

-- Agent compliments: with a 4 or 5 star delivery rating, the customer can say what went well.
ALTER TABLE reviews ADD COLUMN IF NOT EXISTS agent_compliments TEXT[] NOT NULL DEFAULT '{}';

-- Notes about a customer, for admins and support only. The customer never sees them; they go when the account is deleted.
CREATE TABLE IF NOT EXISTS customer_notes (
  id          SERIAL PRIMARY KEY,
  customer_id INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
  author_id   INTEGER REFERENCES users ON DELETE SET NULL,
  text        TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS customer_notes_customer_idx ON customer_notes (customer_id, id);

-- Restaurant FAQs: up to 8 questions and answers the owner writes, as [{"q", "a"}, ...], shown on the restaurant page.
ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS faqs JSONB NOT NULL DEFAULT '[]';

-- Minimum order: the smallest food total a restaurant delivers, set by its owner. Takeaway has none. Null means none.
ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS min_order INTEGER CHECK (min_order BETWEEN 50 AND 1000);

-- Pickup rating: after picking up, the agent rates how ready and well packed the order was, from 1 to 5, with problems for low ratings.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS pickup_rating SMALLINT CHECK (pickup_rating BETWEEN 1 AND 5);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS pickup_problems TEXT[] NOT NULL DEFAULT '{}';

-- Customer dish photos: a review photo the customer says shows a dish from the order, shown with that dish on the menu.
CREATE TABLE IF NOT EXISTS dish_photos (
  order_id     INTEGER NOT NULL REFERENCES reviews ON DELETE CASCADE,
  photo        TEXT NOT NULL,
  menu_item_id INTEGER NOT NULL REFERENCES menu_items ON DELETE CASCADE,
  PRIMARY KEY (order_id, photo)
);
CREATE INDEX IF NOT EXISTS dish_photos_item ON dish_photos (menu_item_id);

-- Back-in-stock alerts: a customer asks to be told when a sold-out dish can be ordered again. Each is used once.
CREATE TABLE IF NOT EXISTS dish_alerts (
  user_id      INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
  menu_item_id INTEGER NOT NULL REFERENCES menu_items ON DELETE CASCADE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, menu_item_id)
);
CREATE INDEX IF NOT EXISTS dish_alerts_item ON dish_alerts (menu_item_id);

-- Auto-accept: the owner lets every order be accepted at once, cooked in this many minutes. Null means the kitchen accepts each one.
ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS auto_accept_minutes INTEGER CHECK (auto_accept_minutes BETWEEN 5 AND 90);

-- Why a customer cancelled, if they said: changed_mind, mistake, too_long or wrong_details.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS cancel_why TEXT CHECK (cancel_why IN ('changed_mind', 'mistake', 'too_long', 'wrong_details'));

-- "We miss you" coupons: who an admin sent each coupon to, so nobody gets the same one twice.
CREATE TABLE IF NOT EXISTS coupon_sends (
  code    TEXT NOT NULL REFERENCES coupons ON DELETE CASCADE ON UPDATE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (code, user_id)
);

-- A customer can change their food stars and words for a day after rating. This says when they last did.
ALTER TABLE reviews ADD COLUMN IF NOT EXISTS edited_at TIMESTAMPTZ;

-- A dish sold out for a while: it can be ordered again by itself at this time. Null means until someone changes it.
ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS back_at TIMESTAMPTZ;
