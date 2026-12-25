"""Your profile: what the forms ask about, described by schema.json and stored as one JSON file.

The schema is the single source for the settings page, for `preflight set` and for the defaults. A yes/no field has
three states: true, false, and blank, which means "ask me".
"""

import json
import re
from pathlib import Path

SCHEMA = json.loads((Path(__file__).parent / "schema.json").read_text(encoding="utf-8"))
YES, NO = {"yes", "y", "true", "1"}, {"no", "n", "false", "0"}
FORMATS = {"date": (re.compile(r"\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])"), "YYYY-MM-DD"),
           "month": (re.compile(r"\d{4}-(0[1-9]|1[0-2])"), "YYYY-MM")}


class ProfileError(ValueError):
    pass


def _fields():
    """{"name.first": field, "education[].school": field, ...}"""
    found = {}
    for section in SCHEMA["sections"]:
        prefix = f"{section['list']}[]." if "list" in section else ""
        for field in section["fields"]:
            found[prefix + field["key"]] = field
    return found


FIELDS = _fields()
LISTS = {section["list"] for section in SCHEMA["sections"] if "list" in section}


def clean(field, value):
    """Turn typed text into the field's type, or raise ProfileError with a message worth showing."""
    kind = field["type"]
    if kind == "yesno":
        if value in (True, False, None):
            return value
        text = str(value).strip().lower()
        if text in ("", "ask", "blank"):
            return None
        if text in YES | NO:
            return text in YES
        raise ProfileError(f"{field['label']}: answer yes, no or leave it blank")
    if kind == "list":
        items = value if isinstance(value, list) else re.split(r"[\n;]", str(value or ""))
        return [str(item).strip() for item in items if str(item).strip()]
    text = str(value if value is not None else "").strip()
    if kind in FORMATS and text and not FORMATS[kind][0].fullmatch(text):
        raise ProfileError(f"{field['label']}: use {FORMATS[kind][1]}")
    return text


def _parts(path):
    """"education[0].school" -> ("education", 0, "school"); "name.first" -> (None, None, "name.first")"""
    match = re.fullmatch(r"(\w+)\[(\d+)\]\.(\w+)", path)
    return (match[1], int(match[2]), match[3]) if match else (None, None, path)


def get(profile, path, default=None):
    """Look up "name.first" or "education[0].school"."""
    name, index, key = _parts(path)
    if name:
        items = profile.get(name) or []
        return items[index].get(key, default) if index < len(items) else default
    value = profile
    for part in key.split("."):
        if not isinstance(value, dict) or part not in value:
            return default
        value = value[part]
    return value


def rows(name, value):
    """A checked copy of a whole list such as "education". Empty entries are dropped."""
    result = {}
    for row in value or []:
        if any(row.values()):
            index = len(result.get(name, []))
            for key, item in row.items():
                put(result, f"{name}[{index}].{key}", item)
    return result.get(name, [])


def put(profile, path, value):
    """Set one value, or a whole list, after checking it against the schema. Returns the stored value."""
    if path in LISTS:
        profile[path] = rows(path, value)
        return profile[path]
    name, index, key = _parts(path)
    field = FIELDS.get(f"{name}[].{key}" if name else key)
    if field is None:
        raise ProfileError(f"there is no field called {path}")
    value = clean(field, value)
    if name:
        items = profile.setdefault(name, [])
        if index > len(items):
            raise ProfileError(f"{name} has {len(items)} entries; add number {len(items)} first")
        if index == len(items):
            items.append({})
        items[index][key] = value
        return value
    *parents, last = key.split(".")
    for part in parents:
        profile = profile.setdefault(part, {})
    profile[last] = value
    return value


def with_defaults(saved):
    """The saved profile plus the schema's defaults for anything never set."""
    profile = json.loads(json.dumps(saved))
    for path, field in FIELDS.items():
        if "[]" not in path and get(profile, path) is None and "default" in field:
            put(profile, path, field["default"])
    for name in LISTS:
        profile.setdefault(name, [])
    return profile


def check(profile):
    """Validate a whole profile from the settings page. Unknown keys are refused rather than silently kept."""
    result = {}
    for path in FIELDS:
        if "[]" not in path and get(profile, path) is not None:
            put(result, path, get(profile, path))
    for name in LISTS:
        result[name] = rows(name, profile.get(name))
    known = {path.split(".")[0].split("[")[0] for path in FIELDS}
    unknown = set(profile) - known
    if unknown:
        raise ProfileError(f"unknown section: {', '.join(sorted(unknown))}")
    return result


# Blank ones cost a click on many forms. In the order of how often 660 real application forms asked for them.
OFTEN_ASKED = ("education[0].gpa", "auth.needs_sponsorship_now", "availability.salary", "history.noncompete", "history.relatives",
               "history.knows", "history.sms", "auth.status", "availability.travel", "history.convicted", "history.government")


def often_asked(profile):
    """The labels of blank fields that many forms ask for, so the user can settle them once."""
    return [FIELDS[re.sub(r"\[\d+\]", "[]", path)]["label"] for path in OFTEN_ASKED if get(profile, path) in (None, "", [])]


def missing(profile):
    """Fields almost every application asks for that are still blank."""
    wanted = ["name.first", "name.last", "contact.email", "contact.phone", "address.city", "address.state",
              "address.postal", "auth.authorized_in", "auth.needs_sponsorship", "availability.start",
              "education[0].school", "education[0].degree", "education[0].major", "education[0].end",
              "documents.resume"]
    return [path for path in wanted if get(profile, path) in (None, "", [])]
