"""The preflight command: install, check that everything works, and edit the profile from a terminal."""

import argparse
import importlib.util
import json
import sys
from pathlib import Path

from . import install, letters, profile
from .service import Service, ServiceError


def cmd_install(args, service):
    pointer = install.install(args.browser)
    print(f"Helper registered: {pointer}")
    print("\nOne step is left, in the browser:")
    print("  1. Open chrome://extensions and switch on Developer mode (top right).")
    print(f"  2. Click \"Load unpacked\" and choose {install.EXTENSION}")
    print("\nThen run `preflight doctor`.")


def cmd_uninstall(args, service):
    for path in install.uninstall(args.browser) or ["nothing to remove"]:
        print(path)
    print(f"Your data is still in {service.folder}")


def cmd_doctor(args, service):
    """Check each part and say what to do about the ones that don't work."""
    me, ok = service.profile, True

    def line(good, text, fix=""):
        nonlocal ok
        ok &= bool(good)
        print(f"{'✓' if good else '✗'} {text}" + (f"\n    {fix}" if fix and not good else ""))

    pointer = install.hosts_folder(args.browser) / f"{install.NAME}.json"
    line(pointer.exists(), "helper registered with the browser", "run: preflight install")
    blank = profile.missing(me)
    line(not blank, "profile has the basics", f"still blank: {', '.join(blank)}")
    for name, label in (("resume", "résumé"), ("facts", "facts file"), ("cover_letters", "cover letter folder")):
        path = service._document(name)
        line(path and path.exists(), f"{label}{f': {path}' if path else ''}",
             f"not found; run: preflight set documents.{name} PATH")
    line(importlib.util.find_spec("reportlab"), "can write PDF letters", "run: pip install reportlab")
    status = service.do_claude_status()
    line(status["installed"], "Claude Code installed", "see https://claude.com/claude-code")
    if status["installed"]:
        line(status["signed_in"], "Claude Code signed in", "run: claude auth login")
    try:
        print(f"  {len(service.accounts.list())} saved accounts, {len(service.answers.list())} saved answers")
    except Exception as error:
        line(False, f"keychain: {error}")
    return 0 if ok else 1


def cmd_show(args, service):
    value = profile.get(service.profile, args.path) if args.path else service.profile
    print(value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, indent=2))


def cmd_set(args, service):
    value = service.handle("profile.set", {"path": args.path, "value": args.value})
    print(f"{args.path} = {json.dumps(value, ensure_ascii=False)}")


def cmd_letter(args, service):
    source = Path(args.file)
    letter, title, _ = letters.from_markdown(source.read_text(encoding="utf-8"))
    target = source.with_suffix(".pdf")
    letters.render(target, letter, title, service.profile)
    print(f"saved: {target}")


def cmd_applications(args, service):
    for item in service.do_application_list():
        print(f"{item['updated']}  {item['state']:9}  {item.get('company', '')[:26]:26}  {item.get('title', '')[:60]}")


def main(argv=None):
    parser = argparse.ArgumentParser(prog="preflight", description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    for name, text in (("install", "register the helper with your browser"), ("uninstall", "undo install"),
                       ("doctor", "check that every part works")):
        command = commands.add_parser(name, help=text)
        command.add_argument("--browser", choices=sorted(install.MAC), default="chrome")
    command = commands.add_parser("show", help="print the profile or one value")
    command.add_argument("path", nargs="?")
    command = commands.add_parser("set", help='change one value, e.g. preflight set address.city "College Park"')
    command.add_argument("path")
    command.add_argument("value")
    command = commands.add_parser("letter", help="render an edited cover letter (.md) to PDF again")
    command.add_argument("file")
    commands.add_parser("applications", help="list the applications Preflight worked on")
    args = parser.parse_args(argv)
    try:
        return globals()[f"cmd_{args.command}"](args, Service())
    except (ServiceError, letters.LetterError, OSError) as error:
        print(f"error: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
