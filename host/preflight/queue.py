"""The jobs you want to apply to next. Links come out of any list: a spreadsheet, a Markdown file, pasted text."""

import csv
import io
import re
from pathlib import Path

from . import tracker
from .store import JsonFile

LINK = re.compile(r"https?://[^\s<>\"'\\|]+", re.I)
MARKDOWN_LINK = re.compile(r"\[([^\]\n]+)\]\((https?://[^\s)]+)\)")
NUMBER = re.compile(r"^\W*\d+[.)、:：]\s*")
BETWEEN = re.compile(r"\s*[—–]\s+|\s+[|·-]\s+|\s*[:：]\s+")
MOST = 500


def _tidy(url):
    """Without the punctuation of the sentence around it; a closing bracket stays if the address opened one."""
    url = url.rstrip(".,;:!?*`，。；：！？、）】")
    return url if "(" in url else url.split(")")[0]


def _named(url, text):
    """"3. Acme — Software Intern" names company and title. Anything else is kept as the title."""
    text = NUMBER.sub("", re.sub(r"[*_`#]", "", text)).strip(" -—–|·:：")
    parts = BETWEEN.split(text, maxsplit=1)
    return {"url": url, "company": parts[0] if len(parts) > 1 else "", "title": parts[-1]}


def find_jobs(text):
    """[{url, company, title}] in the order of the text."""
    first = text.lstrip("\ufeff").split("\n", 1)[0]
    if "," in first or "\t" in first:
        rows = list(csv.reader(io.StringIO(text.lstrip("\ufeff")), delimiter="\t" if "\t" in first else ","))
        if table := tracker.table(rows, applied_only=False):
            return [{key: item[key] for key in ("url", "company", "title")} for item in table if item["url"]]
    found, heading = [], ""
    for line in text.splitlines():
        links = [(match[2], match[1]) for match in MARKDOWN_LINK.finditer(line)]
        links += [(url, "") for url in LINK.findall(MARKDOWN_LINK.sub(" ", line))]
        for url, label in links:
            found.append(_named(_tidy(url), label if label and not LINK.match(label) else heading))
        if not links and (line.startswith("#") or NUMBER.match(line) or re.fullmatch(r"\s*\*\*.+\*\*\s*", line)):
            heading = line
    return found


class Queue:
    def __init__(self, folder):
        self.file = JsonFile(Path(folder) / "queue.json", [])

    def list(self):
        return self.file.read()

    def add(self, jobs):
        """Append the new ones and say which they were."""
        added = []

        def change(items):
            known = {tracker.posting_key(item["url"]) for item in items}
            for job in jobs:
                key = tracker.posting_key(job["url"])
                if key not in known and len(items) < MOST:
                    known.add(key)
                    items.append(job)
                    added.append(job)
        self.file.update(change)
        return added

    def remove(self, job=None):
        """Take one job off the list, or all of them."""
        def change(items):
            items[:] = [item for item in items if job and not tracker.same_posting(item, job)]
        self.file.update(change)
