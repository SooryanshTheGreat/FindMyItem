cm_path = r'c:\Projects\FindMyItem\src\pages\ClaimsManagement.jsx'
with open(cm_path, 'r', encoding='utf-8') as f:
    cm = f.read()
cm = cm.replace("    setEvidenceUrl(null)\n", "")
with open(cm_path, 'w', encoding='utf-8') as f:
    f.write(cm)

print("ClaimsManagement.jsx setEvidenceUrl removed.")
