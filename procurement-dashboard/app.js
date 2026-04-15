const excelInput = document.getElementById("excelFileInput");
const removeExcelBtn = document.getElementById("removeExcelBtn");
const tableHead = document.querySelector("#excelPreviewTable thead");
const tableBody = document.querySelector("#excelPreviewTable tbody");
const productSelect = document.getElementById("productSelect");
const productItemSelect = document.getElementById("productItemSelect");
const currencySelect = document.getElementById("currencySelect");
const refreshNowBtn = document.getElementById("refreshNowBtn");
const autoRefreshToggle = document.getElementById("autoRefreshToggle");
const priceGrid = document.getElementById("priceGrid");
const buyerRecommendationList = document.getElementById("buyerRecommendationList");
const brandBenchmarkHead = document.querySelector("#brandBenchmarkTable thead");
const brandBenchmarkBody = document.querySelector("#brandBenchmarkTable tbody");
const chatBox = document.getElementById("chatBox");
const chatForm = document.getElementById("chatForm");
const chatInput = document.getElementById("chatInput");

let autoRefreshId = null;
const defaultProductList = Array.from(productSelect.options).map((opt) => opt.value);
const defaultProducts = new Set(defaultProductList);
const excelAddedProducts = new Set();
const productItemsByType = new Map();
const defaultProductItemOption = '<option value="">All Products</option>';
let uploadedRowsNormalized = [];
let latestBenchmarkSummary = [];

const productBaselines = {
  Dairy: { spot: 520.25, future: 526.1, fx: 1.36 },
  Meat: { spot: 710.4, future: 723.2, fx: 1.36 },
  Packaging: { spot: 312.9, future: 318.5, fx: 1.36 },
  Wheat: { spot: 284.3, future: 290.0, fx: 1.36 },
  Coffee: { spot: 193.8, future: 199.4, fx: 1.36 },
  "Palm Oil": { spot: 844.6, future: 851.2, fx: 1.36 }
};

const fxRatesFromUSD = {
  USD: 1,
  SGD: 1.36,
  EUR: 0.92,
  GBP: 0.79,
  HKD: 7.8
};

function addChat(role, text) {
  const msg = document.createElement("div");
  msg.className = "chat-msg";
  msg.innerHTML = `<span class="role">${role}</span>${text}`;
  chatBox.appendChild(msg);
  chatBox.scrollTop = chatBox.scrollHeight;
}

function formatNumber(n) {
  return Number(n).toLocaleString(undefined, { maximumFractionDigits: 2 });
}

function jitter(base, maxPercent = 0.015) {
  const ratio = 1 + (Math.random() * 2 - 1) * maxPercent;
  return base * ratio;
}

function normalizeHeader(value) {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

function findPreferredColumnIndex(normalizedHeaders, preferredKeywords) {
  for (const keyword of preferredKeywords) {
    const idx = normalizedHeaders.findIndex((h) => h.includes(keyword));
    if (idx >= 0) {
      return idx;
    }
  }
  return -1;
}

function generateBaselineFromUnitPrice(avgUnitPrice) {
  const safeBase = Number.isFinite(avgUnitPrice) && avgUnitPrice > 0 ? avgUnitPrice : 300 + Math.random() * 500;
  return {
    spot: safeBase,
    future: safeBase * 1.012,
    fx: 1.36
  };
}

function clearExcelAddedProducts() {
  excelAddedProducts.forEach((product) => {
    const optionToRemove = Array.from(productSelect.options).find((opt) => opt.value === product);
    if (optionToRemove) {
      optionToRemove.remove();
    }
    if (!defaultProducts.has(product) && productBaselines[product]) {
      delete productBaselines[product];
    }
  });
  excelAddedProducts.clear();
}

function setProductTypeOptions(values) {
  productSelect.innerHTML = values.map((value) => `<option value="${value}">${value}</option>`).join("");
}

function populateProductItemsForSelectedType() {
  const selectedType = productSelect.value;
  const items = productItemsByType.get(selectedType) ?? [];
  productItemSelect.innerHTML =
    defaultProductItemOption + items.map((item) => `<option value="${item}">${item}</option>`).join("");
}

function clearUploadedFileState() {
  excelInput.value = "";
  tableHead.innerHTML = "";
  tableBody.innerHTML = "";
  brandBenchmarkHead.innerHTML = "";
  brandBenchmarkBody.innerHTML = "";
  buyerRecommendationList.innerHTML = "";
  clearExcelAddedProducts();
  productItemsByType.clear();
  uploadedRowsNormalized = [];
  latestBenchmarkSummary = [];
  productItemSelect.innerHTML = defaultProductItemOption;
  setProductTypeOptions(defaultProductList);
  productSelect.value = defaultProductList[0];
  renderPrices();
}

function convertBetweenCurrencies(price, fromCurrency, toCurrency) {
  const fromRate = fxRatesFromUSD[fromCurrency] ?? 1;
  const toRate = fxRatesFromUSD[toCurrency] ?? 1;
  const priceInUSD = price / fromRate;
  return priceInUSD * toRate;
}

function renderBrandBenchmark() {
  const selectedProductType = productSelect.value;
  const selectedProductItem = productItemSelect.value;
  const selectedCurrency = currencySelect.value;

  if (!uploadedRowsNormalized.length) {
    brandBenchmarkHead.innerHTML = "";
    brandBenchmarkBody.innerHTML = "";
    latestBenchmarkSummary = [];
    return;
  }

  const scopedRows = uploadedRowsNormalized.filter((row) => {
    if (row.productType !== selectedProductType) {
      return false;
    }
    if (selectedProductItem && row.productItem !== selectedProductItem) {
      return false;
    }
    return Number.isFinite(row.unitPrice) && row.unitPrice > 0;
  });

  if (!scopedRows.length) {
    brandBenchmarkHead.innerHTML = "";
    brandBenchmarkBody.innerHTML =
      '<tr><td colspan="4" class="hint">No comparable brand/supplier pricing found for current selection.</td></tr>';
    latestBenchmarkSummary = [];
    return;
  }

  const grouped = new Map();
  scopedRows.forEach((row) => {
    const key = row.brandOrSupplier || "Unknown";
    const converted = convertBetweenCurrencies(row.unitPrice, row.currency, selectedCurrency);
    if (!grouped.has(key)) {
      grouped.set(key, []);
    }
    grouped.get(key).push(converted);
  });

  const summary = Array.from(grouped.entries()).map(([brand, values]) => {
    const avg = values.reduce((sum, value) => sum + value, 0) / values.length;
    return { brand, avg, sampleSize: values.length };
  });
  latestBenchmarkSummary = summary;

  summary.sort((a, b) => a.avg - b.avg);
  const lowest = summary[0]?.avg ?? 1;

  brandBenchmarkHead.innerHTML =
    "<tr><th>Brand / Supplier</th><th>Avg Unit Price</th><th>Samples</th><th>Vs Lowest</th></tr>";
  brandBenchmarkBody.innerHTML = summary
    .map((entry) => {
      const variancePct = ((entry.avg - lowest) / lowest) * 100;
      const varianceLabel = variancePct <= 0 ? "Best" : `+${variancePct.toFixed(1)}%`;
      return `<tr>
        <td>${entry.brand}</td>
        <td>${formatNumber(entry.avg)} ${selectedCurrency}</td>
        <td>${entry.sampleSize}</td>
        <td>${varianceLabel}</td>
      </tr>`;
    })
    .join("");
}

function renderBuyerRecommendations(prices) {
  if (!prices || prices.length < 2) {
    buyerRecommendationList.innerHTML = "<li>Select a product type to generate recommendation.</li>";
    return;
  }

  const spot = prices[0].price;
  const future = prices[1].price;
  const spreadPct = ((future - spot) / spot) * 100;
  const recommendations = [];

  if (spreadPct > 1.2) {
    recommendations.push("Futures are above spot; consider shorter contract duration and phased buying to avoid locking at a premium.");
    recommendations.push("Negotiate index-linked pricing with review clauses, instead of fixed long-term pricing.");
  } else if (spreadPct < -1.2) {
    recommendations.push("Futures are below spot; consider locking part of upcoming demand now to capture expected lower forward prices.");
    recommendations.push("Use volume commitments as leverage for additional rebates while market softening is expected.");
  } else {
    recommendations.push("Spot and futures are relatively close; keep balanced contract terms and focus negotiation on non-price value.");
    recommendations.push("Prioritize service-level guarantees, lead time, and quality penalties since price direction is less decisive.");
  }

  if (latestBenchmarkSummary.length >= 2) {
    const sorted = [...latestBenchmarkSummary].sort((a, b) => a.avg - b.avg);
    const best = sorted[0];
    const highest = sorted[sorted.length - 1];
    const gapPct = ((highest.avg - best.avg) / best.avg) * 100;
    recommendations.push(
      `Benchmark gap is ${gapPct.toFixed(1)}% between best (${best.brand}) and highest (${highest.brand}); use this as negotiation anchor.`
    );
  } else {
    recommendations.push("Collect at least 2 brand/supplier quotes for stronger benchmark-backed negotiation.");
  }

  recommendations.push("Validate MOQ, payment terms, and switching risk before finalizing award decision.");
  buyerRecommendationList.innerHTML = recommendations.map((item) => `<li>${item}</li>`).join("");
}

function updateProductOptionsFromExcel(headers, bodyRows) {
  clearExcelAddedProducts();
  productItemsByType.clear();
  productItemSelect.innerHTML = defaultProductItemOption;

  const normalizedHeaders = headers.map(normalizeHeader);
  const productTypeColIdx = findPreferredColumnIndex(normalizedHeaders, [
    "product type",
    "product category",
    "category",
    "commodity type",
    "commodity category",
    "type"
  ]);
  const productNameFallbackIdx = findPreferredColumnIndex(normalizedHeaders, [
    "product name",
    "product",
    "commodity",
    "item"
  ]);
  const productColIdx = productTypeColIdx >= 0 ? productTypeColIdx : productNameFallbackIdx;
  const productItemColIdx = productTypeColIdx >= 0 ? productNameFallbackIdx : -1;
  const unitPriceColIdx = normalizedHeaders.findIndex((h) => h.includes("unit price") || h === "price" || h.includes("cost"));
  const brandColIdx = findPreferredColumnIndex(normalizedHeaders, ["brand", "manufacturer", "make"]);
  const supplierColIdx = findPreferredColumnIndex(normalizedHeaders, ["supplier", "vendor"]);
  const currencyColIdx = findPreferredColumnIndex(normalizedHeaders, ["currency", "curr"]);

  if (productColIdx < 0) {
    addChat("System", "No Product/Commodity column found, so dropdown stays unchanged.");
    return;
  }

  const rowsWithProducts = bodyRows
    .map((row) => ({
      productType: String(row[productColIdx] ?? "").trim(),
      productItem: productItemColIdx >= 0 ? String(row[productItemColIdx] ?? "").trim() : "",
      unitPrice: Number.parseFloat(String(row[unitPriceColIdx] ?? "").replace(/[^0-9.-]/g, "")),
      brandOrSupplier:
        String(row[brandColIdx] ?? "").trim() || String(row[supplierColIdx] ?? "").trim() || "Unknown",
      currency: String(row[currencyColIdx] ?? "USD")
        .trim()
        .toUpperCase()
    }))
    .filter((entry) => entry.productType);

  uploadedRowsNormalized = rowsWithProducts.map((entry) => ({
    ...entry,
    currency: fxRatesFromUSD[entry.currency] ? entry.currency : "USD"
  }));

  const rowsEligibleForTypeDropdown =
    productItemColIdx >= 0 ? rowsWithProducts.filter((entry) => entry.productItem) : rowsWithProducts;
  const uniqueProducts = [...new Set(rowsEligibleForTypeDropdown.map((entry) => entry.productType))];
  setProductTypeOptions(uniqueProducts);
  uniqueProducts.forEach((product) => excelAddedProducts.add(product));

  uniqueProducts.forEach((product) => {
    if (!productBaselines[product]) {
      const entriesForProduct = rowsWithProducts.filter((entry) => entry.productType === product);
      const validPrices = entriesForProduct.map((entry) => entry.unitPrice).filter((price) => Number.isFinite(price) && price > 0);
      const avgPrice =
        validPrices.length > 0 ? validPrices.reduce((sum, price) => sum + price, 0) / validPrices.length : Number.NaN;
      productBaselines[product] = generateBaselineFromUnitPrice(avgPrice);
    }

    const uniqueItems = [
      ...new Set(
        rowsWithProducts
          .filter((entry) => entry.productType === product)
          .map((entry) => entry.productItem)
          .filter(Boolean)
      )
    ];
    productItemsByType.set(product, uniqueItems);
  });

  if (uniqueProducts.length > 0) {
    addChat("System", `Loaded ${uniqueProducts.length} product type(s) into Product Type dropdown from Excel.`);
  }

  if (productItemColIdx >= 0) {
    const filteredOutCount = new Set(rowsWithProducts.map((entry) => entry.productType)).size - uniqueProducts.length;
    if (filteredOutCount > 0) {
      addChat("System", `Hidden ${filteredOutCount} product type(s) with empty Product values.`);
    }
  }

  if (productTypeColIdx >= 0) {
    addChat("System", `Dropdown source column detected: "${headers[productTypeColIdx]}".`);
  } else if (productNameFallbackIdx >= 0) {
    addChat("System", `No Product Type column found, so fallback used: "${headers[productNameFallbackIdx]}".`);
  }

  populateProductItemsForSelectedType();
  if (!Array.from(productSelect.options).some((opt) => opt.value === productSelect.value)) {
    productSelect.value = productSelect.options[0]?.value || defaultProductList[0];
  }
  renderBrandBenchmark();
}

function fetchMarketPrices(productType, productItem) {
  const baseline = productBaselines[productType];
  if (!baseline) {
    return [];
  }

  const targetLabel = productItem || productType;

  const nowSpot = jitter(baseline.spot);
  const nowFuture = jitter(baseline.future);
  const nowFx = jitter(baseline.fx, 0.0025);

  return [
    { label: `${targetLabel} Spot`, price: nowSpot, changePct: ((nowSpot - baseline.spot) / baseline.spot) * 100, unit: "per MT" },
    { label: `${targetLabel} 3M Future`, price: nowFuture, changePct: ((nowFuture - baseline.future) / baseline.future) * 100, unit: "per MT" },
    { label: "USD to SGD", price: nowFx, changePct: ((nowFx - baseline.fx) / baseline.fx) * 100, unit: "FX" }
  ];
}

function renderPrices() {
  const selectedProductType = productSelect.value;
  const selectedProductItem = productItemSelect.value;
  const selectedCurrency = currencySelect.value;
  const rate = fxRatesFromUSD[selectedCurrency] ?? 1;
  const prices = fetchMarketPrices(selectedProductType, selectedProductItem);
  priceGrid.innerHTML = "";

  prices.forEach((item, index) => {
    const convertedPrice = index < 2 ? item.price * rate : item.price;
    const displayUnit = index < 2 ? `${selectedCurrency}/MT` : item.unit;
    const displayLabel = index === 2 ? `USD to ${selectedCurrency}` : item.label;
    const fxDisplayPrice = index === 2 ? rate : convertedPrice;
    const card = document.createElement("article");
    const directionClass = item.changePct >= 0 ? "up" : "down";
    const directionSymbol = item.changePct >= 0 ? "▲" : "▼";
    card.className = "price-card";
    card.innerHTML = `
      <h3>${displayLabel}</h3>
      <div class="price-value">${formatNumber(fxDisplayPrice)} <span class="hint">${displayUnit}</span></div>
      <div class="delta ${directionClass}">${directionSymbol} ${Math.abs(item.changePct).toFixed(2)}%</div>
    `;
    priceGrid.appendChild(card);
  });
  renderBrandBenchmark();
  renderBuyerRecommendations(prices);
}

function setAutoRefresh(enabled) {
  if (autoRefreshId) {
    clearInterval(autoRefreshId);
    autoRefreshId = null;
  }

  if (enabled) {
    autoRefreshId = setInterval(renderPrices, 10000);
  }
}

excelInput.addEventListener("change", (event) => {
  const file = event.target.files[0];
  if (!file) {
    return;
  }

  const reader = new FileReader();
  reader.onload = (e) => {
    const data = new Uint8Array(e.target.result);
    const workbook = XLSX.read(data, { type: "array" });
    const firstSheet = workbook.SheetNames[0];
    const rows = XLSX.utils.sheet_to_json(workbook.Sheets[firstSheet], { header: 1 });

    if (!rows.length) {
      tableHead.innerHTML = "";
      tableBody.innerHTML = "";
      return;
    }

    const [headers, ...bodyRows] = rows;
    tableHead.innerHTML = `<tr>${headers.map((h) => `<th>${h ?? ""}</th>`).join("")}</tr>`;
    tableBody.innerHTML = bodyRows
      .slice(0, 30)
      .map((row) => `<tr>${headers.map((_, i) => `<td>${row[i] ?? ""}</td>`).join("")}</tr>`)
      .join("");

    updateProductOptionsFromExcel(headers, bodyRows);
    renderPrices();
    addChat("System", `Loaded ${bodyRows.length} rows from "${file.name}".`);
  };

  reader.readAsArrayBuffer(file);
});
removeExcelBtn.addEventListener("click", () => {
  const hadFile = Boolean(excelInput.value);
  clearUploadedFileState();
  if (hadFile) {
    addChat("System", "Uploaded Excel removed. Preview and imported product types cleared.");
  }
});

productSelect.addEventListener("change", () => {
  populateProductItemsForSelectedType();
  renderPrices();
});
productItemSelect.addEventListener("change", renderPrices);
currencySelect.addEventListener("change", renderPrices);
refreshNowBtn.addEventListener("click", renderPrices);
autoRefreshToggle.addEventListener("change", (event) => setAutoRefresh(event.target.checked));

chatForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const question = chatInput.value.trim();
  if (!question) {
    return;
  }

  addChat("Buyer", question);

  const productType = productSelect.value;
  const productItem = productItemSelect.value;
  const productLabel = productItem || productType;
  const currency = currencySelect.value;
  const rate = fxRatesFromUSD[currency] ?? 1;
  const latest = fetchMarketPrices(productType, productItem)[0];
  const convertedLatest = latest.price * rate;
  const response = `For ${productLabel}, latest indicative spot is ${formatNumber(convertedLatest)} ${currency}/MT. 
Current session movement is ${latest.changePct.toFixed(2)}%. 
To connect real market intelligence, integrate your backend with a commodity API and an LLM endpoint.`;

  setTimeout(() => addChat("Assistant", response), 300);
  chatInput.value = "";
});

addChat("Assistant", "Welcome. Upload supplier data and select a product to begin benchmarking.");
renderPrices();
setAutoRefresh(true);
