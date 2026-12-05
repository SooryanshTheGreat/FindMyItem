import os
import re

path = r'c:\Projects\FindMyItem\src\services\claimService.js'
with open(path, 'r', encoding='utf-8') as f:
    code = f.read()

# 1. Improved maskVerificationNotes
mask_helper = '''
function maskVerificationNotes(notes) {
  if (!notes) return '—'
  return '*** [Answer Hidden for Security] ***'
}
'''

if 'function maskVerificationNotes' not in code:
    code = code.replace('function normalizeText(text) {', mask_helper + '\nfunction normalizeText(text) {')

# 2. Update SELECT lists to include evidence columns
evidence_cols = "documentary_evidence_url, documentary_evidence_filename, documentary_evidence_size, documentary_evidence_mime_type"

# Update listClaims select
code = code.replace(
    'verification_notes,\n        admin_remarks,\n        created_at,',
    f'verification_notes,\n        admin_remarks,\n        created_at,\n        {evidence_cols},'
)

# Update getPendingClaims select
code = code.replace(
    'verification_notes,\n        admin_remarks,\n        created_at,',
    f'verification_notes,\n        admin_remarks,\n        created_at,\n        {evidence_cols},'
)

# Update getClaimsByUser select
code = code.replace(
    'verification_notes,\n        admin_remarks,\n        created_at,',
    f'verification_notes,\n        admin_remarks,\n        created_at,\n        {evidence_cols},'
)

# 3. Update submitClaim to handle evidence object
old_submit_params = '''export async function submitClaim({
  itemId,
  claimantId,
  answers,
  proofUrl = null,
}) {'''

new_submit_params = '''export async function submitClaim({
  itemId,
  claimantId,
  answers,
  evidence = null,
}) {'''

code = code.replace(old_submit_params, new_submit_params)

# Update serializedAnswers logic in submitClaim
old_serialized = '''    const serializedAnswers =
      typeof answers === 'string'
        ? proofUrl
          ? JSON.stringify({ response: answers.trim(), proof_url: proofUrl })
          : answers.trim()
        : JSON.stringify(proofUrl ? { answers, proof_url: proofUrl } : answers)'''

new_serialized = '''    const serializedAnswers =
      typeof answers === 'string'
        ? answers.trim()
        : JSON.stringify(answers)'''

code = code.replace(old_serialized, new_serialized)

# Update INSERT in submitClaim
old_insert = '''      .insert({
        item_id: itemCheck.value,
        claimant_id: claimantCheck.value,
        claim_status: CLAIM_STATUSES.PENDING,
        verification_notes: serializedAnswers,
      })'''

new_insert = '''      .insert({
        item_id: itemCheck.value,
        claimant_id: claimantCheck.value,
        claim_status: CLAIM_STATUSES.PENDING,
        verification_notes: serializedAnswers,
        documentary_evidence_url: evidence?.url || null,
        documentary_evidence_filename: evidence?.filename || null,
        documentary_evidence_size: evidence?.size || null,
        documentary_evidence_mime_type: evidence?.mimeType || null,
      })'''

code = code.replace(old_insert, new_insert)

# 4. Apply masking to all result sets
# getClaimsByUser
code = code.replace(
    'return successResponse(data || [])',
    'const sanitized = (data || []).map(c => ({ ...c, verification_notes: maskVerificationNotes(c.verification_notes) }));\n    return successResponse(sanitized)'
)

# listClaims (enriched mapping)
code = code.replace(
    'const enriched = claims.map((c) => ({',
    'const enriched = claims.map((c) => ({\n      ...c,\n      verification_notes: maskVerificationNotes(c.verification_notes),'
)

# getPendingClaims
code = code.replace(
    'return successResponse(data || [])',
    'const sanitized = (data || []).map(c => ({ ...c, verification_notes: maskVerificationNotes(c.verification_notes) }));\n    return successResponse(sanitized)'
)

# validateOwnershipAnswers select
code = code.replace(
    'verification_notes,\n        item:items!item_id (id, title, category, hidden_details)',
    f'verification_notes,\n        {evidence_cols},\n        item:items!item_id (id, title, category, hidden_details)'
)

with open(path, 'w', encoding='utf-8') as f:
    f.write(code)

print("claimService.js updated comprehensively.")
