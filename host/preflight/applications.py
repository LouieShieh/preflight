"""A log of the applications Preflight worked on, and the row you paste into your own tracker."""

import re
from datetime import date, timedelta
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlsplit

from .store import JsonFile

TRACKING = re.compile(r"^(utm_|gh_src|ref|source|src|lever-|trk|fbclid|gclid)", re.I)
STATES = ("started", "ready", "submitted")
FOLLOW_UP_DAYS = 14


def clean_url(url):
    """The posting's address without tracking parameters or form steps, so one job is one entry."""
    parts = urlsplit(url or "")
    query = urlencode([(k, v) for k, v in parse_qsl(parts.query) if not TRACKING.match(k)])
    path = re.sub(r"/(apply(/.*)?|application|c/new)/?$", "", parts.path).rstrip("/")
    return f"{parts.scheme}://{parts.netloc}{path}" + (f"?{query}" if query else "")


class Applications:
    def __init__(self, folder):
        self.file = JsonFile(Path(folder) / "applications.json", [])

    def list(self):
        return sorted(self.file.read(), key=lambda item: item["updated"], reverse=True)

    def find(self, url):
        return next((item for item in self.file.read() if item["url"] == clean_url(url)), None)

    def to_company(self, company):
        """Earlier applications that were submitted to this company, for "Have you applied here before?"."""
        return [item for item in self.file.read()
                if item["state"] == "submitted" and item.get("company", "").lower() == (company or "").lower()]

    def record(self, job, state, today=None):
        """Create or update the entry for one posting. A submitted application never goes back to "started"."""
        today = (today or date.today()).isoformat()
        details = {k: job[k] for k in ("company", "title", "location", "ats", "letter") if job.get(k)}

        def change(items):
            item = next((i for i in items if i["url"] == clean_url(job["url"])), None)
            if item is None:
                item = {"url": clean_url(job["url"]), "state": state, "started": today}
                items.append(item)
            item.update(details, updated=today)
            if STATES.index(state) >= STATES.index(item["state"]):
                item["state"] = state
            if state == "submitted":
                item.setdefault("submitted", today)
            return dict(item)
        return self.file.update(change)


def tracker_row(item, columns):
    """One tab-separated row. Columns are templates such as "{company}"; anything else is copied as it is."""
    applied = item.get("submitted") or item.get("updated") or date.today().isoformat()
    values = {"company": "", "title": "", "location": "", "ats": "", "letter": "", **item, "applied": applied,
              "follow_up": (date.fromisoformat(applied) + timedelta(days=FOLLOW_UP_DAYS)).isoformat()}
    cells = [re.sub(r"\{(\w+)\}", lambda m: str(values.get(m[1], m[0])), column) for column in columns]
    # A cell that starts with = + - @ would run as a formula once pasted into a spreadsheet.
    cells = ["'" + cell if cell[:1] in "=+-@" and cell[:1] else cell for cell in cells]
    return "\t".join(re.sub(r"[\t\r\n]+", " ", cell) for cell in cells)
