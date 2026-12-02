// =====================================================
// Settings you can change
// =====================================================
const DEFAULT_SETTINGS = {
  currency: "₱",
  dark: false,
  // true = shown, false = hidden. The names match the checkboxes in the Settings page.
  charts: { salesChart: true, cupsoldChart: true, stockChart: true, stockTable: true }
};
const SETTINGS_KEY = "invenTrackSettings";

// Orders from these channels count as "online orders"
const ONLINE_CHANNELS = ["Foodpanda", "Grab Food"];

// "ratio" = stock as a % of the reorder level (fair, because items use different units)
// "raw"   = the plain stock_on_hand number
const LOW_STOCK_RANKING = "ratio";

// Colors that stay the same in both themes (the accent color comes from the CSS)
const COLORS = { low: "#b7791f", out: "#c0392b" };

const VIEWS = ["dashboard", "inventory", "settings", "about"];

// =====================================================
// Data (filled in after the CSV files are loaded)
// =====================================================
let orders = [];
let inventory = [];
let dataReady = false;
let settings = loadSettings();

// One entry per chart, so we can destroy and redraw them
const charts = { sales: null, cups: null, stock: null };

const $ = (id) => document.getElementById(id);

// =====================================================
// Step 1: load the dataset (CSV files)
// =====================================================
async function loadCsv(url) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error("Could not load " + url);
  }
  return parseCsv(await response.text());
}

// Turns CSV text into an array of objects, one per row.
function parseCsv(text) {
  const lines = text.replace(/^\uFEFF/, "").trim().split(/\r?\n/);
  const headers = lines[0].split(",").map((h) => h.trim());
  return lines.slice(1).map((line) => {
    const cells = line.split(",");
    const row = {};
    headers.forEach((header, i) => {
      row[header] = (cells[i] || "").trim();
    });
    return row;
  });
}

function toOrder(row) {
  return {
    Date: row["Date"],
    Product: row["Variety"],
    Branch: row["Branch"] || "",
    Order_Type: row["Order Type"],
    Amount: Number(row["Amount"]),
    Quantity: Number(row["Quantity"]),
    Total_Sales: Number(row["Total Sales"]) 
  };
}

function toInventoryRow(row) {
  return {
    Date: row["Date"],
    Item: row["Item"],
    Branch: row["Branch"] || "",
    Stock_on_Hand: Number(row["Stocks"]),
    Status: row["Status"]
  };
}

// =====================================================
// Small helpers
// =====================================================
function money(n) {
  return settings.currency + Math.round(n).toLocaleString("en-US");
}

function shortDate(iso) {
  return new Date(iso + "T00:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function longDate(iso) {
  return new Date(iso + "T00:00:00").toLocaleDateString("en-US", {
    weekday: "short", month: "short", day: "numeric", year: "numeric"
  });
}

function toIso(date) {
  return date.getFullYear() + "-" +
    String(date.getMonth() + 1).padStart(2, "0") + "-" +
    String(date.getDate()).padStart(2, "0");
}

// Adds up values per key. Example: total revenue per date.
function sumBy(rows, keyFn, valueFn) {
  const totals = new Map();
  rows.forEach((row) => {
    const key = keyFn(row);
    totals.set(key, (totals.get(key) || 0) + valueFn(row));
  });
  return totals;
}

// Compares branch names ignoring capital letters, spaces and symbols,
// so "sanAntonio" matches "San Antonio" and "branch1" matches "Branch 1".
function normalize(text) {
  return String(text).toLowerCase().replace(/[^a-z0-9]/g, "");
}

function sameBranch(a, b) {
  return normalize(a) === normalize(b);
}

// Shows a red message box at the top of the page.
function showError(message) {
  const box = document.createElement("div");
  box.className = "error";
  box.textContent = message;
  document.querySelector("main").prepend(box);
}

// Reads the theme colors from the CSS and gives them to Chart.js (axis text and grid lines).
function applyChartTheme() {
  const css = getComputedStyle(document.documentElement);
  const get = (name) => css.getPropertyValue(name).trim();
  const theme = {
    accent: get("--accent"),
    accentSoft: get("--accent") + "26",   // same color at about 15% opacity
    text: get("--muted"),
    grid: get("--line")
  };
  if (typeof Chart !== "undefined") {
    Chart.defaults.color = theme.text;
    Chart.defaults.borderColor = theme.grid;
  }
  return theme;
}

function drawChart(oldChart, canvasId, config) {
  if (oldChart) {
    oldChart.destroy();
  }
  if (typeof Chart === "undefined") {
    return null;
  }
  return new Chart($(canvasId), config);
}

// =====================================================
// Step 2: filter the orders (Branch + Timeline dropdowns)
// =====================================================
function getFilteredOrders() {
  const branch = $("branchFilter").value;
  const timeMode = $("timelineDropDown").value;
  let from = $("fromDate").value;
  let to = $("toDate").value;

  // If the user picks From after To, swap them
  if (timeMode === "range" && from && to && from > to) {
    [from, to] = [to, from];
    $("fromDate").value = from;
    $("toDate").value = to;
  }

  return orders.filter((order) => {
    if (branch !== "all" && !sameBranch(order.Branch, branch)) {
      return false;
    }
    if (timeMode === "range") {
      // Dates look like 2026-11-05, so plain text comparison works
      if (from && order.Date < from) return false;
      if (to && order.Date > to) return false;
    }
    return true;
  });
}

// =====================================================
// Step 3 and 4: calculate and draw the Dashboard
// =====================================================
function renderDashboard() {
  const theme = applyChartTheme();
  const rows = getFilteredOrders();

  // KPIs
  const revenue = rows.reduce((sum, o) => sum + o.Total_Sales, 0);
  const cups = rows.reduce((sum, o) => sum + o.Quantity, 0);
  const online = rows.filter((o) => ONLINE_CHANNELS.includes(o.Order_Type)).length;
  const count = rows.length;

  $("kpiRevenue").textContent = money(revenue);
  $("kpiRevenueSub").textContent = count ? money(revenue / count) + " per order" : "No orders";
  $("kpiTotalCupsSold").textContent = cups.toLocaleString("en-US");
  $("kpiTotalCupsSoldSub").textContent = count ? (cups / count).toFixed(1) + " cups per order" : "No orders";
  $("kpiOnlineOrders").textContent = online.toLocaleString("en-US");
  $("kpiOnlineOrdersSub").textContent = count
    ? Math.round((online / count) * 100) + "% of " + count.toLocaleString("en-US") + " orders"
    : "No orders";

  // Line chart: revenue per date
  const revenueByDate = sumBy(rows, (o) => o.Date, (o) => o.Total_Sales);
  const dates = [...revenueByDate.keys()].sort();
  const revenueValues = dates.map((d) => revenueByDate.get(d));

  charts.sales = drawChart(charts.sales, "salesChart", {
    type: "line",
    data: {
      labels: dates.map(shortDate),
      datasets: [{
        label: "Sales",
        data: revenueValues,
        borderColor: theme.accent,
        backgroundColor: theme.accentSoft,
        fill: true,
        tension: 0.25,
        pointRadius: dates.length > 45 ? 0 : 3,
        pointHoverRadius: 5
      }]
    },
    options: {
      maintainAspectRatio: false,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            title: (items) => longDate(dates[items[0].dataIndex]),
            label: (item) => " Sales: " + money(item.parsed.y)
          }
        }
      },
      scales: {
        y: { beginAtZero: true, ticks: { callback: (value) => money(value) } },
        x: { ticks: { maxTicksLimit: 10 } }
      }
    }
  });

  // Bar chart: top 3 products by cups sold
  const cupsByProduct = sumBy(rows, (o) => o.Product, (o) => o.Quantity);
  const top3 = [...cupsByProduct.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);

  charts.cups = drawChart(charts.cups, "cupsoldChart", {
    type: "bar",
    data: {
      labels: top3.map((item) => item[0]),
      datasets: [{
        label: "Cups sold",
        data: top3.map((item) => item[1]),
        backgroundColor: theme.accent,
        borderRadius: 4
      }]
    },
    options: {
      indexAxis: "y",
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: { callbacks: { label: (item) => " " + item.parsed.x.toLocaleString("en-US") + " cups" } }
      },
      scales: {
        x: { beginAtZero: true, title: { display: true, text: "Cups sold" } }
      }
    }
  });
}

// =====================================================
// Inventory page
// =====================================================
function stockStatus(row) {
  const s = String(row.Status).toLowerCase();
  if (s === "out") return "out";
  if (s === "low") return "low";
  return "ok";
}

const STATUS_LABEL = { ok: "In stock", low: "Low", out: "Out" };

function makeCell(text, className) {
  const td = document.createElement("td");
  td.textContent = text;
  if (className) td.className = className;
  return td;
}

// Sends the change to the server, which updates Stock.csv and the log.
async function changeStock(row, amount) {
  try {
    const res = await fetch("/api/stock", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ item: row.Item, branch: row.Branch, change: amount })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Server error");
    row.Stock_on_Hand = data.stocks;
    row.Status = data.status;
    row.Date = data.date;
    renderInventory();
  } catch (err) {
    alert("Could not save the change. Is the server running (node server.js)?\n" + err.message);
  }
}

function renderInventory() {
  const theme = applyChartTheme();
  const branch = $("inventoryBranch").value;
  const rows = inventory
    .filter((r) => sameBranch(r.Branch, branch))
    .sort((a, b) => a.Stock_on_Hand - b.Stock_on_Hand || a.Item.localeCompare(b.Item));

  // Bar chart: 5 items with the least stock
  const lowest = rows.slice(0, 5);

  charts.stock = drawChart(charts.stock, "stockChart", {
    type: "bar",
    data: {
      labels: lowest.map((r) => r.Item),
      datasets: [{
        data: lowest.map((r) => r.Stock_on_Hand),
        backgroundColor: lowest.map((r) => {
          const status = stockStatus(r);
          return status === "ok" ? theme.accent : COLORS[status];
        }),
        borderRadius: 4
      }]
    },
    options: {
      indexAxis: "y",
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: (item) => " " + lowest[item.dataIndex].Stock_on_Hand + " on hand"
          }
        }
      },
      scales: {
        x: { beginAtZero: true, title: { display: true, text: "Stock on hand" } }
      }
    }
  });

  // Table: all stock rows for the chosen branch
  const body = $("stockBody");
  body.textContent = "";
  rows.forEach((r) => {
    const tr = document.createElement("tr");
    tr.appendChild(makeCell(r.Item));
    tr.appendChild(makeCell(r.Branch));
    tr.appendChild(makeCell(r.Stock_on_Hand.toLocaleString("en-US"), "numAlignment"));

    const status = stockStatus(r);
    const td = document.createElement("td");
    const badge = document.createElement("span");
    badge.className = "badge badge-" + status;
    badge.textContent = STATUS_LABEL[status];
    td.appendChild(badge);
    tr.appendChild(td);

        const actions = document.createElement("td");
    actions.className = "numAlignment";
    const qty = document.createElement("input");
    qty.type = "number";
    qty.min = "1";
    qty.value = "0";
    qty.setAttribute("aria-label", "Quantity");
    const amount = () => Math.max(1, parseInt(qty.value, 10) || 1);
    const addBtn = document.createElement("button");
    addBtn.type = "button";
    addBtn.textContent = "Add";
    addBtn.addEventListener("click", () => changeStock(r, amount()));
    const removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.textContent = "Remove";
    removeBtn.addEventListener("click", () => changeStock(r, -amount()));
    actions.append(qty, " ", addBtn, " ", removeBtn);
    tr.appendChild(actions);

    body.appendChild(tr);
  });
}

// =====================================================
// Settings page (saved in the browser with localStorage)
// =====================================================
function loadSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {};
    return {
      ...DEFAULT_SETTINGS,
      ...saved,
      charts: { ...DEFAULT_SETTINGS.charts, ...(saved.charts || {}) }
    };
  } catch (err) {
    return { ...DEFAULT_SETTINGS, charts: { ...DEFAULT_SETTINGS.charts } };
  }
}

function saveSettings() {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch (err) {
    // Saving can fail in private windows. The page still works for this visit.
  }
}

// Finds the checkbox for a setting. The table checkbox shares its id with the table,
// so it is searched inside the Settings page only.
function getToggle(key) {
  return key === "stockTable"
    ? document.querySelector("#view-settings #stockTable")
    : document.querySelector('[data-chart="' + key + '"]');
}

// Finds the box (card) that holds a chart or the table, so the whole box can be hidden.
function getCard(key) {
  const element = key === "stockTable" ? document.querySelector("table#stockTable") : $(key);
  return element ? element.closest(".bigChart, .smallChart, .barchart") : null;
}

function applyVisibility() {
  Object.keys(settings.charts).forEach((key) => {
    const card = getCard(key);
    if (card) card.hidden = !settings.charts[key];
  });
}

// Makes the page match the saved settings (theme, checkboxes, hidden charts).
function applySettings() {
  document.documentElement.dataset.theme = settings.dark ? "dark" : "light";
  $("darkMode").checked = settings.dark;

  Object.keys(settings.charts).forEach((key) => {
    const box = getToggle(key);
    if (box) box.checked = settings.charts[key];
  });
  applyVisibility();
}

// =====================================================
// Navigation (Dashboard, Inventory, Settings, About)
// =====================================================
// The HTML has no About section yet, so this creates a simple one.
function ensureAboutSection() {
  if ($("view-about")) return;
  const section = document.createElement("section");
  section.id = "view-about";
  section.className = "view";
  section.hidden = true;
  section.innerHTML = "<h1>About</h1><p>invenTrack shows sales and stock for each branch of the shop.</p>";
  document.querySelector("main").appendChild(section);
}

function currentView() {
  const wanted = location.hash.replace("#", "");
  return VIEWS.includes(wanted) ? wanted : "dashboard";
}

function renderCurrentView() {
  if (!dataReady) return;
  const view = currentView();
  if (view === "dashboard") renderDashboard();
  if (view === "inventory") renderInventory();
}

function showView() {
  const view = currentView();

  document.querySelectorAll(".view").forEach((section) => {
    section.hidden = section.id !== "view-" + view;
  });

  document.querySelectorAll("#navbar a").forEach((link) => {
    const active = link.dataset.view === view;
    link.classList.toggle("active", active);
    if (active) {
      link.setAttribute("aria-current", "page");
    } else {
      link.removeAttribute("aria-current");
    }
  });

  // Draw charts only when their page is visible
  renderCurrentView();
}

// =====================================================
// Start
// =====================================================
function wireEvents() {
  window.addEventListener("hashchange", showView);

  // Dashboard filters
  $("branchFilter").addEventListener("change", renderDashboard);
  $("timelineDropDown").addEventListener("change", () => {
    $("rangeinput").hidden = $("timelineDropDown").value !== "range";
    renderDashboard();
  });
  $("fromDate").addEventListener("change", renderDashboard);
  $("toDate").addEventListener("change", renderDashboard);

  // Inventory filter
  $("inventoryBranch").addEventListener("change", renderInventory);

  // Settings: show or hide each chart and the table
  Object.keys(DEFAULT_SETTINGS.charts).forEach((key) => {
    const box = getToggle(key);
    if (!box) return;
    box.addEventListener("change", () => {
      settings.charts[key] = box.checked;
      saveSettings();
      applyVisibility();
      renderCurrentView();
    });
  });

  // Settings: dark mode
  $("darkMode").addEventListener("change", () => {
    settings.dark = $("darkMode").checked;
    saveSettings();
    applySettings();
    renderCurrentView();   // redraw the charts with the new colors
  });
}

async function init() {
  ensureAboutSection();
  applySettings();
  wireEvents();
  showView();

  if (typeof Chart === "undefined") {
    showError("Chart.js did not load, so the charts cannot be drawn. Check the empty <script src=\"\"> line in index.html.");
  }
  
  try {
    const [orderRows, inventoryRows] = await Promise.all([
      loadCsv("Sales.csv"),
      loadCsv("Stock.csv")
    ]);
    orders = orderRows.map(toOrder);
    const allStock = inventoryRows.map(toInventoryRow);
  const newest = new Map();   // latest row for each Item + Branch
  allStock.forEach((r) => {
    const key = r.Item + "|" + r.Branch;
    const old = newest.get(key);
    if (!old || r.Date > old.Date) newest.set(key, r);
  });
  inventory = [...newest.values()];
  } catch (err) {
    showError("Could not load the CSV files. If you opened index.html by double-clicking it, " +
      "browsers block this. Run a local server instead (VS Code Live Server, or run " +
      "\"python -m http.server\" in this folder and open http://localhost:8000).");
    return;
  }

  // Set the From/To pickers to the dates found in the data (default: last 30 days)
  const dates = orders.map((o) => o.Date).sort();
  const minDate = dates[0];
  const maxDate = dates[dates.length - 1];
  const start = new Date(maxDate + "T00:00:00");
  start.setDate(start.getDate() - 29);
  const defaultFrom = toIso(start) > minDate ? toIso(start) : minDate;

  ["fromDate", "toDate"].forEach((id) => {
    $(id).min = minDate;
    $(id).max = maxDate;
  });
  $("fromDate").value = defaultFrom;
  $("toDate").value = maxDate;

  dataReady = true;
  showView();
}

init();