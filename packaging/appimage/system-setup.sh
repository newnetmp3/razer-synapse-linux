#!/bin/sh
# The parts of the AppImage's setup that need root: the udev rules and, on
# systems like Ubuntu 24.04, an AppArmor profile that lets it use a sandbox.
set -e
rules=$(cat "$(dirname "$(readlink -f "$0")")/../70-razer-synapse.rules")
profile=
if [ "$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null)" = 1 ] && [ -n "$SYNAPSE_LINUX_APPIMAGE" ]; then
  file=$(readlink -f "$SYNAPSE_LINUX_APPIMAGE")
  case $file in
    *[!A-Za-z0-9/._\ +-]*) echo "Move the AppImage to a path of plain letters and digits first." >&2; exit 1 ;;
  esac
  profile="abi <abi/4.0>,
include <tunables/global>

# Allows everything it could do without a profile, and user namespaces.
profile razer-synapse-linux \"$file\" flags=(default_allow) {
  userns,
}"
  echo "This also lets $file use a sandbox. Run it again if you move that file."
fi

# Root cannot read a mounted AppImage, so the files' text is handed over.
job='set -e
printf "%s\n" "$1" > /etc/udev/rules.d/70-razer-synapse.rules
chmod 644 /etc/udev/rules.d/70-razer-synapse.rules
udevadm control --reload
udevadm trigger --subsystem-match=hidraw --action=change
echo "Installed /etc/udev/rules.d/70-razer-synapse.rules"
if [ -n "$2" ]; then
  printf "%s\n" "$2" > /etc/apparmor.d/razer-synapse-linux
  chmod 644 /etc/apparmor.d/razer-synapse-linux
  apparmor_parser -r /etc/apparmor.d/razer-synapse-linux
  echo "Installed /etc/apparmor.d/razer-synapse-linux"
fi'
if [ "$(id -u)" = 0 ]; then as=; elif [ -t 0 ] && command -v sudo >/dev/null; then as=sudo; else as=pkexec; fi
cd /
exec $as sh -c "$job" sh "$rules" "$profile"
