#!/bin/bash

set -e
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is required. Install it from https://nodejs.org/"
  read -r -p "Press Enter to close..."
  exit 1
fi

missing_ios_tools=0
for tool in idevice_id ideviceinfo ideviceinstaller idevicesyslog; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    missing_ios_tools=1
  fi
done

if [ "$missing_ios_tools" -eq 1 ]; then
  echo "iOS tools are missing. Run this once in Terminal:"
  echo "  brew install libimobiledevice ideviceinstaller"
  echo
  echo "The monitor will open, but iPhones will not appear until those tools are installed."
fi

monitor_url="http://localhost:${PORT:-5174}"
node server.js &
server_pid=$!
trap 'kill "$server_pid" 2>/dev/null || true' EXIT INT TERM

sleep 1
open "$monitor_url"
wait "$server_pid"
