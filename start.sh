#!/bin/sh
set -e

# Abhaengigkeiten installieren bzw. aktualisieren und danach den Bot starten.
npm install --omit=dev
exec node src/index.js
