import os

path = r'c:\Projects\FindMyItem\server\index.js'
with open(path, 'r', encoding='utf-8') as f:
    code = f.read()

import_target = "import { FOUND_ORIGINALS_BUCKET, processAndUploadItemPhoto } from '../src/services/photoPipeline.js'"
import_replacement = import_target + "\nimport { processAndUploadEvidence, getEvidenceSignedUrl } from '../src/services/evidenceService.js'"

route_target = '''app.post(
  '/api/uploads/item-photo','''

route_addition = '''app.post(
  '/api/uploads/claim-evidence',
  authenticate,
  express.raw({
    type: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf', 'application/octet-stream'],
    limit: '5mb',
  }),
  async (req, res) => {
    try {
      const filename = String(req.query.filename || req.headers['x-filename'] || 'evidence')
      const result = await processAndUploadEvidence(req.body, {
        userId: req.auth.userId,
        filename,
      })
      return res.status(201).json({ success: true, data: result })
    } catch (err) {
      return res.status(400).json({
        success: false,
        error: err?.message || 'Failed to upload evidence.',
        code: ERROR_CODES.VALIDATION_ERROR,
      })
    }
  }
)

app.get(
  '/api/admin/evidence-url',
  authenticate,
  requireRole(['ADMIN', 'CUSTODIAN']),
  async (req, res) => {
    try {
      const path = String(req.query.path || '')
      if (!path) {
        return res.status(400).json({ success: false, error: 'Path is required.', code: ERROR_CODES.VALIDATION_ERROR })
      }
      const signedUrl = await getEvidenceSignedUrl(path, 300)
      if (!signedUrl) {
        return res.status(404).json({ success: false, error: 'Failed to generate signed URL.', code: ERROR_CODES.NOT_FOUND })
      }
      return res.json({ success: true, data: { signedUrl } })
    } catch (err) {
      return res.status(500).json({ success: false, error: 'Internal error signing URL.', code: ERROR_CODES.INTERNAL_ERROR })
    }
  }
)

app.post(
  '/api/uploads/item-photo','''

if import_target in code and 'processAndUploadEvidence' not in code:
    code = code.replace(import_target, import_replacement)

if route_target in code and '/api/uploads/claim-evidence' not in code:
    code = code.replace(route_target, route_addition)

with open(path, 'w', encoding='utf-8') as f:
    f.write(code)

print("server/index.js updated successfully.")
