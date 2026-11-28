# API Contracts - Find My Item

## Authentication Endpoints
- `POST /auth/signin` - Login with email/password
- `POST /auth/signup` - Register with email/password
- `POST /auth/signout` - Logout

## Item Endpoints
- `GET /items` - List items with filters
- `GET /items/:id` - Get single item details
- `POST /items` - Create new item report
- `PATCH /items/:id` - Update item status/private details

## Claim Endpoints
- `POST /claims` - Submit ownership claim
- `GET /claims/item/:itemId` - Get claims for item
- `PATCH /claims/:id` - Update claim status (admin)

## Handover Endpoints
- `POST /handovers/generate` - Generate handover code
- `POST /handovers/verify` - Verify handover code
- `POST /handovers/mark-verified` - Mark ID verified

## Audit Endpoints
- `GET /audit/logs` - Get audit logs (admin only)
- `GET /audit/recent` - Get recent activity

## Supabase RLS Policies
- Profiles: SELECT for all, UPDATE own only
- Items: SELECT for all, INSERT by reporter, UPDATE by admin/custodian
- Claims: SELECT by claimant/admin, INSERT by claimant
- Audit Logs: SELECT by admin only