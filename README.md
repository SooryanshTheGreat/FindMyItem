# Find My Item - Campus Lost & Found Platform

## Hackathon Project - 10 Hours

### Overview
Find My Item is a responsive web application that connects campus members who lose belongings with those who find them, replacing WhatsApp messages and notice boards with a centralized digital platform.

### Tech Stack
- **Frontend**: React, Vite, JavaScript, Tailwind CSS, React Router, Lucide React, Recharts, Sonner
- **Backend**: Supabase (PostgreSQL, Auth, Storage, RLS)
- **Deployment**: Vercel + GitHub

### Key Features
1. **Authentication**: Supabase Auth with role-based access (Member, Custodian, Admin)
2. **Item Reporting**: Report lost/found items with photos and details
3. **Matching Engine**: Weighted similarity scoring (category mandatory + title/colour/brand/date/location)
4. **Ownership Verification**: Claim submission with private question-based verification
5. **Handover**: One-time code verification for item collection
6. **Inventory Management**: Tag numbers, shelf locations, status tracking
7. **Audit Trail**: Append-only log of all status changes
8. **Admin Dashboard**: Statistics, claims review, reconciliation

### User Roles
- **Member**: Report items, browse, claim, track reports/claims
- **Custodian**: Receive items, assign tags, verify handovers
- **Administrator**: Review claims, manage inventory, view audit logs

### Project Structure
```
find-my-item/
├── public/
├── src/
│   ├── assets/
│   ├── components/         # Shared UI components
│   │   ├── common/         # Button, Input, Card, Modal, Table, StatusBadge
│   │   ├── layout/         # NavBar, Sidebar
│   │   ├── forms/          # Forms components
│   │   └── dashboard/      # Dashboard-specific components
│   ├── pages/              # Page components by role
│   │   ├── auth/           # Login, Register
│   │   ├── member/         # Dashboard, Browse, Report
│   │   ├── custodian/      # Incoming items, Inventory, Handover
│   │   └── admin/          # Dashboards, Management
│   ├── services/           # Supabase service functions
│   ├── hooks/              # Custom React hooks (useAuth)
│   ├── contexts/           # React contexts (AuthContext)
│   ├── lib/                # Utilities
│   ├── utils/              # Helper functions
│   ├── App.jsx             # Main app with routing
│   └── main.jsx            # Entry point
├── supabase/
│   ├── schema.sql          # Database schema
│   ├── seed.sql            # Demo data
│   └── README.md           # Database docs
├── docs/
│   ├── REQUIREMENTS.md     # Project requirements
│   ├── ARCHITECTURE.md     # System architecture
│   ├── DATABASE.md         # Database schema details
│   ├── API_CONTRACTS.md    # API endpoints and RLS policies
│   ├── TEAM_TASKS.md       # Team responsibilities
│   └── HACKATHON_TIMELINE.md
├── .env.example            # Environment variables template
├── .gitignore              # Git ignore rules
├── AGENTS.md               # Subagent configuration
├── package.json            # Project dependencies
└── vite.config.js          # Vite configuration
```

### Getting Started
```bash
# 1. Install dependencies
npm install

# 2. Configure environment variables
cp .env.example .env
# Fill in VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY

# 3. Apply database schema
# Run supabase/schema.sql against your Supabase project

# 4. Start development server
npm run dev

# 5. Build for production
npm run build
```

### Demo Accounts (for presentation)
- **Member**: testmember@test.com / password123
- **Custodian**: testcustodian@test.com / password123
- **Admin**: testadmin@test.com / password123

### Deployment
This project is configured for Vercel deployment. Connect your GitHub repository to Vercel and the app will deploy automatically.

### Development Team
- Person 1: Member frontend and UI
- Person 2: Supabase database, authentication and backend
- Person 3: Matching engine and claims
- Person 4: Admin and inventory
- Person 5: Integration, testing and deployment