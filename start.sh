#!/bin/bash
set -e

# Immer im Projektverzeichnis arbeiten, egal aus welchem CWD das Panel startet.
cd "$(dirname "$0")"

echo "Aerotex Bot wird gestartet ..."

# Abhaengigkeiten nur installieren, wenn sie fehlen oder sich package.json
# seit dem letzten Install geaendert hat. Ein npm install bei jedem Start
# kann den Start verzoegern oder haengen bleiben.
if [ ! -d node_modules ] \
  || [ ! -f node_modules/.package-lock.json ] \
  || [ package.json -nt node_modules/.package-lock.json ]; then
  echo "Installiere Abhaengigkeiten ..."
  npm install --no-audit --no-fund --loglevel=error
fi

echo "Starte src/index.js ..."
# exec uebergibt Signale (SIGTERM) direkt an Node, damit das Panel sauber
# stoppen kann.
exec node src/index.js
