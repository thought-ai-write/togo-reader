#!/usr/bin/env sh
cd "$(dirname "$0")"
python3 server.py &
SERVER_PID=$!
sleep 1
if command -v xdg-open >/dev/null 2>&1; then
  xdg-open http://127.0.0.1:8000 >/dev/null 2>&1 || true
elif command -v open >/dev/null 2>&1; then
  open http://127.0.0.1:8000 >/dev/null 2>&1 || true
fi
wait "$SERVER_PID"
