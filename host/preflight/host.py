"""The program Chrome starts: reads requests from stdin and answers each one from its own thread."""

import os
import sys
import threading
import traceback

from .paths import data_dir
from .protocol import ProtocolError, Writer, read_message
from .service import Service, ServiceError


def log(text):
    """Append to host.log. Only method names and tracebacks go here, never arguments or answers."""
    folder = data_dir()
    folder.mkdir(parents=True, exist_ok=True, mode=0o700)
    path = folder / "host.log"
    if path.exists() and path.stat().st_size > 500_000:
        path.replace(path.with_suffix(".old.log"))
    with path.open("a", encoding="utf-8") as file:
        file.write(text.rstrip() + "\n")


def answer(service, writer, request):
    reply = {"id": request.get("id")}
    try:
        reply["result"] = service.handle(request["method"], request.get("params") or {})
    except ServiceError as error:
        reply["error"] = {"code": error.code, "message": str(error)}
    except Exception as error:  # a bug here must not take the connection down
        where = traceback.extract_tb(error.__traceback__)[-1]
        log(f"{request.get('method')}: {type(error).__name__} at {where.filename}:{where.lineno}")
        reply["error"] = {"code": "internal", "message": f"{type(error).__name__} in the helper; see host.log"}
    try:
        writer.send(reply)
    except ProtocolError as error:
        writer.send({"id": reply["id"], "error": {"code": "internal", "message": str(error)}})
    except OSError:
        pass  # the browser is gone


def serve(source, target, service):
    writer = Writer(target)
    while (request := read_message(source)) is not None:
        threading.Thread(target=answer, args=(service, writer, request), daemon=True).start()


def main():
    source, target = sys.stdin.buffer, sys.stdout.buffer
    sys.stdout = sys.stderr  # a stray print would corrupt the messages
    vault = None
    if os.environ.get("PREFLIGHT_TEST_VAULT"):
        from .vault import TestVault
        vault = TestVault(os.environ["PREFLIGHT_TEST_VAULT"])
    try:
        serve(source, target, Service(vault=vault))
    except ProtocolError as error:
        log(f"protocol: {error}")
    os._exit(0)  # don't wait for a Claude call nobody is listening to any more


if __name__ == "__main__":
    main()
