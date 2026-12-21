import { query, transaction } from './db.js';

// Sample data: these restaurants are fictional.
// Item format: [category, name, description, price, image, isVeg, isBestseller]
const restaurants = [
  {
    name: 'Dum & Degchi', cuisines: 'Biryani, Mughlai', area: 'Patia', image: 'biryani2', eta: 35, cost: 500, pin: [20.3579, 85.8209],
    items: [
      ['Biryani', 'Chicken Dum Biryani', 'Long-grain rice and chicken sealed and slow cooked, with raita', 289, 'biryani2', false, true],
      ['Biryani', 'Veg Dum Biryani', 'Seasonal vegetables, saffron and fried onion', 229, 'biryani', true, false],
      ['Kebabs', 'Chicken Seekh Skewers', 'Charcoal grilled, served with mint chutney', 259, 'tikka', false, true],
      ['Curries', 'Mughlai Chicken Curry', 'Slow-cooked gravy with one butter naan', 299, 'curry', false, false],
    ],
  },
  {
    name: 'Forno Rosso', cuisines: 'Pizza, Italian', area: 'Saheed Nagar', image: 'margherita', eta: 30, cost: 700, pin: [20.2903, 85.8462],
    items: [
      ['Pizza', 'Margherita', 'San Marzano tomato, mozzarella and basil', 299, 'margherita', true, true],
      ['Pizza', 'Double Pepperoni', 'Pork pepperoni right up to the crust', 429, 'pepperoni', false, true],
      ['Pizza', 'Four Cheese', 'Mozzarella, cheddar, parmesan and blue cheese', 399, 'pizza', true, false],
      ['Pasta', 'Penne Arrabbiata', 'Spicy tomato sauce, garlic and parmesan', 279, 'pasta', true, false],
      ['Drinks', 'Mint Lemonade', 'Fresh lemon and crushed mint', 99, 'lemonade', true, false],
    ],
  },
  {
    name: 'Smash Street', cuisines: 'Burgers, American', area: 'Jaydev Vihar', image: 'burger', eta: 25, cost: 450, pin: [20.2971, 85.8242],
    items: [
      ['Burgers', 'Double Smash Burger', 'Two chicken patties, cheese and house sauce', 249, 'burger', false, true],
      ['Wraps', 'Grilled Chicken Wrap', 'Crunchy slaw and garlic mayo', 189, 'wrap', false, false],
      ['Sides', 'Parmesan Fries', 'Skin-on fries with parmesan and herbs', 149, 'fries', true, true],
      ['Sides', 'Fried Chicken Bucket', 'Six pieces with barbecue dip', 349, 'friedchicken', false, false],
      ['Drinks', 'Cookie Shake', 'Thick chocolate shake with cookie crumble', 169, 'shake', true, false],
    ],
  },
  {
    name: 'Banana Leaf Tiffins', cuisines: 'South Indian, Breakfast', area: 'Nayapalli', image: 'dosa', eta: 20, cost: 250, pin: [20.2851, 85.8163], veg: true,
    items: [
      ['Dosa', 'Masala Dosa', 'Crisp dosa, potato filling, sambar and chutneys', 119, 'dosa', true, true],
      ['Breakfast', 'Steamed Idli', 'Three soft idlis with coconut chutney', 69, 'idli', true, true],
      ['Drinks', 'Coffee', 'Freshly brewed with hot milk', 49, 'coffee', true, false],
    ],
  },
  {
    name: 'Tandoor Tales', cuisines: 'North Indian, Punjabi', area: 'Chandrasekharpur', image: 'butterchicken', eta: 40, cost: 600, pin: [20.3398, 85.8187],
    items: [
      ['Mains', 'Butter Chicken', 'Tandoori chicken in tomato and cream gravy', 329, 'butterchicken', false, true],
      ['Mains', 'Home-style Thali', 'Two sabzis, dal, roti and chaas', 219, 'thali', true, false],
      ['Starters', 'Paneer Tikka', 'Charred paneer with peppers and onion', 249, 'paneer', true, true],
      ['Starters', 'Punjabi Samosa', 'Two pieces with green chutney', 59, 'samosa', true, false],
    ],
  },
  {
    name: 'Wok Junction', cuisines: 'Chinese, Asian', area: 'Patia', image: 'noodles', eta: 30, cost: 450, pin: [20.3531, 85.8262],
    items: [
      ['Noodles', 'Veg Hakka Noodles', 'Wok tossed with peppers and spring onion', 179, 'noodles', true, true],
      ['Rice', 'Veg Fried Rice', 'High-flame rice with garlic and soy', 169, 'friedrice', true, false],
      ['Sushi', 'Salmon Roll', 'Eight pieces with wasabi and soy', 449, 'sushi', false, false],
    ],
  },
  {
    name: 'Green Bowl Co.', cuisines: 'Healthy, Salads', area: 'Saheed Nagar', image: 'salad', eta: 25, cost: 500, pin: [20.2868, 85.8421],
    items: [
      ['Bowls', 'Rainbow Buddha Bowl', 'Avocado, chickpeas, greens and tahini', 279, 'salad', true, true],
      ['Bowls', 'Salmon Poke Bowl', 'Salmon, corn, egg and sesame dressing', 399, 'bowl', false, false],
      ['Tacos', 'Garden Tacos', 'Three soft tacos with roasted vegetables', 229, 'tacos', true, false],
    ],
  },
  {
    name: 'Sugar Theory', cuisines: 'Desserts, Bakery', area: 'Nayapalli', image: 'cake', eta: 25, cost: 350, pin: [20.2896, 85.8119], veg: true,
    items: [
      ['Cakes', 'Chocolate Drip Cake', 'Half kg, dark chocolate ganache', 549, 'cake', true, true],
      ['Desserts', 'Fudge Brownie Stack', 'Served warm with chocolate sauce', 149, 'brownie', true, true],
      ['Desserts', 'Chocolate Sundae', 'Ice cream, cookies and hot fudge', 179, 'icecream', true, false],
      ['Breakfast', 'Honey Pancakes', 'Fluffy stack with banana and honey', 199, 'pancakes', true, false],
      ['Breakfast', 'Belgian Waffles', 'Crisp outside, with maple syrup', 189, 'waffle', true, false],
    ],
  },
];

// One sample restaurant in each of the other cities, added once to new and existing databases.
const cityRestaurants = [
  {
    name: 'Kathajodi Kitchen', cuisines: 'Odia, North Indian', area: 'Buxi Bazaar', image: 'thali', eta: 30, cost: 400, pin: [20.4686, 85.8792],
    items: [
      ['Meals', 'Odia Thali', 'Rice, dalma, saga bhaja, besara and khata', 199, 'thali', true, true],
      ['Meals', 'Chicken Curry and Rice', 'Home-style curry with steamed rice', 249, 'curry', false, true],
      ['Snacks', 'Aloo Samosa', 'Two pieces with tamarind chutney', 49, 'samosa', true, false],
      ['Drinks', 'Filter Coffee', 'Strong and sweet, with hot milk', 49, 'coffee', true, false],
    ],
  },
  {
    name: 'Sea Breeze Cafe', cuisines: 'Seafood, Chinese', area: 'Chakratirtha Road', image: 'friedrice', eta: 30, cost: 550, pin: [19.7983, 85.8449],
    items: [
      ['Rice', 'Prawn Fried Rice', 'Wok-tossed rice with prawns and spring onion', 279, 'friedrice', false, true],
      ['Meals', 'Fish Curry Meal', 'Mustard fish curry with rice', 299, 'curry', false, true],
      ['Noodles', 'Veg Hakka Noodles', 'Wok tossed with peppers and spring onion', 179, 'noodles', true, false],
      ['Drinks', 'Cold Coffee Shake', 'Thick and chilled', 149, 'shake', true, false],
    ],
  },
];

// Choices for sample dishes. A size gives how much more it costs than the dish's price.
const pizza = { sizes: [['Regular', 0], ['Large', 150]], addons: [['Extra cheese', 60], ['Olives', 40], ['Jalapeños', 40]] };
const biryani = { sizes: [['Half', 0], ['Full', 160]], addons: [['Boiled egg', 25], ['Extra raita', 30]] };
const options = {
  Margherita: pizza, 'Double Pepperoni': pizza, 'Four Cheese': pizza,
  'Chicken Dum Biryani': biryani, 'Veg Dum Biryani': { ...biryani, addons: [['Extra raita', 30]] },
  'Double Smash Burger': { sizes: [], addons: [['Extra cheese', 30], ['Extra patty', 80]] },
  Coffee: { sizes: [['Small', 0], ['Large', 30]], addons: [] },
  'Chocolate Sundae': { sizes: [], addons: [['Extra hot fudge', 30], ['Roasted nuts', 25]] },
};

const coupons = [
  ['WELCOME50', '50% off up to ₹100 on orders above ₹199', 50, 100, 199],
  ['TOMATO20', '20% off up to ₹150 on orders above ₹399', 20, 150, 399],
];

// Offers at one sample restaurant: [code, restaurant, percent off, most taken off, smallest order]
const offers = [
  ['FORNO30', 'Forno Rosso', 30, 120, 299],
  ['SMASH40', 'Smash Street', 40, 100, 249],
  ['BOWL25', 'Green Bowl Co.', 25, 100, 349],
  ['SWEET20', 'Sugar Theory', 20, 80, 199],
];

const image = (name) => `/images/${name}.jpg`;

/** Adds sample data to a new database. Coupons are checked too, so deleting every restaurant does not bring the samples back. */
// Tags and calories for some sample dishes, for new databases only.
const dishTags = {
  'Chicken Dum Biryani': [['spicy', 'dairy'], 780], 'Veg Dum Biryani': [['spicy', 'dairy', 'nuts'], 620], 'Chicken Seekh Skewers': [['spicy'], 410],
  'Mughlai Chicken Curry': [['spicy', 'dairy', 'nuts'], 560], Margherita: [['dairy', 'gluten'], 850], 'Double Pepperoni': [['spicy', 'dairy', 'gluten'], 1080],
  'Four Cheese': [['dairy', 'gluten'], 1020], 'Penne Arrabbiata': [['spicy', 'dairy', 'gluten'], 640], 'Mint Lemonade': [['healthy'], 120],
  'Double Smash Burger': [['dairy', 'gluten'], 920], 'Parmesan Fries': [['dairy'], 480], 'Masala Dosa': [['healthy'], 390], 'Steamed Idli': [['healthy'], 210],
  'Butter Chicken': [['dairy', 'nuts'], 690], 'Paneer Tikka': [['spicy', 'dairy'], 430], 'Veg Hakka Noodles': [['spicy', 'gluten'], 520],
  'Rainbow Buddha Bowl': [['healthy', 'nuts'], 450], 'Salmon Poke Bowl': [['healthy'], 520], 'Garden Tacos': [['healthy', 'spicy', 'gluten'], 380],
  'Chocolate Drip Cake': [['dairy', 'gluten', 'nuts'], 640], 'Fudge Brownie Stack': [['dairy', 'gluten', 'nuts'], 590],
};

export async function seedIfEmpty() {
  await transaction(async (db) => {
    const { rowCount } = await db.query('(SELECT 1 FROM restaurants LIMIT 1) UNION ALL (SELECT 1 FROM coupons LIMIT 1)');
    if (rowCount) return;

    for (const r of restaurants) {
      const { rows } = await db.query(
        `INSERT INTO restaurants (name, cuisines, area, image, eta_minutes, cost_for_two, pure_veg)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [r.name, r.cuisines, r.area, image(r.image), r.eta, r.cost, r.veg ?? false],
      );
      for (const [category, name, description, price, photo, isVeg, isBestseller] of r.items) {
        await db.query(
          `INSERT INTO menu_items (restaurant_id, category, name, description, price, image, is_veg, is_bestseller, tags, calories)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [rows[0].id, category, name, description, price, image(photo), isVeg, isBestseller, dishTags[name]?.[0] ?? [], dishTags[name]?.[1] ?? null],
        );
      }
    }
    for (const c of coupons) {
      await db.query(
        'INSERT INTO coupons (code, description, percent_off, max_discount, min_order) VALUES ($1, $2, $3, $4, $5)', c,
      );
    }
    console.log(`Added ${restaurants.length} sample restaurants`);
  });
}

/** Adds the restaurants for the other cities once, so they can be tried. Deleting them later does not bring them back. */
export async function addCitySamples() {
  await transaction(async (db) => {
    const { rowCount } = await db.query('UPDATE settings SET city_samples_added = TRUE WHERE NOT city_samples_added');
    if (!rowCount) return;
    for (const r of cityRestaurants) {
      const { rows: [added] } = await db.query(
        `INSERT INTO restaurants (name, cuisines, area, image, eta_minutes, cost_for_two, pure_veg, lat, lng)
         VALUES ($1, $2, $3, $4, $5, $6, FALSE, $7, $8) ON CONFLICT (name) DO NOTHING RETURNING id`,
        [r.name, r.cuisines, r.area, image(r.image), r.eta, r.cost, ...r.pin],
      );
      if (!added) continue;
      for (const [category, name, description, price, photo, isVeg, isBestseller] of r.items) {
        await db.query(
          `INSERT INTO menu_items (restaurant_id, category, name, description, price, image, is_veg, is_bestseller)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [added.id, category, name, description, price, image(photo), isVeg, isBestseller],
        );
      }
    }
    console.log('Added sample restaurants in Cuttack and Puri');
  });
}

/** Puts the sample restaurants on the map, including in a database created before restaurants had pins. */
export async function pinSamples() {
  for (const r of restaurants) {
    await query('UPDATE restaurants SET lat = $1, lng = $2 WHERE name = $3 AND area = $4 AND lat IS NULL', [...r.pin, r.name, r.area]);
  }
}

/** Gives sample dishes their sizes and add-ons once. Dishes that have been edited since are left alone. */
export async function addSampleOptions() {
  for (const [dish, { sizes, addons }] of Object.entries(options)) {
    const { name, area } = restaurants.find((r) => r.items.some((item) => item[1] === dish));
    await query(
      `UPDATE menu_items m SET addons = $1,
         sizes = (SELECT coalesce(json_agg(json_build_object('name', s->>0, 'price', m.price + (s->>1)::int)), '[]') FROM json_array_elements($2::json) s)
       FROM restaurants r WHERE r.id = m.restaurant_id AND r.name = $3 AND r.area = $4 AND m.name = $5 AND m.sizes IS NULL`,
      [JSON.stringify(addons.map(([option, price]) => ({ name: option, price }))), JSON.stringify(sizes), name, area, dish],
    );
  }
}

/** Adds each sample restaurant's offer once. An offer that was changed or turned off since is left alone. */
export async function addSampleOffers() {
  for (const [code, name, percent, max, min] of offers) {
    await query(
      `INSERT INTO coupons (code, description, percent_off, max_discount, min_order, restaurant_id)
       SELECT $1, $2, $3, $4, $5, id FROM restaurants WHERE name = $6 AND area = $7 ON CONFLICT DO NOTHING`,
      [code, `${percent}% off up to ₹${max} on orders of ₹${min} or more`, percent, max, min, name, restaurants.find((r) => r.name === name).area],
    );
  }
}
