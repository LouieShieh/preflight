"""Saves cover letters as Markdown plus a one-page PDF, one folder per company."""

import re
from datetime import date
from pathlib import Path
from xml.sax.saxutils import escape

FONTS = Path("/System/Library/Fonts/Supplemental")  # Times New Roman on macOS; elsewhere the built-in Times is used
SIZES = ((11.3, 14.2), (11.0, 13.8), (10.8, 13.4), (10.6, 13.1), (10.3, 12.6))  # (font size, line height)


class LetterError(Exception):
    pass


def file_name(text):
    """Safe on every file system, still readable: "A/B Testing, Inc." -> "A B Testing, Inc"."""
    text = re.sub(r"[\x00-\x1f<>:\"/\\|?*]+", " ", text or "")
    return re.sub(r"\s+", " ", text).strip(" .")[:80] or "Unknown"


def curly(text):
    """Straight quotes to typographic ones."""
    text = re.sub(r'(^|[\s(\[—])"', "\\1\u201c", text).replace('"', "\u201d")
    text = re.sub(r"(^|[\s(\[])'(?=\w)", "\\1\u2018", text)
    return text.replace("'", "\u2019")


def full_name(profile):
    name = profile.get("name", {})
    first, preferred = name.get("first", ""), name.get("preferred", "")
    first = f"{first} ({preferred})" if preferred and preferred != first else first
    return " ".join(part for part in (first, name.get("last", "")) if part)


def contact_line(profile):
    """[(text, link or None)] for the header."""
    address, contact, links = (profile.get(part, {}) for part in ("address", "contact", "links"))
    place = ", ".join(part for part in (address.get("city"), STATES.get(address.get("state"), address.get("state")))
                      if part)
    phone = contact.get("phone", "")
    short = lambda url: re.sub(r"^https?://(www\.)?|/$", "", url)
    full = lambda url: url if url.startswith("http") else f"https://{url}"
    items = [(place, None), (phone, f"tel:{re.sub(r'[^+0-9]', '', phone)}"),
             (contact.get("email", ""), f"mailto:{contact.get('email', '')}")]
    items += [(short(links[key]), full(links[key])) for key in ("linkedin", "github", "website") if links.get(key)]
    return [(text, link) for text, link in items if text]


STATES = {"Maryland": "MD", "California": "CA", "New York": "NY", "Texas": "TX", "Virginia": "VA", "Washington": "WA",
          "Massachusetts": "MA", "Pennsylvania": "PA", "Illinois": "IL", "New Jersey": "NJ", "Georgia": "GA",
          "North Carolina": "NC", "Florida": "FL", "Michigan": "MI", "Ohio": "OH", "Colorado": "CO", "Oregon": "OR"}


def markdown(letter, title, name):
    head = [f"TO: {letter['recipient']}", f"RE: {title}", "", letter["greeting"], ""]
    return "\n".join(head) + "\n" + "\n\n".join(letter["paragraphs"]) + f"\n\nBest,\n{name}\n"


def from_markdown(text):
    """The letter, title and name back from an edited .md file."""
    lines = text.strip().splitlines()
    if len(lines) < 5 or not lines[0].startswith("TO:") or not lines[1].startswith("RE:"):
        raise LetterError("the letter must start with a TO: line and a RE: line")
    blocks = [block.strip() for block in "\n".join(lines[2:]).strip().split("\n\n") if block.strip()]
    letter = {"recipient": lines[0][3:].strip(), "greeting": blocks[0],
              "paragraphs": [block.replace("\n", " ") for block in blocks[1:-1]]}
    return letter, lines[1][3:].strip(), blocks[-1].splitlines()[-1]


def _fonts():
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont
    regular, bold = FONTS / "Times New Roman.ttf", FONTS / "Times New Roman Bold.ttf"
    if not (regular.exists() and bold.exists()):
        return "Times-Roman", "Times-Bold"
    pdfmetrics.registerFont(TTFont("TNR", str(regular)))
    pdfmetrics.registerFont(TTFont("TNR-Bold", str(bold)))
    return "TNR", "TNR-Bold"


def _draw(path, letter, title, profile, day, size, leading):
    """Draw the letter at one size. Returns True if everything fitted on the page."""
    from reportlab.lib.enums import TA_JUSTIFY
    from reportlab.lib.pagesizes import letter as paper
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.pdfbase.pdfmetrics import stringWidth
    from reportlab.pdfgen import canvas
    from reportlab.platypus import Frame, Paragraph

    regular, bold = _fonts()
    width, height = paper
    margin, name, top = 0.9 * 72, full_name(profile), height - 0.72 * 72
    page = canvas.Canvas(str(path), pagesize=paper, pageCompression=1, invariant=1)
    page.setTitle(f"{name} – Cover Letter – {letter['recipient'].split(',')[0]}")
    page.setAuthor(name)
    page.setFont(bold, 22)
    page.drawCentredString(width / 2, top, name.upper())

    items, gap, small, y = contact_line(profile), " | ", 10.5, top - 18
    total = sum(stringWidth(text, regular, small) for text, _ in items) + stringWidth(gap, regular, small) * (len(items) - 1)
    small = min(small, small * (width - 2 * margin) / total) if total else small
    x = (width - min(total, width - 2 * margin)) / 2
    page.setFont(regular, small)
    for index, (text, link) in enumerate(items):
        end = x + stringWidth(text, regular, small)
        page.drawString(x, y, text)
        if link:
            page.linkURL(link, (x, y - 2, end, y + small), relative=0)
        x = end
        if index < len(items) - 1:
            page.drawString(x, y, gap)
            x += stringWidth(gap, regular, small)
    page.setLineWidth(0.6)
    page.line(margin, y - 9, width - margin, y - 9)

    left = ParagraphStyle("left", fontName=regular, fontSize=size, leading=leading, spaceAfter=leading * 0.62)
    body = ParagraphStyle("body", parent=left, alignment=TA_JUSTIFY)
    sign = ParagraphStyle("sign", parent=left, spaceAfter=2)
    text = lambda value: escape(curly(value))
    story = [Paragraph(f"{day:%B} {day.day}, {day.year}", left),
             Paragraph(f"{text(letter['recipient'])}<br/>Re: {text(title)}", left), Paragraph(text(letter["greeting"]), left)]
    story += [Paragraph(text(paragraph), body) for paragraph in letter["paragraphs"]]
    story += [Paragraph("Best,", sign), Paragraph(text(name), sign)]
    frame = Frame(margin, 0.7 * 72, width - 2 * margin, y - 22 - 0.7 * 72, 0, 0, 0, 0)
    frame.addFromList(story, page)
    page.save()
    return not story


def render(path, letter, title, profile, day=None):
    """Write the PDF, shrinking the text a little if needed. Refuses to spill onto a second page."""
    try:
        import reportlab  # noqa: F401
    except ImportError:
        raise LetterError("PDF letters need the reportlab package: pip install reportlab") from None
    for size, leading in SIZES:
        if _draw(path, letter, title, profile, day or date.today(), size, leading):
            return size
    Path(path).unlink(missing_ok=True)
    raise LetterError("the letter is too long for one page")


def save(folder, job, letter, profile, replace=None, day=None):
    """Save <folder>/<Company>/<Name>_Cover_Letter_<Company>.pdf and .md, and return the PDF's path.

    An existing letter is never overwritten: a second role at the same company gets a "_2". replace is the PDF of an
    earlier draft of this same letter, which is overwritten.
    """
    name = profile.get("name", {})
    company = file_name(job.get("company") or "Unknown company")
    stem = re.sub(r"\s+", "_", file_name(f"{name.get('first', '')} {name.get('last', '')} Cover Letter {company}"))
    home = Path(folder).expanduser() / company
    home.mkdir(parents=True, exist_ok=True)
    if replace and Path(replace).parent == home:
        pdf = Path(replace)
    else:
        number, pdf = 1, home / f"{stem}.pdf"
        while pdf.exists() or pdf.with_suffix(".md").exists():
            number += 1
            pdf = home / f"{stem}_{number}.pdf"
    title = ", ".join(part for part in (job.get("title"), job.get("location")) if part) or "Your open position"
    draft = pdf.with_name(f".{pdf.name}.new")
    render(draft, letter, title, profile, day)
    draft.replace(pdf)
    pdf.with_suffix(".md").write_text(markdown(letter, title, full_name(profile)), encoding="utf-8")
    return pdf
