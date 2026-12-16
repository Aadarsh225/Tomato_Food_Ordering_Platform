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

const coupons = [
  ['WELCOME50', '50% off up to ₹100 on orders above ₹199', 50, 100, 199],
  ['TOMATO20', '20% off up to ₹150 on orders above ₹399', 20, 150, 399],
];

const image = (name) => `/images/${name}.jpg`;

/** Adds sample data to a new database. Coupons are checked too, so deleting every restaurant does not bring the samples back. */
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
          `INSERT INTO menu_items (restaurant_id, category, name, description, price, image, is_veg, is_bestseller)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [rows[0].id, category, name, description, price, image(photo), isVeg, isBestseller],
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

/** Puts the sample restaurants on the map, including in a database created before restaurants had pins. */
export async function pinSamples() {
  for (const r of restaurants) {
    await query('UPDATE restaurants SET lat = $1, lng = $2 WHERE name = $3 AND area = $4 AND lat IS NULL', [...r.pin, r.name, r.area]);
  }
}
