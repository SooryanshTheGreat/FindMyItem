# Find MY Item — Demo Rehearsal Script

## 1. Reset Before Each Run
```bash
ALLOW_DESTRUCTIVE_DB_TESTS=1 npm run demo:reset
```
Clears only the demo accounts' claims, handovers, and OTP lockouts and restores item statuses (`reported` / `in_stock`) without deleting `audit_logs`.

## 2. Demo Logins (Shared Password: `DemoPass123!`)
| Role | Email | Landing Route |
| --- | --- | --- |
| Claimant (`MEMBER`) | `demo.claimant@demo.local` | `/member` |
| Desk Custodian (`CUSTODIAN`) | `demo.custodian@demo.local` | `/custodian/handover` |
| Administrator (`ADMIN`) | `demo.admin@demo.local` | `/admin` |

## 3. Exact Click Path
1. **Claimant (`demo.claimant@demo.local`)**:
   - Visit `/login` -> sign in -> lands on `/member`.
   - Go to `/matches` -> pick **"Black wireless earbuds"** -> note High match **"Black earbuds with charging case"**.
   - Click **Claim This Item** (`/claim/:itemId`) -> answer Q1: `Silver star sticker`, Q2: `Left medium silicone tip` -> **Submit Claim**.
   - Confirm `/my-claims` shows `pending`. Sign out cleanly via profile menu -> **Sign Out**.
2. **Admin (`demo.admin@demo.local`)**:
   - Visit `/login` -> sign in -> lands on `/admin`.
   - Open `/admin/claims` -> click **Verify** on the pending claim -> confirm ownership score is High -> enter optional remarks -> click **Approve & Issue OTP**.
   - Copy/read the 6-digit OTP displayed once on screen.
   - *(Note: The 6-digit OTP is read aloud by the admin to the claimant at the desk because SMS/email delivery is out of scope for this hackathon build.)*
   - Sign out.
3. **Custodian (`demo.custodian@demo.local`)**:
   - Visit `/login` -> sign in -> lands on `/custodian/handover`.
   - Select or paste the Claim ID -> enter the 6-digit OTP -> confirm ID checked -> click **Verify Handover**.
   - Status transitions to `completed` (claim) and `returned` (item).
4. **Audit Verification (`demo.admin@demo.local`)**:
   - Open `/admin/audit` to show `claim_decided`, `handover_created`, `item_status_changed`, and `handover_verified` with zero plaintext OTPs.
