import { supabase } from '../lib/supabase'

/**
 * Item Services - CRUD operations for items
 */
export const itemService = {
  // Get all items with optional filters
  async getAll(filters = {}) {
    let query = supabase.from('items').select(`
      *,
      profiles!created_by (full_name)
    `)

    if (filters.type) {
      query = query.eq('type', filters.type.toLowerCase())
    }
    if (filters.status) {
      query = query.eq('status', filters.status.toLowerCase())
    }
    if (filters.category) {
      query = query.eq('category', filters.category)
    }
    if (filters.search) {
      query = query.or(`title.ilike.%${filters.search}%,description.ilike.%${filters.search}%`)
    }

    const { data, error } = await query.order('created_at', { ascending: false })

    if (error) throw error
    return data
  },

  // Get single item by ID
  async getById(id) {
    const { data, error } = await supabase
      .from('items')
      .select(`
        *,
        profiles!created_by (full_name),
        claims (claim_status, claimant_id)
      `)
      .eq('id', id)
      .single()

    if (error) throw error
    return data
  },

  // Create new item
  async create(itemData, creatorId) {
    const { data, error } = await supabase
      .from('items')
      .insert({
        ...itemData,
        created_by: creatorId,
        status: 'reported',
      })
      .select()
      .single()

    if (error) throw error
    return data
  },

  // Update item status (atomic RPC — update + audit in one transaction)
  async updateStatus(id, newStatus, remarks = '') {
    const { data, error } = await supabase.rpc('update_item_status', {
      p_item_id: id,
      p_new_status: newStatus.toLowerCase(),
      p_remarks: { remarks }
    })

    if (error) throw error
    return data
  },

  // Update item private details (only for found items)
  async updatePrivateDetails(id, privateDetails) {
    const { data, error } = await supabase
      .from('items')
      .update({ hidden_details: privateDetails })
      .eq('id', id)

    if (error) throw error
    return data
  },
}

/**
 * Claim Services - Manage ownership claims
 */
export const claimService = {
  // Submit a claim
  //
  // The claim_submitted audit row is written by the claims_audit_submitted
  // database trigger (Sprint 11), inside the same transaction as this insert.
  // Do NOT add a record_audit() call here: record_audit() is staff-only and
  // would fail for every ordinary member.
  async submitClaim(claimData) {
    const { data, error } = await supabase
      .from('claims')
      .insert({
        item_id: claimData.item_id,
        claimant_id: claimData.claimant_id,
        verification_notes: claimData.verification_notes || claimData.remarks || '',
        claim_status: 'pending',
      })
      .select()
      .single()

    if (error) throw error
    return data
  },

  // Get claims for an item
  async getClaims(itemId) {
    const { data, error } = await supabase
      .from('claims')
      .select(`
        *,
        profiles!claimant_id (full_name, role)
      `)
      .eq('item_id', itemId)
      .order('created_at', { ascending: false })

    if (error) throw error
    return data
  },

  // Update claim status (admin only) — atomic RPC
  async updateClaimStatus(claimId, newStatus, adminRemarks) {
    const { data, error } = await supabase.rpc('update_claim_status', {
      p_claim_id: claimId,
      p_new_status: newStatus.toLowerCase(),
      p_remarks: { remarks: adminRemarks }
    })

    if (error) throw error
    return data
  },
}

/**
 * Handover Services - Manage item handovers
 */
export const handoverService = {
  // Issue a handover code (staff only).
  //
  // Sprint 11: the code is generated and hashed server-side by
  // create_handover(), which also enforces "approved claim for this item" and
  // "item in custody or claimed", and stamps custodian_id = auth.uid(). Only
  // the SHA-256 digest is stored; the plaintext code is returned exactly once
  // for delivery to the recipient.
  async generateCode(itemId, claimId) {
    if (!claimId) throw new Error('A handover code requires an approved claim')

    const { data, error } = await supabase.rpc('create_handover', {
      p_item_id: itemId,
      p_claim_id: claimId,
      p_ttl_hours: 24,
    })

    if (error) throw error
    return data // plaintext code, never the hash
  },

  // Verify handover code (staff only).
  //
  // Sprint 11: this is a READ-ONLY check and does not consume the code —
  // markIdVerified() performs the single atomic completion. Returns false for
  // a wrong code (the failed attempt is recorded for rate limiting).
  async verifyCode(handoverId, code) {
    const { data, error } = await supabase.rpc('verify_handover_code', {
      p_handover_id: handoverId,
      p_code: code,
    })

    if (error) throw error
    return data
  },

  // Complete the handover (staff only).
  //
  // Sprint 11: one atomic RPC consumes the code, closes the handover and marks
  // the item 'returned' together, so those two states cannot diverge. It
  // returns false (rather than raising) for a wrong code so the recorded
  // attempt is committed; surface that as a normal error to the caller.
  async markIdVerified(handoverId, code, remarks = '') {
    const { data, error } = await supabase.rpc('mark_handover_verified', {
      p_handover_id: handoverId,
      p_code: code,
      p_remarks: { remarks }
    })

    if (error) throw error
    if (data !== true) throw new Error('Invalid handover code')
    return true
  },

  // Get handover history for an item
  //
  // handover_code_hash is deliberately NOT selected: a 6-digit code's SHA-256
  // digest is trivially brute-forced offline, which would bypass the online
  // attempt limit enforced inside verify_handover_code().
  async getHistory(itemId) {
    const { data, error } = await supabase
      .from('handovers')
      .select(`
        id, item_id, claim_id, custodian_id, handover_status,
        handed_over_at, expires_at, used, used_at, created_at,
        profiles!custodian_id (full_name)
      `)
      .eq('item_id', itemId)
      .order('created_at', { ascending: false })

    if (error) throw error
    return data
  },
}

/**
 * Audit Log Services - Read-only access
 */
export const auditService = {
  // Get audit logs for an item
  async getLogs(itemId) {
    const { data, error } = await supabase
      .from('audit_logs')
      .select(`
        *,
        profiles!actor_id (full_name, role)
      `)
      .eq('entity_id', itemId)
      .order('created_at', { ascending: false })

    if (error) throw error
    return data
  },

  // Get recent activity
  async getRecent(limit = 20) {
    const { data, error } = await supabase
      .from('audit_logs')
      .select(`
        *,
        profiles!actor_id (full_name, role)
      `)
      .order('created_at', { ascending: false })
      .limit(limit)

    if (error) throw error
    return data
  },
}

/**
 * Profile Services
 */
export const profileService = {
  // Get current user profile
  async getCurrentProfile() {
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return null

    const { data, error } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', user.id)
      .single()

    if (error) throw error
    return data
  },

  // Update profile
  async updateProfile(userId, updates) {
    const { data, error } = await supabase
      .from('profiles')
      .update(updates)
      .eq('id', userId)
      .select()
      .single()

    if (error) throw error
    return data
  },
}

export default {
  itemService,
  claimService,
  handoverService,
  auditService,
  profileService,
}
