#!/bin/bash




trap 'trap - INT TERM HUP; kill 0' INT TERM HUP
repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

bun run electron-vite dev 2>&1 | tee -a dev-console.log &


(cd "$repo_root/apps/client" && bun run vite build --logLevel warn 2>&1 | sed 's/^/[client] /' | tee -a "$repo_root/dev-console.log") &
wait
