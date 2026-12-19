"use strict";

// Client controller for LedgerFlow routes, charts, theme state, and auth flows.
const VALID_ROUTES = new Set(["home", "upload", "transactions", "errors", "powerbi"]);

const FALLBACK_WORLD_CURRENCIES = [
  { code: "INR", name: "Indian Rupee", symbol: "₹" },
  { code: "USD", name: "US Dollar", symbol: "$" },
  { code: "EUR", name: "Euro", symbol: "€" },
  { code: "GBP", name: "British Pound", symbol: "£" },
  { code: "AED", name: "UAE Dirham", symbol: "د.إ" },
  { code: "JPY", name: "Japanese Yen", symbol: "¥" },
  { code: "AUD", name: "Australian Dollar", symbol: "A$" },
  { code: "CAD", name: "Canadian Dollar", symbol: "C$" },
  { code: "SGD", name: "Singapore Dollar", symbol: "S$" },
  { code: "CHF", name: "Swiss Franc", symbol: "CHF" },
];

const state = {
  route: "home",
  allTransactions: [],
  quarantineLog: [],
  uploadFiles: [],
  analysis: null,
  pbiAnalysis: null,
  page: 1,
  pageSize: 12,
  theme: "dark",
  displayCurrency: "INR",
  worldCurrencies: FALLBACK_WORLD_CURRENCIES,
  user: null,
  csrfToken: null,
  pendingVerifyEmail: "",
  pendingAvatarUrl: null,
  googleConfigured: false,
};

const dom = {};

function createEmptyAnalysis() {
  return {
    transactions: [],
    paged_transactions: [],
    total_filtered: 0,
    page: 1,
    page_size: state.pageSize,
    total_pages: 1,
    summary: {
      total_amount: 0,
      total_sales: 0,
      total_expenses: 0,
      net_balance: 0,
      profit_margin_pct: 0,
      mom_profit_change_pct: null,
      sales_count: 0,
      expense_count: 0,
      transaction_count: 0,
      average_transaction: 0,
      flagged_count: 0,
      anomaly_share_pct: 0,
      categories: [],
      channels: [],
      display_currency: state.displayCurrency,
      rates_source: "none",
      category_totals: [],
      channel_totals: [],
      monthly_series: [],
    },
  };
}

function cacheDom() {
  const ids = [
    "nav-error-count",
    "btn-files-history",
    "files-count-badge",
    "files-modal",
    "btn-close-files-modal",
    "files-empty-state",
    "files-history-list",
    "files-modal-error",
    "btn-files-upload",
    "btn-files-select-all",
    "btn-currency-picker",
    "nav-currency-symbol",
    "currency-menu",
    "currency-search",
    "currency-list",
    "label-alert-limit",
    "btn-theme-toggle",
    "theme-icon",
    "btn-profile",
    "nav-profile-avatar",
    "nav-profile-icon",
    "profile-label",
    "profile-menu",
    "profile-menu-avatar",
    "profile-menu-initial",
    "profile-menu-title",
    "profile-menu-handle",
    "profile-menu-sub",
    "profile-menu-provider",
    "btn-edit-profile",
    "btn-sign-out",
    "profile-modal",
    "btn-close-profile-modal",
    "profile-edit-form",
    "profile-photo-input",
    "btn-choose-photo",
    "btn-remove-photo",
    "profile-edit-avatar",
    "profile-edit-initial",
    "profile-edit-name",
    "profile-edit-username",
    "profile-edit-error",
    "btn-mobile-menu",
    "mobile-menu-icon",
    "mobile-nav-drawer",
    "mobile-nav-error-count",
    "mobile-nav-dot",
    "auth-modal",
    "auth-modal-title",
    "auth-tabs",
    "btn-close-auth",
    "tab-signin",
    "tab-signup",
    "btn-google-auth",
    "verify-form",
    "verify-message",
    "verify-otp-grid",
    "verify-error",
    "btn-verify-back",
    "btn-resend-code",
    "terms-panel",
    "btn-open-terms",
    "btn-terms-back",
    "auth-divider",
    "signin-form",
    "signin-email",
    "signin-password",
    "signin-error",
    "go-to-signup",
    "signup-form",
    "signup-name",
    "signup-email",
    "signup-password",
    "signup-terms",
    "signup-error",
    "go-to-signin",
    "auth-switch-signin",
    "auth-switch-signup",
    "snow-canvas",
    "home-empty-hero",
    "hero-snow-canvas",
    "home-upload-zone",
    "btn-hero-upload",
    "home-upload-meta",
    "home-dashboard",
    "btn-home-upload-more",
    "btn-home-export",
    "btn-export-csv",
    "btn-clear-all",
    "home-period-label",
    "kpi-revenue",
    "kpi-revenue-sub",
    "kpi-profit",
    "kpi-profit-sub",
    "kpi-expenses",
    "kpi-expenses-sub",
    "kpi-anomaly-pct",
    "kpi-anomaly-sub",
    "trend-chart",
    "mix-pie-chart",
    "channel-chart",
    "profit-chart",
    "category-breakdown-list",
    "pbi-filter-category",
    "pbi-filter-channel",
    "pbi-filter-type",
    "btn-pbi-reset",
    "btn-pbi-export",
    "pbi-kpi-revenue",
    "pbi-kpi-expenses",
    "pbi-kpi-profit",
    "pbi-kpi-margin",
    "pbi-kpi-avg",
    "pbi-kpi-count",
    "pbi-kpi-anomaly",
    "pbi-kpi-anomaly-sub",
    "pbi-trend-chart",
    "pbi-mix-pie-chart",
    "pbi-category-chart",
    "pbi-channel-pie-chart",
    "pbi-audit-empty",
    "pbi-audit-wrap",
    "pbi-audit-tbody",
    "home-recent-empty",
    "home-recent-wrap",
    "home-recent-tbody",
    "health-valid",
    "health-errors",
    "manual-form",
    "input-date",
    "input-description",
    "input-category",
    "input-channel",
    "input-type",
    "input-currency",
    "input-amount",
    "form-error",
    "drop-zone",
    "file-input",
    "upload-meta",
    "filter-search",
    "filter-category",
    "filter-channel",
    "filter-type",
    "filter-start-date",
    "filter-end-date",
    "filter-min-amount",
    "filter-anomaly-threshold",
    "filter-only-anomalies",
    "filter-meta",
    "btn-reset-filters",
    "btn-prev-page",
    "btn-next-page",
    "page-indicator",
    "ledger-empty",
    "ledger-table-wrap",
    "ledger-tbody",
    "quarantine-badge",
    "quarantine-empty",
    "quarantine-table-wrap",
    "quarantine-tbody",
  ];
  for (const id of ids) {
    dom[id] = document.getElementById(id);
  }
}

function closeAllCustomSelects(exceptWrapper = null) {
  document.querySelectorAll(".custom-select.open").forEach((wrap) => {
    if (wrap !== exceptWrapper) {
      wrap.classList.remove("open");
      wrap.querySelector(".custom-select-menu")?.classList.add("hidden");
      wrap.querySelector(".custom-select-trigger")?.setAttribute("aria-expanded", "false");
    }
  });
}

function syncCustomSelect(selectEl) {
  const wrapper = selectEl?._customWrapper;
  if (!wrapper) return;

  const valueSpan = wrapper.querySelector(".custom-select-value");
  const menu = wrapper.querySelector(".custom-select-menu");
  const selectedOpt = selectEl.options[selectEl.selectedIndex];
  valueSpan.textContent = selectedOpt ? selectedOpt.textContent : "";

  menu.innerHTML = Array.from(selectEl.options)
    .map((opt) => {
      const isSelected = opt.value === selectEl.value;
      const checkSvg = isSelected
        ? '<svg class="custom-select-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>'
        : "";
      return `
        <button class="custom-select-option${isSelected ? " selected" : ""}" type="button" data-value="${escapeHtml(opt.value)}" role="option" aria-selected="${isSelected}">
          <span>${escapeHtml(opt.textContent)}</span>
          ${checkSvg}
        </button>
      `;
    })
    .join("");
}

function syncAllCustomSelects() {
  document.querySelectorAll("select.native-select-hidden").forEach((sel) => syncCustomSelect(sel));
}

function initCustomSelects() {
  document.querySelectorAll(".field select").forEach((selectEl) => {
    if (selectEl._customWrapper) return;

    selectEl.classList.add("native-select-hidden");
    selectEl.tabIndex = -1;

    const wrapper = document.createElement("div");
    wrapper.className = "custom-select";

    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = "custom-select-trigger";
    trigger.setAttribute("aria-haspopup", "listbox");
    trigger.setAttribute("aria-expanded", "false");
    trigger.innerHTML = `
      <span class="custom-select-value"></span>
      <svg class="custom-select-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <polyline points="6 9 12 15 18 9"></polyline>
      </svg>
    `;

    const menu = document.createElement("div");
    menu.className = "custom-select-menu hidden";
    menu.setAttribute("role", "listbox");

    wrapper.appendChild(trigger);
    wrapper.appendChild(menu);
    selectEl.insertAdjacentElement("afterend", wrapper);
    selectEl._customWrapper = wrapper;

    trigger.addEventListener("click", (e) => {
      e.stopPropagation();
      const willOpen = !wrapper.classList.contains("open");
      closeAllCustomSelects(wrapper);
      wrapper.classList.toggle("open", willOpen);
      menu.classList.toggle("hidden", !willOpen);
      trigger.setAttribute("aria-expanded", String(willOpen));
    });

    menu.addEventListener("click", (e) => {
      const optBtn = e.target.closest(".custom-select-option");
      if (!optBtn) return;
      selectEl.value = optBtn.dataset.value;
      syncCustomSelect(selectEl);
      closeAllCustomSelects();
      selectEl.dispatchEvent(new Event("change", { bubbles: true }));
    });

    selectEl.addEventListener("change", () => syncCustomSelect(selectEl));
    syncCustomSelect(selectEl);
  });
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function formatCurrency(value, currency = "INR") {
  const num = Number(value || 0);
  const code = String(currency || "INR").toUpperCase();
  const absVal = Math.abs(num);
  const zeroDecimals = code === "JPY" || code === "KRW";
  const locale = code === "INR" ? "en-IN" : "en-US";
  try {
    const formatted = new Intl.NumberFormat(locale, {
      style: "currency",
      currency: code,
      minimumFractionDigits: zeroDecimals ? 0 : 2,
      maximumFractionDigits: zeroDecimals ? 0 : 2,
    }).format(absVal);
    return num < 0 ? `-${formatted}` : formatted;
  } catch {
    const fallback = absVal.toLocaleString(locale, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    return num < 0 ? `-${code} ${fallback}` : `${code} ${fallback}`;
  }
}

function formatAxisCurrency(value, currency = state.displayCurrency) {
  const num = Number(value || 0);
  const code = String(currency || "INR").toUpperCase();
  const locale = code === "INR" ? "en-IN" : "en-US";
  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency: code,
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    }).format(num);
  } catch {
    return `${code} ${num.toLocaleString(locale, { maximumFractionDigits: 0 })}`;
  }
}

function formatTxAmountHtml(tx, displayCurr) {
  const origCurr = (tx.currency || displayCurr || "INR").toUpperCase();
  const main = `${formatCurrency(tx.amount, origCurr)}<span class="currency-code">${escapeHtml(origCurr)}</span>`;
  if (origCurr !== displayCurr && tx.converted_amount !== null && tx.converted_amount !== undefined) {
    return `${main}<span class="currency-converted-sub">&approx; ${escapeHtml(formatCurrency(tx.converted_amount, displayCurr))}</span>`;
  }
  return main;
}

function getCurrencyMeta(code) {
  const upper = String(code || "INR").toUpperCase();
  return (
    state.worldCurrencies.find((item) => item.code === upper) || {
      code: upper,
      name: upper,
      symbol: upper,
    }
  );
}

function setCurrencyMenuOpen(open) {
  const menu = dom["currency-menu"];
  const btn = dom["btn-currency-picker"];
  if (!menu || !btn) return;
  menu.classList.toggle("hidden", !open);
  btn.setAttribute("aria-expanded", String(open));
  if (open && dom["currency-search"]) {
    dom["currency-search"].value = "";
    renderCurrencyList("");
    dom["currency-search"].focus();
  }
}

function renderCurrencyList(query = "") {
  const listEl = dom["currency-list"];
  if (!listEl) return;
  const term = query.trim().toLowerCase();
  const matches = term
    ? state.worldCurrencies.filter(
        (c) =>
          c.code.toLowerCase().includes(term) ||
          c.name.toLowerCase().includes(term) ||
          c.symbol.toLowerCase().includes(term)
      )
    : state.worldCurrencies;

  if (matches.length === 0) {
    listEl.innerHTML = '<p class="empty-state">No matching currency</p>';
    return;
  }

  listEl.innerHTML = matches
    .map((c) => {
      const selected = c.code === state.displayCurrency;
      return `
        <button
          class="currency-option${selected ? " selected" : ""}"
          type="button"
          role="option"
          aria-selected="${selected}"
          data-currency-code="${escapeHtml(c.code)}"
        >
          <span class="currency-option-left">
            <span class="currency-option-code">${escapeHtml(c.code)}</span>
            <span class="currency-option-name">${escapeHtml(c.name)}</span>
          </span>
          <span class="currency-option-sym">${escapeHtml(c.symbol)}</span>
        </button>
      `;
    })
    .join("");
}

function populateEntryCurrencySelect() {
  const sel = dom["input-currency"];
  if (!sel) return;
  const current = sel.value || state.displayCurrency || "INR";
  sel.innerHTML = state.worldCurrencies
    .map((c) => {
      const symPart = c.symbol && c.symbol !== c.code ? ` (${c.symbol})` : "";
      return `<option value="${escapeHtml(c.code)}">${escapeHtml(c.code)}${escapeHtml(symPart)} — ${escapeHtml(c.name)}</option>`;
    })
    .join("");
  const validCodes = new Set(state.worldCurrencies.map((c) => c.code));
  sel.value = validCodes.has(current) ? current : state.displayCurrency;
  syncCustomSelect(sel);
}

function setDisplayCurrency(code, triggerSync = true) {
  const clean = String(code || "INR").trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(clean)) return;
  state.displayCurrency = clean;
  localStorage.setItem("ledgerflow-currency", clean);

  const meta = getCurrencyMeta(clean);
  if (dom["nav-currency-symbol"]) {
    dom["nav-currency-symbol"].textContent = meta.symbol || clean;
  }
  if (dom["btn-currency-picker"]) {
    dom["btn-currency-picker"].title = `${clean} — ${meta.name}`;
    dom["btn-currency-picker"].setAttribute("aria-label", `Currency: ${clean}`);
  }
  if (dom["label-alert-limit"]) {
    dom["label-alert-limit"].textContent = `Alert limit (${clean})`;
  }
  renderCurrencyList(dom["currency-search"]?.value || "");
  setCurrencyMenuOpen(false);

  if (triggerSync) {
    syncAnalyze().catch((err) => showStatus(err.message, true));
  }
}

async function loadWorldCurrencies() {
  try {
    const resp = await fetch("/api/currencies");
    if (!resp.ok) return;
    const data = await resp.json();
    if (Array.isArray(data.currencies) && data.currencies.length > 0) {
      state.worldCurrencies = data.currencies;
      populateEntryCurrencySelect();
      setDisplayCurrency(state.displayCurrency, false);
    }
  } catch {
    // Keep fallback currency list if catalog fetch fails
  }
}

function formatFlagReason(rawReason) {
  if (!rawReason) return "Verified";
  return rawReason
    .replace("High value", "Large amount")
    .replace("Step spike", "Sudden jump");
}

function readCssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function applyTheme(theme, persist = false) {
  state.theme = theme === "light" ? "light" : "dark";
  document.documentElement.dataset.theme = state.theme;
  if (persist) {
    localStorage.setItem("ledgerflow-theme-v2", state.theme);
  }

  dom["theme-icon"].innerHTML =
    state.theme === "dark"
      ? '<circle cx="12" cy="12" r="4"></circle><path d="M12 2v2"></path><path d="M12 20v2"></path><path d="m4.93 4.93 1.41 1.41"></path><path d="m17.66 17.66 1.41 1.41"></path><path d="M2 12h2"></path><path d="M20 12h2"></path><path d="m6.34 17.66-1.41 1.41"></path><path d="m19.07 4.93-1.41 1.41"></path>'
      : '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path>';
  dom["btn-theme-toggle"].setAttribute(
    "aria-label",
    state.theme === "dark" ? "Switch to light mode" : "Switch to dark mode"
  );

  if (state.analysis) {
    renderCharts(state.analysis.summary);
  }
  if (state.pbiAnalysis) {
    renderPowerBiCharts(state.pbiAnalysis.summary);
  }
  syncSnow();
}

function syncSnow() {
  snowState.snowRgb = readCssVar("--snow-rgb") || "248, 250, 252";
  const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  if (reducedMotion || document.hidden) {
    stopSnow();
    return;
  }

  const useGlobalBackdrop = state.theme === "dark";
  const heroVisible =
    state.route === "home" &&
    state.allTransactions.length === 0 &&
    dom["home-empty-hero"] &&
    !dom["home-empty-hero"].classList.contains("hidden");

  if (!useGlobalBackdrop && !heroVisible) {
    stopSnow();
    return;
  }

  const targetCanvas = useGlobalBackdrop ? dom["snow-canvas"] : dom["hero-snow-canvas"];
  const targetHost = useGlobalBackdrop ? document.documentElement : dom["home-empty-hero"];
  if (!targetCanvas || !targetHost) {
    stopSnow();
    return;
  }

  if (snowState.canvas !== targetCanvas) {
    stopSnow();
    snowState.canvas = targetCanvas;
    snowState.width = 0;
    snowState.height = 0;
    snowState.flakes = [];
  }

  if (resizeSnowCanvas(targetCanvas, targetHost) && snowState.rafId === null) {
    snowState.rafId = requestAnimationFrame(stepSnow);
  }
}

const snowState = {
  rafId: null,
  canvas: null,
  flakes: [],
  width: 0,
  height: 0,
  snowRgb: "248, 250, 252",
};

function stopSnow() {
  if (snowState.rafId !== null) {
    cancelAnimationFrame(snowState.rafId);
    snowState.rafId = null;
  }
  if (snowState.canvas) {
    const ctx = snowState.canvas.getContext("2d");
    ctx?.clearRect(0, 0, snowState.width, snowState.height);
  }
}

function resizeSnowCanvas(canvas, host) {
  if (!canvas || !host) return false;
  const isViewport = host === document.documentElement;
  const width = Math.max(1, Math.round(isViewport ? window.innerWidth : host.getBoundingClientRect().width));
  const height = Math.max(1, Math.round(isViewport ? window.innerHeight : host.getBoundingClientRect().height));
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  if (snowState.width !== width || snowState.height !== height) {
    snowState.width = width;
    snowState.height = height;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    const ctx = canvas.getContext("2d");
    ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  const targetCount = Math.min(72, Math.max(32, Math.floor(width / 22)));
  if (snowState.flakes.length !== targetCount) {
    snowState.flakes = Array.from({ length: targetCount }, (_, idx) => ({
      x: Math.random() * width,
      y: Math.random() * height,
      r: 1.0 + Math.random() * 1.9,
      speedY: 0.4 + Math.random() * 0.85,
      drift: (Math.random() - 0.5) * 0.3,
      phase: Math.random() * Math.PI * 2,
      alpha: 0.18 + Math.random() * 0.45,
      warm: idx % 9 === 0,
    }));
  }
  return true;
}

function stepSnow() {
  const canvas = snowState.canvas;
  if (!canvas) {
    stopSnow();
    return;
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    stopSnow();
    return;
  }

  const { width, height, flakes, snowRgb } = snowState;
  ctx.clearRect(0, 0, width, height);
  for (const flake of flakes) {
    flake.phase += 0.015;
    flake.y += flake.speedY;
    flake.x += flake.drift + Math.sin(flake.phase) * 0.22;

    if (flake.y > height + flake.r) {
      flake.y = -flake.r * 2;
      flake.x = Math.random() * width;
    } else if (flake.x > width + flake.r) {
      flake.x = -flake.r;
    } else if (flake.x < -flake.r) {
      flake.x = width + flake.r;
    }

    ctx.beginPath();
    ctx.arc(flake.x, flake.y, flake.r, 0, Math.PI * 2);
    const rgb = flake.warm ? "250, 204, 21" : snowRgb;
    ctx.fillStyle = `rgba(${rgb}, ${flake.alpha})`;
    ctx.fill();
  }

  snowState.rafId = requestAnimationFrame(stepSnow);
}

function setMobileMenuOpen(open) {
  const drawer = dom["mobile-nav-drawer"];
  const btn = dom["btn-mobile-menu"];
  const icon = dom["mobile-menu-icon"];
  if (!drawer || !btn) return;
  drawer.classList.toggle("hidden", !open);
  btn.setAttribute("aria-expanded", String(open));
  btn.setAttribute("aria-label", open ? "Close navigation menu" : "Open navigation menu");
  if (icon) {
    icon.innerHTML = open
      ? '<line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line>'
      : '<line x1="4" y1="6" x2="20" y2="6"></line><line x1="4" y1="12" x2="20" y2="12"></line><line x1="4" y1="18" x2="20" y2="18"></line>';
  }
}

let scrollRevealObserver = null;

function initScrollReveal() {
  const reduced =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const targets = document.querySelectorAll("[data-reveal]");
  if (reduced || typeof IntersectionObserver !== "function") {
    targets.forEach((el) => el.classList.add("is-visible"));
    return;
  }

  if (!scrollRevealObserver) {
    scrollRevealObserver = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add("is-visible");
            scrollRevealObserver.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.08, rootMargin: "0px 0px -24px 0px" }
    );
  }

  refreshScrollReveals();
}

function refreshScrollReveals() {
  const targets = document.querySelectorAll("[data-reveal]:not(.is-visible)");
  if (!targets.length) return;
  const vh = window.innerHeight || 800;
  let visibleStagger = 0;

  targets.forEach((el) => {
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return;
    if (rect.top < vh * 0.96 && rect.bottom > 0) {
      el.style.transitionDelay = `${Math.min(visibleStagger * 55, 220)}ms`;
      visibleStagger += 1;
      el.classList.add("is-visible");
      if (scrollRevealObserver) {
        scrollRevealObserver.unobserve(el);
      }
    } else if (scrollRevealObserver) {
      el.style.transitionDelay = "0ms";
      scrollRevealObserver.observe(el);
    }
  });
}

function parseRouteFromLocation() {
  const pathMatch = window.location.pathname.match(/^\/-([a-z]+)\/?$/i);
  if (pathMatch) {
    const candidate = pathMatch[1].toLowerCase();
    if (VALID_ROUTES.has(candidate)) return candidate;
  }
  const legacyHash = window.location.hash.replace(/^#/, "").toLowerCase();
  if (legacyHash && VALID_ROUTES.has(legacyHash)) {
    return legacyHash;
  }
  return "home";
}

function navigateTo(routeName, options = {}) {
  const target = VALID_ROUTES.has(routeName) ? routeName : "home";
  const replace = Boolean(options.replace);
  state.route = target;

  document.querySelectorAll(".page-view").forEach((view) => {
    view.classList.toggle("hidden", view.dataset.page !== target);
  });

  document.querySelectorAll(".nav-link, .mobile-nav-link").forEach((link) => {
    link.classList.toggle("active", link.dataset.route === target);
  });

  setMobileMenuOpen(false);

  const targetPath = `/-${target}`;
  const currentUrl = window.location.pathname + window.location.search + window.location.hash;
  const nextUrl = targetPath + window.location.search;
  if (currentUrl !== nextUrl) {
    if (replace) {
      history.replaceState({ route: target }, "", nextUrl);
    } else {
      history.pushState({ route: target }, "", nextUrl);
    }
  }

  if (target === "home" && state.analysis) {
    if ((dom["trend-chart"]?.clientWidth || 0) > 0) {
      renderCharts(state.analysis.summary);
    } else {
      requestAnimationFrame(() => {
        if (state.route === "home" && state.analysis) {
          renderCharts(state.analysis.summary);
        }
      });
    }
  }
  syncSnow();
  requestAnimationFrame(refreshScrollReveals);
  if (target === "powerbi") {
    syncPowerBi().catch((err) => showStatus(err.message, true));
  }
}

function getAvatarInitial(name) {
  const clean = String(name || "U").trim();
  return clean ? clean.charAt(0).toUpperCase() : "U";
}

function syncAvatarDisplay(imgEl, fallbackEl, avatarUrl, displayName) {
  if (imgEl && avatarUrl) {
    imgEl.src = avatarUrl;
    imgEl.classList.remove("hidden");
    if (fallbackEl) fallbackEl.classList.add("hidden");
    return;
  }
  if (imgEl) {
    imgEl.removeAttribute("src");
    imgEl.classList.add("hidden");
  }
  if (fallbackEl) {
    if (fallbackEl.tagName !== "svg" && !fallbackEl.classList.contains("profile-icon-box")) {
      fallbackEl.textContent = getAvatarInitial(displayName);
    }
    fallbackEl.classList.remove("hidden");
  }
}

function renderProfile() {
  if (state.user) {
    const labelText = state.user.username ? `@${state.user.username}` : state.user.name;
    dom["profile-label"].textContent = labelText;
    dom["profile-menu-title"].textContent = state.user.name;
    if (dom["profile-menu-handle"]) {
      dom["profile-menu-handle"].textContent = state.user.username ? `@${state.user.username}` : "";
      dom["profile-menu-handle"].classList.toggle("hidden", !state.user.username);
    }
    dom["profile-menu-sub"].textContent = state.user.email;
    dom["profile-menu-provider"].textContent =
      state.user.auth_provider === "google" ? "Signed in with Google" : "Verified account";

    syncAvatarDisplay(
      dom["nav-profile-avatar"],
      dom["nav-profile-icon"],
      state.user.avatar_url,
      state.user.name
    );
    syncAvatarDisplay(
      dom["profile-menu-avatar"],
      dom["profile-menu-initial"],
      state.user.avatar_url,
      state.user.name
    );
  } else {
    dom["profile-label"].textContent = "Sign in";
    dom["profile-menu"].classList.add("hidden");
    syncAvatarDisplay(dom["nav-profile-avatar"], dom["nav-profile-icon"], null, "U");
  }
}

function syncProfilePreview() {
  const nameVal = dom["profile-edit-name"]?.value || state.user?.name || "U";
  syncAvatarDisplay(
    dom["profile-edit-avatar"],
    dom["profile-edit-initial"],
    state.pendingAvatarUrl,
    nameVal
  );
  if (dom["btn-remove-photo"]) {
    dom["btn-remove-photo"].classList.toggle("hidden", !state.pendingAvatarUrl);
  }
}

function openProfileModal() {
  if (!state.user || !dom["profile-modal"]) return;
  dom["profile-menu"].classList.add("hidden");
  dom["btn-profile"].setAttribute("aria-expanded", "false");
  dom["profile-edit-name"].value = state.user.name || "";
  dom["profile-edit-username"].value = state.user.username || "";
  dom["profile-edit-error"].textContent = "";
  state.pendingAvatarUrl = state.user.avatar_url || null;
  syncProfilePreview();
  dom["profile-modal"].classList.remove("hidden");
  dom["profile-edit-name"].focus();
}

function closeProfileModal() {
  if (dom["profile-modal"]) {
    dom["profile-modal"].classList.add("hidden");
  }
  if (dom["profile-photo-input"]) {
    dom["profile-photo-input"].value = "";
  }
}

function resizeAvatarFile(file) {
  return new Promise((resolve, reject) => {
    const allowed = new Set(["image/png", "image/jpeg", "image/webp"]);
    if (!allowed.has(file.type)) {
      reject(new Error("Choose a PNG, JPEG, or WebP image"));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read selected file"));
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        try {
          const size = 160;
          const canvas = document.createElement("canvas");
          canvas.width = size;
          canvas.height = size;
          const ctx = canvas.getContext("2d");
          const side = Math.min(img.naturalWidth, img.naturalHeight);
          const sx = Math.max(0, (img.naturalWidth - side) / 2);
          const sy = Math.max(0, (img.naturalHeight - side) / 2);
          ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);
          let out = canvas.toDataURL("image/webp", 0.86);
          if (!out.startsWith("data:image/webp;base64,")) {
            out = canvas.toDataURL("image/jpeg", 0.86);
          }
          resolve(out);
        } catch {
          reject(new Error("Could not process selected photo"));
        }
      };
      img.onerror = () => reject(new Error("Invalid image file"));
      img.src = String(reader.result || "");
    };
    reader.readAsDataURL(file);
  });
}

function setAuthTab(mode) {
  const isSignUp = mode === "signup";
  dom["auth-tabs"].classList.remove("hidden");
  dom["tab-signin"].classList.toggle("active", !isSignUp);
  dom["tab-signup"].classList.toggle("active", isSignUp);
  dom["tab-signin"].setAttribute("aria-selected", String(!isSignUp));
  dom["tab-signup"].setAttribute("aria-selected", String(isSignUp));
  dom["auth-modal-title"].textContent = isSignUp
    ? "Create your account"
    : "Sign in to LedgerFlow";

  dom["verify-form"].classList.add("hidden");
  dom["terms-panel"].classList.add("hidden");
  dom["btn-google-auth"].classList.remove("hidden");
  dom["auth-divider"].classList.remove("hidden");
  dom["signin-form"].classList.toggle("hidden", isSignUp);
  dom["signup-form"].classList.toggle("hidden", !isSignUp);
  dom["auth-switch-signin"].classList.toggle("hidden", isSignUp);
  dom["auth-switch-signup"].classList.toggle("hidden", !isSignUp);
  dom["signin-error"].textContent = "";
  dom["signup-error"].textContent = "";
  dom["verify-error"].textContent = "";
}

function getOtpDigits() {
  return Array.from(dom["verify-otp-grid"]?.querySelectorAll(".otp-digit") || []);
}

function clearOtpDigits() {
  getOtpDigits().forEach((input) => {
    input.value = "";
    input.classList.remove("filled");
  });
}

function getOtpValue() {
  return getOtpDigits()
    .map((input) => input.value.trim())
    .join("");
}

function fillOtpDigits(startIndex, rawText) {
  const inputs = getOtpDigits();
  const digits = String(rawText || "").replace(/\D/g, "");
  if (!digits || !inputs.length) return;

  let cursor = startIndex;
  for (const ch of digits) {
    if (cursor >= inputs.length) break;
    inputs[cursor].value = ch;
    inputs[cursor].classList.add("filled");
    cursor += 1;
  }
  const nextIndex = Math.min(cursor, inputs.length - 1);
  inputs[nextIndex].focus();
}

function bindOtpInputs() {
  const inputs = getOtpDigits();
  inputs.forEach((input, idx) => {
    input.addEventListener("input", () => {
      const digits = input.value.replace(/\D/g, "");
      dom["verify-error"].textContent = "";
      if (!digits) {
        input.value = "";
        input.classList.remove("filled");
        return;
      }
      if (digits.length > 1) {
        const start = idx === 0 || digits.length >= inputs.length ? 0 : idx;
        fillOtpDigits(start, digits);
        return;
      }
      input.value = digits;
      input.classList.add("filled");
      if (idx < inputs.length - 1) {
        inputs[idx + 1].focus();
      }
    });

    input.addEventListener("keydown", (e) => {
      if (e.key === "Backspace") {
        if (input.value) {
          input.value = "";
          input.classList.remove("filled");
          e.preventDefault();
        } else if (idx > 0) {
          inputs[idx - 1].value = "";
          inputs[idx - 1].classList.remove("filled");
          inputs[idx - 1].focus();
          e.preventDefault();
        }
      } else if (e.key === "ArrowLeft" && idx > 0) {
        e.preventDefault();
        inputs[idx - 1].focus();
        inputs[idx - 1].select();
      } else if (e.key === "ArrowRight" && idx < inputs.length - 1) {
        e.preventDefault();
        inputs[idx + 1].focus();
        inputs[idx + 1].select();
      }
    });

    input.addEventListener("paste", (e) => {
      const pasted = (e.clipboardData || window.clipboardData)?.getData("text") || "";
      const digits = pasted.replace(/\D/g, "");
      if (!digits) return;
      e.preventDefault();
      dom["verify-error"].textContent = "";
      const start = digits.length >= inputs.length ? 0 : idx;
      fillOtpDigits(start, digits);
    });

    input.addEventListener("focus", () => {
      input.select();
    });
  });
}

function showVerificationStep(email, message) {
  state.pendingVerifyEmail = email;
  dom["auth-tabs"].classList.add("hidden");
  dom["signin-form"].classList.add("hidden");
  dom["signup-form"].classList.add("hidden");
  dom["auth-divider"].classList.add("hidden");
  dom["btn-google-auth"].classList.add("hidden");
  dom["terms-panel"].classList.add("hidden");
  dom["auth-switch-signin"].classList.add("hidden");
  dom["auth-switch-signup"].classList.add("hidden");
  dom["auth-modal-title"].textContent = "Verify your email";
  dom["verify-message"].textContent = message;
  dom["verify-error"].textContent = "";
  clearOtpDigits();

  dom["verify-form"].classList.remove("hidden");
  getOtpDigits()[0]?.focus();
}

function showSubPanel(panelId, titleText) {
  dom["auth-tabs"].classList.add("hidden");
  dom["signin-form"].classList.add("hidden");
  dom["signup-form"].classList.add("hidden");
  dom["auth-divider"].classList.add("hidden");
  dom["btn-google-auth"].classList.add("hidden");
  dom["verify-form"].classList.add("hidden");
  dom["terms-panel"].classList.add("hidden");
  dom["auth-switch-signin"].classList.add("hidden");
  dom["auth-switch-signup"].classList.add("hidden");
  dom["auth-modal-title"].textContent = titleText;
  dom[panelId].classList.remove("hidden");
}

function openAuthModal(mode = "signin") {
  setAuthTab(mode);
  dom["auth-modal"].classList.remove("hidden");
}

function closeAuthModal() {
  dom["auth-modal"].classList.add("hidden");
}

function csrfHeaders(extra = {}) {
  const headers = { ...extra };
  if (state.csrfToken) {
    headers["X-CSRF-Token"] = state.csrfToken;
  }
  return headers;
}

async function loadSavedUserLedger() {
  const response = await fetch("/api/ledger", { credentials: "same-origin" });
  if (!response.ok) {
    throw new Error("Could not load saved ledger");
  }
  const data = await response.json();
  applyIngestionPayload(data, false);
}

function getActiveSourceIds() {
  return new Set(state.uploadFiles.filter((f) => f.is_active).map((f) => f.id));
}

function getActiveTransactions() {
  if (state.uploadFiles.length === 0) {
    return state.allTransactions;
  }
  const activeIds = getActiveSourceIds();
  return state.allTransactions.filter((tx) => !tx.source_id || activeIds.has(tx.source_id));
}

function getActiveQuarantine() {
  if (state.uploadFiles.length === 0) {
    return state.quarantineLog;
  }
  const activeIds = getActiveSourceIds();
  return state.quarantineLog.filter((item) => !item.source_id || activeIds.has(item.source_id));
}

function formatFileTimestamp(isoString) {
  if (!isoString) return "Added recently";
  const dt = new Date(isoString);
  if (Number.isNaN(dt.getTime())) return String(isoString);
  return dt.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function renderFilesHistory() {
  const files = state.uploadFiles || [];
  const badge = dom["files-count-badge"];
  if (badge) {
    const activeCount = files.filter((f) => f.is_active).length;
    badge.textContent = String(files.length > 0 ? activeCount : 0);
    badge.classList.toggle("hidden", files.length === 0);
  }
  const listEl = dom["files-history-list"];
  const emptyEl = dom["files-empty-state"];
  if (!listEl || !emptyEl) return;

  if (files.length === 0) {
    emptyEl.classList.remove("hidden");
    listEl.classList.add("hidden");
    listEl.innerHTML = "";
    if (dom["btn-files-select-all"]) {
      dom["btn-files-select-all"].disabled = true;
    }
    return;
  }

  emptyEl.classList.add("hidden");
  listEl.classList.remove("hidden");
  if (dom["btn-files-select-all"]) {
    const allSelected = files.every((f) => f.is_active);
    dom["btn-files-select-all"].disabled = allSelected;
  }

  listEl.innerHTML = files
    .map((file) => {
      const skippedText = file.quarantine_count ? ` · ${file.quarantine_count} skipped` : "";
      const statusText = file.is_active ? "" : " · Paused";
      return `
        <div class="file-history-item ${file.is_active ? "selected" : "paused"}">
          <button
            type="button"
            class="file-radio-toggle"
            data-file-toggle="${escapeHtml(file.id)}"
            role="checkbox"
            aria-checked="${file.is_active ? "true" : "false"}"
            aria-label="${file.is_active ? "Temporarily pause" : "Include"} ${escapeHtml(file.filename)}"
          >
            <span class="file-radio-dot" aria-hidden="true"></span>
            <span class="file-item-info">
              <strong class="file-item-name">${escapeHtml(file.filename)}</strong>
              <span class="file-item-meta">${escapeHtml(formatFileTimestamp(file.uploaded_at))} · ${file.valid_count} rows${skippedText}${statusText}</span>
            </span>
          </button>
          <button
            type="button"
            class="file-delete-btn"
            data-file-delete="${escapeHtml(file.id)}"
            aria-label="Delete ${escapeHtml(file.filename)}"
            title="Delete permanently"
          >
            Remove
          </button>
        </div>
      `;
    })
    .join("");
}

function openFilesModal() {
  if (!dom["files-modal"]) return;
  dom["files-modal-error"].textContent = "";
  renderFilesHistory();
  dom["files-modal"].classList.remove("hidden");
}

function closeFilesModal() {
  if (dom["files-modal"]) {
    dom["files-modal"].classList.add("hidden");
  }
}

async function toggleFileActive(fileId) {
  const target = state.uploadFiles.find((f) => f.id === fileId);
  if (!target) return;
  const nextActive = !target.is_active;
  if (dom["files-modal-error"]) dom["files-modal-error"].textContent = "";

  if (state.user) {
    try {
      const resp = await fetch(`/api/ledger/files/${encodeURIComponent(fileId)}`, {
        method: "PATCH",
        headers: csrfHeaders({ "Content-Type": "application/json" }),
        credentials: "same-origin",
        body: JSON.stringify({ is_active: nextActive }),
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({}));
        throw new Error(err.detail || "Could not update file selection");
      }
      const updated = await resp.json();
      target.is_active = Boolean(updated.is_active);
    } catch (err) {
      if (dom["files-modal-error"]) dom["files-modal-error"].textContent = err.message;
      return;
    }
  } else {
    target.is_active = nextActive;
  }

  state.page = 1;
  renderFilesHistory();
  await syncAnalyze().catch((err) => showStatus(err.message, true));
}

async function selectAllUploadedFiles() {
  const paused = state.uploadFiles.filter((f) => !f.is_active);
  if (paused.length === 0) return;
  if (dom["files-modal-error"]) dom["files-modal-error"].textContent = "";

  if (state.user) {
    try {
      await Promise.all(
        paused.map(async (f) => {
          const resp = await fetch(`/api/ledger/files/${encodeURIComponent(f.id)}`, {
            method: "PATCH",
            headers: csrfHeaders({ "Content-Type": "application/json" }),
            credentials: "same-origin",
            body: JSON.stringify({ is_active: true }),
          });
          if (!resp.ok) throw new Error("Could not re-enable all files");
          f.is_active = true;
        })
      );
    } catch (err) {
      if (dom["files-modal-error"]) dom["files-modal-error"].textContent = err.message;
      return;
    }
  } else {
    paused.forEach((f) => {
      f.is_active = true;
    });
  }

  state.page = 1;
  renderFilesHistory();
  await syncAnalyze().catch((err) => showStatus(err.message, true));
}

async function deleteUploadedFile(fileId) {
  const target = state.uploadFiles.find((f) => f.id === fileId);
  if (!target) return;
  if (dom["files-modal-error"]) dom["files-modal-error"].textContent = "";

  if (state.user) {
    try {
      const resp = await fetch(`/api/ledger/files/${encodeURIComponent(fileId)}`, {
        method: "DELETE",
        headers: csrfHeaders(),
        credentials: "same-origin",
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({}));
        throw new Error(err.detail || "Could not remove file");
      }
      await loadSavedUserLedger();
      renderFilesHistory();
      return;
    } catch (err) {
      if (dom["files-modal-error"]) dom["files-modal-error"].textContent = err.message;
      return;
    }
  }

  state.uploadFiles = state.uploadFiles.filter((f) => f.id !== fileId);
  state.allTransactions = state.allTransactions.filter((tx) => tx.source_id !== fileId);
  state.quarantineLog = state.quarantineLog.filter((item) => item.source_id !== fileId);
  state.page = 1;
  renderFilesHistory();
  await syncAnalyze().catch((err) => showStatus(err.message, true));
}

async function resetToEmptyLedger() {
  state.allTransactions = [];
  state.quarantineLog = [];
  state.uploadFiles = [];
  state.page = 1;
  renderFilesHistory();
  if (dom["upload-meta"]) {
    dom["upload-meta"].textContent = "Broken rows are sent to Error Log automatically";
  }
  if (dom["home-upload-meta"]) {
    dom["home-upload-meta"].textContent = "";
    dom["home-upload-meta"].classList.add("hidden");
  }
  await syncAnalyze().catch((err) => showStatus(err.message, true));
}

async function bootstrapAuthAndLedger() {
  try {
    const [provResp, meResp] = await Promise.all([
      fetch("/api/auth/providers"),
      fetch("/api/auth/me", { credentials: "same-origin" }),
    ]);
    if (provResp.ok) {
      const prov = await provResp.json();
      state.googleConfigured = Boolean(prov.google_configured);
    }
    if (meResp.ok) {
      const me = await meResp.json();
      if (me.authenticated && me.user) {
        state.user = me.user;
        state.csrfToken = me.csrf_token;
        renderProfile();
        await loadSavedUserLedger();
        return;
      }
    }
  } catch {
    // Fall back to public preview if session bootstrap fails
  }
  state.user = null;
  state.csrfToken = null;
  renderProfile();
  await resetToEmptyLedger();
}

function showStatus(_message, _isError = false) {
  // No top status banner box is rendered in the UI.
}

function currentFilterPayload() {
  const minAmtRaw = dom["filter-min-amount"].value.trim();
  const thresholdRaw = Number(dom["filter-anomaly-threshold"].value);
  return {
    transactions: getActiveTransactions(),
    category: dom["filter-category"].value,
    channel: dom["filter-channel"].value,
    transaction_type: dom["filter-type"].value === "all" ? null : dom["filter-type"].value,
    start_date: dom["filter-start-date"].value || null,
    end_date: dom["filter-end-date"].value || null,
    min_amount: minAmtRaw ? Number(minAmtRaw) : null,
    search: dom["filter-search"].value.trim() || null,
    only_anomalies: dom["filter-only-anomalies"].checked,
    anomaly_threshold: Number.isFinite(thresholdRaw) && thresholdRaw > 0 ? thresholdRaw : 5000,
    spike_delta_threshold: 3000,
    target_currency: state.displayCurrency,
    page: state.page,
    page_size: state.pageSize,
  };
}

async function syncAnalyze() {
  const activeTransactions = getActiveTransactions();
  if (activeTransactions.length === 0) {
    state.analysis = createEmptyAnalysis();
    state.page = 1;
    renderAll();
    if (state.route === "powerbi") {
      state.pbiAnalysis = createEmptyAnalysis();
      renderPowerBiView(state.pbiAnalysis);
    }
    return;
  }

  const payload = currentFilterPayload();
  const response = await fetch("/api/analyze", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(err.detail || "Could not update ledger summary");
  }

  state.analysis = await response.json();
  state.page = state.analysis.page;
  renderAll();
  if (state.route === "powerbi") {
    await syncPowerBi();
  }
}

function currentPbiFilterPayload() {
  return {
    transactions: getActiveTransactions(),
    category: dom["pbi-filter-category"].value,
    channel: dom["pbi-filter-channel"].value,
    transaction_type: dom["pbi-filter-type"].value === "all" ? null : dom["pbi-filter-type"].value,
    target_currency: state.displayCurrency,
    page: 1,
    page_size: 200,
  };
}

async function syncPowerBi() {
  if (getActiveTransactions().length === 0) {
    state.pbiAnalysis = createEmptyAnalysis();
    renderPowerBiView(state.pbiAnalysis);
    return;
  }
  const response = await fetch("/api/analyze", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(currentPbiFilterPayload()),
  });

  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(err.detail || "Could not refresh Power BI report");
  }

  state.pbiAnalysis = await response.json();
  renderPowerBiView(state.pbiAnalysis);
}

async function handleFileUpload(file) {
  if (!file) return;
  const formData = new FormData();
  formData.append("file", file);

  try {
    dom["upload-meta"].textContent = `Checking ${file.name}...`;
    if (dom["home-upload-meta"]) {
      dom["home-upload-meta"].textContent = `Checking ${file.name}...`;
      dom["home-upload-meta"].classList.remove("hidden");
    }
    const response = await fetch("/api/upload", {
      method: "POST",
      headers: state.user ? csrfHeaders() : {},
      credentials: "same-origin",
      body: formData,
    });
    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.detail || "Could not read file");
    }

    applyIngestionPayload(data, !state.user);
    const uploadMsg = `${data.filename}: ${data.valid_count} processed, ${data.quarantine_count} skipped`;
    dom["upload-meta"].textContent = uploadMsg;
    if (data.valid_count === 0 && data.quarantine_count > 0) {
      const sampleReason = data.quarantine_log?.[0]?.reason || "Check column headers (date, description, category, type, amount)";
      const warnMsg = `No valid rows found in ${data.filename} (${data.quarantine_count} skipped: ${sampleReason})`;
      if (dom["home-upload-meta"]) {
        dom["home-upload-meta"].textContent = warnMsg;
        dom["home-upload-meta"].classList.remove("hidden");
      }
      showStatus(warnMsg, true);
      return;
    }
    if (dom["home-upload-meta"]) {
      dom["home-upload-meta"].textContent = uploadMsg;
      dom["home-upload-meta"].classList.toggle("hidden", data.valid_count > 0);
    }
  } catch (err) {
    dom["upload-meta"].textContent = err.message;
    if (dom["home-upload-meta"]) {
      dom["home-upload-meta"].textContent = err.message;
      dom["home-upload-meta"].classList.remove("hidden");
    }
    showStatus(err.message, true);
  }
}

function applyIngestionPayload(data, append = false) {
  const incoming = (data.analysis?.transactions || []).map((tx) => ({
    id: tx.id,
    source_id: tx.source_id || data.source_id || null,
    date: tx.date,
    description: tx.description,
    category: tx.category,
    channel: tx.channel,
    type: tx.type,
    currency: tx.currency || "INR",
    amount: tx.amount,
  }));
  const incomingQuarantine = (data.quarantine_log || []).map((item) => ({
    ...item,
    source_id: item.source_id || data.source_id || null,
  }));
  const incomingFiles = data.files || [];

  if (append) {
    state.allTransactions = [...state.allTransactions, ...incoming];
    state.quarantineLog = [...state.quarantineLog, ...incomingQuarantine];
    if (incomingFiles.length > 0) {
      state.uploadFiles = [...incomingFiles, ...state.uploadFiles];
    }
    if (getActiveTransactions().length === incoming.length && data.analysis) {
      state.analysis = data.analysis;
      renderAll();
    }
  } else {
    state.allTransactions = incoming;
    state.quarantineLog = incomingQuarantine;
    state.uploadFiles = incomingFiles;
    if (incoming.length > 0 && state.uploadFiles.every((f) => f.is_active)) {
      state.analysis = data.analysis;
      renderAll();
    }
  }

  renderFilesHistory();
  state.page = 1;
  syncAnalyze().catch((err) => showStatus(err.message, true));
}

async function handleManualSubmit(event) {
  event.preventDefault();
  const errEl = dom["form-error"];
  errEl.textContent = "";

  const date = dom["input-date"].value;
  const description = dom["input-description"].value.trim();
  const category = dom["input-category"].value.trim();
  const channel = dom["input-channel"].value;
  const type = dom["input-type"].value;
  const currency = dom["input-currency"].value || "INR";
  const amount = Number(dom["input-amount"].value);

  if (!date || !description || !category || !Number.isFinite(amount) || amount <= 0) {
    errEl.textContent = "Please fill in a valid date, description, category, and positive amount";
    return;
  }

  const newTx = {
    id: `manual-${Date.now().toString(36)}`,
    source_id: "manual-entries",
    date,
    description,
    category,
    channel,
    type,
    currency,
    amount: Number(amount.toFixed(2)),
  };

  state.allTransactions = [...state.allTransactions, newTx];
  if (!state.user) {
    const manualBatch = state.uploadFiles.find((f) => f.id === "manual-entries");
    if (manualBatch) {
      manualBatch.valid_count += 1;
      manualBatch.is_active = true;
      manualBatch.uploaded_at = new Date().toISOString();
    } else {
      state.uploadFiles = [
        {
          id: "manual-entries",
          filename: "Manual Entries",
          valid_count: 1,
          quarantine_count: 0,
          is_active: true,
          uploaded_at: new Date().toISOString(),
        },
        ...state.uploadFiles,
      ];
    }
    renderFilesHistory();
  }
  state.page = 1;

  try {
    if (state.user) {
      const resp = await fetch("/api/ledger/transactions", {
        method: "POST",
        headers: csrfHeaders({ "Content-Type": "application/json" }),
        credentials: "same-origin",
        body: JSON.stringify(newTx),
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({}));
        throw new Error(err.detail || "Could not save transaction");
      }
      await loadSavedUserLedger();
    } else {
      await syncAnalyze();
    }
    dom["manual-form"].reset();
    dom["input-date"].value = date;
    dom["input-currency"].value = currency;
    syncAllCustomSelects();
  } catch (err) {
    state.allTransactions.pop();
    errEl.textContent = err.message;
  }
}

async function handleExportCsv() {
  if (getActiveTransactions().length === 0) return;
  try {
    const response = await fetch("/api/export", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(currentFilterPayload()),
    });
    if (!response.ok) {
      throw new Error("CSV export failed");
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "cleaned_ledger.csv";
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  } catch (err) {
    showStatus(err.message, true);
  }
}

async function handleDeleteRow(txId) {
  if (state.user) {
    try {
      const resp = await fetch(`/api/ledger/transactions/${encodeURIComponent(txId)}`, {
        method: "DELETE",
        headers: csrfHeaders(),
        credentials: "same-origin",
      });
      if (!resp.ok) {
        throw new Error("Could not delete transaction");
      }
      await loadSavedUserLedger();
    } catch (err) {
      showStatus(err.message, true);
    }
    return;
  }
  state.allTransactions = state.allTransactions.filter((tx) => tx.id !== txId);
  syncAnalyze().catch((err) => showStatus(err.message, true));
}

function resetFilters() {
  dom["filter-search"].value = "";
  dom["filter-category"].value = "all";
  dom["filter-channel"].value = "all";
  dom["filter-type"].value = "all";
  dom["filter-start-date"].value = "";
  dom["filter-end-date"].value = "";
  dom["filter-min-amount"].value = "";
  dom["filter-anomaly-threshold"].value = "5000";
  dom["filter-only-anomalies"].checked = false;
  state.page = 1;
  syncAllCustomSelects();
  syncAnalyze().catch((err) => showStatus(err.message, true));
}

function renderSummaryAndHealth(summary) {
  const displayCurr = summary.display_currency || state.displayCurrency;
  dom["kpi-revenue"].textContent = formatCurrency(summary.total_sales, displayCurr);
  dom["kpi-revenue-sub"].textContent = `${summary.sales_count} sales entr${summary.sales_count === 1 ? "y" : "ies"}`;

  const momVal = summary.mom_profit_change_pct;
  const momLabel =
    momVal === null || momVal === undefined
      ? ""
      : ` · ${momVal >= 0 ? "+" : ""}${momVal.toFixed(1)}% MoM`;
  dom["kpi-profit"].textContent = formatCurrency(summary.net_balance, displayCurr);
  dom["kpi-profit-sub"].textContent = `${summary.profit_margin_pct.toFixed(1)}% margin${momLabel}`;

  dom["kpi-expenses"].textContent = formatCurrency(summary.total_expenses, displayCurr);
  dom["kpi-expenses-sub"].textContent = `${summary.expense_count} expense entr${summary.expense_count === 1 ? "y" : "ies"}`;

  dom["kpi-anomaly-pct"].textContent = `${summary.anomaly_share_pct.toFixed(1)}%`;
  dom["kpi-anomaly-sub"].textContent = `${summary.flagged_count} unusual entr${summary.flagged_count === 1 ? "y" : "ies"}`;

  const hasRows = summary.transaction_count > 0;
  dom["btn-export-csv"].disabled = !hasRows;
  dom["btn-home-export"].disabled = !hasRows;
  dom["btn-pbi-export"].disabled = !hasRows;

  dom["health-valid"].textContent = String(getActiveTransactions().length);
  dom["health-errors"].textContent = String(getActiveQuarantine().length);

  const months = summary.monthly_series || [];
  dom["home-period-label"].textContent = months.length
    ? `${months.length} month${months.length === 1 ? "" : "s"}`
    : "No entries yet";
}

function syncSelectOptions(selectEl, values, allLabel) {
  const current = selectEl.value;
  const optionsHtml = [
    `<option value="all">${escapeHtml(allLabel)}</option>`,
    ...values.map((val) => `<option value="${escapeHtml(val)}">${escapeHtml(val)}</option>`),
  ].join("");
  selectEl.innerHTML = optionsHtml;
  selectEl.value = values.includes(current) ? current : "all";
  syncCustomSelect(selectEl);
}

function renderCategoryBreakdown(summary) {
  const container = dom["category-breakdown-list"];
  const items = summary.category_totals || [];
  const totalAmount = Math.max(summary.total_amount || 0, 1);
  const displayCurr = summary.display_currency || state.displayCurrency;

  if (items.length === 0) {
    container.innerHTML = '<p class="empty-state">No categories available</p>';
    return;
  }

  const maxCat = Math.max(...items.map((item) => item.total), 1);
  container.innerHTML = items
    .map((item) => {
      const barWidth = Math.max(4, Math.round((item.total / maxCat) * 100));
      const sharePct = ((item.total / totalAmount) * 100).toFixed(1);
      return `
        <div class="breakdown-row">
          <div class="breakdown-top">
            <span class="breakdown-name">${escapeHtml(item.label)}</span>
            <span class="breakdown-val">${formatCurrency(item.total, displayCurr)}</span>
          </div>
          <div class="breakdown-track">
            <div class="breakdown-fill" style="width:${barWidth}%"></div>
          </div>
          <div class="breakdown-sub">
            <span>${item.count} entr${item.count === 1 ? "y" : "ies"}</span>
            <span>${sharePct}%</span>
          </div>
        </div>
      `;
    })
    .join("");
}

function statusBadgeHtml(tx, detailed = false) {
  if (!tx.is_anomaly) {
    return '<span class="status-text"><span class="status-dot clean"></span>Verified</span>';
  }
  const text = detailed ? formatFlagReason(tx.anomaly_reason) : "Flagged";
  const titleAttr = detailed && tx.anomaly_reason ? ` title="${escapeHtml(tx.anomaly_reason)}"` : "";
  return `<span class="status-text flagged"${titleAttr}><span class="status-dot alert"></span>${escapeHtml(text)}</span>`;
}

function renderHomeRecent(analysis) {
  const recent = [...(analysis.transactions || [])].slice(-5).reverse();
  const displayCurr = analysis.summary?.display_currency || state.displayCurrency;
  if (recent.length === 0) {
    dom["home-recent-empty"].classList.remove("hidden");
    dom["home-recent-wrap"].classList.add("hidden");
    dom["home-recent-tbody"].innerHTML = "";
    return;
  }

  dom["home-recent-empty"].classList.add("hidden");
  dom["home-recent-wrap"].classList.remove("hidden");
  dom["home-recent-tbody"].innerHTML = recent
    .map((tx) => {
      const dotClass = tx.type === "sale" ? "sale" : "expense";
      return `
        <tr>
          <td class="mono-cell">${escapeHtml(tx.date)}</td>
          <td>${escapeHtml(tx.description)}</td>
          <td>${escapeHtml(tx.category)}</td>
          <td>
            <span class="type-tag">
              <span class="status-dot ${dotClass}" aria-hidden="true"></span>
              ${escapeHtml(tx.type)}
            </span>
          </td>
          <td class="num">${formatTxAmountHtml(tx, displayCurr)}</td>
          <td>${statusBadgeHtml(tx, false)}</td>
        </tr>
      `;
    })
    .join("");
}

function renderQuarantine() {
  const activeQuarantine = getActiveQuarantine();
  const count = activeQuarantine.length;
  dom["quarantine-badge"].textContent = `${count} row${count === 1 ? "" : "s"} skipped`;

  const navBadge = dom["nav-error-count"];
  navBadge.textContent = String(count);
  navBadge.classList.toggle("hidden", count === 0);

  if (dom["mobile-nav-error-count"]) {
    dom["mobile-nav-error-count"].textContent = String(count);
    dom["mobile-nav-error-count"].classList.toggle("hidden", count === 0);
  }
  if (dom["mobile-nav-dot"]) {
    dom["mobile-nav-dot"].classList.toggle("hidden", count === 0);
  }

  if (count === 0) {
    dom["quarantine-empty"].classList.remove("hidden");
    dom["quarantine-table-wrap"].classList.add("hidden");
    dom["quarantine-tbody"].innerHTML = "";
    return;
  }

  dom["quarantine-empty"].classList.add("hidden");
  dom["quarantine-table-wrap"].classList.remove("hidden");
  dom["quarantine-tbody"].innerHTML = activeQuarantine
    .map((item) => {
      const rawText =
        typeof item.raw_value === "string" ? item.raw_value : JSON.stringify(item.raw_value);
      return `
        <tr>
          <td class="mono-cell">Line ${escapeHtml(item.line_number)}</td>
          <td>${escapeHtml(item.source || "upload")}</td>
          <td><span class="reason-text">${escapeHtml(item.reason)}</span></td>
          <td><code class="raw-code">${escapeHtml(rawText)}</code></td>
        </tr>
      `;
    })
    .join("");
}

function renderLedgerTable(analysis) {
  const rows = analysis.paged_transactions || [];
  const displayCurr = analysis.summary?.display_currency || state.displayCurrency;
  dom["filter-meta"].textContent = `${analysis.total_filtered} entr${analysis.total_filtered === 1 ? "y" : "ies"}`;
  dom["page-indicator"].textContent = `${analysis.page} / ${analysis.total_pages}`;
  dom["btn-prev-page"].disabled = analysis.page <= 1;
  dom["btn-next-page"].disabled = analysis.page >= analysis.total_pages;

  if (rows.length === 0) {
    dom["ledger-empty"].classList.remove("hidden");
    dom["ledger-table-wrap"].classList.add("hidden");
    dom["ledger-tbody"].innerHTML = "";
    return;
  }

  dom["ledger-empty"].classList.add("hidden");
  dom["ledger-table-wrap"].classList.remove("hidden");

  dom["ledger-tbody"].innerHTML = rows
    .map((tx) => {
      const dotClass = tx.type === "sale" ? "sale" : "expense";
      const deltaPrefix = tx.step_delta > 0 ? "+" : "";

      return `
        <tr class="${tx.is_anomaly ? "row-anomaly" : ""}">
          <td class="mono-cell">${escapeHtml(tx.date)}</td>
          <td>${escapeHtml(tx.description)}</td>
          <td>${escapeHtml(tx.category)}</td>
          <td>${escapeHtml(tx.channel)}</td>
          <td>
            <span class="type-tag">
              <span class="status-dot ${dotClass}" aria-hidden="true"></span>
              ${escapeHtml(tx.type)}
            </span>
          </td>
          <td class="num">${formatTxAmountHtml(tx, displayCurr)}</td>
          <td class="num">${formatCurrency(tx.running_balance, displayCurr)}</td>
          <td class="num">${deltaPrefix}${formatCurrency(tx.step_delta, displayCurr)}</td>
          <td>${statusBadgeHtml(tx, true)}</td>
          <td>
            <button class="btn-delete" type="button" data-delete-id="${escapeHtml(tx.id)}">Remove</button>
          </td>
        </tr>
      `;
    })
    .join("");
}

function chartRenderOptions(displayCurr) {
  return {
    displayCurr,
    formatAxis: formatAxisCurrency,
    formatCurrency,
  };
}

function renderCharts(summary) {
  const chartsApi = window.LedgerCharts;
  if (!chartsApi || !summary) return;
  const monthly = summary.monthly_series || [];
  const channels = summary.channel_totals || [];
  const displayCurr = summary.display_currency || state.displayCurrency;
  const colors = chartsApi.readColors();
  const opts = chartRenderOptions(displayCurr);
  const piePalette = colors.palette;

  chartsApi.renderComboChart(dom["trend-chart"], monthly, {
    ...opts,
    lineKey: "net_amount",
    lineLabel: "Net profit",
    lineColor: colors.line,
  });

  chartsApi.renderPieChart(
    dom["mix-pie-chart"],
    ["Sales Revenue", "Expenses"],
    [summary.total_sales, summary.total_expenses],
    [colors.rev, colors.exp],
    opts
  );

  chartsApi.renderPieChart(
    dom["channel-chart"],
    channels.map((c) => c.label),
    channels.map((c) => c.total),
    channels.map((_, idx) => piePalette[idx % piePalette.length]),
    opts
  );

  chartsApi.renderProfitChart(dom["profit-chart"], monthly, opts);
}

function renderPowerBiCharts(summary) {
  const chartsApi = window.LedgerCharts;
  if (!chartsApi || !summary) return;
  const monthly = summary.monthly_series || [];
  const categories = summary.category_totals || [];
  const channels = summary.channel_totals || [];
  const displayCurr = summary.display_currency || state.displayCurrency;
  const colors = chartsApi.readColors();
  const opts = chartRenderOptions(displayCurr);
  const piePalette = colors.palette;

  chartsApi.renderComboChart(dom["pbi-trend-chart"], monthly, {
    ...opts,
    lineKey: "cumulative_net_balance",
    lineLabel: "Cumulative Net Balance",
    lineColor: colors.profit,
  });

  chartsApi.renderPieChart(
    dom["pbi-mix-pie-chart"],
    ["Total Revenue", "Total Expenses"],
    [summary.total_sales, summary.total_expenses],
    [colors.rev, colors.exp],
    opts
  );

  chartsApi.renderCategoryChart(dom["pbi-category-chart"], categories, opts);

  chartsApi.renderPieChart(
    dom["pbi-channel-pie-chart"],
    channels.map((c) => c.label),
    channels.map((c) => c.total),
    channels.map((_, idx) => piePalette[idx % piePalette.length]),
    opts
  );
}

function renderPowerBiView(analysis) {
  if (!analysis) return;
  const { summary } = analysis;
  const displayCurr = summary.display_currency || state.displayCurrency;

  dom["pbi-kpi-revenue"].textContent = formatCurrency(summary.total_sales, displayCurr);
  dom["pbi-kpi-expenses"].textContent = formatCurrency(summary.total_expenses, displayCurr);
  dom["pbi-kpi-profit"].textContent = formatCurrency(summary.net_balance, displayCurr);
  dom["pbi-kpi-margin"].textContent = `${summary.profit_margin_pct.toFixed(1)}% Profit Margin`;
  dom["pbi-kpi-avg"].textContent = formatCurrency(summary.average_transaction, displayCurr);
  dom["pbi-kpi-count"].textContent = `${summary.transaction_count} records`;
  dom["pbi-kpi-anomaly"].textContent = `${summary.anomaly_share_pct.toFixed(1)}%`;
  dom["pbi-kpi-anomaly-sub"].textContent = `${summary.flagged_count} flagged rows`;

  renderPowerBiCharts(summary);

  const flaggedRows = (analysis.transactions || []).filter((tx) => tx.is_anomaly);
  if (flaggedRows.length === 0) {
    dom["pbi-audit-empty"].classList.remove("hidden");
    dom["pbi-audit-wrap"].classList.add("hidden");
    dom["pbi-audit-tbody"].innerHTML = "";
    return;
  }

  dom["pbi-audit-empty"].classList.add("hidden");
  dom["pbi-audit-wrap"].classList.remove("hidden");
  dom["pbi-audit-tbody"].innerHTML = flaggedRows
    .map((tx) => {
      const dotClass = tx.type === "sale" ? "sale" : "expense";
      const deltaPrefix = tx.step_delta > 0 ? "+" : "";
      return `
        <tr>
          <td class="mono-cell">${escapeHtml(tx.date)}</td>
          <td>${escapeHtml(tx.description)}</td>
          <td>${escapeHtml(tx.category)}</td>
          <td>${escapeHtml(tx.channel)}</td>
          <td><span class="type-tag"><span class="status-dot ${dotClass}"></span>${escapeHtml(tx.type)}</span></td>
          <td class="num">${formatTxAmountHtml(tx, displayCurr)}</td>
          <td class="num">${deltaPrefix}${formatCurrency(tx.step_delta, displayCurr)}</td>
          <td><span class="status-text flagged">${escapeHtml(formatFlagReason(tx.anomaly_reason))}</span></td>
        </tr>
      `;
    })
    .join("");
}

function renderAll() {
  if (!state.analysis) return;
  const activeTransactions = getActiveTransactions();
  const hasData = activeTransactions.length > 0;
  if (dom["home-empty-hero"] && dom["home-dashboard"]) {
    dom["home-empty-hero"].classList.toggle("hidden", hasData);
    dom["home-dashboard"].classList.toggle("hidden", !hasData);
  }
  if (!hasData && dom["home-upload-meta"]) {
    const pausedCount = state.uploadFiles.filter((f) => !f.is_active).length;
    if (pausedCount > 0) {
      dom["home-upload-meta"].textContent = `${pausedCount} uploaded file${pausedCount === 1 ? "" : "s"} paused — open Files in the top corner to re-enable`;
      dom["home-upload-meta"].classList.remove("hidden");
    }
  }
  const { summary } = state.analysis;
  renderSummaryAndHealth(summary);
  syncSelectOptions(dom["filter-category"], summary.categories, "All categories");
  syncSelectOptions(dom["filter-channel"], summary.channels, "All channels");
  syncSelectOptions(dom["pbi-filter-category"], summary.categories, "All categories");
  syncSelectOptions(dom["pbi-filter-channel"], summary.channels, "All channels");
  renderCategoryBreakdown(summary);
  renderHomeRecent(state.analysis);
  renderQuarantine();
  renderLedgerTable(state.analysis);
  if ((dom["trend-chart"]?.clientWidth || 0) > 0 || !hasData) {
    renderCharts(summary);
  } else {
    requestAnimationFrame(() => {
      if (state.route === "home" && state.analysis) {
        renderCharts(state.analysis.summary);
      }
    });
  }
  syncSnow();
  requestAnimationFrame(refreshScrollReveals);
}

function bindFileDropZone(zoneEl, fileInput, allowKeyTrigger = false) {
  if (!zoneEl || !fileInput) return;
  zoneEl.addEventListener("click", (e) => {
    if (zoneEl !== dom["drop-zone"] && e.target.closest("button")) return;
    fileInput.click();
  });
  if (allowKeyTrigger) {
    zoneEl.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        fileInput.click();
      }
    });
  }
  zoneEl.addEventListener("dragover", (e) => {
    e.preventDefault();
    zoneEl.classList.add("drag-over");
  });
  zoneEl.addEventListener("dragleave", () => zoneEl.classList.remove("drag-over"));
  zoneEl.addEventListener("drop", (e) => {
    e.preventDefault();
    zoneEl.classList.remove("drag-over");
    const [file] = e.dataTransfer.files;
    if (file) handleFileUpload(file);
  });
}

function bindEvents() {
  // Multi-page navigation links
  document.querySelectorAll("[data-route]").forEach((el) => {
    el.addEventListener("click", (e) => {
      e.preventDefault();
      navigateTo(el.dataset.route);
    });
  });

  window.addEventListener("popstate", () => {
    navigateTo(parseRouteFromLocation(), { replace: true });
  });

  window.addEventListener("hashchange", () => {
    navigateTo(parseRouteFromLocation(), { replace: true });
  });

  // Theme switch
  dom["btn-theme-toggle"].addEventListener("click", () => {
    applyTheme(state.theme === "dark" ? "light" : "dark", true);
  });

  // Profile button: opens Auth Modal if signed out, or Account Menu if signed in
  dom["btn-profile"].addEventListener("click", (e) => {
    e.stopPropagation();
    setMobileMenuOpen(false);
    setCurrencyMenuOpen(false);
    if (!state.user) {
      openAuthModal("signin");
      return;
    }
    const isHidden = dom["profile-menu"].classList.toggle("hidden");
    dom["btn-profile"].setAttribute("aria-expanded", String(!isHidden));
  });

  if (dom["btn-currency-picker"]) {
    dom["btn-currency-picker"].addEventListener("click", (e) => {
      e.stopPropagation();
      setMobileMenuOpen(false);
      dom["profile-menu"].classList.add("hidden");
      dom["btn-profile"].setAttribute("aria-expanded", "false");
      const willOpen = dom["currency-menu"].classList.contains("hidden");
      setCurrencyMenuOpen(willOpen);
    });
  }

  if (dom["currency-search"]) {
    dom["currency-search"].addEventListener("input", (e) => {
      renderCurrencyList(e.target.value);
    });
  }

  if (dom["currency-list"]) {
    dom["currency-list"].addEventListener("click", (e) => {
      const btn = e.target.closest("[data-currency-code]");
      if (btn) {
        setDisplayCurrency(btn.dataset.currencyCode, true);
      }
    });
  }

  if (dom["btn-mobile-menu"]) {
    dom["btn-mobile-menu"].addEventListener("click", (e) => {
      e.stopPropagation();
      setCurrencyMenuOpen(false);
      dom["profile-menu"].classList.add("hidden");
      dom["btn-profile"].setAttribute("aria-expanded", "false");
      const willOpen = dom["mobile-nav-drawer"].classList.contains("hidden");
      setMobileMenuOpen(willOpen);
    });
  }

  let resizeRaf = null;
  const scheduleChartRedraw = () => {
    if (resizeRaf !== null) cancelAnimationFrame(resizeRaf);
    resizeRaf = requestAnimationFrame(() => {
      resizeRaf = null;
      if (state.route === "home" && state.analysis) {
        renderCharts(state.analysis.summary);
      } else if (state.route === "powerbi" && state.pbiAnalysis) {
        renderPowerBiCharts(state.pbiAnalysis.summary);
      }
    });
  };
  window.addEventListener("resize", () => {
    if (window.innerWidth > 1024) {
      setMobileMenuOpen(false);
    }
    scheduleChartRedraw();
  });
  if (typeof window.ResizeObserver !== "undefined") {
    const pageContainer = document.querySelector(".page-container");
    let lastPageWidth = pageContainer ? Math.round(pageContainer.clientWidth) : 0;
    const chartStageObserver = new window.ResizeObserver((entries) => {
      const nextWidth = Math.round(entries[0]?.contentRect?.width || 0);
      if (nextWidth > 0 && nextWidth !== lastPageWidth) {
        lastPageWidth = nextWidth;
        scheduleChartRedraw();
      }
    });
    if (pageContainer) {
      chartStageObserver.observe(pageContainer);
    }
  }

  document.addEventListener("click", (e) => {
    if (!e.target.closest(".currency-wrap")) {
      setCurrencyMenuOpen(false);
    }
    if (!e.target.closest(".profile-wrap")) {
      dom["profile-menu"].classList.add("hidden");
      dom["btn-profile"].setAttribute("aria-expanded", "false");
    }
    if (!e.target.closest(".navbar")) {
      setMobileMenuOpen(false);
    }
    if (!e.target.closest(".custom-select")) {
      closeAllCustomSelects();
    }
  });

  dom["btn-close-auth"].addEventListener("click", closeAuthModal);
  dom["auth-modal"].addEventListener("click", (e) => {
    if (e.target === dom["auth-modal"]) {
      closeAuthModal();
    }
  });
  if (dom["btn-close-profile-modal"]) {
    dom["btn-close-profile-modal"].addEventListener("click", closeProfileModal);
  }
  if (dom["profile-modal"]) {
    dom["profile-modal"].addEventListener("click", (e) => {
      if (e.target === dom["profile-modal"]) {
        closeProfileModal();
      }
    });
  }
  if (dom["btn-files-history"]) {
    dom["btn-files-history"].addEventListener("click", (e) => {
      e.stopPropagation();
      setCurrencyMenuOpen(false);
      setMobileMenuOpen(false);
      dom["profile-menu"].classList.add("hidden");
      dom["btn-profile"].setAttribute("aria-expanded", "false");
      openFilesModal();
    });
  }
  if (dom["btn-close-files-modal"]) {
    dom["btn-close-files-modal"].addEventListener("click", closeFilesModal);
  }
  if (dom["files-modal"]) {
    dom["files-modal"].addEventListener("click", (e) => {
      if (e.target === dom["files-modal"]) {
        closeFilesModal();
      }
    });
  }
  if (dom["files-history-list"]) {
    dom["files-history-list"].addEventListener("click", (e) => {
      const delBtn = e.target.closest("[data-file-delete]");
      if (delBtn) {
        deleteUploadedFile(delBtn.dataset.fileDelete);
        return;
      }
      const toggleBtn = e.target.closest("[data-file-toggle]");
      if (toggleBtn) {
        toggleFileActive(toggleBtn.dataset.fileToggle);
      }
    });
  }
  if (dom["btn-files-upload"]) {
    dom["btn-files-upload"].addEventListener("click", () => {
      closeFilesModal();
      dom["file-input"]?.click();
    });
  }
  if (dom["btn-files-select-all"]) {
    dom["btn-files-select-all"].addEventListener("click", selectAllUploadedFiles);
  }
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      setCurrencyMenuOpen(false);
      setMobileMenuOpen(false);
      closeAllCustomSelects();
      if (!dom["auth-modal"].classList.contains("hidden")) {
        closeAuthModal();
      }
      if (dom["profile-modal"] && !dom["profile-modal"].classList.contains("hidden")) {
        closeProfileModal();
      }
      if (dom["files-modal"] && !dom["files-modal"].classList.contains("hidden")) {
        closeFilesModal();
      }
    }
  });

  dom["tab-signin"].addEventListener("click", () => setAuthTab("signin"));
  dom["tab-signup"].addEventListener("click", () => setAuthTab("signup"));
  dom["go-to-signup"].addEventListener("click", () => setAuthTab("signup"));
  dom["go-to-signin"].addEventListener("click", () => setAuthTab("signin"));

  dom["btn-google-auth"].addEventListener("click", () => {
    window.location.href = state.googleConfigured
      ? "/api/auth/google/login"
      : "https://console.cloud.google.com/apis/credentials";
  });

  dom["btn-open-terms"].addEventListener("click", () => {
    showSubPanel("terms-panel", "Terms & Privacy");
  });

  dom["btn-terms-back"].addEventListener("click", () => {
    setAuthTab("signup");
  });

  dom["btn-verify-back"].addEventListener("click", () => {
    setAuthTab("signin");
  });

  dom["signup-form"].addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = dom["signup-name"].value.trim();
    const email = dom["signup-email"].value.trim().toLowerCase();
    const password = dom["signup-password"].value;
    const acceptedTerms = dom["signup-terms"].checked;
    const errEl = dom["signup-error"];
    errEl.textContent = "";

    if (!name || !email) {
      errEl.textContent = "Enter your full name and email address";
      return;
    }
    if (!acceptedTerms) {
      errEl.textContent = "Accept the Terms of Service and Privacy Policy to continue";
      return;
    }

    try {
      const resp = await fetch("/api/auth/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          name,
          email,
          password,
          accepted_terms: acceptedTerms,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.detail || "Could not create account");
      }

      dom["signup-form"].reset();
      showVerificationStep(data.email, data.message);
    } catch (err) {
      errEl.textContent = err.message;
    }
  });

  bindOtpInputs();

  dom["verify-form"].addEventListener("submit", async (e) => {
    e.preventDefault();
    const code = getOtpValue();
    const errEl = dom["verify-error"];
    errEl.textContent = "";

    if (code.length !== 6) {
      errEl.textContent = "Enter the complete code sent to your email";
      const missing = getOtpDigits().find((input) => !input.value.trim());
      missing?.focus();
      return;
    }

    try {
      const resp = await fetch("/api/auth/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          email: state.pendingVerifyEmail,
          code,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.detail || "Verification failed");
      }

      state.user = data.user;
      state.csrfToken = data.csrf_token;
      renderProfile();
      closeAuthModal();
      await loadSavedUserLedger();
    } catch (err) {
      errEl.textContent = err.message;
    }
  });

  dom["btn-resend-code"].addEventListener("click", async () => {
    if (!state.pendingVerifyEmail) return;
    const errEl = dom["verify-error"];
    errEl.textContent = "";
    try {
      const resp = await fetch("/api/auth/resend", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ email: state.pendingVerifyEmail }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.detail || "Could not resend code");
      }
      showVerificationStep(data.email, data.message);
    } catch (err) {
      errEl.textContent = err.message;
    }
  });

  dom["signin-form"].addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = dom["signin-email"].value.trim().toLowerCase();
    const password = dom["signin-password"].value;
    const errEl = dom["signin-error"];
    errEl.textContent = "";

    if (!email || !password) {
      errEl.textContent = "Enter your email and password";
      return;
    }

    try {
      const resp = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ email, password }),
      });
      const data = await resp.json();
      if (resp.status === 403 && data.code === "EMAIL_UNVERIFIED") {
        showVerificationStep(
          data.email || email,
          "Your email is not verified yet. Enter your verification code or click Resend Code."
        );
        return;
      }
      if (!resp.ok) {
        throw new Error(data.detail || "Invalid email or password");
      }

      state.user = data.user;
      state.csrfToken = data.csrf_token;
      renderProfile();
      closeAuthModal();
      dom["signin-form"].reset();
      await loadSavedUserLedger();
    } catch (err) {
      errEl.textContent = err.message;
    }
  });

  if (dom["btn-edit-profile"]) {
    dom["btn-edit-profile"].addEventListener("click", openProfileModal);
  }
  if (dom["btn-choose-photo"]) {
    dom["btn-choose-photo"].addEventListener("click", () => {
      dom["profile-photo-input"]?.click();
    });
  }
  if (dom["btn-remove-photo"]) {
    dom["btn-remove-photo"].addEventListener("click", () => {
      state.pendingAvatarUrl = null;
      syncProfilePreview();
    });
  }
  if (dom["profile-edit-name"]) {
    dom["profile-edit-name"].addEventListener("input", () => {
      if (!state.pendingAvatarUrl) {
        syncProfilePreview();
      }
    });
  }
  if (dom["profile-photo-input"]) {
    dom["profile-photo-input"].addEventListener("change", async (e) => {
      const [file] = e.target.files || [];
      if (!file) return;
      dom["profile-edit-error"].textContent = "";
      try {
        state.pendingAvatarUrl = await resizeAvatarFile(file);
        syncProfilePreview();
      } catch (err) {
        dom["profile-edit-error"].textContent = err.message;
      } finally {
        e.target.value = "";
      }
    });
  }
  if (dom["profile-edit-form"]) {
    dom["profile-edit-form"].addEventListener("submit", async (e) => {
      e.preventDefault();
      const errEl = dom["profile-edit-error"];
      errEl.textContent = "";
      const name = dom["profile-edit-name"].value.trim();
      const username = dom["profile-edit-username"].value.trim();
      if (name.length < 2) {
        errEl.textContent = "Display name must be at least 2 characters";
        return;
      }

      try {
        const resp = await fetch("/api/auth/profile", {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            ...csrfHeaders(),
          },
          credentials: "same-origin",
          body: JSON.stringify({
            name,
            username: username || null,
            avatar_url: state.pendingAvatarUrl,
          }),
        });
        const data = await resp.json();
        if (!resp.ok) {
          throw new Error(data.detail || "Could not update profile");
        }
        state.user = data;
        renderProfile();
        closeProfileModal();
      } catch (err) {
        errEl.textContent = err.message;
      }
    });
  }

  dom["btn-sign-out"].addEventListener("click", async () => {
    try {
      await fetch("/api/auth/logout", {
        method: "POST",
        headers: csrfHeaders(),
        credentials: "same-origin",
      });
    } finally {
      state.user = null;
      state.csrfToken = null;
      renderProfile();
      dom["profile-menu"].classList.add("hidden");
      await resetToEmptyLedger();
    }
  });

  // Export actions
  dom["btn-home-export"].addEventListener("click", handleExportCsv);
  dom["btn-export-csv"].addEventListener("click", handleExportCsv);
  dom["btn-pbi-export"].addEventListener("click", handleExportCsv);

  // Power BI slicers
  ["pbi-filter-category", "pbi-filter-channel", "pbi-filter-type"].forEach((id) => {
    dom[id].addEventListener("change", () => {
      syncPowerBi().catch((err) => showStatus(err.message, true));
    });
  });
  dom["btn-pbi-reset"].addEventListener("click", () => {
    dom["pbi-filter-category"].value = "all";
    dom["pbi-filter-channel"].value = "all";
    dom["pbi-filter-type"].value = "all";
    syncAllCustomSelects();
    syncPowerBi().catch((err) => showStatus(err.message, true));
  });
  dom["btn-clear-all"].addEventListener("click", async () => {
    if (state.user) {
      try {
        const resp = await fetch("/api/ledger", {
          method: "DELETE",
          headers: csrfHeaders(),
          credentials: "same-origin",
        });
        if (!resp.ok) {
          throw new Error("Could not clear saved entries");
        }
      } catch (err) {
        showStatus(err.message, true);
        return;
      }
    }
    await resetToEmptyLedger();
  });

  // Manual entry & upload
  dom["manual-form"].addEventListener("submit", handleManualSubmit);
  dom["btn-reset-filters"].addEventListener("click", resetFilters);

  const dropZone = dom["drop-zone"];
  const fileInput = dom["file-input"];
  bindFileDropZone(dropZone, fileInput, true);
  bindFileDropZone(dom["home-empty-hero"], fileInput, false);
  window.addEventListener("resize", () => {
    if (snowState.rafId !== null) {
      syncSnow();
    }
  });
  document.addEventListener("visibilitychange", syncSnow);
  if (dom["btn-hero-upload"]) {
    dom["btn-hero-upload"].addEventListener("click", () => fileInput.click());
  }
  if (dom["btn-home-upload-more"]) {
    dom["btn-home-upload-more"].addEventListener("click", () => fileInput.click());
  }
  fileInput.addEventListener("change", (e) => {
    const [file] = e.target.files;
    if (file) handleFileUpload(file);
    fileInput.value = "";
  });

  // Filters & pagination
  const filterInputs = [
    "filter-search",
    "filter-category",
    "filter-channel",
    "filter-type",
    "filter-start-date",
    "filter-end-date",
    "filter-min-amount",
    "filter-anomaly-threshold",
    "filter-only-anomalies",
  ];
  for (const id of filterInputs) {
    const eventName =
      id === "filter-search" || id.includes("amount") || id.includes("threshold")
        ? "input"
        : "change";
    dom[id].addEventListener(eventName, () => {
      state.page = 1;
      syncAnalyze().catch((err) => showStatus(err.message, true));
    });
  }

  dom["btn-prev-page"].addEventListener("click", () => {
    if (state.page > 1) {
      state.page -= 1;
      syncAnalyze().catch((err) => showStatus(err.message, true));
    }
  });
  dom["btn-next-page"].addEventListener("click", () => {
    if (state.analysis && state.page < state.analysis.total_pages) {
      state.page += 1;
      syncAnalyze().catch((err) => showStatus(err.message, true));
    }
  });

  dom["ledger-tbody"].addEventListener("click", (e) => {
    const btn = e.target.closest("[data-delete-id]");
    if (btn) {
      handleDeleteRow(btn.dataset.deleteId);
    }
  });
}

document.addEventListener("DOMContentLoaded", () => {
  const fontsLink = document.getElementById("google-fonts-css");
  if (fontsLink) {
    fontsLink.media = "all";
  }

  cacheDom();
  localStorage.removeItem("ledgerflow-theme");
  const savedTheme = localStorage.getItem("ledgerflow-theme-v2") || "dark";
  const savedCurrency = localStorage.getItem("ledgerflow-currency") || "INR";
  localStorage.removeItem("ledgerflow-user");
  localStorage.removeItem("ledgerflow-accounts");
  applyTheme(savedTheme, false);
  renderProfile();
  dom["input-date"].value = new Date().toISOString().slice(0, 10);
  initCustomSelects();
  populateEntryCurrencySelect();
  setDisplayCurrency(savedCurrency, false);
  bindEvents();

  const params = new URLSearchParams(window.location.search);
  const oauthErr = params.get("oauth_error");
  if (oauthErr) {
    params.delete("oauth_error");
    const cleanSearch = params.toString() ? `?${params.toString()}` : "";
    history.replaceState(null, "", window.location.pathname + cleanSearch);
    const msg =
      oauthErr === "account_mismatch"
        ? "This email is already linked to a different Google account"
        : "Google sign-in was cancelled";
    showStatus(msg, true);
  }

  state.analysis = createEmptyAnalysis();
  renderAll();
  initScrollReveal();

  const initialRoute = parseRouteFromLocation();
  navigateTo(initialRoute, { replace: true });
  loadWorldCurrencies();
  bootstrapAuthAndLedger();
});
