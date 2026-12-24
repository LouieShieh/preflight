import importlib.util
import tempfile
import unittest
from datetime import date
from pathlib import Path

from preflight import letters

PROFILE = {"name": {"first": "Augusta", "last": "Lovelace", "preferred": "Ada"},
           "contact": {"email": "ada@example.com", "phone": "202-555-0143"},
           "links": {"github": "https://github.com/ada/"}, "address": {"city": "College Park", "state": "Maryland"}}
LETTER = {"recipient": "Acme, Platform Team", "greeting": "Dear Platform Team,",
          "paragraphs": ['I said "yes" & it\'s <fine>.', "Second paragraph."]}
JOB = {"company": "Acme/Rockets", "title": "Intern", "location": "Remote"}


class TextTest(unittest.TestCase):
    def test_names(self):
        self.assertEqual(letters.file_name("A/B Testing, Inc."), "A B Testing, Inc")
        self.assertEqual(letters.file_name("../../etc"), "etc")
        self.assertEqual(letters.file_name("  "), "Unknown")
        self.assertEqual(letters.full_name(PROFILE), "Augusta (Ada) Lovelace")

    def test_header(self):
        self.assertEqual([text for text, _ in letters.contact_line(PROFILE)],
                         ["College Park, MD", "202-555-0143", "ada@example.com", "github.com/ada"])

    def test_quotes(self):
        self.assertEqual(letters.curly('"It\'s" (\'ok\')'), "“It’s” (‘ok’)")

    def test_markdown_round_trip(self):
        text = letters.markdown(LETTER, "Intern", "Ada")
        self.assertEqual(letters.from_markdown(text), (LETTER, "Intern", "Ada"))


@unittest.skipUnless(importlib.util.find_spec("reportlab"), "reportlab is not installed")
class PdfTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)

    def save(self, letter=LETTER, **more):
        return letters.save(self.folder, JOB, letter, PROFILE, day=date(2026, 12, 23), **more)

    def test_never_overwrites_an_existing_letter(self):
        first, second = self.save(), self.save()
        self.assertEqual(first.relative_to(self.folder).as_posix(),
                         "Acme Rockets/Augusta_Lovelace_Cover_Letter_Acme_Rockets.pdf")
        self.assertEqual(second.stem, first.stem + "_2")
        self.assertTrue(first.read_bytes().startswith(b"%PDF"))
        self.assertEqual(self.save(replace=second), second)
        self.assertEqual(len(list(first.parent.iterdir())), 4)

    def test_too_long_for_a_page_keeps_the_old_letter(self):
        pdf = self.save()
        before = pdf.read_bytes()
        with self.assertRaisesRegex(letters.LetterError, "one page"):
            self.save({**LETTER, "paragraphs": ["word " * 200] * 8}, replace=pdf)
        self.assertEqual(pdf.read_bytes(), before)

    def test_shrinks_before_giving_up(self):
        self.assertLess(letters.render(self.folder / "x.pdf", {**LETTER, "paragraphs": ["words " * 98] * 6}, "Intern",
                                       PROFILE), 11.3)


if __name__ == "__main__":
    unittest.main()
