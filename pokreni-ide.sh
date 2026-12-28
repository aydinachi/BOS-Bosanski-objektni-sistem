#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

echo "====================================================="
echo "  BOS Studio — Lokalni IDE (Linux / macOS)"
echo "====================================================="
echo

if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
  echo "[GREŠKA] Node.js 20+ i npm nisu pronađeni u PATH-u."
  echo "Instalirajte Node.js sa https://nodejs.org i pokušajte ponovo."
  exit 1
fi

if ! command -v g++ >/dev/null 2>&1; then
  echo "[GREŠKA] C++ kompajler g++ nije pronađen u PATH-u."
  echo "Instalirajte g++ (GCC 10+ ili Clang 11+) i pokušajte ponovo."
  exit 1
fi

if [ ! -x bin/bos ] || [ ! -x bin/bos_tests ]; then
  echo "[1/3] Gradnja BOS C++17 kompajlera i testova..."
  if command -v make >/dev/null 2>&1; then
    make test
  else
    bash build.sh test
  fi
else
  echo "[1/3] BOS kompajler je spreman (./bin/bos)."
fi

if [ ! -d node_modules ]; then
  echo "[2/3] Instalacija npm paketa (samo pri prvom pokretanju)..."
  npm install
else
  echo "[2/3] npm paketi su spremni."
fi

echo "[3/3] Pokretanje BOS Studio lokalnog IDE-a na http://localhost:3000 ..."
echo "      Za zaustavljanje servera pritisnite Ctrl+C."
echo

(
  sleep 2
  if command -v xdg-open >/dev/null 2>&1; then
    xdg-open http://localhost:3000 >/dev/null 2>&1 || true
  elif command -v open >/dev/null 2>&1; then
    open http://localhost:3000 >/dev/null 2>&1 || true
  fi
) &

exec npm run dev
