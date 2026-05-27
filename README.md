# ReviewReply

AI-powered Google review response tool for local businesses (barbers, cafes, salons, restaurants). Auto-drafts on-brand replies for every Google review. Owner approves with one tap.

---

## Quick start (local)

```bash
npm install
node seed.js      # create demo data
npm start         # http://localhost:3000
```

Demo login: `demo@reviewreply.app` / `demo1234`  
Admin panel: `http://localhost:3000/admin`

---

## Environment variables

Set these as Codespaces secrets (or in a `.env` file locally — **never commit it**):

| Variable | Description | Example |
|---|---|---|
| `ANTHROPIC_API_KEY` | Your Anthropic API key | `sk-ant-...` |
| `GOOGLE_CLIENT_ID` | Google OAuth client ID | `123456.apps.googleusercontent.com` |
| `GOOGLE_CLIENT_SECRET` | Google OAuth client secret | `GOCSPX-...` |
| `GOOGLE_REDIRECT_URI` | OAuth callback URL | `https://your-app.com/api/auth/google/callback` |
| `ADMIN_PASSWORD` | Password for `/admin` page | `hunter2` |
| `SESSION_SECRET` | (future use — set it now) | `random-64-char-string` |
| `MY_CONTACT_PHONE` | Your phone number (shown to expired users) | `+1 (555) 123-4567` |
| `MY_VENMO_HANDLE` | Your Venmo handle (shown to expired users) | `yourhandle` |
| `PORT` | HTTP port (optional, default 3000) | `3000` |

### Setting secrets in GitHub Codespaces

1. Go to **github.com → Settings → Codespaces → Secrets**
2. Add each variable above
3. Re-open your Codespace — secrets appear as `process.env.VAR_NAME`

---

## Google OAuth setup

You need a Google Cloud project with the **Business Profile API** enabled.

### Step 1 — Create a Google Cloud project

1. Go to [console.cloud.google.com](https://console.cloud.google.com)
2. Create a new project (or use an existing one)
3. Name it something like `ReviewReply`

### Step 2 — Enable APIs

In the Google Cloud Console, enable these APIs:

- **My Business Account Management API**
- **My Business Business Information API**
- **My Business Reviews API** (search "Google My Business API" — enable all Business Profile APIs)

### Step 3 — Create OAuth credentials

1. Go to **APIs & Services → Credentials**
2. Click **Create Credentials → OAuth client ID**
3. Application type: **Web application**
4. Add authorized redirect URIs:
   - Local: `http://localhost:3000/api/auth/google/callback`
   - Production: `https://your-codespace-url.app.github.dev/api/auth/google/callback`
5. Copy the **Client ID** and **Client Secret** → set as Codespaces secrets

### Step 4 — OAuth consent screen

1. Go to **APIs & Services → OAuth consent screen**
2. User type: **External**
3. Fill in app name, support email, developer email
4. Add scopes: `https://www.googleapis.com/auth/business.manage`
5. Add your own Gmail as a **test user** (required while app is in testing mode)

### Step 5 — Set GOOGLE_REDIRECT_URI

The redirect URI must **exactly match** what's in Google Cloud Console.

For Codespaces, find your URL in the browser and use:
```
https://<your-codespace>-3000.app.github.dev/api/auth/google/callback
```

---

## Running in Codespaces

```bash
npm install
npm run seed    # optional — creates demo data
npm start
```

Open the forwarded port (3000) in your browser. Make the port **public** so Google OAuth can redirect back.

> **Port visibility**: In VS Code Codespaces sidebar → Ports → right-click port 3000 → Port Visibility → Public

---

## Admin panel

Navigate to `/admin` and enter your `ADMIN_PASSWORD`.

**User management actions:**

| Button | What it does |
|---|---|
| `+1mo` | Extend paid_until by 1 month (from today or current paid_until, whichever is later) |
| `+3mo` | Extend by 3 months |
| `+1yr` | Extend by 1 year |
| `Unpaid` | Sets plan_status = 'expired', locks the account |
| `Note` | Add a freeform note (e.g. "Paid $29 cash 2026-05-27") |

All actions are logged in the `admin_log` table and shown in the "Recent activity" section.

**Manual payment workflow:**
1. User texts/Venmos you when their trial expires
2. Open `/admin`
3. Find them in the table
4. Click `+1mo` (or longer)
5. Add a note like "Paid $29 cash"
6. Their account is immediately active

---

## Architecture

```
server.js           — HTTP server, route dispatch, all API endpoints
lib/
  db.js             — SQLite (better-sqlite3) schema + prepared statements
  auth.js           — bcrypt passwords, cookie sessions, plan gating helpers
  google.js         — Google OAuth + Business Profile API wrapper
  claude.js         — Anthropic Claude API wrapper for reply generation
public/
  index.html        — Landing page with login/signup modal
  app.html          — Dashboard (requires auth)
  app.js            — Dashboard client-side logic
  admin.html        — Admin panel (password gated)
  styles.css        — Premium dark-mode design system
  manifest.json     — PWA manifest
data/
  reviewreply.db    — SQLite database (auto-created, gitignored)
seed.js             — Creates demo user + 10 sample reviews
```

### Database tables

- **users** — accounts, Google tokens, plan status, trial/paid dates
- **reviews** — Google reviews + AI draft replies + approval status
- **settings** — per-user preferences (auto-post, signature, custom instructions)
- **sessions** — cookie-based auth sessions (30-day expiry)
- **admin_log** — audit trail for all admin actions

### Plan gating logic

```
isPlanActive(user):
  → plan_status == 'active' AND paid_until > today  →  active
  → plan_status == 'trial'  AND trial_ends_at > today → active (trial)
  → otherwise → locked (read-only, cannot post)
```

When locked: user can view reviews and drafts, but Approve & Post is disabled. A banner shows your contact info.

---

## Claude prompt design

Replies are generated with `claude-sonnet-4-5`. The system prompt includes:
- Business name and tone (Friendly / Professional / Funny / Custom)
- Hard rules: under 50 words, first name only, no "valued customer", no generic phrases
- For negative reviews (1–3★): specific apology, direct contact invitation, no excuses

---

## Deploying to production

The app is a single Node.js process — zero infrastructure dependencies (SQLite is file-based).

**Recommended: Railway, Render, or Fly.io**

```
Build command: npm install
Start command: node server.js
```

Mount a persistent volume at `./data/` so the database survives deploys.

---

## Development

```bash
npm run dev     # node --watch server.js (auto-restart on changes)
```

No build step required — vanilla HTML/CSS/JS, no bundler.