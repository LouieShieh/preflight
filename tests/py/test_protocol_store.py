import io
import json
import os
import stat
import struct
import tempfile
import threading
import unittest
from pathlib import Path

from preflight.protocol import MAX_OUTGOING, ProtocolError, Writer, read_message
from preflight.store import JsonFile


def frame(message):
    body = json.dumps(message).encode()
    return struct.pack("=I", len(body)) + body


class ProtocolTest(unittest.TestCase):
    def test_round_trip(self):
        out = io.BytesIO()
        Writer(out).send({"id": 1, "text": "Zoë 谢"})
        out.seek(0)
        self.assertEqual(read_message(out), {"id": 1, "text": "Zoë 谢"})
        self.assertIsNone(read_message(out))  # the other side hung up

    def test_a_cut_off_message_is_an_error(self):
        whole = frame({"id": 1})
        for cut in (2, 4, len(whole) - 1):
            with self.assertRaises(ProtocolError):
                read_message(io.BytesIO(whole[:cut]))

    def test_refuses_messages_chrome_would_drop(self):
        with self.assertRaises(ProtocolError):
            Writer(io.BytesIO()).send({"data": "x" * MAX_OUTGOING})

    def test_answers_from_threads_do_not_interleave(self):
        out = io.BytesIO()
        writer = Writer(out)
        threads = [threading.Thread(target=writer.send, args=({"n": n, "pad": "x" * 5000},)) for n in range(20)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        out.seek(0)
        self.assertEqual(sorted(read_message(out)["n"] for _ in range(20)), list(range(20)))


class StoreTest(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.path = Path(self.folder.name) / "new" / "data.json"

    def test_default_is_a_copy(self):
        file = JsonFile(self.path, {"items": []})
        file.read()["items"].append(1)
        self.assertEqual(file.read(), {"items": []})

    def test_only_the_owner_can_read_it(self):
        JsonFile(self.path, {}).write({"a": 1})
        self.assertEqual(stat.S_IMODE(os.stat(self.path).st_mode), 0o600)

    def test_a_failed_write_keeps_the_old_file(self):
        file = JsonFile(self.path, {})
        file.write({"a": 1})
        with self.assertRaises(TypeError):
            file.write({"a": object()})
        self.assertEqual(file.read(), {"a": 1})
        self.assertEqual([p.name for p in self.path.parent.iterdir()], ["data.json"])


if __name__ == "__main__":
    unittest.main()
