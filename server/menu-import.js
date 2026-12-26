import { transaction } from './db.js';
import { HttpError } from './errors.js';
import { lockRestaurant, readItem } from './menu.js';

export const MAX_IMPORT_ROWS = 200;
const COLUMNS = { name: 'name', dish: 'name', price: 'price', section: 'category', category: 'category', veg: 'is_veg', description: 'description' };
// veg, egg or non-veg, written in the ways people do.
const VEG = { yes: 'veg', y: 'veg', veg: 'veg', true: 'veg', 1: 'veg', egg: 'egg', no: 'nonveg', n: 'nonveg', 'non-veg': 'nonveg', nonveg: 'nonveg', false: 'nonveg', 0: 'nonveg' };

/** Rows of a CSV file as lists of cells: commas between cells, double quotes around cells that have commas, quotes or line breaks. */
export function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (quoted) throw new HttpError(400, 'A quote in the file is never closed. Check the file and try again.');
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((value) => value.trim() !== ''));
}

/** A row as the dish fields that readItem checks. */
function toDish(cells, columns) {
  const dish = { description: '', is_bestseller: false, is_available: true };
  columns.forEach((field, i) => { if (field) dish[field] = (cells[i] ?? '').trim(); });
  const price = dish.price?.replace(/^₹|^Rs\.?\s*/i, '');
  dish.price = /^\d+$/.test(price ?? '') ? Number(price) : NaN;
  const diet = VEG[dish.is_veg?.toLowerCase()];
  if (!diet) throw new HttpError(400, 'Write yes, no or egg under veg.');
  Object.assign(dish, { is_veg: diet === 'veg', is_egg: diet === 'egg' });
  if (Number.isNaN(dish.price)) throw new HttpError(400, 'Write the price as a whole number of rupees.');
  return dish;
}

/**
 * Checks every row of a menu file and, with `save`, adds the rows that pass. A row fails on its own, for
 * the same reasons a dish added by hand would, or when the dish is already on the menu or earlier in the file.
 */
export const importMenu = (restaurantId, csv, save) => transaction(async (db) => {
  if (typeof csv !== 'string' || !csv.trim()) throw new HttpError(400, 'Choose a CSV file with your dishes.');
  const restaurant = await lockRestaurant(db, restaurantId);
  const [header, ...lines] = parseCsv(csv.replace(/^\uFEFF/, ''));
  const columns = header.map((h) => COLUMNS[h.trim().toLowerCase()] ?? null);
  if (!['name', 'price', 'category', 'is_veg'].every((c) => columns.includes(c))) {
    throw new HttpError(400, 'The first row must name the columns: name, price, section, veg and, if you like, description.');
  }
  if (!lines.length) throw new HttpError(400, 'The file has no dishes under its first row.');
  if (lines.length > MAX_IMPORT_ROWS) throw new HttpError(400, `Add up to ${MAX_IMPORT_ROWS} dishes at a time.`);
  const { rows: menu } = await db.query('SELECT lower(name) AS name FROM menu_items WHERE restaurant_id = $1', [restaurant.id]);
  const taken = new Set(menu.map((d) => d.name));
  const rows = lines.map((cells, i) => {
    const row = { line: i + 2, name: cells[columns.indexOf('name')]?.trim() ?? '' };
    try {
      const dish = toDish(cells, columns);
      const values = readItem(dish, restaurant);
      const key = dish.name.toLowerCase();
      if (taken.has(key)) throw new HttpError(400, menu.some((d) => d.name === key) ? 'Already on your menu.' : 'Already earlier in this file.');
      taken.add(key);
      return { ...row, category: values[0], price: values[3], is_veg: values[5], is_egg: values[15], values };
    } catch (err) {
      if (!(err instanceof HttpError)) throw err;
      return { ...row, error: err.message };
    }
  });
  const good = rows.filter((r) => !r.error);
  if (save) {
    for (const { values } of good) {
      await db.query(
        `INSERT INTO menu_items (category, name, description, price, image, is_veg, is_bestseller, is_available, sizes, addons, tags, calories, served_from, served_until, daily_stock, is_egg, restaurant_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)`,
        [...values, restaurant.id],
      );
    }
  }
  return { rows: rows.map(({ values, ...r }) => r), added: save ? good.length : 0 };
});
