# Local Expense Tracker

A private personal finance app that runs **entirely in your browser**. Nothing to install, no account, no server. Drop in a year of bank and credit card statements (PDF) plus Venmo and Splitwise exports, and it will:

- **Sort every purchase into categories** (Groceries, Restaurants, Coffee, Flights, Amazon, Beauty, Outdoors & Sports and more), and remember your fixes.
- **Show where your money goes**: by category, by month, top stores, biggest purchases.
- **Find subscriptions** you might have forgotten, flag **price increases**, and spot ones that **stopped**.
- **Flag hidden fees**: interest, late fees, foreign transaction fees, overdraft, ATM, account maintenance, annual card fees, Venmo fees, and possible **double charges**.
- **Year in review** with a simple budget planner for next year.

![Where my money goes](docs/screenshot-spending.png)

## Two ways to use it

| | How | Best for |
|---|---|---|
| **Live demo** | Open **https://reanrodrigues19.github.io/local-expense-tracker/** and click *Load the fake sample data* | Trying it in 10 seconds |
| **Download** | [Releases](https://github.com/reanrodrigues19/local-expense-tracker/releases) > download `local-expense-tracker.zip` > unzip > double-click `index.html` | Your real statements, fully offline |

Both are the same app. Even in the live demo, your files are read inside your browser and never uploaded. For real statements, the download is the most private choice: it works with Wi-Fi off.

## 🔒 Privacy, in plain words

| Promise | How |
|---|---|
| Nothing leaves your computer | Files are read by JavaScript in your browser tab. There is no server and no analytics. |
| The browser enforces it | The page carries a Content Security Policy with `connect-src 'none'`, so the browser itself blocks any network request the page tries to make. |
| No third-party code from the internet | The only library, Mozilla's pdf.js, is bundled in `app/vendor/`. Nothing is loaded from a CDN. |
| Statement text can't run as code | Everything from your files is inserted as plain text, never as HTML. |
| Your statements never end up on GitHub | `.gitignore` blocks every `.pdf`, `.csv` and spreadsheet, except the fake ones in `sample-data/`. |

Your data is saved in the browser's local storage on this computer. Use **Export backup** on the Import page now and then, because clearing your browser data erases it. Turn on **FileVault** (Mac) or **BitLocker** (Windows) so the disk is encrypted.

## Getting your files

| Source | Where to download |
|---|---|
| Bank / credit card | Your bank's website > Statements > download each month as PDF. Many banks also offer CSV ("Download activity"), which is even more accurate. |
| Venmo | venmo.com > Statements > pick a month > Download CSV. |
| Splitwise | Open a group or friend > Settings (gear) > Export as spreadsheet. |

## How it works

```
local-expense-tracker/
├── index.html              The app. Double-click to open.
├── app/
│   ├── tracker.js          The brains: reading files, categories, subscriptions, fees
│   ├── app.js              The five screens and charts
│   ├── styles.css          Look and feel (light and dark mode)
│   ├── sample-data.js      Fake sample files, packed for the demo button
│   └── vendor/pdfjs/       Mozilla pdf.js, for reading PDF text
├── sample-data/            FAKE statements used for the demo and tests
├── tests/                  Automated checks:  node --test
├── scripts/                Packs sample-data/ into app/sample-data.js
├── docs/                   Screenshots
└── .github/workflows/      Tests, live demo, and download zip, built automatically
```

1. **Read.** pdf.js pulls text out of each PDF page and rebuilds the lines. CSVs are read directly.
2. **Find transactions.** Any line that starts with a date and ends with an amount. Summary lines like "New balance" are skipped. The statement period fills in missing years, including December to January.
3. **Money in or out.** On card statements a minus or "CR" means a payment or refund. On bank statements words like payroll, deposit and refund mean money in.
4. **Clean store names.** `SQ *BLUE BOTTLE COFFEE #1234 CA` becomes `BLUE BOTTLE COFFEE`, so the same store groups across months.
5. **Categorize.** Your saved rules first, then 155 keywords (for example `ULTA` → Beauty), else *Uncategorized* for you to fix once.
6. **Save.** Each row gets a fingerprint, so importing the same file twice never creates duplicates.
7. **Analyze.** Subscriptions = same store, steady rhythm (weekly to yearly), about the same price, at least 3 charges (2 for yearly).

**Double counting is avoided** by ignoring card payments and transfers between your own accounts, skipping Venmo transfers to your bank, and for Splitwise only counting expenses **someone else paid** (if you paid, it's already on your card).

## Choices I made (and you can change)

1. **Ulta and Sephora share a "Beauty" category**, and Amazon is its own. Compare Ulta vs Sephora in *Top stores*, or make a rule.
2. **"Outdoors & Sports"** covers REI, Backcountry, ski passes, bike shops and national parks.
3. **Rent, phone and utilities** count as spending but show as *Recurring bills*, not subscriptions.
4. **PDF reading is generic.** It works on most statements. If a bank's PDF imports 0 rows or wrong signs, use that bank's CSV download instead, or open an issue with the bank's name (never upload a real statement).
5. **No AI model yet.** Categorizing uses keyword rules, so it's instant, private and predictable.

## Ideas for next versions

- Local, in-browser AI categorization for unknown stores (still offline)
- Password-encrypted storage
- Bank-specific PDF readers
- Monthly budget alerts

## Development

No build step. Edit the files and refresh the page.

```bash
node --test                          # run the tests (Node 18+)
node scripts/embed-sample-data.mjs   # after changing files in sample-data/
```

Version 1 was written in Python + Streamlit. It was rewritten in plain JavaScript so it needs no install at all. The Python version is in the git history.

Built with plain JavaScript, hand-drawn SVG charts, and [pdf.js](https://mozilla.github.io/pdf.js/) (Apache 2.0). MIT license.
