/**
 * Database contract — single source of truth for table names, column names and
 * enum values used by the Items / Matching code.
 *
 * CANONICAL: values below mirror `supabase/schema.sql` (the contract owned by
 * Member 1) — lowercase enums, `items.created_by` / `photo_url` /
 * `date_lost_or_found` / `hidden_details`, `claims.claim_status`.
 *
 * If the database contract changes, change it here only.
 */

/**
 * Identifies which contract revision these values describe.
 * @type {'canonical-schema-sql'}
 */
export const CONTRACT_VERSION = 'canonical-schema-sql'

/* -------------------------------------------------------------------------- */
/* Tables                                                                      */
/* -------------------------------------------------------------------------- */

export const TABLES = Object.freeze({
  PROFILES: 'profiles',
  PROFILES_PUBLIC_VIEW: 'profiles_public_view',
  ITEMS: 'items',
  ITEMS_PUBLIC_VIEW: 'items_public_view',
  CLAIMS: 'claims',
  HANDOVERS: 'handovers',
  HANDOVERS_MINE_VIEW: 'handovers_mine',
  AUDIT_LOGS: 'audit_logs',
  MATCHES: 'matches',
})

/* -------------------------------------------------------------------------- */
/* Columns                                                                     */
/* -------------------------------------------------------------------------- */

export const ITEM_COLUMNS = Object.freeze({
  ID: 'id',
  TYPE: 'type',
  CATEGORY: 'category',
  TITLE: 'title',
  DESCRIPTION: 'description',
  COLOR: 'color',
  BRAND: 'brand',
  DATE_REPORTED: 'date_lost_or_found',
  LOCATION: 'location',
  IMAGE_URL: 'photo_url',
  /** Owning user column. */
  OWNER: 'created_by',
  STATUS: 'status',
  PRIVATE_DETAILS: 'hidden_details',
  TAG_NUMBER: 'tag_number',
  SHELF_LOCATION: 'shelf_location',
  REPORTER_STUDENT_ID: 'reporter_student_id',
  REWARD_AMOUNT: 'reward_amount_inr',
  REWARD_NOTE: 'reward_note',
  REWARD_STATUS: 'reward_status',
  CREATED_AT: 'created_at',
  UPDATED_AT: 'updated_at',
})

/**
 * Convenience alias for the item owner column so call sites read naturally.
 * @type {string}
 */
export const ITEM_OWNER_COLUMN = ITEM_COLUMNS.OWNER

/**
 * PostgREST embed for the owning profile, e.g. `profiles!created_by`.
 * @type {string}
 */
export const ITEM_OWNER_EMBED = `profiles!${ITEM_COLUMNS.OWNER}`

export const CLAIM_COLUMNS = Object.freeze({
  ID: 'id',
  ITEM_ID: 'item_id',
  CLAIMANT_ID: 'claimant_id',
  STATUS: 'claim_status',
  /** Claimant-submitted evidence (the only free-text column on `claims`). */
  ANSWERS: 'verification_notes',
  CREATED_AT: 'created_at',
  UPDATED_AT: 'updated_at',
})

export const HANDOVER_COLUMNS = Object.freeze({
  ID: 'id',
  ITEM_ID: 'item_id',
  CLAIM_ID: 'claim_id',
  CUSTODIAN_ID: 'custodian_id',
  HANDOVER_CODE: 'handover_code_hash',
  STATUS: 'handover_status',
  USED: 'used',
  USED_AT: 'used_at',
  EXPIRES_AT: 'expires_at',
  HANDED_OVER_AT: 'handed_over_at',
  CREATED_AT: 'created_at',
})

export const AUDIT_COLUMNS = Object.freeze({
  ID: 'id',
  ACTOR: 'actor_id',
  ACTION: 'action',
  ENTITY_TYPE: 'entity_type',
  ENTITY_ID: 'entity_id',
  DETAILS: 'details',
  TIMESTAMP: 'created_at',
})

export const PROFILE_COLUMNS = Object.freeze({
  ID: 'id',
  FULL_NAME: 'full_name',
  EMAIL: 'email',
  ROLE: 'role',
  CREATED_AT: 'created_at',
})

/**
 * Canonical `matches` columns. There is no `breakdown` column and no unique
 * constraint on (lost_item_id, found_item_id) in `schema.sql` — see
 * `docs/` notes in the sprint report for the index still required.
 */
export const MATCH_COLUMNS = Object.freeze({
  ID: 'id',
  LOST_ITEM_ID: 'lost_item_id',
  FOUND_ITEM_ID: 'found_item_id',
  SCORE: 'confidence_score',
  STATUS: 'match_status',
})

/* -------------------------------------------------------------------------- */
/* Enum values                                                                 */
/* -------------------------------------------------------------------------- */

export const ITEM_TYPES = Object.freeze({
  LOST: 'lost',
  FOUND: 'found',
})

export const ITEM_STATUSES = Object.freeze({
  REPORTED: 'reported',
  IN_CUSTODY: 'in_custody',
  CLAIMED: 'claimed',
  RETURNED: 'returned',
  DISPOSED: 'disposed',
})

/** Canonical `claim_status` enum values. */
export const CLAIM_STATUSES = Object.freeze({
  PENDING: 'pending',
  APPROVED: 'approved',
  REJECTED: 'rejected',
})

export const MATCH_STATUSES = Object.freeze({
  SUGGESTED: 'suggested',
  CONFIRMED: 'confirmed',
  DISMISSED: 'dismissed',
})

export const ROLES = Object.freeze({
  MEMBER: 'MEMBER',
  CUSTODIAN: 'CUSTODIAN',
  ADMIN: 'ADMIN',
})

/* -------------------------------------------------------------------------- */
/* Storage                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Bucket referenced by `itemService` uploads. The bucket and its
 * `storage.objects` policies must be created in the Supabase project — they
 * are not part of `schema.sql` (see docs/STORAGE_SETUP guidance).
 */
export const STORAGE_BUCKETS = Object.freeze({
  ITEM_IMAGES: 'item-images',
  FOUND_ORIGINALS: 'found-item-originals',
})

export const ITEM_IMAGES_BUCKET = STORAGE_BUCKETS.ITEM_IMAGES
export const FOUND_ORIGINALS_BUCKET = STORAGE_BUCKETS.FOUND_ORIGINALS

/* -------------------------------------------------------------------------- */
/* Normalizers                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Compare an arbitrary input value against one enum map, case-insensitively.
 *
 * Returns the canonical contract value (e.g. `'in_custody'`) or `null` when the
 * input is empty or not a member of that enum. Spaces, hyphens and underscores
 * are treated as equivalent so `'in-custody'`, `'in custody'` and `'IN_CUSTODY'`
 * all resolve to the same value.
 *
 * @param {unknown} value
 * @param {Record<string, string>} enumMap
 * @returns {string|null}
 */
export function normalizeEnum(value, enumMap) {
  if (value === null || value === undefined || value === '') return null
  const key = String(value).trim().toUpperCase().replace(/[\s-]+/g, '_')
  if (!key) return null
  const canonical = enumMap[key]
  return typeof canonical === 'string' ? canonical : null
}

/**
 * True when `value` resolves to `canonical` within `enumMap` (case-insensitive).
 *
 * @param {unknown} value
 * @param {string} canonical
 * @param {Record<string, string>} enumMap
 * @returns {boolean}
 */
export function enumEquals(value, canonical, enumMap) {
  return normalizeEnum(value, enumMap) === canonical
}

/**
 * Normalize a profile role from the database (`member`/`custodian`/`admin`)
 * to the canonical uppercase UI constant. The database value is lowercase;
 * nav, route guards and the Express API compare uppercase.
 *
 * @param {unknown} role
 * @returns {'MEMBER'|'CUSTODIAN'|'ADMIN'|null}
 */
export function normalizeRole(role) {
  return normalizeEnum(role, ROLES)
}

export default {
  CONTRACT_VERSION,
  TABLES,
  ITEM_COLUMNS,
  ITEM_OWNER_COLUMN,
  ITEM_OWNER_EMBED,
  CLAIM_COLUMNS,
  HANDOVER_COLUMNS,
  AUDIT_COLUMNS,
  PROFILE_COLUMNS,
  MATCH_COLUMNS,
  ITEM_TYPES,
  ITEM_STATUSES,
  CLAIM_STATUSES,
  MATCH_STATUSES,
  ROLES,
  STORAGE_BUCKETS,
  ITEM_IMAGES_BUCKET,
  normalizeEnum,
  normalizeRole,
  enumEquals,
}
