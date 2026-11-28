import { useAuth } from './useAuth.js'

/**
 * usePermissions — role-based access checks for the UI layer.
 *
 * Role ladder: member < custodian < admin.
 * - Members: no custodian/admin functionality.
 * - Custodians: staff features, no admin features.
 * - Admins: everything.
 *
 * FAIL-CLOSED: while the profile/role has not been confirmed (`ready` is
 * false or role is null) every check returns false. The browser-side role
 * is advisory only — real enforcement happens in Postgres via RLS
 * policies and SECURITY DEFINER guards (see docs/DATABASE.md).
 */
const ROLE_RANK = { member: 1, custodian: 2, admin: 3 }

export function usePermissions() {
  const { role, ready } = useAuth()

  if (!ready || !role) {
    return { role: null, isStaff: false, isAdmin: false, canAccess: () => false }
  }

  const rank = ROLE_RANK[role] ?? 0

  return {
    role,
    isStaff: rank >= ROLE_RANK.custodian, // custodian or admin
    isAdmin: rank >= ROLE_RANK.admin,
    /** canAccess('admin') / canAccess('custodian') / canAccess('member'). */
    canAccess: (targetRole) => rank >= (ROLE_RANK[targetRole] ?? Infinity),
  }
}
