#!/bin/bash

# The main checkout is the developer's own instance on live data. A linked worktree, or any run with
# SOLUS_DEV_HOME set, gets its own data seeded from a read-only snapshot of ~/.solus/solus.db.
paths=($(git rev-parse --path-format=absolute --git-dir --git-common-dir))
electron_args=()
if [ -n "$SOLUS_DEV_HOME" ] || [ "${paths[0]}" != "${paths[1]}" ]; then
  dev_home="${SOLUS_DEV_HOME:-$PWD/.solus-dev}"
  export SOLUS_DATA_DIR="$dev_home/data"
  export SOLUS_ISOLATED_DEV=1
  mkdir -p "$SOLUS_DATA_DIR" "$dev_home/userdata"
  bun scripts/seed-dev-db.ts --if-missing "$@" || exit 1
  electron_args=(-- --user-data-dir="$dev_home/userdata")
  echo "[dev] isolated instance: data $SOLUS_DATA_DIR, electron userData $dev_home/userdata"
fi

trap 'trap - INT TERM HUP; kill 0' INT TERM HUP
[ -n "$(find dev-console.log -size +50M 2>/dev/null)" ] && : > dev-console.log

bun run electron-vite dev "${electron_args[@]}" 2>&1 | tee -a dev-console.log &

wait
