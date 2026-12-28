#!/usr/bin/env python3
"""Stands in for the claude command in tests: logs what it was asked and replies with canned answers."""

import json
import os
import re
import sys
import time
from pathlib import Path

if sys.argv[1:3] == ["auth", "status"]:
    print(json.dumps({"loggedIn": os.environ.get("FAKE_CLAUDE") != "signed_out"}))
    sys.exit()

prompt = sys.stdin.read()
log = os.environ.get("FAKE_CLAUDE_LOG")
if log:
    with open(log, "a", encoding="utf-8") as file:
        file.write(json.dumps({"argv": sys.argv[1:], "prompt": prompt}) + "\n")
if os.environ.get("FAKE_CLAUDE") == "slow":
    time.sleep(4)
calls = len(Path(log).read_text(encoding="utf-8").splitlines()) if log else 1


def reply(**fields):
    print(json.dumps({"type": "result", "is_error": False, "result": "", **fields}))
    sys.exit()


if os.environ.get("FAKE_CLAUDE") == "signed_out":
    reply(is_error=True, result="Not logged in · Please run /login")
if os.environ.get("FAKE_CLAUDE_REPLIES"):  # a list with one structured reply per call
    replies = json.loads(os.environ["FAKE_CLAUDE_REPLIES"])
    reply(structured_output=replies[min(calls, len(replies)) - 1])
if "Questions:\n" in prompt or "have problems" in prompt:
    questions = json.loads(prompt[re.search(r"(Questions|\"fix\"):\n", prompt).end():])
    answers = []
    for q in questions:
        choice = (q.get("options") or [""])[0]
        answers.append({"id": q["id"], "status": "answered", "facts": ["F1"], "note": "",
                        "answer": "" if q.get("multiple") else choice or f"Drafted answer to: {q['question'][:60]}",
                        "choices": [choice] if q.get("multiple") else []})
    reply(structured_output={"answers": answers})
reply(structured_output={"recipient": "Acme, Platform Team", "greeting": "Dear Platform Team,", "paragraphs": [
    {"text": "Your posting asks for people who measure things. I measured logs.", "facts": ["F1"]},
    {"text": "I would like to do that with you next summer.", "facts": []}]})
