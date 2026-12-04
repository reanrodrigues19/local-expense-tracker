// Run with:  node --test
// Uses only the FAKE files in sample-data/. No dependencies needed.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const T = require("../app/tracker.js");

const SAMPLES = path.join(__dirname, "..", "sample-data");
const read = (f) => fs.readFileSync(path.join(SAMPLES, f), "utf8");

// Text as pdf.js gives it for a card and a bank statement (one line per row).
const CARD = `SAMPLE BANK VISA CREDIT CARD
Statement Period: 01/01/2026 - 01/31/2026
Credit Limit: $15,000.00    Minimum Payment Due: $35.00
Date      Description      Amount
01/03     NETFLIX.COM 866-579-7172 CA     $15.49
01/05     SQ *BLUE BOTTLE COFFEE SAN FRANCISCO CA    $6.25
01/21     FOREIGN TRANSACTION FEE    $7.47
01/25     AUTOPAY PAYMENT - THANK YOU    -$1,234.56
Total transactions this period: 4`;
const BANK = `SAMPLE BANK CHECKING
Statement Period: 01/01/2026 - 01/31/2026
12/31     ACME CORP PAYROLL DIRECT DEP    +4,200.00    16,200.00
01/01     ZELLE TO PARKVIEW APARTMENTS RENT    2,850.00    13,350.00
01/28     MONTHLY MAINTENANCE FEE    12.00    13,338.00
01/31     ENDING BALANCE    13,338.00`;

test("amounts", () => {
  assert.equal(T.parseAmount("$1,234.56"), 1234.56);
  assert.equal(T.parseAmount("(12.00)"), -12);
  assert.equal(T.parseAmount("12.00 CR"), -12);
  assert.equal(T.parseAmount("- $25.00"), -25);
  assert.equal(T.parseAmount(""), null);
});

test("dates", () => {
  assert.equal(T.parseDate("01/15", 2026), "2026-01-15");
  assert.equal(T.parseDate("1/5/26"), "2026-01-05");
  assert.equal(T.parseDate("Jan 5, 2026"), "2026-01-05");
  assert.equal(T.parseDate("02/30", 2026), null);
});

test("merchant names and categories", () => {
  assert.ok(T.cleanMerchant("SQ *BLUE BOTTLE COFFEE SAN FRANCISCO CA").startsWith("BLUE BOTTLE COFFEE"));
  assert.equal(T.cleanMerchant("NETFLIX.COM 866-579-7172 CA"), "NETFLIX.COM");
  assert.equal(T.categorize("ULTA BEAUTY"), "Beauty");
  assert.equal(T.categorize("SEPHORA.COM"), "Beauty");
  assert.equal(T.categorize("AMAZON.COM"), "Amazon");
  assert.equal(T.categorize("UBER EATS"), "Food Delivery");
  assert.equal(T.categorize("UBER *TRIP"), "Rideshare & Transit");
  assert.equal(T.categorize("BLUE BOTTLE COFFEE"), "Coffee"); // "COFFEE" is not a fee
  assert.equal(T.categorize("ANNUAL MEMBERSHIP FEE"), "Fees & Interest");
  assert.equal(T.categorize("REI"), "Outdoors & Sports");
  assert.equal(T.categorize("PREISS"), "Uncategorized"); // whole-word match only
  assert.equal(T.categorize("WHATEVER", "", { WHATEVER: "Ski trips" }), "Ski trips");
});

test("card statement text", () => {
  const rows = T.parseStatementText(CARD);
  assert.equal(rows.length, 4);
  assert.deepEqual(rows.map((r) => r.amount), [15.49, 6.25, 7.47, -1234.56]);
  assert.equal(rows[0].date, "2026-01-03");
});

test("bank statement text: signs, balance column, year rollover", () => {
  const rows = T.parseStatementText(BANK);
  assert.equal(rows.length, 3); // ENDING BALANCE skipped
  assert.equal(rows[0].date, "2025-12-31"); // December line on a January statement
  assert.equal(rows[0].amount, -4200); // money in
  assert.equal(rows[1].amount, 2850); // first amount, not the balance
});

test("file type detection", () => {
  assert.equal(T.detectKind("x.pdf", "%PDF-1.4"), "pdf");
  assert.equal(T.detectKind("v.csv", read("venmo-sample.csv")), "venmo");
  assert.equal(T.detectKind("s.csv", read("splitwise-sample.csv")), "splitwise");
  assert.equal(T.detectKind("b.csv", "Date,Description,Amount\n01/02/2026,X,1.00"), "bank_csv");
});

test("bank CSV guesses the sign", () => {
  const rows = T.parseBankCSV('Transaction Date,Description,Amount\n01/02/2026,STARBUCKS,-5.00\n01/03/2026,"TARGET, INC",-20.00\n01/04/2026,PAYROLL,1000.00\n');
  assert.deepEqual(rows.map((r) => r.amount), [5, 20, -1000]);
  assert.equal(rows[1].description, "TARGET, INC");
});

test("Venmo: payments count, bank transfers don't, fees kept", () => {
  const rows = T.parseVenmo(read("venmo-sample.csv"));
  assert.ok(rows.length > 20);
  assert.ok(!rows.some((r) => /Standard Transfer/.test(r.description)));
  assert.ok(rows.some((r) => r.fee === 3.6));
  assert.ok(rows.some((r) => r.amount < 0)); // money received
});

test("Splitwise: only what others paid, no settle-ups", () => {
  const rows = T.parseSplitwise(read("splitwise-sample.csv"), "Sample User");
  assert.ok(rows.length > 0);
  assert.ok(rows.every((r) => r.amount > 0));
  assert.ok(!rows.some((r) => /Settle up/.test(r.description)));
});

test("re-importing gives the same ids, identical rows stay separate", () => {
  const raw = [{ date: "2026-01-01", description: "COFFEE", amount: 5, fee: 0 }, { date: "2026-01-01", description: "COFFEE", amount: 5, fee: 0 }];
  const a = T.prepare(raw, "Visa", "f"), b = T.prepare(raw, "Visa", "f");
  assert.notEqual(a[0].id, a[1].id);
  assert.deepEqual(a.map((t) => t.id), b.map((t) => t.id));
});

// A year of made-up card + bank data for the insight checks.
function year() {
  const rows = [];
  for (let m = 1; m <= 12; m++) {
    const mm = String(m).padStart(2, "0");
    rows.push({ date: `2026-${mm}-03`, description: "NETFLIX.COM", amount: m >= 6 ? 17.99 : 15.49, fee: 0 });
    rows.push({ date: `2026-${mm}-08`, description: "SPOTIFY USA", amount: 11.99, fee: 0 });
    if (m <= 8) rows.push({ date: `2026-${mm}-20`, description: "HULU", amount: 17.99, fee: 0 });
    rows.push({ date: `2026-${mm}-01`, description: "ZELLE TO PARKVIEW APARTMENTS RENT", amount: 2850, fee: 0 });
    rows.push({ date: `2026-${mm}-25`, description: "AUTOPAY PAYMENT - THANK YOU", amount: -500, fee: 0 });
  }
  rows.push({ date: "2026-07-29", description: "OVERDRAFT FEE", amount: 35, fee: 0 });
  rows.push({ date: "2026-11-27", description: "AMAZON.COM*9X2PL", amount: 349.99, fee: 0 });
  rows.push({ date: "2026-11-28", description: "AMAZON.COM*9X2PL", amount: 349.99, fee: 0 });
  return T.prepare(rows, "Visa", "f");
}

test("subscriptions: found, price increase, stopped, rent is a bill", () => {
  const subs = Object.fromEntries(T.findSubscriptions(year()).map((x) => [x.merchant, x]));
  assert.equal(subs["NETFLIX.COM"].frequency, "Monthly");
  assert.ok(subs["NETFLIX.COM"].priceIncrease > 0);
  assert.equal(subs["HULU"].active, false);
  assert.equal(subs["SPOTIFY USA"].type, "Subscription");
  assert.equal(subs["ZELLE TO PARKVIEW APARTMENTS RENT"].type, "Bill");
});

test("card payments are not spending; fees and double charges are flagged", () => {
  const tx = year();
  assert.ok(!T.spending(tx).some((t) => t.category === "Transfers & Card Payments"));
  assert.ok(T.findFees(tx).some((f) => /OVERDRAFT/.test(f.description)));
  assert.ok(T.findDuplicates(tx).some((d) => d.merchant.startsWith("AMAZON")));
});
