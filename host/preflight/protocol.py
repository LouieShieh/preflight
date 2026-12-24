"""Chrome's native messaging format: a 4-byte length in native byte order, then that many bytes of JSON.

Chrome starts this program when the extension needs it and closes stdin when it is done, so there is no server to
keep running and no open port that other programs or web pages could talk to.
"""

import json
import struct
import threading

HEADER = struct.Struct("=I")
MAX_OUTGOING = 1024 * 1024       # Chrome drops the connection on anything larger
MAX_INCOMING = 64 * 1024 * 1024


class ProtocolError(Exception):
    pass


def read_exactly(stream, count):
    """Read count bytes, or b"" if the stream ended before the first one."""
    data = b""
    while len(data) < count:
        chunk = stream.read(count - len(data))
        if not chunk:
            if data:
                raise ProtocolError("the stream ended in the middle of a message")
            return b""
        data += chunk
    return data


def read_message(stream):
    """The next message, or None when the extension has disconnected."""
    header = read_exactly(stream, HEADER.size)
    if not header:
        return None
    (length,) = HEADER.unpack(header)
    if length > MAX_INCOMING:
        raise ProtocolError(f"message of {length} bytes is too large")
    body = read_exactly(stream, length)
    if len(body) != length:
        raise ProtocolError("the stream ended in the middle of a message")
    return json.loads(body)


class Writer:
    """Sends messages one at a time, so answers from different threads never interleave."""

    def __init__(self, stream):
        self.stream = stream
        self.lock = threading.Lock()

    def send(self, message):
        body = json.dumps(message, ensure_ascii=False).encode("utf-8")
        if len(body) > MAX_OUTGOING:
            raise ProtocolError(f"message of {len(body)} bytes is over Chrome's 1 MB limit")
        with self.lock:
            self.stream.write(HEADER.pack(len(body)) + body)
            self.stream.flush()
