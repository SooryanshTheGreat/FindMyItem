import os

path = r'c:\Projects\FindMyItem\src\services\claimService.js'
with open(path, 'r', encoding='utf-8') as f:
    code = f.read()

triple = '''        verification_notes,
        admin_remarks,
        created_at,
        documentary_evidence_url, documentary_evidence_filename, documentary_evidence_size, documentary_evidence_mime_type,
        documentary_evidence_url, documentary_evidence_filename, documentary_evidence_size, documentary_evidence_mime_type,
        documentary_evidence_url, documentary_evidence_filename, documentary_evidence_size, documentary_evidence_mime_type,
'''
single = '''        verification_notes,
        admin_remarks,
        created_at,
        documentary_evidence_url, documentary_evidence_filename, documentary_evidence_size, documentary_evidence_mime_type,
'''

count = code.count(triple)
code = code.replace(triple, single)
print(f"Fixed {count} triple-duplicate blocks in claimService.js")

# Also check for double duplicates
double = '''        verification_notes,
        admin_remarks,
        created_at,
        documentary_evidence_url, documentary_evidence_filename, documentary_evidence_size, documentary_evidence_mime_type,
        documentary_evidence_url, documentary_evidence_filename, documentary_evidence_size, documentary_evidence_mime_type,
'''
count2 = code.count(double)
code = code.replace(double, single)
print(f"Fixed {count2} double-duplicate blocks in claimService.js")

with open(path, 'w', encoding='utf-8') as f:
    f.write(code)
