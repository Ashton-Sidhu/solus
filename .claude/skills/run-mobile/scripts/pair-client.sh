#!/usr/bin/env bash

set -euo pipefail

usage() {
  echo "Usage: $0 <data-dir> <device-reachable-host-origin> <agent-device-command> <target-args...>" >&2
  exit 2
}

[[ $# -ge 4 ]] || usage

data_dir="$1"
mobile_origin="$2"
agent_device_command="$3"
shift 3

repo_root="$(git rev-parse --show-toplevel)"
cd "$repo_root"

if ! pairing_output="$(bun scripts/agent/pair.ts --data-dir "$data_dir" --origin "$mobile_origin" 2>&1)"; then
  echo "Could not mint a mobile pairing link. Is the host for $data_dir running?" >&2
  exit 1
fi

pairing_url="$(printf '%s\n' "$pairing_output" | sed -n 's/^Pair URL: //p' | tail -n 1)"
if [[ -z "$pairing_url" ]]; then
  echo "Could not parse the mobile pairing URL." >&2
  exit 1
fi

deep_link="$(PAIRING_URL="$pairing_url" node -e '
const query = new URLSearchParams({ pairingUrl: process.env.PAIRING_URL, autoConnect: "1" });
process.stdout.write(`solus-dev://connections/new?${query}`);
')"

if ! "$agent_device_command" open sh.solus.mobile.dev "$deep_link" "$@" >/dev/null 2>&1; then
  echo "AgentDevice could not open the pairing route. Check the Devices pane and retry with a fresh link." >&2
  exit 1
fi

echo "Opened the Add host route with a fresh pairing link."
