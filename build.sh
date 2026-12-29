#!/bin/sh
set -eu
export PATH="$PWD/.work/tools/bin:$PATH"
if [ "$(wasm-bindgen --version)" != "wasm-bindgen 0.2.131" ]; then
  echo "Install wasm-bindgen-cli 0.2.131 as described in README.md" >&2
  exit 1
fi
cargo build --locked -p web-demo
# Without these the modules hold the folders of whoever builds them, and differ on every computer.
CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUSTFLAGS="--remap-path-prefix=${CARGO_HOME:-$HOME/.cargo}=/cargo --remap-path-prefix=$PWD=/web" \
  cargo build --locked -p web-cloud -p web-ink --target wasm32-unknown-unknown --release
for name in cloud ink; do
  wasm-bindgen --target web --out-dir dist --out-name "$name" "target/wasm32-unknown-unknown/release/web_$name.wasm"
done
tsc
cp web/style.css web/index.html dist/
cp ink/NotoSans-LICENSE dist/
