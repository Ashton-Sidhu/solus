#!/bin/bash




trap 'trap - INT TERM HUP; kill 0' INT TERM HUP

bun run electron-vite dev 2>&1 | tee -a dev-console.log &

wait
