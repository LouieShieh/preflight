import tempfile
import unittest
from datetime import date

from preflight.answers import AnswerBank, key, similarity
from preflight.applications import Applications, clean_url, tracker_row


class AnswerBankTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.bank = AnswerBank(folder.name)

    def test_same_question_in_other_words(self):
        self.bank.save("What programming languages are you most comfortable with?", "Python")
        found = self.bank.find("Which programming languages are you most comfortable with? *")
        self.assertEqual(found["answer"], "Python")
        self.assertIsNone(self.bank.find("What spoken languages are you fluent in?"))

    def test_a_reversed_question_never_matches(self):
        self.bank.save("Are you authorized to work in the United States?", "Yes")
        self.assertIsNone(self.bank.find("Are you authorized to work in the United States without sponsorship?"))
        self.assertEqual(similarity(key("Can you work 40 hours per week?"), key("Can you work 20 hours per week?")), 0)

    def test_company_names(self):
        self.bank.save("Do you use Acme products?", "Sometimes", company="Acme")
        self.assertEqual(self.bank.find("Do you use Initech's products?", company="Initech")["answer"], "Sometimes")
        self.bank.save("Why do you want to join Acme?", "Acme builds rockets.", company="Acme")
        self.assertIsNone(self.bank.find("Why do you want to join Initech?", company="Initech"))
        self.assertIsNotNone(self.bank.find("Why do you want to join Acme?", company="Acme"))

    def test_choice_answers_must_be_offered(self):
        self.bank.save("Preferred office?", "New York")
        self.assertIsNone(self.bank.find("Preferred office?", options=["Austin", "Denver"]))
        self.assertIsNotNone(self.bank.find("Preferred office?", options=["Austin", "new york"]))

    def test_saving_again_replaces(self):
        self.bank.save("Preferred office?", "New York")
        self.bank.save("Preferred office? (required)", "Austin")
        self.assertEqual([a["answer"] for a in self.bank.list()], ["Austin"])


class ApplicationsTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.log = Applications(folder.name)

    def test_one_job_is_one_entry(self):
        self.assertEqual(clean_url("https://jobs.lever.co/acme/123/apply?utm_source=x&lever-source=y"),
                         "https://jobs.lever.co/acme/123")
        self.assertEqual(clean_url("https://acme.com/careers?gh_jid=42&gh_src=abc"), "https://acme.com/careers?gh_jid=42")
        self.log.record({"url": "https://jobs.lever.co/acme/123", "company": "Acme"}, "started")
        self.log.record({"url": "https://jobs.lever.co/acme/123/apply", "title": "Intern"}, "ready")
        (item,) = self.log.list()
        self.assertEqual((item["company"], item["title"], item["state"]), ("Acme", "Intern", "ready"))

    def test_submitted_is_final(self):
        job = {"url": "https://a.example/1", "company": "Acme"}
        self.log.record(job, "submitted", today=date(2027, 1, 2))
        self.log.record(job, "started", today=date(2027, 1, 5))
        self.assertEqual((self.log.find(job["url"])["state"], self.log.find(job["url"])["submitted"]),
                         ("submitted", "2027-01-02"))

    def test_tracker_row(self):
        item = {"company": "Acme\tInc", "title": "=HYPERLINK(1)", "url": "https://a.example/1", "submitted": "2026-12-23"}
        self.assertEqual(tracker_row(item, ["///", "{company}", "{title}", "{applied}", "{follow_up}"]),
                         "///\tAcme Inc\t'=HYPERLINK(1)\t2026-12-23\t2027-01-06")
        self.assertEqual(tracker_row(item, ["{applied}", "{pay|none}", "{released|?} at {company}", "{typo}"], "mm/dd/yyyy"), "12/23/2026\tnone\t? at Acme Inc\t{typo}")


if __name__ == "__main__":
    unittest.main()
