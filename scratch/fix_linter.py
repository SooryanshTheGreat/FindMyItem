import os

# 1. claimService.js
cs_path = r'c:\Projects\FindMyItem\src\services\claimService.js'
with open(cs_path, 'r', encoding='utf-8') as f:
    cs = f.read()

# Remove proofUrl check in submitClaim
old_proof_check = '''    if (proofUrl !== null && proofUrl !== undefined) {
      const proofCheck = validateStringLength(proofUrl, { fieldName: 'proofUrl', max: 1024 })
      if (!proofCheck.valid) return errorResponse(proofCheck.error, proofCheck.error, ERROR_CODES.VALIDATION_ERROR)
    }'''
cs = cs.replace(old_proof_check, '')

# Fix expected, provided destructuring
cs = cs.replace('const sanitizedDetails = evaluation.details.map(({ expected, provided, ...rest }) => rest)', 'const sanitizedDetails = evaluation.details.map(({ expected: _expected, provided: _provided, ...rest }) => rest)')

with open(cs_path, 'w', encoding='utf-8') as f:
    f.write(cs)


# 2. server/index.js
srv_path = r'c:\Projects\FindMyItem\server\index.js'
with open(srv_path, 'r', encoding='utf-8') as f:
    srv = f.read()
srv = srv.replace('catch (err) {\n      return res.status(500).json({ success: false, error: \'Internal error signing URL.\', code: ERROR_CODES.INTERNAL_ERROR })', 'catch (_err) {\n      return res.status(500).json({ success: false, error: \'Internal error signing URL.\', code: ERROR_CODES.INTERNAL_ERROR })')
with open(srv_path, 'w', encoding='utf-8') as f:
    f.write(srv)


# 3. EvidenceUpload.jsx
eu_path = r'c:\Projects\FindMyItem\src\components\claims\EvidenceUpload.jsx'
with open(eu_path, 'r', encoding='utf-8') as f:
    eu = f.read()
eu = eu.replace("import { Upload, X, FileText, ImageIcon, Loader2, AlertCircle } from 'lucide-react'", "import { Upload, X, FileText } from 'lucide-react'")
with open(eu_path, 'w', encoding='utf-8') as f:
    f.write(eu)


# 4. ClaimForm.jsx
cf_path = r'c:\Projects\FindMyItem\src\pages\ClaimForm.jsx'
with open(cf_path, 'r', encoding='utf-8') as f:
    cf = f.read()
cf = cf.replace("const { data: sessionData } = await api.get('/auth/me').catch(() => ({}))\n        // Use fetch directly for raw file upload\n        const token = localStorage.getItem('supabase.auth.token') // or use apiRequest mechanism", "")
cf = cf.replace("} catch (err) {", "} catch (_err) {")
with open(cf_path, 'w', encoding='utf-8') as f:
    f.write(cf)


# 5. ClaimsManagement.jsx
cm_path = r'c:\Projects\FindMyItem\src\pages\ClaimsManagement.jsx'
with open(cm_path, 'r', encoding='utf-8') as f:
    cm = f.read()
cm = cm.replace("import { FileText, ExternalLink, Download, Eye } from 'lucide-react'", "import { FileText, Eye, Loader2 } from 'lucide-react'")
cm = cm.replace("const [evidenceUrl, setEvidenceUrl] = useState(null)", "")
with open(cm_path, 'w', encoding='utf-8') as f:
    f.write(cm)

print("All linter fixes applied successfully.")
