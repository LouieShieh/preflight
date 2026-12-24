"""Where Preflight keeps your data. Nothing personal is ever stored in the project folder."""

import os
import sys
from pathlib import Path


def data_dir():
    """The folder with your profile, saved answers and log. PREFLIGHT_HOME overrides it (the tests use that)."""
    if os.environ.get("PREFLIGHT_HOME"):
        return Path(os.environ["PREFLIGHT_HOME"])
    if sys.platform == "darwin":
        return Path.home() / "Library" / "Application Support" / "Preflight"
    return Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local" / "share") / "preflight"
