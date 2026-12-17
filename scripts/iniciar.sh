#!/bin/sh
# Liga o coletor (usado no início do Hyprland). O log recomeça a cada vez.
cd "$(dirname "$0")/.." || exit 1
data="${XDG_DATA_HOME:-$HOME/.local/share}/focus-supervisor"
mkdir -p "$data"
exec /usr/bin/node --disable-warning=ExperimentalWarning dist/src/index.js > "$data/coletor.log" 2>&1
