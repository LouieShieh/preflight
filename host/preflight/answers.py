"""Answers you have already given, found again when another form asks the same thing in other words."""

import re
import uuid
from datetime import date
from pathlib import Path

from .store import JsonFile

FILLER = {"a", "an", "the", "of", "to", "in", "at", "for", "on", "or", "and", "is", "are", "be", "do", "does", "did",
          "you", "your", "please", "this", "that", "with", "will", "would", "have", "has", "our", "us", "we", "if",
          "any", "what", "which", "how", "i", "my", "as", "it", "role", "position", "job", "internship", "company",
          "required", "optional", "select", "enter", "provide", "indicate", "describe", "tell", "about"}
# Words that turn a question around. Two questions only match if they agree on every one of these.
CRITICAL = {"not", "without", "no", "never", "future", "current", "currently", "previously", "former", "start", "end",
            "authorized", "sponsorship", "citizen", "clearance", "before", "after", "minimum", "maximum", "least",
            "most", "other", "under", "over", "except", "unless", "father", "mother"}
MATCH = 0.8


def key(question, company=""):
    """Lowercase words without punctuation; the company's own name becomes "company"."""
    text = question.lower()
    if company:
        text = re.sub(r"\b" + re.escape(company.lower()) + r"\b(['’]s)?", " company ", text)
    text = re.sub(r"\((required|optional)\)|[*✱]", " ", text)
    return re.sub(r"[^\w+#]+", " ", text).strip()


def words(text):
    return {re.sub(r"(ies|s)$", lambda m: "y" if m[0] == "ies" else "", word) if len(word) > 3 else word
            for word in text.split()} - FILLER


def similarity(a, b):
    """0 to 1. Zero when one question has a word such as "without" or a number that the other lacks."""
    if a == b:
        return 1.0
    left, right = set(a.split()), set(b.split())
    if (left ^ right) & CRITICAL or {w for w in left ^ right if w.isdigit()}:
        return 0.0
    left, right = words(a), words(b)
    return len(left & right) / len(left | right) if left and right else 0.0


class AnswerBank:
    def __init__(self, folder):
        self.file = JsonFile(Path(folder) / "answers.json", [])

    def list(self):
        return self.file.read()

    def find(self, question, company="", options=()):
        """The best saved answer, or None. For a choice question the answer must be one of its options."""
        wanted, best, best_score = key(question, company), None, 0
        for item in self.file.read():
            if item.get("company") and item["company"].lower() != company.lower():
                continue  # "Why Acme?" is no answer to "Why Initech?"
            if options and item["answer"].strip().lower() not in {o.strip().lower() for o in options}:
                continue
            score = similarity(wanted, item["key"])
            if score > best_score:
                best, best_score = item, score
        return {**best, "score": round(best_score, 2)} if best_score >= MATCH else None

    def save(self, question, answer, company=""):
        """Remember an answer; the same question (for the same company) is overwritten."""
        wanted = key(question, company)
        # A free-text answer that names the company only fits that company.
        only_here = company if company and re.search(re.escape(company), answer, re.I) else ""
        item = {"id": uuid.uuid4().hex[:12], "question": question.strip(), "key": wanted, "answer": answer,
                "company": only_here, "saved": date.today().isoformat()}

        def change(items):
            for index, old in enumerate(items):
                if old["key"] == wanted and old.get("company", "") == only_here:
                    item["id"] = old["id"]
                    items[index] = item
                    return
            items.append(item)
        self.file.update(change)
        return item

    def delete(self, identifier):
        def change(items):
            items[:] = [item for item in items if item["id"] != identifier]
        self.file.update(change)
