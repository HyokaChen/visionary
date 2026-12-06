#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
mkdir -p "$root/apps/web/public/wasm"

rustup run stable rustc \
  --target wasm32-unknown-unknown \
  --crate-type cdylib \
  -O \
  -C panic=abort \
  -o "$root/apps/web/public/wasm/row-sort.wasm" \
  "$root/apps/web/wasm/row-sort.rs"
