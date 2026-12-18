#!/bin/sh
set -eu

out=build/phone-passkeys
crate=webauthn-authenticator-rs-0.6.3
checksum=5851f452b05ff00143879f4bd637277675163efe8fd7685b0743b62039f7b5b4
mkdir -p "$out"
archive="$out/$crate.crate"
if [ ! -f "$archive" ]; then
  curl --fail --silent --show-error --proto '=https' "https://static.crates.io/crates/webauthn-authenticator-rs/$crate.crate" -o "$archive"
fi
printf '%s  %s\n' "$checksum" "$archive" | shasum -a 256 --check
tar -xzf "$archive" -C "$out"
patch -s -d "$out/$crate" -p1 < native/phone-passkeys/user-handle.patch
patch -s -d "$out/$crate" -p1 < native/phone-passkeys/extension-io.patch
cargo build --locked -j 2 --manifest-path native/phone-passkeys/Cargo.toml --target-dir "$out"
