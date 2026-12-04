"""Find subscriptions, hidden fees and other things worth a second look."""
from __future__ import annotations

import re

import pandas as pd

from .categorize import NOT_SPENDING

FEE_WORDS = re.compile(
    r"\bFEE\b|INTEREST CHARGE|FINANCE CHARGE|FOREIGN TRANSACTION|FOREIGN TRANS|OVERDRAFT|\bNSF\b|"
    r"LATE (?:FEE|CHARGE)|ANNUAL FEE|MEMBERSHIP FEE|SERVICE CHARGE|MAINTENANCE|ATM (?:FEE|SURCHARGE)|"
    r"CASH ADVANCE|RETURNED ITEM|CONVENIENCE FEE|INSTANT TRANSFER",
    re.IGNORECASE,
)

# How far apart charges are for each kind of subscription (in days).
FREQUENCIES = [
    ("Weekly", 7, 2),
    ("Every 2 weeks", 14, 3),
    ("Monthly", 30.4, 5),
    ("Every 3 months", 91, 10),
    ("Yearly", 365, 20),
]
# Recurring charges in these categories are bills, not "subscriptions you might forget".
BILL_CATEGORIES = {"Rent & Housing", "Utilities & Phone", "Fees & Interest", "Shared with Friends", "Gas & Auto", "Income"}
PER_YEAR = {"Weekly": 52, "Every 2 weeks": 26, "Monthly": 12, "Every 3 months": 4, "Yearly": 1}


def spending(df: pd.DataFrame) -> pd.DataFrame:
    """Only real spending: positive amounts, not transfers or income."""
    return df[(df["amount"] > 0) & (~df["category"].isin(NOT_SPENDING))]


def find_subscriptions(df: pd.DataFrame) -> pd.DataFrame:
    """Charges from the same merchant, at a steady rhythm, for about the same price."""
    spend = spending(df)
    out = []
    for merchant, g in spend.groupby("merchant"):
        g = g.sort_values("date")
        if len(g) < 2:
            continue
        gaps = g["date"].diff().dt.days.dropna()
        median_gap = gaps.median()
        freq = None
        for name, days, tol in FREQUENCIES:
            if abs(median_gap - days) <= tol:
                freq = name
                break
        if freq is None:
            continue
        # Yearly needs 2 charges, everything else needs 3 to be confident.
        if freq != "Yearly" and len(g) < 3:
            continue
        amounts = g["amount"]
        typical = amounts.median()
        # Prices must be steady: within 20% of the typical price (allows small price bumps).
        if ((amounts - typical).abs() > 0.2 * typical + 1).mean() > 0.25:
            continue
        # Most gaps should match the rhythm (a few skipped months are fine).
        days = dict((n, d) for n, d, _ in FREQUENCIES)[freq]
        if (abs(gaps - days) <= max(days * 0.25, 3)).mean() < 0.6:
            continue
        first, last = amounts.iloc[0], amounts.iloc[-1]
        price_change = round(last - first, 2) if abs(last - first) >= 0.5 else 0.0
        days_since = (df["date"].max() - g["date"].max()).days
        out.append({
            "Merchant": merchant,
            "How often": freq,
            "Typical charge": round(typical, 2),
            "Latest charge": round(last, 2),
            "Cost per year": round(last * PER_YEAR[freq], 2),
            "Times charged": len(g),
            "First seen": g["date"].min().date(),
            "Last charged": g["date"].max().date(),
            "Price went up by": price_change if price_change > 0 else 0.0,
            "Still active?": "Probably" if days_since <= days * 1.5 else "Maybe stopped",
            "Category": g["category"].mode().iloc[0],
        })
        out[-1]["Type"] = "Bill" if out[-1]["Category"] in BILL_CATEGORIES else "Subscription"
    if not out:
        return pd.DataFrame(columns=["Merchant", "How often", "Typical charge", "Latest charge", "Cost per year",
                                     "Times charged", "First seen", "Last charged", "Price went up by",
                                     "Still active?", "Category", "Type"])
    return pd.DataFrame(out).sort_values("Cost per year", ascending=False).reset_index(drop=True)


def find_fees(df: pd.DataFrame) -> pd.DataFrame:
    """Bank fees, interest, foreign transaction fees, and Venmo fees."""
    mask = df["description"].str.contains(FEE_WORDS) | (df["category"] == "Fees & Interest")
    fees = df[mask & (df["amount"] > 0)][["date", "description", "amount", "source"]].copy()
    fees["Why flagged"] = fees["description"].map(_fee_reason)
    venmo = df[df["fee"] > 0][["date", "description", "fee", "source"]].rename(columns={"fee": "amount"})
    venmo["Why flagged"] = "Venmo charged a fee (often instant transfer or credit card funding)"
    out = pd.concat([fees, venmo], ignore_index=True).sort_values("date", ascending=False)
    return out.reset_index(drop=True)


def _fee_reason(desc: str) -> str:
    d = desc.upper()
    if "FOREIGN" in d:
        return "Foreign transaction fee. A no-foreign-fee card would avoid this."
    if "INTEREST" in d or "FINANCE CHARGE" in d:
        return "Interest. You carried a balance on this card."
    if "LATE" in d:
        return "Late payment fee. Autopay would avoid this."
    if "OVERDRAFT" in d or "NSF" in d:
        return "Overdraft fee. Ask the bank to waive it and turn on low-balance alerts."
    if "ANNUAL" in d or "MEMBERSHIP" in d:
        return "Annual card fee. Check if the card's perks are worth it."
    if "ATM" in d:
        return "ATM fee. Use in-network ATMs."
    if "MAINTENANCE" in d or "SERVICE" in d or "MONTHLY" in d:
        return "Account maintenance fee. Often waived with direct deposit or a minimum balance."
    if "CASH ADVANCE" in d:
        return "Cash advance. These have high fees and interest from day one."
    return "Looks like a fee."


def find_duplicates(df: pd.DataFrame) -> pd.DataFrame:
    """Same merchant, same amount, within 2 days. Could be a double charge."""
    spend = spending(df).sort_values("date")
    flagged = []
    for (_, _), g in spend.groupby(["merchant", "amount"]):
        if len(g) < 2:
            continue
        dates = g["date"].tolist()
        for a, b in zip(dates, dates[1:]):
            if (b - a).days <= 2:
                row = g[g["date"] == b].iloc[0]
                flagged.append({"date": row["date"].date(), "merchant": row["merchant"], "amount": row["amount"],
                                "source": row["source"], "Why flagged": f"Same charge also on {a.date()}"})
    return pd.DataFrame(flagged, columns=["date", "merchant", "amount", "source", "Why flagged"])


def monthly_by_category(df: pd.DataFrame) -> pd.DataFrame:
    spend = spending(df).copy()
    spend["month"] = spend["date"].dt.to_period("M").dt.to_timestamp()
    return spend.groupby(["month", "category"], as_index=False)["amount"].sum()


def suggested_budget(df: pd.DataFrame) -> pd.DataFrame:
    """Average per month for each category, based on months that have data."""
    spend = spending(df)
    if spend.empty:
        return pd.DataFrame(columns=["category", "avg_month", "total"])
    months = max(spend["date"].dt.to_period("M").nunique(), 1)
    out = spend.groupby("category", as_index=False)["amount"].sum().rename(columns={"amount": "total"})
    out["avg_month"] = (out["total"] / months).round(2)
    return out.sort_values("total", ascending=False).reset_index(drop=True)
