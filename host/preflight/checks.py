"""Checks on what Claude wrote, done in plain code so they don't depend on the model being careful.

Every answer has to say which of your facts it used. A fact that doesn't exist, a number that appears nowhere in your
facts or the posting, an option the form doesn't offer or a text over the limit is caught here.
"""

import re

NUMBER = re.compile(r"\d[\d,]*(?:\.\d+)?")
PLACEHOLDER = re.compile(r"\[[A-Z][^\]]{0,40}\]|\{\{?\w+\}?\}|\bLorem ipsum\b|\bXXX+\b|\bTBD\b")
CLASS_YEAR = re.compile(r"\b(?:first|second|third|fourth|1st|2nd|3rd|4th)[- ]year\b(?! (?:of|at|in|on|since)\b)|\b(?:freshman|freshmen|sophomores?)\b|"
                        r"\bI(?:'|’)?\s?a?m (?:currently )?an? (?:rising )?(?:junior|senior)\b(?! \w+ (?:engineer|developer))|"
                        r"\bfirst semester\b|\bfirst year (?:at|of|in) (?:college|university|school|UMD|the University)", re.I)
LIMIT = re.compile(r"(?:(?:max(?:imum)?|up to|at most|no more than|under|within|limit(?:ed)?(?: of| to)?)\D{0,12})?"
                   r"(\d[\d,]*)(?:\s*[-–]\s*(\d[\d,]*))?\s*(words?|characters?|chars?)\b", re.I)


def parse_facts(markdown):
    """{"F1": "Led the build of ...", ...}: one fact per bullet or paragraph, with its heading for context."""
    facts, heading, paragraph = {}, "", []

    def close():
        text = " ".join(paragraph).strip()
        paragraph.clear()
        if text:
            facts[f"F{len(facts) + 1}"] = f"{heading}: {text}" if heading else text

    for line in (markdown or "").splitlines():
        stripped = line.strip()
        if stripped.startswith("#"):
            close()
            heading = stripped.lstrip("#").strip()
        elif not stripped or re.fullmatch(r"[-=*_]{3,}", stripped):
            close()
        elif re.match(r"([-*•]|\d+\.)\s+", stripped):
            close()
            paragraph.append(re.sub(r"^([-*•]|\d+\.)\s+", "", stripped))
        else:
            paragraph.append(stripped)
    close()
    return facts


def numbers(text):
    return {match.replace(",", "").rstrip(".") for match in NUMBER.findall(text or "")}


def unsupported_numbers(text, *sources):
    """Numbers in the text that none of the sources contain."""
    known = set().union(*(numbers(source) for source in sources)) if sources else set()
    return sorted(numbers(text) - known)


def limit_of(question, maxlength=None):
    """(words, characters) allowed, read from the question ("150 words max") and the field's own limit."""
    words, characters = None, maxlength if maxlength and maxlength > 0 else None
    for low, high, unit in LIMIT.findall(question or ""):
        amount = int((high or low).replace(",", ""))
        if unit.lower().startswith("word"):
            words = min(words or amount, amount)
        elif amount >= 20:
            characters = min(characters or amount, amount)
    return words, characters


def class_year(text, question=""):
    """The words that give away the candidate's class year, unless the question is about it."""
    found = CLASS_YEAR.search(text or "")
    asked = re.search(r"\b(?:class|academic|school|college|current) (?:year|standing|level)\b|\bwhat year\b|\byear (?:in|of) (?:school|college|study)\b", question or "", re.I)
    return found[0] if found and not asked else ""


def problems(text, facts_used, facts, sources, question="", maxlength=None, options=()):
    """Everything wrong with one answer, as sentences that can be sent back to Claude or shown to the user."""
    found = []
    if options:
        if text not in options:
            found.append(f"“{text}” is not one of the options")
        return found
    made_up = [f for f in facts_used if f not in facts]
    if made_up:
        found.append(f"cites facts that don't exist: {', '.join(made_up)}")
    unknown = unsupported_numbers(text, question, *facts.values(), *sources)
    if unknown:
        found.append(f"numbers that are not in your facts or the posting: {', '.join(unknown)}")
    words, characters = limit_of(question, maxlength)
    if words and len(text.split()) > words:
        found.append(f"{len(text.split())} words, the limit is {words}")
    if characters and len(text) > characters:
        found.append(f"{len(text)} characters, the limit is {characters}")
    if PLACEHOLDER.search(text):
        found.append(f"a placeholder was left in: {PLACEHOLDER.search(text)[0]}")
    return found
