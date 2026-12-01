#!/usr/bin/env sh
# SecureCampus - demostraciones automatizadas (macOS / Linux).
#   ./demos-securecampus.sh            menu
#   ./demos-securecampus.sh 4          solo la demo 4
#   ./demos-securecampus.sh todas      las 9 en orden
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo "No se encontro Node.js. Instala Node 18 o superior (el proyecto usa Node 22)."
  exit 1
fi
exec node scripts/demos/demos.mjs "$@"
