# R.G. Simbulan Job Order Management System

Internal web application for managing furniture production job orders, staff workflow, and customer records at Simbulan Industries Philippines, Inc.

---

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Frontend | React 19 + Vite 6 (multi-page) |
| Backend / DB | Supabase (PostgreSQL + Edge Functions + Realtime) |
| Hosting | Vercel |
| Auth | Supabase Auth (email + password) |

---

## User Roles

| Role | Entry point | Access |
|------|------------|--------|
| **Admin** | `/src/admin/index.html` | User management, full job order view, reports |
| **Secretary** | `/src/secretary/index.html` | Create/manage job orders, assign departments, payments |
| **Staff** | `/src/staff/index.html` | View assigned production steps, update status, upload proofs |

---

## Local Development

### Prerequisites
- Node.js 20+
- A Supabase project (free tier works)

### Setup

```bash
# 1. Install dependencies
cd frontend
npm install

# 2. Set up environment variables
cp .env.example .env.local
# Edit .env.local with your Supabase project URL and anon key

# 3. Run migrations
# In the Supabase Dashboard → SQL Editor, run each file in
# frontend/supabase/ in numeric order (002 → 038)

# 4. Start the dev server
npm run dev
```

The app runs at `http://localhost:5173`.

---

## Running Tests

```bash
cd frontend
npm test
```

The test suite uses Node's built-in test runner — no extra setup required.  
All 32 tests must pass before merging.

---

## Project Structure

```
frontend/
├── src/
│   ├── main.jsx              # Login page entry
│   ├── login.css
│   ├── admin/                # Admin dashboard
│   │   ├── entry.jsx
│   │   ├── AdminApp.jsx
│   │   └── ...
│   ├── secretary/            # Secretary dashboard
│   │   ├── entry.jsx
│   │   ├── Dashboard.jsx     # Main secretary view (~3500 lines)
│   │   ├── supabaseStore.js  # Supabase data layer for secretary
│   │   └── ...
│   ├── staff/                # Staff dashboard
│   │   ├── entry.jsx
│   │   ├── StaffApp.jsx
│   │   └── ...
│   ├── shared/               # Cross-role components and utilities
│   │   ├── ErrorBoundary.jsx
│   │   ├── DashboardAnalytics.jsx
│   │   ├── AppAlert.jsx
│   │   └── ...
│   └── lib/                  # Pure JS utilities and hooks
│       ├── supabase.js       # Supabase client singleton
│       ├── appRole.js        # Role detection from JWT
│       ├── errorHandler.js   # Centralised error message utilities
│       ├── useAsync.js       # Generic async fetch hook
│       ├── webVitals.js      # Core Web Vitals reporting
│       └── ...
├── supabase/                 # SQL migration files (002–038)
│   └── functions/            # Supabase Edge Functions
├── public/
│   └── robots.txt
├── vercel.json               # Security headers + routing
├── vite.config.js
└── package.json
```

---

## Database Migrations

Migrations live in `frontend/supabase/` and are numbered sequentially.  
Always run them in order against the **same** Supabase project.

```
002 → normalized_tables
003 → job_order_primary_key
...
038 → notification_dismissals
```

> **Never skip a migration.** Each one builds on the previous schema.

---

## Deployment

### Vercel (Frontend)

```bash
# Deploy to production
vercel --prod

# Or via GitHub integration: push to main → Vercel auto-deploys
```

Required environment variables in Vercel Dashboard → Settings → Environment Variables:

| Variable | Where to find it |
|----------|-----------------|
| `VITE_SUPABASE_URL` | Supabase → Project Settings → API → Project URL (append `/rest/v1/`) |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Supabase → Project Settings → API → `anon` key |

### Supabase (Backend)

Edge Functions are deployed via the Supabase CLI:

```bash
npx supabase functions deploy account-login
npx supabase functions deploy account-management
```

---

## Pre-Deployment Checklist

- [ ] All 32 unit tests pass (`npm test`)
- [ ] `npm audit` shows no high/critical vulnerabilities
- [ ] Real credentials are **not** committed (check `.env.example`)
- [ ] Environment variables set in Vercel Dashboard
- [ ] All database migrations applied to production project
- [ ] Supabase API keys rotated if previously exposed
- [ ] Lighthouse score ≥ 90 on login page
- [ ] Tested on Chrome, Firefox, Safari, and mobile

---

## Performance Targets (Core Web Vitals)

| Metric | Target |
|--------|--------|
| LCP | < 2.5 s |
| CLS | < 0.1 |
| INP | < 200 ms |
| FCP | < 1.8 s |
| TTFB | < 800 ms |

Web Vitals are logged to the browser console in development automatically.

---

## Support

For internal issues, contact the development team.  
For Supabase-related errors, check the Supabase Dashboard → Logs.
