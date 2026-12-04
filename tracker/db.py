"""Local storage. Everything lives in one SQLite file inside the data/ folder.

The data/ folder is listed in .gitignore, so it can never be pushed to GitHub.
"""
from __future__ import annotations

import hashlib
import sqlite3
from pathlib import Path

import pandas as pd

DATA_DIR = Path(__file__).resolve().parent.parent / "data"
DB_PATH = DATA_DIR / "expenses.db"

SCHEMA = """
CREATE TABLE IF NOT EXISTS transactions (
    id          TEXT PRIMARY KEY,   -- fingerprint, so re-importing a file never creates duplicates
    date        TEXT NOT NULL,      -- YYYY-MM-DD
    description TEXT NOT NULL,      -- raw text from the statement
    merchant    TEXT NOT NULL,      -- cleaned-up merchant name
    amount      REAL NOT NULL,      -- positive = money you spent, negative = money in (refunds, income)
    category    TEXT NOT NULL,
    source      TEXT NOT NULL,      -- e.g. "Chase card (pdf)", "Venmo", "Splitwise"
    source_file TEXT,
    fee         REAL DEFAULT 0,     -- extra fees reported separately (Venmo)
    manual      INTEGER DEFAULT 0   -- 1 if you changed the category yourself
);
CREATE TABLE IF NOT EXISTS rules (
    merchant TEXT PRIMARY KEY,      -- "every time I see this merchant..."
    category TEXT NOT NULL          -- "...put it in this category"
);
CREATE TABLE IF NOT EXISTS budget (
    category TEXT PRIMARY KEY,
    monthly  REAL NOT NULL
);
"""


def connect(path: Path | None = None) -> sqlite3.Connection:
    path = path or DB_PATH
    path.parent.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(path)
    con.executescript(SCHEMA)
    return con


def fingerprint(date: str, description: str, amount: float, source: str, n: int) -> str:
    # n = how many times this exact line already appeared in the same file,
    # so two genuine identical coffees on the same day are both kept.
    raw = f"{date}|{description.strip().upper()}|{amount:.2f}|{source}|{n}"
    return hashlib.sha256(raw.encode()).hexdigest()[:24]


def insert_transactions(con: sqlite3.Connection, df: pd.DataFrame) -> int:
    """Insert rows, skipping ones already imported. Returns number of new rows."""
    before = con.total_changes
    con.executemany(
        """INSERT OR IGNORE INTO transactions
           (id, date, description, merchant, amount, category, source, source_file, fee)
           VALUES (?,?,?,?,?,?,?,?,?)""",
        df[["id", "date", "description", "merchant", "amount", "category", "source", "source_file", "fee"]]
        .itertuples(index=False, name=None),
    )
    con.commit()
    return con.total_changes - before


def load_transactions(con: sqlite3.Connection) -> pd.DataFrame:
    df = pd.read_sql_query("SELECT * FROM transactions ORDER BY date DESC", con)
    df["date"] = pd.to_datetime(df["date"])
    return df


def set_category(con: sqlite3.Connection, tx_id: str, category: str) -> None:
    con.execute("UPDATE transactions SET category=?, manual=1 WHERE id=?", (category, tx_id))
    con.commit()


def add_rule(con: sqlite3.Connection, merchant: str, category: str) -> int:
    """Remember a merchant -> category choice and apply it to past rows too."""
    con.execute("INSERT OR REPLACE INTO rules (merchant, category) VALUES (?, ?)", (merchant, category))
    cur = con.execute("UPDATE transactions SET category=? WHERE merchant=?", (category, merchant))
    con.commit()
    return cur.rowcount


def load_rules(con: sqlite3.Connection) -> dict[str, str]:
    return dict(con.execute("SELECT merchant, category FROM rules").fetchall())


def delete_rule(con: sqlite3.Connection, merchant: str) -> None:
    con.execute("DELETE FROM rules WHERE merchant=?", (merchant,))
    con.commit()


def load_budget(con: sqlite3.Connection) -> dict[str, float]:
    return dict(con.execute("SELECT category, monthly FROM budget").fetchall())


def save_budget(con: sqlite3.Connection, budget: dict[str, float]) -> None:
    con.execute("DELETE FROM budget")
    con.executemany("INSERT INTO budget VALUES (?, ?)", budget.items())
    con.commit()


def delete_source_file(con: sqlite3.Connection, source_file: str) -> int:
    cur = con.execute("DELETE FROM transactions WHERE source_file=?", (source_file,))
    con.commit()
    return cur.rowcount


def wipe_everything(con: sqlite3.Connection) -> None:
    con.executescript("DELETE FROM transactions; DELETE FROM rules; DELETE FROM budget;")
    con.commit()
