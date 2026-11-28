/**
 * Demo dataset for Find My Item.
 *
 * Field names match the `items` table in `supabase/schema.sql` exactly
 * (`created_by`, `date_lost_or_found`, uppercase `type`/`status`), so the demo store
 * and the real service agree on shape.
 *
 * Coverage:
 *  - 3 clear lost/found pairs (same category, brand, colour, nearby location/date)
 *  - 2 near-misses (same category, different colour or brand -> vetoed by the
 *    real matching algorithm)
 *  - typos and campus abbreviations ("Main Lib", "Eng Bldg")
 */

/** Fake signed-in user for demo mode. */
export const DEMO_USER = Object.freeze({
  id: 'demo-user-0001',
  email: 'demo.member@campus.edu',
  role: 'MEMBER',
  user_metadata: { full_name: 'Demo Student' },
})

export const DEMO_USER_ID = DEMO_USER.id

/** A second reporter so "My Reports" is not the whole list. */
const OTHER_USER = {
  id: 'demo-user-0002',
  email: 'priya.finder@campus.edu',
  role: 'MEMBER',
  user_metadata: { full_name: 'Priya Nair' },
}

/**
 * @typedef {object} DemoItem
 * @property {string} id
 * @property {'lost'|'found'} type
 * @property {string} category
 * @property {string} title
 * @property {string|null} description
 * @property {string|null} color
 * @property {string|null} brand
 * @property {string} date_lost_or_found
 * @property {string|null} location
 * @property {string|null} photo_url
 * @property {string} created_by
 * @property {string} status
 * @property {string|null} hidden_details
 * @property {string|null} tag_number
 * @property {string|null} shelf_location
 * @property {string} created_at
 */

/** @type {DemoItem[]} */
export const DEMO_ITEMS = Object.freeze([
  /* ---------------------------------- pairs --------------------------------- */
  {
    id: 'demo-lost-001',
    type: 'lost',
    category: 'Electronics',
    title: 'Black Sony WH-1000XM5 Headphones',
    description: 'Noise-cancelling over-ear headphones in a black hard case. Small scratch on the left earcup.',
    color: 'black',
    brand: 'Sony',
    date_lost_or_found: '2026-11-20T09:15:00.000Z',
    location: 'Main Library 2nd Floor',
    photo_url: null,
    created_by: DEMO_USER_ID,
    status: 'reported',
    hidden_details: null,
    tag_number: null,
    shelf_location: null,
    created_at: '2026-11-20T09:20:00.000Z',
  },
  {
    id: 'demo-found-001',
    type: 'found',
    category: 'Electronics',
    title: 'Sony WH-1000XM5 Headphones in Black Case',
    description: 'Found a black Sony headphone case on a study desk with headphones inside. Handed to the library help desk.',
    color: 'black',
    brand: 'Sony',
    date_lost_or_found: '2026-11-21T11:40:00.000Z',
    location: 'Main Lib 2nd floor',
    photo_url: null,
    created_by: OTHER_USER.id,
    status: 'in_custody',
    hidden_details: 'Case has a small blue star sticker on the inside lid.',
    tag_number: 'LF-2291',
    shelf_location: 'Library help desk - drawer 2',
    created_at: '2026-11-21T11:45:00.000Z',
  },
  {
    id: 'demo-lost-002',
    type: 'lost',
    category: 'Bottles',
    title: 'Navy Blue Hydro Flask Water Bottle',
    description: '32oz navy blue insulated bottle with a dented lid and a carabiner clip.',
    color: 'navy blue',
    brand: 'Hydro Flask',
    date_lost_or_found: '2026-11-17T13:05:00.000Z',
    location: 'Engineering Building Canteen',
    photo_url: null,
    created_by: DEMO_USER_ID,
    status: 'reported',
    hidden_details: null,
    tag_number: null,
    shelf_location: null,
    created_at: '2026-11-17T13:10:00.000Z',
  },
  {
    id: 'demo-found-002',
    type: 'found',
    category: 'Bottles',
    title: 'Blue Hydro Flask Bottle (32oz)',
    description: 'Blue insulated bottle left on a canteen table after lunch. Lid is dented.',
    color: 'blue',
    brand: 'Hydro Flask',
    date_lost_or_found: '2026-11-17T16:30:00.000Z',
    location: 'Eng Bldg Cafeteria',
    photo_url: null,
    created_by: OTHER_USER.id,
    status: 'in_custody',
    hidden_details: 'Has a carabiner clipped to the handle.',
    tag_number: 'LF-2274',
    shelf_location: 'Engineering reception shelf',
    created_at: '2026-11-17T16:35:00.000Z',
  },
  {
    id: 'demo-lost-003',
    type: 'lost',
    category: 'Keys',
    title: 'Silver Honda Car Keys with Blue Lanyard',
    description: 'Honda key fob on a blue campus lanyard, plus a small brass house key.',
    color: 'silver',
    brand: 'Honda',
    date_lost_or_found: '2026-11-24T18:00:00.000Z',
    location: 'Parking Lot B near Gate 2',
    photo_url: null,
    created_by: DEMO_USER_ID,
    status: 'reported',
    hidden_details: null,
    tag_number: null,
    shelf_location: null,
    created_at: '2026-11-24T18:05:00.000Z',
  },
  {
    id: 'demo-found-003',
    type: 'found',
    category: 'Keys',
    title: 'Honda Car Keys with Blue Lanyard',
    description: 'Found a Honda key on a blue lanyard near the Lot B gate. Kept with security.',
    color: 'silver',
    brand: 'Honda',
    date_lost_or_found: '2026-11-24T19:20:00.000Z',
    location: 'Parking lot B',
    photo_url: null,
    created_by: OTHER_USER.id,
    status: 'in_custody',
    hidden_details: 'Two keys on the ring: a car fob and a brass house key.',
    tag_number: 'LF-2310',
    shelf_location: 'Campus security front desk',
    created_at: '2026-11-24T19:25:00.000Z',
  },

  /* -------------------------------- near-miss ------------------------------- */
  {
    id: 'demo-lost-004',
    type: 'lost',
    category: 'Electronics',
    title: 'Black JBL Flip 6 Speaker',
    description: 'Portable bluetooth speaker, black with a mesh grille, blue charging cable attached.',
    color: 'black',
    brand: 'JBL',
    date_lost_or_found: '2026-11-19T10:10:00.000Z',
    location: 'Student Center',
    photo_url: null,
    created_by: OTHER_USER.id,
    status: 'reported',
    hidden_details: null,
    tag_number: null,
    shelf_location: null,
    created_at: '2026-11-19T10:15:00.000Z',
  },
  {
    // Same category + brand as demo-lost-004, different colour -> colour veto.
    id: 'demo-found-004',
    type: 'found',
    category: 'Electronics',
    title: 'Blue JBL Flip 6 Speaker',
    description: 'Blue bluetooth speaker found on a bench outside the student center.',
    color: 'blue',
    brand: 'JBL',
    date_lost_or_found: '2026-11-20T08:45:00.000Z',
    location: 'Student Center',
    photo_url: null,
    created_by: OTHER_USER.id,
    status: 'in_custody',
    hidden_details: 'No cable included. Slight scuff on the base.',
    tag_number: 'LF-2288',
    shelf_location: 'Student center lost and found bin',
    created_at: '2026-11-20T08:50:00.000Z',
  },
  {
    id: 'demo-lost-005',
    type: 'lost',
    category: 'Clothing',
    title: 'Grey Nike Running Shoes (Size 9)',
    description: 'Grey running shoes with white soles, left in the changing room after PE.',
    color: 'grey',
    brand: 'Nike',
    date_lost_or_found: '2026-11-14T17:30:00.000Z',
    location: 'Sports Complex Gymnasium',
    photo_url: null,
    created_by: DEMO_USER_ID,
    status: 'reported',
    hidden_details: null,
    tag_number: null,
    shelf_location: null,
    created_at: '2026-11-14T17:35:00.000Z',
  },
  {
    // Same category + colour as demo-lost-005, different brand -> brand veto.
    id: 'demo-found-005',
    type: 'found',
    category: 'Clothing',
    title: 'Grey Adidas Running Shoes (Size 9)',
    description: 'Grey trainers with white soles found in the gym changing room.',
    color: 'grey',
    brand: 'Adidas',
    date_lost_or_found: '2026-11-15T09:00:00.000Z',
    location: 'Sports Complex Gym',
    photo_url: null,
    created_by: OTHER_USER.id,
    status: 'in_custody',
    hidden_details: 'Left shoe has a red insole.',
    tag_number: 'LF-2260',
    shelf_location: 'Sports complex equipment room',
    created_at: '2026-11-15T09:05:00.000Z',
  },

  /* ------------------------------ unrelated items --------------------------- */
  {
    id: 'demo-lost-006',
    type: 'lost',
    category: 'ID Cards',
    title: 'Student ID Card - Rahul Sharma',
    description: 'ID card in a clear plastic holder with a blue strap. Last used at the library turnstile.',
    color: 'white',
    brand: 'University',
    date_lost_or_found: '2026-11-22T15:00:00.000Z',
    location: 'Main Lib ground flr',
    photo_url: null,
    created_by: DEMO_USER_ID,
    status: 'reported',
    hidden_details: null,
    tag_number: null,
    shelf_location: null,
    created_at: '2026-11-22T15:05:00.000Z',
  },
  {
    id: 'demo-found-006',
    type: 'found',
    category: 'Wallets',
    title: 'Brown Leather Wallet with Student Card',
    description: 'Brown leather wallet found near the cafeteria counters. Contains a student card.',
    color: 'brown',
    brand: 'Fossil',
    date_lost_or_found: '2026-11-23T12:15:00.000Z',
    location: 'Student Center Cafeteria',
    photo_url: null,
    created_by: OTHER_USER.id,
    status: 'in_custody',
    hidden_details: 'Student card belongs to a second-year Mechanical Engineering student.',
    tag_number: 'LF-2301',
    shelf_location: 'Student center lost and found bin',
    created_at: '2026-11-23T12:20:00.000Z',
  },
])

export default DEMO_ITEMS
