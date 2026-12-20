#!/bin/bash
pkill -f node
sleep 1
cd ~/bot/bot || exit 1
ARCHIVO=$(ls -t ~/storage/downloads/index_v3_2* 2>/dev/null | head -n 1)
[ -z "$ARCHIVO" ] && echo "No encontré index_v3_2 en Descargas" && exit 1
cp "$ARCHIVO" index_v3_2.js
rm -rf database
node index_v3_2.js
