"""Create FAKE statements for testing. No real person or account.

Run:  python scripts/make_sample_data.py
Makes 12 months of made-up credit card + bank PDFs, a Venmo CSV and a Splitwise CSV
in the sample-data/ folder.
"""
from __future__ import annotations

import calendar
import random
from datetime import date, timedelta
from pathlib import Path

from reportlab.lib.pagesizes import letter
from reportlab.pdfgen import canvas

OUT = Path(__file__).resolve().parent.parent / "sample-data"
rng = random.Random(42)
END = date(2026, 11, 30)
MONTHS = [(END.year if m <= END.month else END.year - 1, m) for m in [(END.month - i - 1) % 12 + 1 for i in range(11, -1, -1)]]

EVERYDAY = [  # (description, low, high, times per month)
    ("WHOLEFDS SFO #10234 SAN FRANCISCO CA", 40, 140, 3),
    ("TRADER JOE'S #102 SAN FRANCISCO CA", 25, 90, 3),
    ("SQ *BLUE BOTTLE COFFEE SAN FRANCISCO CA", 5, 9, 6),
    ("STARBUCKS STORE 05521 SAN FRANCISCO CA", 5, 8, 3),
    ("DOORDASH*THAI EXPRESS 855-973-1040 CA", 25, 55, 3),
    ("TST* NOPA RESTAURANT SAN FRANCISCO CA", 60, 160, 2),
    ("AMAZON.COM*2K4LP9 AMZN.COM/BILL WA", 15, 120, 4),
    ("UBER *TRIP HELP.UBER.COM CA", 12, 40, 3),
    ("SHELL OIL 57444 SAN FRANCISCO CA", 40, 70, 1),
    ("TARGET 00012345 SAN FRANCISCO CA", 20, 90, 1),
]
SUBSCRIPTIONS = [  # (description, amount, day of month)
    ("NETFLIX.COM 866-579-7172 CA", 15.49, 3),
    ("SPOTIFY USA 877-778-1161 NY", 11.99, 8),
    ("APPLE.COM/BILL 866-712-7753 CA", 2.99, 12),
    ("STRAVA INC SAN FRANCISCO CA", 11.99, 15),
    ("EQUINOX FITNESS 212-774-6363 NY", 260.00, 1),
    ("HULU 877-8244858 CA", 17.99, 20),
]
SPECIAL = {  # month -> list of (day, description, amount)
    1: [(18, "ALASKA AIR 0272149920511 SEATTLE WA", 389.20), (20, "VAIL RESORTS LIFT TICKETS CO", 249.00), (21, "FOREIGN TRANSACTION FEE", 7.47)],
    2: [(10, "ULTA BEAUTY #1234 SAN FRANCISCO CA", 86.40), (22, "SEPHORA.COM 877-737-4672 CA", 142.00)],
    3: [(2, "ANNUAL MEMBERSHIP FEE", 95.00), (14, "REI #87 SAN FRANCISCO CA", 312.55)],
    4: [(5, "UNITED 0162345678 800-932-2732 TX", 512.80), (9, "AIRBNB * HMQ2X8 415-800-5959 CA", 840.00)],
    5: [(12, "SEPHORA #0231 SAN FRANCISCO CA", 64.00), (27, "INTEREST CHARGE ON PURCHASES", 23.18)],
    6: [(7, "RECREATION.GOV 877-444-6777 NY", 36.00), (19, "SOUTHWEST AIRLINES 800-435-9792 TX", 278.40)],
    7: [(4, "SAMSARA BIKE SHOP SAN FRANCISCO CA", 189.00), (16, "ULTA BEAUTY #1234 SAN FRANCISCO CA", 52.30)],
    8: [(9, "MARRIOTT TAHOE 530-555-0100 CA", 420.00), (22, "LATE FEE", 40.00)],
    9: [(12, "IKON PASS ALTERRA DENVER CO", 1279.00)],
    10: [(3, "SEPHORA.COM 877-737-4672 CA", 98.00), (25, "TICKETMASTER 800-653-8000 CA", 180.00)],
    11: [(14, "BACKCOUNTRY.COM 800-409-4502 UT", 245.00), (27, "AMAZON.COM*9X2PL AMZN.COM/BILL WA", 349.99), (28, "AMAZON.COM*9X2PL AMZN.COM/BILL WA", 349.99)],
    12: [(20, "DELTA AIR LINES 800-221-1212 GA", 618.00), (22, "MACY'S HOLIDAY GIFTS SAN FRANCISCO CA", 210.00)],
}


def card_month(y: int, m: int) -> list[tuple[date, str, float]]:
    last = calendar.monthrange(y, m)[1]
    rows = []
    for desc, lo, hi, n in EVERYDAY:
        for _ in range(n):
            rows.append((date(y, m, rng.randint(1, last)), desc, round(rng.uniform(lo, hi), 2)))
    for desc, amt, day in SUBSCRIPTIONS:
        if desc.startswith("NETFLIX") and (y, m) >= (2026, 6):
            amt = 17.99  # price increase the app should notice
        if desc.startswith("HULU") and (y, m) > (2026, 8):
            continue  # cancelled
        rows.append((date(y, m, min(day, last)), desc, amt))
    for day, desc, amt in SPECIAL.get(m, []):
        rows.append((date(y, m, min(day, last)), desc, amt))
    rows.append((date(y, m, min(25, last)), "AUTOPAY PAYMENT - THANK YOU", -round(sum(r[2] for r in rows) * 0.9, 2)))
    return sorted(rows)


def bank_month(y: int, m: int, card_total: float) -> list[tuple[date, str, float]]:
    last = calendar.monthrange(y, m)[1]
    rows = [
        (date(y, m, 1), "ZELLE TO PARKVIEW APARTMENTS RENT", 2850.00),
        (date(y, m, 15), "ACME CORP PAYROLL DIRECT DEP", -4200.00),
        (date(y, m, last), "ACME CORP PAYROLL DIRECT DEP", -4200.00),
        (date(y, m, 25), "CHASE CREDIT CARD AUTOPAY", round(card_total, 2)),
        (date(y, m, 18), "PG&E WEB ONLINE", round(rng.uniform(60, 140), 2)),
        (date(y, m, 22), "VERIZON WIRELESS PAYMENT", 85.00),
        (date(y, m, 28), "MONTHLY MAINTENANCE FEE", 12.00),
    ]
    if m in (3, 9):
        rows.append((date(y, m, 10), "ATM FEE NON-NETWORK", 3.50))
    if m == 7:
        rows.append((date(y, m, 29), "OVERDRAFT FEE", 35.00))
    return sorted(rows)


def write_pdf(path: Path, title: str, kind: str, y: int, m: int, rows) -> None:
    last = calendar.monthrange(y, m)[1]
    c = canvas.Canvas(str(path), pagesize=letter)
    c.setFont("Helvetica-Bold", 14)
    c.drawString(50, 750, title)
    c.setFont("Helvetica", 9)
    c.drawString(50, 735, "SAMPLE STATEMENT - FAKE DATA FOR TESTING ONLY")
    c.drawString(50, 722, f"Statement Period: {m:02d}/01/{y} - {m:02d}/{last:02d}/{y}")
    if kind == "card":
        c.drawString(50, 709, "Credit Limit: $15,000.00    Minimum Payment Due: $35.00")
        header = "Date      Description                                            Amount"
    else:
        c.drawString(50, 709, "Checking Account ...0000")
        header = "Date      Description                                            Amount        Balance"
    yy = 685
    c.setFont("Courier", 8.5)
    c.drawString(50, yy, header)
    bal = 12000.0
    for d, desc, amt in rows:
        yy -= 13
        if yy < 60:
            c.showPage(); c.setFont("Courier", 8.5); yy = 740
        if kind == "card":
            line = f"{d:%m/%d}     {desc[:52]:<52}  {('-$' if amt < 0 else '$')}{abs(amt):,.2f}"
        else:
            bal -= amt
            sign = "" if amt > 0 else "+"
            line = f"{d:%m/%d}     {desc[:52]:<52}  {sign}{abs(amt):>10,.2f}   {bal:>10,.2f}"
        c.drawString(50, yy, line)
    c.drawString(50, yy - 20, f"Total transactions this period: {len(rows)}")
    c.save()


def main() -> None:
    (OUT / "pdf").mkdir(parents=True, exist_ok=True)
    for y, m in MONTHS:
        card = card_month(y, m)
        write_pdf(OUT / "pdf" / f"sample-credit-card-{y}-{m:02d}.pdf", "SAMPLE BANK VISA CREDIT CARD", "card", y, m, card)
        paid = -next(a for _, d, a in card if d.startswith("AUTOPAY"))
        write_pdf(OUT / "pdf" / f"sample-checking-{y}-{m:02d}.pdf", "SAMPLE BANK CHECKING", "bank", y, m, bank_month(y, m, paid))

    # Venmo: real exports have a few title lines, then the header.
    v = ["Account Statement - (@Sample-User) ,,,,,,,,,,,,,,,,,,,,,",
         "Account Activity,,,,,,,,,,,,,,,,,,,,,",
         ",ID,Datetime,Type,Status,Note,From,To,Amount (total),Amount (tip),Amount (tax),Amount (fee),Tax Rate,Tax Exempt,Funding Source,Destination,Beginning Balance,Ending Balance,Statement Period Venmo Fees,Terminal Location,Year to Date Venmo Fees,Disclaimer"]
    notes = [("pizza night 🍕", 18), ("Tahoe gas", 35), ("concert tix", 85), ("brunch", 28), ("ski cabin share", 220), ("birthday gift pool", 30)]
    i = 1000
    for y, m in MONTHS:
        for _ in range(2):
            note, amt = rng.choice(notes)
            d = date(y, m, rng.randint(1, 27))
            i += 1
            v.append(f",{i},{d.isoformat()}T19:12:00,Payment,Complete,{note},Sample User,Alex Friend,- ${amt:.2f},,0,,0,,Venmo balance,,,,,Venmo,,")
        i += 1
        d = date(y, m, 5)
        v.append(f",{i},{d.isoformat()}T09:00:00,Payment,Complete,dinner split,Jamie Friend,Sample User,+ ${rng.randint(20, 60)}.00,,0,,0,,,Venmo balance,,,,Venmo,,")
    i += 1
    v.append(f",{i},2026-08-02T10:00:00,Standard Transfer,Issued,,,,- $250.00,,0,,0,,,Bank,,,,Venmo,,")
    i += 1
    v.append(f",{i},2026-09-14T10:00:00,Payment,Complete,festival tickets,Sample User,Alex Friend,- $120.00,,0,$3.60,0,,Visa Credit,,,,,Venmo,,")
    (OUT / "venmo-sample.csv").write_text("\n".join(v) + "\n", encoding="utf-8")

    s = ["Date,Description,Category,Cost,Currency,Sample User,Alex Friend,Jamie Friend"]
    for y, m in MONTHS:
        d = date(y, m, rng.randint(1, 27))
        cost = round(rng.uniform(60, 240), 2); share = round(cost / 3, 2)
        if rng.random() < 0.5:  # Alex paid, you owe your share
            s.append(f"{d},Group dinner,Dining out,{cost},USD,-{share},{round(cost - share, 2)},-{share}")
        else:  # you paid (already on your card)
            s.append(f"{d},Groceries for cabin,Groceries,{cost},USD,{round(cost - share, 2)},-{share},-{share}")
    s.append("2026-06-30,Settle up,Payment,100.00,USD,-100.00,100.00,0.00")
    s.append(",Total balance,,,USD,0,0,0")
    (OUT / "splitwise-sample.csv").write_text("\n".join(s) + "\n", encoding="utf-8")
    print(f"Wrote fake sample data to {OUT}")


if __name__ == "__main__":
    main()
