"""Read statement files into one common table.

Every parser returns a DataFrame with these columns:
    date (YYYY-MM-DD), description, amount, fee
where amount > 0 means money you spent and amount < 0 means money coming in.

Supported:
  * PDF bank and credit card statements (generic text reader, works for most banks)
  * Bank / card CSV exports (looks for Date, Description and Amount style columns)
  * Venmo statement CSV
  * Splitwise export CSV
All reading happens on your computer. Nothing is uploaded anywhere.
"""
from __future__ import annotations

import io
import re
from collections import Counter
from datetime import date, datetime

import pandas as pd

COLUMNS = ["date", "description", "amount", "fee"]

# ---------------------------------------------------------------- helpers

_AMOUNT = r"\(?-?\$?\s?\d{1,3}(?:,\d{3})*\.\d{2}\)?(?:\s?(?:CR|DR|-))?"
_AMOUNT_RE = re.compile(_AMOUNT)
_MONTHS = "JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC"

# A transaction line starts with a date: 01/15, 01/15/26, 01/15/2026, 2026-01-15 or Jan 15
_LINE_RE = re.compile(
    rf"^\s*(?P<date>\d{{1,2}}/\d{{1,2}}(?:/\d{{2,4}})?|\d{{4}}-\d{{2}}-\d{{2}}|(?:{_MONTHS})[A-Z]*\.?\s+\d{{1,2}}(?:,?\s+\d{{4}})?)"
    rf"(?:\s+(?:\d{{1,2}}/\d{{1,2}}(?:/\d{{2,4}})?))?"   # optional second "post date" column
    rf"\s+(?P<rest>.+)$",
    re.IGNORECASE,
)

# Words that mean money came IN on a bank statement.
_CREDIT_WORDS = re.compile(
    r"DEPOSIT|PAYROLL|DIRECT DEP|REFUND|RETURN|REVERSAL|INTEREST PAID|CASHBACK|CASH BACK|"
    r"TRANSFER FROM|ZELLE FROM|VENMO CASHOUT|CREDIT(?! CARD)|PAYMENT THANK YOU|PAYMENT RECEIVED|AUTOPAY PAYMENT",
    re.IGNORECASE,
)
# Lines that look like transactions but are summary rows.
_SKIP_WORDS = re.compile(
    r"BALANCE|TOTAL|PREVIOUS|NEW BALANCE|MINIMUM PAYMENT|PAYMENT DUE|CREDIT LIMIT|AVAILABLE|STATEMENT|PAGE \d|"
    r"BEGINNING|ENDING|SUMMARY|ANNUAL PERCENTAGE",
    re.IGNORECASE,
)


def parse_amount(text: str) -> float | None:
    """'$1,234.56' -> 1234.56, '(12.00)' -> -12.00, '12.00 CR' -> -12.00, '- $25.00' -> -25.00"""
    if text is None or (isinstance(text, float) and pd.isna(text)):
        return None
    s = str(text).strip().upper()
    if not s:
        return None
    negative = s.startswith("-") or s.startswith("(") or s.endswith("CR") or s.endswith("-") or s.startswith("- ")
    digits = re.sub(r"[^\d.]", "", s)
    if not digits or digits.count(".") > 1:
        return None
    try:
        value = float(digits)
    except ValueError:
        return None
    return -value if negative else value


def _parse_date(text: str, default_year: int | None) -> date | None:
    t = text.strip().replace(".", "").replace(",", "")
    for fmt in ("%m/%d/%Y", "%m/%d/%y", "%Y-%m-%d", "%b %d %Y", "%B %d %Y"):
        try:
            return datetime.strptime(t, fmt).date()
        except ValueError:
            pass
    year = default_year or date.today().year
    for fmt in ("%m/%d", "%b %d", "%B %d"):
        try:
            return datetime.strptime(f"{t} {year}", f"{fmt} %Y").date()
        except ValueError:
            pass
    return None


def _statement_end(text: str) -> date | None:
    """Find the statement closing date so we know which year 'MM/DD' dates belong to."""
    candidates = []
    for m in re.finditer(r"(\d{1,2}/\d{1,2}/\d{2,4})", text):
        d = _parse_date(m.group(1), None)
        if d and 2000 <= d.year <= 2100:
            candidates.append(d)
    for m in re.finditer(rf"((?:{_MONTHS})[A-Z]*\.?\s+\d{{1,2}},?\s+\d{{4}})", text, re.IGNORECASE):
        d = _parse_date(m.group(1), None)
        if d:
            candidates.append(d)
    return max(candidates) if candidates else None


# ---------------------------------------------------------------- PDF

def parse_pdf(file_bytes: bytes, account_type: str = "auto") -> pd.DataFrame:
    """Read a PDF statement.

    account_type: "credit card", "bank" or "auto".
      Credit card: purchases are positive, payments/credits are negative.
      Bank: we look at the words on the line (deposit, refund, payroll...) and at
      +/- signs to decide if money went in or out.
    """
    import pdfplumber  # imported here so the rest of the app loads fast

    with pdfplumber.open(io.BytesIO(file_bytes)) as pdf:
        text = "\n".join((page.extract_text() or "") for page in pdf.pages)

    if account_type == "auto":
        # Only card statements show a credit limit or a minimum payment.
        account_type = "credit card" if re.search(r"CREDIT LIMIT|MINIMUM PAYMENT|CARDMEMBER|CARD MEMBER SINCE", text, re.I) else "bank"

    end = _statement_end(text)
    rows = []
    for line in text.splitlines():
        m = _LINE_RE.match(line)
        if not m:
            continue
        rest = m.group("rest")
        amounts = list(_AMOUNT_RE.finditer(rest))
        if not amounts:
            continue
        # Description = text before the first amount. If there are 2+ amounts on a
        # bank line, the last one is usually the running balance, so we use the first.
        desc = rest[: amounts[0].start()].strip(" .$+")
        if len(desc) < 2 or _SKIP_WORDS.search(desc):
            continue
        raw = amounts[0].group(0)
        amt = parse_amount(raw)
        if amt is None:
            continue
        d = _parse_date(m.group("date"), end.year if end else None)
        if d is None:
            continue
        # Statement spans Dec -> Jan: a December date on a January statement is last year.
        if end and d > end and (d - end).days > 31:
            d = d.replace(year=d.year - 1)

        explicit_sign = raw.strip().startswith(("-", "(")) or raw.strip().upper().endswith(("CR", "-"))
        if rest[max(0, amounts[0].start() - 2): amounts[0].start()].strip().endswith("+"):
            amt, explicit_sign = -abs(amt), True  # "+1,200.00" on a bank statement = money in
        if account_type == "credit card":
            spent = amt  # card statements: positive = charge, negative/CR = payment or refund
        else:
            if explicit_sign:
                spent = amt
            elif _CREDIT_WORDS.search(desc):
                spent = -abs(amt)
            else:
                spent = abs(amt)
        rows.append({"date": d.isoformat(), "description": re.sub(r"\s{2,}", " ", desc), "amount": round(spent, 2), "fee": 0.0})
    return pd.DataFrame(rows, columns=COLUMNS)


# ---------------------------------------------------------------- Venmo

def _read_csv_from_header(file_bytes: bytes, must_have: str) -> pd.DataFrame | None:
    """Some exports (Venmo) have a few junk lines before the real header row."""
    text = file_bytes.decode("utf-8-sig", errors="replace")
    lines = text.splitlines()
    for i, line in enumerate(lines[:30]):
        if must_have.lower() in line.lower():
            return pd.read_csv(io.StringIO("\n".join(lines[i:])), dtype=str)
    return None


def parse_venmo(file_bytes: bytes, your_name: str = "") -> pd.DataFrame:
    df = _read_csv_from_header(file_bytes, "Datetime")
    if df is None:
        raise ValueError("This does not look like a Venmo statement CSV (no 'Datetime' column).")
    df.columns = [c.strip() for c in df.columns]
    df = df[df["Datetime"].notna() & df.get("ID", df["Datetime"]).notna()]
    if "Status" in df:
        df = df[df["Status"].fillna("").str.contains("Complete|Issued", case=False)]
    if "Type" in df:
        # Transfers to your bank are not spending.
        df = df[~df["Type"].fillna("").str.contains("Transfer", case=False)]
    rows = []
    for _, r in df.iterrows():
        amt = parse_amount(r.get("Amount (total)"))
        if amt is None:
            continue
        note = str(r.get("Note") or "").strip()
        other = r.get("To") if amt < 0 else r.get("From")
        desc = f"Venmo {'to' if amt < 0 else 'from'} {other or 'someone'}: {note}".strip(": ")
        fee = abs(parse_amount(r.get("Amount (fee)")) or 0.0)
        d = pd.to_datetime(r["Datetime"], errors="coerce")
        if pd.isna(d):
            continue
        # Venmo: "- $25" means you paid. Flip so spending is positive.
        rows.append({"date": d.date().isoformat(), "description": desc, "amount": round(-amt, 2), "fee": fee})
    return pd.DataFrame(rows, columns=COLUMNS)


# ---------------------------------------------------------------- Splitwise

def parse_splitwise(file_bytes: bytes, your_name: str) -> pd.DataFrame:
    """Splitwise export: Date, Description, Category, Cost, Currency, <one column per person>.

    Each person column is that person's net for the expense (positive = they are owed).
    To avoid double counting with your card statements we keep only expenses that
    SOMEONE ELSE paid (your column is negative). Those never show up on your cards,
    so they are real extra spending. Your share = minus your column.
    If you paid, the full amount is already on your card statement.
    """
    df = pd.read_csv(io.BytesIO(file_bytes), dtype=str)
    df.columns = [c.strip() for c in df.columns]
    person_cols = [c for c in df.columns if c not in ("Date", "Description", "Category", "Cost", "Currency")]
    if not person_cols:
        raise ValueError("No people columns found in this Splitwise export.")
    col = _match_name(your_name, person_cols)
    if col is None:
        raise ValueError(f"Could not find your name. Columns in this file: {', '.join(person_cols)}")
    rows = []
    for _, r in df.iterrows():
        if str(r.get("Category", "")).strip().lower() == "payment":
            continue  # settle-ups between friends, not spending
        d = pd.to_datetime(r.get("Date"), errors="coerce")
        net = parse_amount(r.get(col))
        if pd.isna(d) or net is None or net >= 0:
            continue
        rows.append({
            "date": d.date().isoformat(),
            "description": f"Splitwise: {r.get('Description', '').strip()} ({r.get('Category', '').strip()})",
            "amount": round(-net, 2),
            "fee": 0.0,
        })
    return pd.DataFrame(rows, columns=COLUMNS)


def splitwise_people(file_bytes: bytes) -> list[str]:
    df = pd.read_csv(io.BytesIO(file_bytes), dtype=str, nrows=1)
    return [c.strip() for c in df.columns if c.strip() not in ("Date", "Description", "Category", "Cost", "Currency")]


def _match_name(name: str, options: list[str]) -> str | None:
    name = (name or "").strip().lower()
    for o in options:
        if o.lower() == name:
            return o
    for o in options:
        if name and (name in o.lower() or o.lower().split()[0] == name.split()[0]):
            return o
    return options[0] if len(options) == 1 else None


# ---------------------------------------------------------------- generic bank CSV

def parse_bank_csv(file_bytes: bytes, flip_sign: bool | None = None) -> pd.DataFrame:
    """Most banks let you download CSV. We guess which columns are which.

    flip_sign: banks disagree on whether purchases are + or -. None = guess
    (if most rows are negative, purchases are probably negative).
    """
    df = pd.read_csv(io.BytesIO(file_bytes), dtype=str)
    cols = {c.lower().strip(): c for c in df.columns}

    def pick(*names):
        for n in names:
            for low, orig in cols.items():
                if n in low:
                    return orig
        return None

    c_date = pick("transaction date", "trans date", "posting date", "post date", "date")
    c_desc = pick("description", "merchant", "payee", "name", "memo")
    c_amt = pick("amount")
    c_debit = pick("debit", "withdrawal")
    c_credit = pick("credit", "deposit")
    if not c_date or not c_desc or not (c_amt or c_debit):
        raise ValueError("Could not find Date, Description and Amount columns in this CSV.")

    out = pd.DataFrame({
        "date": pd.to_datetime(df[c_date], errors="coerce"),
        "description": df[c_desc].fillna("").str.strip(),
    })
    if c_amt:
        out["amount"] = df[c_amt].map(parse_amount)
        if flip_sign is None:
            vals = out["amount"].dropna()
            flip_sign = bool(len(vals)) and (vals < 0).mean() > 0.5
        if flip_sign:
            out["amount"] = -out["amount"]
    else:
        debit = df[c_debit].map(parse_amount).fillna(0).abs()
        credit = df[c_credit].map(parse_amount).fillna(0).abs() if c_credit else 0
        out["amount"] = debit - credit
    out = out.dropna(subset=["date", "amount"])
    out["date"] = out["date"].dt.date.astype(str)
    out["fee"] = 0.0
    out["amount"] = out["amount"].round(2)
    return out[COLUMNS].reset_index(drop=True)


# ---------------------------------------------------------------- sniffing

def detect_kind(filename: str, file_bytes: bytes) -> str:
    """Guess what kind of file this is: 'pdf', 'venmo', 'splitwise' or 'bank_csv'."""
    if filename.lower().endswith(".pdf") or file_bytes[:4] == b"%PDF":
        return "pdf"
    head = file_bytes[:4000].decode("utf-8-sig", errors="replace")
    if "Datetime" in head and ("Amount (total)" in head or "Venmo" in head):
        return "venmo"
    first = head.splitlines()[0] if head else ""
    if first.startswith("Date,Description,Category,Cost,Currency"):
        return "splitwise"
    return "bank_csv"


def add_occurrence_index(df: pd.DataFrame) -> pd.Series:
    """For duplicate-proof ids: count repeats of identical rows within one file."""
    seen: Counter = Counter()
    out = []
    for r in df.itertuples(index=False):
        key = (r.date, r.description, r.amount)
        out.append(seen[key])
        seen[key] += 1
    return pd.Series(out, index=df.index)
