"""Local Expense Tracker. Start it with ./run.sh (Mac/Linux).

Everything stays on your computer: files are read in memory and saved to data/expenses.db.
"""
from __future__ import annotations

import pandas as pd
import plotly.express as px
import streamlit as st

from tracker import db, insights, parsers
from tracker.categorize import ALL_CATEGORIES, NOT_SPENDING
from tracker.importer import import_file

st.set_page_config(page_title="Local Expense Tracker", page_icon="💸", layout="wide")


con = db.connect()  # a fresh connection each time the page refreshes (SQLite is fast)


def money(x: float) -> str:
    return f"${x:,.0f}"


# ------------------------------------------------------------------ sidebar
st.sidebar.title("💸 Local Expense Tracker")
st.sidebar.caption("🔒 Runs only on this computer. Nothing is sent to the internet.")
page = st.sidebar.radio(
    "Go to",
    ["1. Import files", "2. Review & re-categorize", "3. Where my money goes", "4. Subscriptions & fees", "5. Year in review"],
)

all_tx = db.load_transactions(con)
if not all_tx.empty:
    years = sorted(all_tx["date"].dt.year.unique(), reverse=True)
    year = st.sidebar.selectbox("Year", ["Last 12 months"] + [str(y) for y in years])
    if year == "Last 12 months":
        cutoff = all_tx["date"].max() - pd.DateOffset(months=12)
        tx = all_tx[all_tx["date"] > cutoff]
    else:
        tx = all_tx[all_tx["date"].dt.year == int(year)]
    sources = sorted(tx["source"].unique())
    chosen = st.sidebar.multiselect("Accounts", sources, default=sources)
    tx = tx[tx["source"].isin(chosen)]
else:
    tx = all_tx
    year = "Last 12 months"


def need_data() -> bool:
    if tx.empty:
        st.info("No transactions yet. Go to **1. Import files** first. Want to try it out? Import the files in the `sample-data` folder.")
        return True
    return False


# ------------------------------------------------------------------ 1. import
if page.startswith("1"):
    st.header("Import statements")
    st.write(
        "Drop in PDF bank or credit card statements, bank CSV downloads, a **Venmo** statement CSV, "
        "or a **Splitwise** export. Files are read on this computer. Importing the same file twice is safe, duplicates are skipped."
    )
    if all_tx.empty and st.button("👀 Just exploring? Load the fake sample data"):
        from pathlib import Path
        samples = Path(__file__).parent / "sample-data"
        for f in sorted((samples / "pdf").glob("*.pdf")):
            import_file(con, f.name, f.read_bytes(), "Sample Visa" if "credit" in f.name else "Sample Checking", "pdf")
        import_file(con, "venmo-sample.csv", (samples / "venmo-sample.csv").read_bytes(), "Venmo", "venmo")
        import_file(con, "splitwise-sample.csv", (samples / "splitwise-sample.csv").read_bytes(), "Splitwise", "splitwise", your_name="Sample User")
        st.rerun()
    your_name = st.text_input("Your name as it appears in Splitwise / Venmo", value=st.session_state.get("your_name", ""))
    st.session_state["your_name"] = your_name
    files = st.file_uploader("Statement files", type=["pdf", "csv"], accept_multiple_files=True)
    if files:
        plan = []
        for f in files:
            data = f.getvalue()
            kind = parsers.detect_kind(f.name, data)
            with st.expander(f"📄 {f.name}  ({ {'pdf': 'PDF statement', 'venmo': 'Venmo', 'splitwise': 'Splitwise', 'bank_csv': 'Bank / card CSV'}[kind] })", expanded=True):
                c1, c2 = st.columns(2)
                default_source = {"venmo": "Venmo", "splitwise": "Splitwise"}.get(kind, f.name.rsplit(".", 1)[0][:30])
                source = c1.text_input("Account name (e.g. Chase Sapphire, BofA Checking)", value=default_source, key=f"src-{f.name}")
                opts = {}
                if kind == "pdf":
                    opts["account_type"] = c2.selectbox("Account type", ["auto", "credit card", "bank"], key=f"type-{f.name}")
                if kind in ("venmo", "splitwise"):
                    opts["your_name"] = your_name
                    if kind == "splitwise":
                        people = parsers.splitwise_people(data)
                        opts["your_name"] = c2.selectbox("Which person is you?", people,
                                                         index=next((i for i, p in enumerate(people) if your_name and your_name.lower() in p.lower()), 0),
                                                         key=f"sw-{f.name}")
                try:
                    from tracker.importer import read_file
                    preview = read_file(f.name, data, kind, **opts)
                    st.caption(f"Found {len(preview)} transactions. First few:")
                    st.dataframe(preview.head(8), hide_index=True, width="stretch")
                    if preview.empty:
                        st.warning("No transactions found. This bank's layout may need a custom reader. See README > 'My bank's PDF doesn't import'.")
                    plan.append((f.name, data, source, kind, opts))
                except Exception as e:  # noqa: BLE001 - show any parsing problem to the user
                    st.error(f"Could not read this file: {e}")
        if plan and st.button(f"Import {len(plan)} file(s)", type="primary"):
            for name, data, source, kind, opts in plan:
                found, new = import_file(con, name, data, source, kind, **opts)
                st.success(f"{name}: {new} new transactions ({found - new} already imported)")
            st.balloons()

    if not all_tx.empty:
        st.subheader("Already imported")
        summary = all_tx.groupby(["source", "source_file"]).agg(rows=("id", "count"), first=("date", "min"), last=("date", "max")).reset_index()
        st.dataframe(summary, hide_index=True, width="stretch")
        with st.expander("Remove data"):
            f = st.selectbox("Remove one imported file", summary["source_file"])
            if st.button("Remove this file's transactions"):
                st.success(f"Removed {db.delete_source_file(con, f)} transactions.")
                st.rerun()
            st.divider()
            if st.checkbox("I want to delete ALL my data from this app") and st.button("Delete everything", type="primary"):
                db.wipe_everything(con)
                st.rerun()

# ------------------------------------------------------------------ 2. review
elif page.startswith("2"):
    st.header("Review & re-categorize")
    if not need_data():
        st.write("Change any category in the table, then press **Save**. Tick *Remember* to always use that category for the merchant (past and future).")
        c1, c2, c3 = st.columns([2, 2, 1])
        cat_filter = c1.selectbox("Show category", ["All"] + sorted(tx["category"].unique()), index=(["All"] + sorted(tx["category"].unique())).index("Uncategorized") if "Uncategorized" in tx["category"].values else 0)
        search = c2.text_input("Search")
        view = tx if cat_filter == "All" else tx[tx["category"] == cat_filter]
        if search:
            view = view[view["description"].str.contains(search, case=False, regex=False)]
        view = view.head(500)
        edit = view[["id", "date", "merchant", "description", "amount", "category", "source"]].copy()
        edit["date"] = edit["date"].dt.date
        edit["remember"] = False
        edited = st.data_editor(
            edit,
            hide_index=True,
            width="stretch",
            disabled=["date", "merchant", "description", "amount", "source"],
            column_config={
                "id": None,
                "amount": st.column_config.NumberColumn(format="$%.2f"),
                "category": st.column_config.SelectboxColumn(options=sorted(set(ALL_CATEGORIES) | set(tx["category"]))),
                "remember": st.column_config.CheckboxColumn("Remember for merchant"),
            },
            key="editor",
        )
        if st.button("Save changes", type="primary"):
            changed = edited[(edited["category"] != edit["category"]) | edited["remember"]]
            n_rules = 0
            for r in changed.itertuples():
                db.set_category(con, r.id, r.category)
                if r.remember:
                    db.add_rule(con, r.merchant, r.category)
                    n_rules += 1
            st.success(f"Saved {len(changed)} change(s), {n_rules} new rule(s).")
            st.rerun()
        with st.expander("New category"):
            new_cat = st.text_input("Name, e.g. 'Ski trips'")
            merch = st.selectbox("Use it for merchant", sorted(tx["merchant"].unique()))
            if st.button("Create & apply") and new_cat:
                st.success(f"Moved {db.add_rule(con, merch, new_cat.strip())} transactions to {new_cat}.")
                st.rerun()
        rules = db.load_rules(con)
        if rules:
            with st.expander(f"My saved rules ({len(rules)})"):
                st.dataframe(pd.DataFrame(rules.items(), columns=["merchant", "category"]), hide_index=True)
                gone = st.selectbox("Delete a rule", list(rules))
                if st.button("Delete rule"):
                    db.delete_rule(con, gone)
                    st.rerun()

# ------------------------------------------------------------------ 3. where money goes
elif page.startswith("3"):
    st.header("Where my money goes")
    if not need_data():
        spend = insights.spending(tx)
        months = max(spend["date"].dt.to_period("M").nunique(), 1)
        c = st.columns(4)
        c[0].metric("Total spent", money(spend["amount"].sum()))
        c[1].metric("Per month (avg)", money(spend["amount"].sum() / months))
        c[2].metric("Transactions", f"{len(spend):,}")
        unc = spend[spend["category"] == "Uncategorized"]["amount"].sum()
        c[3].metric("Uncategorized", money(unc), help="Fix these on page 2 for a more accurate picture.")

        by_cat = spend.groupby("category", as_index=False)["amount"].sum().sort_values("amount")
        fig = px.bar(by_cat, x="amount", y="category", orientation="h", text_auto="$,.0f", title="Spending by category")
        fig.update_layout(height=max(300, 28 * len(by_cat)), xaxis_title=None, yaxis_title=None)
        st.plotly_chart(fig, width="stretch")

        m = insights.monthly_by_category(tx)
        fig2 = px.bar(m, x="month", y="amount", color="category", title="Month by month")
        fig2.update_layout(xaxis_title=None, yaxis_title=None)
        st.plotly_chart(fig2, width="stretch")

        c1, c2 = st.columns(2)
        top = spend.groupby("merchant", as_index=False).agg(total=("amount", "sum"), visits=("amount", "count")).sort_values("total", ascending=False).head(15)
        c1.subheader("Top 15 merchants")
        c1.dataframe(top, hide_index=True, width="stretch", column_config={"total": st.column_config.NumberColumn(format="$%.0f")})
        c2.subheader("Biggest single purchases")
        big = spend.nlargest(15, "amount")[["date", "merchant", "amount", "category"]]
        big["date"] = big["date"].dt.date
        c2.dataframe(big, hide_index=True, width="stretch", column_config={"amount": st.column_config.NumberColumn(format="$%.0f")})

# ------------------------------------------------------------------ 4. subscriptions & fees
elif page.startswith("4"):
    st.header("Subscriptions & hidden fees")
    if not need_data():
        subs = insights.find_subscriptions(tx)
        fees = insights.find_fees(tx)
        dups = insights.find_duplicates(tx)
        subs_only = subs[subs["Type"] == "Subscription"]
        bills = subs[subs["Type"] == "Bill"]
        active = subs_only[subs_only["Still active?"] == "Probably"]
        c = st.columns(3)
        c[0].metric("Subscriptions found", len(subs_only))
        c[1].metric("Active subscriptions cost per year", money(active["Cost per year"].sum()))
        c[2].metric("Fees & interest paid", money(fees["amount"].sum() if not fees.empty else 0))

        money_cols = {k: st.column_config.NumberColumn(format="$%.2f") for k in ["Typical charge", "Latest charge", "Cost per year", "Price went up by"]}
        st.subheader("🔁 Subscriptions")
        st.caption("Same merchant, steady rhythm, about the same price. For each one ask: do I still use this?")
        if subs_only.empty:
            st.write("None found yet. Import a few months of statements.")
        else:
            for _, r in subs_only[subs_only["Price went up by"] > 0].iterrows():
                st.warning(f"**{r['Merchant']}** price went up by ${r['Price went up by']:.2f} "
                           f"(now ${r['Latest charge']:.2f}, {r['How often'].lower()}).")
            st.dataframe(subs_only.drop(columns="Type"), hide_index=True, width="stretch", column_config=money_cols)
        if not bills.empty:
            with st.expander(f"Recurring bills ({len(bills)}): rent, phone, utilities and other regular payments"):
                st.dataframe(bills.drop(columns="Type"), hide_index=True, width="stretch", column_config=money_cols)

        st.subheader("⚠️ Fees and interest")
        if fees.empty:
            st.success("No fees found. Nice.")
        else:
            f = fees.copy()
            f["date"] = pd.to_datetime(f["date"]).dt.date
            st.dataframe(f, hide_index=True, width="stretch", column_config={"amount": st.column_config.NumberColumn(format="$%.2f")})

        st.subheader("👯 Possible double charges")
        if dups.empty:
            st.success("No likely double charges.")
        else:
            st.caption("Same merchant and amount within 2 days. Often fine (two coffees), sometimes a billing mistake.")
            st.dataframe(dups, hide_index=True, width="stretch")

# ------------------------------------------------------------------ 5. year in review
else:
    st.header(f"Year in review: {year}")
    if not need_data():
        spend = insights.spending(tx)
        income = -tx[tx["category"] == "Income"]["amount"].sum()
        subs = insights.find_subscriptions(tx)
        fees = insights.find_fees(tx)
        c = st.columns(4)
        c[0].metric("Total spent", money(spend["amount"].sum()))
        c[1].metric("Income seen", money(income), help="Only what shows up in the bank statements you imported.")
        c[2].metric("Subscriptions / yr", money(subs[(subs["Still active?"] == "Probably") & (subs["Type"] == "Subscription")]["Cost per year"].sum()))
        c[3].metric("Fees & interest", money(fees["amount"].sum() if not fees.empty else 0))

        b = insights.suggested_budget(tx)
        c1, c2 = st.columns([1, 1])
        fig = px.pie(b, names="category", values="total", hole=0.5, title="Share of spending")
        fig.update_traces(textinfo="percent+label", textposition="inside")
        c1.plotly_chart(fig, width="stretch")
        monthly = spend.set_index("date")["amount"].resample("MS").sum().reset_index()
        fig2 = px.line(monthly, x="date", y="amount", markers=True, title="Total spending per month")
        fig2.update_layout(xaxis_title=None, yaxis_title=None)
        c2.plotly_chart(fig2, width="stretch")

        st.subheader("Highlights")
        if not b.empty:
            top3 = b.head(3)
            st.markdown("\n".join(
                [f"- Your biggest category was **{top3.iloc[0]['category']}** at {money(top3.iloc[0]['total'])} ({top3.iloc[0]['total'] / b['total'].sum():.0%} of spending)."]
                + [f"- Then **{r.category}** ({money(r.total)})." for r in top3.iloc[1:].itertuples()]
                + ([f"- Your most expensive month was **{monthly.loc[monthly['amount'].idxmax(), 'date']:%B %Y}** ({money(monthly['amount'].max())})."] if len(monthly) else [])
                + ([f"- You have **{(subs['Type'] == 'Subscription').sum()}** subscriptions. Cancelling ones you don't use is the easiest win."] if (subs["Type"] == "Subscription").any() else [])
            ))

        st.subheader("Plan next year")
        st.write("Starting point is your monthly average. Type your target for next year, then save.")
        saved = db.load_budget(con)
        plan = b[["category", "avg_month"]].copy()
        plan["next_year_monthly"] = [saved.get(cat, round(v, -1)) for cat, v in zip(plan["category"], plan["avg_month"])]
        edited = st.data_editor(plan, hide_index=True, width="stretch", disabled=["category", "avg_month"],
                                column_config={"avg_month": st.column_config.NumberColumn("This year / month", format="$%.0f"),
                                               "next_year_monthly": st.column_config.NumberColumn("Target / month", format="$%.0f")})
        diff = (edited["avg_month"] - edited["next_year_monthly"]).sum() * 12
        st.metric("If you hit these targets you'd save per year", money(max(diff, 0)))
        if st.button("Save plan", type="primary"):
            db.save_budget(con, dict(zip(edited["category"], edited["next_year_monthly"])))
            st.success("Saved.")
        st.download_button("Download my transactions (CSV)", tx.to_csv(index=False).encode(), file_name=f"transactions-{year}.csv")
