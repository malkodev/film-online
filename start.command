#!/bin/bash
# Двойной клик в Finder запускает сайт и открывает его в браузере.
cd "$(dirname "$0")" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v node >/dev/null && [ -s "$HOME/.nvm/nvm.sh" ]; then . "$HOME/.nvm/nvm.sh" >/dev/null; fi
if ! command -v node >/dev/null; then
  echo "Нужен Node.js 20 или новее: https://nodejs.org"
  read -r -p "Нажми Enter, чтобы закрыть окно"
  exit 1
fi
URL="http://localhost:${PORT:-4321}"
(
  for _ in $(seq 1 40); do curl -s -o /dev/null "$URL" && break; sleep 0.25; done
  open -a "Google Chrome" "$URL" 2>/dev/null || open "$URL"
) &
node server.js || read -r -p "Нажми Enter, чтобы закрыть окно"
