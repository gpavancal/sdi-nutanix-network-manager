#!/usr/bin/env bash
# ═══════════════════════════════════════════════════════════════════════════════
#  SDI Nutanix VM Manager — System Preparation Script
#
#  What this script does:
#    1. Validates hardware meets minimum requirements
#    2. Applies all OS security patches
#    3. Installs Docker Engine + Docker Compose plugin
#    4. Installs supporting tools (git, curl, openssl, jq)
#    5. Configures firewall (firewalld / ufw)
#    6. Adds current user to the docker group
#    7. Verifies Docker is working
#    8. Optionally hands off to install.sh
#
#  Supported platforms:
#    - AlmaLinux 8 / 9
#    - RHEL 8 / 9
#    - Rocky Linux 8 / 9
#    - CentOS Stream 8 / 9
#    - Ubuntu 22.04 / 24.04 LTS
#    - Debian 11 / 12
#
#  Usage:
#    sudo bash prepare.sh            # prepare and prompt to install
#    sudo bash prepare.sh --no-install   # prepare only, skip app install
# ═══════════════════════════════════════════════════════════════════════════════
set -euo pipefail

# ── Colours ───────────────────────────────────────────────────────────────────
RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'
BLUE='\033[0;34m'; CYAN='\033[0;36m'; BOLD='\033[1m'; NC='\033[0m'

log()      { echo -e "${CYAN}  →${NC} $*"; }
log_ok()   { echo -e "${GREEN}  ✓${NC} $*"; }
log_warn() { echo -e "${YELLOW}  ⚠${NC} $*"; }
log_err()  { echo -e "${RED}  ✗${NC} $*" >&2; }
step()     { echo -e "\n${BLUE}${BOLD}━━━━  $*  ━━━━${NC}"; }
die()      { log_err "$*"; exit 1; }

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
NO_INSTALL=false
[[ "${1:-}" == "--no-install" ]] && NO_INSTALL=true

# ── Minimum requirements ──────────────────────────────────────────────────────
MIN_CPU_CORES=2
MIN_RAM_GB=4
MIN_DISK_GB=20

# ── Banner ────────────────────────────────────────────────────────────────────
banner() {
  echo -e "${BLUE}${BOLD}"
  cat <<'BANNER'

  ╔══════════════════════════════════════════════════════════════╗
  ║     SDI Nutanix VM Manager  ·  System Preparation           ║
  ║     Patches OS · Installs Docker · Validates Requirements   ║
  ╚══════════════════════════════════════════════════════════════╝

BANNER
  echo -e "${NC}"
}

# ── Guard: must be root ────────────────────────────────────────────────────────
[[ $EUID -eq 0 ]] || die "Re-run with sudo:  sudo bash prepare.sh"

# ── Detect OS ─────────────────────────────────────────────────────────────────
detect_os() {
  step "Detecting Operating System"
  [[ -f /etc/os-release ]] || die "Cannot detect OS — /etc/os-release not found"
  # shellcheck disable=SC1091
  source /etc/os-release
  OS_ID="${ID:-unknown}"
  OS_VER_FULL="${VERSION_ID:-0}"
  OS_VER="${OS_VER_FULL%%.*}"
  OS_LIKE="${ID_LIKE:-}"
  log_ok "OS: ${PRETTY_NAME:-$OS_ID $OS_VER}"

  case "$OS_ID" in
    almalinux|rhel|rocky|centos) PKG_MGR="dnf" ;;
    ubuntu|debian)               PKG_MGR="apt" ;;
    *)
      if echo "$OS_LIKE" | grep -qE "rhel|fedora"; then PKG_MGR="dnf"
      elif echo "$OS_LIKE" | grep -q "debian";     then PKG_MGR="apt"
      else log_warn "Untested OS '$OS_ID' — attempting dnf-based install"; PKG_MGR="dnf"
      fi
      ;;
  esac
  log "Package manager: $PKG_MGR"
}

# ── Hardware validation ────────────────────────────────────────────────────────
check_hardware() {
  step "Validating Hardware Requirements"

  # CPU cores
  local cores
  cores=$(nproc 2>/dev/null || grep -c ^processor /proc/cpuinfo 2>/dev/null || echo 0)
  if [[ "$cores" -lt "$MIN_CPU_CORES" ]]; then
    log_warn "CPU cores: $cores (minimum recommended: $MIN_CPU_CORES)"
    log_warn "The app will run but may be slow under load."
  else
    log_ok "CPU cores: $cores (min $MIN_CPU_CORES required ✓)"
  fi

  # RAM
  local ram_kb ram_gb
  ram_kb=$(grep MemTotal /proc/meminfo | awk '{print $2}')
  ram_gb=$(( ram_kb / 1024 / 1024 ))
  if [[ "$ram_gb" -lt "$MIN_RAM_GB" ]]; then
    log_warn "RAM: ${ram_gb}GB (minimum recommended: ${MIN_RAM_GB}GB)"
    log_warn "The app may run but Docker builds could fail. Recommend ${MIN_RAM_GB}GB+."
  else
    log_ok "RAM: ${ram_gb}GB (min ${MIN_RAM_GB}GB required ✓)"
  fi

  # Disk space on the installation directory
  local disk_avail_kb disk_avail_gb install_disk
  install_disk=$(df "$SCRIPT_DIR" | tail -1 | awk '{print $4}')
  disk_avail_gb=$(( install_disk / 1024 / 1024 ))
  if [[ "$disk_avail_gb" -lt "$MIN_DISK_GB" ]]; then
    log_warn "Disk available: ${disk_avail_gb}GB at $SCRIPT_DIR (minimum: ${MIN_DISK_GB}GB)"
    log_warn "Docker images need ~3GB, builds need ~5GB, database grows over time."
    read -rp "  Continue anyway? [y/N]: " cont
    [[ "${cont,,}" == "y" ]] || die "Aborted — free up disk space and retry."
  else
    log_ok "Disk available: ${disk_avail_gb}GB at $SCRIPT_DIR (min ${MIN_DISK_GB}GB required ✓)"
  fi

  echo ""
  echo -e "  ${BOLD}Summary:${NC}"
  echo -e "  ┌────────────────────────────────────────────────────┐"
  echo -e "  │  CPU cores  : ${cores} (min ${MIN_CPU_CORES} recommended)                  │"
  echo -e "  │  RAM        : ${ram_gb}GB (min ${MIN_RAM_GB}GB recommended)               │"
  echo -e "  │  Disk free  : ${disk_avail_gb}GB at $SCRIPT_DIR  │"
  echo -e "  └────────────────────────────────────────────────────┘"
}

# ── OS Patching ───────────────────────────────────────────────────────────────
patch_os() {
  step "Applying OS Security Patches"
  log "This may take several minutes on a fresh system…"

  if [[ "$PKG_MGR" == "dnf" ]]; then
    dnf -y update --security 2>&1 | tail -3 || \
      { log_warn "Security-only update failed, running full update"; dnf -y update 2>&1 | tail -3; }
    log_ok "OS packages updated (dnf)"

  elif [[ "$PKG_MGR" == "apt" ]]; then
    export DEBIAN_FRONTEND=noninteractive
    apt-get update -qq
    apt-get -y -qq upgrade
    apt-get -y -qq dist-upgrade
    apt-get -y -qq autoremove
    log_ok "OS packages updated (apt)"
  fi
}

# ── Install base tools ────────────────────────────────────────────────────────
install_base_tools() {
  step "Installing Base Tools"
  local tools=(git curl wget openssl jq)

  if [[ "$PKG_MGR" == "dnf" ]]; then
    dnf install -y "${tools[@]}" 2>&1 | tail -2
  else
    apt-get install -y -qq "${tools[@]}"
  fi
  log_ok "Base tools installed: ${tools[*]}"
}

# ── Install Docker (RHEL/Alma family) ─────────────────────────────────────────
install_docker_rhel() {
  log "Installing Docker Engine (RHEL/AlmaLinux family)…"

  # Remove conflicting packages
  dnf remove -y docker docker-client docker-client-latest docker-common \
    docker-latest docker-latest-logrotate docker-logrotate docker-engine \
    podman runc 2>/dev/null || true

  dnf install -y dnf-plugins-core
  dnf config-manager --add-repo \
    https://download.docker.com/linux/centos/docker-ce.repo

  dnf install -y \
    docker-ce \
    docker-ce-cli \
    containerd.io \
    docker-buildx-plugin \
    docker-compose-plugin

  systemctl enable --now docker
  log_ok "Docker Engine installed and started"
}

# ── Install Docker (Debian/Ubuntu family) ─────────────────────────────────────
install_docker_debian() {
  log "Installing Docker Engine (Debian/Ubuntu family)…"
  export DEBIAN_FRONTEND=noninteractive

  # Remove old packages
  apt-get remove -y docker docker.io containerd runc 2>/dev/null || true

  apt-get install -y -qq ca-certificates gnupg lsb-release

  # Add Docker's official GPG key
  mkdir -p /etc/apt/keyrings
  curl -fsSL "https://download.docker.com/linux/${OS_ID}/gpg" \
    | gpg --dearmor -o /etc/apt/keyrings/docker.gpg
  chmod a+r /etc/apt/keyrings/docker.gpg

  # Add Docker repository
  echo \
    "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] \
    https://download.docker.com/linux/${OS_ID} \
    $(lsb_release -cs) stable" \
    > /etc/apt/sources.list.d/docker.list

  apt-get update -qq
  apt-get install -y -qq \
    docker-ce \
    docker-ce-cli \
    containerd.io \
    docker-buildx-plugin \
    docker-compose-plugin

  systemctl enable --now docker
  log_ok "Docker Engine installed and started"
}

install_docker() {
  step "Installing Docker Engine"

  if docker --version &>/dev/null 2>&1; then
    local ver
    ver=$(docker --version | grep -oE '[0-9]+\.[0-9]+' | head -1)
    log_ok "Docker already installed: $(docker --version)"
  else
    case "$PKG_MGR" in
      dnf) install_docker_rhel ;;
      apt) install_docker_debian ;;
    esac
  fi

  # Verify docker compose plugin
  if ! docker compose version &>/dev/null 2>&1; then
    log_warn "Docker Compose plugin not found — attempting standalone install"
    local COMPOSE_VER="v2.27.0"
    mkdir -p /usr/local/lib/docker/cli-plugins
    curl -SL \
      "https://github.com/docker/compose/releases/download/${COMPOSE_VER}/docker-compose-linux-$(uname -m)" \
      -o /usr/local/lib/docker/cli-plugins/docker-compose
    chmod +x /usr/local/lib/docker/cli-plugins/docker-compose
    log_ok "Docker Compose plugin installed: $COMPOSE_VER"
  else
    log_ok "Docker Compose: $(docker compose version)"
  fi
}

# ── User group ────────────────────────────────────────────────────────────────
add_user_to_docker_group() {
  step "Docker Group Access"
  local caller="${SUDO_USER:-${USER:-}}"
  if [[ -n "$caller" && "$caller" != "root" ]]; then
    usermod -aG docker "$caller"
    log_ok "Added '$caller' to docker group"
    log_warn "Log out and back in (or run 'newgrp docker') for group to take effect"
    log_warn "Until then, prefix docker commands with sudo"
  else
    log "Running as root — no group change needed"
  fi
}

# ── Firewall ──────────────────────────────────────────────────────────────────
configure_firewall() {
  step "Firewall Configuration"
  local ports=(3000 3443 8000)   # HTTP, HTTPS, API

  if command -v firewall-cmd &>/dev/null && systemctl is-active --quiet firewalld 2>/dev/null; then
    log "Configuring firewalld…"
    for p in "${ports[@]}"; do
      firewall-cmd --permanent --add-port="${p}/tcp" 2>/dev/null && \
        log_ok "  Port ${p}/tcp opened"
    done
    firewall-cmd --reload
    log_ok "firewalld reloaded"

  elif command -v ufw &>/dev/null && ufw status 2>/dev/null | grep -q "active"; then
    log "Configuring ufw…"
    for p in "${ports[@]}"; do
      ufw allow "$p/tcp" 2>/dev/null && log_ok "  Port ${p}/tcp allowed"
    done
    log_ok "ufw rules applied"

  else
    log_warn "No active firewall detected (firewalld / ufw). Skipping port configuration."
    log_warn "If you have a firewall, open ports: ${ports[*]}"
  fi
}

# ── SELinux ───────────────────────────────────────────────────────────────────
configure_selinux() {
  if command -v getenforce &>/dev/null; then
    local mode
    mode=$(getenforce 2>/dev/null || echo "Disabled")
    if [[ "$mode" != "Disabled" ]]; then
      step "SELinux Configuration"
      setsebool -P httpd_can_network_connect 1 2>/dev/null || true
      log_ok "SELinux: httpd_can_network_connect enabled"
    fi
  fi
}

# ── Verify Docker is working ──────────────────────────────────────────────────
verify_docker() {
  step "Verifying Docker Installation"
  if docker run --rm hello-world &>/dev/null; then
    log_ok "Docker is working correctly (hello-world passed)"
  else
    log_warn "Docker test run failed — the service may still be starting"
    log_warn "Try: sudo systemctl status docker"
  fi
}

# ── Summary ───────────────────────────────────────────────────────────────────
print_summary() {
  echo ""
  echo -e "${GREEN}${BOLD}"
  cat <<'DONE'
  ╔══════════════════════════════════════════════════════════════╗
  ║   ✓  System preparation complete!                           ║
  ╚══════════════════════════════════════════════════════════════╝
DONE
  echo -e "${NC}"

  echo -e "  ${BOLD}Installed:${NC}"
  echo -e "  → Docker:         $(docker --version 2>/dev/null | cut -d' ' -f3 | tr -d ',')"
  echo -e "  → Docker Compose: $(docker compose version 2>/dev/null | grep -oE '[0-9]+\.[0-9]+\.[0-9]+')"
  echo -e "  → Git:            $(git --version | cut -d' ' -f3)"
  echo ""
  echo -e "  ${BOLD}Next step — install the application:${NC}"
  echo ""
  echo -e "  ${CYAN}sudo bash ${SCRIPT_DIR}/install.sh${NC}"
  echo ""
}

# ── Main ──────────────────────────────────────────────────────────────────────
main() {
  banner
  detect_os
  check_hardware
  patch_os
  install_base_tools
  install_docker
  add_user_to_docker_group
  configure_firewall
  configure_selinux
  verify_docker
  print_summary

  if [[ "$NO_INSTALL" == "false" ]]; then
    echo ""
    read -rp "  Run the application installer now? [Y/n]: " go
    if [[ "${go,,}" != "n" ]]; then
      bash "${SCRIPT_DIR}/install.sh"
    fi
  fi
}

main "$@"
