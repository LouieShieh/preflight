"""Reads the spreadsheet you keep of your applications (.xlsx or .csv). It is only ever read, never written."""

import csv
import re
import zipfile
from datetime import date, timedelta
from functools import lru_cache
from pathlib import Path
from urllib.parse import urlsplit
from xml.etree import ElementTree

from .applications import clean_url

MAX_BYTES = 50_000_000  # unpacked size of one part of the workbook
HEADER_ROWS = 25        # the column names are expected this far up
COLUMNS = {             # looked for in this order, so "Company URL" is an address and not a company
    "url": re.compile(r"\b(url|link|posting)\b", re.I),
    "applied": re.compile(r"\bapplied\b|\bsubmitted\b|application date|^date$", re.I),
    "company": re.compile(r"company|employer|organi[sz]ation", re.I),
    "title": re.compile(r"\b(title|role|position)\b(?!.*format)", re.I),
}


class TrackerError(Exception):
    pass


@lru_cache(4096)
def posting_key(url):
    """The same posting has several addresses: with a language, inside a company site, as a form. This names the job."""
    url = clean_url(url)
    parts = urlsplit(url)
    host, where = parts.netloc.lower().removeprefix("www."), f"{parts.path}?{parts.query}"
    if match := re.search(r"greenhouse\.io/.*?(?:jobs/|token=)(\d{6,})", f"{host}{where}") or re.search(r"gh_jid=(\d+)", where):
        return f"greenhouse:{match[1]}"
    if host.endswith(("lever.co", "ashbyhq.com")) and (match := re.search(r"[0-9a-f]{8}-[0-9a-f-]{27}", where)):
        return f"{host.split('.')[-2]}:{match[0]}"
    if host.endswith(("myworkdayjobs.com", "myworkdaysite.com")) and (match := re.search(r"/(?:job|details)/(?:.*/)?[^/?]*_([\w-]+)", parts.path)):
        return f"workday:{host.split('.')[0]}:{match[1].upper()}"
    return f"{host}{where}".rstrip("?/").lower()


SUFFIX = re.compile(r"\b(inc|incorporated|llc|ltd|limited|corp|corporation|co|company|companies|holdings?|plc|lp|llp|gmbh|the|north america|usa?)\b")


@lru_cache(4096)
def _names(company):
    """A company's name without "Inc." and the like, and what stands next to it in brackets: "NHA (National Heritage Academies)"."""
    outside, inside = re.sub(r"[(\uff08].*?([)\uff09]|$)", " ", company or ""), re.findall(r"[(\uff08](.*?)[)\uff09]", company or "")
    plain = (re.sub(r"\.com\b", "", name.lower()).replace("&", " and ") for name in (outside, *inside))
    return {" ".join(SUFFIX.sub(" ", re.sub(r"[^\w\s]", "", name)).split()) for name in plain} - {""}


def same_company(one, other):
    """"The MathWorks, Inc." and "MathWorks" are the same; "Meta" and "Metalab" are not."""
    return bool(_names(one) & _names(other))


OWN_PAGE = re.compile(r"user-?home|/(my-?)?applications?$|your-?application|dashboard|/(login|sign-?in|account|profile|candidate)\b", re.I)


def same_posting(item, job):
    """By address, or by company and title: many people keep the link to their candidate page, not to the job. Two
    different job pages of one site are two jobs, even if they have the same title."""
    one, other = item.get("url"), job.get("url")
    if one and other and not OWN_PAGE.search(one) and not OWN_PAGE.search(other):
        if posting_key(one) == posting_key(other):
            return True
        if urlsplit(one).netloc.lower() == urlsplit(other).netloc.lower():
            return False
    one, other = (" ".join(re.findall(r"\w+", (title or "").lower())) for title in (item.get("title"), job.get("title")))
    return bool(one) and one == other and same_company(item.get("company"), job.get("company"))


def _iso(cell):
    """Dates come as 2026-12-10, 12/10/2026 or, in Excel files, as the number of days since 1900."""
    text = str(cell).strip()
    if re.fullmatch(r"\d{5}(\.\d+)?", text):
        return (date(1899, 12, 30) + timedelta(days=int(float(text)))).isoformat()
    for pattern, order in ((r"(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})", (1, 2, 3)), (r"\b(\d{1,2})/(\d{1,2})/(\d{4})\b", (3, 1, 2))):
        if match := re.search(pattern, text):
            try:
                return date(*(int(match[i]) for i in order)).isoformat()
            except ValueError:
                return ""
    return ""


# --- Files --------------------------------------------------------------------------------------------------------

MAIN = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
LINK = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"


def _part(book, name):
    if name not in book.namelist():
        return None
    if book.getinfo(name).file_size > MAX_BYTES:
        raise TrackerError("the spreadsheet is too large")
    data = book.read(name)
    if b"<!DOCTYPE" in data[:2000]:
        raise TrackerError("the spreadsheet is not a normal Excel file")
    return ElementTree.fromstring(data)


def _column(reference):
    number = 0
    for letter in re.match(r"[A-Z]+", reference)[0]:
        number = number * 26 + ord(letter) - 64
    return number - 1


def _sheets(path):
    """The rows of every sheet of an .xlsx file, as lists of text. A cell with a link gives the link."""
    with zipfile.ZipFile(path) as book:
        shared = _part(book, "xl/sharedStrings.xml")
        strings = ["".join(t.text or "" for t in item.iter(f"{MAIN}t")) for item in shared] if shared is not None else []
        for name in sorted(n for n in book.namelist() if re.fullmatch(r"xl/worksheets/sheet\d+\.xml", n)):
            sheet = _part(book, name)
            relations = _part(book, name.replace("worksheets/", "worksheets/_rels/") + ".rels")
            targets = {r.get("Id"): r.get("Target", "") for r in relations} if relations is not None else {}
            links = {link.get("ref"): targets.get(link.get(LINK), "") for link in sheet.iter(f"{MAIN}hyperlink")}
            rows = []
            for row in sheet.iter(f"{MAIN}row"):
                cells = {}
                for cell in row.iter(f"{MAIN}c"):
                    value, reference = cell.findtext(f"{MAIN}v") or "", cell.get("r")
                    if cell.get("t") == "s" and value:
                        value = strings[int(value)]
                    elif cell.get("t") == "inlineStr":
                        value = "".join(t.text or "" for t in cell.iter(f"{MAIN}t"))
                    link = links.get(reference, "")
                    cells[_column(reference)] = link if link.startswith("http") and not value.startswith("http") else value
                rows.append([cells.get(i, "") for i in range(max(cells, default=-1) + 1)])
            yield rows


def table(rows, applied_only=True):
    """Finds the row with the column names and returns the jobs below it."""
    for index, names in enumerate(rows[:HEADER_ROWS]):
        where = {}
        for key, pattern in COLUMNS.items():
            found = next((i for i, name in enumerate(names) if i not in where.values() and pattern.search(name)), None)
            if found is not None:
                where[key] = found
        if "company" in where and ("url" in where or "title" in where):
            break
    else:
        return []
    found = []
    for row in rows[index + 1:]:
        item = {key: row[i].strip() if i < len(row) else "" for key, i in where.items()}
        item = {key: "" if re.fullmatch(r"[\W_]*", value) else value for key, value in item.items()}  # "///" or "-" is a blank
        if item.get("company"):
            applied = _iso(item.get("applied", ""))
            if applied_only and not applied and ("applied" in where or not (item.get("title") or item.get("url"))):
                continue  # a job you only noted down, or a list of contacts
            url = item.get("url", "")
            found.append({"company": item["company"], "title": item.get("title", ""), "url": url if url.startswith("http") else "", "applied": applied})
    return found


_cache = {}


def read(path):
    """All jobs you applied to, by this file: {company, title, url, applied}. Read again only when the file has changed."""
    path = Path(path).expanduser()
    try:
        stat = path.stat()
        version = (stat.st_mtime_ns, stat.st_size)
        if _cache.get(path, (None,))[0] != version:
            if path.suffix.lower() == ".csv":
                with path.open(encoding="utf-8-sig", newline="") as file:
                    sheets = [list(csv.reader(file))]
            else:
                sheets = _sheets(path)
            _cache[path] = version, [item for rows in sheets for item in table(rows)]
    except (OSError, zipfile.BadZipFile, ElementTree.ParseError, UnicodeDecodeError, ValueError, IndexError) as error:
        raise TrackerError(f"could not read {path.name}: {error}") from error
    return _cache[path][1]


def hosts(items):
    """How often you applied through each site, to know where you already have an account."""
    count = {}
    for item in items:
        host = urlsplit(item["url"]).netloc.lower()
        if host:
            count[host] = count.get(host, 0) + 1
    return count
