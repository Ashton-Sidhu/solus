#!/bin/bash




trap 'trap - INT TERM HUP; kill 0' INT TERM HUP
repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

build_client() {
  (cd "$repo_root/apps/client" && nice -n 10 bun run vite build --logLevel warn 2>&1 | sed 's/^/[client] /' | tee -a "$repo_root/dev-console.log") &
}

bun run electron-vite dev 2>&1 | tee -a dev-console.log | {
  while IFS= read -r line; do
    printf '%s\n' "$line"
    if [[ $line == *"starting electron app"* ]]; then
      build_client
      break
    fi
  done
  cat
  wait
} &

wait
