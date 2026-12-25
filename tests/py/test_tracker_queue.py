import csv
import tempfile
import unittest
import zipfile
from pathlib import Path

from preflight import tracker
from preflight.queue import Queue, find_jobs

HEADER = ["Level", "Position Format", "Company", "Job Title", "Posting URL", "Job Release Date", "Applied? If Yes, When?", "Date to Follow-up"]
NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'


def workbook(path, rows, links=None):
    """A small .xlsx: shared strings, numbers, and links that are only behind the text of a cell."""
    strings, body = [], []
    for y, row in enumerate(rows, 1):
        cells = []
        for x, value in enumerate(row):
            if value == "":
                continue
            where = f"{chr(65 + x)}{y}"
            if isinstance(value, int):
                cells.append(f'<c r="{where}"><v>{value}</v></c>')
            else:
                strings.append(f"<si><r><t>{value[:2]}</t></r><r><t>{value[2:]}</t></r></si>".replace("&", "&amp;"))
                cells.append(f'<c r="{where}" t="s"><v>{len(strings) - 1}</v></c>')
        body.append(f'<row r="{y}">{"".join(cells)}</row>')
    marks = "".join(f'<hyperlink ref="{where}" r:id="r{i}"/>' for i, where in enumerate(links or {}))
    targets = "".join(f'<Relationship Id="r{i}" Target="{url}"/>' for i, url in enumerate((links or {}).values()))
    with zipfile.ZipFile(path, "w") as book:
        book.writestr("xl/sharedStrings.xml", f"<sst {NS}>{''.join(strings)}</sst>")
        book.writestr("xl/worksheets/sheet1.xml", f"<worksheet {NS}><sheetData>{''.join(body)}</sheetData><hyperlinks>{marks}</hyperlinks></worksheet>")
        book.writestr("xl/worksheets/_rels/sheet1.xml.rels", f"<Relationships>{targets}</Relationships>")


class TrackerTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)

    def test_reads_a_workbook(self):
        path = self.folder / "jobs.xlsx"
        workbook(path, [["My jobs"], [], HEADER,
                        ["///", "Summer", "Acme & Co", "Intern", "https://jobs.lever.co/acme/1", "2026/12/01", "2026/12/10", "2026/12/24"],
                        ["///", "Summer", "Bolt", "Tester", "Posting", "///", 46366, "///"],
                        ["", "", "Only noted", "Intern", "https://x.example/2", "2026/12/01", "///", "///"]],
                 {"E5": "https://bolt.wd5.myworkdayjobs.com/en-US/Site/job/Here/Tester_R1"})
        self.assertEqual(tracker.read(path), [
            {"company": "Acme & Co", "title": "Intern", "url": "https://jobs.lever.co/acme/1", "applied": "2026-12-10"},
            {"company": "Bolt", "title": "Tester", "url": "https://bolt.wd5.myworkdayjobs.com/en-US/Site/job/Here/Tester_R1", "applied": "2026-12-10"}])
        self.assertEqual(tracker.hosts(tracker.read(path)), {"jobs.lever.co": 1, "bolt.wd5.myworkdayjobs.com": 1})

    def test_reads_csv_again_when_it_changes(self):
        path = self.folder / "jobs.csv"
        for count in (1, 2):
            with path.open("w", newline="", encoding="utf-8-sig") as file:
                csv.writer(file).writerows([["Company", "Role", "Link", "Date applied"]] + [[f"C{i}", "Intern", "", "12/10/2026"] for i in range(count)])
            self.assertEqual([item["company"] for item in tracker.read(path)], [f"C{i}" for i in range(count)])

    def test_says_when_a_file_is_no_spreadsheet(self):
        path = self.folder / "jobs.xlsx"
        path.write_text("not a workbook")
        with self.assertRaises(tracker.TrackerError):
            tracker.read(path)
        with self.assertRaises(tracker.TrackerError):
            tracker.read(self.folder / "gone.xlsx")

    def test_one_posting_has_many_addresses(self):
        same = [("https://boards.greenhouse.io/acme/jobs/1234567?gh_jid=1234567", "https://acme.com/careers/open?gh_jid=1234567"),
                ("https://acme.wd5.myworkdayjobs.com/en-US/Site/job/Here/Intern_R12-1", "https://acme.wd5.myworkdayjobs.com/Site/job/There/Intern_r12-1/apply/applyManually"),
                ("https://jobs.ashbyhq.com/acme/5e86e5e2-6b0a-41fd-b186-631b267a9cb6/application", "https://jobs.ashbyhq.com/acme/5e86e5e2-6b0a-41fd-b186-631b267a9cb6?utm_source=x"),
                ("https://www.acme.com/jobs/1/", "https://acme.com/jobs/1")]
        for one, other in same:
            self.assertEqual(tracker.posting_key(one), tracker.posting_key(other))
        self.assertNotEqual(tracker.posting_key("https://acme.com/job?id=1"), tracker.posting_key("https://acme.com/job?id=2"))

    def test_company_names(self):
        for one, other in (("The MathWorks, Inc.", "MathWorks"), ("NHA (National Heritage Academies)", "National Heritage Academies"),
                           ("Lowe's Companies, Inc.", "Lowe’s"), ("sephora.com", "Sephora"), ("AT&T", "AT&T Inc")):
            self.assertTrue(tracker.same_company(one, other), one)
        for one, other in (("Meta", "Metalab"), ("", ""), ("Rocket", "Rocket Lab")):
            self.assertFalse(tracker.same_company(one, other), one)

    def test_same_posting_by_title(self):
        noted = {"company": "Acme Inc.", "title": "Software Intern (Summer)", "url": "https://acme.wd5.myworkdayjobs.com/en-US/Site/userHome"}
        self.assertTrue(tracker.same_posting(noted, {"company": "Acme", "title": "Software Intern - Summer", "url": "https://acme.com/1"}))
        self.assertFalse(tracker.same_posting(noted, {"company": "Acme", "title": "Hardware Intern", "url": "https://acme.com/2"}))
        self.assertFalse(tracker.same_posting({**noted, "url": "https://acme.com/9"}, {"company": "Acme", "title": "Software Intern - Summer", "url": "https://acme.com/1"}))
        self.assertFalse(tracker.same_posting({"company": "Acme", "title": "", "url": ""}, {"company": "Acme", "title": "", "url": ""}))


class QueueTest(unittest.TestCase):
    def test_finds_links_in_any_list(self):
        text = """# Ten jobs
### 1. Acme — Software Intern
- Link: https://jobs.lever.co/acme/1?utm_source=me.
### 2. Bolt (YC W25)— Research Intern
See [the posting](https://bolt.com/jobs/2), it closes soon.
Plain https://plain.example/a_(b) too"""
        self.assertEqual(find_jobs(text), [
            {"url": "https://jobs.lever.co/acme/1?utm_source=me", "company": "Acme", "title": "Software Intern"},
            {"url": "https://bolt.com/jobs/2", "company": "", "title": "the posting"},
            {"url": "https://plain.example/a_(b)", "company": "Bolt (YC W25)", "title": "Research Intern"}])
        self.assertEqual(find_jobs("score,company,title,url\n9,Acme,\"Intern, Data\",https://a.example/1\n8,Bolt,Intern,\n"),
                         [{"url": "https://a.example/1", "company": "Acme", "title": "Intern, Data"}])
        self.assertEqual(find_jobs("nothing here"), [])

    def test_queue(self):
        with tempfile.TemporaryDirectory() as folder:
            queue = Queue(folder)
            job = {"url": "https://jobs.lever.co/acme/5e86e5e2-6b0a-41fd-b186-631b267a9cb6", "company": "Acme", "title": "Intern"}
            self.assertEqual(queue.add([job, {**job, "url": job["url"] + "/apply"}, {"url": "https://b.example/2", "company": "", "title": ""}]), [job, queue.list()[1]])
            self.assertEqual(queue.add([job]), [])
            queue.remove({"url": job["url"] + "/apply"})
            self.assertEqual([item["url"] for item in queue.list()], ["https://b.example/2"])
            queue.remove()
            self.assertEqual(queue.list(), [])


if __name__ == "__main__":
    unittest.main()
