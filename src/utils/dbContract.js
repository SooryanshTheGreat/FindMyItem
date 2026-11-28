/**
 * Database contract — single source of truth for table names, column names and
 * enum values used by the Items / Matching / Claims code.
 *
 * CURRENT VALUES ARE THE LEGACY ONES from `supabase/schema.sql`
 * (`reporter_id`, UPPERCASE enums, `claims.status`, no `matches` DDL).
 * Nothing here is aspirational: when Member 1 publishes the finalized contract,
 * change the values in this file only — see the migration checklist in
 * `HANDOFF_MEMBER2.md`.
 */

/**
 * Identifies which contract revision these values describe.
 * @type {'legacy-schema-sql'}
 */
export const CONTRACT_VERSION = 'legacy-schema-sql'

/* -------------------------------------------------------------------------- */
/* Tables                                                                      */
/* -------------------------------------------------------------------------- */

export const TABLES = Object.freeze({
  PROFILES: 'profiles',
  ITEMS: 'items',
  CLAIMS: 'claims',
  HANDOVERS: 'handovers',
  AUDIT_LOGS: 'audit_logs',
  /**
   * NOTE: no DDL for this table exists in `supabase/schema.sql`. The name is
   * recorded here so `matchingService` has one place to point at; the shape
   * (columns, unique key, status values, RLS) is UNCONFIRMED — Member 1.
   */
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
  DATE_REPORTED: 'date_reported',
  LOCATION: 'location',
  IMAGE_URL: 'image_url',
  /** Owning user column. Legacy schema.sql calls this `reporter_id`. */
  OWNER: 'reporter_id',
  STATUS: 'status',
  PRIVATE_DETAILS: 'private_details',
  TAG_NUMBER: 'tag_number',
  SHELF_LOCATION: 'shelf_location',
  CREATED_AT: 'created_at',
})

/**
 * Convenience alias for the item owner column so call sites read naturally.
 * @type {string}
 */
export const ITEM_OWNER_COLUMN = ITEM_COLUMNS.OWNER

/**
 * PostgREST embed for the owning profile, e.g. `profiles!reporter_id`.
 * @type {string}
 */
export const ITEM_OWNER_EMBED = `profiles!${ITEM_COLUMNS.OWNER}`

export const CLAIM_COLUMNS = Object.freeze({
  ID: 'id',
  ITEM_ID: 'item_id',
  CLAIMANT_ID: 'claimant_id',
  /** Legacy schema.sql names this `status`; the finalized contract uses `claim_status`. */
  STATUS: 'status',
  ANSWERS: 'answers',
  ADMIN_REMARKS: 'admin_remarks',
  CREATED_AT: 'created_at',
})

export const HANDOVER_COLUMNS = Object.freeze({
  ID: 'id',
  ITEM_ID: 'item_id',
  CLAIM_ID: 'claim_id',
  CUSTODIAN_ID: 'custodian_id',
  RECIPIENT_ID: 'recipient_id',
  HANDOVER_CODE: 'handover_code',
  ID_VERIFIED: 'id_verified',
  TIMESTAMP: 'timestamp',
})

export const AUDIT_COLUMNS = Object.freeze({
  ID: 'id',
  ITEM_ID: 'item_id',
  USER_ID: 'user_id',
  ACTION: 'action',
  PREVIOUS_STATUS: 'previous_status',
  NEW_STATUS: 'new_status',
  REMARKS: 'remarks',
  TIMESTAMP: 'timestamp',
})

export const PROFILE_COLUMNS = Object.freeze({
  ID: 'id',
  FULL_NAME: 'full_name',
  EMAIL: 'email',
  ROLE: 'role',
  CREATED_AT: 'created_at',
})

/**
 * Match table columns. UNCONFIRMED: `score` vs `confidence_score`, whether
 * `breakdown` exists, and the unique key are all Member 1's decision.
 */
export const MATCH_COLUMNS = Object.freeze({
  ID: 'id',
  LOST_ITEM_ID: 'lost_item_id',
  FOUND_ITEM_ID: 'found_item_id',
  SCORE: 'score',
  STATUS: 'status',
  BREAKDOWN: 'breakdown',
})

/* -------------------------------------------------------------------------- */
/* Enum values                                                                 */
/* -------------------------------------------------------------------------- */

export const ITEM_TYPES = Object.freeze({
  LOST: 'LOST',
  FOUND: 'FOUND',
})

export const ITEM_STATUSES = Object.freeze({
  REPORTED: 'REPORTED',
  IN_CUSTODY: 'IN_CUSTODY',
  CLAIMED: 'CLAIMED',
  RETURNED: 'RETURNED',
  DISPOSED: 'DISPOSED',
})

/**
 * Legacy `claims.status` values. The finalized contract's `cancelled` state
 * does NOT exist in schema.sql, so it is deliberately not listed here.
 */
export const CLAIM_STATUSES = Object.freeze({
  PENDING: 'PENDING',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
})

export const MATCH_STATUSES = Object.freeze({
  SUGGESTED: 'SUGGESTED',
  CONFIRMED: 'CONFIRMED',
  DISMISSED: 'DISMISSED',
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
 * Bucket referenced by `itemService` uploads. No bucket or `storage.objects`
 * policy exists in `supabase/schema.sql`; the policy name used in code
 * (`(storage.foldername(name))[1] = auth.uid()::text`) is UNCONFIRMED.
 */
export const STORAGE_BUCKETS = Object.freeze({
  ITEM_IMAGES: 'item-images',
})

export const ITEM_IMAGES_BUCKET = STORAGE_BUCKETS.ITEM_IMAGES

/* -------------------------------------------------------------------------- */
/* Normalizers                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Compare an arbitrary input value against one enum map, case-insensitively.
 *
 * Returns the canonical contract value (e.g. `'IN_CUSTODY'`) or `null` when the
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
