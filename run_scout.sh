#!/bin/zsh
set -euo pipefail
cd "$(dirname "$0")"
exec python3 nba_fantasy_scout.py "$@"
