// invenTrack mini server: serves the website and saves stock changes to Stock.csv.
// Run:  node server.js   then open  http://localhost:3000
const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = 3000;
const ROOT = __dirname;
const STOCK_FILE = path.join(ROOT, "Stock.csv");        // current stock, one row per item + branch
const LOG_FILE = path.join(ROOT, "Stock_log.csv");      // every add/remove, for Excel EDA
const LOW_LEVEL = 20;                                   // 0 = Out, 1-20 = Low, 21+ = In stock

const TYPES = {
  ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript",
  ".csv": "text/csv; charset=utf-8", ".png": "image/png", ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg", ".svg": "image/svg+xml", ".ico": "image/x-icon"
};

const statusFor = (n) => (n <= 0 ? "Out" : n <= LOW_LEVEL ? "Low" : "In stock");
const pad = (n) => String(n).padStart(2, "0");
function now() {
  const d = new Date();
  return {
    date: d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()),
    time: pad(d.getHours()) + ":" + pad(d.getMinutes()) + ":" + pad(d.getSeconds())
  };
}

function readStock() {
  const lines = fs.readFileSync(STOCK_FILE, "utf8").replace(/^﻿/, "").trim().split(/\r?\n/);
  return lines.slice(1).map((line) => {
    const [Date, Item, Branch, Stocks] = line.split(",").map((c) => c.trim());
    return { Date, Item, Branch, Stocks: Number(Stocks) };
  });
}

function writeStock(rows) {
  const lines = ["Date,Item,Branch,Stocks,Status"].concat(
    rows.map((r) => [r.Date, r.Item, r.Branch, r.Stocks, statusFor(r.Stocks)].join(","))
  );
  const temp = STOCK_FILE + ".tmp";
  fs.writeFileSync(temp, lines.join("\n") + "\n");
  fs.renameSync(temp, STOCK_FILE);                      // swap in one step so the file is never half-written
}

function appendLog(entry) {
  if (!fs.existsSync(LOG_FILE)) {
    fs.writeFileSync(LOG_FILE, "Date,Time,Item,Branch,Change,Stocks_After\n");
  }
  fs.appendFileSync(LOG_FILE, [entry.date, entry.time, entry.item, entry.branch, entry.change, entry.after].join(",") + "\n");
}

function sendJson(res, code, body) {
  res.writeHead(code, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

function handleChange(req, res) {
  let body = "";
  req.on("data", (chunk) => {
    body += chunk;
    if (body.length > 10000) req.destroy();
  });
  req.on("end", () => {
    try {
      const { item, branch, change } = JSON.parse(body);
      if (typeof item !== "string" || typeof branch !== "string" ||
          !Number.isInteger(change) || change === 0 || Math.abs(change) > 100000) {
        return sendJson(res, 400, { error: "Invalid request" });
      }
      const rows = readStock();
      const row = rows.find((r) => r.Item === item && r.Branch === branch);
      if (!row) return sendJson(res, 404, { error: "Item not found in Stock.csv" });

      const before = row.Stocks;
      row.Stocks = Math.max(0, before + change);        // stock can't go below 0
      const stamp = now();
      row.Date = stamp.date;
      writeStock(rows);
      if (row.Stocks !== before) {                      // don't log "remove 5" on an item that is already 0
        appendLog({ ...stamp, item, branch, change: row.Stocks - before, after: row.Stocks });
      }
      sendJson(res, 200, { stocks: row.Stocks, status: statusFor(row.Stocks), date: row.Date });
    } catch (err) {
      sendJson(res, 500, { error: "Could not save: " + err.message });
    }
  });
}

function serveFile(req, res) {
  let urlPath = decodeURIComponent(req.url.split("?")[0]);
  if (urlPath === "/") urlPath = "/index.html";
  const file = path.normalize(path.join(ROOT, urlPath));
  const type = TYPES[path.extname(file).toLowerCase()];
  if (!file.startsWith(ROOT + path.sep) || !type || path.basename(file) === "server.js") {
    res.writeHead(404);
    return res.end("Not found");
  }
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404);
      return res.end("Not found");
    }
    res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store" });
    res.end(data);
  });
}

http.createServer((req, res) => {
  if (req.method === "POST" && req.url === "/api/stock") return handleChange(req, res);
  if (req.method === "GET") return serveFile(req, res);
  res.writeHead(405);
  res.end();
}).listen(PORT, () => console.log("invenTrack running at http://localhost:" + PORT));
