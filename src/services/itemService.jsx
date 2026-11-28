import { supabase } from '../lib/supabase'

/**
 * Item Services - CRUD operations for items
 */
export const itemService = {
  // Get all items with optional filters
  async getAll(filters = {}) {
    let query = supabase.from('items').select(`
      *,
      profiles!reporter_id (full_name)
    `)

    if (filters.type) {
      query = query.eq('type', filters.type)
    }
    if (filters.status) {
      query = query.eq('status', filters.status)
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
        profiles!reporter_id (full_name),
        claims (status, claimant_id)
      `)
      .eq('id', id)
      .single()

    if (error) throw error
    return data
  },

  // Create new item
  async create(itemData, reporterId) {
    const { data, error } = await supabase
      .from('items')
      .insert({
        ...itemData,
        reporter_id: reporterId,
        status: 'REPORTED',
      })
      .select()
      .single()

    if (error) throw error
    return data
  },

  // Update item status
  async updateStatus(id, newStatus, remarks = '') {
    const { data, error } = await supabase
      .from('items')
      .update({ status: newStatus })
      .eq('id', id)
      .select()
      .single()

    if (error) throw error

    // Add audit log
    await supabase.from('audit_logs').insert({
      item_id: id,
      action: 'status_change',
      new_status: newStatus,
      remarks,
    })

    return data
  },

  // Update item private details (only for found items)
  async updatePrivateDetails(id, privateDetails) {
    const { data, error } = await supabase
      .from('items')
      .update({ private_details: privateDetails })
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
  async submitClaim(claimData) {
    const { data, error } = await supabase
      .from('claims')
      .insert({
        ...claimData,
        status: 'PENDING',
      })
      .select()
      .single()

    if (error) throw error

    // Add audit log
    await supabase.from('audit_logs').insert({
      item_id: claimData.item_id,
      user_id: claimData.claimant_id,
      action: 'claim_submitted',
      remarks: `Claim submitted by ${claimData.claimant_id}`,
    })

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

  // Update claim status (admin only)
  async updateClaimStatus(claimId, newStatus, adminRemarks) {
    const { data, error } = await supabase
      .from('claims')
      .update({ status: newStatus, admin_remarks: adminRemarks })
      .eq('id', claimId)
      .select()
      .single()

    if (error) throw error

    // Add audit log
    await supabase.from('audit_logs').insert({
      item_id: data.item_id,
      user_id: data.claimant_id,
      action: 'claim_updated',
      previous_status: data.status,
      new_status: newStatus,
      remarks: adminRemarks,
    })

    return data
  },
}

/**
 * Handover Services - Manage item handovers
 */
export const handoverService = {
  // Generate handover code
  async generateCode(itemId, claimId = null) {
    // Generate a random 6-digit code
    const code = Math.floor(100000 + Math.random() * 900000).toString()

    const { data, error } = await supabase
      .from('handovers')
      .insert({
        item_id: itemId,
        claim_id: claimId,
        handover_code: code,
      })
      .select()
      .single()

    if (error) throw error
    return data
  },

  // Verify handover code
  async verifyCode(itemId, code) {
    const { data, error } = await supabase
      .from('handovers')
      .select(`
        *,
        profiles!custodian_id (full_name)
      `)
      .eq('item_id', itemId)
      .eq('handover_code', code)
      .single()

    if (error) throw error
    return data
  },

  // Mark ID verified
  async markIdVerified(itemId, verified = true) {
    const { data, error } = await supabase
      .from('handovers')
      .update({ id_verified: verified })
      .eq('item_id', itemId)
      .select()
      .single()

    if (error) throw error

    // Update item status to returned
    await supabase.from('items').update({ status: 'RETURNED' }).eq('id', itemId)

    // Add audit log
    await supabase.from('audit_logs').insert({
      item_id: itemId,
      action: 'handover_completed',
      new_status: 'RETURNED',
      remarks: 'Handover completed with ID verification',
    })

    return data
  },

  // Get handover history for an item
  async getHistory(itemId) {
    const { data, error } = await supabase
      .from('handovers')
      .select(`
        *,
        profiles!custodian_id (full_name),
        profiles!recipient_id (full_name)
      `)
      .eq('item_id', itemId)
      .order('timestamp', { ascending: false })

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
        profiles!user_id (full_name, role)
      `)
      .eq('item_id', itemId)
      .order('timestamp', { ascending: false })

    if (error) throw error
    return data
  },

  // Get recent activity
  async getRecent(limit = 20) {
    const { data, error } = await supabase
      .from('audit_logs')
      .select(`
        *,
        profiles!user_id (full_name, role)
      `)
      .order('timestamp', { ascending: false })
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