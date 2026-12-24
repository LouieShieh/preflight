"""JSON files that survive a crash: written to a temporary file first, then moved into place."""

import json
import os
import tempfile
import threading
from pathlib import Path


class JsonFile:
    """One JSON document on disk, readable only by you."""

    def __init__(self, path, default):
        self.path = Path(path)
        self.default = default
        self.lock = threading.RLock()

    def read(self):
        with self.lock:
            try:
                return json.loads(self.path.read_text(encoding="utf-8"))
            except FileNotFoundError:
                return json.loads(json.dumps(self.default))

    def write(self, value):
        with self.lock:
            self.path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
            handle, temporary = tempfile.mkstemp(dir=self.path.parent, prefix=f".{self.path.name}.")
            try:
                with os.fdopen(handle, "w", encoding="utf-8") as file:  # mkstemp creates it with mode 0600
                    json.dump(value, file, ensure_ascii=False, indent=2)
                    file.write("\n")
                    file.flush()
                    os.fsync(file.fileno())
                os.replace(temporary, self.path)
            except BaseException:
                Path(temporary).unlink(missing_ok=True)
                raise

    def update(self, change):
        """Read, let change(value) modify it in place, write it back. Returns what change returned."""
        with self.lock:
            value = self.read()
            result = change(value)
            self.write(value)
            return result
