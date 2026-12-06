# Find MY Item — Demo Rehearsal Script

## 1. Reset Before Each Run
```bash
ALLOW_DESTRUCTIVE_DB_TESTS=1 npm run demo:reset
```
Restores the seeded demo state (12 active found items, 8 lost items, 3 pending / 1 admin_review / 1 rejected claims, and 2+ unclaimed items) without deleting `audit_logs` or the 10 returned items.

## 2. Demo Logins (Password in `.env.local` -> `DEMO_PASSWORD`)
| Role | Email | Landing Route |
| --- | --- | --- |
| Student 1 (`MEMBER`, High match on Black boAt Airdopes case) | `student1@demo.local` | `/member` |
| Campus Desk Custodian (`CUSTODIAN` — Arjun Malhotra) | `demo.custodian@demo.local` | `/custodian/handover` |
| Second Custodian (`CUSTODIAN` — Farhan Sheikh) | `demo.custodian2@demo.local` | `/custodian/handover` |
| Administrator (`ADMIN` — Meera Kulkarni) | `demo.admin@demo.local` | `/admin` |

## 3. Live Demo Click Path
1. **Student (`student1@demo.local`)**:
   - Visit `/login` -> sign in -> lands on `/member`.
   - Go to `/matches` -> pick **"Black boAt Airdopes case"** -> note High match -> click **Claim This Item** -> answer both private questions -> **Submit Claim**.
2. **Admin (`demo.admin@demo.local`)**:
   - Open `/admin/claims` -> click **Verify** -> **Approve & Issue OTP**.
3. **Custodian (`demo.custodian@demo.local`)**:
   - Open `/custodian/handover` -> enter Claim ID + 6-digit OTP -> **Verify Handover**.
4. **Proxy Flow**:
   - Log an item on behalf of `"Rahul Verma"` (`12622756`, unclaimed) or have Rahul register with `12622756` to auto-link his item and karma.
