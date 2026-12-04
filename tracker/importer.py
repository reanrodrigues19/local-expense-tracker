"""Glue: read a file, clean merchant names, categorize, and save."""
from __future__ import annotations

import sqlite3

import pandas as pd

from . import db, parsers
from .categorize import categorize, clean_merchant


def read_file(filename: str, data: bytes, kind: str, *, account_type: str = "auto",
              your_name: str = "", flip_sign: bool | None = None) -> pd.DataFrame:
    if kind == "pdf":
        return parsers.parse_pdf(data, account_type=account_type)
    if kind == "venmo":
        return parsers.parse_venmo(data, your_name)
    if kind == "splitwise":
        return parsers.parse_splitwise(data, your_name)
    return parsers.parse_bank_csv(data, flip_sign=flip_sign)


def prepare(raw: pd.DataFrame, source: str, filename: str, rules: dict[str, str]) -> pd.DataFrame:
    df = raw.copy()
    if df.empty:
        return df.assign(id=[], merchant=[], category=[], source=[], source_file=[])
    df["merchant"] = df["description"].map(clean_merchant)
    df["category"] = [categorize(m, d, rules) for m, d in zip(df["merchant"], df["description"])]
    # Venmo and Splitwise rows that no keyword caught are money shared with friends.
    if source in ("Venmo", "Splitwise"):
        df.loc[df["category"] == "Uncategorized", "category"] = "Shared with Friends"
    df["source"] = source
    df["source_file"] = filename
    occ = parsers.add_occurrence_index(df)
    df["id"] = [db.fingerprint(d, s, a, source, n) for d, s, a, n in zip(df["date"], df["description"], df["amount"], occ)]
    return df


def import_file(con: sqlite3.Connection, filename: str, data: bytes, source: str, kind: str, **opts) -> tuple[int, int]:
    """Returns (rows found in file, rows that were new)."""
    raw = read_file(filename, data, kind, **opts)
    df = prepare(raw, source, filename, db.load_rules(con))
    return len(df), (db.insert_transactions(con, df) if len(df) else 0)
