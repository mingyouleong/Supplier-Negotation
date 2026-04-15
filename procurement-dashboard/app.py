import random
from typing import Dict, List, Optional

import pandas as pd
import streamlit as st

st.set_page_config(page_title="Lidl & Kaufland Supplier Negotiation Dashboard", layout="wide")

FX_RATES_FROM_USD = {
    "USD": 1.0,
    "SGD": 1.36,
    "EUR": 0.92,
    "GBP": 0.79,
    "HKD": 7.80,
}

DEFAULT_PRODUCT_BASELINES = {
    "Dairy": {"spot": 520.25, "future": 526.10, "fx": 1.36},
    "Meat": {"spot": 710.40, "future": 723.20, "fx": 1.36},
    "Packaging": {"spot": 312.90, "future": 318.50, "fx": 1.36},
    "Wheat": {"spot": 284.30, "future": 290.00, "fx": 1.36},
    "Coffee": {"spot": 193.80, "future": 199.40, "fx": 1.36},
    "Palm Oil": {"spot": 844.60, "future": 851.20, "fx": 1.36},
}


def normalize_header(value: object) -> str:
    return str(value or "").strip().lower()


def find_column(columns: List[str], preferred_keywords: List[str]) -> Optional[str]:
    for keyword in preferred_keywords:
        for col in columns:
            if keyword in col:
                return col
    return None


def convert_between_currencies(price: float, from_ccy: str, to_ccy: str) -> float:
    from_rate = FX_RATES_FROM_USD.get(from_ccy, 1.0)
    to_rate = FX_RATES_FROM_USD.get(to_ccy, 1.0)
    return (price / from_rate) * to_rate


def jitter(base: float, max_percent: float = 0.015) -> float:
    ratio = 1 + ((random.random() * 2) - 1) * max_percent
    return base * ratio


def parse_uploaded_data(df_raw: pd.DataFrame) -> pd.DataFrame:
    df = df_raw.copy()
    header_map = {col: normalize_header(col) for col in df.columns}
    normalized_cols = list(header_map.values())
    reverse_map = {v: k for k, v in header_map.items()}

    type_col_norm = find_column(
        normalized_cols,
        ["product type", "product category", "category", "commodity type", "commodity category", "type"],
    )
    item_col_norm = find_column(normalized_cols, ["product name", "product", "commodity", "item"])
    price_col_norm = find_column(normalized_cols, ["unit price", "price", "cost"])
    brand_col_norm = find_column(normalized_cols, ["brand", "manufacturer", "make"])
    supplier_col_norm = find_column(normalized_cols, ["supplier", "vendor"])
    currency_col_norm = find_column(normalized_cols, ["currency", "curr"])

    type_col = reverse_map.get(type_col_norm) if type_col_norm else None
    item_col = reverse_map.get(item_col_norm) if item_col_norm else None
    price_col = reverse_map.get(price_col_norm) if price_col_norm else None
    brand_col = reverse_map.get(brand_col_norm) if brand_col_norm else None
    supplier_col = reverse_map.get(supplier_col_norm) if supplier_col_norm else None
    currency_col = reverse_map.get(currency_col_norm) if currency_col_norm else None

    if type_col is None and item_col is None:
        return pd.DataFrame()

    product_type_series = (
        df[type_col].astype(str).str.strip()
        if type_col is not None
        else df[item_col].astype(str).str.strip()  # fallback
    )
    product_item_series = (
        df[item_col].astype(str).str.strip()
        if (item_col is not None and type_col is not None)
        else ""
    )

    unit_price_series = (
        pd.to_numeric(df[price_col].astype(str).str.replace(r"[^0-9.\-]", "", regex=True), errors="coerce")
        if price_col is not None
        else pd.Series([None] * len(df))
    )
    brand_series = (
        df[brand_col].astype(str).str.strip()
        if brand_col is not None
        else (df[supplier_col].astype(str).str.strip() if supplier_col is not None else "Unknown")
    )
    currency_series = (
        df[currency_col].astype(str).str.strip().str.upper()
        if currency_col is not None
        else "USD"
    )

    out = pd.DataFrame(
        {
            "product_type": product_type_series,
            "product_item": product_item_series,
            "unit_price": unit_price_series,
            "brand_or_supplier": brand_series.replace("", "Unknown"),
            "currency": currency_series,
        }
    )
    out = out[out["product_type"] != ""].copy()
    out["currency"] = out["currency"].where(out["currency"].isin(FX_RATES_FROM_USD.keys()), "USD")
    return out


def get_price_cards(product_type: str, product_item: str, baselines: Dict[str, Dict[str, float]]) -> List[Dict]:
    baseline = baselines.get(product_type)
    if not baseline:
        return []
    label = product_item if product_item else product_type
    now_spot = jitter(baseline["spot"])
    now_future = jitter(baseline["future"])
    now_fx = jitter(baseline["fx"], 0.0025)
    return [
        {"label": f"{label} Spot", "price": now_spot, "change_pct": ((now_spot - baseline["spot"]) / baseline["spot"]) * 100},
        {"label": f"{label} 3M Future", "price": now_future, "change_pct": ((now_future - baseline["future"]) / baseline["future"]) * 100},
        {"label": "USD FX", "price": now_fx, "change_pct": ((now_fx - baseline["fx"]) / baseline["fx"]) * 100},
    ]


def get_recommendations(cards: List[Dict], benchmark_df: pd.DataFrame) -> List[str]:
    if len(cards) < 2:
        return ["Select a product type to generate recommendation."]

    spot = cards[0]["price"]
    future = cards[1]["price"]
    spread_pct = ((future - spot) / spot) * 100
    recs: List[str] = []

    if spread_pct > 1.2:
        recs.append("Futures are above spot: avoid locking full long-term volume immediately; buy in phases.")
        recs.append("Push for index-linked pricing and review clauses instead of fully fixed rates.")
    elif spread_pct < -1.2:
        recs.append("Futures are below spot: consider locking part of forward demand now.")
        recs.append("Use volume commitments to negotiate additional rebates while sentiment is softer.")
    else:
        recs.append("Spot and futures are close: keep a balanced contract and focus on non-price levers.")
        recs.append("Prioritize lead time, fill-rate guarantees, and quality penalties in negotiation.")

    if not benchmark_df.empty and len(benchmark_df) >= 2:
        best = benchmark_df.iloc[0]
        worst = benchmark_df.iloc[-1]
        gap = ((worst["avg_unit_price"] - best["avg_unit_price"]) / best["avg_unit_price"]) * 100
        recs.append(f"Benchmark spread is {gap:.1f}% ({best['brand_or_supplier']} vs {worst['brand_or_supplier']}); use this as anchor.")
    else:
        recs.append("Capture at least 2 comparable brand/supplier quotes for stronger benchmark-backed decisions.")

    recs.append("Before award, validate MOQ, payment terms, switch cost, and continuity risk.")
    return recs


st.title("Lidl & Kaufland Supplier Negotiation Dashboard")
st.caption("Costing insights, live benchmarks, and procurement Q&A")

uploaded_file = st.file_uploader("Upload Supplier Costing (Excel)", type=["xlsx", "xls"])
currency = st.selectbox("Currency", options=list(FX_RATES_FROM_USD.keys()), index=0)

uploaded_data = pd.DataFrame()
if uploaded_file is not None:
    try:
        uploaded_data = parse_uploaded_data(pd.read_excel(uploaded_file))
        st.success(f"Loaded {len(uploaded_data)} rows from Excel.")
        with st.expander("Excel Preview (first 30 rows)", expanded=False):
            st.dataframe(pd.read_excel(uploaded_file).head(30), use_container_width=True)
    except Exception as exc:
        st.error(f"Could not read file: {exc}")

baselines = DEFAULT_PRODUCT_BASELINES.copy()
if not uploaded_data.empty:
    for ptype, grp in uploaded_data.groupby("product_type"):
        valid = grp["unit_price"].dropna()
        avg = float(valid.mean()) if len(valid) else (300 + random.random() * 500)
        baselines[ptype] = {"spot": avg, "future": avg * 1.012, "fx": 1.36}

if not uploaded_data.empty:
    has_item_col = uploaded_data["product_item"].astype(str).str.strip().ne("").any()
    type_source = (
        uploaded_data[uploaded_data["product_item"].astype(str).str.strip() != ""]["product_type"].unique().tolist()
        if has_item_col
        else uploaded_data["product_type"].unique().tolist()
    )
    product_type_options = sorted(type_source)
else:
    product_type_options = list(DEFAULT_PRODUCT_BASELINES.keys())

if not product_type_options:
    st.warning("No valid product types found in uploaded file.")
    st.stop()

col1, col2, col3 = st.columns(3)
selected_type = col1.selectbox("Product Type", options=product_type_options)

if not uploaded_data.empty:
    items = (
        uploaded_data[uploaded_data["product_type"] == selected_type]["product_item"]
        .astype(str)
        .str.strip()
        .replace("", pd.NA)
        .dropna()
        .unique()
        .tolist()
    )
else:
    items = []
selected_item = col2.selectbox("Product", options=["All Products"] + sorted(items))
selected_item = "" if selected_item == "All Products" else selected_item
refresh = col3.button("Refresh Prices")

if refresh:
    st.rerun()

cards = get_price_cards(selected_type, selected_item, baselines)
rate = FX_RATES_FROM_USD[currency]

if cards:
    c1, c2, c3 = st.columns(3)
    c1.metric(cards[0]["label"], f"{cards[0]['price'] * rate:,.2f} {currency}/MT", f"{cards[0]['change_pct']:.2f}%")
    c2.metric(cards[1]["label"], f"{cards[1]['price'] * rate:,.2f} {currency}/MT", f"{cards[1]['change_pct']:.2f}%")
    c3.metric(f"USD to {currency}", f"{rate:,.4f}", f"{cards[2]['change_pct']:.2f}%")

benchmark = pd.DataFrame()
if not uploaded_data.empty:
    scoped = uploaded_data[
        (uploaded_data["product_type"] == selected_type)
        & (uploaded_data["unit_price"].notna())
    ].copy()
    if selected_item:
        scoped = scoped[scoped["product_item"] == selected_item]

    if not scoped.empty:
        scoped["converted_price"] = scoped.apply(
            lambda r: convert_between_currencies(float(r["unit_price"]), r["currency"], currency),
            axis=1,
        )
        benchmark = (
            scoped.groupby("brand_or_supplier", as_index=False)
            .agg(avg_unit_price=("converted_price", "mean"), samples=("converted_price", "count"))
            .sort_values("avg_unit_price")
        )
        lowest = benchmark["avg_unit_price"].iloc[0]
        benchmark["vs_lowest_pct"] = ((benchmark["avg_unit_price"] - lowest) / lowest * 100).round(1)

st.subheader("Buyer Recommendation")
for rec in get_recommendations(cards, benchmark):
    st.markdown(f"- {rec}")

st.subheader("Similar Product Benchmark by Brand")
if benchmark.empty:
    st.info("Upload data with product type + product + brand/supplier + unit price to see benchmark table.")
else:
    display_benchmark = benchmark.copy()
    display_benchmark["avg_unit_price"] = display_benchmark["avg_unit_price"].map(lambda x: f"{x:,.2f} {currency}")
    display_benchmark["vs_lowest_pct"] = display_benchmark["vs_lowest_pct"].map(lambda x: "Best" if x <= 0 else f"+{x:.1f}%")
    st.dataframe(display_benchmark, use_container_width=True)

st.subheader("Negotiation Assistant (Prototype)")
if "chat_history" not in st.session_state:
    st.session_state.chat_history = [
        ("Assistant", "Welcome. Ask about pricing trends, benchmark spread, or negotiation approach.")
    ]

for role, message in st.session_state.chat_history:
    st.markdown(f"**{role}:** {message}")

question = st.text_input("Ask a question", placeholder="Example: what should I negotiate for this product this week?")
if st.button("Ask Assistant"):
    if question.strip():
        st.session_state.chat_history.append(("Buyer", question.strip()))
        product_label = selected_item if selected_item else selected_type
        spot_text = f"{cards[0]['price'] * rate:,.2f} {currency}/MT" if cards else "N/A"
        spread_text = f"{((cards[1]['price'] - cards[0]['price']) / cards[0]['price'] * 100):.2f}%" if cards else "N/A"
        response = (
            f"For {product_label}, indicative spot is {spot_text} and spot-vs-future spread is {spread_text}. "
            "Focus negotiation on indexed pricing, rebate tiers, and supply risk clauses."
        )
        st.session_state.chat_history.append(("Assistant", response))
        st.rerun()
