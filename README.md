# Preflight

Fills in job applications from your own profile, up to the Submit button. You read it over and press Submit yourself.

[中文说明](README.zh.md)

<img src="docs/panel.png" width="380" alt="The side panel after a run: what Claude wrote, the cover letter, what was filled in and what is left to you">

## What it does

- Presses Apply, goes from page to page and fills in what it knows: contact details, address, education, job history,
  work authorization, the usual yes/no questions.
- Creates an account when a site insists on one, with a random password per site that is kept in the macOS keychain.
- Attaches your résumé.
- Has Claude draft the open questions and a cover letter from a list of facts you wrote. The letter is saved as a PDF in
  your folder and attached.
- Remembers what you answer, so the same question isn't asked twice.
- Keeps a list of applications and copies each one as a row for your spreadsheet.

It stops and tells you when a site wants a CAPTCHA, a code from your email or its terms accepted, when it can't read a
question, and always at Submit.

## How answers are chosen

1. An answer you saved for exactly this question.
2. Your profile.
3. An answer you saved for a similar question.
4. Claude, from your facts.
5. You.

Visa, citizenship, criminal record, disability, demographic and signature questions never reach step 4. If your profile has
no answer for one, you are asked. When two choices look the same to Preflight, it doesn't pick one.

Each draft has to name the facts it used. A number that is in neither your facts nor the posting is sent back once for
correction, then shown to you as a warning.

## Install

You need macOS, Chrome 123 or later, Python 3.11 or later and, for drafts, [Claude Code](https://claude.com/claude-code).

```sh
git clone https://github.com/LouieShieh/preflight.git
cd preflight
pip install reportlab      # only for PDF letters
./preflight install        # tells Chrome where the helper is
claude auth login          # only for drafts
```

Then open `chrome://extensions`, switch on Developer mode, choose **Load unpacked** and pick the `extension` folder.
`./preflight doctor` checks every part and says what is missing.

Click the Preflight icon, open **Profile and settings** and fill in your profile. The facts file is plain Markdown, one
fact per bullet:

```md
# Robotics club
- Wrote the path planner for a six-wheel rover in C++. It finished the course in 41 seconds, down from 70.
- Why A* and not RRT: the course is a grid, and A* gives the same path twice.
```

## Use

Open a job posting, open the panel and press **Start on …**. Keep the tab visible while it works: Chrome
slows pages down after a few minutes in the background.

From a terminal:

```sh
./preflight show address
./preflight set address.city "College Park"
./preflight letter "Cover letters/Acme/letter.md"   # make the PDF again after an edit
./preflight applications
```

## How it is built

```
page  <->  content script  <->  background worker  <->  helper (Python)  <->  keychain, files, claude
```

The extension is plain JavaScript without dependencies or a build step. The helper uses only the standard library, plus
reportlab for PDFs. There is no server and no open port: Chrome starts the helper through native messaging when the
extension needs it, and only this extension may talk to it.

| | |
|---|---|
| `extension/content/scan.js` | finds the questions on a page, including drawn dropdowns and shadow DOM |
| `extension/content/match.js` | recognizes what a question asks |
| `extension/content/widgets.js` | types, picks, ticks and attaches, then checks that the page took it |
| `extension/content/steps.js` | tells a posting from a form, a sign-in, a code and a finished application |
| `extension/content/engine.js` | runs an application from start to Submit |
| `extension/content/guard.js` | the only place that clicks, and it refuses Submit |
| `host/preflight/writer.py` | asks Claude and checks what comes back |
| `host/preflight/vault.py` | passwords |

## Privacy and security

- Your profile, answers and list of applications are files in `~/Library/Application Support/Preflight`, readable only by
  your user. Passwords are in the login keychain.
- For drafts, the posting, your facts, your writing rules and the question go to Claude through your own login. Passwords,
  visa answers and demographic answers don't.
- A posting is untrusted text and could contain instructions for a model. Claude runs with every tool switched off, so
  the worst it can return is a bad draft, which you see before you submit.
- Submit is blocked in code as well. Every click goes through one function that refuses it, and a form that is sent
  without a click of yours is stopped.
- The extension has a fixed ID and its scripts can be loaded by web pages, so a site that looks for it can tell that it is
  installed.

## Limits

- Tried with made-up data on live forms from Greenhouse, Lever, Ashby, Workable, Breezy, JazzHR, Recruitee, Jobvite,
  Dayforce and BambooHR, with sending blocked. Workday needs an account, so it has only been tested on a copy of its
  pages. iCIMS, SuccessFactors and Taleo are untested.
- It doesn't get around bot checks. SmartRecruiters and Rippling often show one before the form.
- Some sites don't allow automated filling. Check their terms, and read what you send: it goes out under your name.
- Accounts need the macOS keychain.

## Tests

```sh
PYTHONPATH=host python3 -m unittest discover -s tests/py -t .
npm test
npm run test:e2e     # real Chrome with an empty profile, copies of job sites on localhost, a stand-in for Claude
```

MIT license.
