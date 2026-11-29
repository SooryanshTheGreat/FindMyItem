# Team Tasks & Responsibilities

## Person 1: Member Frontend & UI
- [ ] Create shared UI components (Button, Input, Card, Modal, Table).
- [ ] Implement Member Dashboard.
- [ ] Implement Item Reporting forms (Lost/Found).
- [ ] Implement "My Reports" and "My Claims" pages.

## Person 2: Supabase & Backend
- [ ] Setup Supabase project.
- [ ] Apply `schema.sql`.
- [ ] Setup Authentication (Login/Register).
- [ ] Configure RLS policies.
- [ ] Implement database service functions in `src/services/`.

## Person 3: Matching Engine & Claims
- [ ] Implement weighted matching logic.
- [ ] Create "Possible Matches" view.
- [ ] Implement Claim submission flow.
- [ ] Implement ownership verification UI.

## Person 4: Admin & Inventory
- [ ] Implement Admin Dashboard with Recharts.
- [ ] Implement Claims Review interface.
- [ ] Implement Inventory Management (Tags, Shelf locations).
- [ ] Implement Audit Log viewer.

## Person 5: Integration & Handover
- [ ] Implement Handover verification logic.
- [ ] Setup Routing and Protected Routes.
- [ ] Final testing and GitHub Pages + backend deployment.
- [ ] Seed demo data.

## Branching Strategy
- `main`: Production-ready code.
- `develop`: Integration branch.
- `feature/[module-name]`: Individual features.
