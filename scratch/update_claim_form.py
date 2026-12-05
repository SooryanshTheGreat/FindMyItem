path = r'c:\Projects\FindMyItem\src\pages\ClaimForm.jsx'
with open(path, 'r', encoding='utf-8') as f:
    code = f.read()

# Add import
import_target = "import { api } from '../lib/api'"
import_replacement = "import { api } from '../lib/api'\nimport { EvidenceUpload } from '../components/claims/EvidenceUpload'"

# Update state
state_target = "const [proofUrl, setProofUrl] = useState('')"
state_replacement = "const [evidenceFile, setEvidenceFile] = useState(null)"

# Update handleSubmit upload logic
old_submit_body = '''    const res = await api.post('/claims', {
      itemId,
      answers: formattedAnswers,
      proofUrl: proofUrl.trim() || null,
    })'''

new_submit_body = '''    let uploadedEvidence = null
    if (evidenceFile) {
      try {
        const { data: sessionData } = await api.get('/auth/me').catch(() => ({})) // just to get token or session
        // Use fetch directly for raw file upload
        const token = localStorage.getItem('supabase.auth.token') // or use apiRequest mechanism
        // Actually, let's use the standard apiRequest with raw body
        const { supabase } = await import('../lib/supabase')
        const { data: sess } = await supabase.auth.getSession()
        const accessToken = sess?.session?.access_token

        const uploadRes = await fetch(`/api/uploads/claim-evidence?filename=${encodeURIComponent(evidenceFile.name)}`, {
          method: 'POST',
          headers: {
            'Content-Type': evidenceFile.type || 'application/octet-stream',
            ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
          },
          body: evidenceFile,
        })
        const uploadJson = await uploadRes.json().catch(() => null)
        if (!uploadRes.ok || !uploadJson?.success) {
          setError(uploadJson?.error || 'Failed to upload documentary evidence.')
          toast.error(uploadJson?.error || 'Failed to upload documentary evidence.')
          setSubmitting(false)
          setStep(0)
          return
        }
        uploadedEvidence = uploadJson.data
      } catch (err) {
        setError('Failed to upload documentary evidence.')
        toast.error('Failed to upload documentary evidence.')
        setSubmitting(false)
        setStep(0)
        return
      }
    }

    const res = await api.post('/claims', {
      itemId,
      answers: formattedAnswers,
      evidence: uploadedEvidence,
    })'''

# Update review display step (step 1)
old_review_display = '''                {proofUrl.trim() && (
                  <div>
                    <dt className="text-xs text-[var(--text-muted)]">Documentary Proof URL</dt>
                    <dd className="font-medium text-[var(--text)] break-all">{proofUrl.trim()}</dd>
                  </div>
                )}'''

new_review_display = '''                {evidenceFile && (
                  <div>
                    <dt className="text-xs text-[var(--text-muted)]">Documentary Evidence</dt>
                    <dd className="font-medium text-[var(--text)]">{evidenceFile.name} ({(evidenceFile.size / 1024).toFixed(1)} KB)</dd>
                  </div>
                )}'''

# Update form field render
old_input_render = '''              <Input
                label="Documentary Proof URL (optional)"
                value={proofUrl}
                onChange={(e) => setProofUrl(e.target.value)}
                placeholder="https://..."
              />'''

new_input_render = '''              <EvidenceUpload
                initialFile={evidenceFile}
                onFileSelect={(file) => setEvidenceFile(file)}
                onClear={() => setEvidenceFile(null)}
              />'''

code = code.replace(import_target, import_replacement)
code = code.replace(state_target, state_replacement)
code = code.replace(old_submit_body, new_submit_body)
code = code.replace(old_review_display, new_review_display)
code = code.replace(old_input_render, new_input_render)

with open(path, 'w', encoding='utf-8') as f:
    f.write(code)

print("ClaimForm.jsx updated successfully.")
