# SDI Nutanix VM Manager

An enterprise-grade fullstack application for managing Nutanix virtual machines through an AI-powered chat interface with role-based access control, Active Directory integration, and real-time infrastructure insights.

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
- [LLM Provider Setup](#llm-provider-setup)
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
| **Internet** | Required for Docker Hub + LLM API | Same |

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

> Port 8000 is bound to `127.0.0.1` by default and only accessible via Nginx proxy on the same host.

### Software Prerequisites

| Software | Version | Notes |
|----------|---------|-------|
| Docker Engine | 24.0+ | Installed by `prepare.sh` |
| Docker Compose | v2.20+ (plugin) | Installed by `prepare.sh` |
| Git | 2.x | Installed by `prepare.sh` |
| OpenSSL | 1.1+ | Installed by `prepare.sh` |

---

## Quick Start

**One command to prepare the server and install the app:**

```bash
git clone https://git.harness.io/HgTKqISVTX-kQSVsWCHEcA/OneDev/TUCO/sdi-nutanix-network-manager.git
cd sdi-nutanix-network-manager
sudo bash prepare.sh
```

`prepare.sh` will:
1. Validate CPU / RAM / disk
2. Patch the OS (`dnf update --security` or `apt upgrade`)
3. Install Docker Engine + Docker Compose plugin
4. Configure firewall (firewalld or ufw)
5. Prompt you to run `install.sh`

`install.sh` will:
1. Prompt for your LLM API key and SSL preference
2. Build Docker images
3. Start the containers
4. Wait for health check to pass
5. Print the URL and default credentials

---

## Step-by-Step Installation

### 1. Clone the repository

```bash
git clone https://git.harness.io/HgTKqISVTX-kQSVsWCHEcA/OneDev/TUCO/sdi-nutanix-network-manager.git
cd sdi-nutanix-network-manager
```

### 2. Prepare the server (patches OS + installs Docker)

```bash
sudo bash prepare.sh
```

To skip the auto-install prompt and only prepare the OS:

```bash
sudo bash prepare.sh --no-install
```

### 3. Configure environment variables

```bash
cp .env.example .env
nano .env   # or vi .env
```

Minimum required changes:

```bash
# Set your LLM API key (required for AI features)
GROQ_API_KEY=gsk_...              # Free: https://console.groq.com  (recommended)
# or
OPENROUTER_API_KEY=sk-or-v1-...  # Free: https://openrouter.ai
# or
ANTHROPIC_API_KEY=sk-ant-...     # Paid: https://console.anthropic.com

# Generate a strong secret key
SECRET_KEY=$(openssl rand -hex 32)

# Set to false if Nutanix uses self-signed certs (common in lab environments)
NUTANIX_SSL_VERIFY=false
```

### 4. Build and start

```bash
sudo bash install.sh
# or manually:
docker compose up -d --build
```

First build takes 3–5 minutes (downloads base images and compiles frontend).

### 5. Access the application

| URL | Notes |
|-----|-------|
| `https://<server-ip>:3443` | Main UI (self-signed cert — accept the browser warning) |
| `http://<server-ip>:3000` | Redirects to HTTPS |
| `http://localhost:8000/docs` | FastAPI Swagger UI (localhost only) |

### 6. First login

| Username | Password | Role |
|----------|----------|------|
| `admin` | `Admin@SDI2024!` | Admin |

> You will be forced to change the password immediately on first login.

---

## Configuration Reference

All variables go in the `.env` file in the project root.

### LLM / AI Keys (at least one required)

| Variable | Description | Where to get |
|----------|-------------|-------------|
| `GROQ_API_KEY` | **Recommended.** Free, 14,400 req/day, very fast (llama-3.3-70b) | [console.groq.com](https://console.groq.com) |
| `ANTHROPIC_API_KEY` | Pay-as-you-go, highest quality (claude-sonnet-4-6) | [console.anthropic.com](https://console.anthropic.com) |
| `OPENROUTER_API_KEY` | Free fallback, 50 req/day shared limit | [openrouter.ai](https://openrouter.ai) |

Priority order: **Groq → Anthropic → OpenRouter**. The first available key is used.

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
│  Vite build → /usr/share/nginx/html  │
│                                      │
│  Pages: Dashboard · ThreadPage ·     │
│         InsightsPage · SchedulesPage │
│         ConfigurationPage · Login    │
└────────────────┬─────────────────────┘
                 │  /api/* proxy
                 ▼
┌──────────────────────────────────────────────────────────┐
│  Backend Container (FastAPI + Uvicorn)                    │
│  Python 3.13                                             │
│                                                          │
│  API Routers:                                            │
│  /auth  /users  /endpoints  /vms  /threads  /chat       │
│  /schedules  /insights  /infrastructure  /webhooks       │
│  /settings  /export                                      │
│                                                          │
│  AI Agent Pipeline:                                      │
│  Chatbot Agent → Supervisor Agent → IaC Agent           │
│                                                          │
│  LLM Router:  Groq → Anthropic → OpenRouter (fallback)  │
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
  Chatbot Agent — parses intent, identifies VM, extracts params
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
- AI-powered insights chat (read-only, endpoint-scoped)

### AI VM Management
- Natural language chat interface for VM operations
- Resize CPU / RAM / disk, power on/off, reboot, snapshot
- Three-agent pipeline: Chatbot → Supervisor → IaC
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

## LLM Provider Setup

The app uses a priority-based LLM router. Configure at least one:

### Option 1: Groq (Recommended — Free)
1. Sign up at [console.groq.com](https://console.groq.com)
2. Create an API key
3. Add to `.env`: `GROQ_API_KEY=gsk_...`
- **Model**: `llama-3.3-70b-versatile`
- **Limits**: 14,400 requests/day free
- **Speed**: Fastest option (~100 tokens/sec)

### Option 2: Anthropic (Highest quality)
1. Sign up at [console.anthropic.com](https://console.anthropic.com)
2. Add a payment method and create an API key
3. Add to `.env`: `ANTHROPIC_API_KEY=sk-ant-...`
- **Model**: `claude-sonnet-4-6`
- **Cost**: ~$3 / million input tokens

### Option 3: OpenRouter (Free fallback)
1. Sign up at [openrouter.ai](https://openrouter.ai)
2. Create a free API key
3. Add to `.env`: `OPENROUTER_API_KEY=sk-or-v1-...`
- **Limit**: 50 requests/day on free tier
- **Models**: Auto-selects best available free model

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

# View logs
docker compose logs -f

# Backend logs only
docker logs vm_manager_api -f
```

### Trigger Manual VM Inventory Sync

Via the UI: **Configuration → Endpoints → Sync button**

Or via CLI:
```bash
# Get a token first
TOKEN=$(curl -s -X POST http://localhost:8000/api/auth/login \
  -H "Content-Type: application/x-www-form-urlencoded" \
  -d "username=admin&password=YOUR_PASSWORD" | jq -r .access_token)

# Trigger sync for an endpoint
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

### Check Health

```bash
curl http://localhost:8000/api/health
# Returns: {"status": "ok"}
```

---

## Security Notes

1. **Change `SECRET_KEY`** before going to production:
   ```bash
   openssl rand -hex 32
   # Add to .env: SECRET_KEY=<output>
   ```

2. **Replace the self-signed TLS certificate** with a CA-signed cert for production:
   ```bash
   # Copy your cert files into the frontend container
   # and update frontend/nginx.conf ssl_certificate paths
   ```

3. **Nutanix service account** — create a dedicated Prism Central account with read + VM-update permissions only. Do not use the Prism Central admin account.

4. **JWT tokens expire** after 8 hours by default. Change with `JWT_EXPIRE_HOURS` in `.env`.

5. **API port 8000** is bound to `127.0.0.1` only — not directly accessible from the network. All external traffic goes through Nginx on port 3443.

6. **Run `harden.sh`** for additional OS hardening (disables unnecessary services, configures auditd):
   ```bash
   sudo bash harden.sh
   ```

---

## Upgrading

```bash
# Pull latest code
git pull

# Rebuild and restart
docker compose up -d --build

# Check it's healthy
docker compose ps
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
# Check for missing .env variables or port conflicts
```

### Only 500 VMs syncing

The app paginates Nutanix API responses (500/page). Verify it's running the latest version — the pagination loop was added in v1.1. Check sync logs:
```bash
docker logs vm_manager_api | grep "list_vms"
# Should show: list_vms: fetched 500/3000 (offset=0), etc.
```

### LLM not responding / AI chat broken

Check which provider is active:
```bash
docker logs vm_manager_api | grep -i "groq\|anthropic\|openrouter\|llm"
```

Verify your API key is set:
```bash
cat .env | grep -E "GROQ|ANTHROPIC|OPENROUTER"
```

### Self-signed cert warning in browser

This is expected. Click **Advanced → Accept the risk** (Firefox) or **Proceed anyway** (Chrome). For production, replace with a CA-signed certificate.

### Nutanix SSL errors

If you see `SSL: CERTIFICATE_VERIFY_FAILED` in logs:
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
from sqlalchemy import select, update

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
