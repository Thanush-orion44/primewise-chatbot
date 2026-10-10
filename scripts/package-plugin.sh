#!/usr/bin/env bash
# Builds wordpress/primewise-chatbot-<version>.zip, ready for Plugins > Add New > Upload.
set -euo pipefail
cd "$(dirname "$0")/../wordpress"
version=$(grep -oP "Version:\s*\K[0-9.]+" primewise-chatbot/primewise-chatbot.php | head -1)
[ -f primewise-chatbot/assets/primewise-chatbot.js ] || { echo "Widget bundle missing; run npm run build:wp" >&2; exit 1; }
out="primewise-chatbot-${version}.zip"
rm -f "$out"
zip -qr "$out" primewise-chatbot -x '*.DS_Store'
echo "Created wordpress/$out"
