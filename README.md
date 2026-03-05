# SDI Nutanix VM Manager

An enterprise-grade fullstack application for managing Nutanix virtual machines through an intelligent chat interface, with role-based access control, Active Directory integration, and real-time infrastructure insights.

---

## Table of Contents

- [System Requirements](#system-requirements)
- [Quick Start](#quick-start)
- [Step-by-Step Installation](#step-by-step-installation)
- [Configuration Reference](#configuration-reference)
- [Architecture](#architecture)
- [Features](#features)
- [User Roles](#user-roles)
- [Active Directory Setup](#active-directory-setup)
- [AI API Key Setup](#ai-api-key-setup)
- [Operations & Management](#operations--management)
- [Security Notes](#security-notes)
- [Upgrading](#upgrading)
- [Troubleshooting](#troubleshooting)

---

## System Requirements

### VM / Host Specifications

| Resource | Minimum | Recommended |
|----------|---------|-------------|
| **CPU** | 2 cores | 4 cores |
| **RAM** | 4 GB | 8 GB |
| **Disk** | 20 GB free | 50 GB free |
| **OS** | AlmaLinux 8/9, RHEL 8/9, Ubuntu 22.04/24.04 | AlmaLinux 9 / Ubuntu 24.04 LTS |
| **Network** | Reachable to Nutanix Prism Central :9440 | Same |
| **Internet** | Required for Docker Hub + AI API calls | Same |

### Disk Space Breakdown

| Component | Size |
|-----------|------|
| Docker images (backend + frontend) | ~2–3 GB |
| Docker build cache | ~2–3 GB |
| Application database (SQLite) | ~100 MB initial, grows with inventory |
| OS + Docker Engine | ~1–2 GB |
| **Total recommended free** | **20 GB minimum, 50 GB for production** |

### Network Ports

| Port | Protocol | Purpose |
|------|----------|---------|
| 3000 | TCP | HTTP (redirects to HTTPS) |
| 3443 | TCP | HTTPS UI (self-signed cert) |
| 8000 | TCP | Backend API (localhost only by default) |

> Port 8000 is bound to `127.0.0.1` by default — only accessible via the Nginx proxy on the same host.

### Software Prerequisites

All installed automatically by `prepare.sh`:

| Software | Version |
|----------|---------|
| Docker Engine | 24.0+ |
| Docker Compose plugin | v2.20+ |
| Git | 2.x |
| OpenSSL | 1.1+ |

---

## Quick Start

**Two commands to prepare the server and install the app:**

```bash
git clone https://git.harness.io/HgTKqISVTX-kQSVsWCHEcA/OneDev/TUCO/sdi-nutanix-network-manager.git
cd sdi-nutanix-network-manager
sudo bash prepare.sh
```

`prepare.sh` will:
1. Validate CPU / RAM / disk meets minimums
2. Patch the OS (security updates)
3. Install Docker Engine + Docker Compose plugin
4. Configure firewall (firewalld or ufw)
5. Prompt you to run `install.sh`

`install.sh` will:
1. Build Docker images (~3–5 min first run)
2. Start the containers
3. Wait for health check to pass
4. Print the access URL and default credentials

---

## Step-by-Step Installation

### 1. Clone the repository

```bash
git clone https://git.harness.io/HgTKqISVTX-kQSVsWCHEcA/OneDev/TUCO/sdi-nutanix-network-manager.git
cd sdi-nutanix-network-manager
```

### 2. Prepare the server

Patches OS and installs Docker:

```bash
sudo bash prepare.sh
```

Skip the auto-install prompt (prepare only):

```bash
sudo bash prepare.sh --no-install
```

### 3. Configure environment (interactive)

Run the setup wizard — it walks you through all required settings and creates your `.env` file:

```bash
bash setup.sh
```

Or configure manually:

```bash
cp .env.example .env
nano .env
```

### 4. Build and start

```bash
sudo bash install.sh
# or directly:
docker compose up -d --build
```

### 5. Access the application

| URL | Notes |
|-----|-------|
| `https://<server-ip>:3443` | Main UI (accept the self-signed cert warning) |
| `http://<server-ip>:3000` | Redirects to HTTPS |
| `http://localhost:8000/docs` | API docs (localhost only) |

### 6. First login

| Username | Password | Role |
|----------|----------|------|
| `admin` | `Admin@SDI2024!` | Admin |

> You will be forced to change the password immediately on first login.

---

## Configuration Reference

All variables go in the `.env` file in the project root.
Run `bash setup.sh` to configure interactively.

### AI API Keys (at least one required)

The chat agent needs an AI API key to function. Three providers are supported — the first configured key is used:

| Variable | Provider | Notes |
|----------|----------|-------|
| `GROQ_API_KEY` | Groq | Fast inference, generous free tier |
| `ANTHROPIC_API_KEY` | Anthropic | High quality, pay-as-you-go |
| `OPENROUTER_API_KEY` | OpenRouter | Free fallback with daily limits |

See [AI API Key Setup](#ai-api-key-setup) for where to get keys.

### Security

| Variable | Description | Default |
|----------|-------------|---------|
| `SECRET_KEY` | JWT signing secret — **must change for production** | `change-me-in-production` |
| `JWT_EXPIRE_HOURS` | Session lifetime in hours | `8` |
| `DEFAULT_ADMIN_PASSWORD` | Initial admin password (changed on first login) | `Admin@SDI2024!` |

Generate a strong secret key:
```bash
openssl rand -hex 32
```

### Nutanix

| Variable | Description | Default |
|----------|-------------|---------|
| `NUTANIX_SSL_VERIFY` | Verify TLS certificates on Prism Central API calls | `true` |

Set to `false` for lab/dev environments with self-signed Nutanix certificates.

### Application

| Variable | Description | Default |
|----------|-------------|---------|
| `DATABASE_URL` | SQLite database path | `sqlite+aiosqlite:///./data/vm_manager.db` |
| `CORS_ORIGINS` | Allowed CORS origins | `*` |

---

## Architecture

```
 Browser
   │  HTTPS :3443
   ▼
┌──────────────────────────────────────┐
│  Frontend Container (Nginx + React)  │
│  React 18 · TypeScript · Tailwind    │
│                                      │
│  Pages: Dashboard · Chat Threads ·   │
│         Insights · Schedules         │
│         Configuration · Login        │
└────────────────┬─────────────────────┘
                 │  /api/* proxy
                 ▼
┌──────────────────────────────────────────────────────────┐
│  Backend Container (FastAPI + Uvicorn / Python 3.13)     │
│                                                          │
│  API Routers:                                            │
│  /auth  /users  /endpoints  /vms  /threads  /chat       │
│  /schedules  /insights  /infrastructure  /webhooks       │
│  /settings  /export                                      │
│                                                          │
│  Agent Pipeline:                                         │
│  Chat Agent → Supervisor Agent → IaC Agent              │
│                                                          │
│  AI Router: Groq → Anthropic → OpenRouter (fallback)    │
│                                                          │
│  APScheduler:                                            │
│  • VM inventory sync (per endpoint, configurable)        │
│  • Scheduled VM operations (cron)                        │
│  • Insights scan (every 6h)                              │
└────────────┬──────────────────────────┬──────────────────┘
             │                          │
             ▼                          ▼
  ┌──────────────────┐      ┌───────────────────────┐
  │  SQLite Database  │      │  Nutanix Prism Central │
  │  ./data/*.db      │      │  REST API v3 :9440     │
  │                   │      │                        │
  │  Tables:          │      │  /vms/list  (paginated)│
  │  endpoints        │      │  /clusters/list        │
  │  vm_inventory     │      │  /hosts/list           │
  │  threads/messages │      │  /groups (live stats)  │
  │  change_requests  │      │  /projects/list        │
  │  log_entries      │      │  /vms/{uuid} PUT       │
  │  schedules        │      │  /vm_recovery_points   │
  │  insights         │      └───────────────────────┘
  │  users / ad_config│
  └──────────────────┘
```

### VM Change Workflow

```
User types: "increase web-01 RAM to 16GB"
        │
        ▼
  Chat Agent — parses intent, identifies VM, extracts params
        │
        ▼
  Supervisor Agent — validates against thresholds and policy
        │
        ▼
  UI — shows ApprovalCard (Operator/Admin clicks Approve)
        │
        ▼
  IaC Agent — generates Terraform code, applies via Nutanix API
        │
        ▼
  Supervisor Agent — post-change validation (confirms applied)
        │
        ▼
  Audit log written · Webhook notification dispatched
  Rollback available if needed
```

---

## Features

### Infrastructure Insights Dashboard
- Real-time cluster metrics from Prism Central groups API
- CPU usage %, Memory usage % (HA-inclusive), Storage (TiB)
- IOPS and IO latency per cluster
- Per-project VM and resource allocation
- Intelligent insights chat (read-only, endpoint-scoped)

### VM Management via Chat
- Natural language interface for VM operations
- Resize CPU / RAM / disk, power on/off, reboot, snapshot
- Three-agent pipeline: Chat → Supervisor → IaC
- Operator approval gate before any change is applied
- Full rollback to pre-change state

### Scheduled Operations
- Cron-based scheduling: reboot, shutdown, power on, snapshot
- Per-VM schedules with history tracking
- Run-now button for immediate execution

### Anomaly Detection
- Automatic insights scan every 6 hours
- Detects: idle VMs, oversized VMs, threshold violations, power anomalies
- Severity levels: info / warning / critical
- Dismissible alerts per VM

### Webhook Notifications
- Slack, Microsoft Teams, or generic HTTP webhook
- Configurable per event type (change applied, failed, rolled back)

---

## User Roles

| Role | VM Browsing | Chat | Approve Changes | Schedules | Admin Settings |
|------|-------------|------|----------------|-----------|---------------|
| **Admin** | ✓ | ✓ | ✓ | ✓ | ✓ |
| **Operator** | ✓ | ✓ | ✓ | ✓ | ✗ |
| **Viewer** | ✓ | ✗ | ✗ | view only | ✗ |

Users are managed under **Configuration → Users & AD** (admin only).

---

## Active Directory Setup

Configure in **Configuration → Users & AD → AD Configuration**:

| Field | Example | Notes |
|-------|---------|-------|
| Server URL | `ldap://dc.corp.com` or `ldaps://dc.corp.com:636` | Use ldaps for production |
| Base DN | `DC=corp,DC=com` | Search root for all users |
| Bind DN | `CN=svc-vmmanager,OU=Service,DC=corp,DC=com` | Service account (optional) |
| Bind Password | `***` | Service account password |
| User Search Filter | `(sAMAccountName={username})` | `{username}` is replaced at login |
| Admin Group DN | `CN=VMAdmins,OU=Groups,DC=corp,DC=com` | Members get Admin role |
| Operator Group DN | `CN=VMOps,OU=Groups,DC=corp,DC=com` | Members get Operator role |
| Viewer Group DN | `CN=VMView,OU=Groups,DC=corp,DC=com` | Members get Viewer role |
| Default Role | `viewer` | Role for users not in any group |

AD users are auto-provisioned on first login. Roles re-sync from AD groups on every login.

---

## AI API Key Setup

The chat agent requires an AI API key. Run `bash setup.sh` to configure interactively, or set one of the following in your `.env` file:

### Option 1: Groq
- **Where to get**: https://console.groq.com (free account)
- **Variable**: `GROQ_API_KEY=gsk_...`
- Fast inference, generous free tier

### Option 2: Anthropic
- **Where to get**: https://console.anthropic.com (paid)
- **Variable**: `ANTHROPIC_API_KEY=sk-ant-...`
- High quality responses

### Option 3: OpenRouter
- **Where to get**: https://openrouter.ai (free tier available)
- **Variable**: `OPENROUTER_API_KEY=sk-or-v1-...`
- Routes to multiple models, free daily quota

Priority order: **Groq → Anthropic → OpenRouter**. The first key found in `.env` is used.

---

## Operations & Management

### Start / Stop

```bash
# Start
docker compose up -d

# Stop
docker compose down

# Restart backend only
docker compose restart backend

# View all logs
docker compose logs -f

# Backend logs only
docker logs vm_manager_api -f
```

### Trigger Manual VM Inventory Sync

Via the UI: **Configuration → Endpoints → Sync button**

Or via CLI:
```bash
TOKEN=$(curl -s -X POST http://localhost:8000/api/auth/login \
  -H "Content-Type: application/x-www-form-urlencoded" \
  -d "username=admin&password=YOUR_PASSWORD" | python3 -c "import sys,json; print(json.load(sys.stdin).get('access_token',''))")

curl -X POST http://localhost:8000/api/endpoints/<endpoint-id>/sync \
  -H "Authorization: Bearer $TOKEN"
```

### Database Backup

```bash
# Backup
cp ./data/vm_manager.db ./data/vm_manager.db.bak-$(date +%Y%m%d)

# Restore
docker compose down
cp ./data/vm_manager.db.bak-YYYYMMDD ./data/vm_manager.db
docker compose up -d
```

### Health Check

```bash
curl http://localhost:8000/api/health
# Returns: {"status": "ok"}
```

---

## Security Notes

1. **Change `SECRET_KEY`** before production:
   ```bash
   openssl rand -hex 32
   # Add to .env: SECRET_KEY=<output>
   ```

2. **Replace the self-signed TLS certificate** with a CA-signed cert for production. Update `frontend/nginx.conf` with the new cert paths.

3. **Nutanix service account** — use a dedicated Prism Central account with read + VM-update permissions only. Do not use the Prism Central admin account.

4. **JWT tokens expire** after 8 hours by default. Change with `JWT_EXPIRE_HOURS` in `.env`.

5. **API port 8000** is bound to `127.0.0.1` only — not directly accessible from the network.

6. **Additional OS hardening**:
   ```bash
   sudo bash harden.sh
   ```

---

## Upgrading

```bash
git pull
docker compose up -d --build
curl http://localhost:8000/api/health
```

Database migrations run automatically on startup — no manual steps needed.

---

## Troubleshooting

### Containers won't start
```bash
docker compose logs
docker compose ps
```

### Backend unhealthy
```bash
docker logs vm_manager_api --tail=50
```

### Only 500 VMs syncing
VM inventory uses paginated API calls (500 per page). Verify pagination is working:
```bash
docker logs vm_manager_api | grep "list_vms"
# Should show: list_vms: fetched 500/3000 (offset=0), etc.
```

### Chat agent not responding
```bash
# Check that an AI key is configured
grep -E "GROQ|ANTHROPIC|OPENROUTER" .env
# Re-run setup if needed
bash setup.sh
```

### Self-signed cert warning in browser
Expected on first access. Click **Advanced → Accept the risk** (Firefox) or **Proceed anyway** (Chrome). Replace with a CA-signed cert for production.

### Nutanix SSL errors
```bash
# In .env:
NUTANIX_SSL_VERIFY=false
docker compose restart backend
```

### Reset admin password

```bash
docker exec -it vm_manager_api python3 - <<'EOF'
import asyncio
from app.database import async_session_factory
from app.models.models import User
from app.services.auth import hash_password
from sqlalchemy import update

async def reset():
    async with async_session_factory() as db:
        await db.execute(
            update(User).where(User.username == "admin")
            .values(hashed_password=hash_password("NewPassword@123!"),
                    must_change_password=True)
        )
        await db.commit()
        print("Admin password reset to: NewPassword@123!")

asyncio.run(reset())
EOF
```

---

## Technology Stack

| Layer | Technology | Version |
|-------|-----------|---------|
| Frontend | React | 18.3 |
| Language | TypeScript | 5.9 |
| Build tool | Vite | 5.4 |
| Styling | Tailwind CSS | 3.4 |
| State | TanStack React Query | 5.90 |
| Routing | React Router | 6.30 |
| HTTP client | Axios | 1.13 |
| Web server | Nginx | stable-alpine |
| Backend | FastAPI | 0.135 |
| ASGI | Uvicorn | 0.41 |
| ORM | SQLAlchemy (async) | 2.0 |
| Database | SQLite + aiosqlite | 0.22 |
| Validation | Pydantic v2 | 2.12 |
| Scheduler | APScheduler | 3.11 |
| Auth | python-jose + bcrypt | JWT HS256 |
| LDAP | ldap3 | 2.9+ |
| HTTP client | httpx | 0.28 |
| Container | Docker + Compose | — |
| Runtime | Python | 3.13 slim |
| Build base | Node.js | 22 Alpine |
