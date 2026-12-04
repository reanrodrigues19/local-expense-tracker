/*
 * The screens. Logic lives in tracker.js; this file only reads files, saves data, and draws pages.
 * Data is saved in this browser's local storage, on this computer only.
 */
(function () {
  "use strict";
  const T = window.Tracker;
  const STORE_KEY = "local-expense-tracker.v1";

  // ------------------------------------------------------------------ storage
  let db = load();
  function load() {
    try {
      const d = JSON.parse(localStorage.getItem(STORE_KEY) || "null");
      if (d && Array.isArray(d.transactions)) return { rules: {}, budget: {}, ...d };
    } catch (e) { /* storage blocked or corrupt: start fresh */ }
    return { transactions: [], rules: {}, budget: {} };
  }
  function save() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(db)); }
    catch (e) { alertBox("Could not save in this browser (storage full or blocked). Use Export backup to keep your data."); }
  }
  function addTransactions(rows) {
    const have = new Set(db.transactions.map((t) => t.id));
    const fresh = rows.filter((r) => !have.has(r.id));
    db.transactions.push(...fresh);
    save();
    return fresh.length;
  }

  // ------------------------------------------------------------------ tiny DOM helper
  // h("div", {class: "x"}, "text", child) builds elements. Text is always set as text, never as HTML,
  // so nothing inside a statement file can run as code.
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === false || v === null || v === undefined) continue;
      if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else if (k === "class") el.className = v;
      else if (k === "value") el.value = v;
      else if (k === "checked") el.checked = v;
      else el.setAttribute(k, v === true ? "" : v);
    }
    for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) el.append(kid instanceof Node ? kid : String(kid));
    return el;
  }
  const svgNS = "http://www.w3.org/2000/svg";
  function s(tag, attrs, ...kids) {
    const el = document.createElementNS(svgNS, tag);
    for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, v);
    for (const kid of kids.flat()) if (kid !== null && kid !== undefined) el.append(kid instanceof Node ? kid : String(kid));
    return el;
  }
  const money = (x) => "$" + Math.round(x).toLocaleString("en-US");
  const money2 = (x) => "$" + Number(x).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const main = document.getElementById("main");
  // Replace the page content. Skips empty parts and flattens lists.
  function show(...kids) { main.replaceChildren(...kids.flat(Infinity).filter((k) => k !== null && k !== undefined && k !== false)); }
  function alertBox(msg) { main.prepend(h("div", { class: "alert" }, msg)); }
  function metric(label, value, title) { return h("div", { class: "metric", title }, h("div", { class: "label" }, label), h("div", { class: "value" }, value)); }
  function table(cols, rows) {
    // cols: [{key, label, num, fmt, wrap}]
    return h("div", { class: "table-wrap" }, h("table", {},
      h("thead", {}, h("tr", {}, cols.map((c) => h("th", { class: c.num ? "num" : "" }, c.label)))),
      h("tbody", {}, rows.map((r) => h("tr", {}, cols.map((c) => {
        const v = c.fmt ? c.fmt(r[c.key], r) : r[c.key];
        return h("td", { class: (c.num ? "num " : "") + (c.wrap ? "wrap" : "") }, v);
      }))))));
  }

  // ------------------------------------------------------------------ filters (period + accounts)
  const state = { page: "import", period: "last12", accounts: null };
  function filtered() {
    let tx = db.transactions;
    if (!tx.length) return tx;
    if (state.period === "last12") {
      const latest = tx.reduce((m, t) => (t.date > m ? t.date : m), "");
      const d = new Date(latest + "T00:00:00Z");
      d.setUTCMonth(d.getUTCMonth() - 12);
      const cutoff = d.toISOString().slice(0, 10);
      tx = tx.filter((t) => t.date > cutoff);
    } else {
      tx = tx.filter((t) => t.date.startsWith(state.period));
    }
    if (state.accounts) tx = tx.filter((t) => state.accounts.has(t.source));
    return tx;
  }
  function renderFilters() {
    const box = document.getElementById("filters");
    box.hidden = !db.transactions.length;
    if (!db.transactions.length) return;
    const years = [...new Set(db.transactions.map((t) => t.date.slice(0, 4)))].sort().reverse();
    const period = document.getElementById("period");
    period.replaceChildren(h("option", { value: "last12" }, "Last 12 months"), ...years.map((y) => h("option", { value: y }, y)));
    if (![...period.options].some((o) => o.value === state.period)) state.period = "last12";
    period.value = state.period;
    period.onchange = () => { state.period = period.value; render(); };
    const sources = [...new Set(db.transactions.map((t) => t.source))].sort();
    if (state.accounts) for (const a of [...state.accounts]) if (!sources.includes(a)) state.accounts.delete(a);
    const acc = document.getElementById("accounts");
    acc.replaceChildren(...sources.map((src) => h("label", { class: "check" },
      h("input", { type: "checkbox", checked: !state.accounts || state.accounts.has(src), onchange: (e) => {
        if (!state.accounts) state.accounts = new Set(sources);
        e.target.checked ? state.accounts.add(src) : state.accounts.delete(src);
        render();
      } }), src)));
  }

  // ------------------------------------------------------------------ reading files
  const readText = (file) => file.text();
  async function pdfText(file) {
    const data = new Uint8Array(await file.arrayBuffer());
    // The worker script is already loaded on this page, so pdf.js runs here without a network or a separate worker.
    const doc = await window.pdfjsLib.getDocument({ data, isEvalSupported: false, disableFontFace: true, useSystemFonts: false }).promise;
    const lines = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      // Group text pieces into lines by their height on the page, then read each line left to right.
      const rows = new Map();
      for (const it of content.items) {
        if (!it.str || !it.str.trim()) continue;
        const y = Math.round(it.transform[5] / 2);
        (rows.get(y) || rows.set(y, []).get(y)).push(it);
      }
      for (const y of [...rows.keys()].sort((a, b) => b - a)) {
        const items = rows.get(y).sort((a, b) => a.transform[4] - b.transform[4]);
        let line = "", lastEnd = null;
        for (const it of items) {
          const x = it.transform[4];
          if (lastEnd !== null) line += x - lastEnd > 6 ? "   " : x - lastEnd > 0.5 ? " " : "";
          line += it.str;
          lastEnd = x + (it.width || 0);
        }
        lines.push(line);
      }
    }
    return lines.join("\n");
  }
  async function parseFile(f) {
    if (f.kind === "pdf") return T.parseStatementText(await pdfText(f.file), f.accountType);
    const text = await readText(f.file);
    if (f.kind === "venmo") return T.parseVenmo(text);
    if (f.kind === "splitwise") return T.parseSplitwise(text, f.person);
    return T.parseBankCSV(text);
  }
  async function inspect(file) {
    const head = file.name.toLowerCase().endsWith(".pdf") ? "%PDF" : await file.slice(0, 4000).text();
    const kind = T.detectKind(file.name, head);
    const f = { file, kind, accountType: "auto", source: { venmo: "Venmo", splitwise: "Splitwise" }[kind] || file.name.replace(/\.[^.]+$/, "").slice(0, 30) };
    if (kind === "splitwise") { f.people = T.splitwisePeople(await file.text()); f.person = f.people[0]; }
    return f;
  }

  // ------------------------------------------------------------------ page: import
  let pending = [];
  function pageImport() {
    const tx = db.transactions;
    const input = h("input", { type: "file", multiple: true, accept: ".pdf,.csv", hidden: true, onchange: (e) => addFiles(e.target.files) });
    const zone = h("div", { class: "dropzone", onclick: () => input.click(),
      ondragover: (e) => { e.preventDefault(); zone.classList.add("over"); },
      ondragleave: () => zone.classList.remove("over"),
      ondrop: (e) => { e.preventDefault(); zone.classList.remove("over"); addFiles(e.dataTransfer.files); } },
      h("strong", {}, "Drop statement files here, or click to choose"),
      h("div", { class: "muted" }, "PDF bank and card statements, bank CSV downloads, Venmo CSV, Splitwise export"), input);
    const list = h("div", {});
    pending.forEach((f, i) => list.append(fileCard(f, i)));
    const importBtn = pending.length ? h("button", { class: "btn primary", onclick: importAll }, `Import ${pending.length} file(s)`) : null;

    const imported = summarizeFiles(tx);
    show(
      h("h2", {}, "Import statements"),
      h("p", {}, "Files are read inside this browser. Importing the same file twice is safe, duplicates are skipped."),
      !tx.length ? h("p", {}, h("button", { class: "btn", onclick: loadSamples }, "👀 Just exploring? Load the fake sample data")) : null,
      zone, list, importBtn,
      imported.length ? [
        h("h3", {}, "Already imported"),
        table([{ key: "source", label: "Account" }, { key: "file", label: "File" }, { key: "rows", label: "Rows", num: true }, { key: "from", label: "From" }, { key: "to", label: "To" },
          { key: "file", label: "", fmt: (file) => h("button", { class: "btn danger", onclick: () => { db.transactions = db.transactions.filter((t) => t.sourceFile !== file); save(); render(); } }, "Remove") }], imported),
      ] : null,
      h("h3", {}, "Your data"),
      h("p", { class: "muted" }, "Your data lives only in this browser on this computer. Export a backup now and then: clearing browser data would erase it."),
      h("div", { class: "row" },
        h("button", { class: "btn", onclick: exportBackup }, "Export backup"),
        h("button", { class: "btn", onclick: () => restoreInput.click() }, "Restore backup"),
        tx.length ? h("button", { class: "btn danger", onclick: () => { if (confirm("Delete ALL your data from this app?")) { db = { transactions: [], rules: {}, budget: {} }; save(); render(); } } }, "Delete everything") : null),
    );
  }
  const restoreInput = h("input", { type: "file", accept: ".json", hidden: true, onchange: async (e) => {
    try {
      const d = JSON.parse(await e.target.files[0].text());
      if (!Array.isArray(d.transactions)) throw new Error("not a backup file");
      db = { rules: {}, budget: {}, ...d }; save(); render();
    } catch (err) { alertBox("That file is not a backup from this app."); }
  } });
  document.body.append(restoreInput);
  function exportBackup() {
    const blob = new Blob([JSON.stringify(db, null, 1)], { type: "application/json" });
    const a = h("a", { href: URL.createObjectURL(blob), download: `expense-tracker-backup-${new Date().toISOString().slice(0, 10)}.json` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  function summarizeFiles(tx) {
    const m = new Map();
    for (const t of tx) {
      const k = t.source + "|" + t.sourceFile;
      const r = m.get(k) || { source: t.source, file: t.sourceFile, rows: 0, from: t.date, to: t.date };
      r.rows++; if (t.date < r.from) r.from = t.date; if (t.date > r.to) r.to = t.date;
      m.set(k, r);
    }
    return [...m.values()].sort((a, b) => a.source.localeCompare(b.source) || a.file.localeCompare(b.file));
  }
  async function addFiles(files) {
    for (const file of files) pending.push(await inspect(file));
    render();
    for (const f of pending) if (!f.preview) await previewFile(f);
  }
  async function previewFile(f) {
    try { f.preview = await parseFile(f); f.error = null; }
    catch (e) { f.preview = []; f.error = e.message || String(e); }
    if (state.page === "import") render();
  }
  function fileCard(f, i) {
    const names = { pdf: "PDF statement", venmo: "Venmo", splitwise: "Splitwise", bank_csv: "Bank / card CSV" };
    return h("div", { class: "card" },
      h("div", { class: "row" },
        h("strong", {}, `📄 ${f.file.name}`), h("span", { class: "muted" }, names[f.kind]),
        h("button", { class: "btn", onclick: () => { pending.splice(i, 1); render(); } }, "Skip")),
      h("div", { class: "row" },
        h("label", {}, "Account name (e.g. Chase Sapphire)", h("input", { type: "text", value: f.source, oninput: (e) => { f.source = e.target.value; } })),
        f.kind === "pdf" ? h("label", {}, "Account type", h("select", { onchange: (e) => { f.accountType = e.target.value; f.preview = null; previewFile(f); } },
          ["auto", "credit card", "bank"].map((o) => h("option", { value: o, selected: o === f.accountType }, o)))) : null,
        f.kind === "splitwise" ? h("label", {}, "Which person is you?", h("select", { onchange: (e) => { f.person = e.target.value; f.preview = null; previewFile(f); } },
          f.people.map((p) => h("option", { value: p, selected: p === f.person }, p)))) : null),
      f.error ? h("p", { class: "err" }, "Could not read this file: " + f.error)
        : !f.preview ? h("p", { class: "muted" }, "Reading…")
        : !f.preview.length ? h("div", { class: "alert" }, "No transactions found. This bank's layout may need its own reader. Try the bank's CSV download instead.")
        : [h("p", { class: "muted" }, `Found ${f.preview.length} transactions. First few:`),
           table([{ key: "date", label: "Date" }, { key: "description", label: "Description", wrap: true }, { key: "amount", label: "Amount", num: true, fmt: money2 }], f.preview.slice(0, 6))]);
  }
  async function importAll() {
    const msgs = [];
    for (const f of pending) {
      if (!f.preview) await previewFile(f);
      if (f.error || !f.preview.length) continue;
      const rows = T.prepare(f.preview, f.source.trim() || "Account", f.file.name, db.rules);
      const n = addTransactions(rows);
      msgs.push(`${f.file.name}: ${n} new transactions (${rows.length - n} already imported)`);
    }
    pending = [];
    render();
    msgs.reverse().forEach((m) => main.prepend(h("div", { class: "ok" }, m)));
  }
  async function loadSamples() {
    show(h("h2", {}, "Loading the fake sample data…"), h("p", { class: "muted" }, "Reading 24 PDF statements and 2 CSV files. This takes a few seconds."));
    await new Promise((r) => setTimeout(r, 30));
    const files = (window.SAMPLE_FILES || []).map((x) => {
      const bytes = Uint8Array.from(atob(x.b64), (c) => c.charCodeAt(0));
      return new File([bytes], x.name);
    });
    for (const file of files) {
      const f = await inspect(file);
      if (f.kind === "pdf") f.source = file.name.includes("credit") ? "Sample Visa" : "Sample Checking";
      if (f.kind === "splitwise") f.person = "Sample User";
      f.preview = await parseFile(f);
      addTransactions(T.prepare(f.preview, f.source, file.name, db.rules));
    }
    render();
  }

  // ------------------------------------------------------------------ page: review
  const review = { cat: null, search: "" };
  function pageReview(tx) {
    const cats = [...new Set(tx.map((t) => t.category))].sort();
    if (review.cat === null) review.cat = cats.includes("Uncategorized") ? "Uncategorized" : "All";
    let view = review.cat === "All" ? tx : tx.filter((t) => t.category === review.cat);
    if (review.search) view = view.filter((t) => t.description.toLowerCase().includes(review.search.toLowerCase()));
    view = [...view].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 500);
    const allCats = [...new Set([...T.ALL_CATEGORIES, ...db.transactions.map((t) => t.category), ...Object.values(db.rules)])].sort();
    const remember = new Set();

    const rows = view.map((t) => {
      const box = h("input", { type: "checkbox", title: "Always use this category for this store", onchange: (e) => (e.target.checked ? remember.add(t.id) : remember.delete(t.id)) });
      const sel = h("select", { onchange: (e) => {
        const cat = e.target.value;
        if (box.checked) setRule(t.merchant, cat);
        else { t.category = cat; t.manual = true; save(); }
        renderFilters();
      } }, allCats.map((c) => h("option", { value: c, selected: c === t.category }, c)));
      return { ...t, sel, box };
    });
    show(
      h("h2", {}, "Review & re-categorize"),
      h("p", {}, "Change a category and it saves right away. Tick ", h("strong", {}, "Remember"), " first to use that category for every transaction from the same store, now and in future imports."),
      h("div", { class: "row" },
        h("label", {}, "Show category", h("select", { onchange: (e) => { review.cat = e.target.value; render(); } },
          ["All", ...cats].map((c) => h("option", { value: c, selected: c === review.cat }, c)))),
        h("label", {}, "Search", h("input", { type: "text", value: review.search, onchange: (e) => { review.search = e.target.value; render(); } }))),
      table([{ key: "date", label: "Date" }, { key: "merchant", label: "Store" }, { key: "amount", label: "Amount", num: true, fmt: money2 },
        { key: "sel", label: "Category" }, { key: "box", label: "Remember" }, { key: "source", label: "Account" }, { key: "description", label: "Original text", wrap: true }], rows),
      view.length === 500 ? h("p", { class: "muted" }, "Showing the 500 most recent. Use the filters to narrow down.") : null,
      h("details", {}, h("summary", {}, "Create a new category"),
        (() => {
          const name = h("input", { type: "text", placeholder: "e.g. Ski trips" });
          const store = h("select", {}, [...new Set(tx.map((t) => t.merchant))].sort().map((m) => h("option", { value: m }, m)));
          return h("div", { class: "row" }, h("label", {}, "Category name", name), h("label", {}, "Use it for store", store),
            h("button", { class: "btn", onclick: () => { if (name.value.trim()) { setRule(store.value, name.value.trim()); render(); } } }, "Create & apply"));
        })()),
      Object.keys(db.rules).length ? h("details", {}, h("summary", {}, `My saved rules (${Object.keys(db.rules).length})`),
        table([{ key: "merchant", label: "Store" }, { key: "category", label: "Category" },
          { key: "merchant", label: "", fmt: (m) => h("button", { class: "btn danger", onclick: () => { delete db.rules[m]; save(); render(); } }, "Delete rule") }],
          Object.entries(db.rules).map(([merchant, category]) => ({ merchant, category })))) : null,
    );
  }
  function setRule(merchant, category) {
    db.rules[merchant] = category;
    for (const t of db.transactions) if (t.merchant === merchant) t.category = category;
    save();
  }

  // ------------------------------------------------------------------ charts (hand-drawn SVG, no libraries)
  function barChart(items, { label, value, width = 760 }) {
    const rowH = 26, left = 190, right = 80, max = Math.max(...items.map(value), 1);
    const H = items.length * rowH + 8;
    return s("svg", { viewBox: `0 0 ${width} ${H}`, width: "100%", role: "img", "aria-label": "Spending by category" },
      items.map((it, i) => {
        const w = (value(it) / max) * (width - left - right), y = i * rowH + 4;
        return s("g", {},
          s("text", { x: left - 8, y: y + 15, "text-anchor": "end" }, label(it)),
          s("rect", { x: left, y: y + 3, width: Math.max(w, 1), height: rowH - 8, rx: 3, fill: "var(--bar)" }),
          s("text", { x: left + w + 6, y: y + 15, class: "quiet" }, money(value(it))));
      }));
  }
  function columnChart(items, { label, value, width = 760, height = 240 }) {
    const pad = { l: 56, r: 12, t: 12, b: 28 }, max = Math.max(...items.map(value), 1);
    const step = niceStep(max / 4), top = Math.ceil(max / step) * step;
    const iw = width - pad.l - pad.r, ih = height - pad.t - pad.b, bw = iw / Math.max(items.length, 1);
    const Y = (v) => pad.t + ih - (v / top) * ih;
    const ticks = []; for (let v = 0; v <= top + 1e-9; v += step) ticks.push(v);
    return s("svg", { viewBox: `0 0 ${width} ${height}`, width: "100%", role: "img", "aria-label": "Spending per month" },
      ticks.map((v) => s("g", {}, s("line", { x1: pad.l, x2: width - pad.r, y1: Y(v), y2: Y(v), class: "grid" }),
        s("text", { x: pad.l - 6, y: Y(v) + 4, "text-anchor": "end", class: "quiet" }, money(v)))),
      items.map((it, i) => s("g", {},
        s("rect", { x: pad.l + i * bw + bw * 0.15, y: Y(value(it)), width: bw * 0.7, height: Math.max(pad.t + ih - Y(value(it)), 0), rx: 3, fill: "var(--bar)" },
          s("title", {}, `${label(it)}: ${money(value(it))}`)),
        s("text", { x: pad.l + i * bw + bw / 2, y: height - 8, "text-anchor": "middle", class: "quiet" }, label(it)))));
  }
  function niceStep(x) {
    const p = Math.pow(10, Math.floor(Math.log10(Math.max(x, 1)))), n = x / p;
    return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
  }
  const monthName = (ym) => ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][+ym.slice(5, 7) - 1] + " " + ym.slice(2, 4);

  // ------------------------------------------------------------------ page: where my money goes
  function pageSpending(tx) {
    const spend = T.spending(tx);
    const months = Math.max(new Set(spend.map((t) => t.date.slice(0, 7))).size, 1);
    const total = T.sum(spend.map((t) => t.amount));
    const cats = T.categoryTotals(tx);
    const unc = T.sum(spend.filter((t) => t.category === "Uncategorized").map((t) => t.amount));
    const biggest = [...spend].sort((a, b) => b.amount - a.amount).slice(0, 15);
    show(
      h("h2", {}, "Where my money goes"),
      h("div", { class: "metrics" }, metric("Total spent", money(total)), metric("Per month (avg)", money(total / months)),
        metric("Transactions", spend.length.toLocaleString()), metric("Uncategorized", money(unc), "Fix these on the Review page for a more accurate picture.")),
      h("h3", {}, "Spending by category"),
      barChart(cats, { label: (c) => c.category, value: (c) => c.total }),
      h("h3", {}, "Month by month"),
      columnChart(T.monthlyTotals(tx), { label: (m) => monthName(m.month), value: (m) => m.total }),
      h("div", { class: "two" },
        h("div", {}, h("h3", {}, "Top 15 stores"),
          table([{ key: "merchant", label: "Store" }, { key: "visits", label: "Visits", num: true }, { key: "total", label: "Total", num: true, fmt: money }], T.topMerchants(tx))),
        h("div", {}, h("h3", {}, "Biggest single purchases"),
          table([{ key: "date", label: "Date" }, { key: "merchant", label: "Store" }, { key: "amount", label: "Amount", num: true, fmt: money }], biggest))),
    );
  }

  // ------------------------------------------------------------------ page: subscriptions & fees
  const subCols = [{ key: "merchant", label: "Store" }, { key: "frequency", label: "How often" }, { key: "typical", label: "Typical", num: true, fmt: money2 },
    { key: "latest", label: "Latest", num: true, fmt: money2 }, { key: "perYear", label: "Per year", num: true, fmt: money2 }, { key: "times", label: "Times", num: true },
    { key: "lastCharged", label: "Last charged" }, { key: "active", label: "Still active?", fmt: (a) => (a ? "Probably" : "Maybe stopped") }, { key: "category", label: "Category" }];
  function pageSubs(tx) {
    const all = T.findSubscriptions(tx);
    const subs = all.filter((x) => x.type === "Subscription"), bills = all.filter((x) => x.type === "Bill");
    const fees = T.findFees(tx), dups = T.findDuplicates(tx);
    show(
      h("h2", {}, "Subscriptions & hidden fees"),
      h("div", { class: "metrics" }, metric("Subscriptions found", subs.length),
        metric("Active subscriptions per year", money(T.sum(subs.filter((x) => x.active).map((x) => x.perYear)))),
        metric("Fees & interest paid", money(T.sum(fees.map((f) => f.amount))))),
      h("h3", {}, "🔁 Subscriptions"),
      h("p", { class: "muted" }, "Same store, steady rhythm, about the same price. For each one ask: do I still use this?"),
      subs.filter((x) => x.priceIncrease > 0).map((x) => h("div", { class: "alert" }, h("strong", {}, x.merchant), ` price went up by ${money2(x.priceIncrease)} (now ${money2(x.latest)}, ${x.frequency.toLowerCase()}).`)),
      subs.length ? table(subCols, subs) : h("p", {}, "None found yet. Import a few months of statements."),
      bills.length ? h("details", {}, h("summary", {}, `Recurring bills (${bills.length}): rent, phone, utilities and other regular payments`), table(subCols, bills)) : null,
      h("h3", {}, "⚠️ Fees and interest"),
      fees.length ? table([{ key: "date", label: "Date" }, { key: "description", label: "Description" }, { key: "amount", label: "Amount", num: true, fmt: money2 },
        { key: "source", label: "Account" }, { key: "why", label: "Why it's flagged", wrap: true }], fees) : h("div", { class: "ok" }, "No fees found. Nice."),
      h("h3", {}, "👯 Possible double charges"),
      dups.length ? [h("p", { class: "muted" }, "Same store and amount within 2 days. Often fine (two coffees), sometimes a billing mistake."),
        table([{ key: "date", label: "Date" }, { key: "merchant", label: "Store" }, { key: "amount", label: "Amount", num: true, fmt: money2 }, { key: "source", label: "Account" }, { key: "why", label: "Why" }], dups)]
        : h("div", { class: "ok" }, "No likely double charges."),
    );
  }

  // ------------------------------------------------------------------ page: year in review
  function pageYear(tx) {
    const spend = T.spending(tx);
    const total = T.sum(spend.map((t) => t.amount));
    const income = -T.sum(tx.filter((t) => t.category === "Income").map((t) => t.amount));
    const subs = T.findSubscriptions(tx).filter((x) => x.type === "Subscription");
    const fees = T.findFees(tx);
    const cats = T.categoryTotals(tx);
    const monthly = T.monthlyTotals(tx);
    const top = monthly.reduce((m, x) => (!m || x.total > m.total ? x : m), null);
    const plan = cats.map((c) => ({ ...c, target: db.budget[c.category] ?? Math.round(c.avgMonth / 10) * 10 }));
    const savings = h("div", { class: "value" });
    const updateSavings = () => { savings.textContent = money(Math.max(T.sum(plan.map((p) => (p.avgMonth - p.target) * 12)), 0)); };
    updateSavings();
    show(
      h("h2", {}, `Year in review: ${state.period === "last12" ? "last 12 months" : state.period}`),
      h("div", { class: "metrics" }, metric("Total spent", money(total)), metric("Income seen", money(income), "Only what shows up in the bank statements you imported."),
        metric("Subscriptions per year", money(T.sum(subs.filter((x) => x.active).map((x) => x.perYear)))), metric("Fees & interest", money(T.sum(fees.map((f) => f.amount))))),
      h("h3", {}, "Total spending per month"),
      columnChart(monthly, { label: (m) => monthName(m.month), value: (m) => m.total }),
      h("h3", {}, "Highlights"),
      h("ul", {},
        cats[0] ? h("li", {}, "Your biggest category was ", h("strong", {}, cats[0].category), ` at ${money(cats[0].total)} (${Math.round((cats[0].total / total) * 100)}% of spending).`) : null,
        cats.slice(1, 3).map((c) => h("li", {}, "Then ", h("strong", {}, c.category), ` (${money(c.total)}).`)),
        top ? h("li", {}, "Your most expensive month was ", h("strong", {}, monthName(top.month)), ` (${money(top.total)}).`) : null,
        subs.length ? h("li", {}, `You have ${subs.length} subscriptions. Cancelling the ones you don't use is the easiest win.`) : null),
      h("h3", {}, "Plan next year"),
      h("p", {}, "The starting point is your monthly average. Type your target for next year. It saves as you type."),
      table([{ key: "category", label: "Category" }, { key: "avgMonth", label: "This year, per month", num: true, fmt: money },
        { key: "target", label: "Target per month", num: true, fmt: (v, r) => h("input", { type: "number", min: 0, step: 10, value: v, style: "width:110px;text-align:right",
          oninput: (e) => { r.target = Number(e.target.value) || 0; db.budget[r.category] = r.target; save(); updateSavings(); } }) }], plan),
      h("div", { class: "metrics" }, h("div", { class: "metric" }, h("div", { class: "label" }, "If you hit these targets, you'd save per year"), savings)),
      h("button", { class: "btn", onclick: () => downloadCSV(tx) }, "Download these transactions (CSV)"),
    );
  }
  function downloadCSV(tx) {
    const cols = ["date", "merchant", "description", "amount", "category", "source", "sourceFile", "fee"];
    const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const csv = [cols.join(","), ...tx.map((t) => cols.map((c) => q(t[c])).join(","))].join("\n");
    const a = h("a", { href: URL.createObjectURL(new Blob([csv], { type: "text/csv" })), download: "transactions.csv" });
    a.click();
  }

  // ------------------------------------------------------------------ router
  function render() {
    renderFilters();
    for (const b of document.querySelectorAll("#nav button")) b.classList.toggle("active", b.dataset.page === state.page);
    const tx = filtered();
    if (state.page !== "import" && !tx.length) {
      show(h("h2", {}, "No transactions yet"),
        h("p", {}, "Go to ", h("strong", {}, "1. Import files"), " first. Want to try it out? Load the fake sample data there."));
      return;
    }
    ({ import: pageImport, review: pageReview, spending: pageSpending, subs: pageSubs, year: pageYear })[state.page](tx);
    window.scrollTo(0, 0);
  }
  document.getElementById("nav").addEventListener("click", (e) => {
    const page = e.target.closest("button")?.dataset.page;
    if (page) { state.page = page; render(); }
  });
  render();
})();
