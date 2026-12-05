path = r'c:\Projects\FindMyItem\server\index.js'
with open(path, 'r', encoding='utf-8') as f:
    code = f.read()

old_route = '''app.post('/api/claims', authenticate, async (req, res) => {
  const { itemId, answers, proofUrl } = req.body || {}
  const result = await claimService.submitClaim({
    itemId,
    claimantId: req.auth.userId,
    answers,
    proofUrl,
  })
  return sendServiceResult(res, result, 201)
})'''

new_route = '''app.post('/api/claims', authenticate, async (req, res) => {
  const { itemId, answers, evidence } = req.body || {}
  const result = await claimService.submitClaim({
    itemId,
    claimantId: req.auth.userId,
    answers,
    evidence,
  })
  return sendServiceResult(res, result, 201)
})'''

if old_route in code:
    code = code.replace(old_route, new_route)

with open(path, 'w', encoding='utf-8') as f:
    f.write(code)

print("server/index.js claims route updated.")
