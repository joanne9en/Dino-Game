#!/bin/sh
set -eu
cd "$(dirname "$0")"
profile=$(nmcli -g GENERAL.CON-UUID device show wlan0)
printf '%s\n' "$profile" | grep -Eq '^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$'
gateway=$(nmcli -g IP4.GATEWAY device show wlan0)
ping -n -I wlan0 -c 2 -W 2 "$gateway"
arping -I wlan0 -c 2 -w 3 "$gateway"
systemd-analyze verify ./arcade-wifi.service
install -D -m 0644 recover.py /usr/local/lib/arcade-wifi/recover.py
install -m 0644 arcade-wifi.service /etc/systemd/system/arcade-wifi.service
printf 'PROFILE=%s\n' "$profile" > /etc/arcade-wifi.conf
systemctl daemon-reload
systemctl enable --now arcade-wifi.service
systemctl is-active arcade-wifi.service
