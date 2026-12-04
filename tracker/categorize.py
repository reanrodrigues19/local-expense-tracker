"""Auto-categorization with simple keyword rules.

How it decides, in order:
  1. Your own saved rules (made when you re-categorize something in the app).
  2. The keyword list below.
  3. Otherwise "Uncategorized", so you can fix it once and the app remembers.

Everything runs on your computer. No AI service is called.
"""
from __future__ import annotations

import re

# Categories that are NOT spending (moving your own money around, or money coming in).
NOT_SPENDING = {"Transfers & Card Payments", "Income"}

# Keyword -> category. First match wins, so more specific words come first.
# Keywords are matched against the cleaned, UPPERCASE merchant/description.
KEYWORD_RULES: list[tuple[str, str]] = [
    # Money moving between your own accounts (not spending)
    ("PAYMENT THANK YOU", "Transfers & Card Payments"),
    ("AUTOPAY", "Transfers & Card Payments"),
    ("AUTOMATIC PAYMENT", "Transfers & Card Payments"),
    ("CARD PAYMENT", "Transfers & Card Payments"),
    ("ONLINE TRANSFER", "Transfers & Card Payments"),
    ("TRANSFER TO", "Transfers & Card Payments"),
    ("TRANSFER FROM", "Transfers & Card Payments"),
    ("PAYROLL", "Income"),
    ("DIRECT DEP", "Income"),
    ("INTEREST PAID", "Income"),
    # Fees and interest
    ("INTEREST CHARGE", "Fees & Interest"),
    ("LATE FEE", "Fees & Interest"),
    ("ANNUAL FEE", "Fees & Interest"),
    ("FOREIGN TRANSACTION", "Fees & Interest"),
    ("OVERDRAFT", "Fees & Interest"),
    ("ATM FEE", "Fees & Interest"),
    ("SERVICE FEE", "Fees & Interest"),
    ("MAINTENANCE FEE", "Fees & Interest"),
    ("MONTHLY FEE", "Fees & Interest"),
    # Shopping you asked about by name
    ("AMAZON", "Amazon"),
    ("AMZN", "Amazon"),
    ("PRIME VIDEO", "Subscriptions & Streaming"),
    ("ULTA", "Beauty"),
    ("SEPHORA", "Beauty"),
    # Flights before generic travel
    ("UNITED", "Flights"),
    ("DELTA AIR", "Flights"),
    ("AMERICAN AIR", "Flights"),
    ("SOUTHWEST", "Flights"),
    ("ALASKA AIR", "Flights"),
    ("JETBLUE", "Flights"),
    ("FRONTIER", "Flights"),
    ("SPIRIT AIR", "Flights"),
    ("AIR CANADA", "Flights"),
    ("EXPEDIA", "Travel & Lodging"),
    ("AIRBNB", "Travel & Lodging"),
    ("VRBO", "Travel & Lodging"),
    ("MARRIOTT", "Travel & Lodging"),
    ("HILTON", "Travel & Lodging"),
    ("HYATT", "Travel & Lodging"),
    ("HOTEL", "Travel & Lodging"),
    ("BOOKING.COM", "Travel & Lodging"),
    ("HERTZ", "Travel & Lodging"),
    ("ENTERPRISE RENT", "Travel & Lodging"),
    # Outdoors (bike, hike, ski)
    ("REI", "Outdoors & Sports"),
    ("BACKCOUNTRY", "Outdoors & Sports"),
    ("EPIC PASS", "Outdoors & Sports"),
    ("VAIL", "Outdoors & Sports"),
    ("IKON", "Outdoors & Sports"),
    ("ALTERRA", "Outdoors & Sports"),
    ("PATAGONIA", "Outdoors & Sports"),
    ("BIKE", "Outdoors & Sports"),
    ("CYCLE", "Outdoors & Sports"),
    ("SKI", "Outdoors & Sports"),
    ("NATIONAL PARK", "Outdoors & Sports"),
    ("RECREATION.GOV", "Outdoors & Sports"),
    ("STRAVA", "Subscriptions & Streaming"),
    ("ALLTRAILS", "Subscriptions & Streaming"),
    # Subscriptions and streaming
    ("NETFLIX", "Subscriptions & Streaming"),
    ("SPOTIFY", "Subscriptions & Streaming"),
    ("HULU", "Subscriptions & Streaming"),
    ("DISNEY", "Subscriptions & Streaming"),
    ("HBO", "Subscriptions & Streaming"),
    ("MAX.COM", "Subscriptions & Streaming"),
    ("YOUTUBE", "Subscriptions & Streaming"),
    ("APPLE.COM/BILL", "Subscriptions & Streaming"),
    ("ICLOUD", "Subscriptions & Streaming"),
    ("GOOGLE STORAGE", "Subscriptions & Streaming"),
    ("GOOGLE *", "Subscriptions & Streaming"),
    ("CHATGPT", "Subscriptions & Streaming"),
    ("OPENAI", "Subscriptions & Streaming"),
    ("CLAUDE.AI", "Subscriptions & Streaming"),
    ("ANTHROPIC", "Subscriptions & Streaming"),
    ("ADOBE", "Subscriptions & Streaming"),
    ("AUDIBLE", "Subscriptions & Streaming"),
    ("PATREON", "Subscriptions & Streaming"),
    ("NYTIMES", "Subscriptions & Streaming"),
    ("PELOTON", "Health & Fitness"),
    # Food delivery before restaurants
    ("DOORDASH", "Food Delivery"),
    ("UBER EATS", "Food Delivery"),
    ("UBEREATS", "Food Delivery"),
    ("GRUBHUB", "Food Delivery"),
    ("POSTMATES", "Food Delivery"),
    ("INSTACART", "Groceries"),
    # Groceries
    ("WHOLE FOODS", "Groceries"),
    ("WHOLEFDS", "Groceries"),
    ("TRADER JOE", "Groceries"),
    ("SAFEWAY", "Groceries"),
    ("KROGER", "Groceries"),
    ("COSTCO", "Groceries"),
    ("SPROUTS", "Groceries"),
    ("PUBLIX", "Groceries"),
    ("ALDI", "Groceries"),
    ("WEGMANS", "Groceries"),
    ("H-E-B", "Groceries"),
    ("QFC", "Groceries"),
    ("FRED MEYER", "Groceries"),
    ("GROCERY", "Groceries"),
    ("MARKET", "Groceries"),
    # Coffee
    ("STARBUCKS", "Coffee"),
    ("BLUE BOTTLE", "Coffee"),
    ("PEET", "Coffee"),
    ("DUNKIN", "Coffee"),
    ("COFFEE", "Coffee"),
    ("CAFE", "Coffee"),
    # Restaurants and bars
    ("RESTAURANT", "Restaurants"),
    ("CHIPOTLE", "Restaurants"),
    ("SWEETGREEN", "Restaurants"),
    ("MCDONALD", "Restaurants"),
    ("TACO", "Restaurants"),
    ("PIZZA", "Restaurants"),
    ("SUSHI", "Restaurants"),
    ("GRILL", "Restaurants"),
    ("KITCHEN", "Restaurants"),
    ("BAR ", "Restaurants"),
    ("BREWING", "Restaurants"),
    ("TST*", "Restaurants"),       # Toast point-of-sale, almost always a restaurant
    # Getting around
    ("UBER", "Rideshare & Transit"),
    ("LYFT", "Rideshare & Transit"),
    ("CLIPPER", "Rideshare & Transit"),
    ("PARKING", "Gas & Auto"),
    ("SHELL", "Gas & Auto"),
    ("CHEVRON", "Gas & Auto"),
    ("EXXON", "Gas & Auto"),
    ("ARCO", "Gas & Auto"),
    ("76 ", "Gas & Auto"),
    ("TESLA SUPERCHARGER", "Gas & Auto"),
    ("GEICO", "Gas & Auto"),
    ("PROGRESSIVE", "Gas & Auto"),
    # Bills
    ("VERIZON", "Utilities & Phone"),
    ("AT&T", "Utilities & Phone"),
    ("T-MOBILE", "Utilities & Phone"),
    ("COMCAST", "Utilities & Phone"),
    ("XFINITY", "Utilities & Phone"),
    ("PG&E", "Utilities & Phone"),
    ("ELECTRIC", "Utilities & Phone"),
    ("RENT", "Rent & Housing"),
    ("LEASING", "Rent & Housing"),
    ("APARTMENTS", "Rent & Housing"),
    # Health
    ("CVS", "Health & Fitness"),
    ("WALGREENS", "Health & Fitness"),
    ("PHARMACY", "Health & Fitness"),
    ("GYM", "Health & Fitness"),
    ("EQUINOX", "Health & Fitness"),
    ("CLASSPASS", "Health & Fitness"),
    ("YOGA", "Health & Fitness"),
    # General shopping
    ("TARGET", "Shopping"),
    ("WALMART", "Shopping"),
    ("BEST BUY", "Shopping"),
    ("NORDSTROM", "Shopping"),
    ("ETSY", "Shopping"),
    ("APPLE STORE", "Shopping"),
    # Fun
    ("TICKETMASTER", "Entertainment"),
    ("AMC", "Entertainment"),
    ("CINEMA", "Entertainment"),
    ("STEAM", "Entertainment"),
]

ALL_CATEGORIES: list[str] = sorted(
    {c for _, c in KEYWORD_RULES} | {"Shared with Friends", "Uncategorized", "Other"}
)

# Messy prefixes that card processors add in front of merchant names.
_PREFIXES = re.compile(r"^(SQ \*|SQ\*|TST\* ?|SP \*|SP\*|PAYPAL \*|PP\*|PY \*|DD \*|POS |DEBIT CARD PURCHASE |PURCHASE AUTHORIZED ON \d\d/\d\d )")


def clean_merchant(description: str) -> str:
    """Turn 'SQ *BLUE BOTTLE #1234 SAN FRANCISCO CA' into 'BLUE BOTTLE'."""
    s = description.upper().strip()
    s = _PREFIXES.sub("", s)
    s = re.sub(r"\s+\(?\d{3}\)?[-. ]?\d{3}-?\d{4}\b.*$", "", s)  # trailing phone numbers
    s = re.sub(r"\s+[A-Z]{2}$", "", s)                    # trailing state code
    s = re.sub(r"[#*]\s*\w*\d\w*", " ", s)                # store numbers like #1234 or *AB12CD
    s = re.sub(r"\b\d{4,}\b", " ", s)                      # long digit runs (order ids)
    s = re.sub(r"\.COM\b.*$", ".COM", s)
    s = re.sub(r"\s{2,}", " ", s).strip(" -*#")
    return s or description.upper().strip()


def categorize(merchant: str, description: str = "", rules: dict[str, str] | None = None) -> str:
    if rules and merchant in rules:
        return rules[merchant]
    text = f" {merchant} | {description.upper()} "
    if re.search(r"\bFEES?\b", text) and not re.search(r"PAYMENT THANK YOU|AUTOPAY", text):
        return "Fees & Interest"
    for keyword, category in KEYWORD_RULES:
        if keyword in ("REI", "SKI", "AMC", "CVS", "QFC", "HBO"):
            if re.search(rf"\b{re.escape(keyword)}\b", text):
                return category
        elif keyword in text:
            return category
    return "Uncategorized"
