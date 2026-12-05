import os

# 1. server/index.js
srv_path = r'c:\Projects\FindMyItem\server\index.js'
with open(srv_path, 'r', encoding='utf-8') as f:
    srv = f.read()
srv = srv.replace('catch (_err) {', 'catch (_) {')
with open(srv_path, 'w', encoding='utf-8') as f:
    f.write(srv)

# 2. ClaimForm.jsx
cf_path = r'c:\Projects\FindMyItem\src\pages\ClaimForm.jsx'
with open(cf_path, 'r', encoding='utf-8') as f:
    cf = f.read()
cf = cf.replace('const { data: sessionData } = await api.get(\'/auth/me\').catch(() => ({})) // just to get token or session\n        // Use fetch directly for raw file upload\n        const token = localStorage.getItem(\'supabase.auth.token\') // or use apiRequest mechanism', '')
cf = cf.replace('catch (_err) {', 'catch (_unused) {')
with open(cf_path, 'w', encoding='utf-8') as f:
    f.write(cf)

# 3. ClaimsManagement.jsx
cm_path = r'c:\Projects\FindMyItem\src\pages\ClaimsManagement.jsx'
with open(cm_path, 'r', encoding='utf-8') as f:
    cm = f.read()
cm = cm.replace('    setEvidenceUrl(null)', '')
with open(cm_path, 'w', encoding='utf-8') as f:
    f.write(cm)

print("Linter cleanup complete.")
