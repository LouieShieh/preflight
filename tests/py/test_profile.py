import unittest

from preflight import profile as p


class ProfileTest(unittest.TestCase):
    def test_set_and_get(self):
        me = {}
        p.put(me, "name.first", "  Ada ")
        p.put(me, "education[0].school", "University of London")
        p.put(me, "auth.authorized_in", "United States; Canada")
        self.assertEqual(p.get(me, "name.first"), "Ada")
        self.assertEqual(p.get(me, "education[0].school"), "University of London")
        self.assertEqual(p.get(me, "auth.authorized_in"), ["United States", "Canada"])
        self.assertIsNone(p.get(me, "education[3].school"))

    def test_set_a_whole_list(self):
        me = {"education": [{"school": "Old"}]}
        p.put(me, "education", [{"school": "New", "end": "2028-12"}, {"school": "", "end": ""}])
        self.assertEqual(me["education"], [{"school": "New", "end": "2028-12"}])
        with self.assertRaises(p.ProfileError):
            p.put(me, "education", [{"school": "New", "end": "next year"}])
        self.assertEqual(me["education"][0]["end"], "2028-12")

    def test_yes_no_blank(self):
        me = {}
        self.assertIs(p.put(me, "auth.needs_sponsorship", "Yes"), True)
        self.assertIs(p.put(me, "auth.needs_sponsorship", "no"), False)
        self.assertIsNone(p.put(me, "auth.needs_sponsorship", ""))
        with self.assertRaisesRegex(p.ProfileError, "yes, no"):
            p.put(me, "auth.needs_sponsorship", "maybe")

    def test_bad_input_is_refused(self):
        with self.assertRaisesRegex(p.ProfileError, "no field"):
            p.put({}, "name.frist", "Ada")
        with self.assertRaisesRegex(p.ProfileError, "YYYY-MM"):
            p.put({}, "education[0].end", "Dec 2028")
        with self.assertRaisesRegex(p.ProfileError, "0 entries"):
            p.put({}, "education[2].school", "MIT")
        with self.assertRaisesRegex(p.ProfileError, "unknown section"):
            p.check({"passwords": {"a": "b"}})

    def test_defaults_fill_gaps_but_not_a_choice_you_made(self):
        me = p.with_defaults({"settings": {"autopilot": False}})
        self.assertIs(me["settings"]["autopilot"], False)
        self.assertIs(me["settings"]["accept_terms"], False)
        self.assertEqual(me["address"]["country"], "United States")
        self.assertNotIn("convicted", me.get("history", {}))  # never guessed

    def test_check_drops_empty_rows(self):
        me = p.check({"name": {"first": "Ada"}, "experience": [{"company": "", "title": ""}, {"company": "Acme"}]})
        self.assertEqual(me["experience"], [{"company": "Acme"}])

    def test_missing(self):
        self.assertIn("contact.phone", p.missing({}))
        self.assertNotIn("auth.needs_sponsorship", p.missing({"auth": {"needs_sponsorship": False}}))


if __name__ == "__main__":
    unittest.main()
