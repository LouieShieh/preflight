"""What the extension can ask for. One method per request; every argument and result is plain JSON."""

import base64
import mimetypes
import re
import subprocess
import sys
from pathlib import Path

from . import __version__, letters, profile
from .answers import AnswerBank
from .applications import Applications, tracker_row
from .paths import data_dir
from .store import JsonFile
from .vault import Accounts, VaultError, system_vault
from .writer import Assistant, ClaudeCode, ClaudeError

CHUNK = 600_000  # bytes per message; base64 adds a third, and Chrome's limit is 1 MB
DOCUMENTS = ("resume", "transcript")


class ServiceError(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


class Service:
    def __init__(self, folder=None, vault=None, claude=None):
        self.folder = Path(folder or data_dir())
        self.profile_file = JsonFile(self.folder / "profile.json", {})
        self.answers = AnswerBank(self.folder)
        self.applications = Applications(self.folder)
        self._vault, self._claude = vault, claude

    # --- Dispatch ------------------------------------------------------------------------------------------------

    def handle(self, method, params):
        """Run one request. Expected failures come back as ServiceError with a code the extension can act on."""
        action = getattr(self, "do_" + method.replace(".", "_"), None)
        if action is None:
            raise ServiceError("unknown_method", f"unknown method: {method}")
        try:
            return action(**params)
        except ClaudeError as error:
            raise ServiceError(f"claude_{error.code}", str(error)) from error
        except (profile.ProfileError, letters.LetterError, VaultError) as error:
            raise ServiceError("invalid", str(error)) from error

    @property
    def profile(self):
        return profile.with_defaults(self.profile_file.read())

    @property
    def accounts(self):
        return Accounts(self.folder, self._vault or system_vault())

    def _document(self, name):
        path = profile.get(self.profile, f"documents.{name}")
        return Path(path).expanduser() if path else None

    def _text(self, name):
        path = self._document(name)
        if not path:
            return ""
        try:
            return path.read_text(encoding="utf-8")
        except OSError as error:
            raise ServiceError("invalid", f"could not read {path}: {error.strerror}") from error

    # --- Profile -------------------------------------------------------------------------------------------------

    def do_hello(self):
        return {"version": __version__, "folder": str(self.folder), "missing": profile.missing(self.profile)}

    def do_schema_get(self):
        return profile.SCHEMA

    def do_profile_get(self):
        return self.profile

    def do_profile_save(self, value):
        self.profile_file.write(profile.check(value))
        return self.profile

    def do_profile_set(self, path, value):
        self.profile_file.update(lambda saved: profile.put(saved, path, value))
        return profile.get(self.profile, path)

    # --- Files ---------------------------------------------------------------------------------------------------

    def do_file_read(self, document=None, letter=None, offset=0):
        """One piece of a document you listed in the profile, or of a letter in your cover letter folder. No other
        file can be read, whatever the extension asks for."""
        if document in DOCUMENTS:
            path = self._document(document)
            if not path:
                raise ServiceError("invalid", f"no {document} in your profile yet")
        elif letter:
            home, path = self._document("cover_letters"), Path(letter).resolve()
            if not home or home.resolve() not in path.parents or path.suffix != ".pdf":
                raise ServiceError("refused", "that file is not in your cover letter folder")
        else:
            raise ServiceError("refused", "only documents from your profile can be read")
        try:
            size = path.stat().st_size
            with path.open("rb") as file:
                file.seek(offset)
                data = file.read(CHUNK)
        except OSError as error:
            raise ServiceError("invalid", f"could not read {path}: {error.strerror}") from error
        return {"name": path.name, "type": mimetypes.guess_type(path.name)[0] or "application/octet-stream",
                "size": size, "next": offset + len(data) if offset + len(data) < size else None,
                "data": base64.b64encode(data).decode()}

    def do_file_choose(self, folder=False):
        """Let the user pick a file in the system's own dialog. None when they cancel."""
        if sys.platform != "darwin":
            raise ServiceError("invalid", "type the path instead; the file dialog needs macOS")
        ask = f'POSIX path of (choose {"folder" if folder else "file"})'
        done = subprocess.run(["/usr/bin/osascript", "-e", "activate", "-e", ask], capture_output=True, text=True)
        return done.stdout.strip() or None

    # --- Accounts ------------------------------------------------------------------------------------------------

    def do_account_find(self, site):
        return self.accounts.find(site)

    def do_account_create(self, site):
        return self.accounts.create(site, profile.get(self.profile, "contact.email"))

    def do_account_save(self, site, email, password):
        self.accounts.save(site, email, password)

    def do_account_confirm(self, site):
        self.accounts.confirm(site)

    def do_account_delete(self, site):
        self.accounts.delete(site)

    def do_account_list(self):
        return self.accounts.list()

    # --- Answers -------------------------------------------------------------------------------------------------

    def do_answers_find(self, questions, company=""):
        """{question id: saved answer} for the questions that have one."""
        found = {q["id"]: self.answers.find(q["question"], company, q.get("options") or ()) for q in questions}
        return {key: value for key, value in found.items() if value}

    def do_answers_save(self, question, answer, company=""):
        return self.answers.save(question, answer, company)

    def do_answers_list(self):
        return self.answers.list()

    def do_answers_delete(self, id):
        self.answers.delete(id)

    # --- Claude --------------------------------------------------------------------------------------------------

    def _claude_code(self):
        settings = self.profile["settings"]
        return self._claude or ClaudeCode(settings["model"], settings["effort"])

    def _assistant(self):
        return Assistant(self._claude_code(), self._text("facts"), self._text("style"), self._summary())

    def _summary(self):
        """The profile in a few sentences, so basic questions work even before there is a facts file."""
        me, lines = self.profile, []
        for school in me["education"]:
            lines.append(f"Studies {school.get('major', '')} ({school.get('degree', '')}) at {school.get('school', '')}, "
                         f"graduating {school.get('end', '')}" + (f", {school['year']}" if school.get("year") else "") + ".")
        for job in me["experience"]:
            lines.append(f"{job.get('title', '')} at {job.get('company', '')}, {job.get('start', '')} to "
                         f"{job.get('end') or 'now'}: {job.get('description', '')}")
        for label, key in (("Skills", "skills"), ("Languages", "languages")):
            if me.get(key):
                lines.append(f"{label}: {', '.join(me[key])}.")
        when = me.get("availability", {})
        if when.get("start"):
            lines.append(f"Available {when['start']} to {when.get('end') or 'open'}.")
        return re.sub(r"\s+", " ", " ".join(lines)).strip()

    def do_claude_status(self):
        claude = self._claude_code()
        return {"installed": bool(claude.path), "signed_in": claude.signed_in(), "model": claude.model}

    def do_claude_answer(self, job, questions):
        return self._assistant().answer(job, questions)

    def do_letter_write(self, job, instruction="", replace=None):
        """Write and save a cover letter. Asking again for the same posting returns the letter it already has."""
        folder = self._document("cover_letters")
        if not folder:
            raise ServiceError("invalid", "choose a folder for cover letters in the settings first")
        saved = (self.applications.find(job["url"]) or {}).get("letter")
        if saved and not instruction and Path(saved).exists():
            return self._letter_result(Path(saved), [])
        previous = Path(replace).with_suffix(".md") if replace else None
        draft = self._assistant().letter(job, instruction, previous.read_text(encoding="utf-8")
                                         if previous and previous.exists() else "")
        pdf = letters.save(folder, job, draft, self.profile, replace=replace)
        self.applications.record({**job, "letter": str(pdf)}, "started")
        return self._letter_result(pdf, draft["problems"])

    @staticmethod
    def _letter_result(pdf, found):
        text = pdf.with_suffix(".md")
        return {"path": str(pdf), "name": pdf.name, "problems": found,
                "text": text.read_text(encoding="utf-8") if text.exists() else ""}

    # --- Applications --------------------------------------------------------------------------------------------

    def do_application_record(self, job, state):
        item = self.applications.record(job, state)
        return {**item, "row": tracker_row(item, self.profile["settings"]["tracker_row"])}

    def do_application_list(self):
        columns = self.profile["settings"]["tracker_row"]
        return [{**item, "row": tracker_row(item, columns)} for item in self.applications.list()]

    def do_application_before(self, company, url=""):
        """Have you already applied to this company (not counting this posting)?"""
        here = self.applications.find(url) if url else None
        return [item for item in self.applications.to_company(company) if not here or item["url"] != here["url"]]
