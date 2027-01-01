"""Tells the browser where the helper is, and undoes that."""

import base64
import hashlib
import json
import shlex
import sys
from pathlib import Path

from .paths import data_dir

NAME = "com.preflight.helper"
EXTENSION = Path(__file__).resolve().parents[2] / "extension"
MAC = {"chrome": "Google/Chrome", "chromium": "Chromium", "brave": "BraveSoftware/Brave-Browser", "edge": "Microsoft Edge"}
LINUX = {"chrome": "google-chrome", "chromium": "chromium", "brave": "BraveSoftware/Brave-Browser", "edge": "microsoft-edge"}


def extension_id(manifest=None):
    """The id Chrome derives from the manifest's public key: the first 32 hex digits of its hash, written a to p."""
    manifest = manifest or json.loads((EXTENSION / "manifest.json").read_text(encoding="utf-8"))
    digest = hashlib.sha256(base64.b64decode(manifest["key"])).hexdigest()[:32]
    return "".join(chr(ord("a") + int(c, 16)) for c in digest)


def code_on_disk(extension=None, helper=None):
    """A short text that changes with any file of the extension or of this helper. Reloading the extension restarts both."""
    found = hashlib.sha256()
    for folder in (Path(extension or EXTENSION), Path(helper or Path(__file__).parent)):
        for path in sorted(folder.rglob("*")):
            name = path.relative_to(folder).as_posix()
            if path.is_file() and not any(part.startswith((".", "__pycache__")) for part in name.split("/")):
                found.update(f"{name}\0{path.stat().st_size}\0".encode() + path.read_bytes())
    return found.hexdigest()[:16]


def hosts_folder(browser="chrome", user_data=None):
    if user_data:
        return Path(user_data) / "NativeMessagingHosts"
    if sys.platform == "darwin":
        return Path.home() / "Library" / "Application Support" / MAC[browser] / "NativeMessagingHosts"
    return Path.home() / ".config" / LINUX[browser] / "NativeMessagingHosts"


def install(browser="chrome", user_data=None, environment=None):
    """Write the launcher and the browser's pointer to it. Returns the pointer's path."""
    folder = data_dir()
    folder.mkdir(parents=True, exist_ok=True, mode=0o700)
    launcher = folder / "helper.sh"
    package = Path(__file__).resolve().parents[1]
    settings = {"PYTHONPATH": str(package), **(environment or {})}
    exports = "".join(f"export {key}={shlex.quote(value)}\n" for key, value in settings.items())
    launcher.write_text(f"#!/bin/sh\n# Written by `preflight install`\n{exports}"
                        f"exec {shlex.quote(sys.executable)} -m preflight.host\n", encoding="utf-8")
    launcher.chmod(0o700)
    pointer = hosts_folder(browser, user_data) / f"{NAME}.json"
    pointer.parent.mkdir(parents=True, exist_ok=True)
    pointer.write_text(json.dumps({"name": NAME, "description": "Preflight helper", "path": str(launcher),
                                   "type": "stdio", "allowed_origins": [f"chrome-extension://{extension_id()}/"]},
                                  indent=2) + "\n", encoding="utf-8")
    return pointer


def uninstall(browser="chrome"):
    """Remove the pointer and the launcher. Your profile, answers and passwords stay."""
    removed = [path for path in (hosts_folder(browser) / f"{NAME}.json", data_dir() / "helper.sh") if path.exists()]
    for path in removed:
        path.unlink()
    return removed
