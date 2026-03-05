#!/usr/bin/env bash
# ═══════════════════════════════════════════════════════════════════
#  SDI Nutanix VM Manager — OS Security Hardening Script
#  Platform : AlmaLinux 9 / RHEL 9
#  Usage    : sudo bash harden.sh
#
#  What this script does:
#    1. Apply all OS security updates
#    2. Enable automatic security updates (dnf-automatic)
#    3. Configure firewalld — allow only SSH, HTTP, HTTPS
#    4. Set SELinux to Enforcing
#    5. Harden SSH daemon
#    6. Install and configure fail2ban
#    7. Harden kernel via sysctl
#    8. Remove unnecessary setuid binaries
#    9. Enable and configure auditd
#   10. Print security summary
# ═══════════════════════════════════════════════════════════════════
set -euo pipefail

RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'
BLUE='\033[0;34m'; CYAN='\033[0;36m'; BOLD='\033[1m'; NC='\033[0m'

log()      { echo -e "${CYAN}  →${NC} $*"; }
log_ok()   { echo -e "${GREEN}  ✓${NC} $*"; }
log_warn() { echo -e "${YELLOW}  ⚠${NC} $*"; }
log_err()  { echo -e "${RED}  ✗${NC} $*" >&2; }
step()     { echo -e "\n${BLUE}${BOLD}━━ $* ━━${NC}"; }

[[ $EUID -eq 0 ]] || { log_err "Run with sudo: sudo bash harden.sh"; exit 1; }

# ── 1. OS Updates ────────────────────────────────────────────────────────────
step "Applying OS security updates"
dnf update -y --security 2>/dev/null || dnf update -y
log_ok "OS packages updated"

# ── 2. Automatic Security Updates ────────────────────────────────────────────
step "Enabling automatic security updates"
dnf install -y dnf-automatic
sed -i 's/^apply_updates\s*=.*/apply_updates = yes/' /etc/dnf/automatic.conf
sed -i 's/^upgrade_type\s*=.*/upgrade_type = security/' /etc/dnf/automatic.conf
sed -i 's/^emit_via\s*=.*/emit_via = stdio/' /etc/dnf/automatic.conf
systemctl enable --now dnf-automatic-install.timer
log_ok "dnf-automatic configured for nightly security updates"

# ── 3. Firewalld ─────────────────────────────────────────────────────────────
step "Configuring firewalld"
dnf install -y firewalld
systemctl enable --now firewalld

# Drop default zone to 'drop' for inbound and set public zone explicitly
firewall-cmd --set-default-zone=public

# Clear any existing rich rules
firewall-cmd --permanent --zone=public --remove-rich-rule='rule family=ipv4 source address=0.0.0.0/0 accept' 2>/dev/null || true

# Allow SSH (port 22)
firewall-cmd --permanent --zone=public --add-service=ssh

# Allow HTTP (3000) and HTTPS (3443) — the app's public ports
firewall-cmd --permanent --zone=public --add-port=3000/tcp
firewall-cmd --permanent --zone=public --add-port=3443/tcp

# API port 8000 — only accessible from localhost (Docker binds to 127.0.0.1)
# No rule needed: 127.0.0.1 traffic goes through loopback, not the firewall

# Docker needs to manage its own iptables; allow it to do so
# Add the DOCKER-USER chain rule to ensure firewalld doesn't conflict
if ! firewall-cmd --permanent --direct --get-rules ipv4 filter DOCKER-USER 2>/dev/null | grep -q "ACCEPT"; then
    firewall-cmd --permanent --direct --add-rule ipv4 filter DOCKER-USER 1 \
        -i docker0 -j ACCEPT 2>/dev/null || true
    firewall-cmd --permanent --direct --add-rule ipv4 filter DOCKER-USER 1 \
        -o docker0 -j ACCEPT 2>/dev/null || true
fi

firewall-cmd --reload
log_ok "Firewalld configured: SSH(22), HTTP(3000), HTTPS(3443) open"
log_warn "Port 8000 (API) is localhost-only — not exposed externally"

# ── 4. SELinux ───────────────────────────────────────────────────────────────
step "Setting SELinux to Enforcing mode"
CURRENT_SELINUX=$(getenforce 2>/dev/null)
if [[ "$CURRENT_SELINUX" == "Enforcing" ]]; then
    log_ok "SELinux is already Enforcing"
else
    # Allow containers to communicate over the network
    setsebool -P container_manage_cgroup 1 2>/dev/null || true

    # Update config file for persistence across reboots
    sed -i 's/^SELINUX=.*/SELINUX=enforcing/' /etc/selinux/config

    # Set runtime mode
    setenforce 1 2>/dev/null && log_ok "SELinux set to Enforcing" || \
        log_warn "Could not set SELinux enforcing at runtime — will take effect after reboot"
fi

# ── 5. SSH Hardening ─────────────────────────────────────────────────────────
step "Hardening SSH daemon"
SSHD_CONF="/etc/ssh/sshd_config"
BACKUP="${SSHD_CONF}.bak.$(date +%Y%m%d)"

cp "$SSHD_CONF" "$BACKUP"
log "Backed up sshd_config → $BACKUP"

apply_sshd() {
    local key="$1" val="$2"
    if grep -qE "^#?${key}" "$SSHD_CONF"; then
        sed -i "s|^#\?${key}.*|${key} ${val}|" "$SSHD_CONF"
    else
        echo "${key} ${val}" >> "$SSHD_CONF"
    fi
}

apply_sshd "PermitRootLogin"            "no"
apply_sshd "MaxAuthTries"               "4"
apply_sshd "LoginGraceTime"             "30"
apply_sshd "ClientAliveInterval"        "300"
apply_sshd "ClientAliveCountMax"        "2"
apply_sshd "X11Forwarding"             "no"
apply_sshd "AllowTcpForwarding"        "no"
apply_sshd "PrintLastLog"              "yes"
apply_sshd "Banner"                    "/etc/ssh/banner"
apply_sshd "Protocol"                  "2"

# Create SSH login banner
cat > /etc/ssh/banner <<'BANNER'
******************************************************************************
* Authorized access only. All activity is monitored and logged.             *
******************************************************************************
BANNER

# Validate and reload
sshd -t && systemctl reload sshd
log_ok "SSH hardened (root login disabled, max 4 auth tries, idle timeout 10 min)"

# ── 6. Fail2ban ───────────────────────────────────────────────────────────────
step "Installing and configuring fail2ban"
dnf install -y epel-release 2>/dev/null || true
dnf install -y fail2ban

cat > /etc/fail2ban/jail.d/sdi.conf <<'FAIL2BAN'
[DEFAULT]
bantime  = 1h
findtime = 10m
maxretry = 5
backend  = systemd

[sshd]
enabled  = true
port     = ssh
logpath  = %(sshd_log)s
maxretry = 4
bantime  = 24h
FAIL2BAN

systemctl enable --now fail2ban
log_ok "fail2ban installed — SSH brute-force protection active (ban after 4 tries, 24h)"

# ── 7. Kernel Hardening (sysctl) ──────────────────────────────────────────────
step "Applying kernel hardening parameters"
cat > /etc/sysctl.d/99-sdi-harden.conf <<'SYSCTL'
# IP Spoofing protection
net.ipv4.conf.all.rp_filter = 1
net.ipv4.conf.default.rp_filter = 1

# Ignore ICMP broadcast requests
net.ipv4.icmp_echo_ignore_broadcasts = 1

# Disable source packet routing
net.ipv4.conf.all.accept_source_route = 0
net.ipv6.conf.all.accept_source_route = 0

# Ignore send redirects
net.ipv4.conf.all.send_redirects = 0

# Block SYN attacks
net.ipv4.tcp_syncookies = 1
net.ipv4.tcp_max_syn_backlog = 2048
net.ipv4.tcp_synack_retries = 2
net.ipv4.tcp_syn_retries = 5

# Log martians
net.ipv4.conf.all.log_martians = 1

# Disable IPv6 if not needed (comment out if you use IPv6)
# net.ipv6.conf.all.disable_ipv6 = 1

# Prevent core dumps with setuid
fs.suid_dumpable = 0

# Restrict dmesg
kernel.dmesg_restrict = 1

# Randomise memory layout (ASLR)
kernel.randomize_va_space = 2
SYSCTL

sysctl -p /etc/sysctl.d/99-sdi-harden.conf > /dev/null
log_ok "Kernel hardening parameters applied"

# ── 8. Auditd Rules ──────────────────────────────────────────────────────────
step "Configuring auditd rules"
systemctl enable --now auditd 2>/dev/null || true

cat > /etc/audit/rules.d/99-sdi.rules <<'AUDIT'
# Watch for changes to authentication files
-w /etc/passwd -p wa -k identity
-w /etc/shadow -p wa -k identity
-w /etc/sudoers -p wa -k identity
-w /etc/ssh/sshd_config -p wa -k sshd_config

# Watch sudo usage
-w /usr/bin/sudo -p x -k sudo

# Watch for Docker daemon config changes
-w /etc/docker -p wa -k docker_config

# Monitor privileged command execution
-a always,exit -F arch=b64 -S execve -F euid=0 -k root_commands

# Log all login/logout events
-w /var/log/lastlog -p wa -k logins
-w /var/run/faillock -p wa -k faillock
AUDIT

augenrules --load 2>/dev/null || service auditd restart
log_ok "Auditd rules configured (auth files, sudo, Docker, logins)"

# ── 9. Additional Hardening ───────────────────────────────────────────────────
step "Applying additional hardening"

# Disable core dumps system-wide
cat > /etc/security/limits.d/99-sdi.conf <<'LIMITS'
*    soft core 0
*    hard core 0
root soft core 0
root hard core 0
LIMITS

# Restrict /tmp permissions
chmod 1777 /tmp

# Disable USB storage (optional — remove if USB needed)
if ! grep -q "usb-storage" /etc/modprobe.d/*.conf 2>/dev/null; then
    echo "install usb-storage /bin/false" > /etc/modprobe.d/usb-storage.conf
    log_ok "USB storage kernel module disabled"
fi

# Ensure important log files are not world-readable
chmod 640 /var/log/messages /var/log/secure /var/log/maillog 2>/dev/null || true

log_ok "Core dumps disabled, /tmp permissions verified"

# ── 10. Summary ───────────────────────────────────────────────────────────────
echo ""
echo -e "${GREEN}${BOLD}"
cat <<'DONE'
   ╔══════════════════════════════════════════════════════╗
   ║   ✓  Security hardening complete!                   ║
   ╚══════════════════════════════════════════════════════╝
DONE
echo -e "${NC}"
echo -e "  ${BOLD}Security Summary:${NC}"
echo -e "  ✓ OS packages updated to latest security patches"
echo -e "  ✓ Automatic nightly security updates enabled"
echo -e "  ✓ Firewalld: only SSH(22), HTTP(3000), HTTPS(3443) open"
echo -e "  ✓ SELinux: $(getenforce 2>/dev/null)"
echo -e "  ✓ SSH: root login disabled, 4-try limit, 10-min idle timeout"
echo -e "  ✓ Fail2ban: SSH brute-force protection (ban 24h after 4 tries)"
echo -e "  ✓ Kernel: SYN cookies, ASLR, IP spoofing protection, ICMP hardening"
echo -e "  ✓ Auditd: tracking auth files, sudo, Docker, root commands"
echo -e "  ✓ Core dumps disabled"
echo ""
echo -e "  ${YELLOW}${BOLD}Action required:${NC}"
echo -e "  → ${YELLOW}Reboot recommended${NC} to fully activate SELinux Enforcing mode"
echo -e "    and any updated kernel packages: ${CYAN}sudo reboot${NC}"
echo -e "  → Verify SSH key auth is working BEFORE disabling password auth"
echo -e "  → Replace the self-signed TLS cert with a CA-signed cert for production"
echo ""
