#!/bin/bash

set -e



liparios_header() {
    local cols=$(tput cols)

    while IFS= read -r line; do
        local len=${#line}

        if [ $len -ge $cols ]; then
            echo "$line"
        else
            local padding=$(( (cols - len) / 2 ))
            printf "%*s%s\n" $padding "" "$line"
        fi
    done << "EOF"
 █████       █████ ███████████    █████████   ███████████   █████               ███████     █████████ 
░░███       ░░███ ░░███░░░░░███  ███░░░░░███ ░░███░░░░░███ ░░███              ███░░░░░███  ███░░░░░███
 ░███        ░███  ░███    ░███ ░███    ░███  ░███    ░███  ░███             ███     ░░███░███    ░░░ 
 ░███        ░███  ░██████████  ░███████████  ░██████████   ░███  ██████████░███      ░███░░█████████ 
 ░███        ░███  ░███░░░░░░   ░███░░░░░███  ░███░░░░░███  ░███ ░░░░░░░░░░ ░███      ░███ ░░░░░░░░███
 ░███      █ ░███  ░███         ░███    ░███  ░███    ░███  ░███            ░░███     ███  ███    ░███
 ███████████ █████ █████        █████   █████ █████   █████ █████            ░░░███████░  ░░█████████ 
░░░░░░░░░░░ ░░░░░ ░░░░░        ░░░░░   ░░░░░ ░░░░░   ░░░░░ ░░░░░               ░░░░░░░     ░░░░░░░░░  
EOF
}


echo ''
echo ''
echo ''
liparios_header
echo ''
echo 'version 1.0.0' 



LIPARIOS_HOME="/opt/liparios"

echo "[INFO] Stopping services..."

# for service in liparios-core liparios-monitor liparios-video liparios-dashboard liparios-door-access; do
for service in liparios-core liparios-monitor liparios-door-stream; do
  if systemctl list-units --full -all | grep -q "$service.service"; then
    echo "[SYSTEMD] Stopping $service"
    systemctl stop "$service" || true
  fi
done

echo "[INFO] Disabling services..."

for service in liparios-core liparios-monitor liparios-door-stream; do
  if systemctl list-unit-files | grep -q "$service.service"; then
    echo "[SYSTEMD] Disabling $service"
    systemctl disable "$service" || true
  fi
done

echo "[INFO] Removing service files..."

for service in liparios-core liparios-monitor liparios-door-stream; do
  SERVICE_FILE="/etc/systemd/system/$service.service"
  if [ -f "$SERVICE_FILE" ]; then
    echo "[SYSTEMD] Removing $SERVICE_FILE"
    rm -f "$SERVICE_FILE"
  fi
done

echo "[INFO] Reloading systemd..."
systemctl daemon-reload

echo "[INFO] Removing cronjobs..."

CRON_FILE="/etc/cron.d/liparios"

if [ -f "$CRON_FILE" ]; then
  echo "[CRON] Removing $CRON_FILE"
  rm -f "$CRON_FILE"
fi

echo "[INFO] Removing LipariOS files..."

if [ -d "$LIPARIOS_HOME" ]; then
  echo "[FS] Removing $LIPARIOS_HOME"
  rm -rf "$LIPARIOS_HOME"
fi

echo "[INFO] Cleanup temp files..."
rm -rf /tmp/liparios-installer || true

echo ""
echo "======================================"
echo " LipariOS successfully removed"
echo "======================================"