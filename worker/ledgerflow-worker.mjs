/**
 * LedgerFlow Edge Backend (Cloudflare Workers + D1 SQLite + Workers Static Assets).
 * Security: Forced HTTPS, HSTS, strict CSP, AI/scanner bot block, D1 rate limits,
 * PBKDF2-SHA-256 (100k iterations, Web Crypto max), AES-256-GCM field encryption,
 * HttpOnly Secure SameSite=Lax sessions, constant-time CSRF & IDOR isolation.
 */

import { WORLD_CURRENCY_DATA } from "./currencies.mjs";

const SESSION_COOKIE = "lf_session";
const OAUTH_COOKIE = "lf_oauth_state";
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const LOCKOUT_THRESHOLD = 5;
const LOCKOUT_MS = 15 * 60 * 1000;
const VERIFY_TTL_MS = 15 * 60 * 1000;
const MAX_VERIFY_ATTEMPTS = 5;
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const MAX_ROWS = 10_000;
const PBKDF2_ITERS = 100_000;
const ENC_PREFIX = "enc:v1:";
const LIVE_RATES_URL = "https://open.er-api.com/v6/latest/USD";
const RATES_TTL_MS = 60 * 60 * 1000;

const BLOCKED_BOTS = [
  "gptbot", "chatgpt-user", "oai-searchbot", "claudebot", "claude-web",
  "anthropic-ai", "ccbot", "bytespider", "perplexitybot", "google-extended",
  "omgilibot", "diffbot", "scrapy", "httrack", "sqlmap", "nikto", "masscan", "zgrab",
];

const FALLBACK_RATES = Object.fromEntries(WORLD_CURRENCY_DATA.map((c) => [c.code, c.rate]));
const WORLD_CURRENCIES = WORLD_CURRENCY_DATA.map(({ code, name, symbol }) => ({ code, name, symbol }));

const FIELD_ALIASES = {
  tx_id: "id", reference: "id",
  tx_date: "date", transaction_date: "date", entry_date: "date", order_date: "date", posted_date: "date",
  desc: "description", memo: "description", note: "description", notes: "description",
  item: "description", title: "description", particulars: "description", narration: "description",
  merchant: "description", payee: "description", name: "description", details: "description",
  cat: "category", expense_category: "category", group: "category", tag: "category", head: "category",
  transaction_type: "type", tx_type: "type", kind: "type", entry_type: "type", flow: "type",
  amt: "amount", value: "amount", total: "amount", price: "amount", cost: "amount",
  source_channel: "channel", payment_method: "channel", payment_mode: "channel",
  mode: "channel", method: "channel", account: "channel",
  curr: "currency", currency_code: "currency",
};
const CANONICAL_FIELDS = new Set(["id", "date", "description", "category", "channel", "type", "currency", "amount"]);
const TYPE_SYNONYMS = {
  sale: "sale", sales: "sale", income: "sale", revenue: "sale", credit: "sale", cr: "sale",
  expense: "expense", expenses: "expense", spend: "expense", cost: "expense",
  debit: "expense", dr: "expense", purchase: "expense",
};

const EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{2,29}$/;
const ENC = new TextEncoder();
const DEC = new TextDecoder();

// Ephemeral per-isolate FX rate cache (safe shared read-only public data)
let cachedRates = { ...FALLBACK_RATES };
let cachedRatesSource = "fallback";
let cachedRatesAt = 0;

function toB64Url(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 1) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromB64Url(str) {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((str.length + 3) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function randomToken(nbytes = 32) {
  const buf = new Uint8Array(nbytes);
  crypto.getRandomValues(buf);
  return toB64Url(buf);
}

function randomOtp() {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return String(buf[0] % 1_000_000).padStart(6, "0");
}

function timingSafeEqualStr(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const ba = ENC.encode(a);
  const bb = ENC.encode(b);
  if (ba.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ba.length; i += 1) diff |= ba[i] ^ bb[i];
  return diff === 0;
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", ENC.encode(text));
  return bytesToHex(new Uint8Array(digest));
}

async function pkceChallenge(verifier) {
  const digest = await crypto.subtle.digest("SHA-256", ENC.encode(verifier));
  return toB64Url(new Uint8Array(digest));
}

async function hashPassword(password) {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const keyMat = await crypto.subtle.importKey("raw", ENC.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: PBKDF2_ITERS, hash: "SHA-256" },
    keyMat,
    256
  );
  return `pbkdf2$${PBKDF2_ITERS}$${toB64Url(salt)}$${toB64Url(new Uint8Array(bits))}`;
}

async function verifyPassword(password, stored) {
  if (!stored || !stored.startsWith("pbkdf2$")) return false;
  const parts = stored.split("$");
  if (parts.length !== 4) return false;
  const iters = Math.min(PBKDF2_ITERS, Number(parts[1]) || 0);
  if (iters < 1000) return false;
  try {
    const salt = fromB64Url(parts[2]);
    const expected = parts[3];
    const keyMat = await crypto.subtle.importKey("raw", ENC.encode(password), "PBKDF2", false, ["deriveBits"]);
    const bits = await crypto.subtle.deriveBits(
      { name: "PBKDF2", salt, iterations: iters, hash: "SHA-256" },
      keyMat,
      256
    );
    return timingSafeEqualStr(toB64Url(new Uint8Array(bits)), expected);
  } catch {
    return false;
  }
}

async function importAesKey(env) {
  const raw = (env.LEDGERFLOW_ENCRYPTION_KEY || "").trim();
  if (!raw) return null;
  const digest = await crypto.subtle.digest("SHA-256", ENC.encode(`ledgerflow:aes256gcm:v1:${raw}`));
  return crypto.subtle.importKey("raw", digest, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

async function encryptField(env, plaintext) {
  if (plaintext === null || plaintext === undefined || plaintext === "" || String(plaintext).startsWith(ENC_PREFIX)) {
    return plaintext;
  }
  const key = await importAesKey(env);
  if (!key) return String(plaintext);
  const nonce = new Uint8Array(12);
  crypto.getRandomValues(nonce);
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, ENC.encode(String(plaintext)));
  return `${ENC_PREFIX}${toB64Url(nonce)}:${toB64Url(new Uint8Array(ct))}`;
}

async function decryptField(env, value) {
  if (value === null || value === undefined || !String(value).startsWith(ENC_PREFIX)) return value;
  const key = await importAesKey(env);
  if (!key) throw new Error("Missing LEDGERFLOW_ENCRYPTION_KEY");
  const parts = String(value).split(":");
  if (parts.length !== 4) throw new Error("Malformed encrypted envelope");
  const pt = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromB64Url(parts[2]) },
    key,
    fromB64Url(parts[3])
  );
  return DEC.decode(pt);
}

function isBlockedBot(ua) {
  if (!ua) return false;
  const l = ua.toLowerCase();
  return BLOCKED_BOTS.some((b) => l.includes(b));
}

function securityHeaders(isApi = false, cacheControl = null) {
  const h = new Headers();
  h.set("Strict-Transport-Security", "max-age=63072000; includeSubDomains; preload");
  h.set("X-Content-Type-Options", "nosniff");
  h.set("X-Frame-Options", "DENY");
  h.set("Referrer-Policy", "strict-origin-when-cross-origin");
  h.set("Permissions-Policy", "geolocation=(), microphone=(), camera=()");
  h.set("Cross-Origin-Opener-Policy", "same-origin");
  h.set("Cross-Origin-Resource-Policy", "same-origin");
  h.set(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com 'unsafe-inline'; " +
    "font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; " +
    "frame-ancestors 'none'; object-src 'none'; base-uri 'self'"
  );
  if (isApi) {
    h.set("X-Robots-Tag", "noindex, nofollow, noarchive");
    h.set("Cache-Control", cacheControl || "no-store");
  } else if (cacheControl) {
    h.set("Cache-Control", cacheControl);
  }
  return h;
}

function withSecurityHeaders(resp, isApi = false, cacheControl = null) {
  const h = new Headers(resp.headers);
  const sec = securityHeaders(isApi, cacheControl);
  sec.forEach((v, k) => h.set(k, v));
  return new Response(resp.body, { status: resp.status, statusText: resp.statusText, headers: h });
}

function jsonResponse(data, status = 200, extraHeaders = {}) {
  const h = securityHeaders(true, extraHeaders["Cache-Control"] || "no-store");
  h.set("Content-Type", "application/json; charset=utf-8");
  for (const [k, v] of Object.entries(extraHeaders)) {
    if (k.toLowerCase() === "set-cookie" && Array.isArray(v)) {
      v.forEach((c) => h.append("Set-Cookie", c));
    } else {
      h.set(k, String(v));
    }
  }
  return new Response(JSON.stringify(data), { status, headers: h });
}

function errResponse(status, detail, extra = {}) {
  return jsonResponse({ detail, ...extra }, status);
}

function parseCookies(header) {
  const map = {};
  if (!header) return map;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    map[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return map;
}

function setCookieHeader(name, value, maxAgeSec) {
  return `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${maxAgeSec}; HttpOnly; Secure; SameSite=Lax`;
}

function sanitizeDisplayName(name) {
  return String(name || "")
    .replace(/[\x00-\x1f\x7f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function validateEmail(email) {
  const clean = String(email || "").trim().toLowerCase();
  if (clean.length > 254 || !EMAIL_RE.test(clean)) throw new Error("Enter a valid email address");
  return clean;
}

function validatePassword(pw) {
  const s = String(pw || "");
  if (s.length < 8) throw new Error("Password must be at least 8 characters");
  if (ENC.encode(s).length > 128) throw new Error("Password must be at most 128 characters");
  if (!/[A-Z]/.test(s)) throw new Error("Password must include at least one uppercase letter");
  if (!/[a-z]/.test(s)) throw new Error("Password must include at least one lowercase letter");
  if (!/[0-9]/.test(s)) throw new Error("Password must include at least one number");
  if (!/[^A-Za-z0-9]/.test(s)) throw new Error("Password must include at least one special character");
  return s;
}

function validateUsername(u) {
  if (u === null || u === undefined) return null;
  const clean = String(u).trim().replace(/^@/, "").toLowerCase();
  if (!clean) return null;
  if (!USERNAME_RE.test(clean)) {
    throw new Error("Username must be 3-30 characters starting with a letter or number (letters, numbers, ., _, -)");
  }
  return clean;
}

function validateAvatar(avatar) {
  if (avatar === null || avatar === undefined) return null;
  const clean = String(avatar).trim();
  if (!clean) return null;
  if (clean.length > 400_000) throw new Error("Profile photo is too large (max ~300 KB)");
  const prefixes = ["data:image/png;base64,", "data:image/jpeg;base64,", "data:image/webp;base64,"];
  const matched = prefixes.find((p) => clean.startsWith(p));
  if (!matched) throw new Error("Profile photo must be a PNG, JPEG, or WebP image");
  const b64 = clean.slice(matched.length);
  let bytes;
  try {
    const bin = atob(b64);
    bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  } catch {
    throw new Error("Invalid profile photo encoding");
  }
  if (matched.includes("png") && !(bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47)) {
    throw new Error("Corrupted PNG image");
  }
  if (matched.includes("jpeg") && !(bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)) {
    throw new Error("Corrupted JPEG image");
  }
  if (matched.includes("webp") && !(bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50)) {
    throw new Error("Corrupted WebP image");
  }
  return matched + b64;
}

function sanitizeCsvCell(val) {
  const text = val === null || val === undefined ? "" : String(val);
  const stripped = text.replace(/^[ \t\r\n]+/, "");
  if (text && (/^[=+\-@\t\r\n]/.test(text) || /^[=+\-@]/.test(stripped))) {
    return `'${text}`;
  }
  return text;
}

function toCents(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return 0n;
  return BigInt(Math.round(n * 100));
}

function fromCents(cents) {
  return Number(cents) / 100;
}

async function getRates(force = false) {
  const now = Date.now();
  if (!force && cachedRatesAt > 0 && now - cachedRatesAt < RATES_TTL_MS) {
    return { rates: cachedRates, source: cachedRatesSource };
  }
  try {
    const resp = await fetch(LIVE_RATES_URL, { cf: { cacheTtl: 3600 } });
    if (resp.ok) {
      const data = await resp.json();
      if (data?.result === "success" && data?.rates && typeof data.rates === "object") {
        const merged = { ...FALLBACK_RATES };
        for (const [k, v] of Object.entries(data.rates)) {
          const r = Number(v);
          if (/^[A-Z]{3}$/.test(k) && r > 0 && Number.isFinite(r)) merged[k] = r;
        }
        merged.USD = 1.0;
        cachedRates = merged;
        cachedRatesSource = "live";
        cachedRatesAt = now;
        return { rates: merged, source: "live" };
      }
    }
  } catch {
    // Offline fallback
  }
  return { rates: cachedRates, source: cachedRatesSource };
}

function convertCents(cents, fromCurr, toCurr, rates) {
  const src = String(fromCurr || "USD").trim().toUpperCase();
  const dst = String(toCurr || src).trim().toUpperCase();
  if (src === dst) return cents;
  const sr = rates[src];
  const dr = rates[dst];
  if (!sr || !dr || sr <= 0 || dr <= 0) return cents;
  const converted = (Number(cents) / sr) * dr;
  return BigInt(Math.round(converted));
}

function parseIsoDate(raw) {
  if (raw === null || raw === undefined) throw new Error("Missing date");
  const s = String(raw).trim();
  if (!s || ["nan", "nat", "none", "null"].includes(s.toLowerCase())) throw new Error("Missing date");

  let y, m, d;
  let match;
  if ((match = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/))) {
    [, y, m, d] = match;
  } else if ((match = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/))) {
    const a = Number(match[1]);
    const b = Number(match[2]);
    y = match[3];
    if (a > 12) { d = a; m = b; } else { d = a; m = b; }
    if (m > 12 && d <= 12) { const tmp = m; m = d; d = tmp; }
  } else {
    const parsed = new Date(s);
    if (!Number.isNaN(parsed.getTime()) && /\d{4}/.test(s)) {
      return parsed.toISOString().slice(0, 10);
    }
    throw new Error(`Invalid date '${s}' (expected YYYY-MM-DD)`);
  }

  const yn = Number(y), mn = Number(m), dn = Number(d);
  const dt = new Date(Date.UTC(yn, mn - 1, dn));
  if (dt.getUTCFullYear() !== yn || dt.getUTCMonth() !== mn - 1 || dt.getUTCDate() !== dn) {
    throw new Error(`Invalid date '${s}' (expected YYYY-MM-DD)`);
  }
  return `${String(yn).padStart(4, "0")}-${String(mn).padStart(2, "0")}-${String(dn).padStart(2, "0")}`;
}

function parsePositiveAmount(raw) {
  if (raw === null || raw === undefined || typeof raw === "boolean") throw new Error("Missing or invalid amount");
  let num;
  if (typeof raw === "number") {
    num = raw;
  } else {
    const s = String(raw).trim();
    if (!s || ["nan", "inf", "-inf", "none", "null", "n/a"].includes(s.toLowerCase())) {
      throw new Error(`Non-numeric amount '${raw}'`);
    }
    const cleaned = s
      .replace(/^\s*([+-]?)\s*(?:rs\.?|inr|usd|eur|gbp|aed|jpy|[₹$€£¥₩₽₺฿₫₱₦₴₪₡])+\s*/i, "$1")
      .replace(/,/g, "")
      .replace(/[₹$€£¥₩₽₺฿₫₱₦₴₪₡\s]+/g, "");
    if (!cleaned || ["nan", "inf", "-inf", "none", "null", "n/a"].includes(cleaned.toLowerCase())) {
      throw new Error(`Non-numeric amount '${raw}'`);
    }
    num = Number(cleaned);
  }
  if (!Number.isFinite(num)) throw new Error(`Non-finite amount '${raw}'`);
  if (num <= 0) throw new Error(`Amount must be greater than 0 (got ${num})`);
  if (num > 1e12) throw new Error("Amount exceeds maximum supported limit");
  return Math.round(num * 100) / 100;
}

function parseCurrency(raw) {
  if (raw === null || raw === undefined) return "USD";
  const s = String(raw).trim().toUpperCase();
  if (!s || ["NAN", "NONE", "NULL"].includes(s)) return "USD";
  if (!/^[A-Z]{3}$/.test(s)) throw new Error(`Invalid currency code '${raw}' (expected 3-letter code like USD)`);
  return s;
}

function validateTx(raw) {
  const date = parseIsoDate(raw.date);
  const cleanText = (v, field, maxLen) => {
    if (v === null || v === undefined) throw new Error(`Missing ${field}`);
    const t = String(v).replace(/[\x00-\x1f\x7f]/g, "").replace(/\s+/g, " ").trim();
    if (!t || ["nan", "none", "null"].includes(t.toLowerCase())) throw new Error(`Missing ${field}`);
    if (t.length > maxLen) throw new Error(`${field} exceeds ${maxLen} characters`);
    return t;
  };
  const description = cleanText(raw.description, "description", 200);
  const category = cleanText(raw.category, "category", 80);
  const chRaw = raw.channel === null || raw.channel === undefined ? "" : String(raw.channel).trim();
  const channel = !chRaw || ["nan", "none", "null"].includes(chRaw.toLowerCase()) ? "Direct" : chRaw.slice(0, 80);
  const tKey = String(raw.type || "").trim().toLowerCase();
  const type = TYPE_SYNONYMS[tKey];
  if (!type) throw new Error(`Invalid transaction type '${raw.type}' (expected 'sale' or 'expense')`);
  const currency = parseCurrency(raw.currency);
  const amount = parsePositiveAmount(raw.amount);
  return {
    id: raw.id ? String(raw.id).slice(0, 100) : null,
    source_id: raw.source_id ? String(raw.source_id).slice(0, 100) : null,
    date, description, category, channel, type, currency, amount,
  };
}

function canonicalHeader(raw) {
  let k = String(raw || "").trim().toLowerCase();
  if (!k || k.startsWith("unnamed:")) return "";
  k = k.replace(/\s*\([^)]*\)\s*$/, "").trim().replace(/\s+/g, "_");
  if (CANONICAL_FIELDS.has(k)) return k;
  return FIELD_ALIASES[k] || k;
}

function parseCsvLines(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let inQuotes = false;
  const clean = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') { cell += '"'; i += 1; } else inQuotes = false;
      } else cell += ch;
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(cell); cell = "";
    } else if (ch === "\n") {
      row.push(cell); rows.push(row); row = []; cell = "";
    } else if (ch === "\r") {
      if (clean[i + 1] === "\n") i += 1;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) { row.push(cell); rows.push(row); }
  return rows;
}

function normalizeUploadedRow(rawRow, sourceName) {
  const out = {};
  let sawInr = sourceName.toLowerCase().includes("inr") || sourceName.includes("₹");
  for (const [k, v] of Object.entries(rawRow)) {
    if (k === "_extra") continue;
    const rawKey = String(k).trim();
    if (rawKey.includes("₹") || rawKey.toLowerCase().includes("(inr)")) sawInr = true;
    const ck = canonicalHeader(rawKey);
    if (!ck) continue;
    if (ck === "amount" && typeof v === "string" && v.includes("₹")) sawInr = true;
    if (!(ck in out) || out[ck] === null || out[ck] === undefined) out[ck] = v;
  }
  if (!("currency" in out) && sawInr) out.currency = "INR";
  if (!("type" in out)) {
    const ls = sourceName.toLowerCase();
    if (ls.includes("expense")) out.type = "expense";
    else if (ls.includes("sale") || ls.includes("revenue")) out.type = "sale";
  }
  return out;
}

const MAX_XLSX_ENTRIES = 128;
const MAX_XLSX_UNCOMPRESSED = 25 * 1024 * 1024;
const XLSX_BUILTIN_DATE_FMTS = new Set([
  14, 15, 16, 17, 18, 19, 20, 21, 22,
  27, 28, 29, 30, 31, 32, 33, 34, 35, 36,
  45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58,
]);

function readU16LE(bytes, off) {
  return bytes[off] | (bytes[off + 1] << 8);
}

function readU32LE(bytes, off) {
  return (bytes[off] | (bytes[off + 1] << 8) | (bytes[off + 2] << 16) | (bytes[off + 3] << 24)) >>> 0;
}

function decodeXmlEntities(str) {
  return String(str || "")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => {
      const cp = parseInt(h, 16);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
    })
    .replace(/&#([0-9]+);/g, (_, d) => {
      const cp = parseInt(d, 10);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
    })
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function getXmlAttr(attrs, name) {
  const re = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`);
  const m = attrs.match(re);
  if (!m) return null;
  return decodeXmlEntities(m[1] !== undefined ? m[1] : m[2]);
}

async function inflateRawWithLimit(compBytes, maxBytes) {
  const ds = new DecompressionStream("deflate-raw");
  const writer = ds.writable.getWriter();
  writer.write(compBytes).then(() => writer.close()).catch(() => {});
  const reader = ds.readable.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new Error("Excel (.xlsx) file expands beyond the safe 25 MB limit");
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let pos = 0;
  for (const ch of chunks) {
    out.set(ch, pos);
    pos += ch.byteLength;
  }
  return out;
}

function openXlsxZip(bytes) {
  // Reject OLE2 encrypted workbooks (D0 CF 11 E0 A1 B1 1A E1)
  if (
    bytes.length >= 8 &&
    bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0 &&
    bytes[4] === 0xa1 && bytes[5] === 0xb1 && bytes[6] === 0x1a && bytes[7] === 0xe1
  ) {
    throw new Error("Password-protected or encrypted Excel files are not supported");
  }
  // Locate End of Central Directory (PK\x05\x06)
  const minPos = Math.max(0, bytes.length - 65557);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= minPos; i -= 1) {
    if (bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 0x05 && bytes[i + 3] === 0x06) {
      eocd = i;
      break;
    }
  }
  if (eocd === -1) throw new Error("Invalid Excel (.xlsx) file (missing zip directory)");

  const totalEntries = readU16LE(bytes, eocd + 10);
  const cdOffset = readU32LE(bytes, eocd + 16);
  if (totalEntries > MAX_XLSX_ENTRIES) {
    throw new Error("Excel (.xlsx) archive contains too many entries");
  }
  if (cdOffset >= bytes.length) throw new Error("Invalid Excel (.xlsx) archive offset");

  const dec = new TextDecoder("utf-8");
  const entries = new Map();
  let totalUncomp = 0;
  let pos = cdOffset;

  for (let i = 0; i < totalEntries; i += 1) {
    if (pos + 46 > bytes.length) throw new Error("Corrupted Excel (.xlsx) directory entry");
    if (readU32LE(bytes, pos) !== 0x02014b50) break;
    const flag = readU16LE(bytes, pos + 8);
    const method = readU16LE(bytes, pos + 10);
    const compSize = readU32LE(bytes, pos + 20);
    const uncompSize = readU32LE(bytes, pos + 24);
    const nameLen = readU16LE(bytes, pos + 28);
    const extraLen = readU16LE(bytes, pos + 30);
    const commentLen = readU16LE(bytes, pos + 32);
    const localOffset = readU32LE(bytes, pos + 42);
    if (pos + 46 + nameLen > bytes.length) throw new Error("Truncated Excel (.xlsx) entry name");
    const name = dec.decode(bytes.subarray(pos + 46, pos + 46 + nameLen)).replace(/\\/g, "/");
    pos += 46 + nameLen + extraLen + commentLen;

    if (flag & 1) throw new Error("Encrypted Excel (.xlsx) files are not supported");
    if (name.includes("\0") || name.startsWith("/") || name.split("/").includes("..")) {
      throw new Error("Unsafe path detected inside Excel (.xlsx) archive");
    }
    totalUncomp += uncompSize;
    if (totalUncomp > MAX_XLSX_UNCOMPRESSED) {
      throw new Error("Excel (.xlsx) file expands beyond the safe 25 MB limit");
    }
    entries.set(name, { name, method, compSize, uncompSize, localOffset });
  }

  let inflatedSoFar = 0;
  async function readEntryText(targetName) {
    const entry = entries.get(targetName);
    if (!entry) return null;
    const lo = entry.localOffset;
    if (lo + 30 > bytes.length || readU32LE(bytes, lo) !== 0x04034b50) {
      throw new Error("Corrupted Excel (.xlsx) local file header");
    }
    const lNameLen = readU16LE(bytes, lo + 26);
    const lExtraLen = readU16LE(bytes, lo + 28);
    const dataStart = lo + 30 + lNameLen + lExtraLen;
    const dataEnd = dataStart + entry.compSize;
    if (dataEnd > bytes.length) throw new Error("Truncated Excel (.xlsx) entry data");
    const compSlice = bytes.subarray(dataStart, dataEnd);
    const remaining = Math.max(0, MAX_XLSX_UNCOMPRESSED - inflatedSoFar);
    let raw;
    if (entry.method === 0) {
      if (compSlice.byteLength > remaining) throw new Error("Excel (.xlsx) file exceeds safe uncompressed size");
      raw = compSlice;
    } else if (entry.method === 8) {
      raw = await inflateRawWithLimit(compSlice, remaining);
    } else {
      throw new Error("Unsupported compression method inside Excel (.xlsx) file");
    }
    inflatedSoFar += raw.byteLength;
    return dec.decode(raw);
  }

  return { entries, readEntryText };
}

function parseXlsxSharedStrings(xml) {
  if (!xml) return [];
  const out = [];
  const siRe = /<si(?:\s[^>]*)?(?:\/>|>([\s\S]*?)<\/si>)/g;
  let m;
  while ((m = siRe.exec(xml)) !== null) {
    const siBody = m[1] || "";
    // Skip phonetic ruby text <rPh>...</rPh> if present
    const cleanBody = siBody.replace(/<rPh(?:\s[^>]*)?>[\s\S]*?<\/rPh>/g, "");
    let text = "";
    const tRe = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>|<t(?:\s[^>]*)?\/>/g;
    let tm;
    while ((tm = tRe.exec(cleanBody)) !== null) {
      if (tm[1] !== undefined) text += decodeXmlEntities(tm[1]);
    }
    out.push(text);
  }
  return out;
}

function isExcelDateFormatCode(code) {
  if (!code) return false;
  const cleaned = String(code)
    .replace(/"[^"]*"/g, "")
    .replace(/\[[^\]]*\]/g, "")
    .replace(/\\./g, "")
    .toLowerCase();
  return /[yd]/.test(cleaned) || /(?:^|[^a-z])m{1,5}(?:[^a-z]|$)/.test(cleaned);
}

function parseXlsxDateStyles(stylesXml) {
  const dateXf = [];
  if (!stylesXml) return dateXf;
  const customDateFmts = new Set();
  const numFmtsBlock = stylesXml.match(/<numFmts(?:\s[^>]*)?>([\s\S]*?)<\/numFmts>/);
  if (numFmtsBlock) {
    const nfRe = /<numFmt\s([^>]*?)\/?>/g;
    let m;
    while ((m = nfRe.exec(numFmtsBlock[1])) !== null) {
      const id = Number(getXmlAttr(m[1], "numFmtId"));
      const code = getXmlAttr(m[1], "formatCode");
      if (Number.isFinite(id) && isExcelDateFormatCode(code)) customDateFmts.add(id);
    }
  }
  const cellXfsBlock = stylesXml.match(/<cellXfs(?:\s[^>]*)?>([\s\S]*?)<\/cellXfs>/);
  if (cellXfsBlock) {
    const xfRe = /<xf\s([^>]*?)(?:\/>|>[\s\S]*?<\/xf>)/g;
    let m;
    while ((m = xfRe.exec(cellXfsBlock[1])) !== null) {
      const nfId = Number(getXmlAttr(m[1], "numFmtId") || 0);
      dateXf.push(XLSX_BUILTIN_DATE_FMTS.has(nfId) || customDateFmts.has(nfId));
    }
  }
  return dateXf;
}

function excelSerialToIso(serial, date1904 = false) {
  const n = Number(serial);
  if (!Number.isFinite(n) || n < 0 || n > 100000) return String(serial);
  const wholeDays = Math.floor(n);
  const epochMs = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  const dt = new Date(epochMs + wholeDays * 86400000);
  if (Number.isNaN(dt.getTime())) return String(serial);
  return dt.toISOString().slice(0, 10);
}

function colRefToIndex(ref) {
  const letters = String(ref || "").match(/^([A-Za-z]+)/);
  if (!letters) return -1;
  let idx = 0;
  const s = letters[1].toUpperCase();
  for (let i = 0; i < s.length; i += 1) {
    idx = idx * 26 + (s.charCodeAt(i) - 64);
  }
  return idx - 1;
}

function parseXlsxWorkbookSheets(wbXml, relsXml, entries) {
  const relMap = new Map();
  if (relsXml) {
    const relRe = /<Relationship\s([^>]*?)\/?>/g;
    let rm;
    while ((rm = relRe.exec(relsXml)) !== null) {
      const id = getXmlAttr(rm[1], "Id");
      let target = getXmlAttr(rm[1], "Target");
      if (!id || !target) continue;
      target = target.replace(/\\/g, "/");
      if (target.startsWith("/")) target = target.slice(1);
      else if (!target.startsWith("xl/")) target = `xl/${target.replace(/^\.\//, "")}`;
      // Normalize any redundant segments
      const parts = [];
      for (const seg of target.split("/")) {
        if (!seg || seg === ".") continue;
        if (seg === "..") parts.pop();
        else parts.push(seg);
      }
      relMap.set(id, parts.join("/"));
    }
  }

  const sheets = [];
  if (wbXml) {
    const shRe = /<sheet\s([^>]*?)\/?>/g;
    let sm;
    while ((sm = shRe.exec(wbXml)) !== null) {
      const name = getXmlAttr(sm[1], "name") || `Sheet${sheets.length + 1}`;
      const rId = getXmlAttr(sm[1], "r:id");
      const target = rId ? relMap.get(rId) : null;
      if (target && entries.has(target)) {
        sheets.push({ name, path: target });
      }
    }
  }
  if (!sheets.length) {
    const fallback = [...entries.keys()]
      .filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    fallback.forEach((p, idx) => sheets.push({ name: `Sheet${idx + 1}`, path: p }));
  }
  return sheets;
}

function parseXlsxWorksheetRows(sheetXml, sharedStrings, dateStyles, date1904) {
  const rows = [];
  if (!sheetXml) return rows;
  const rowRe = /<row(?:\s([^>]*?))?(?:\/>|>([\s\S]*?)<\/row>)/g;
  let rm;
  let autoRowIdx = 0;
  while ((rm = rowRe.exec(sheetXml)) !== null) {
    const rowAttrs = rm[1] || "";
    const rowBody = rm[2] || "";
    if (!rowBody) continue;
    const rNumAttr = Number(getXmlAttr(rowAttrs, "r"));
    const excelRowNo = Number.isFinite(rNumAttr) && rNumAttr > 0 ? rNumAttr : autoRowIdx + 1;
    autoRowIdx = excelRowNo;

    const cells = [];
    const cellRe = /<c(?:\s([^>]*?))?(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cm;
    let nextCol = 0;
    while ((cm = cellRe.exec(rowBody)) !== null) {
      const cAttrs = cm[1] || "";
      const cBody = cm[2] || "";
      const ref = getXmlAttr(cAttrs, "r");
      let colIdx = ref ? colRefToIndex(ref) : nextCol;
      if (colIdx < 0) colIdx = nextCol;
      nextCol = colIdx + 1;

      const cType = getXmlAttr(cAttrs, "t") || "";
      const sIdx = Number(getXmlAttr(cAttrs, "s"));
      const isDateStyle = Number.isFinite(sIdx) && sIdx >= 0 && Boolean(dateStyles[sIdx]);

      let val = null;
      if (cType === "inlineStr") {
        let txt = "";
        const tRe = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g;
        let tm;
        while ((tm = tRe.exec(cBody)) !== null) txt += decodeXmlEntities(tm[1]);
        val = txt;
      } else {
        const vm = cBody.match(/<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/);
        const rawV = vm ? decodeXmlEntities(vm[1]) : null;
        if (rawV === null || rawV === "") {
          val = null;
        } else if (cType === "s") {
          const si = parseInt(rawV, 10);
          val = Number.isFinite(si) && si >= 0 && si < sharedStrings.length ? sharedStrings[si] : "";
        } else if (cType === "str") {
          val = rawV;
        } else if (cType === "b") {
          val = rawV === "1" || rawV.toLowerCase() === "true";
        } else if (cType === "e") {
          val = rawV;
        } else {
          const num = Number(rawV);
          if (Number.isFinite(num)) {
            val = isDateStyle ? excelSerialToIso(num, date1904) : num;
          } else {
            val = rawV;
          }
        }
      }
      while (cells.length <= colIdx) cells.push(null);
      cells[colIdx] = val;
    }
    rows.push({ lineNo: excelRowNo, cells });
  }
  return rows;
}

async function ingestXlsxBytes(bytes, filename) {
  const { entries, readEntryText } = openXlsxZip(bytes);
  const wbXml = await readEntryText("xl/workbook.xml");
  if (!wbXml) throw new Error("Invalid Excel (.xlsx) file (missing workbook.xml)");
  const relsXml = await readEntryText("xl/_rels/workbook.xml.rels");
  const stylesXml = await readEntryText("xl/styles.xml");
  const ssXml = await readEntryText("xl/sharedStrings.xml");

  const date1904 = /date1904\s*=\s*["'](?:1|true)["']/i.test(wbXml);
  const sharedStrings = parseXlsxSharedStrings(ssXml);
  const dateStyles = parseXlsxDateStyles(stylesXml);
  const sheets = parseXlsxWorkbookSheets(wbXml, relsXml, entries);
  if (!sheets.length) throw new Error("Excel (.xlsx) file contains no worksheets");

  const parsedSheets = [];
  for (const sheet of sheets) {
    const sXml = await readEntryText(sheet.path);
    const rows = parseXlsxWorksheetRows(sXml, sharedStrings, dateStyles, date1904);
    if (!rows.some((r) => r.cells.some((c) => c !== null && String(c).trim() !== ""))) continue;
    let headerPos = -1;
    for (let i = 0; i < Math.min(25, rows.length); i += 1) {
      const mapped = new Set(rows[i].cells.map(canonicalHeader).filter((c) => CANONICAL_FIELDS.has(c)));
      if (mapped.has("date") && mapped.size >= 3) { headerPos = i; break; }
    }
    parsedSheets.push({ name: sheet.name, rows, headerPos });
  }
  if (!parsedSheets.length) return { valid: [], quarantine: [] };

  const ledgerSheets = parsedSheets.filter((s) => s.headerPos !== -1);
  const targetSheets = ledgerSheets.length ? ledgerSheets : [parsedSheets[0]];
  const multi = targetSheets.length > 1;

  const valid = [];
  const quarantine = [];
  let totalRows = 0;

  for (const sheet of targetSheets) {
    const hPos = sheet.headerPos !== -1 ? sheet.headerPos : 0;
    const headerRow = sheet.rows[hPos].cells;
    const header = headerRow.map((h) => String(h ?? "").trim());
    // Trim trailing empty header columns so blank Excel formatting doesn't trigger false extra-column flags
    while (header.length && !header[header.length - 1]) header.pop();
    const sourceLabel = multi ? `${filename} [${sheet.name}]` : filename;
    const dateColIndices = new Set(header.map((h, idx) => (canonicalHeader(h) === "date" ? idx : -1)).filter((idx) => idx >= 0));

    for (let i = hPos + 1; i < sheet.rows.length; i += 1) {
      const { lineNo, cells } = sheet.rows[i];
      if (!cells.some((c) => c !== null && c !== undefined && String(c).trim() !== "")) continue;
      if (totalRows >= MAX_ROWS) throw new Error(`Excel file exceeds the ${MAX_ROWS}-row limit`);
      totalRows += 1;

      const obj = {};
      let hasExtra = false;
      for (let c = 0; c < header.length; c += 1) {
        if (!header[c]) continue;
        let cellVal = c < cells.length ? cells[c] : null;
        if (dateColIndices.has(c) && typeof cellVal === "number" && cellVal >= 1 && cellVal <= 80000) {
          cellVal = excelSerialToIso(cellVal, date1904);
        }
        obj[header[c]] = cellVal;
      }
      if (cells.length > header.length) {
        const extra = cells.slice(header.length).filter((c) => c !== null && c !== undefined && String(c).trim() !== "");
        if (extra.length) { obj._extra = extra; hasExtra = true; }
      }
      if (hasExtra) {
        quarantine.push({ line_number: lineNo, raw_value: obj, reason: "Row has more columns than header", source: sourceLabel });
        continue;
      }
      try {
        const normalized = normalizeUploadedRow(obj, sourceLabel);
        valid.push(validateTx(normalized));
      } catch (err) {
        quarantine.push({ line_number: lineNo, raw_value: obj, reason: err.message, source: sourceLabel });
      }
    }
  }
  return { valid, quarantine };
}

function ingestContent(text, filename) {
  const lower = filename.toLowerCase();
  const indexed = [];
  if (lower.endsWith(".csv")) {
    const rawRows = parseCsvLines(text);
    if (rawRows.length === 0) return { valid: [], quarantine: [] };
    let headerIdx = 0;
    for (let i = 0; i < Math.min(20, rawRows.length); i += 1) {
      const mapped = new Set(rawRows[i].map(canonicalHeader).filter((c) => CANONICAL_FIELDS.has(c)));
      if (mapped.has("date") && mapped.size >= 3) { headerIdx = i; break; }
    }
    const header = rawRows[headerIdx].map((h) => String(h).trim());
    for (let i = headerIdx + 1; i < rawRows.length; i += 1) {
      const r = rawRows[i];
      if (!r.some((c) => String(c || "").trim())) continue;
      if (indexed.length >= MAX_ROWS) throw new Error(`CSV file exceeds the ${MAX_ROWS}-row limit`);
      const obj = {};
      for (let c = 0; c < header.length; c += 1) obj[header[c]] = c < r.length ? r[c] : null;
      if (r.length > header.length) obj._extra = r.slice(header.length);
      indexed.push([i + 1, obj]);
    }
  } else if (lower.endsWith(".json")) {
    if (!text.trim()) return { valid: [], quarantine: [] };
    const payload = JSON.parse(text.replace(/^\uFEFF/, ""));
    const items = Array.isArray(payload) ? payload : Array.isArray(payload?.transactions) ? payload.transactions : null;
    if (!items) throw new Error("JSON root must be an array of objects or {'transactions': [...]}");
    if (items.length > MAX_ROWS) throw new Error(`JSON file exceeds the ${MAX_ROWS}-row limit`);
    items.forEach((item, idx) => indexed.push([idx + 1, item]));
  } else if (lower.endsWith(".xlsx")) {
    throw new Error("Use binary Excel (.xlsx) upload handler");
  } else if (lower.endsWith(".xls")) {
    throw new Error("Legacy .xls files are not supported; re-save as .xlsx, .csv, or .json");
  } else {
    throw new Error("Unsupported file type (allowed: .csv, .xlsx, .json)");
  }

  const valid = [];
  const quarantine = [];
  for (const [lineNo, rawItem] of indexed) {
    if (!rawItem || typeof rawItem !== "object" || Array.isArray(rawItem)) {
      quarantine.push({ line_number: lineNo, raw_value: String(rawItem), reason: "Expected a key/value object row", source: filename });
      continue;
    }
    if (rawItem._extra) {
      quarantine.push({ line_number: lineNo, raw_value: rawItem, reason: "Row has more columns than header", source: filename });
      continue;
    }
    try {
      const normalized = normalizeUploadedRow(rawItem, filename);
      valid.push(validateTx(normalized));
    } catch (err) {
      quarantine.push({ line_number: lineNo, raw_value: rawItem, reason: err.message, source: filename });
    }
  }
  return { valid, quarantine };
}

function analyzeLedger(reqBody, rates, ratesSource) {
  const rawTx = Array.isArray(reqBody?.transactions) ? reqBody.transactions : [];
  if (rawTx.length > MAX_ROWS) throw new Error(`Too many transactions (max ${MAX_ROWS})`);

  const targetCurr = reqBody?.target_currency ? parseCurrency(reqBody.target_currency) : null;
  const anomalyThresholdCents = toCents(Number(reqBody?.anomaly_threshold) > 0 ? Number(reqBody.anomaly_threshold) : 5000);
  const spikeThresholdCents = toCents(Number(reqBody?.spike_delta_threshold) > 0 ? Number(reqBody.spike_delta_threshold) : 3000);
  const pageSize = Math.min(500, Math.max(1, Number(reqBody?.page_size) || 25));
  const reqPage = Math.max(1, Number(reqBody?.page) || 1);

  const normalized = [];
  const allCats = new Set();
  const allChans = new Set();

  for (let i = 0; i < rawTx.length; i += 1) {
    let tx;
    try { tx = validateTx(rawTx[i]); } catch { continue; }
    const amtCents = toCents(tx.amount);
    const convCents = targetCurr ? convertCents(amtCents, tx.currency, targetCurr, rates) : amtCents;
    const effCurr = targetCurr || tx.currency;
    const signedCents = tx.type === "sale" ? convCents : -convCents;
    const id = tx.id || `tx-${String(i + 1).padStart(4, "0")}-${randomToken(3)}`;
    allCats.add(tx.category);
    allChans.add(tx.channel);
    normalized.push({
      id, source_id: tx.source_id, date: tx.date, description: tx.description,
      category: tx.category, channel: tx.channel, type: tx.type,
      currency: tx.currency, amountCents: amtCents, convCents, effCurr, signedCents,
    });
  }

  normalized.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));

  const catF = (reqBody?.category || "").trim().toLowerCase();
  const chF = (reqBody?.channel || "").trim().toLowerCase();
  const typeF = (reqBody?.transaction_type || "").trim().toLowerCase();
  const startF = (reqBody?.start_date || "").trim();
  const endF = (reqBody?.end_date || "").trim();
  const minCents = reqBody?.min_amount !== null && reqBody?.min_amount !== undefined && reqBody?.min_amount !== ""
    ? toCents(reqBody.min_amount) : null;
  const searchF = (reqBody?.search || "").trim().toLowerCase();
  const onlyAnomalies = Boolean(reqBody?.only_anomalies);

  const filtered = normalized.filter((r) => {
    if (catF && catF !== "all" && r.category.toLowerCase() !== catF) return false;
    if (chF && chF !== "all" && r.channel.toLowerCase() !== chF) return false;
    if (typeF && typeF !== "all" && r.type.toLowerCase() !== typeF) return false;
    if (startF && r.date < startF) return false;
    if (endF && r.date > endF) return false;
    if (minCents !== null && r.convCents < minCents) return false;
    if (searchF) {
      const hay = `${r.description} ${r.category} ${r.channel} ${r.date} ${r.type} ${r.id}`.toLowerCase();
      if (!hay.includes(searchF)) return false;
    }
    return true;
  });

  const unitPrefix = targetCurr ? `${targetCurr} ` : "$";
  let running = 0n;
  let enriched = filtered.map((r, idx) => {
    running += r.signedCents;
    const delta = idx === 0 ? 0n : r.convCents - filtered[idx - 1].convCents;
    const reasons = [];
    if (r.convCents >= anomalyThresholdCents) {
      reasons.push(`High value (>= ${unitPrefix}${fromCents(anomalyThresholdCents).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })})`);
    }
    const absDelta = delta < 0n ? -delta : delta;
    if (absDelta >= spikeThresholdCents) {
      const sign = delta >= 0n ? "+" : "-";
      reasons.push(`Step spike (${sign}${unitPrefix}${fromCents(absDelta).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })})`);
    }
    return {
      id: r.id,
      source_id: r.source_id,
      date: r.date,
      description: r.description,
      category: r.category,
      channel: r.channel,
      type: r.type,
      currency: r.currency,
      amount: fromCents(r.amountCents),
      converted_amount: fromCents(r.convCents),
      converted_currency: r.effCurr,
      signed_amount: fromCents(r.signedCents),
      running_balance: fromCents(running),
      step_delta: fromCents(delta),
      is_anomaly: reasons.length > 0,
      anomaly_reason: reasons.length ? reasons.join("; ") : null,
      _convCents: r.convCents,
      _signedCents: r.signedCents,
    };
  });

  if (onlyAnomalies) enriched = enriched.filter((r) => r.is_anomaly);

  let totalCents = 0n, salesCents = 0n, expCents = 0n;
  let salesCount = 0, expCount = 0, flaggedCount = 0;
  const catMap = new Map();
  const chanMap = new Map();
  const monthMap = new Map();

  for (const r of enriched) {
    totalCents += r._convCents;
    if (r.type === "sale") { salesCents += r._convCents; salesCount += 1; }
    else { expCents += r._convCents; expCount += 1; }
    if (r.is_anomaly) flaggedCount += 1;

    const addGroup = (map, key) => {
      const g = map.get(key) || { label: key, total: 0n, count: 0, sales: 0n, expenses: 0n };
      g.total += r._convCents; g.count += 1;
      if (r.type === "sale") g.sales += r._convCents; else g.expenses += r._convCents;
      map.set(key, g);
    };
    addGroup(catMap, r.category);
    addGroup(chanMap, r.channel);

    const mk = r.date.slice(0, 7);
    const mb = monthMap.get(mk) || { total: 0n, sales: 0n, expenses: 0n, net: 0n, count: 0 };
    mb.total += r._convCents; mb.net += r._signedCents; mb.count += 1;
    if (r.type === "sale") mb.sales += r._convCents; else mb.expenses += r._convCents;
    monthMap.set(mk, mb);
  }

  const netCents = salesCents - expCents;
  const orderedMonths = Array.from(monthMap.keys()).sort();
  let cumGross = 0n, cumNet = 0n;
  const monthlySeries = orderedMonths.map((month) => {
    const b = monthMap.get(month);
    cumGross += b.total; cumNet += b.net;
    return {
      month,
      total_amount: fromCents(b.total),
      sales: fromCents(b.sales),
      expenses: fromCents(b.expenses),
      net_amount: fromCents(b.net),
      cumulative_amount: fromCents(cumGross),
      cumulative_net_balance: fromCents(cumNet),
      transaction_count: b.count,
    };
  });

  let momPct = null;
  if (monthlySeries.length >= 2) {
    const prev = monthlySeries[monthlySeries.length - 2].net_amount;
    const curr = monthlySeries[monthlySeries.length - 1].net_amount;
    if (prev !== 0) momPct = Math.round(((curr - prev) / Math.abs(prev)) * 1000) / 10;
  }

  const formatGroups = (map) => Array.from(map.values())
    .map((g) => ({ label: g.label, total: fromCents(g.total), count: g.count, sales: fromCents(g.sales), expenses: fromCents(g.expenses) }))
    .sort((a, b) => b.total - a.total);

  const txOut = enriched.map(({ _convCents, _signedCents, ...rest }) => rest);
  const totalFiltered = txOut.length;
  const totalPages = Math.max(1, Math.ceil(totalFiltered / pageSize));
  const currentPage = Math.min(reqPage, totalPages);
  const startIdx = (currentPage - 1) * pageSize;

  return {
    transactions: txOut,
    paged_transactions: txOut.slice(startIdx, startIdx + pageSize),
    total_filtered: totalFiltered,
    page: currentPage,
    page_size: pageSize,
    total_pages: totalPages,
    summary: {
      total_amount: fromCents(totalCents),
      total_sales: fromCents(salesCents),
      total_expenses: fromCents(expCents),
      net_balance: fromCents(netCents),
      profit_margin_pct: salesCents > 0n ? Math.round((Number(netCents) / Number(salesCents)) * 1000) / 10 : 0.0,
      mom_profit_change_pct: momPct,
      sales_count: salesCount,
      expense_count: expCount,
      transaction_count: totalFiltered,
      average_transaction: totalFiltered ? Math.round((Number(totalCents) / totalFiltered)) / 100 : 0.0,
      flagged_count: flaggedCount,
      anomaly_share_pct: totalFiltered ? Math.round((flaggedCount / totalFiltered) * 10000) / 100 : 0.0,
      categories: Array.from(allCats).sort(),
      channels: Array.from(allChans).sort(),
      display_currency: targetCurr || "USD",
      rates_source: ratesSource,
      category_totals: formatGroups(catMap),
      channel_totals: formatGroups(chanMap),
      monthly_series: monthlySeries,
    },
  };
}

function publicUser(row) {
  return {
    id: row.id,
    name: row.name,
    username: row.username || null,
    avatar_url: row.avatar_url || null,
    email: row.email,
    auth_provider: row.auth_provider,
    email_verified: Boolean(row.email_verified),
    accepted_terms: Boolean(row.accepted_terms),
    created_at: row.created_at,
  };
}

async function checkRateLimit(env, key, maxReq, windowSec = 60) {
  const now = Math.floor(Date.now() / 1000);
  try {
    const row = await env.DB.prepare("SELECT count, reset_at FROM rate_limits WHERE bucket_key = ?").bind(key).first();
    if (!row || row.reset_at <= now) {
      await env.DB.prepare(
        "INSERT INTO rate_limits (bucket_key, count, reset_at) VALUES (?, 1, ?) ON CONFLICT(bucket_key) DO UPDATE SET count = 1, reset_at = excluded.reset_at"
      ).bind(key, now + windowSec).run();
      return true;
    }
    if (row.count >= maxReq) return false;
    await env.DB.prepare("UPDATE rate_limits SET count = count + 1 WHERE bucket_key = ?").bind(key).run();
    return true;
  } catch {
    return true;
  }
}

async function verifyTurnstile(env, token, ip) {
  const secret = (env.TURNSTILE_SECRET_KEY || "").trim();
  if (!secret) return true;
  if (!token || !token.trim()) return false;
  try {
    const body = new FormData();
    body.append("secret", secret);
    body.append("response", token.trim());
    if (ip && ip !== "unknown") body.append("remoteip", ip);
    const resp = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body });
    if (!resp.ok) return false;
    const data = await resp.json();
    return Boolean(data.success);
  } catch {
    return false;
  }
}

async function getSession(env, request) {
  const cookies = parseCookies(request.headers.get("Cookie"));
  const raw = cookies[SESSION_COOKIE];
  if (!raw) return null;
  const hash = await sha256Hex(raw);
  const sess = await env.DB.prepare("SELECT user_id, csrf_token, expires_at FROM sessions WHERE token_hash = ?").bind(hash).first();
  if (!sess) return null;
  if (Date.parse(sess.expires_at) < Date.now()) {
    await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(hash).run();
    return null;
  }
  const user = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(sess.user_id).first();
  if (!user) return null;
  return { user: publicUser(user), csrf: sess.csrf_token, tokenHash: hash };
}

async function createSession(env, userId) {
  const raw = randomToken(32);
  const csrf = randomToken(24);
  const nowIso = new Date().toISOString();
  const expIso = new Date(Date.now() + SESSION_TTL_MS).toISOString();
  await env.DB.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(nowIso).run();
  await env.DB.prepare(
    "INSERT INTO sessions (token_hash, user_id, csrf_token, created_at, expires_at) VALUES (?, ?, ?, ?, ?)"
  ).bind(await sha256Hex(raw), userId, csrf, nowIso, expIso).run();
  return { raw, csrf };
}

function checkCsrf(expected, request) {
  const got = request.headers.get("X-CSRF-Token");
  return got && timingSafeEqualStr(expected, got);
}

async function loadUserLedger(env, userId) {
  const txRes = await env.DB.prepare(
    "SELECT id, source_id, date, description, category, channel, type, currency, amount FROM transactions WHERE user_id = ? ORDER BY date ASC, created_at ASC"
  ).bind(userId).all();
  const qRes = await env.DB.prepare(
    "SELECT source_id, line_number, source, reason, raw_value FROM quarantine_logs WHERE user_id = ? ORDER BY id ASC"
  ).bind(userId).all();
  const fRes = await env.DB.prepare(
    "SELECT id, filename, valid_count, quarantine_count, is_active, uploaded_at FROM upload_files WHERE user_id = ? ORDER BY uploaded_at DESC"
  ).bind(userId).all();

  const txRows = [];
  for (const r of txRes.results || []) {
    txRows.push({ ...r, description: (await decryptField(env, r.description)) || "" });
  }
  const qRows = (qRes.results || []).map((q) => {
    let rawVal = q.raw_value;
    try { rawVal = JSON.parse(q.raw_value); } catch { /* keep string */ }
    return { line_number: q.line_number, source: q.source, source_id: q.source_id, reason: q.reason, raw_value: rawVal };
  });
  const files = (fRes.results || []).map((f) => ({ ...f, is_active: Boolean(f.is_active) }));
  return { txRows, qRows, files };
}

async function sendResendEmail(env, to, name, code) {
  const apiKey = (env.RESEND_API_KEY || "").trim();
  const from = (env.EMAIL_FROM || "").trim();
  if (!apiKey || !from) return false;
  const resp = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from,
      to: [to],
      subject: "Your LedgerFlow verification code",
      text: `Hi ${name},\n\nYour LedgerFlow verification code is: ${code}\n\nThis code expires in 15 minutes.`,
    }),
  });
  return resp.ok;
}

function buildCsvExport(rows) {
  const fields = [
    "id", "date", "description", "category", "channel", "type", "currency",
    "amount", "converted_currency", "converted_amount", "signed_amount",
    "running_balance", "step_delta", "is_anomaly", "anomaly_reason",
  ];
  const esc = (v) => {
    const s = v === null || v === undefined ? "" : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [fields.join(",")];
  for (const r of rows) {
    const clean = {
      ...r,
      id: sanitizeCsvCell(r.id),
      description: sanitizeCsvCell(r.description),
      category: sanitizeCsvCell(r.category),
      channel: sanitizeCsvCell(r.channel),
      anomaly_reason: sanitizeCsvCell(r.anomaly_reason || ""),
    };
    lines.push(fields.map((f) => esc(clean[f])).join(","));
  }
  return lines.join("\n") + "\n";
}

async function handleApi(request, env, url) {
  const path = url.pathname;
  const method = request.method.toUpperCase();
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";

  if (isBlockedBot(request.headers.get("User-Agent"))) {
    return errResponse(403, "Automated crawlers and scanners are not permitted");
  }

  if (path === "/api/health" && method === "GET") {
    return jsonResponse({ status: "ok", edge: "cloudflare-workers" });
  }

  const okRate = await checkRateLimit(env, `api:${ip}`, 120, 60);
  if (!okRate) return errResponse(429, "Rate limit exceeded — please slow down", { });

  if (path === "/api/currencies" && method === "GET") {
    const { source } = await getRates(false);
    return jsonResponse({ currencies: WORLD_CURRENCIES, rates_source: source }, 200, { "Cache-Control": "public, max-age=3600" });
  }

  if (path === "/api/auth/providers" && method === "GET") {
    return jsonResponse({
      google_configured: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
      smtp_configured: Boolean(env.RESEND_API_KEY && env.EMAIL_FROM),
      turnstile_configured: Boolean(env.TURNSTILE_SECRET_KEY),
    });
  }

  if (path === "/api/auth/me" && method === "GET") {
    const sess = await getSession(env, request);
    if (!sess) return jsonResponse({ authenticated: false, user: null, csrf_token: null });
    return jsonResponse({ authenticated: true, user: sess.user, csrf_token: sess.csrf });
  }

  if (path.startsWith("/api/auth/") && method === "POST") {
    const authOk = await checkRateLimit(env, `auth:${ip}`, 25, 60);
    if (!authOk) return errResponse(429, "Too many authentication attempts — please wait a minute");
  }

  if (path === "/api/auth/signup" && method === "POST") {
    const body = await request.json().catch(() => ({}));
    if (!(await verifyTurnstile(env, request.headers.get("X-Turnstile-Token"), ip))) {
      return errResponse(403, "Bot verification failed");
    }
    if (!body.accepted_terms) return errResponse(400, "You must accept the Terms of Service and Privacy Policy");
    let email, pw, name;
    try {
      email = validateEmail(body.email);
      pw = validatePassword(body.password);
      name = sanitizeDisplayName(body.name);
      if (name.length < 2) throw new Error("Enter your name (at least 2 characters)");
    } catch (e) { return errResponse(400, e.message); }

    const existing = await env.DB.prepare("SELECT * FROM users WHERE email = ?").bind(email).first();
    const pwHash = await hashPassword(pw);
    let userId;
    if (existing) {
      if (existing.email_verified) return errResponse(409, "An account with this email already exists — please sign in");
      userId = existing.id;
      await env.DB.prepare("UPDATE users SET name = ?, password_hash = ? WHERE id = ?").bind(name, pwHash, userId).run();
    } else {
      userId = crypto.randomUUID();
      const now = new Date().toISOString();
      await env.DB.prepare(
        "INSERT INTO users (id, name, email, password_hash, auth_provider, accepted_terms, accepted_terms_at, email_verified, created_at) VALUES (?, ?, ?, ?, 'email', 1, ?, 0, ?)"
      ).bind(userId, name, email, pwHash, now, now).run();
    }

    const code = randomOtp();
    const exp = new Date(Date.now() + VERIFY_TTL_MS).toISOString();
    await env.DB.prepare("DELETE FROM email_verifications WHERE expires_at < ?").bind(new Date().toISOString()).run();
    await env.DB.prepare(
      "INSERT INTO email_verifications (user_id, code_hash, expires_at, attempts) VALUES (?, ?, ?, 0) ON CONFLICT(user_id) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at, attempts = 0"
    ).bind(userId, await sha256Hex(code), exp).run();

    const sent = await sendResendEmail(env, email, name, code);
    await env.DB.prepare(
      "INSERT INTO email_outbox (user_id, recipient, subject, body, delivery_status, created_at) VALUES (?, ?, ?, ?, ?, ?)"
    ).bind(
      userId,
      await encryptField(env, email),
      "Your LedgerFlow verification code",
      await encryptField(env, sent ? "Sent via Resend API (code redacted)." : "Email provider not configured."),
      sent ? "smtp" : "smtp_unconfigured",
      new Date().toISOString()
    ).run();

    return jsonResponse({
      status: "verification_required",
      email,
      delivery_mode: sent ? "smtp" : "smtp_unconfigured",
      message: sent
        ? `Verification code sent to ${email}. Check your inbox to activate your account.`
        : `Email provider not configured on this edge deployment yet. Configure RESEND_API_KEY and EMAIL_FROM secrets or use guest upload.`,
    });
  }

  if (path === "/api/auth/verify" && method === "POST") {
    const body = await request.json().catch(() => ({}));
    let email;
    try { email = validateEmail(body.email); } catch (e) { return errResponse(400, e.message); }
    const code = String(body.code || "").trim();
    const user = await env.DB.prepare("SELECT * FROM users WHERE email = ?").bind(email).first();
    if (!user) return errResponse(400, "Invalid verification code or email");
    const ver = await env.DB.prepare("SELECT * FROM email_verifications WHERE user_id = ?").bind(user.id).first();
    if (!ver) return errResponse(400, "No active verification code — request a new one");
    if (ver.attempts >= MAX_VERIFY_ATTEMPTS) return errResponse(400, "Too many wrong attempts — request a new code");
    if (Date.parse(ver.expires_at) < Date.now()) return errResponse(400, "Verification code expired — request a new one");
    if (!timingSafeEqualStr(await sha256Hex(code), ver.code_hash)) {
      await env.DB.prepare("UPDATE email_verifications SET attempts = attempts + 1 WHERE user_id = ?").bind(user.id).run();
      return errResponse(400, "Invalid verification code");
    }
    await env.DB.prepare("UPDATE users SET email_verified = 1, failed_attempts = 0, locked_until = NULL WHERE id = ?").bind(user.id).run();
    await env.DB.prepare("DELETE FROM email_verifications WHERE user_id = ?").bind(user.id).run();
    const { raw, csrf } = await createSession(env, user.id);
    const updated = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(user.id).first();
    return jsonResponse(
      { authenticated: true, user: publicUser(updated), csrf_token: csrf },
      200,
      { "Set-Cookie": setCookieHeader(SESSION_COOKIE, raw, 60 * 60 * 24 * 7) }
    );
  }

  if (path === "/api/auth/resend" && method === "POST") {
    const body = await request.json().catch(() => ({}));
    let email;
    try { email = validateEmail(body.email); } catch (e) { return errResponse(400, e.message); }
    const user = await env.DB.prepare("SELECT * FROM users WHERE email = ?").bind(email).first();
    const configured = Boolean(env.RESEND_API_KEY && env.EMAIL_FROM);
    if (!user || user.email_verified) {
      return jsonResponse({ status: "verification_required", email, delivery_mode: configured ? "smtp" : "smtp_unconfigured", message: `If ${email} has an unverified registration, a fresh code has been prepared.` });
    }
    const code = randomOtp();
    await env.DB.prepare(
      "INSERT INTO email_verifications (user_id, code_hash, expires_at, attempts) VALUES (?, ?, ?, 0) ON CONFLICT(user_id) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at, attempts = 0"
    ).bind(user.id, await sha256Hex(code), new Date(Date.now() + VERIFY_TTL_MS).toISOString()).run();
    const sent = await sendResendEmail(env, email, user.name, code);
    return jsonResponse({
      status: "verification_required",
      email,
      delivery_mode: sent ? "smtp" : "smtp_unconfigured",
      message: sent ? `A new verification code was sent to ${email}.` : "Email provider not configured on this edge deployment yet.",
    });
  }

  if (path === "/api/auth/login" && method === "POST") {
    const body = await request.json().catch(() => ({}));
    if (!(await verifyTurnstile(env, request.headers.get("X-Turnstile-Token"), ip))) {
      return errResponse(403, "Bot verification failed");
    }
    let email;
    try { email = validateEmail(body.email); } catch { return errResponse(401, "Invalid email or password"); }
    const user = await env.DB.prepare("SELECT * FROM users WHERE email = ?").bind(email).first();
    if (!user) return errResponse(401, "Invalid email or password");
    if (user.locked_until && Date.parse(user.locked_until) > Date.now()) {
      return errResponse(429, "Account temporarily locked after multiple failed attempts — try again in 15 minutes");
    }
    const okPw = await verifyPassword(String(body.password || ""), user.password_hash);
    if (!okPw) {
      const next = (user.failed_attempts || 0) + 1;
      const locked = next >= LOCKOUT_THRESHOLD ? new Date(Date.now() + LOCKOUT_MS).toISOString() : null;
      await env.DB.prepare("UPDATE users SET failed_attempts = ?, locked_until = ? WHERE id = ?").bind(next, locked, user.id).run();
      return errResponse(401, "Invalid email or password");
    }
    if (!user.email_verified) {
      return errResponse(403, "Please verify your email address before signing in", { code: "EMAIL_UNVERIFIED", email });
    }
    await env.DB.prepare("UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE id = ?").bind(user.id).run();
    const { raw, csrf } = await createSession(env, user.id);
    return jsonResponse(
      { authenticated: true, user: publicUser(user), csrf_token: csrf },
      200,
      { "Set-Cookie": setCookieHeader(SESSION_COOKIE, raw, 60 * 60 * 24 * 7) }
    );
  }

  if (path === "/api/auth/logout" && method === "POST") {
    const sess = await getSession(env, request);
    if (sess) {
      if (!checkCsrf(sess.csrf, request)) return errResponse(403, "Invalid or missing CSRF token");
      await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(sess.tokenHash).run();
    }
    return jsonResponse({ ok: true }, 200, { "Set-Cookie": setCookieHeader(SESSION_COOKIE, "", 0) });
  }

  if (path === "/api/auth/profile" && method === "PUT") {
    const sess = await getSession(env, request);
    if (!sess) return errResponse(401, "Authentication required");
    if (!checkCsrf(sess.csrf, request)) return errResponse(403, "Invalid or missing CSRF token");
    const body = await request.json().catch(() => ({}));
    let name, username, avatar;
    try {
      name = sanitizeDisplayName(body.name);
      if (name.length < 2) throw new Error("Enter your name");
      username = validateUsername(body.username);
      avatar = validateAvatar(body.avatar_url);
    } catch (e) { return errResponse(400, e.message); }
    try {
      await env.DB.prepare("UPDATE users SET name = ?, username = ?, avatar_url = ? WHERE id = ?")
        .bind(name, username, avatar, sess.user.id).run();
    } catch {
      return errResponse(409, "This username is already taken");
    }
    const updated = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(sess.user.id).first();
    return jsonResponse(publicUser(updated));
  }

  if (path === "/api/auth/google/login" && method === "GET") {
    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
      return errResponse(503, "Google OAuth is not configured on this server.");
    }
    const redirectUri = env.GOOGLE_REDIRECT_URI || `${url.origin}/api/auth/google/callback`;
    const state = randomToken(24);
    const verifier = randomToken(48);
    const challenge = await pkceChallenge(verifier);
    const params = new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: "openid email profile",
      state,
      code_challenge: challenge,
      code_challenge_method: "S256",
      prompt: "select_account",
    });
    const h = securityHeaders(true);
    h.set("Location", `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
    h.append("Set-Cookie", setCookieHeader(OAUTH_COOKIE, JSON.stringify({ state, verifier }), 600));
    return new Response(null, { status: 302, headers: h });
  }

  if (path === "/api/auth/google/callback" && method === "GET") {
    if (url.searchParams.get("error")) {
      return new Response(null, {
        status: 302,
        headers: { Location: "/-home?oauth_error=cancelled", "Set-Cookie": setCookieHeader(OAUTH_COOKIE, "", 0) },
      });
    }
    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state");
    const cookies = parseCookies(request.headers.get("Cookie"));
    if (!code || !state || !cookies[OAUTH_COOKIE] || !env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
      return errResponse(400, "Google sign-in failed or was cancelled");
    }
    let saved;
    try { saved = JSON.parse(cookies[OAUTH_COOKIE]); } catch { return errResponse(400, "Invalid OAuth state"); }
    if (!timingSafeEqualStr(String(saved.state), state)) return errResponse(400, "OAuth state mismatch");

    const redirectUri = env.GOOGLE_REDIRECT_URI || `${url.origin}/api/auth/google/callback`;
    const tokResp = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: env.GOOGLE_CLIENT_ID,
        client_secret: env.GOOGLE_CLIENT_SECRET,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
        code_verifier: String(saved.verifier),
      }),
    });
    if (!tokResp.ok) return errResponse(400, "Failed to exchange Google code");
    const tok = await tokResp.json();
    const profResp = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { Authorization: `Bearer ${tok.access_token}` },
    });
    if (!profResp.ok) return errResponse(400, "Could not retrieve Google profile");
    const prof = await profResp.json();
    if (!prof.email_verified || !prof.email || !prof.sub) return errResponse(400, "Google email is not verified");

    const email = String(prof.email).toLowerCase();
    const name = sanitizeDisplayName(prof.name || email.split("@")[0]);
    const now = new Date().toISOString();
    let user = await env.DB.prepare("SELECT * FROM users WHERE google_sub = ? OR email = ?").bind(String(prof.sub), email).first();
    if (user) {
      if (user.google_sub && user.google_sub !== String(prof.sub)) {
        return new Response(null, { status: 302, headers: { Location: "/-home?oauth_error=account_mismatch", "Set-Cookie": setCookieHeader(OAUTH_COOKIE, "", 0) } });
      }
      await env.DB.prepare(
        "UPDATE users SET name = ?, google_sub = ?, password_hash = CASE WHEN email_verified = 0 THEN NULL ELSE password_hash END, email_verified = 1, accepted_terms = 1, accepted_terms_at = COALESCE(accepted_terms_at, ?) WHERE id = ?"
      ).bind(name, String(prof.sub), now, user.id).run();
    } else {
      const id = crypto.randomUUID();
      await env.DB.prepare(
        "INSERT INTO users (id, name, email, password_hash, auth_provider, google_sub, accepted_terms, accepted_terms_at, email_verified, created_at) VALUES (?, ?, ?, NULL, 'google', ?, 1, ?, 1, ?)"
      ).bind(id, name, email, String(prof.sub), now, now).run();
      user = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(id).first();
    }
    const { raw } = await createSession(env, user.id);
    const h = securityHeaders(true);
    h.set("Location", "/-home");
    h.append("Set-Cookie", setCookieHeader(OAUTH_COOKIE, "", 0));
    h.append("Set-Cookie", setCookieHeader(SESSION_COOKIE, raw, 60 * 60 * 24 * 7));
    return new Response(null, { status: 302, headers: h });
  }

  if (path === "/api/analyze" && method === "POST") {
    const body = await request.json().catch(() => ({}));
    const needsFx = body?.target_currency && Array.isArray(body?.transactions) &&
      body.transactions.some((t) => String(t?.currency || "USD").toUpperCase() !== String(body.target_currency).toUpperCase());
    const { rates, source } = needsFx ? await getRates(false) : { rates: FALLBACK_RATES, source: body?.target_currency ? "same_currency" : "none" };
    try {
      return jsonResponse(analyzeLedger(body, rates, source));
    } catch (e) { return errResponse(400, e.message); }
  }

  if (path === "/api/export" && method === "POST") {
    const body = await request.json().catch(() => ({}));
    const { rates, source } = body?.target_currency ? await getRates(false) : { rates: FALLBACK_RATES, source: "none" };
    const analysis = analyzeLedger(body, rates, source);
    const h = securityHeaders(true);
    h.set("Content-Type", "text/csv; charset=utf-8");
    h.set("Content-Disposition", 'attachment; filename="cleaned_ledger.csv"');
    return new Response(buildCsvExport(analysis.transactions), { status: 200, headers: h });
  }

  if (path === "/api/upload" && method === "POST") {
    const form = await request.formData().catch(() => null);
    const file = form?.get("file");
    if (!file || typeof file === "string") return errResponse(400, "Missing uploaded file");
    if (file.size > MAX_UPLOAD_BYTES) return errResponse(413, "Uploaded file exceeds 5 MB limit");
    const filename = String(file.name || "upload.csv").split(/[\\/]/).pop();
    const bytes = new Uint8Array(await file.arrayBuffer());
    let parsed;
    try {
      if (filename.toLowerCase().endsWith(".xlsx")) {
        parsed = await ingestXlsxBytes(bytes, filename);
      } else {
        const text = new TextDecoder("utf-8").decode(bytes);
        parsed = ingestContent(text, filename);
      }
    } catch (e) {
      return errResponse(400, e.message);
    }

    const sourceId = `file-${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
    const uploadedAt = new Date().toISOString();
    const taggedValid = parsed.valid.map((r) => ({ ...r, id: r.id || `tx-${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`, source_id: sourceId }));
    const taggedQ = parsed.quarantine.map((q) => ({ ...q, source_id: sourceId }));

    const sess = await getSession(env, request);
    if (sess) {
      if (!checkCsrf(sess.csrf, request)) return errResponse(403, "Invalid or missing CSRF token");
      if (taggedValid.length || taggedQ.length) {
        const stmts = [
          env.DB.prepare(
            "INSERT INTO upload_files (id, user_id, filename, valid_count, quarantine_count, is_active, uploaded_at) VALUES (?, ?, ?, ?, ?, 1, ?)"
          ).bind(sourceId, sess.user.id, filename, taggedValid.length, taggedQ.length, uploadedAt),
        ];
        for (const r of taggedValid) {
          stmts.push(
            env.DB.prepare(
              "INSERT INTO transactions (id, user_id, source_id, date, description, category, channel, type, currency, amount, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(user_id, id) DO UPDATE SET source_id=excluded.source_id, date=excluded.date, description=excluded.description, category=excluded.category, channel=excluded.channel, type=excluded.type, currency=excluded.currency, amount=excluded.amount"
            ).bind(r.id, sess.user.id, sourceId, r.date, await encryptField(env, r.description), r.category, r.channel, r.type, r.currency, r.amount, uploadedAt)
          );
        }
        for (const q of taggedQ) {
          stmts.push(
            env.DB.prepare(
              "INSERT INTO quarantine_logs (user_id, source_id, line_number, source, reason, raw_value, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
            ).bind(sess.user.id, sourceId, q.line_number, q.source, q.reason, JSON.stringify(q.raw_value), uploadedAt)
          );
        }
        await env.DB.batch(stmts);
      }
      const { txRows, qRows, files } = await loadUserLedger(env, sess.user.id);
      return jsonResponse({
        filename, source_id: sourceId, valid_count: taggedValid.length, quarantine_count: taggedQ.length,
        quarantine_log: qRows, files, analysis: analyzeLedger({ transactions: txRows }, FALLBACK_RATES, "none"),
      });
    }

    const guestFile = { id: sourceId, filename, valid_count: taggedValid.length, quarantine_count: taggedQ.length, is_active: true, uploaded_at: uploadedAt };
    return jsonResponse({
      filename, source_id: sourceId, valid_count: taggedValid.length, quarantine_count: taggedQ.length,
      quarantine_log: taggedQ,
      files: taggedValid.length || taggedQ.length ? [guestFile] : [],
      analysis: analyzeLedger({ transactions: taggedValid }, FALLBACK_RATES, "none"),
    });
  }

  // Authenticated ledger endpoints
  if (path.startsWith("/api/ledger")) {
    const sess = await getSession(env, request);
    if (!sess) return errResponse(401, "Authentication required");
    if (method !== "GET" && !checkCsrf(sess.csrf, request)) return errResponse(403, "Invalid or missing CSRF token");

    if (path === "/api/ledger" && method === "GET") {
      const { txRows, qRows, files } = await loadUserLedger(env, sess.user.id);
      return jsonResponse({
        filename: "Saved Ledger", source_id: null, valid_count: txRows.length,
        quarantine_count: qRows.length, quarantine_log: qRows, files,
        analysis: analyzeLedger({ transactions: txRows }, FALLBACK_RATES, "none"),
      });
    }

    if (path === "/api/ledger/transactions" && method === "POST") {
      const body = await request.json().catch(() => ({}));
      let tx;
      try { tx = validateTx(body); } catch (e) { return errResponse(400, e.message); }
      const id = tx.id || `tx-${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
      const src = tx.source_id || "manual-entries";
      const now = new Date().toISOString();
      await env.DB.prepare(
        "INSERT INTO transactions (id, user_id, source_id, date, description, category, channel, type, currency, amount, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(user_id, id) DO UPDATE SET date=excluded.date, description=excluded.description, category=excluded.category, channel=excluded.channel, type=excluded.type, currency=excluded.currency, amount=excluded.amount"
      ).bind(id, sess.user.id, src, tx.date, await encryptField(env, tx.description), tx.category, tx.channel, tx.type, tx.currency, tx.amount, now).run();
      const cntRow = await env.DB.prepare("SELECT COUNT(*) AS cnt FROM transactions WHERE user_id = ? AND source_id = ?").bind(sess.user.id, src).first();
      await env.DB.prepare(
        "INSERT INTO upload_files (id, user_id, filename, valid_count, quarantine_count, is_active, uploaded_at) VALUES (?, ?, 'Manual Entries', ?, 0, 1, ?) ON CONFLICT(user_id, id) DO UPDATE SET valid_count = excluded.valid_count, uploaded_at = excluded.uploaded_at"
      ).bind(src, sess.user.id, Number(cntRow?.cnt || 1), now).run();
      const { txRows } = await loadUserLedger(env, sess.user.id);
      return jsonResponse(analyzeLedger({ transactions: txRows }, FALLBACK_RATES, "none"));
    }

    const txMatch = path.match(/^\/api\/ledger\/transactions\/([^/]+)$/);
    if (txMatch && method === "DELETE") {
      const txId = decodeURIComponent(txMatch[1]);
      const existing = await env.DB.prepare("SELECT source_id FROM transactions WHERE id = ? AND user_id = ?").bind(txId, sess.user.id).first();
      if (!existing) return errResponse(404, "Transaction not found");
      await env.DB.prepare("DELETE FROM transactions WHERE id = ? AND user_id = ?").bind(txId, sess.user.id).run();
      if (existing.source_id) {
        const rem = await env.DB.prepare("SELECT COUNT(*) AS cnt FROM transactions WHERE user_id = ? AND source_id = ?").bind(sess.user.id, existing.source_id).first();
        const cnt = Number(rem?.cnt || 0);
        if (cnt === 0 && existing.source_id === "manual-entries") {
          await env.DB.prepare("DELETE FROM upload_files WHERE user_id = ? AND id = ?").bind(sess.user.id, existing.source_id).run();
        } else {
          await env.DB.prepare("UPDATE upload_files SET valid_count = ? WHERE user_id = ? AND id = ?").bind(cnt, sess.user.id, existing.source_id).run();
        }
      }
      return jsonResponse({ deleted: true });
    }

    const fileMatch = path.match(/^\/api\/ledger\/files\/([^/]+)$/);
    if (fileMatch && method === "PATCH") {
      const fid = decodeURIComponent(fileMatch[1]);
      const body = await request.json().catch(() => ({}));
      const res = await env.DB.prepare("UPDATE upload_files SET is_active = ? WHERE id = ? AND user_id = ?")
        .bind(body.is_active ? 1 : 0, fid, sess.user.id).run();
      if (!res.meta?.changes) return errResponse(404, "Uploaded file not found");
      const updated = await env.DB.prepare("SELECT id, filename, valid_count, quarantine_count, is_active, uploaded_at FROM upload_files WHERE id = ? AND user_id = ?")
        .bind(fid, sess.user.id).first();
      return jsonResponse({ ...updated, is_active: Boolean(updated.is_active) });
    }

    if (fileMatch && method === "DELETE") {
      const fid = decodeURIComponent(fileMatch[1]);
      const res = await env.DB.prepare("DELETE FROM upload_files WHERE id = ? AND user_id = ?").bind(fid, sess.user.id).run();
      if (!res.meta?.changes) return errResponse(404, "Uploaded file not found");
      await env.DB.prepare("DELETE FROM transactions WHERE source_id = ? AND user_id = ?").bind(fid, sess.user.id).run();
      await env.DB.prepare("DELETE FROM quarantine_logs WHERE source_id = ? AND user_id = ?").bind(fid, sess.user.id).run();
      return jsonResponse({ deleted: true });
    }

    if (path === "/api/ledger" && method === "DELETE") {
      await env.DB.prepare("DELETE FROM transactions WHERE user_id = ?").bind(sess.user.id).run();
      await env.DB.prepare("DELETE FROM quarantine_logs WHERE user_id = ?").bind(sess.user.id).run();
      await env.DB.prepare("DELETE FROM upload_files WHERE user_id = ?").bind(sess.user.id).run();
      return jsonResponse({ cleared: true });
    }
  }

  return errResponse(404, "Not found");
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // Enforce HTTPS permanently
    if (url.protocol === "http:" && url.hostname !== "localhost" && url.hostname !== "127.0.0.1") {
      url.protocol = "https:";
      return new Response(null, {
        status: 301,
        headers: {
          Location: url.toString(),
          "Strict-Transport-Security": "max-age=63072000; includeSubDomains; preload",
        },
      });
    }

    if (url.pathname === "/robots.txt") {
      const body = [
        "User-agent: GPTBot", "Disallow: /", "",
        "User-agent: ChatGPT-User", "Disallow: /", "",
        "User-agent: ClaudeBot", "Disallow: /", "",
        "User-agent: anthropic-ai", "Disallow: /", "",
        "User-agent: CCBot", "Disallow: /", "",
        "User-agent: Bytespider", "Disallow: /", "",
        "User-agent: PerplexityBot", "Disallow: /", "",
        "User-agent: Google-Extended", "Disallow: /", "",
        "User-agent: *", "Disallow: /api/", "",
      ].join("\n");
      return withSecurityHeaders(new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8" } }), false, "public, max-age=3600");
    }

    if (url.pathname === "/.well-known/security.txt") {
      const body = "Contact: https://github.com/ledgerflow/security\nPreferred-Languages: en\nPolicy: Report vulnerabilities privately before public disclosure.\n";
      return withSecurityHeaders(new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8" } }), false, "public, max-age=3600");
    }

    if (url.pathname.startsWith("/api/")) {
      try {
        return await handleApi(request, env, url);
      } catch (err) {
        console.error(JSON.stringify({ event: "unhandled_api_error", path: url.pathname, error: String(err?.message || err) }));
        return errResponse(500, "Internal server error");
      }
    }

    // Serve SPA shell for dash-prefixed routes (/-home, /-upload, /-transactions, /-errors, /-powerbi)
    const spaRouteMatch = url.pathname.match(/^\/-(home|upload|transactions|errors|powerbi)\/?$/i);
    if (spaRouteMatch) {
      const shellReq = new Request(new URL("/", request.url), {
        method: request.method === "HEAD" ? "HEAD" : "GET",
        headers: request.headers,
      });
      const shellResp = await env.ASSETS.fetch(shellReq);
      return withSecurityHeaders(shellResp, false, "no-cache");
    }

    // Serve Workers Static Assets with strict edge security headers
    const assetResp = await env.ASSETS.fetch(request);
    const cache = url.pathname.startsWith("/static/") ? "public, max-age=86400" : "no-cache";
    const resp = withSecurityHeaders(assetResp, false, cache);
    if (url.pathname.startsWith("/static/readme/")) {
      resp.headers.set("Cross-Origin-Resource-Policy", "cross-origin");
    }
    return resp;
  },
};
