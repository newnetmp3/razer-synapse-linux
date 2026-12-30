#!/bin/sh
# Installs the udev rule. Run it as root.
set -e
cd "$(dirname "$(readlink -f "$0")")"
install -Dm644 70-razer-synapse.rules /etc/udev/rules.d/70-razer-synapse.rules
udevadm control --reload
udevadm trigger --subsystem-match=hidraw --action=change
echo "Installed /etc/udev/rules.d/70-razer-synapse.rules"
