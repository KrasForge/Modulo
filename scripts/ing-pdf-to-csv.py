#!/usr/bin/env python3
"""Convert an ING (Germany) "Umsatzanzeige" PDF to a CSV that Modulo's statement import reads.

Usage: ing-pdf-to-csv.py statement.pdf > statement.csv     (needs pdftotext)

Prefer ING's own CSV export when you can: it also has balances. This stops with an error when the number
of transactions differs from the count printed in the PDF. Nothing is uploaded or stored.
"""
import csv, re, subprocess, sys

DAY = r"\d{2}\.\d{2}\.\d{4}"
HEAD = re.compile(rf"({DAY})\s+(.*?)\s+([+-]?[\d.]+,\d\d) €$")
SECOND = re.compile(rf"({DAY})(?:\s+(.*))?$")
NOISE = re.compile(r"^(© ING|Dieser Wert wurde|Seite \d+/)|^\d\d\.\d{3}/\d+/\d+/\d+$")


def parse(text):
    count = re.search(rf"{DAY} bis {DAY}.*?(\d+)\s*$", text, re.M)
    if not count:
        sys.exit("This is not an ING Umsatzanzeige: no period and transaction count found.")
    rows, current = [], None
    for page in text.split("\f"):
        body = False
        for line in map(str.strip, page.split("\n")):
            if line == "Notiz":  # last line of the table header on every page
                body = True
                continue
            if not body or not line or NOISE.search(line):
                continue
            if head := HEAD.match(line):
                current = {"date": head[1], "party": head[2], "amount": head[3], "value": "", "type": None, "purpose": []}
                rows.append(current)
            elif current and current["type"] is None and (second := SECOND.match(line)):
                current["value"], current["type"] = second[1], (second[2] or "").strip()
            elif current:
                current["purpose"].append(line)
    if len(rows) != int(count[1]):
        sys.exit(f"Read {len(rows)} transactions, but the PDF lists {count[1]}. Nothing was written.")
    return rows


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    text = subprocess.run(["pdftotext", "-layout", "--", sys.argv[1], "-"], check=True, capture_output=True, text=True).stdout
    rows = parse(text)
    out = csv.writer(sys.stdout, delimiter=";")
    out.writerow(["Buchung", "Wertstellungsdatum", "Auftraggeber/Empfänger", "Buchungstext", "Verwendungszweck", "Betrag", "Währung"])
    for row in rows:
        purpose = re.sub(r"\s+", " ", " ".join(row["purpose"]))
        out.writerow([row["date"], row["value"], row["party"], row["type"], purpose, row["amount"], "EUR"])
    print(f"{len(rows)} transactions, as listed in the PDF", file=sys.stderr)


if __name__ == "__main__":
    main()
