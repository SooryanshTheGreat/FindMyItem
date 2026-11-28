# Project Architecture - Find My Item

## 1. Tech Stack
- **Frontend**: React (Vite), Tailwind CSS, Lucide React.
- **Backend/Database**: Supabase (PostgreSQL, Auth, Storage, RLS).
- **State Management**: React Context API for Auth and Global State.
- **Routing**: React Router v6.

## 2. System Components
- **Matching Engine**: Client-side logic (or Edge Functions) that calculates similarity scores between lost and found items.
- **Inventory Ledger**: A database-driven record of every item's physical location and custody status.
- **Audit System**: Trigger-based or application-level logging for all critical state changes.

## 3. Data Flow
1. User submits a report (Lost/Found).
2. System runs matching algorithm against existing records.
3. User views matches and submits a Claim.
4. Admin reviews Claim and approves.
5. Custodian performs Handover using a generated code.
6. Audit log records every step.

## 4. Security (RLS)
- **Profiles**: Users can read all profiles, but only update their own.
- **Items**: 
    - Public fields (title, category, color) readable by all.
    - Private fields (hidden details) readable only by finders, admins, and approved claimants.
- **Claims**: Readable by claimant and admins.
- **Audit Logs**: Readable by admins only.
