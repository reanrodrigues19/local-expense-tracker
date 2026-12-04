#!/usr/bin/env bash
# One command to start the app:  ./run.sh
# First run sets things up (about a minute). After that it starts in seconds.
set -e
cd "$(dirname "$0")"

# Find Python 3.11 or newer.
PY=""
for c in python3.13 python3.12 python3.11 python3; do
  if command -v "$c" >/dev/null 2>&1 && "$c" -c 'import sys; exit(0 if sys.version_info >= (3, 11) else 1)' 2>/dev/null; then
    PY="$c"; break
  fi
done
if [ -z "$PY" ]; then
  echo "This app needs Python 3.11 or newer."
  echo "On a Mac, install it with Homebrew:   brew install python@3.12"
  echo "or download it from https://www.python.org/downloads/"
  exit 1
fi

if [ ! -d .venv ]; then
  echo "First run: setting up (one time only)..."
  "$PY" -m venv .venv
  .venv/bin/pip install --quiet --upgrade pip
  .venv/bin/pip install --quiet -r requirements.txt
fi

echo ""
echo "  Opening http://localhost:8501  (press Ctrl+C here to stop the app)"
echo ""
( sleep 3; open http://localhost:8501 2>/dev/null || xdg-open http://localhost:8501 2>/dev/null || true ) &
exec .venv/bin/streamlit run app.py
