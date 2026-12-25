"""Passwords for job-site accounts, kept in the macOS login keychain.

Preflight's own files only hold the site and the email. The password goes to /usr/bin/security over stdin, because
command-line arguments can be read by every program on the computer while the command runs.
"""

import secrets
import shutil
import string
import subprocess
import sys
from datetime import date
from pathlib import Path

from .store import JsonFile

SERVICE = "Preflight"
LOWER, UPPER, DIGITS, SYMBOLS = "abcdefghijkmnpqrstuvwxyz", "ABCDEFGHJKLMNPQRSTUVWXYZ", "23456789", "!#$%*@"
LENGTH = 18  # some job sites refuse anything over 20
NOT_FOUND = 44


class VaultError(Exception):
    pass


def new_password(length=LENGTH):
    """Random, with each kind of character that password rules ask for, and no look-alikes such as l and 1."""
    kinds = (LOWER, UPPER, DIGITS, SYMBOLS)
    while True:
        password = "".join(secrets.choice("".join(kinds)) for _ in range(length))
        # Starting with a letter and never repeating a character three times also satisfies the pickier sites.
        if (all(any(c in kind for c in password) for kind in kinds) and password[0] in LOWER + UPPER
                and not any(a == b == c for a, b, c in zip(password, password[1:], password[2:]))):
            return password


def _quoted(text):
    if any(ord(c) < 32 for c in text):
        raise VaultError("control characters are not allowed here")
    return '"' + text.replace("\\", "\\\\").replace('"', '\\"') + '"'


class Keychain:
    """The macOS login keychain. Items show up in Keychain Access under "Preflight: <site>"."""

    def set(self, site, email, password):
        # "security -i" reads the command from stdin. Its exit code is always 0, so errors are read from stderr.
        command = (f"add-generic-password -U -s {_quoted(f'{SERVICE}: {site}')} -a {_quoted(email)} "
                   f"-w {_quoted(password)}\n")
        done = subprocess.run(["/usr/bin/security", "-i"], input=command, capture_output=True, text=True, timeout=30)
        if done.stderr.strip():
            raise VaultError(f"the keychain refused to save the password for {site}")
        if self.get(site, email) != password:
            raise VaultError(f"the password for {site} did not come back from the keychain as it was saved")

    def get(self, site, email):
        done = subprocess.run(["/usr/bin/security", "find-generic-password", "-s", f"{SERVICE}: {site}", "-a", email,
                               "-w"], capture_output=True, text=True, timeout=30)
        if done.returncode == NOT_FOUND:
            return None
        if done.returncode:
            raise VaultError("the keychain is locked or refused access")
        return done.stdout.rstrip("\n")

    def delete(self, site, email):
        subprocess.run(["/usr/bin/security", "delete-generic-password", "-s", f"{SERVICE}: {site}", "-a", email],
                       capture_output=True, timeout=30)


class TestVault:
    """A plain file, for the automated tests only: they must never touch a real keychain."""

    def __init__(self, path):
        self.file = JsonFile(path, {})

    def set(self, site, email, password):
        self.file.update(lambda items: items.__setitem__(f"{site}|{email}", password))

    def get(self, site, email):
        return self.file.read().get(f"{site}|{email}")

    def delete(self, site, email):
        self.file.update(lambda items: items.pop(f"{site}|{email}", None))


def system_vault():
    if sys.platform == "darwin" and shutil.which("/usr/bin/security"):
        return Keychain()
    raise VaultError("saving passwords needs the macOS keychain; on this system, sign in to job sites yourself")


class Accounts:
    """Which sites have an account, and with which email. State is "pending" while the
    sign-up is only filled in, "sent" once it has gone out, and "active" when the site has let the user in.
    "guess" is an account the user made before Preflight, tried with the password they use everywhere, and "refused"
    one where that password was wrong: it is not tried again, since that could lock the account."""

    OWN = ("your own password", "for new accounts")   # where the keychain keeps it; no site has a name like that

    def __init__(self, folder, vault):
        self.file = JsonFile(Path(folder) / "accounts.json", {})
        self.vault = vault

    def find(self, site):
        account = self.file.read().get(site)
        if not account:
            return None
        password = self.vault.get(site, account["email"])
        return {**account, "site": site, "password": password, "own": password == self.own()} if password else None

    def own(self):
        """The password the user wants for new accounts, or None for a random one per site."""
        return self.vault.get(*self.OWN)

    def set_own(self, password):
        if not password:
            self.vault.delete(*self.OWN)
        elif len(password) < 8:
            raise VaultError("job sites want at least 8 characters")
        else:
            self.vault.set(*self.OWN, password)

    def guess(self, site, email):
        """An account from before Preflight probably has the user's own password. None if there is no such password."""
        if email and self.own() and site not in self.file.read():
            self.save(site, email, self.own(), state="guess")
        return self.find(site)

    def create(self, site, email):
        """Reuse the site's account if there is one. The password is saved before it is typed anywhere, so a crash
        in the middle of signing up can't lose it."""
        if not email:
            raise VaultError("your profile has no email address")
        found = self.find(site)
        if found:
            return found
        self.save(site, email, self.own() or new_password(), state="pending")
        return self.find(site)

    def save(self, site, email, password, state="active"):
        self.vault.set(site, email, password)
        self.file.update(lambda items: items.__setitem__(
            site, {"email": email, "state": state, "created": date.today().isoformat()}))

    def _mark(self, site, state):
        def change(items):
            if site in items:
                items[site]["state"] = state
        self.file.update(change)

    def sent(self, site):
        if self.file.read().get(site, {}).get("state") == "pending":
            self._mark(site, "sent")

    def refuse(self, site):
        account = self.file.read().get(site)
        if account:
            self.vault.delete(site, account["email"])
            self._mark(site, "refused")

    def refused(self, site):
        return self.file.read().get(site, {}).get("state") == "refused"

    def confirm(self, site):
        self._mark(site, "active")

    def delete(self, site):
        account = self.file.read().get(site)
        if account:
            self.vault.delete(site, account["email"])
            self.file.update(lambda items: items.pop(site, None))

    def list(self):
        return [{"site": site, **account} for site, account in sorted(self.file.read().items())]
