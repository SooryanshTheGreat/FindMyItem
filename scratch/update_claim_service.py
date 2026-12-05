import os

path = r'c:\Projects\FindMyItem\src\services\claimService.js'
with open(path, 'r', encoding='utf-8') as f:
    code = f.read()

mask_helper = '''
function maskVerificationNotes(notes) {
  if (!notes) return '—'
  return '*** [Hidden Private Answer] ***'
}
'''

# Check if maskVerificationNotes already exists
if 'function maskVerificationNotes' not in code:
    # Insert near top after normalizeText
    code = code.replace(
        'function normalizeText(text) {',
        mask_helper + '\nfunction normalizeText(text) {'
    )

# Replace getClaimById return and sanitize
old_get_claim = '''    if (error || !data) {
      return errorResponse(error || 'Claim not found.', 'Claim not found.', ERROR_CODES.NOT_FOUND)
    }

    return successResponse(data)'''

new_get_claim = '''    if (error || !data) {
      return errorResponse(error || 'Claim not found.', 'Claim not found.', ERROR_CODES.NOT_FOUND)
    }

    data.verification_notes = maskVerificationNotes(data.verification_notes)
    return successResponse(data)'''

code = code.replace(old_get_claim, new_get_claim)

with open(path, 'w', encoding='utf-8') as f:
    f.write(code)

print("claimService.js updated successfully.")
