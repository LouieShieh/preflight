"""A log of the applications Preflight worked on, and the row you paste into your own tracker."""

import re
from datetime import date, timedelta
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlsplit

from .store import JsonFile

TRACKING = re.compile(r"^(utm_|gh_src|ref|source|src|lever-|trk|fbclid|gclid)", re.I)
WORKDAY = re.compile(r"\.(myworkdayjobs|myworkdaysite)\.com(:\d+)?$")
STATES = ("started", "ready", "submitted")
FOLLOW_UP_DAYS = 14


def clean_url(url):
    """The posting's address without tracking parameters or form steps, so one job is one entry."""
    parts = urlsplit(url or "")
    query = urlencode([(k, v) for k, v in parse_qsl(parts.query) if not TRACKING.match(k)])
    path = re.sub(r"/(apply(/.*)?|application|c/new)/?$", "", parts.path).rstrip("/")
    if WORKDAY.search(parts.netloc):
        path = re.sub(r"^/[a-z]{2}-[A-Z]{2}(?=/)", "", path)  # the language, which is there only on some pages of the same job
    return f"{parts.scheme}://{parts.netloc}{path}" + (f"?{query}" if query else "")


def _merge(item, other):
    """Put a second entry for the same posting into the first one. The further state wins, and no answer is lost."""
    answers = {a["question"]: a for a in [*item.get("answers", []), *other.get("answers", [])]}
    item.update({**other, **item, "url": clean_url(item["url"]), "started": min(item["started"], other["started"]),
                 "state": max(item["state"], other["state"], key=STATES.index)})
    if answers:
        item["answers"] = list(answers.values())


class Applications:
    def __init__(self, folder):
        self.file = JsonFile(Path(folder) / "applications.json", [])

    def list(self):
        return sorted(self.file.read(), key=lambda item: item["updated"], reverse=True)

    def find(self, url):
        return next((item for item in self.file.read() if clean_url(item["url"]) == clean_url(url)), None)

    def record(self, job, state, today=None, answers=None):
        """Create or update the entry for one posting. A submitted application never goes back to "started"."""
        today = (today or date.today()).isoformat()
        details = {k: job[k] for k in ("company", "title", "location", "ats", "letter", "released", "pay") if job.get(k)}

        def change(items):
            same = [i for i in items if clean_url(i["url"]) == clean_url(job["url"])]
            item = same[0] if same else None
            for other in same[1:]:  # kept twice by an older version, which took the language in the address for a part of it
                _merge(item, other)
                items.remove(other)
            if item is None:
                item = {"url": clean_url(job["url"]), "state": state, "started": today}
                items.append(item)
            item.update(details, updated=today)
            if answers is not None and item["state"] != "submitted":
                # A form of several pages sends them bit by bit; a question keeps its latest answer
                item["answers"] = list({a["question"]: a for a in [*item.get("answers", []), *answers]}.values())
            if STATES.index(state) >= STATES.index(item["state"]):
                item["state"] = state
            if state == "submitted":
                item.setdefault("submitted", today)
            return dict(item)
        return self.file.update(change)


DATES = {"yyyy-mm-dd": "%Y-%m-%d", "yyyy/mm/dd": "%Y/%m/%d", "mm/dd/yyyy": "%m/%d/%Y"}


def tracker_row(item, columns, dates="yyyy-mm-dd"):
    """One tab-separated row. Columns are templates such as "{company}", or "{pay|unknown}" with a text for when there
    is nothing to put in; anything else is copied as it is."""
    applied = item.get("submitted") or item.get("updated") or date.today().isoformat()
    values = {**dict.fromkeys(("company", "title", "location", "ats", "letter", "released", "pay", "nth"), ""), **item, "applied": applied,
              "follow_up": (date.fromisoformat(applied) + timedelta(days=FOLLOW_UP_DAYS)).isoformat()}
    for key in ("applied", "follow_up", "released"):
        if re.fullmatch(r"\d{4}-\d\d-\d\d", values[key]):
            values[key] = date.fromisoformat(values[key]).strftime(DATES.get(dates, DATES["yyyy-mm-dd"]))
    cells = [re.sub(r"\{(\w+)(?:\|([^{}]*))?\}", lambda m: str(values.get(m[1], m[0])) or m[2] or "", column) for column in columns]
    # A cell that starts with = + - @ would run as a formula once pasted into a spreadsheet.
    cells = ["'" + cell if cell[:1] in "=+-@" and cell[:1] else cell for cell in cells]
    return "\t".join(re.sub(r"[\t\r\n]+", " ", cell) for cell in cells)
