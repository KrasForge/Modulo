#!/usr/bin/env bash
# Run a command that has no network except loopback:  scripts/offline.sh npm run test:run --workspace=frontend
#
# The command sees a network namespace of its own, so a hidden download fails instead of
# passing on a machine that happens to be online. Not for the backend suite: Testcontainers
# needs the host's Docker ports. CI blocks outgoing traffic with iptables there, for the build only (ci.yml).
set -euo pipefail
[ $# -gt 0 ] || { echo "usage: $0 command [args...]" >&2; exit 2; }
run='ip link set lo up; exec "$@"'
if unshare --user --map-root-user --net true 2>/dev/null; then
  exec unshare --user --map-root-user --net bash -c "$run" offline "$@"
fi
# Distributions that restrict unprivileged user namespaces (Ubuntu 24.04).
exec sudo -E unshare --net bash -c 'ip link set lo up; exec setpriv --reuid "$0" --regid "$1" --init-groups env "PATH=$2" "${@:3}"' \
  "$(id -u)" "$(id -g)" "$PATH" "$@"
