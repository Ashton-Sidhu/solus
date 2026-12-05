#!/bin/sh





set -eu

RELEASE_DIR=$1
test -x "$RELEASE_DIR/bin/node"
PROXIED_PORT=34118
STATE=/var/lib/solus-managed
STAMP="$STATE/provisioned-$(basename "$RELEASE_DIR")"


if [ ! -f "$STAMP" ]; then
  sudo apt-get update -qq
  sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends \
    ca-certificates curl git lsof openssh-client procps ripgrep util-linux >/dev/null

  id solus >/dev/null 2>&1 || sudo useradd --system --no-create-home --home-dir /data/home --shell /usr/sbin/nologin solus

  sudo rm -rf "$RELEASE_DIR.agents"
  sudo env "PATH=$PATH" npm install -g --prefix "$RELEASE_DIR.agents" --no-fund --no-audit \
    --allow-scripts=@anthropic-ai/claude-code,@openai/codex \
    @anthropic-ai/claude-code @openai/codex >/dev/null

  sudo env PLAYWRIGHT_BROWSERS_PATH="$RELEASE_DIR.browsers" "$RELEASE_DIR/bin/node" \
    "$RELEASE_DIR/libexec/server/node_modules/playwright-core/cli.js" install --with-deps chromium >/dev/null
  sudo chmod -R a+rX "$RELEASE_DIR.agents" "$RELEASE_DIR.browsers"

  sudo mkdir -p "$STATE"
  sudo touch "$STAMP"
fi


own() {
  sudo chown solus:solus "$1"
  sudo find "$1" -mindepth 1 -maxdepth 1 -exec chown -h solus:solus {} +
}
sudo mkdir -p /data/state /data/state-seats /data/home/.claude /data/home/.codex /data/projects
own /data/state
own /data/state-seats
own /data/home
own /data/projects
sudo chmod 0700 /data/state /data/state-seats
sudo chmod 0755 /data/home /data/projects


export HOME=/data/home
export SOLUS_DATA_DIR=/data/state
export SOLUS_INSTALL_DIR="$RELEASE_DIR"
export SOLUS_NO_LAN_DISCOVERY=1
export SOLUS_TUNNEL_PORT=$PROXIED_PORT
export SOLUS_PROJECTS_ROOT=/data/projects
export PLAYWRIGHT_BROWSERS_PATH="$RELEASE_DIR.browsers"
export PATH="$RELEASE_DIR.agents/bin:$RELEASE_DIR/bin:/usr/local/bin:/usr/bin:/bin"
cd /data/home
exec sudo --preserve-env=HOME,SOLUS_DATA_DIR,SOLUS_INSTALL_DIR,SOLUS_NO_LAN_DISCOVERY,SOLUS_TUNNEL_PORT,SOLUS_PROJECTS_ROOT,PLAYWRIGHT_BROWSERS_PATH,PATH,SOLUS_LINK_CODE \
  setpriv --reuid=solus --regid=solus --init-groups \
  "$RELEASE_DIR/bin/node" "$RELEASE_DIR/libexec/server/standalone.js" --data-dir /data/state
