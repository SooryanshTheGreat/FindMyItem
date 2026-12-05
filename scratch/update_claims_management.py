import os

path = r'c:\Projects\FindMyItem\src\pages\ClaimsManagement.jsx'
with open(path, 'r', encoding='utf-8') as f:
    code = f.read()

# Add imports
import_target = "import { api } from '../lib/api'"
import_replacement = "import { api } from '../lib/api'\nimport { FileText, ExternalLink, Download, Eye } from 'lucide-react'"

# Add state
state_target = "const [busy, setBusy] = useState(false)"
state_replacement = "const [busy, setBusy] = useState(false)\n  const [evidenceUrl, setEvidenceUrl] = useState(null)\n  const [loadingEvidence, setLoadingEvidence] = useState(false)"

# Add fetchEvidenceUrl function
func_target = "const openVerificationPanel = async (claimId, { preserveOtp = false } = {}) => {"
func_addition = '''  const fetchEvidenceUrl = async (path) => {
    if (!path) return
    setLoadingEvidence(true)
    const res = await api.get(`/admin/evidence-url?path=${encodeURIComponent(path)}`)
    setLoadingEvidence(false)
    if (res.success) {
      setEvidenceUrl(res.data.signedUrl)
      window.open(res.data.signedUrl, '_blank')
    } else {
      toast.error('Failed to load evidence URL')
    }
  }

'''

# Update openVerificationPanel to reset evidence state
open_panel_update = '''    const res = await api.get(`/admin/claims/${claimId}`)
    setEvidenceUrl(null)
    if (res.success) {'''

# Replace evaluation details section (lines 249-304 approx)
# I'll target the whole {Array.isArray(detail.verification?.evaluation?.details) ... } block

old_eval_section = '''              {Array.isArray(detail.verification?.evaluation?.details) &&
              detail.verification.evaluation.details.length > 0 ? (
                <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                  {detail.verification.evaluation.details.map((entry, idx) => {
                    const qScore = Number.isFinite(Number(entry.score)) ? Number(entry.score) : 0
                    const formatVal = (val) => {
                      if (val === null || val === undefined || val === '') return '—'
                      if (typeof val === 'object') return JSON.stringify(val)
                      return String(val)
                    }
                    return (
                      <div
                        key={idx}
                        className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-3 text-xs space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-800 dark:text-slate-100">
                            {entry.question || `Question ${idx + 1}`}
                          </span>
                          <span
                            className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                              entry.matched
                                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300'
                                : 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300'
                            }`}
                          >
                            {qScore}% · {entry.matched ? 'Matched' : 'Mismatch'}
                          </span>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-slate-600 dark:text-slate-300">
                          <div>
                            <span className="text-slate-400 dark:text-slate-400">Expected: </span>
                            <span className="font-medium text-slate-800 dark:text-slate-200 break-words">
                              {formatVal(entry.expected)}
                            </span>
                          </div>
                          <div>
                            <span className="text-slate-400 dark:text-slate-400">Provided: </span>
                            <span className="font-medium text-slate-800 dark:text-slate-200 break-words">
                              {formatVal(entry.provided)}
                            </span>
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>
              ) : (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {Array.isArray(detail.claim.answers) && detail.claim.answers.length > 0
                    ? detail.claim.answers
                        .map((a) => `${a.question || 'Answer'}: ${a.answer || '—'}`)
                        .join(' · ')
                    : 'No verification answers submitted.'}
                </p>
              )}'''

new_eval_section = '''              {Array.isArray(detail.verification?.evaluation?.details) &&
              detail.verification.evaluation.details.length > 0 ? (
                <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                  {detail.verification.evaluation.details.map((entry, idx) => {
                    const qScore = Number.isFinite(Number(entry.score)) ? Number(entry.score) : 0
                    return (
                      <div
                        key={idx}
                        className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-3 text-xs space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-800 dark:text-slate-100">
                            {entry.question || `Question ${idx + 1}`}
                          </span>
                          <span
                            className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                              entry.matched
                                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300'
                                : 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300'
                            }`}
                          >
                            {qScore}% · {entry.matched ? 'Matched' : 'Mismatch'}
                          </span>
                        </div>
                        <p className="text-[10px] text-slate-500 dark:text-slate-400 italic">
                          Raw answers hidden for security. Evaluate based on match score and documentary evidence.
                        </p>
                      </div>
                    )
                  })}
                </div>
              ) : (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  No structured verification answers available.
                </p>
              )}

              {detail.claim.documentary_evidence_url && (
                <div className="mt-4 p-3 rounded-lg border border-primary-100 dark:border-primary-900/30 bg-primary-50/30 dark:bg-primary-950/10 space-y-2">
                  <p className="font-semibold text-xs text-primary-900 dark:text-primary-300 flex items-center gap-1.5">
                    <FileText className="h-3.5 w-3.5" />
                    Documentary Evidence
                  </p>
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                        {detail.claim.documentary_evidence_filename || 'evidence_file'}
                      </p>
                      <p className="text-[10px] text-slate-500 dark:text-slate-400">
                        {detail.claim.documentary_evidence_mime_type} • {(Number(detail.claim.documentary_evidence_size || 0) / 1024).toFixed(1)} KB
                      </p>
                    </div>
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={loadingEvidence}
                      onClick={() => fetchEvidenceUrl(detail.claim.documentary_evidence_url)}
                      className="shrink-0 gap-1.5"
                    >
                      {loadingEvidence ? <Loader2 className="h-3 w-3 animate-spin" /> : <Eye className="h-3 w-3" />}
                      View
                    </Button>
                  </div>
                </div>
              )}'''

code = code.replace(import_target, import_replacement)
code = code.replace(state_target, state_replacement)
code = code.replace(func_target, func_addition + func_target)
code = code.replace('const res = await api.get(`/admin/claims/${claimId}`)\n    if (res.success) {', open_panel_update)
code = code.replace(old_eval_section, new_eval_section)

with open(path, 'w', encoding='utf-8') as f:
    f.write(code)

print("ClaimsManagement.jsx updated successfully.")
