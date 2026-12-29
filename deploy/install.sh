#!/usr/bin/env bash
# Installs or updates Trading Pro on a Linux server. Safe to run again: settings and data are kept.
set -euo pipefail
REPO=https://github.com/rubenemailviralles-ops/trading-pro-v2.git
DIR=${TRADING_PRO_DIR:-/opt/trading-pro}
[ "$(id -u)" = 0 ] || { echo "Run this as root, for example with sudo."; exit 1; }

command -v git >/dev/null || { apt-get update -qq && apt-get install -y -qq git; }
command -v curl >/dev/null || { apt-get update -qq && apt-get install -y -qq curl; }
if ! command -v docker >/dev/null; then echo "Installing Docker..."; curl -fsSL https://get.docker.com | sh; fi

if [ -d "$DIR/.git" ]; then git -C "$DIR" pull --ff-only -q; else git clone -q --depth 1 "$REPO" "$DIR"; fi
cd "$DIR/deploy"

if [ ! -f .env ]; then
  # sslip.io turns an IP address into a domain name, so https works without buying one.
  [ -n "${DOMAIN:-}" ] || DOMAIN="$(curl -4fsS https://api.ipify.org | tr . -).sslip.io"
  umask 077
  printf 'DOMAIN=%s\nAPP_PASSWORD=%s\nALLOW_LIVE_TRADING=false\nANTHROPIC_API_KEY=\n' "$DOMAIN" "$(head -c 18 /dev/urandom | base64 | tr '+/' '-_')" > .env
fi

if ! docker compose pull -q app 2>/dev/null; then
  echo "No ready-made image available, building here. This takes a few minutes."
  # Building needs about 2 GB. Small servers get temporary swap.
  if [ "$(awk '/MemTotal/{print $2}' /proc/meminfo)" -lt 2500000 ] && [ ! -f /swapfile ]; then fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile && echo '/swapfile none swap sw 0 0' >> /etc/fstab; fi
  docker compose build app
fi
docker compose up -d --remove-orphans
echo
echo "Trading Pro is running and starts again by itself after a crash or reboot."
echo "  Address:  https://$(sed -n 's/^DOMAIN=//p' .env)"
echo "  Password: $(sed -n 's/^APP_PASSWORD=//p' .env)"
echo "Ports 80 and 443 must be open. The first visit can take a minute while the certificate is issued."
