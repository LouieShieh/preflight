import base64
import contextlib
import importlib.util
import io
import json
import os
import struct
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from preflight import cli, install, service as service_module
from preflight.protocol import read_message
from preflight.service import Service, ServiceError
from preflight.vault import TestVault
from preflight.writer import ClaudeCode

FAKE = str(Path(__file__).with_name("fake_claude.py"))
JOB = {"url": "https://jobs.example/acme/1/apply", "company": "Acme", "title": "Intern", "text": "Build things."}


class Base(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name).resolve()
        self.service = Service(self.folder / "data", TestVault(self.folder / "vault.json"), ClaudeCode(path=FAKE))
        for path, value in {"name.first": "Ada", "name.last": "Lovelace", "contact.email": "ada@example.com",
                            "documents.cover_letters": str(self.folder / "letters")}.items():
            self.service.handle("profile.set", {"path": path, "value": value})


class ServiceTest(Base):
    def refused(self, method, code, **params):
        with self.assertRaises(ServiceError) as caught:
            self.service.handle(method, params)
        self.assertEqual(caught.exception.code, code)

    def test_files_come_in_pieces(self):
        resume = self.folder / "Résumé.pdf"
        resume.write_bytes(os.urandom(service_module.CHUNK + 10))
        self.service.handle("profile.set", {"path": "documents.resume", "value": str(resume)})
        first = self.service.handle("file.read", {"document": "resume"})
        rest = self.service.handle("file.read", {"document": "resume", "offset": first["next"]})
        self.assertEqual(base64.b64decode(first["data"]) + base64.b64decode(rest["data"]), resume.read_bytes())
        self.assertEqual((first["name"], first["type"], rest["next"]), ("Résumé.pdf", "application/pdf", None))
        self.assertLess(len(json.dumps(first)), 1024 * 1024)

    def test_no_other_file_can_be_read(self):
        (self.folder / "letters").mkdir()
        (self.folder / "secret.pdf").write_text("x")
        (self.folder / "letters" / "link.pdf").symlink_to(self.folder / "secret.pdf")
        for path in ("secret.pdf", "letters/../secret.pdf", "letters/link.pdf"):
            self.refused("file.read", "refused", letter=str(self.folder / path))
        self.refused("file.read", "refused", document="facts")
        self.refused("file.read", "invalid", document="resume")
        self.refused("os.system", "unknown_method")

    def test_accounts(self):
        account = self.service.handle("account.create", {"site": "acme.example"})
        self.assertEqual(account["email"], "ada@example.com")
        self.assertEqual(self.service.handle("account.find", {"site": "acme.example"})["password"], account["password"])
        self.assertIsNone(self.service.handle("account.find", {"site": "other.example"}))

    def test_saved_answers_for_several_questions(self):
        self.service.handle("answers.save", {"question": "Favorite editor?", "answer": "Vim"})
        found = self.service.handle("answers.find", {"questions": [{"id": "1", "question": "Favorite editor"},
                                                                   {"id": "2", "question": "Favorite food"}]})
        self.assertEqual({key: item["answer"] for key, item in found.items()}, {"1": "Vim"})

    @unittest.skipUnless(importlib.util.find_spec("reportlab"), "reportlab is not installed")
    def test_a_posting_gets_one_letter(self):
        self.service.handle("profile.set", {"path": "skills", "value": "Python"})
        first = self.service.handle("letter.write", {"job": JOB})
        again = self.service.handle("letter.write", {"job": {**JOB, "url": "https://jobs.example/acme/1"}})
        self.assertEqual(first["path"], again["path"])
        self.assertIn("Dear Platform Team,", first["text"])
        self.assertTrue(self.service.handle("file.read", {"letter": first["path"]})["data"])
        revised = self.service.handle("letter.write", {"job": JOB, "instruction": "shorter", "replace": first["path"]})
        self.assertEqual(revised["path"], first["path"])

    def test_the_class_year_is_kept_from_claude_on_request(self):
        for key, value in {"school": "UMD", "year": "Freshman", "end": "2028-12"}.items():
            self.service.handle("profile.set", {"path": f"education[0].{key}", "value": value})
        self.assertIn("Freshman", self.service._summary())
        self.service.handle("profile.set", {"path": "settings.school_start", "value": False})
        self.assertNotIn("Freshman", self.service._summary())
        self.assertIn("2028-12", self.service._summary())

    def test_applications(self):
        self.service.handle("profile.set", {"path": "settings.tracker_row", "value": "///; {company}"})
        item = self.service.handle("application.record", {"job": JOB, "state": "submitted"})
        self.assertEqual((item["row"], item["url"]), ("///\tAcme", "https://jobs.example/acme/1"))
        before = self.service.handle("application.before", {"job": JOB})
        self.assertEqual((before["same"]["title"], before["company"], before["complete"]), ("Intern", [], False))
        before = self.service.handle("application.before", {"job": {"company": "acme", "title": "Other", "url": "https://x.example/2"}})
        self.assertEqual((before["same"], [item["title"] for item in before["company"]]), (None, ["Intern"]))

    def test_your_own_tracker(self):
        table = self.folder / "mine.csv"
        table.write_text("Company,Title,URL,Applied\nAcme,Tester,https://acme.wd5.myworkdayjobs.com/en-US/S/userHome,2026-12-01\n"
                         "Acme,Old,https://x.example/1,2026/11/01\nBolt,Noted,https://bolt.example/3,\n", encoding="utf-8")
        for path, value in (("documents.tracker", str(table)), ("settings.tracker_dates", "yyyy/mm/dd"),
                            ("settings.tracker_row", "{pay|///}; {released|///}; {company}; no. {nth} there")):
            self.service.handle("profile.set", {"path": path, "value": value})
        before = self.service.handle("application.before", {"job": {**JOB, "title": "tester"}})
        self.assertEqual((before["same"]["applied"], [item["title"] for item in before["company"]], before["complete"]), ("2026-12-01", ["Old"], True))
        self.assertEqual(self.service.handle("account.known", {"site": "acme.wd5.myworkdayjobs.com"}), 1)
        self.assertEqual(self.service.handle("account.known", {"site": "bolt.example"}), 0)
        self.assertFalse(self.service.handle("account.own", {}))
        self.service.handle("account.set_own", {"password": "My-0wn-Password"})
        self.assertTrue(self.service.handle("account.own", {}) is True, "the page is told that there is one, not which")
        self.assertIsNone(self.service.handle("account.guess", {"site": "bolt.example"}))
        self.assertEqual(self.service.handle("account.guess", {"site": "acme.wd5.myworkdayjobs.com"})["password"], "My-0wn-Password")

        added = self.service.handle("queue.add", {"text": "1. Acme — Tester\nhttps://jobs.example/acme/7\n2. Bolt — Noted\nhttps://bolt.example/3"})
        self.assertEqual((added["found"], added["added"], [job["company"] for job in added["applied"]]), (2, 1, ["Acme"]))
        job = {"url": "https://bolt.example/3", "company": "Bolt", "title": "Noted", "released": "2026-12-20", "pay": "$40/hr"}
        self.assertEqual(self.service.handle("application.record", {"job": job, "state": "submitted"})["row"], "$40/hr\t2026/12/20\tBolt\tno. 1 there")
        self.assertEqual(self.service.handle("queue.list", {}), [], "a submitted job leaves the list")
        self.assertEqual(self.service.handle("application.record", {"job": JOB, "state": "submitted"})["row"], "///\t///\tAcme\tno. 3 there")

    def test_answers_are_kept_with_the_application(self):
        first, second = {"question": "Why us?", "answer": "Engines.", "source": "claude"}, {"question": "City", "answer": "London", "source": "profile"}
        record = lambda state, answers=None: self.service.handle("application.record", {"job": JOB, "state": state, "answers": answers})
        record("started")
        record("ready", [first])
        self.assertEqual(record("submitted", [{**first, "answer": "Steam."}, second])["answers"], [{**first, "answer": "Steam."}, second])
        self.assertEqual(record("ready", [second])["answers"][0]["answer"], "Steam.", "what was sent stays as it was")


class CodeTest(Base):
    def test_the_code_changes_with_any_file_of_the_extension(self):
        extension = self.folder / "extension"
        (extension / "content").mkdir(parents=True)
        (extension / "content" / "a.js").write_text("one")
        with mock.patch.dict(os.environ, {"PREFLIGHT_EXTENSION": str(extension)}):
            codes = [self.service.handle("code", {})]
            (extension / ".DS_Store").write_text("the Finder was here")
            self.assertEqual(self.service.handle("code", {}), codes[0])
            (extension / "content" / "a.js").write_text("two")
            codes.append(self.service.handle("code", {}))
            (extension / "content" / "a.js").rename(extension / "content" / "b.js")
            codes.append(self.service.handle("code", {}))
        self.assertEqual(len(set(codes)), 3)

    def test_the_code_changes_with_the_helper_too(self):
        extension, helper = self.folder / "extension", self.folder / "helper"
        for folder in (extension, helper / "__pycache__"):
            folder.mkdir(parents=True)
        (helper / "writer.py").write_text("one")
        before = install.code_on_disk(extension, helper)
        (helper / "__pycache__" / "writer.pyc").write_text("compiled")
        self.assertEqual(install.code_on_disk(extension, helper), before)
        (helper / "writer.py").write_text("two")
        self.assertNotEqual(install.code_on_disk(extension, helper), before)


class HostTest(unittest.TestCase):
    def test_the_real_program_over_pipes(self):
        with tempfile.TemporaryDirectory() as folder:
            requests = [{"id": 1, "method": "hello"}, {"id": 2, "method": "nope"}, {"id": 3, "method": "file.read", "params": {"bad": 1}}]
            stream = b"".join(struct.pack("=I", len(b)) + b for b in (json.dumps(r).encode() for r in requests))
            process = subprocess.Popen([sys.executable, "-m", "preflight.host"], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                       env={**os.environ, "PREFLIGHT_HOME": folder, "PYTHONPATH": str(install.EXTENSION.parent / "host")})
            process.stdin.write(stream)
            process.stdin.flush()
            replies = {}
            for _ in requests:
                reply = read_message(process.stdout)
                replies[reply["id"]] = reply
            process.stdin.close()
            self.assertEqual(process.wait(10), 0)
            process.stdout.close()
        self.assertIn("contact.email", replies[1]["result"]["missing"])
        self.assertEqual(replies[2]["error"]["code"], "unknown_method")
        self.assertEqual(replies[3]["error"]["code"], "internal")


class CliTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.home = Path(folder.name)
        patch = mock.patch.dict(os.environ, {"PREFLIGHT_HOME": str(self.home / "my data")})
        patch.start()
        self.addCleanup(patch.stop)

    def run_cli(self, *words):
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = cli.main(words)
        return code, out.getvalue() + err.getvalue()

    def test_set_and_show(self):
        self.assertEqual(self.run_cli("set", "auth.needs_sponsorship", "yes"), (None, "auth.needs_sponsorship = true\n"))
        self.assertEqual(self.run_cli("show", "auth.needs_sponsorship"), (None, "true\n"))
        code, text = self.run_cli("set", "name.frist", "Ada")
        self.assertEqual((code, "no field called" in text), (1, True))

    def test_install_points_chrome_at_a_working_launcher(self):
        pointer = install.install(user_data=self.home / "chrome", environment={"PREFLIGHT_HOME": str(self.home / "my data")})
        written = json.loads(pointer.read_text())
        self.assertEqual(written["allowed_origins"], [f"chrome-extension://{install.extension_id()}/"])
        body = json.dumps({"id": 7, "method": "hello"}).encode()
        done = subprocess.run([written["path"]], input=struct.pack("=I", len(body)) + body, capture_output=True, timeout=20,
                              env={"PATH": "/usr/bin:/bin"})
        # stdin closes right away, so the reply may lose the race; starting cleanly is what matters here
        self.assertEqual((done.returncode, done.stderr), (0, b""))


if __name__ == "__main__":
    unittest.main()
