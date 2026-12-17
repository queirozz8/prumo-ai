#!/bin/sh
# Servidor do Ollama só neste PC, sem nuvem, com a GPU via Vulkan. Não faz nada se já houver um rodando.
data="${XDG_DATA_HOME:-$HOME/.local/share}/focus-supervisor"
mkdir -p "$data"
curl -s -m 2 http://127.0.0.1:11434/api/tags > /dev/null && exit 0
OLLAMA_NO_CLOUD=1 OLLAMA_VULKAN=1 OLLAMA_MAX_LOADED_MODELS=1 OLLAMA_NUM_PARALLEL=1 \
  exec ollama serve > "$data/ollama.log" 2>&1
