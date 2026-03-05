#!/usr/bin/env bash
# ═══════════════════════════════════════════════════════════════════════════════
#  SDI Nutanix VM Manager — Interactive Setup Wizard
#
#  Creates or updates the .env file with all required configuration.
#  Safe to re-run — it will offer to keep or overwrite existing values.
#
#  Usage:
#    bash setup.sh
# ═══════════════════════════════════════════════════════════════════════════════

set -euo pipefail

# ── Colours ───────────────────────────────────────────────────────────────────
RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'
BLUE='\033[0;34m'; CYAN='\033[0;36m'; BOLD='\033[1m'; DIM='\033[2m'; NC='\033[0m'

log_ok()   { echo -e "${GREEN}  ✓${NC} $*"; }
log_warn() { echo -e "${YELLOW}  ⚠${NC} $*"; }
log_info() { echo -e "${CYAN}  →${NC} $*"; }
section()  { echo -e "\n${BLUE}${BOLD}  ━━  $*  ━━${NC}"; }

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="${SCRIPT_DIR}/.env"

# ── Banner ────────────────────────────────────────────────────────────────────
clear 2>/dev/null || true
echo -e "${BLUE}${BOLD}"
cat <<'BANNER'

  ╔═══════════════════════════════════════════════════════════════╗
  ║      SDI Nutanix VM Manager  ·  Setup Wizard                 ║
  ║      Configures .env with all required settings              ║
  ╚═══════════════════════════════════════════════════════════════╝

BANNER
echo -e "${NC}"

# ── Load existing values if .env exists ───────────────────────────────────────
declare -A CURRENT
if [[ -f "$ENV_FILE" ]]; then
  log_warn ".env already exists at $ENV_FILE"
  echo -e "  ${DIM}Existing values will be shown as defaults — press Enter to keep them.${NC}"
  echo ""
  while IFS='=' read -r key val; do
    [[ "$key" =~ ^#.*$ || -z "$key" ]] && continue
    key="${key//[[:space:]]/}"
    val="${val%%#*}"   # strip inline comments
    val="${val//[[:space:]]/}"
    CURRENT["$key"]="${val}"
  done < "$ENV_FILE"
fi

# Helper: prompt with existing value shown as default
ask() {
  local var_name="$1"
  local prompt="$2"
  local default="${CURRENT[$var_name]:-${3:-}}"
  local secret="${4:-false}"

  local display_default=""
  if [[ -n "$default" ]]; then
    if [[ "$secret" == "true" ]]; then
      display_default=" [${DIM}****${NC}]"
    else
      display_default=" [${DIM}${default}${NC}]"
    fi
  fi

  local result=""
  while true; do
    echo -ne "  ${prompt}${display_default}: "
    if [[ "$secret" == "true" ]]; then
      read -rs result
      echo ""
    else
      read -r result
    fi
    result="${result:-$default}"
    if [[ -n "$result" ]]; then
      printf -v "$var_name" '%s' "$result"
      return 0
    fi
    echo -e "  ${RED}  Value required.${NC}"
  done
}

ask_optional() {
  local var_name="$1"
  local prompt="$2"
  local default="${CURRENT[$var_name]:-}"
  local secret="${3:-false}"

  local display_default=""
  if [[ -n "$default" ]]; then
    if [[ "$secret" == "true" ]]; then
      display_default=" [${DIM}****${NC}]"
    else
      display_default=" [${DIM}${default}${NC}]"
    fi
  else
    display_default=" [${DIM}skip${NC}]"
  fi

  echo -ne "  ${prompt}${display_default}: "
  if [[ "$secret" == "true" ]]; then
    read -rs result
    echo ""
  else
    read -r result
  fi
  printf -v "$var_name" '%s' "${result:-$default}"
}

yn() {
  local var_name="$1"
  local prompt="$2"
  local default="${3:-y}"
  echo -ne "  ${prompt} [${default^^}/${default,,/n/Y}]: "
  local ans=""
  read -r ans
  ans="${ans:-$default}"
  if [[ "${ans,,}" == "y" ]]; then
    printf -v "$var_name" '%s' "true"
  else
    printf -v "$var_name" '%s' "false"
  fi
}

# ─────────────────────────────────────────────────────────────────────────────
section "1 of 5 — AI API Key"
# ─────────────────────────────────────────────────────────────────────────────
echo ""
echo -e "  The chat agent needs an AI API key to process requests."
echo -e "  Configure one or more providers below. Priority: Groq → Anthropic → OpenRouter."
echo -e "  ${DIM}Press Enter to skip a provider.${NC}"
echo ""

echo -e "  ${BOLD}Option A: Groq${NC}  (recommended — fast, generous free tier)"
echo -e "  ${DIM}Get a free key at: https://console.groq.com${NC}"
ask_optional GROQ_API_KEY "  Groq API key" true

echo ""
echo -e "  ${BOLD}Option B: Anthropic${NC}  (high quality, pay-as-you-go)"
echo -e "  ${DIM}Get a key at: https://console.anthropic.com${NC}"
ask_optional ANTHROPIC_API_KEY "  Anthropic API key" true

echo ""
echo -e "  ${BOLD}Option C: OpenRouter${NC}  (free fallback with daily limits)"
echo -e "  ${DIM}Get a free key at: https://openrouter.ai${NC}"
ask_optional OPENROUTER_API_KEY "  OpenRouter API key" true

# Warn if no key was set
if [[ -z "${GROQ_API_KEY:-}" && -z "${ANTHROPIC_API_KEY:-}" && -z "${OPENROUTER_API_KEY:-}" ]]; then
  echo ""
  log_warn "No AI key configured — the chat agent will not function."
  log_warn "You can re-run setup.sh at any time to add a key."
fi

# ─────────────────────────────────────────────────────────────────────────────
section "2 of 5 — Application Security"
# ─────────────────────────────────────────────────────────────────────────────
echo ""
echo -e "  A strong SECRET_KEY is required to sign JWT session tokens."
echo -e "  ${DIM}Leave blank to auto-generate a secure random key.${NC}"
echo ""

SECRET_KEY="${CURRENT[SECRET_KEY]:-}"
if [[ -z "$SECRET_KEY" || "$SECRET_KEY" == "change-me-in-production" ]]; then
  SECRET_KEY=$(openssl rand -hex 32 2>/dev/null || python3 -c "import secrets; print(secrets.token_hex(32))")
  log_info "Auto-generated SECRET_KEY"
  echo -ne "  ${DIM}(press Enter to use generated key, or type a custom one)${NC}: "
  read -r custom_key
  [[ -n "$custom_key" ]] && SECRET_KEY="$custom_key"
else
  echo -ne "  SECRET_KEY [${DIM}****${NC}]: "
  read -r custom_key
  [[ -n "$custom_key" ]] && SECRET_KEY="$custom_key"
fi

echo ""
echo -e "  JWT session lifetime (hours). Users will be logged out after this."
ask JWT_EXPIRE_HOURS "  JWT_EXPIRE_HOURS" "8"

# ─────────────────────────────────────────────────────────────────────────────
section "3 of 5 — Default Admin Account"
# ─────────────────────────────────────────────────────────────────────────────
echo ""
echo -e "  The default admin account is created on first startup."
echo -e "  The user ${BOLD}must${NC} change this password immediately after first login."
echo ""
ask DEFAULT_ADMIN_PASSWORD "  Initial admin password" "Admin@SDI2024!" true

# ─────────────────────────────────────────────────────────────────────────────
section "4 of 5 — Nutanix Connectivity"
# ─────────────────────────────────────────────────────────────────────────────
echo ""
echo -e "  Nutanix Prism Central endpoint credentials are configured in the web UI"
echo -e "  (Configuration → Endpoints → Add Endpoint) after the application starts."
echo ""
echo -e "  ${BOLD}SSL Certificate Verification${NC}"
echo -e "  Should the app verify TLS certificates when connecting to Prism Central?"
echo -e "  ${DIM}Set to N for lab/dev environments with self-signed Nutanix certificates.${NC}"
echo ""
current_ssl="${CURRENT[NUTANIX_SSL_VERIFY]:-true}"
default_ssl_prompt="Y/n"
[[ "$current_ssl" == "false" ]] && default_ssl_prompt="y/N"
echo -ne "  Verify Nutanix SSL certificates? [${default_ssl_prompt}]: "
read -r ssl_ans
ssl_ans="${ssl_ans:-$current_ssl}"
if [[ "${ssl_ans,,}" == "n" || "${ssl_ans,,}" == "false" ]]; then
  NUTANIX_SSL_VERIFY="false"
  log_warn "SSL verification disabled — only use this in lab/dev environments"
else
  NUTANIX_SSL_VERIFY="true"
fi

# ─────────────────────────────────────────────────────────────────────────────
section "5 of 5 — Review & Write"
# ─────────────────────────────────────────────────────────────────────────────
echo ""
echo -e "  ${BOLD}Configuration Summary:${NC}"
echo ""
echo -e "  ┌─────────────────────────────────────────────────────────────┐"

# AI keys
if [[ -n "${GROQ_API_KEY:-}" ]]; then
  echo -e "  │  Groq API key       : ${GREEN}configured${NC}                          │"
else
  echo -e "  │  Groq API key       : ${DIM}not set${NC}                              │"
fi
if [[ -n "${ANTHROPIC_API_KEY:-}" ]]; then
  echo -e "  │  Anthropic API key  : ${GREEN}configured${NC}                          │"
else
  echo -e "  │  Anthropic API key  : ${DIM}not set${NC}                              │"
fi
if [[ -n "${OPENROUTER_API_KEY:-}" ]]; then
  echo -e "  │  OpenRouter API key : ${GREEN}configured${NC}                          │"
else
  echo -e "  │  OpenRouter API key : ${DIM}not set${NC}                              │"
fi

echo -e "  │  SECRET_KEY         : ${GREEN}****${NC} (set)                           │"
echo -e "  │  JWT_EXPIRE_HOURS   : ${JWT_EXPIRE_HOURS}                                         │"
echo -e "  │  Nutanix SSL verify : ${NUTANIX_SSL_VERIFY}                                    │"
echo -e "  └─────────────────────────────────────────────────────────────┘"
echo ""

echo -ne "  Write to ${CYAN}${ENV_FILE}${NC}? [Y/n]: "
read -r confirm
if [[ "${confirm,,}" == "n" ]]; then
  echo ""
  log_warn "Aborted — no changes written."
  exit 0
fi

# ── Write .env ─────────────────────────────────────────────────────────────
cat > "$ENV_FILE" <<EOF
# SDI Nutanix VM Manager — Environment configuration
# Generated by setup.sh on $(date -u +"%Y-%m-%dT%H:%M:%SZ")
# Re-run 'bash setup.sh' at any time to update these values.

# ── AI API Keys ──────────────────────────────────────────────────────────────
# Priority order: Groq → Anthropic → OpenRouter
# The first key found is used. Comment out providers you don't have.
EOF

if [[ -n "${GROQ_API_KEY:-}" ]]; then
  echo "GROQ_API_KEY=${GROQ_API_KEY}" >> "$ENV_FILE"
else
  echo "# GROQ_API_KEY=" >> "$ENV_FILE"
fi

if [[ -n "${ANTHROPIC_API_KEY:-}" ]]; then
  echo "ANTHROPIC_API_KEY=${ANTHROPIC_API_KEY}" >> "$ENV_FILE"
else
  echo "# ANTHROPIC_API_KEY=" >> "$ENV_FILE"
fi

if [[ -n "${OPENROUTER_API_KEY:-}" ]]; then
  echo "OPENROUTER_API_KEY=${OPENROUTER_API_KEY}" >> "$ENV_FILE"
else
  echo "# OPENROUTER_API_KEY=" >> "$ENV_FILE"
fi

cat >> "$ENV_FILE" <<EOF

# ── Application Security ─────────────────────────────────────────────────────
SECRET_KEY=${SECRET_KEY}
JWT_EXPIRE_HOURS=${JWT_EXPIRE_HOURS}

# ── Admin Account ────────────────────────────────────────────────────────────
# This password is used only on first startup to create the default admin user.
# The user is forced to change it on first login.
DEFAULT_ADMIN_PASSWORD=${DEFAULT_ADMIN_PASSWORD}

# ── Nutanix Connectivity ─────────────────────────────────────────────────────
# Set to false ONLY for lab/dev environments with self-signed Nutanix certs
NUTANIX_SSL_VERIFY=${NUTANIX_SSL_VERIFY}
EOF

chmod 600 "$ENV_FILE"

echo ""
log_ok ".env written to: $ENV_FILE"
log_ok "File permissions set to 600 (owner read/write only)"

# ── Next steps ────────────────────────────────────────────────────────────────
echo ""
echo -e "${GREEN}${BOLD}"
cat <<'DONE'
  ╔═══════════════════════════════════════════════════════════════╗
  ║   ✓  Setup complete!                                         ║
  ╚═══════════════════════════════════════════════════════════════╝
DONE
echo -e "${NC}"

if [[ -f "${SCRIPT_DIR}/docker-compose.yml" ]]; then
  echo -e "  ${BOLD}Start the application:${NC}"
  echo ""
  echo -e "  ${CYAN}docker compose up -d --build${NC}"
  echo ""
  echo -e "  Or use the installer for a full setup:"
  echo -e "  ${CYAN}sudo bash install.sh${NC}"
  echo ""
  echo -e "  ${BOLD}Access the UI:${NC}"
  local_ip=$(hostname -I 2>/dev/null | awk '{print $1}') || local_ip="<server-ip>"
  echo -e "  → ${CYAN}https://${local_ip}:3443${NC}"
  echo ""
  echo -e "  ${BOLD}Default login:${NC}  admin  /  ${DEFAULT_ADMIN_PASSWORD}"
  echo -e "  ${YELLOW}  You will be prompted to change the password on first login.${NC}"
fi
echo ""
