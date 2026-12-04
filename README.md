# Local Expense Tracker

A private personal finance app that runs **only on your own computer**. Drop in a year of bank and credit card statements (PDF), plus Venmo and Splitwise exports, and it will:

- **Sort every purchase into categories** (Groceries, Restaurants, Coffee, Flights, Amazon, Beauty, Outdoors & Sports and more), and remember your fixes.
- **Show where your money goes**: by category, by month, top merchants, biggest purchases.
- **Find subscriptions** you might have forgotten, flag **price increases**, and spot ones that **stopped**.
- **Flag hidden fees**: interest, late fees, foreign transaction fees, overdraft, ATM, account maintenance, annual card fees, Venmo fees, and possible **double charges**.
- **Year in review** with a simple budget planner for next year.

![Where my money goes](docs/screenshot-spending.png)

## 🔒 Privacy, in plain words

| Promise | How |
|---|---|
| Nothing leaves your computer | No cloud services, no AI APIs, no analytics. Files are read in memory and saved to one file: `data/expenses.db`. |
| Nobody else can open the app | It only listens on `localhost`, so other devices on your Wi-Fi can't reach it. |
| No usage tracking | Streamlit's anonymous stats are turned off in `.streamlit/config.toml`. Error messages don't show "Ask Google / ChatGPT" links. |
| Your statements never end up on GitHub | `.gitignore` blocks the `data/` folder and every `.pdf`, `.csv`, `.xlsx` file, except the fake ones in `sample-data/`. |

The only time the app uses the internet is the **first run**, to download its building blocks (Python packages). After that it works with Wi-Fi off. Try it.

Your data file is not encrypted by the app. Turn on **FileVault** on your Mac (System Settings > Privacy & Security) so the disk is encrypted.

## Run it (Mac)

You need Python 3.11 or newer. Check with `python3 --version`. If it's older, run `brew install python@3.12` (or download from python.org).

```bash
git clone https://github.com/reanrodrigues19/local-expense-tracker.git
cd local-expense-tracker
./run.sh
```

Your browser opens at http://localhost:8501. Press `Ctrl+C` in the terminal to stop it.

**Just want to look around first?** On the Import page, click *Load the fake sample data*. When you're ready for your real data, go to *Import files > Remove data > Delete everything*.

## Getting your files

| Source | Where to download |
|---|---|
| Bank / credit card | Your bank's website > Statements > download each month as PDF. Many banks also offer CSV ("Download activity"), which is even more accurate. |
| Venmo | venmo.com > Statements > pick a month > Download CSV (one file per month). |
| Splitwise | Open a group or friend > Settings (gear) > Export as spreadsheet. |

Save them anywhere you like (for example a `data/` folder inside this project, which is never uploaded). Then drag them into the app.

## How it works

```
local-expense-tracker/
├── app.py                  # The screens you click through (Streamlit)
├── run.sh                  # One command to set up and start
├── tracker/
│   ├── parsers.py          # Reads PDFs, bank CSVs, Venmo and Splitwise files
│   ├── categorize.py       # Keyword rules for categories + cleaning merchant names
│   ├── insights.py         # Subscriptions, fees, double charges, budget
│   ├── importer.py         # Glue: read > clean > categorize > save
│   └── db.py               # Local SQLite storage in data/expenses.db
├── sample-data/            # FAKE statements for trying the app and for tests
├── scripts/make_sample_data.py
├── tests/                  # Automated checks: python -m pytest -q
├── docs/                   # Screenshots
└── data/                   # YOUR data (created on first run, never committed)
```

**Categories** come from a keyword list in `tracker/categorize.py` (for example `ULTA` → Beauty). When you change a category on the *Review* page and tick *Remember*, the app saves a rule for that merchant and uses it from then on.

**Subscriptions** = same merchant, charged on a steady rhythm (weekly, monthly, quarterly, yearly), at about the same price, at least 3 times (2 for yearly).

**Double counting is avoided** by: ignoring credit card payments and transfers between your own accounts; skipping Venmo transfers to your bank; and for Splitwise, only counting expenses **someone else paid** (if you paid, it's already on your card).

## Choices I made (and you can change)

These were guesses. Tell me if any are wrong.

1. **Ulta and Sephora are one category, "Beauty"**, and Amazon is its own category. You can still see Ulta vs Sephora in *Top merchants*. Want them as separate categories? Add a rule.
2. **Added "Outdoors & Sports"** (REI, Backcountry, ski passes, bike shops, national parks) since you bike, hike and ski.
3. **Rent, phone and utilities** count as spending but are shown as *Recurring bills*, not subscriptions.
4. **Splitwise**: only your share of expenses others paid is counted (see above).
5. **PDF reading is generic**: it looks for lines that start with a date and end with an amount. It works on most statements but some banks use unusual layouts. If a bank's PDF imports 0 rows or wrong signs, download CSV from that bank instead, or open an issue with the bank's name (never upload the real statement).
6. **No AI model yet.** Categorizing uses keyword rules, so it's fast, private and predictable. A possible next step is a local AI model (e.g. via Ollama) that also runs offline.

## Ideas for next versions

- Separate categories for specific merchants with one click
- Local AI categorization for unknown merchants (still offline)
- Encrypted data file with a password
- Bank-specific PDF readers for your banks
- Monthly budget alerts

## Development

```bash
.venv/bin/pip install pytest
.venv/bin/python -m pytest -q             # run tests
.venv/bin/python scripts/make_sample_data.py   # rebuild the fake sample files
```

Built with Python, Streamlit, pandas, pdfplumber and Plotly. MIT license.
