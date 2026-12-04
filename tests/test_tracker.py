"""Run with:  python -m pytest -q
Uses only the FAKE files in sample-data/."""
from pathlib import Path

import pytest

from tracker import db, insights, parsers
from tracker.categorize import categorize, clean_merchant
from tracker.importer import import_file

ROOT = Path(__file__).resolve().parent.parent
SAMPLES = ROOT / "sample-data"


@pytest.fixture()
def con(tmp_path):
    return db.connect(tmp_path / "test.db")


@pytest.fixture()
def loaded(con):
    for f in sorted((SAMPLES / "pdf").glob("*.pdf")):
        import_file(con, f.name, f.read_bytes(), "Visa" if "credit" in f.name else "Checking", "pdf")
    import_file(con, "venmo.csv", (SAMPLES / "venmo-sample.csv").read_bytes(), "Venmo", "venmo")
    import_file(con, "sw.csv", (SAMPLES / "splitwise-sample.csv").read_bytes(), "Splitwise", "splitwise", your_name="Sample User")
    return db.load_transactions(con)


def test_parse_amount():
    assert parsers.parse_amount("$1,234.56") == 1234.56
    assert parsers.parse_amount("(12.00)") == -12.0
    assert parsers.parse_amount("12.00 CR") == -12.0
    assert parsers.parse_amount("- $25.00") == -25.0
    assert parsers.parse_amount("") is None


def test_clean_merchant_and_categories():
    assert clean_merchant("SQ *BLUE BOTTLE COFFEE SAN FRANCISCO CA").startswith("BLUE BOTTLE COFFEE")
    assert clean_merchant("NETFLIX.COM 866-579-7172 CA") == "NETFLIX.COM"
    assert categorize("ULTA BEAUTY") == "Beauty"
    assert categorize("SEPHORA.COM") == "Beauty"
    assert categorize("AMAZON.COM") == "Amazon"
    assert categorize("UBER EATS") == "Food Delivery"
    assert categorize("UBER *TRIP") == "Rideshare & Transit"
    assert categorize("BLUE BOTTLE COFFEE") == "Coffee"      # "COFFEE" must not count as a fee
    assert categorize("ANNUAL MEMBERSHIP FEE") == "Fees & Interest"
    assert categorize("WHATEVER", rules={"WHATEVER": "Ski trips"}) == "Ski trips"


def test_detect_kind():
    assert parsers.detect_kind("x.pdf", b"%PDF-1.4") == "pdf"
    assert parsers.detect_kind("v.csv", (SAMPLES / "venmo-sample.csv").read_bytes()) == "venmo"
    assert parsers.detect_kind("s.csv", (SAMPLES / "splitwise-sample.csv").read_bytes()) == "splitwise"
    assert parsers.detect_kind("b.csv", b"Date,Description,Amount\n01/02/2026,X,1.00") == "bank_csv"


def test_bank_csv_sign_guess():
    df = parsers.parse_bank_csv(b"Transaction Date,Description,Amount\n01/02/2026,STARBUCKS,-5.00\n01/03/2026,TARGET,-20.00\n01/04/2026,PAYROLL,1000.00\n")
    assert list(df["amount"]) == [5.0, 20.0, -1000.0]


def test_reimport_is_safe(con):
    data = (SAMPLES / "venmo-sample.csv").read_bytes()
    found, new = import_file(con, "v.csv", data, "Venmo", "venmo")
    assert new == found > 0
    assert import_file(con, "v.csv", data, "Venmo", "venmo") == (found, 0)


def test_pdf_signs(loaded):
    payroll = loaded[loaded["description"].str.contains("PAYROLL")]
    assert len(payroll) == 24 and (payroll["amount"] < 0).all()
    assert (payroll["category"] == "Income").all()
    rent = loaded[loaded["description"].str.contains("RENT")]
    assert (rent["amount"] == 2850).all()
    autopay = loaded[(loaded["source"] == "Visa") & loaded["description"].str.contains("AUTOPAY")]
    assert (autopay["amount"] < 0).all()
    # December 2025 statement must keep its year
    assert (loaded["date"].dt.year == 2025).sum() > 0


def test_card_payments_not_counted_as_spending(loaded):
    spend = insights.spending(loaded)
    assert not spend["category"].isin(["Transfers & Card Payments", "Income"]).any()


def test_subscriptions(loaded):
    subs = insights.find_subscriptions(loaded).set_index("Merchant")
    assert "NETFLIX.COM" in subs.index
    assert subs.loc["NETFLIX.COM", "Price went up by"] > 0     # price increase noticed
    assert subs.loc["SPOTIFY USA", "How often"] == "Monthly"
    hulu = [m for m in subs.index if m.startswith("HULU")]
    assert hulu and subs.loc[hulu[0], "Still active?"] == "Maybe stopped"


def test_fees(loaded):
    fees = insights.find_fees(loaded)
    text = " ".join(fees["description"])
    for word in ["OVERDRAFT", "LATE FEE", "FOREIGN TRANSACTION", "INTEREST CHARGE", "ANNUAL MEMBERSHIP", "MAINTENANCE"]:
        assert word in text
    assert (fees["source"] == "Venmo").any()                    # Venmo credit card fee


def test_double_charge(loaded):
    d = insights.find_duplicates(loaded)
    assert (d["merchant"].str.startswith("AMAZON")).any()


def test_splitwise_only_counts_what_others_paid(loaded):
    sw = loaded[loaded["source"] == "Splitwise"]
    assert len(sw) > 0 and (sw["amount"] > 0).all()
    assert not sw["description"].str.contains("Settle up").any()
