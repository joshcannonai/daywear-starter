#!/bin/zsh
set -eu
cd "${0:A:h}"
export PATH="$HOME/.bun/bin:$PATH"
if ! command -v bun >/dev/null 2>&1; then
  echo 'Bun is required to run Daywear locally.'
  exit 1
fi
echo 'Daywear: http://127.0.0.1:5176/'
echo 'Keep this terminal open while using Daywear. Press Ctrl+C to stop.'
exec bun run dev --strictPort
