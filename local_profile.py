"""Local settings for the optional macOS collection tools."""

import json
import os
from pathlib import Path


def setting(key: str) -> str:
    if value := os.environ.get(f"NBA_SCOUT_{key.upper()}"):
        return value
    try:
        path = Path(__file__).with_name(".local-profile.json")
        return str(json.loads(path.read_text(encoding="utf-8")).get(key, ""))
    except (OSError, ValueError):
        return ""
