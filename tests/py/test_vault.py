import json
import os
import sys
import tempfile
import unittest
import uuid
from pathlib import Path
from unittest import mock

from preflight import vault
from preflight.vault import Accounts, Keychain, TestVault, VaultError, new_password


class PasswordTest(unittest.TestCase):
    def test_meets_common_rules(self):
        for _ in range(300):
            password = new_password()
            self.assertEqual(len(password), vault.LENGTH)
            for kind in (vault.LOWER, vault.UPPER, vault.DIGITS, vault.SYMBOLS):
                self.assertTrue(any(c in kind for c in password))
            self.assertTrue(password[0].isalpha())

    def test_different_every_time(self):
        self.assertEqual(len({new_password() for _ in range(200)}), 200)


class AccountsTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.accounts = Accounts(self.folder, TestVault(self.folder / "vault.json"))

    def test_create_once_then_reuse(self):
        first = self.accounts.create("acme.wd1.myworkdayjobs.com", "ada@example.com")
        self.assertEqual(first["state"], "pending")
        self.accounts.sent("acme.wd1.myworkdayjobs.com")
        self.assertEqual(self.accounts.find("acme.wd1.myworkdayjobs.com")["state"], "sent")
        self.accounts.confirm("acme.wd1.myworkdayjobs.com")
        self.accounts.sent("acme.wd1.myworkdayjobs.com")   # never back from "active"
        again = self.accounts.create("acme.wd1.myworkdayjobs.com", "other@example.com")
        self.assertEqual((again["password"], again["email"], again["state"]),
                         (first["password"], "ada@example.com", "active"))

    def test_passwords_stay_out_of_our_own_files(self):
        password = self.accounts.create("a.example", "ada@example.com")["password"]
        self.assertNotIn(password, (self.folder / "accounts.json").read_text())
        self.assertNotIn("password", json.dumps(self.accounts.list()))

    def test_your_own_password(self):
        old = self.accounts.create("old.example", "ada@example.com")
        with self.assertRaises(VaultError):
            self.accounts.set_own("short")
        self.assertIsNone(self.accounts.guess("a.example", "ada@example.com"), "nothing to guess with")
        self.accounts.set_own("My-0wn-Password")
        new = self.accounts.create("new.example", "ada@example.com")
        self.assertEqual((new["password"], new["own"], new["state"]), ("My-0wn-Password", True, "pending"))
        self.assertEqual(self.accounts.find("old.example"), old, "an account that exists keeps its password")
        self.assertEqual(self.accounts.guess("a.example", "ada@example.com")["state"], "guess")
        self.assertEqual(self.accounts.guess("old.example", "ada@example.com"), old)
        self.assertEqual([item["site"] for item in self.accounts.list()], ["a.example", "new.example", "old.example"])
        self.assertNotIn("My-0wn-Password", (self.folder / "accounts.json").read_text())
        self.accounts.refuse("a.example")
        self.assertIsNone(self.accounts.guess("a.example", "ada@example.com"), "a password that was wrong is not tried again")
        self.assertTrue(self.accounts.refused("a.example"))
        self.accounts.set_own("")
        self.assertNotEqual(self.accounts.create("b.example", "ada@example.com")["password"], "My-0wn-Password")

    def test_password_is_saved_before_the_account_is_listed(self):
        with mock.patch.object(self.accounts.vault, "set", side_effect=VaultError("locked")):
            with self.assertRaises(VaultError):
                self.accounts.create("a.example", "ada@example.com")
        self.assertEqual(self.accounts.list(), [])

    def test_needs_an_email(self):
        with self.assertRaisesRegex(VaultError, "email"):
            self.accounts.create("a.example", "")


@unittest.skipUnless(sys.platform == "darwin" and os.environ.get("PREFLIGHT_TEST_KEYCHAIN"),
                     "touches the real keychain; set PREFLIGHT_TEST_KEYCHAIN=1 to run it")
class KeychainTest(unittest.TestCase):
    def test_round_trip_with_awkward_characters(self):
        site, chain = f"test-{uuid.uuid4().hex}.invalid", Keychain()
        self.addCleanup(chain.delete, site, "a b@example.com")
        self.assertIsNone(chain.get(site, "a b@example.com"))
        for password in (new_password(), 'q"u\\o$te `x` \'y\' #!'):
            chain.set(site, "a b@example.com", password)
            self.assertEqual(chain.get(site, "a b@example.com"), password)
        chain.delete(site, "a b@example.com")
        self.assertIsNone(chain.get(site, "a b@example.com"))

    def test_the_password_is_never_a_command_line_argument(self):
        with mock.patch("preflight.vault.subprocess.run") as run:
            run.return_value = mock.Mock(stderr="", stdout="hunter2\n", returncode=0)
            Keychain().set("a.example", "ada@example.com", "hunter2")
        for call in run.call_args_list:
            self.assertNotIn("hunter2", " ".join(call.args[0]))


if __name__ == "__main__":
    unittest.main()
