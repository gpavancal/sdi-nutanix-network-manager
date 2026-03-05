#!/usr/bin/env bash
# ═══════════════════════════════════════════════════════════════════
#  SDI Nutanix VM Manager — Universal Linux Installer
#  Platforms : AlmaLinux 8/9 · RHEL 8/9 · Any Linux with Docker
#  Usage     : sudo bash install.sh
# ═══════════════════════════════════════════════════════════════════
set -euo pipefail

# ── Colours ────────────────────────────────────────────────────────
RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'
BLUE='\033[0;34m'; CYAN='\033[0;36m'; BOLD='\033[1m'; NC='\033[0m'

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DATA_DIR="${SCRIPT_DIR}/data"
PORT_UI=3000
PORT_API=8000

log()      { echo -e "${CYAN}  →${NC} $*"; }
log_ok()   { echo -e "${GREEN}  ✓${NC} $*"; }
log_warn() { echo -e "${YELLOW}  ⚠${NC} $*"; }
log_err()  { echo -e "${RED}  ✗${NC} $*" >&2; }
step()     { echo -e "\n${BLUE}${BOLD}━━ $* ━━${NC}"; }

# ── Banner ─────────────────────────────────────────────────────────
banner() {
  clear 2>/dev/null || true
  echo -e "${BLUE}${BOLD}"
  cat <<'BANNER'

   ╔══════════════════════════════════════════════════╗
   ║      SDI Nutanix VM Manager  ·  Installer        ║
   ║      Powered by Claude AI                        ║
   ╚══════════════════════════════════════════════════╝

BANNER
  echo -e "${NC}"
}

# ── Guards ──────────────────────────────────────────────────────────
need_root() {
  [[ $EUID -eq 0 ]] || { log_err "Re-run with sudo:  sudo bash install.sh"; exit 1; }
}

need_project_dir() {
  [[ -f "${SCRIPT_DIR}/docker-compose.yml" ]] || {
    log_err "Run this script from the SDI VM Manager project directory."
    exit 1
  }
}

# ── OS detection ────────────────────────────────────────────────────
detect_os() {
  [[ -f /etc/os-release ]] || { log_err "Cannot detect OS (no /etc/os-release)"; exit 1; }
  # shellcheck disable=SC1091
  source /etc/os-release
  OS_ID="${ID:-unknown}"
  OS_VER="${VERSION_ID%%.*}"
  log "Detected OS: ${PRETTY_NAME:-$OS_ID $OS_VER}"
  case "$OS_ID" in
    almalinux|rhel|centos|rocky) : ;;
    *) log_warn "OS '${OS_ID}' not officially tested — continuing anyway" ;;
  esac
}

# ── Environment setup ───────────────────────────────────────────────
setup_env() {
  step "Environment configuration"
  local env="${SCRIPT_DIR}/.env"

  if [[ -f "$env" ]]; then
    log_warn ".env already exists — keeping existing configuration"
    return 0
  fi

  # Generate a cryptographically strong secret key
  local secret
  secret=$(openssl rand -hex 32 2>/dev/null) || \
  secret=$(python3 -c "import secrets; print(secrets.token_hex(32))" 2>/dev/null) || \
  secret=$(head -c 32 /dev/urandom | od -A n -t x1 | tr -d ' \n' | head -c 64)

  echo ""
  echo -e "  ${BOLD}OpenRouter API Key${NC}"
  echo -e "  Required for ARIA AI features (provides free LLM access)."
  echo -e "  Get one free at ${CYAN}https://openrouter.ai${NC}"
  echo ""

  local api_key=""
  while true; do
    read -rp "  Paste your key (sk-or-v1-…) or press Enter to skip: " api_key
    if   [[ -z "$api_key" ]];                then api_key="sk-or-v1-REPLACE_WITH_YOUR_KEY"; break
    elif [[ "$api_key" == sk-or-v1-* ]];     then break
    else log_warn "Keys start with 'sk-or-v1-'. Try again or press Enter to skip."; fi
  done

  echo ""
  echo -e "  ${BOLD}Nutanix SSL Verification${NC}"
  echo -e "  Production deployments should use trusted certs (recommended)."
  echo -e "  Lab/dev environments with self-signed certs may need to disable this."
  local ssl_verify="true"
  read -rp "  Verify Nutanix SSL certificates? [Y/n]: " ssl_ans
  [[ "${ssl_ans,,}" == "n" ]] && ssl_verify="false"

  cat > "$env" <<ENV
# SDI Nutanix VM Manager — Environment configuration
# Generated: $(date -u +"%Y-%m-%dT%H:%M:%SZ")
# Docs: See README.md for all available options

OPENROUTER_API_KEY=${api_key}
SECRET_KEY=${secret}
# Set to false ONLY for lab/dev environments with self-signed Nutanix certs
NUTANIX_SSL_VERIFY=${ssl_verify}
ENV

  chmod 600 "$env"
  log_ok ".env written (mode 600)"
  [[ "$api_key" == sk-or-v1-REPLACE* ]] && \
    log_warn "Remember to set OPENROUTER_API_KEY in .env before using AI features"
}

# ── Health check ────────────────────────────────────────────────────
wait_for_backend() {
  log "Waiting for backend health-check (up to 60 s)…"
  local n=0
  while ! curl -sf "http://localhost:${PORT_API}/api/health" &>/dev/null; do
    sleep 2; n=$((n+1))
    [[ $n -ge 30 ]] && { log_warn "Timed out — backend may still be starting"; return; }
  done
  log_ok "Backend is healthy"
}

# ── Success banner ──────────────────────────────────────────────────
done_banner() {
  local mode="$1"
  local ip
  ip=$(hostname -I 2>/dev/null | awk '{print $1}') || ip="<server-ip>"

  echo ""
  echo -e "${GREEN}${BOLD}"
  cat <<'DONE'
   ╔══════════════════════════════════════════════════╗
   ║   ✓  SDI VM Manager is live!                    ║
   ╚══════════════════════════════════════════════════╝
DONE
  echo -e "${NC}"

  if [[ "$mode" == "docker" ]]; then
    echo -e "  ${BOLD}Open in your browser:${NC}"
    echo -e "  → HTTP    : ${CYAN}http://localhost:${PORT_UI}${NC}  (redirects to HTTPS)"
    echo -e "  → HTTPS   : ${CYAN}https://localhost:3443${NC}  (self-signed cert)"
    echo -e "  → Network : ${CYAN}https://${ip}:3443${NC}"
    echo -e "  → API docs: ${CYAN}http://localhost:${PORT_API}/docs${NC}"
  else
    echo -e "  ${BOLD}Open in your browser:${NC}"
    echo -e "  → Local   : ${CYAN}http://localhost:${PORT_UI}${NC}"
    echo -e "  → Network : ${CYAN}http://${ip}:${PORT_UI}${NC}"
    echo -e "  → API docs: ${CYAN}http://localhost:${PORT_API}/docs${NC}"
  fi

  echo ""
  echo -e "  ${BOLD}${YELLOW}Default login credentials:${NC}"
  echo -e "  → Username : ${CYAN}admin${NC}"
  echo -e "  → Password : ${CYAN}Admin@SDI2024!${NC}"
  echo -e "  ${YELLOW}  You will be prompted to change the password on first login.${NC}"
  echo ""

  if [[ "$mode" == "docker" ]]; then
    echo -e "  ${BOLD}Manage (Docker):${NC}"
    echo -e "  → Stop    : ${CYAN}sudo docker compose down${NC}"
    echo -e "  → Logs    : ${CYAN}sudo docker compose logs -f${NC}"
    echo -e "  → Restart : ${CYAN}sudo docker compose restart${NC}"
    echo -e "  → Update  : ${CYAN}sudo bash install.sh${NC}"
  else
    echo -e "  ${BOLD}Manage (native):${NC}"
    echo -e "  → Status  : ${CYAN}sudo systemctl status sdi-backend${NC}"
    echo -e "  → Logs    : ${CYAN}sudo journalctl -u sdi-backend -f${NC}"
    echo -e "  → Restart : ${CYAN}sudo systemctl restart sdi-backend nginx${NC}"
  fi
  echo ""
}

# ═══════════════════════════════════════════════════════════════════
#  METHOD A — DOCKER COMPOSE (recommended)
# ═══════════════════════════════════════════════════════════════════

install_docker_engine() {
  step "Installing Docker Engine"

  # Remove old/conflicting packages
  dnf remove -y docker docker-client docker-client-latest docker-common \
    docker-latest docker-latest-logrotate docker-logrotate docker-engine \
    podman runc 2>/dev/null || true

  dnf install -y dnf-plugins-core curl

  # Docker's official repo — works on both AlmaLinux and RHEL
  dnf config-manager --add-repo \
    https://download.docker.com/linux/centos/docker-ce.repo

  dnf install -y docker-ce docker-ce-cli containerd.io \
    docker-buildx-plugin docker-compose-plugin

  systemctl enable --now docker
  log_ok "Docker Engine installed & started"
}

run_docker_install() {
  step "Starting with Docker Compose"
  mkdir -p "${DATA_DIR}"
  cd "${SCRIPT_DIR}"

  log "Building containers (first run: ~3–5 min, subsequent: seconds)…"
  docker compose up -d --build 2>&1 | \
    grep -E '^(#|=>|ERROR|WARN)' | head -40 || true
  docker compose up -d --build

  wait_for_backend
  done_banner "docker"
}

# ═══════════════════════════════════════════════════════════════════
#  METHOD B — NATIVE (Python + Node + Nginx + systemd)
# ═══════════════════════════════════════════════════════════════════

install_python311() {
  if python3.11 --version &>/dev/null 2>&1; then
    log_ok "Python 3.11 already installed"; return
  fi
  log "Installing Python 3.11…"
  if [[ "${OS_VER}" == "9" ]]; then
    dnf install -y python3.11 python3.11-pip python3.11-devel gcc
  else
    # RHEL/Alma 8: Python 3.11 not in base repos — compile from source
    log "AlmaLinux/RHEL 8: compiling Python 3.11 (~5 min)…"
    dnf groupinstall -y "Development Tools" 2>/dev/null || true
    dnf install -y openssl-devel bzip2-devel libffi-devel zlib-devel wget xz-devel
    local PY="3.11.9"
    wget -q "https://www.python.org/ftp/python/${PY}/Python-${PY}.tgz" -O /tmp/py.tgz
    tar xzf /tmp/py.tgz -C /tmp
    cd "/tmp/Python-${PY}"
    ./configure --enable-optimizations --with-ensurepip=install --prefix=/usr/local \
      > /tmp/py-configure.log 2>&1
    make -j"$(nproc)" > /tmp/py-make.log 2>&1
    make altinstall   > /tmp/py-install.log 2>&1
    cd "${SCRIPT_DIR}"
    rm -rf /tmp/py.tgz "/tmp/Python-${PY}"
    ln -sf /usr/local/bin/python3.11 /usr/bin/python3.11 2>/dev/null || true
  fi
  log_ok "Python 3.11 installed"
}

install_node20() {
  if node --version 2>/dev/null | grep -qE '^v20\.'; then
    log_ok "Node.js 20 already installed"; return
  fi
  log "Installing Node.js 20 (NodeSource)…"
  curl -fsSL https://rpm.nodesource.com/setup_20.x | bash - > /dev/null 2>&1
  dnf install -y nodejs
  log_ok "Node.js $(node --version) installed"
}

configure_nginx() {
  local conf="/etc/nginx/conf.d/sdi-vm-manager.conf"
  local dist="${SCRIPT_DIR}/frontend/dist"
  cat > "$conf" <<NGINX_CONF
# SDI Nutanix VM Manager — Nginx configuration
server {
    listen      ${PORT_UI};
    server_name _;
    root        ${dist};
    index       index.html;

    gzip            on;
    gzip_types      text/plain text/css application/json application/javascript
                    text/xml application/xml application/xml+rss text/javascript;
    gzip_min_length 1024;

    # React SPA — send everything to index.html
    location / {
        try_files \$uri \$uri/ /index.html;
    }

    # Proxy API and WebSocket traffic to FastAPI backend
    location /api/ {
        proxy_pass         http://127.0.0.1:${PORT_API};
        proxy_http_version 1.1;
        proxy_set_header   Upgrade          \$http_upgrade;
        proxy_set_header   Connection       "upgrade";
        proxy_set_header   Host             \$host;
        proxy_set_header   X-Real-IP        \$remote_addr;
        proxy_set_header   X-Forwarded-For  \$proxy_add_x_forwarded_for;
        proxy_read_timeout 120s;
    }
}
NGINX_CONF
  nginx -t 2>/dev/null && log_ok "Nginx config validated"
}

configure_systemd() {
  local py_bin
  py_bin=$(command -v python3.11 2>/dev/null || echo "/usr/local/bin/python3.11")
  local venv="${SCRIPT_DIR}/backend/.venv"

  cat > /etc/systemd/system/sdi-backend.service <<UNIT
[Unit]
Description=SDI Nutanix VM Manager — Backend (FastAPI/Uvicorn)
After=network.target
Documentation=man:uvicorn(1)

[Service]
Type=exec
User=root
WorkingDirectory=${SCRIPT_DIR}/backend
EnvironmentFile=${SCRIPT_DIR}/.env
Environment="DATABASE_URL=sqlite+aiosqlite:///${DATA_DIR}/vm_manager.db"
Environment="CORS_ORIGINS=http://localhost:${PORT_UI},http://0.0.0.0:${PORT_UI}"
ExecStart=${venv}/bin/uvicorn app.main:app \
    --host 127.0.0.1 \
    --port ${PORT_API} \
    --workers 2 \
    --log-level info
ExecReload=/bin/kill -HUP \$MAINPID
Restart=always
RestartSec=5
StandardOutput=journal
StandardError=journal
SyslogIdentifier=sdi-backend

[Install]
WantedBy=multi-user.target
UNIT
  log_ok "Systemd unit /etc/systemd/system/sdi-backend.service created"
}

open_firewall_ports() {
  if command -v firewall-cmd &>/dev/null && systemctl is-active --quiet firewalld; then
    log "Opening firewall ports ${PORT_UI}/tcp and ${PORT_API}/tcp…"
    firewall-cmd --permanent --add-port="${PORT_UI}/tcp"  2>/dev/null || true
    firewall-cmd --permanent --add-port="${PORT_API}/tcp" 2>/dev/null || true
    firewall-cmd --reload 2>/dev/null || true
    log_ok "Firewall rules added"
  fi
}

configure_selinux() {
  if command -v getenforce &>/dev/null && [[ "$(getenforce 2>/dev/null)" != "Disabled" ]]; then
    log "SELinux: allowing Nginx to connect to backend…"
    setsebool -P httpd_can_network_connect 1 2>/dev/null || true
    log_ok "SELinux policy applied"
  fi
}

run_native_install() {
  step "Installing system packages"
  dnf install -y epel-release 2>/dev/null || true
  dnf install -y git curl wget openssl nginx

  install_python311
  install_node20

  mkdir -p "${DATA_DIR}"

  step "Setting up Python backend"
  cd "${SCRIPT_DIR}/backend"
  python3.11 -m venv .venv
  .venv/bin/pip install --upgrade pip --quiet
  .venv/bin/pip install -r requirements.txt --quiet
  log_ok "Python packages installed"

  step "Building React frontend"
  cd "${SCRIPT_DIR}/frontend"
  npm ci --silent
  npm run build 2>&1 | tail -5
  log_ok "Frontend built → ${SCRIPT_DIR}/frontend/dist"

  step "Configuring Nginx and systemd"
  configure_nginx
  configure_systemd
  open_firewall_ports
  configure_selinux

  step "Starting services"
  systemctl daemon-reload
  systemctl enable --now sdi-backend
  systemctl enable --now nginx

  wait_for_backend
  done_banner "native"
}

# ═══════════════════════════════════════════════════════════════════
#  MAIN
# ═══════════════════════════════════════════════════════════════════
main() {
  banner
  need_root
  need_project_dir
  detect_os
  setup_env

  echo ""
  echo -e "  ${BOLD}Choose installation method:${NC}"
  echo ""
  echo -e "  ${GREEN}1) Docker Compose${NC} (recommended)"
  if command -v docker &>/dev/null; then
    echo -e "     Docker $(docker --version | grep -oE '[0-9]+\.[0-9]+\.[0-9]+' | head -1) already installed ✓"
  else
    echo -e "     Docker will be installed automatically"
  fi
  echo ""
  echo -e "  2) Native  (Python 3.11 · Nginx · systemd — no Docker)"
  echo ""
  read -rp "  Choice [1]: " choice
  choice="${choice:-1}"

  if [[ "$choice" == "2" ]]; then
    run_native_install
  else
    command -v docker &>/dev/null || install_docker_engine
    run_docker_install
  fi
}

main "$@"
