/*
 * Local Expense Tracker: all the "thinking" lives in this file.
 *   1. Categorize   keyword rules + your own saved rules
 *   2. Parse        PDF text lines, bank CSV, Venmo CSV, Splitwise CSV
 *   3. Insights     subscriptions, fees, double charges, budget
 *
 * Plain JavaScript with no dependencies. It runs in your browser (and in Node for tests).
 * Nothing here talks to the internet.
 *
 * A transaction looks like:
 *   { id, date: "YYYY-MM-DD", description, merchant, amount, category, source, sourceFile, fee }
 *   amount > 0 = money you spent, amount < 0 = money in (refunds, income).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Tracker = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // ------------------------------------------------------------------ 1. categorize

  // Not spending: moving your own money around, or money coming in.
  const NOT_SPENDING = new Set(["Transfers & Card Payments", "Income"]);

  // Keyword -> category. First match wins, so specific words come first.
  const KEYWORD_RULES = [
    ["PAYMENT THANK YOU", "Transfers & Card Payments"],
    ["AUTOPAY", "Transfers & Card Payments"],
    ["AUTOMATIC PAYMENT", "Transfers & Card Payments"],
    ["CARD PAYMENT", "Transfers & Card Payments"],
    ["ONLINE TRANSFER", "Transfers & Card Payments"],
    ["TRANSFER TO", "Transfers & Card Payments"],
    ["TRANSFER FROM", "Transfers & Card Payments"],
    ["PAYROLL", "Income"],
    ["DIRECT DEP", "Income"],
    ["INTEREST PAID", "Income"],
    ["INTEREST CHARGE", "Fees & Interest"],
    ["LATE FEE", "Fees & Interest"],
    ["ANNUAL FEE", "Fees & Interest"],
    ["FOREIGN TRANSACTION", "Fees & Interest"],
    ["OVERDRAFT", "Fees & Interest"],
    ["ATM FEE", "Fees & Interest"],
    ["SERVICE FEE", "Fees & Interest"],
    ["MAINTENANCE FEE", "Fees & Interest"],
    ["MONTHLY FEE", "Fees & Interest"],
    ["AMAZON", "Amazon"],
    ["AMZN", "Amazon"],
    ["PRIME VIDEO", "Subscriptions & Streaming"],
    ["ULTA", "Beauty"],
    ["SEPHORA", "Beauty"],
    ["UNITED", "Flights"],
    ["DELTA AIR", "Flights"],
    ["AMERICAN AIR", "Flights"],
    ["SOUTHWEST", "Flights"],
    ["ALASKA AIR", "Flights"],
    ["JETBLUE", "Flights"],
    ["FRONTIER", "Flights"],
    ["SPIRIT AIR", "Flights"],
    ["AIR CANADA", "Flights"],
    ["EXPEDIA", "Travel & Lodging"],
    ["AIRBNB", "Travel & Lodging"],
    ["VRBO", "Travel & Lodging"],
    ["MARRIOTT", "Travel & Lodging"],
    ["HILTON", "Travel & Lodging"],
    ["HYATT", "Travel & Lodging"],
    ["HOTEL", "Travel & Lodging"],
    ["BOOKING.COM", "Travel & Lodging"],
    ["HERTZ", "Travel & Lodging"],
    ["ENTERPRISE RENT", "Travel & Lodging"],
    ["REI", "Outdoors & Sports"],
    ["BACKCOUNTRY", "Outdoors & Sports"],
    ["EPIC PASS", "Outdoors & Sports"],
    ["VAIL", "Outdoors & Sports"],
    ["IKON", "Outdoors & Sports"],
    ["ALTERRA", "Outdoors & Sports"],
    ["PATAGONIA", "Outdoors & Sports"],
    ["BIKE", "Outdoors & Sports"],
    ["CYCLE", "Outdoors & Sports"],
    ["SKI", "Outdoors & Sports"],
    ["NATIONAL PARK", "Outdoors & Sports"],
    ["RECREATION.GOV", "Outdoors & Sports"],
    ["STRAVA", "Subscriptions & Streaming"],
    ["ALLTRAILS", "Subscriptions & Streaming"],
    ["NETFLIX", "Subscriptions & Streaming"],
    ["SPOTIFY", "Subscriptions & Streaming"],
    ["HULU", "Subscriptions & Streaming"],
    ["DISNEY", "Subscriptions & Streaming"],
    ["HBO", "Subscriptions & Streaming"],
    ["MAX.COM", "Subscriptions & Streaming"],
    ["YOUTUBE", "Subscriptions & Streaming"],
    ["APPLE.COM/BILL", "Subscriptions & Streaming"],
    ["ICLOUD", "Subscriptions & Streaming"],
    ["GOOGLE STORAGE", "Subscriptions & Streaming"],
    ["GOOGLE *", "Subscriptions & Streaming"],
    ["CHATGPT", "Subscriptions & Streaming"],
    ["OPENAI", "Subscriptions & Streaming"],
    ["CLAUDE.AI", "Subscriptions & Streaming"],
    ["ANTHROPIC", "Subscriptions & Streaming"],
    ["ADOBE", "Subscriptions & Streaming"],
    ["AUDIBLE", "Subscriptions & Streaming"],
    ["PATREON", "Subscriptions & Streaming"],
    ["NYTIMES", "Subscriptions & Streaming"],
    ["PELOTON", "Health & Fitness"],
    ["DOORDASH", "Food Delivery"],
    ["UBER EATS", "Food Delivery"],
    ["UBEREATS", "Food Delivery"],
    ["GRUBHUB", "Food Delivery"],
    ["POSTMATES", "Food Delivery"],
    ["INSTACART", "Groceries"],
    ["WHOLE FOODS", "Groceries"],
    ["WHOLEFDS", "Groceries"],
    ["TRADER JOE", "Groceries"],
    ["SAFEWAY", "Groceries"],
    ["KROGER", "Groceries"],
    ["COSTCO", "Groceries"],
    ["SPROUTS", "Groceries"],
    ["PUBLIX", "Groceries"],
    ["ALDI", "Groceries"],
    ["WEGMANS", "Groceries"],
    ["H-E-B", "Groceries"],
    ["QFC", "Groceries"],
    ["FRED MEYER", "Groceries"],
    ["GROCERY", "Groceries"],
    ["MARKET", "Groceries"],
    ["STARBUCKS", "Coffee"],
    ["BLUE BOTTLE", "Coffee"],
    ["PEET", "Coffee"],
    ["DUNKIN", "Coffee"],
    ["COFFEE", "Coffee"],
    ["CAFE", "Coffee"],
    ["RESTAURANT", "Restaurants"],
    ["CHIPOTLE", "Restaurants"],
    ["SWEETGREEN", "Restaurants"],
    ["MCDONALD", "Restaurants"],
    ["TACO", "Restaurants"],
    ["PIZZA", "Restaurants"],
    ["SUSHI", "Restaurants"],
    ["GRILL", "Restaurants"],
    ["KITCHEN", "Restaurants"],
    ["BAR ", "Restaurants"],
    ["BREWING", "Restaurants"],
    ["TST*", "Restaurants"],
    ["UBER", "Rideshare & Transit"],
    ["LYFT", "Rideshare & Transit"],
    ["CLIPPER", "Rideshare & Transit"],
    ["PARKING", "Gas & Auto"],
    ["SHELL", "Gas & Auto"],
    ["CHEVRON", "Gas & Auto"],
    ["EXXON", "Gas & Auto"],
    ["ARCO", "Gas & Auto"],
    ["76 ", "Gas & Auto"],
    ["TESLA SUPERCHARGER", "Gas & Auto"],
    ["GEICO", "Gas & Auto"],
    ["PROGRESSIVE", "Gas & Auto"],
    ["VERIZON", "Utilities & Phone"],
    ["AT&T", "Utilities & Phone"],
    ["T-MOBILE", "Utilities & Phone"],
    ["COMCAST", "Utilities & Phone"],
    ["XFINITY", "Utilities & Phone"],
    ["PG&E", "Utilities & Phone"],
    ["ELECTRIC", "Utilities & Phone"],
    ["RENT", "Rent & Housing"],
    ["LEASING", "Rent & Housing"],
    ["APARTMENTS", "Rent & Housing"],
    ["CVS", "Health & Fitness"],
    ["WALGREENS", "Health & Fitness"],
    ["PHARMACY", "Health & Fitness"],
    ["GYM", "Health & Fitness"],
    ["EQUINOX", "Health & Fitness"],
    ["CLASSPASS", "Health & Fitness"],
    ["YOGA", "Health & Fitness"],
    ["TARGET", "Shopping"],
    ["WALMART", "Shopping"],
    ["BEST BUY", "Shopping"],
    ["NORDSTROM", "Shopping"],
    ["ETSY", "Shopping"],
    ["APPLE STORE", "Shopping"],
    ["TICKETMASTER", "Entertainment"],
    ["AMC", "Entertainment"],
    ["CINEMA", "Entertainment"],
    ["STEAM", "Entertainment"]
  ];
  // Short keywords that must match as whole words ("REI" should not match "PREIS").
  const WHOLE_WORD = new Set(["REI", "SKI", "AMC", "CVS", "QFC", "HBO"]);

  const ALL_CATEGORIES = Array.from(
    new Set([...KEYWORD_RULES.map((r) => r[1]), "Shared with Friends", "Uncategorized", "Other"])
  ).sort();

  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  // "SQ *BLUE BOTTLE COFFEE #1234 SAN FRANCISCO CA" -> "BLUE BOTTLE COFFEE SAN FRANCISCO"
  function cleanMerchant(description) {
    let s = String(description).toUpperCase().trim();
    s = s.replace(/^(SQ \*|SQ\*|TST\* ?|SP \*|SP\*|PAYPAL \*|PP\*|PY \*|DD \*|POS |DEBIT CARD PURCHASE |PURCHASE AUTHORIZED ON \d\d\/\d\d )/, "");
    s = s.replace(/\s+\(?\d{3}\)?[-. ]?\d{3}-?\d{4}\b.*$/, ""); // trailing phone numbers
    s = s.replace(/\s+[A-Z]{2}$/, ""); // trailing state code
    s = s.replace(/[#*]\s*\w*\d\w*/g, " "); // store numbers like #1234
    s = s.replace(/\b\d{4,}\b/g, " "); // long digit runs (order ids)
    s = s.replace(/\.COM\b.*$/, ".COM");
    s = s.replace(/\s{2,}/g, " ").replace(/^[\s\-*#]+|[\s\-*#]+$/g, "");
    return s || String(description).toUpperCase().trim();
  }

  function categorize(merchant, description = "", rules = {}) {
    if (rules && Object.prototype.hasOwnProperty.call(rules, merchant)) return rules[merchant];
    const text = ` ${merchant} | ${String(description).toUpperCase()} `;
    if (/\bFEES?\b/.test(text) && !/PAYMENT THANK YOU|AUTOPAY/.test(text)) return "Fees & Interest";
    for (const [keyword, category] of KEYWORD_RULES) {
      if (WHOLE_WORD.has(keyword)) {
        if (new RegExp(`\\b${esc(keyword)}\\b`).test(text)) return category;
      } else if (text.includes(keyword)) {
        return category;
      }
    }
    return "Uncategorized";
  }

  // ------------------------------------------------------------------ 2. parse
  const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
  const AMOUNT_RE = /\(?-?\$?\s?\d{1,3}(?:,\d{3})*\.\d{2}\)?(?:\s?(?:CR|DR|-))?/g;
  const LINE_RE = new RegExp(
    "^\\s*(\\d{1,2}/\\d{1,2}(?:/\\d{2,4})?|\\d{4}-\\d{2}-\\d{2}|(?:" + MONTHS.join("|") + ")[A-Z]*\\.?\\s+\\d{1,2}(?:,?\\s+\\d{4})?)" +
      "(?:\\s+\\d{1,2}/\\d{1,2}(?:/\\d{2,4})?)?" + // optional second "post date"
      "\\s+(.+)$",
    "i"
  );
  // Words that mean money came IN on a bank statement.
  const CREDIT_WORDS = /DEPOSIT|PAYROLL|DIRECT DEP|REFUND|RETURN|REVERSAL|INTEREST PAID|CASHBACK|CASH BACK|TRANSFER FROM|ZELLE FROM|VENMO CASHOUT|CREDIT(?! CARD)|PAYMENT THANK YOU|PAYMENT RECEIVED|AUTOPAY PAYMENT/i;
  // Lines that look like transactions but are summary rows.
  const SKIP_WORDS = /BALANCE|TOTAL|PREVIOUS|MINIMUM PAYMENT|PAYMENT DUE|CREDIT LIMIT|AVAILABLE|STATEMENT|PAGE \d|BEGINNING|ENDING|SUMMARY|ANNUAL PERCENTAGE/i;

  /** "$1,234.56" -> 1234.56, "(12.00)" -> -12, "12.00 CR" -> -12, "- $25.00" -> -25 */
  function parseAmount(text) {
    if (text === null || text === undefined) return null;
    const s = String(text).trim().toUpperCase();
    if (!s) return null;
    const negative = s.startsWith("-") || s.startsWith("(") || s.endsWith("CR") || s.endsWith("-");
    const digits = s.replace(/[^\d.]/g, "");
    if (!digits || (digits.match(/\./g) || []).length > 1) return null;
    const v = Number(digits);
    if (!Number.isFinite(v)) return null;
    return negative ? -v : v;
  }

  const pad = (n) => String(n).padStart(2, "0");
  const iso = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
  function validDate(y, m, d) {
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  }

  /** Parse "01/15", "01/15/26", "01/15/2026", "2026-01-15", "Jan 15" or "Jan 15, 2026" into "YYYY-MM-DD". */
  function parseDate(text, defaultYear) {
    const t = String(text).trim().replace(/[.,]/g, "");
    let y, m, d, mm;
    if ((mm = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) [y, m, d] = [+mm[1], +mm[2], +mm[3]];
    else if ((mm = t.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/))) {
      [m, d] = [+mm[1], +mm[2]];
      y = mm[3] ? (mm[3].length === 2 ? 2000 + +mm[3] : +mm[3]) : defaultYear;
    } else if ((mm = t.match(/^([A-Za-z]{3})[A-Za-z]*\s+(\d{1,2})(?:\s+(\d{4}))?$/))) {
      m = MONTHS.indexOf(mm[1].toUpperCase()) + 1;
      d = +mm[2];
      y = mm[3] ? +mm[3] : defaultYear;
    } else return null;
    y = y || new Date().getFullYear();
    if (!m || !validDate(y, m, d)) return null;
    return iso(y, m, d);
  }

  /** Statement closing date, so "MM/DD" dates get the right year. */
  function statementEnd(text) {
    const found = [];
    for (const mm of text.matchAll(/(\d{1,2}\/\d{1,2}\/\d{2,4})/g)) {
      const d = parseDate(mm[1]);
      if (d && d >= "2000" && d < "2100") found.push(d);
    }
    for (const mm of text.matchAll(new RegExp("((?:" + MONTHS.join("|") + ")[A-Z]*\\.?\\s+\\d{1,2},?\\s+\\d{4})", "gi"))) {
      const d = parseDate(mm[1]);
      if (d) found.push(d);
    }
    return found.length ? found.sort().at(-1) : null;
  }

  const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);

  /**
   * Turn the text of a statement (one line per row) into transactions.
   * accountType: "credit card", "bank" or "auto".
   */
  function parseStatementText(text, accountType = "auto") {
    if (accountType === "auto") {
      // Only card statements show a credit limit or a minimum payment.
      accountType = /CREDIT LIMIT|MINIMUM PAYMENT|CARDMEMBER|CARD MEMBER SINCE/i.test(text) ? "credit card" : "bank";
    }
    const end = statementEnd(text);
    const endYear = end ? +end.slice(0, 4) : undefined;
    const rows = [];
    for (const line of text.split(/\r?\n/)) {
      const m = line.match(LINE_RE);
      if (!m) continue;
      const rest = m[2];
      const amounts = [...rest.matchAll(AMOUNT_RE)];
      if (!amounts.length) continue;
      // Description = text before the first amount. On bank lines with 2+ amounts the
      // last one is usually the running balance, so we use the first.
      const first = amounts[0];
      const desc = rest.slice(0, first.index).replace(/^[\s.$+]+|[\s.$+]+$/g, "").replace(/\s{2,}/g, " ");
      if (desc.length < 2 || SKIP_WORDS.test(desc)) continue;
      let amt = parseAmount(first[0]);
      if (amt === null) continue;
      let date = parseDate(m[1], endYear);
      if (!date) continue;
      // Statement spans Dec -> Jan: a December date on a January statement is last year.
      if (end && date > end && daysBetween(end, date) > 31) date = (+date.slice(0, 4) - 1) + date.slice(4);

      const raw = first[0].trim().toUpperCase();
      let explicit = raw.startsWith("-") || raw.startsWith("(") || raw.endsWith("CR") || raw.endsWith("-");
      if (rest.slice(Math.max(0, first.index - 2), first.index).trim().endsWith("+")) {
        amt = -Math.abs(amt); // "+1,200.00" on a bank statement = money in
        explicit = true;
      }
      let spent;
      if (accountType === "credit card") spent = amt; // charge positive, payment/refund negative
      else if (explicit) spent = amt;
      else if (CREDIT_WORDS.test(desc)) spent = -Math.abs(amt);
      else spent = Math.abs(amt);
      rows.push({ date, description: desc, amount: round2(spent), fee: 0 });
    }
    return rows;
  }

  const round2 = (x) => Math.round(x * 100) / 100;

  /** Small CSV reader that handles quotes. Returns an array of string arrays. */
  function parseCSV(text) {
    text = String(text).replace(/^﻿/, "");
    const rows = [];
    let row = [], cell = "", q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
        else if (c === '"') q = false;
        else cell += c;
      } else if (c === '"') q = true;
      else if (c === ",") { row.push(cell); cell = ""; }
      else if (c === "\n" || c === "\r") {
        if (c === "\r" && text[i + 1] === "\n") i++;
        row.push(cell); rows.push(row); row = []; cell = "";
      } else cell += c;
    }
    if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
    return rows.filter((r) => r.some((c) => c.trim() !== ""));
  }

  /** CSV rows -> objects, starting at the first row that contains `mustHave` (Venmo has junk lines first). */
  function csvObjects(text, mustHave) {
    const rows = parseCSV(text);
    let start = 0;
    if (mustHave) {
      start = rows.findIndex((r) => r.some((c) => c.trim().toLowerCase() === mustHave.toLowerCase()));
      if (start < 0) return null;
    }
    const head = rows[start].map((h) => h.trim());
    return { head, rows: rows.slice(start + 1).map((r) => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? "").trim()]))) };
  }

  function toIsoDate(s) {
    if (!s) return null;
    const m = String(s).match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return `${m[1]}-${m[2]}-${m[3]}`;
    return parseDate(String(s).split(/[ T]/)[0]);
  }

  function parseVenmo(text) {
    const csv = csvObjects(text, "Datetime");
    if (!csv) throw new Error("This does not look like a Venmo statement CSV (no 'Datetime' column).");
    const out = [];
    for (const r of csv.rows) {
      if (!r.Datetime) continue;
      if (r.Status && !/Complete|Issued/i.test(r.Status)) continue;
      if (/Transfer/i.test(r.Type || "")) continue; // transfers to your bank are not spending
      const amt = parseAmount(r["Amount (total)"]);
      const date = toIsoDate(r.Datetime);
      if (amt === null || !date) continue;
      const other = (amt < 0 ? r.To : r.From) || "someone";
      const note = (r.Note || "").trim();
      const description = `Venmo ${amt < 0 ? "to" : "from"} ${other}${note ? ": " + note : ""}`;
      const fee = Math.abs(parseAmount(r["Amount (fee)"]) || 0);
      out.push({ date, description, amount: round2(-amt), fee }); // Venmo "- $25" = you paid
    }
    return out;
  }

  const SPLITWISE_FIXED = ["Date", "Description", "Category", "Cost", "Currency"];

  function splitwisePeople(text) {
    const csv = csvObjects(text);
    return csv.head.filter((h) => !SPLITWISE_FIXED.includes(h));
  }

  /**
   * Splitwise: each person column is that person's net for the expense (positive = owed money).
   * To avoid double counting with card statements we keep only expenses SOMEONE ELSE paid
   * (your column is negative); your share = minus your column. If you paid, it's already on your card.
   */
  function parseSplitwise(text, yourName) {
    const csv = csvObjects(text);
    const people = csv.head.filter((h) => !SPLITWISE_FIXED.includes(h));
    const col = matchName(yourName, people);
    if (!col) throw new Error(`Could not find your name. People in this file: ${people.join(", ")}`);
    const out = [];
    for (const r of csv.rows) {
      if ((r.Category || "").toLowerCase() === "payment") continue; // settle-ups, not spending
      const date = toIsoDate(r.Date);
      const net = parseAmount(r[col]);
      if (!date || net === null || net >= 0) continue;
      out.push({ date, description: `Splitwise: ${r.Description} (${r.Category})`, amount: round2(-net), fee: 0 });
    }
    return out;
  }

  function matchName(name, options) {
    const n = String(name || "").trim().toLowerCase();
    const exact = options.find((o) => o.toLowerCase() === n);
    if (exact) return exact;
    if (n) {
      const loose = options.find((o) => o.toLowerCase().includes(n) || o.toLowerCase().split(" ")[0] === n.split(" ")[0]);
      if (loose) return loose;
    }
    return options.length === 1 ? options[0] : null;
  }

  /**
   * Most banks offer a CSV download. Guess which columns are which.
   * flipSign: banks disagree on whether purchases are + or -. null = guess (mostly negative -> flip).
   */
  function parseBankCSV(text, flipSign = null) {
    const csv = csvObjects(text);
    const lower = csv.head.map((h) => h.toLowerCase());
    const pick = (...names) => {
      for (const n of names) {
        const i = lower.findIndex((h) => h.includes(n));
        if (i >= 0) return csv.head[i];
      }
      return null;
    };
    const cDate = pick("transaction date", "trans date", "posting date", "post date", "date");
    const cDesc = pick("description", "merchant", "payee", "name", "memo");
    const cAmt = pick("amount");
    const cDebit = pick("debit", "withdrawal");
    const cCredit = pick("credit", "deposit");
    if (!cDate || !cDesc || !(cAmt || cDebit)) throw new Error("Could not find Date, Description and Amount columns in this CSV.");
    let out = csv.rows.map((r) => {
      let amount;
      if (cAmt) amount = parseAmount(r[cAmt]);
      else amount = Math.abs(parseAmount(r[cDebit]) || 0) - Math.abs((cCredit && parseAmount(r[cCredit])) || 0);
      return { date: toIsoDate(r[cDate]), description: r[cDesc], amount, fee: 0 };
    }).filter((r) => r.date && r.amount !== null);
    if (cAmt) {
      if (flipSign === null) flipSign = out.length > 0 && out.filter((r) => r.amount < 0).length / out.length > 0.5;
      if (flipSign) out = out.map((r) => ({ ...r, amount: -r.amount }));
    }
    return out.map((r) => ({ ...r, amount: round2(r.amount) }));
  }

  /** Guess the file type: "pdf", "venmo", "splitwise" or "bank_csv". */
  function detectKind(filename, headText) {
    if (/\.pdf$/i.test(filename) || String(headText).startsWith("%PDF")) return "pdf";
    const head = String(headText).slice(0, 4000);
    if (head.includes("Datetime") && (head.includes("Amount (total)") || head.includes("Venmo"))) return "venmo";
    if (head.replace(/^﻿/, "").startsWith("Date,Description,Category,Cost,Currency")) return "splitwise";
    return "bank_csv";
  }

  /** Short stable fingerprint, so importing the same file twice never creates duplicates. */
  function fingerprint(s) {
    // FNV-1a 64-bit, written as two 32-bit halves. Fast and plenty for de-duplication.
    let h1 = 0x811c9dc5, h2 = 0x01000193;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 16777619) >>> 0;
      h2 = Math.imul(h2 ^ c, 2246822519) >>> 0;
    }
    return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
  }

  /** Add merchant, category, source and a duplicate-proof id to parsed rows. */
  function prepare(rows, source, sourceFile, rules = {}) {
    const seen = new Map();
    return rows.map((r) => {
      const merchant = cleanMerchant(r.description);
      let category = categorize(merchant, r.description, rules);
      if ((source === "Venmo" || source === "Splitwise") && category === "Uncategorized") category = "Shared with Friends";
      const key = `${r.date}|${r.description.trim().toUpperCase()}|${r.amount.toFixed(2)}|${source}`;
      const n = seen.get(key) || 0; // two genuine identical coffees on one day both survive
      seen.set(key, n + 1);
      return { id: fingerprint(key + "|" + n), date: r.date, description: r.description, merchant, amount: r.amount, category, source, sourceFile, fee: r.fee || 0, manual: false };
    });
  }

  // ------------------------------------------------------------------ 3. insights
  const FEE_WORDS = /\bFEE\b|INTEREST CHARGE|FINANCE CHARGE|FOREIGN TRANSACTION|FOREIGN TRANS|OVERDRAFT|\bNSF\b|LATE (?:FEE|CHARGE)|ANNUAL FEE|MEMBERSHIP FEE|SERVICE CHARGE|MAINTENANCE|ATM (?:FEE|SURCHARGE)|CASH ADVANCE|RETURNED ITEM|CONVENIENCE FEE|INSTANT TRANSFER/i;
  const FREQUENCIES = [["Weekly", 7, 2], ["Every 2 weeks", 14, 3], ["Monthly", 30.4, 5], ["Every 3 months", 91, 10], ["Yearly", 365, 20]];
  const PER_YEAR = { Weekly: 52, "Every 2 weeks": 26, Monthly: 12, "Every 3 months": 4, Yearly: 1 };
  // Recurring charges in these categories are bills, not "subscriptions you might forget".
  const BILL_CATEGORIES = new Set(["Rent & Housing", "Utilities & Phone", "Fees & Interest", "Shared with Friends", "Gas & Auto", "Income"]);

  const spending = (tx) => tx.filter((t) => t.amount > 0 && !NOT_SPENDING.has(t.category));
  const median = (xs) => {
    const s = [...xs].sort((a, b) => a - b), n = s.length;
    return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : 0;
  };
  const groupBy = (xs, f) => xs.reduce((m, x) => { const k = f(x); (m.get(k) || m.set(k, []).get(k)).push(x); return m; }, new Map());
  const mode = (xs) => [...groupBy(xs, (x) => x).entries()].sort((a, b) => b[1].length - a[1].length)[0][0];
  const sum = (xs) => xs.reduce((a, b) => a + b, 0);

  /** Same merchant, steady rhythm, about the same price. */
  function findSubscriptions(tx) {
    if (!tx.length) return [];
    const latest = tx.map((t) => t.date).sort().at(-1);
    const out = [];
    for (const [merchant, g0] of groupBy(spending(tx), (t) => t.merchant)) {
      const g = [...g0].sort((a, b) => a.date.localeCompare(b.date));
      if (g.length < 2) continue;
      const gaps = g.slice(1).map((t, i) => daysBetween(g[i].date, t.date));
      const mg = median(gaps);
      const f = FREQUENCIES.find(([, days, tol]) => Math.abs(mg - days) <= tol);
      if (!f) continue;
      const [freq, days] = f;
      if (freq !== "Yearly" && g.length < 3) continue; // need 3 charges (2 for yearly)
      const amounts = g.map((t) => t.amount);
      const typical = median(amounts);
      // Prices must be steady: within 20% of typical (small price bumps are fine).
      if (amounts.filter((a) => Math.abs(a - typical) > 0.2 * typical + 1).length / amounts.length > 0.25) continue;
      // Most gaps should match the rhythm (a few skipped months are fine).
      if (gaps.filter((x) => Math.abs(x - days) <= Math.max(days * 0.25, 3)).length / gaps.length < 0.6) continue;
      const firstAmt = amounts[0], last = amounts.at(-1);
      const change = Math.abs(last - firstAmt) >= 0.5 ? round2(last - firstAmt) : 0;
      const category = mode(g.map((t) => t.category));
      out.push({
        merchant, frequency: freq, typical: round2(typical), latest: round2(last),
        perYear: round2(last * PER_YEAR[freq]), times: g.length,
        firstSeen: g[0].date, lastCharged: g.at(-1).date,
        priceIncrease: change > 0 ? change : 0,
        active: daysBetween(g.at(-1).date, latest) <= days * 1.5,
        category, type: BILL_CATEGORIES.has(category) ? "Bill" : "Subscription",
      });
    }
    return out.sort((a, b) => b.perYear - a.perYear);
  }

  function feeReason(desc) {
    const d = desc.toUpperCase();
    if (d.includes("FOREIGN")) return "Foreign transaction fee. A no-foreign-fee card would avoid this.";
    if (d.includes("INTEREST") || d.includes("FINANCE CHARGE")) return "Interest. You carried a balance on this card.";
    if (d.includes("LATE")) return "Late payment fee. Autopay would avoid this.";
    if (d.includes("OVERDRAFT") || /\bNSF\b/.test(d)) return "Overdraft fee. Ask the bank to waive it and turn on low-balance alerts.";
    if (d.includes("ANNUAL") || d.includes("MEMBERSHIP")) return "Annual card fee. Check if the card's perks are worth it.";
    if (d.includes("ATM")) return "ATM fee. Use in-network ATMs.";
    if (d.includes("MAINTENANCE") || d.includes("SERVICE") || d.includes("MONTHLY")) return "Account maintenance fee. Often waived with direct deposit or a minimum balance.";
    if (d.includes("CASH ADVANCE")) return "Cash advance. High fees and interest from day one.";
    return "Looks like a fee.";
  }

  /** Bank fees, interest, foreign transaction fees, and Venmo fees. */
  function findFees(tx) {
    const fees = tx
      .filter((t) => t.amount > 0 && (FEE_WORDS.test(t.description) || t.category === "Fees & Interest"))
      .map((t) => ({ date: t.date, description: t.description, amount: t.amount, source: t.source, why: feeReason(t.description) }));
    const venmo = tx.filter((t) => t.fee > 0).map((t) => ({ date: t.date, description: t.description, amount: t.fee, source: t.source, why: "Venmo charged a fee (often instant transfer or credit card funding)." }));
    return [...fees, ...venmo].sort((a, b) => b.date.localeCompare(a.date));
  }

  /** Same merchant, same amount, within 2 days. Could be a double charge. */
  function findDuplicates(tx) {
    const out = [];
    for (const [, g0] of groupBy(spending(tx), (t) => t.merchant + "|" + t.amount)) {
      const g = [...g0].sort((a, b) => a.date.localeCompare(b.date));
      for (let i = 1; i < g.length; i++) {
        if (daysBetween(g[i - 1].date, g[i].date) <= 2) out.push({ date: g[i].date, merchant: g[i].merchant, amount: g[i].amount, source: g[i].source, why: `Same charge also on ${g[i - 1].date}` });
      }
    }
    return out.sort((a, b) => b.date.localeCompare(a.date));
  }

  /** Total per category, and the average per month (months that have data). */
  function categoryTotals(tx) {
    const s = spending(tx);
    const months = Math.max(new Set(s.map((t) => t.date.slice(0, 7))).size, 1);
    return [...groupBy(s, (t) => t.category)]
      .map(([category, g]) => ({ category, total: round2(sum(g.map((t) => t.amount))), avgMonth: round2(sum(g.map((t) => t.amount)) / months) }))
      .sort((a, b) => b.total - a.total);
  }

  function monthlyTotals(tx) {
    return [...groupBy(spending(tx), (t) => t.date.slice(0, 7))]
      .map(([month, g]) => ({ month, total: round2(sum(g.map((t) => t.amount))) }))
      .sort((a, b) => a.month.localeCompare(b.month));
  }

  function topMerchants(tx, n = 15) {
    return [...groupBy(spending(tx), (t) => t.merchant)]
      .map(([merchant, g]) => ({ merchant, total: round2(sum(g.map((t) => t.amount))), visits: g.length }))
      .sort((a, b) => b.total - a.total).slice(0, n);
  }

  return {
    NOT_SPENDING, KEYWORD_RULES, ALL_CATEGORIES, cleanMerchant, categorize,
    parseAmount, parseDate, parseStatementText, parseCSV, parseVenmo, parseSplitwise, splitwisePeople, parseBankCSV, detectKind,
    fingerprint, prepare,
    spending, findSubscriptions, findFees, findDuplicates, categoryTotals, monthlyTotals, topMerchants, sum, round2,
  };
});
