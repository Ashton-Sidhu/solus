#!/usr/bin/env bash
set -euo pipefail

SOLUS_DESKTOP_BUNDLE=node bun run electron-vite build --logLevel warn "$@" &
node_bundle=$!
renderer_status=0
SOLUS_DESKTOP_BUNDLE=renderer bun run electron-vite build --logLevel warn "$@" || renderer_status=$?
wait "$node_bundle"
exit "$renderer_status"
