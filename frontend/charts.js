// Self-contained SVG chart renderer for LedgerFlow (works offline and without external CDNs).

(function initLedgerCharts(globalScope) {
  const SVG_NS = "http://www.w3.org/2000/svg";
  const pieCameraState = new Map();
  let pieUid = 0;
  let activeOrbitWrap = null;

  document.addEventListener("pointerdown", (e) => {
    if (activeOrbitWrap && !activeOrbitWrap.contains(e.target)) {
      activeOrbitWrap.setAttribute("data-orbit", "idle");
      activeOrbitWrap = null;
    }
  });

  function shadeColor(cssColor, amount) {
    const raw = String(cssColor || "").trim();
    let r = 148;
    let g = 163;
    let b = 184;
    if (raw.startsWith("#")) {
      let hex = raw.slice(1);
      if (hex.length === 3) {
        hex = hex
          .split("")
          .map((c) => c + c)
          .join("");
      }
      if (hex.length === 6) {
        r = parseInt(hex.slice(0, 2), 16);
        g = parseInt(hex.slice(2, 4), 16);
        b = parseInt(hex.slice(4, 6), 16);
      }
    } else {
      const m = raw.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/i);
      if (m) {
        r = Number(m[1]);
        g = Number(m[2]);
        b = Number(m[3]);
      }
    }
    const clamp = (n) => Math.max(0, Math.min(255, Math.round(n)));
    if (amount >= 0) {
      return `rgb(${clamp(r + (255 - r) * amount)}, ${clamp(g + (255 - g) * amount)}, ${clamp(b + (255 - b) * amount)})`;
    }
    const k = 1 + amount;
    return `rgb(${clamp(r * k)}, ${clamp(g * k)}, ${clamp(b * k)})`;
  }

  function el(tag, attrs = {}, textContent = null) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [key, val] of Object.entries(attrs)) {
      if (val !== null && val !== undefined) {
        node.setAttribute(key, String(val));
      }
    }
    if (textContent !== null) {
      node.textContent = textContent;
    }
    return node;
  }

  function clearHost(host) {
    if (!host) return;
    host.innerHTML = "";
    host.classList.add("lf-chart-host");
  }

  function showEmptyState(host, message) {
    clearHost(host);
    const p = document.createElement("p");
    p.className = "empty-state lf-chart-empty";
    p.textContent = message;
    host.appendChild(p);
  }

  function readColors() {
    const styles = getComputedStyle(document.documentElement);
    const getVar = (name, fallback) => styles.getPropertyValue(name).trim() || fallback;
    return {
      rev: getVar("--chart-rev", "#60a5fa"),
      exp: getVar("--chart-exp", "#fbbf24"),
      line: getVar("--chart-line", "#f8fafc"),
      profit: getVar("--chart-profit", "#2dd4bf"),
      profitArea: getVar("--chart-profit-area", "rgba(45, 212, 191, 0.16)"),
      grid: getVar("--grid-line", "rgba(248, 250, 252, 0.08)"),
      tick: getVar("--text-muted", "#94a3b8"),
      cardBg: getVar("--bg-card", "#151b27"),
      textPrimary: getVar("--text-primary", "#f8fafc"),
      mutedPie: "rgba(148, 163, 184, 0.25)",
      palette: [
        getVar("--chart-rev", "#60a5fa"),
        getVar("--chart-profit", "#2dd4bf"),
        getVar("--chart-exp", "#fbbf24"),
        "#818cf8",
        "#64748b",
      ],
    };
  }

  function ensureTooltip(host) {
    let tip = host.querySelector(".lf-chart-tooltip");
    if (!tip) {
      tip = document.createElement("div");
      tip.className = "lf-chart-tooltip hidden";
      host.appendChild(tip);
    }
    return tip;
  }

  function showTooltip(host, tip, clientX, clientY, title, rows) {
    tip.innerHTML = "";
    if (title) {
      const strong = document.createElement("strong");
      strong.className = "lf-tip-title";
      strong.textContent = title;
      tip.appendChild(strong);
    }
    rows.forEach((row) => {
      const item = document.createElement("div");
      item.className = "lf-tip-row";
      const dot = document.createElement("span");
      dot.className = "lf-tip-dot";
      dot.style.backgroundColor = row.color;
      const text = document.createElement("span");
      text.textContent = `${row.label}: ${row.value}`;
      item.appendChild(dot);
      item.appendChild(text);
      tip.appendChild(item);
    });

    tip.classList.remove("hidden");
    const rect = host.getBoundingClientRect();
    const relX = clientX - rect.left;
    const relY = clientY - rect.top;
    const tipWidth = tip.offsetWidth || 140;
    const tipHeight = tip.offsetHeight || 52;
    const left = Math.min(Math.max(8, relX + 12), Math.max(8, rect.width - tipWidth - 8));
    const top = Math.max(6, Math.min(relY - tipHeight - 10, rect.height - tipHeight - 8));
    tip.style.left = `${left}px`;
    tip.style.top = `${top}px`;
  }

  function hideTooltip(tip) {
    if (tip) {
      tip.classList.add("hidden");
    }
  }

  function appendLegend(host, items) {
    const legend = document.createElement("div");
    legend.className = "lf-chart-legend";
    items.forEach((item) => {
      const entry = document.createElement("span");
      entry.className = "lf-legend-item";
      const dot = document.createElement("span");
      dot.className = "lf-legend-dot";
      dot.style.backgroundColor = item.color;
      const label = document.createElement("span");
      label.textContent = item.label;
      entry.appendChild(dot);
      entry.appendChild(label);
      legend.appendChild(entry);
    });
    host.appendChild(legend);
  }

  function computeTicks(minRaw, maxRaw, tickCount = 5) {
    let minVal = Math.min(0, minRaw);
    let maxVal = Math.max(0, maxRaw);
    if (minVal === maxVal) {
      maxVal = minVal === 0 ? 100 : minVal + Math.abs(minVal) * 0.2;
    }
    const span = maxVal - minVal;
    const rawStep = span / Math.max(tickCount - 1, 1);
    const mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
    const norm = rawStep / mag;
    let niceNorm = 10;
    if (norm <= 1.2) niceNorm = 1;
    else if (norm <= 2.2) niceNorm = 2;
    else if (norm <= 5.2) niceNorm = 5;
    const step = niceNorm * mag;
    const lo = Math.floor(minVal / step) * step;
    const hi = Math.ceil(maxVal / step) * step;
    const ticks = [];
    for (let v = lo; v <= hi + step * 0.001; v += step) {
      ticks.push(Math.round(v * 100) / 100);
    }
    return { min: lo, max: hi, ticks };
  }

  function measureBox(host, defaultHeight = 236) {
    const stage = host.closest(".chart-stage");
    const rawW = host.clientWidth || stage?.clientWidth || 520;
    const rawH = host.clientHeight || stage?.clientHeight || defaultHeight;
    return {
      width: Math.max(240, rawW),
      height: Math.max(170, rawH - 34),
    };
  }

  function formatCompactAxis(value, formatCurrencyFn, displayCurr) {
    const abs = Math.abs(value);
    if (abs >= 1e7) {
      return `${value < 0 ? "-" : ""}${formatCurrencyFn(0, displayCurr).replace(/[0-9.,\s]+$/g, "")}${(abs / 1e7).toFixed(1)}Cr`;
    }
    if (abs >= 1e5 && String(displayCurr).toUpperCase() === "INR") {
      return `${value < 0 ? "-" : ""}₹${(abs / 1e5).toFixed(abs % 1e5 === 0 ? 0 : 1)}L`;
    }
    return formatCurrencyFn(value, displayCurr);
  }

  function createSvgFrame(width, height, ariaLabel) {
    const svgWrap = document.createElement("div");
    svgWrap.className = "lf-chart-svg-wrap";
    const svg = el("svg", {
      class: "lf-chart-svg",
      viewBox: `0 0 ${width} ${height}`,
      width: "100%",
      height: "100%",
      role: "img",
      "aria-label": ariaLabel,
    });
    return { svgWrap, svg };
  }

  function appendXLabel(svg, x, height, text, colors) {
    svg.appendChild(
      el(
        "text",
        {
          x,
          y: height - 8,
          "text-anchor": "middle",
          fill: colors.tick,
          "font-size": "11",
          "font-family": "IBM Plex Mono, monospace",
          "font-weight": "500",
        },
        text
      )
    );
  }

  function bindTooltipTarget(target, host, tip, title, rows) {
    const onMove = (e) => showTooltip(host, tip, e.clientX, e.clientY, title, rows);
    target.addEventListener("mousemove", onMove);
    target.addEventListener("mouseenter", onMove);
    target.addEventListener("mouseleave", () => hideTooltip(tip));
  }

  function appendAnimatedLine(svg, pts, strokeColor, strokeWidth) {
    if (pts.length <= 1) return;
    const d = pts.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
    let totalLen = 0;
    for (let i = 1; i < pts.length; i += 1) {
      totalLen += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    }
    const lenAttr = Math.max(1, Math.ceil(totalLen));
    svg.appendChild(
      el("path", {
        d,
        fill: "none",
        stroke: strokeColor,
        "stroke-width": String(strokeWidth),
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "stroke-dasharray": String(lenAttr),
        "stroke-dashoffset": String(lenAttr),
        class: "lf-anim-line",
      })
    );
  }

  function measureYAxisMargin(labels, width) {
    const maxChars = Math.max(4, ...labels.map((lbl) => String(lbl || "").length));
    const minLeft = width < 380 ? 52 : 64;
    return Math.min(104, Math.max(minLeft, Math.round(maxChars * 7 + 14)));
  }

  function buildGridAndYAxis(
    svg,
    plot,
    scale,
    colors,
    formatAxisFn,
    formatCurrencyFn,
    displayCurr,
    drawGridLines = false
  ) {
    scale.ticks.forEach((tickVal) => {
      const ratio = (tickVal - scale.min) / Math.max(scale.max - scale.min, 1);
      const y = plot.bottom - ratio * plot.h;
      if (drawGridLines) {
        const isZero = Math.abs(tickVal) < 1e-6;
        svg.appendChild(
          el("line", {
            x1: plot.left,
            y1: y,
            x2: plot.right,
            y2: y,
            stroke: isZero ? colors.tick : colors.grid,
            "stroke-opacity": isZero ? "0.35" : "1",
            "stroke-width": "1",
          })
        );
      }
      const label = formatAxisFn
        ? formatAxisFn(tickVal, displayCurr)
        : formatCompactAxis(tickVal, formatCurrencyFn, displayCurr);
      svg.appendChild(
        el(
          "text",
          {
            x: plot.left - 8,
            y: y + 4,
            "text-anchor": "end",
            fill: colors.tick,
            "font-size": "11",
            "font-family": "IBM Plex Mono, monospace",
            "font-weight": "500",
          },
          label
        )
      );
    });
  }

  function appendVerticalGridLines(svg, points, plot, colors) {
    points.forEach((pt) => {
      svg.appendChild(
        el("line", {
          x1: pt.x,
          y1: plot.top,
          x2: pt.x,
          y2: plot.bottom,
          stroke: colors.grid,
          "stroke-width": "1",
        })
      );
    });
  }

  function computeSlopeCoords(points, idx, barW) {
    const pt = points[idx];
    const xL = pt.x - barW * 0.5;
    const xR = pt.x + barW * 0.5;
    const yL =
      idx > 0
        ? points[idx - 1].y +
          ((xL - points[idx - 1].x) / Math.max(pt.x - points[idx - 1].x, 1)) *
            (pt.y - points[idx - 1].y)
        : pt.y;
    const yR =
      idx < points.length - 1
        ? pt.y +
          ((xR - pt.x) / Math.max(points[idx + 1].x - pt.x, 1)) *
            (points[idx + 1].y - pt.y)
        : pt.y;
    return { xL, yL, pt, xR, yR };
  }

  function append3dSlopeBar(svg, points, idx, barW, yZero, color, opts = {}) {
    const {
      frontOpacity = 0.34,
      topOpacity = 0.54,
      sideOpacity = 0.22,
      delayMs = 0,
      extraClass = "",
    } = opts;
    const { xL, yL, pt, xR, yR } = computeSlopeCoords(points, idx, barW);
    const dx = Math.max(3, Math.min(7, barW * 0.34));
    const dy = -Math.max(2.5, Math.min(5, dx * 0.72));

    const g = el("g", {
      class: extraClass ? `lf-anim-bar ${extraClass}` : "lf-anim-bar",
      style: `transform-origin:${pt.x.toFixed(1)}px ${yZero.toFixed(1)}px;animation-delay:${delayMs}ms`,
    });

    const sideD =
      `M ${xR.toFixed(1)} ${yR.toFixed(1)} ` +
      `L ${(xR + dx).toFixed(1)} ${(yR + dy).toFixed(1)} ` +
      `L ${(xR + dx).toFixed(1)} ${(yZero + dy).toFixed(1)} ` +
      `L ${xR.toFixed(1)} ${yZero.toFixed(1)} Z`;

    const isNegative = pt.y > yZero;
    const topD = isNegative
      ? `M ${xL.toFixed(1)} ${yZero.toFixed(1)} ` +
        `L ${xR.toFixed(1)} ${yZero.toFixed(1)} ` +
        `L ${(xR + dx).toFixed(1)} ${(yZero + dy).toFixed(1)} ` +
        `L ${(xL + dx).toFixed(1)} ${(yZero + dy).toFixed(1)} Z`
      : `M ${xL.toFixed(1)} ${yL.toFixed(1)} ` +
        `L ${pt.x.toFixed(1)} ${pt.y.toFixed(1)} ` +
        `L ${xR.toFixed(1)} ${yR.toFixed(1)} ` +
        `L ${(xR + dx).toFixed(1)} ${(yR + dy).toFixed(1)} ` +
        `L ${(pt.x + dx).toFixed(1)} ${(pt.y + dy).toFixed(1)} ` +
        `L ${(xL + dx).toFixed(1)} ${(yL + dy).toFixed(1)} Z`;

    const frontD =
      `M ${xL.toFixed(1)} ${yZero.toFixed(1)} ` +
      `L ${xL.toFixed(1)} ${yL.toFixed(1)} ` +
      `L ${pt.x.toFixed(1)} ${pt.y.toFixed(1)} ` +
      `L ${xR.toFixed(1)} ${yR.toFixed(1)} ` +
      `L ${xR.toFixed(1)} ${yZero.toFixed(1)} Z`;

    g.appendChild(
      el("path", {
        d: sideD,
        fill: shadeColor(color, -0.45),
        "fill-opacity": String(sideOpacity),
      })
    );
    g.appendChild(
      el("path", {
        d: topD,
        fill: shadeColor(color, 0.34),
        "fill-opacity": String(topOpacity),
      })
    );
    g.appendChild(
      el("path", {
        d: frontD,
        fill: color,
        "fill-opacity": String(frontOpacity),
      })
    );
    svg.appendChild(g);
  }

  function renderComboChart(host, monthly, options) {
    if (!host) return;
    if (!Array.isArray(monthly) || monthly.length === 0) {
      showEmptyState(host, "No monthly entries yet");
      return;
    }

    clearHost(host);
    const colors = readColors();
    const { width, height } = measureBox(host);
    const lineKey = options.lineKey || "net_amount";
    const lineLabel = options.lineLabel || "Net profit";
    const lineColor = options.lineColor || colors.line;
    const { displayCurr, formatAxis, formatCurrency } = options;

    const allValues = monthly.flatMap((m) => [
      Number(m.sales || 0),
      Number(m.expenses || 0),
      Number(m[lineKey] || 0),
    ]);
    const scale = computeTicks(Math.min(...allValues), Math.max(...allValues), 5);
    const ySpan = Math.max(scale.max - scale.min, 1);
    const yLabels = scale.ticks.map((v) =>
      formatAxis ? formatAxis(v, displayCurr) : formatCompactAxis(v, formatCurrency, displayCurr)
    );

    const plot = {
      left: measureYAxisMargin(yLabels, width),
      right: width - 16,
      top: 16,
      bottom: height - 28,
      w: 0,
      h: 0,
    };
    plot.w = Math.max(100, plot.right - plot.left);
    plot.h = Math.max(80, plot.bottom - plot.top);
    const yOf = (v) => plot.bottom - ((v - scale.min) / ySpan) * plot.h;

    const { svgWrap, svg } = createSvgFrame(width, height, `${lineLabel} 3D monthly comparison chart`);

    buildGridAndYAxis(svg, plot, scale, colors, formatAxis, formatCurrency, displayCurr, true);

    const count = monthly.length;
    const stepW = plot.w / count;
    const barW = Math.max(5, Math.min(18, stepW * 0.19));
    const dx = Math.max(3, Math.min(7, barW * 0.34));
    const barOffset = Math.min(stepW * 0.28, barW + dx + 3);
    const yZero = Math.min(plot.bottom, Math.max(plot.top, yOf(0)));

    const centerPoints = monthly.map((m, idx) => ({
      x: plot.left + (idx + 0.5) * stepW,
      y: yOf(Number(m[lineKey] || 0)),
      m,
    }));
    const revPoints = centerPoints.map((pt) => ({
      x: pt.x - barOffset,
      y: yOf(Number(pt.m.sales || 0)),
      m: pt.m,
    }));
    const expPoints = centerPoints.map((pt) => ({
      x: pt.x + barOffset,
      y: yOf(Number(pt.m.expenses || 0)),
      m: pt.m,
    }));

    const tip = ensureTooltip(host);
    const maxLabels = Math.max(2, Math.floor(plot.w / 62));
    const labelStride = Math.max(1, Math.ceil(count / maxLabels));

    appendVerticalGridLines(svg, centerPoints, plot, colors);

    centerPoints.forEach((pt, idx) => {
      const delayMs = idx * 45;
      append3dSlopeBar(svg, revPoints, idx, barW, yZero, colors.rev, {
        frontOpacity: 0.38,
        topOpacity: 0.62,
        sideOpacity: 0.25,
        delayMs,
        extraClass: "lf-rev-bar",
      });
      append3dSlopeBar(svg, centerPoints, idx, barW, yZero, lineColor, {
        frontOpacity: 0.32,
        topOpacity: 0.52,
        sideOpacity: 0.20,
        delayMs: delayMs + 20,
        extraClass: "lf-net-bar",
      });
      append3dSlopeBar(svg, expPoints, idx, barW, yZero, colors.exp, {
        frontOpacity: 0.38,
        topOpacity: 0.62,
        sideOpacity: 0.25,
        delayMs: delayMs + 40,
        extraClass: "lf-exp-bar",
      });

      if (idx % labelStride === 0 || idx === count - 1) {
        appendXLabel(svg, pt.x, height, pt.m.month, colors);
      }
    });

    appendAnimatedLine(svg, revPoints, colors.rev, 2.2);
    appendAnimatedLine(svg, expPoints, colors.exp, 2.2);
    appendAnimatedLine(svg, centerPoints, lineColor, 2.5);

    const seriesConfigs = [
      { pts: revPoints, color: colors.rev, r: "3.8", baseDelay: 100 },
      { pts: expPoints, color: colors.exp, r: "3.8", baseDelay: 130 },
      { pts: centerPoints, color: lineColor, r: "4.2", baseDelay: 160 },
    ];
    seriesConfigs.forEach((series) => {
      series.pts.forEach((pt, idx) => {
        svg.appendChild(
          el("circle", {
            cx: pt.x,
            cy: pt.y,
            r: series.r,
            fill: series.color,
            class: "lf-anim-dot",
            style: `transform-origin:${pt.x.toFixed(1)}px ${pt.y.toFixed(1)}px;animation-delay:${series.baseDelay + idx * 55}ms`,
          })
        );
      });
    });

    centerPoints.forEach((pt) => {
      const hit = el("rect", {
        x: pt.x - stepW * 0.5,
        y: plot.top,
        width: stepW,
        height: plot.h,
        fill: "transparent",
        class: "lf-chart-hit",
      });
      bindTooltipTarget(hit, host, tip, pt.m.month, [
        { label: "Revenue", value: formatCurrency(pt.m.sales, displayCurr), color: colors.rev },
        { label: "Expenses", value: formatCurrency(pt.m.expenses, displayCurr), color: colors.exp },
        { label: lineLabel, value: formatCurrency(pt.m[lineKey], displayCurr), color: lineColor },
      ]);
      svg.appendChild(hit);
    });

    svgWrap.appendChild(svg);
    host.appendChild(svgWrap);
    appendLegend(host, [
      { label: "Revenue", color: colors.rev },
      { label: "Expenses", color: colors.exp },
      { label: lineLabel, color: lineColor },
    ]);
  }

  function renderProfitChart(host, monthly, options) {
    if (!host) return;
    if (!Array.isArray(monthly) || monthly.length === 0) {
      showEmptyState(host, "Add entries to see cumulative profit");
      return;
    }

    clearHost(host);
    const colors = readColors();
    const { width, height } = measureBox(host);
    const { displayCurr, formatAxis, formatCurrency } = options;

    const vals = monthly.map((m) => Number(m.cumulative_net_balance || 0));
    const scale = computeTicks(Math.min(...vals), Math.max(...vals), 5);
    const ySpan = Math.max(scale.max - scale.min, 1);
    const yLabels = scale.ticks.map((v) =>
      formatAxis ? formatAxis(v, displayCurr) : formatCompactAxis(v, formatCurrency, displayCurr)
    );

    const plot = {
      left: measureYAxisMargin(yLabels, width),
      right: width - 16,
      top: 16,
      bottom: height - 28,
      w: 0,
      h: 0,
    };
    plot.w = Math.max(100, plot.right - plot.left);
    plot.h = Math.max(80, plot.bottom - plot.top);

    const yOf = (v) => plot.bottom - ((v - scale.min) / ySpan) * plot.h;
    const { svgWrap, svg } = createSvgFrame(width, height, "Cumulative net profit 3D growth chart");

    buildGridAndYAxis(svg, plot, scale, colors, formatAxis, formatCurrency, displayCurr, true);

    const count = monthly.length;
    const stepW = plot.w / count;
    const barW = Math.max(8, Math.min(26, stepW * 0.4));
    const yZero = Math.min(plot.bottom, Math.max(plot.top, yOf(0)));
    const points = monthly.map((m, idx) => {
      const cx = plot.left + (idx + 0.5) * stepW;
      return {
        x: cx,
        y: yOf(Number(m.cumulative_net_balance || 0)),
        m,
      };
    });

    appendVerticalGridLines(svg, points, plot, colors);

    points.forEach((_pt, idx) => {
      append3dSlopeBar(svg, points, idx, barW, yZero, colors.profit, {
        frontOpacity: 0.34,
        topOpacity: 0.54,
        sideOpacity: 0.22,
        delayMs: idx * 50,
      });
    });

    appendAnimatedLine(svg, points, colors.profit, 2.6);

    const maxLabels = Math.max(2, Math.floor(plot.w / 62));
    const labelStride = Math.max(1, Math.ceil(count / maxLabels));
    const tip = ensureTooltip(host);

    points.forEach((pt, idx) => {
      svg.appendChild(
        el("circle", {
          cx: pt.x,
          cy: pt.y,
          r: "4.5",
          fill: colors.profit,
          class: "lf-anim-dot",
          style: `transform-origin:${pt.x.toFixed(1)}px ${pt.y.toFixed(1)}px;animation-delay:${120 + idx * 55}ms`,
        })
      );

      if (idx % labelStride === 0 || idx === count - 1) {
        appendXLabel(svg, pt.x, height, pt.m.month, colors);
      }

      const hit = el("rect", {
        x: pt.x - stepW * 0.5,
        y: plot.top,
        width: stepW,
        height: plot.h,
        fill: "transparent",
        class: "lf-chart-hit",
      });
      bindTooltipTarget(hit, host, tip, pt.m.month, [
        {
          label: "Cumulative net profit",
          value: formatCurrency(pt.m.cumulative_net_balance, displayCurr),
          color: colors.profit,
        },
        {
          label: "Monthly net",
          value: formatCurrency(pt.m.net_amount, displayCurr),
          color: colors.line,
        },
      ]);
      svg.appendChild(hit);
    });

    svgWrap.appendChild(svg);
    host.appendChild(svgWrap);
    appendLegend(host, [{ label: "Cumulative net profit", color: colors.profit }]);
  }

  function append3dHorizontalBar(svg, x, y, width, height, color, originX, originY, delayMs) {
    if (width <= 0) return;
    const dx = Math.min(4.5, Math.max(2, width * 0.15));
    const dy = -Math.min(3.5, Math.max(2, height * 0.36));
    const g = el("g", {
      class: "lf-anim-hbar",
      style: `transform-origin:${originX.toFixed(1)}px ${originY.toFixed(1)}px;animation-delay:${delayMs}ms`,
    });
    g.appendChild(
      el("path", {
        d: `M ${x.toFixed(1)} ${y.toFixed(1)} L ${(x + width).toFixed(1)} ${y.toFixed(1)} L ${(x + width + dx).toFixed(1)} ${(y + dy).toFixed(1)} L ${(x + dx).toFixed(1)} ${(y + dy).toFixed(1)} Z`,
        fill: shadeColor(color, 0.3),
        "fill-opacity": "0.78",
      })
    );
    g.appendChild(
      el("path", {
        d: `M ${(x + width).toFixed(1)} ${y.toFixed(1)} L ${(x + width + dx).toFixed(1)} ${(y + dy).toFixed(1)} L ${(x + width + dx).toFixed(1)} ${(y + height + dy).toFixed(1)} L ${(x + width).toFixed(1)} ${(y + height).toFixed(1)} Z`,
        fill: shadeColor(color, -0.42),
        "fill-opacity": "0.85",
      })
    );
    g.appendChild(
      el("rect", {
        x,
        y,
        width,
        height,
        fill: color,
      })
    );
    svg.appendChild(g);
  }

  function renderCategoryChart(host, categories, options) {
    if (!host) return;
    if (!Array.isArray(categories) || categories.length === 0) {
      showEmptyState(host, "No category data yet");
      return;
    }

    clearHost(host);
    const colors = readColors();
    const { width, height } = measureBox(host);
    const { displayCurr, formatAxis, formatCurrency } = options;
    const rows = categories.slice(0, 7);

    const maxVal = Math.max(
      1,
      ...rows.flatMap((c) => [Number(c.sales || 0), Number(c.expenses || 0)])
    );
    const scale = computeTicks(0, maxVal, 4);

    const plot = {
      left: width < 400 ? 90 : 124,
      right: width - 22,
      top: 10,
      bottom: height - 26,
      w: 0,
      h: 0,
    };
    plot.w = Math.max(90, plot.right - plot.left);
    plot.h = Math.max(70, plot.bottom - plot.top);

    const { svgWrap, svg } = createSvgFrame(width, height, "Category revenue vs spend 3D bar chart");

    const xSpan = Math.max(scale.max, 1);
    scale.ticks.forEach((tickVal) => {
      const x = plot.left + (tickVal / xSpan) * plot.w;
      svg.appendChild(
        el("line", {
          x1: x,
          y1: plot.top,
          x2: x,
          y2: plot.bottom,
          stroke: colors.grid,
          "stroke-width": "1",
        })
      );
      const label = formatAxis
        ? formatAxis(tickVal, displayCurr)
        : formatCompactAxis(tickVal, formatCurrency, displayCurr);
      svg.appendChild(
        el(
          "text",
          {
            x,
            y: height - 7,
            "text-anchor": "middle",
            fill: colors.tick,
            "font-size": "10",
            "font-family": "IBM Plex Mono, monospace",
          },
          label
        )
      );
    });

    const rowH = plot.h / rows.length;
    const barH = Math.max(5, Math.min(11, rowH * 0.34));
    const tip = ensureTooltip(host);

    rows.forEach((cat, idx) => {
      const cy = plot.top + (idx + 0.5) * rowH;
      const salesW = Math.max(cat.sales > 0 ? 3 : 0, (Number(cat.sales || 0) / xSpan) * plot.w);
      const expW = Math.max(cat.expenses > 0 ? 3 : 0, (Number(cat.expenses || 0) / xSpan) * plot.w);

      const maxLabelChars = width < 400 ? 11 : 15;
      const shortLabel =
        String(cat.label || "").length > maxLabelChars
          ? `${String(cat.label).slice(0, maxLabelChars - 1)}…`
          : String(cat.label || "");

      svg.appendChild(
        el(
          "text",
          {
            x: plot.left - 8,
            y: cy + 4,
            "text-anchor": "end",
            fill: colors.tick,
            "font-size": "11",
            "font-family": "IBM Plex Sans, sans-serif",
            "font-weight": "600",
          },
          shortLabel
        )
      );

      append3dHorizontalBar(svg, plot.left, cy - barH - 1.5, salesW, barH, colors.rev, plot.left, cy, idx * 45);
      append3dHorizontalBar(svg, plot.left, cy + 1.5, expW, barH, colors.exp, plot.left, cy, idx * 45 + 30);

      const hit = el("rect", {
        x: plot.left,
        y: cy - rowH * 0.5,
        width: plot.w,
        height: rowH,
        fill: "transparent",
        class: "lf-chart-hit",
      });
      bindTooltipTarget(hit, host, tip, cat.label, [
        { label: "Sales Revenue", value: formatCurrency(cat.sales, displayCurr), color: colors.rev },
        { label: "Expenses", value: formatCurrency(cat.expenses, displayCurr), color: colors.exp },
      ]);
      svg.appendChild(hit);
    });

    svgWrap.appendChild(svg);
    host.appendChild(svgWrap);
    appendLegend(host, [
      { label: "Sales Revenue", color: colors.rev },
      { label: "Expenses", color: colors.exp },
    ]);
  }

  function renderPieChart(host, labels, values, colorsList, options) {
    if (!host) return;
    const cleanValues = (values || []).map((v) => Math.max(0, Number(v || 0)));
    const total = cleanValues.reduce((acc, v) => acc + v, 0);

    if (total <= 0) {
      showEmptyState(host, "No breakdown data yet");
      return;
    }

    clearHost(host);
    const colors = readColors();
    const { displayCurr, formatCurrency } = options;
    const size = measureBox(host, 250);
    const width = size.width;
    const height = Math.max(155, size.height);
    const rx = Math.max(44, Math.min(width * 0.41, (height - 16) / 1.48));
    const halfDepth = Math.max(10, Math.round(rx * 0.14));
    const cx = width * 0.5;
    const cy = height * 0.5;

    const hostKey = host.id || `pie-${pieUid + 1}`;
    const cam = pieCameraState.get(hostKey) || {
      yaw: 0,
      elev: 0.62,
      vx: 0,
      vy: 0,
      introDone: false,
    };
    pieCameraState.set(hostKey, cam);

    const { svgWrap, svg } = createSvgFrame(width, height, `${labels.join(", ")} interactive 3D pie chart`);
    svgWrap.classList.add("lf-pie-3d-wrap");
    svgWrap.setAttribute("tabindex", "0");
    svgWrap.setAttribute("data-orbit", "idle");
    svgWrap.setAttribute("aria-label", "Interactive 3D pie chart. Drag to rotate, or click and scroll.");

    pieUid += 1;
    const sheenId = `lf-pie-sheen-${pieUid}`;
    const shadowId = `lf-pie-shadow-${pieUid}`;
    const defs = el("defs");

    const sheen = el("linearGradient", { id: sheenId, x1: "0%", y1: "0%", x2: "100%", y2: "100%" });
    sheen.appendChild(el("stop", { offset: "0%", "stop-color": "#ffffff", "stop-opacity": "0.26" }));
    sheen.appendChild(el("stop", { offset: "50%", "stop-color": "#ffffff", "stop-opacity": "0.02" }));
    sheen.appendChild(el("stop", { offset: "100%", "stop-color": "#000000", "stop-opacity": "0.24" }));
    defs.appendChild(sheen);

    const shadowGrad = el("radialGradient", { id: shadowId, cx: "50%", cy: "50%", r: "50%" });
    shadowGrad.appendChild(el("stop", { offset: "50%", "stop-color": "#000000", "stop-opacity": "0.34" }));
    shadowGrad.appendChild(el("stop", { offset: "100%", "stop-color": "#000000", "stop-opacity": "0" }));
    defs.appendChild(shadowGrad);
    svg.appendChild(defs);

    const sceneGroup = el("g", { class: "lf-pie-scene" });
    svg.appendChild(sceneGroup);

    const tip = ensureTooltip(host);
    const legendItems = [];
    const nonZero = cleanValues
      .map((val, idx) => ({
        label: labels[idx] || `Item ${idx + 1}`,
        val,
        color: colorsList[idx] || colors.palette[idx % colors.palette.length],
      }))
      .filter((item) => item.val > 0);

    labels.forEach((lbl, idx) => {
      legendItems.push({
        label: lbl,
        color: colorsList[idx] || colors.palette[idx % colors.palette.length],
      });
    });

    let baseAngle = -Math.PI / 2;
    const slices = nonZero.map((slice) => {
      const share = slice.val / total;
      const start = baseAngle;
      const end = baseAngle + share * Math.PI * 2;
      baseAngle = end;
      const pct = (share * 100).toFixed(1);
      const tipRows =
        nonZero.length === 1
          ? [{ label: "Amount", value: `${formatCurrency(slice.val, displayCurr)} (100.0%)`, color: slice.color }]
          : [{ label: "Share", value: `${formatCurrency(slice.val, displayCurr)} (${pct}%)`, color: slice.color }];
      return { ...slice, share, start, end, tipRows };
    });

    let isDragging = false;
    let movedDuringDrag = false;
    let animFrame = null;

    function buildCapPath(slice, sinE, cosE, zVal, ry) {
      const phi1 = slice.start + cam.yaw;
      const phi2 = slice.end + cam.yaw;
      const x1 = cx + rx * Math.cos(phi1);
      const y1 = cy + rx * Math.sin(phi1) * sinE - zVal * cosE;
      const x2 = cx + rx * Math.cos(phi2);
      const y2 = cy + rx * Math.sin(phi2) * sinE - zVal * cosE;
      const cyZ = cy - zVal * cosE;
      const largeArc = slice.share > 0.5 ? 1 : 0;
      const sweep = sinE >= 0 ? 1 : 0;
      return (
        `M ${cx.toFixed(2)} ${cyZ.toFixed(2)} ` +
        `L ${x1.toFixed(2)} ${y1.toFixed(2)} ` +
        `A ${rx.toFixed(2)} ${ry.toFixed(2)} 0 ${largeArc} ${sweep} ${x2.toFixed(2)} ${y2.toFixed(2)} Z`
      );
    }

    function drawCap(zVal, sinE, cosE, ry, isFrontCap) {
      const cyZ = cy - zVal * cosE;
      if (slices.length === 1) {
        const only = slices[0];
        const disc = el("ellipse", {
          cx,
          cy: cyZ,
          rx,
          ry,
          fill: isFrontCap ? only.color : shadeColor(only.color, -0.34),
          stroke: isFrontCap ? shadeColor(only.color, 0.25) : shadeColor(only.color, -0.52),
          "stroke-width": "0.8",
          class: "lf-pie-slice",
        });
        if (!isDragging) {
          bindTooltipTarget(disc, host, tip, only.label, only.tipRows);
        }
        sceneGroup.appendChild(disc);
      } else {
        slices.forEach((slice) => {
          const wedge = el("path", {
            d: buildCapPath(slice, sinE, cosE, zVal, ry),
            fill: isFrontCap ? slice.color : shadeColor(slice.color, -0.34),
            stroke: isFrontCap ? "rgba(0, 0, 0, 0.22)" : shadeColor(slice.color, -0.52),
            "stroke-width": "0.8",
            "stroke-linejoin": "round",
            class: "lf-pie-slice",
          });
          if (!isDragging) {
            bindTooltipTarget(wedge, host, tip, slice.label, slice.tipRows);
          }
          sceneGroup.appendChild(wedge);
        });
      }

      if (isFrontCap && ry > 2) {
        sceneGroup.appendChild(
          el("ellipse", {
            cx,
            cy: cyZ,
            rx,
            ry,
            fill: `url(#${sheenId})`,
            "pointer-events": "none",
          })
        );
      }
    }

    function drawScene() {
      sceneGroup.innerHTML = "";
      const sinE = Math.sin(cam.elev);
      const cosE = Math.cos(cam.elev);
      const ry = Math.max(0.8, Math.abs(sinE) * rx);
      const frontIsTop = sinE >= 0;

      // Soft floor shadow underneath the puck when viewed from above
      if (sinE > 0.05) {
        const shadowY = cy + halfDepth * cosE + 6;
        sceneGroup.appendChild(
          el("ellipse", {
            cx,
            cy: shadowY,
            rx: rx * 1.04,
            ry: Math.max(3, ry * 1.02),
            fill: `url(#${shadowId})`,
            "pointer-events": "none",
          })
        );
      }

      // 1) Hidden rear cap first for seamless 360-degree edges
      drawCap(frontIsTop ? -halfDepth : halfDepth, sinE, cosE, ry, false);

      // 2) Curved outer cylinder side wall quads sorted strictly back-to-front
      const wallStrips = [];
      const maxStep = 0.14;
      slices.forEach((slice) => {
        const span = slice.end - slice.start;
        const segments = Math.max(2, Math.ceil(span / maxStep));
        const dTheta = span / segments;
        for (let i = 0; i < segments; i += 1) {
          const a1 = slice.start + i * dTheta;
          const a2 = a1 + dTheta;
          const phi1 = a1 + cam.yaw;
          const phi2 = a2 + cam.yaw;
          const midPhi = (phi1 + phi2) * 0.5;
          const depthKey = Math.sin(midPhi);
          // Only render outward-facing front strips (depthKey >= -0.06)
          if (depthKey < -0.06) continue;
          wallStrips.push({ slice, phi1, phi2, midPhi, depthKey });
        }
      });

      wallStrips.sort((a, b) => a.depthKey - b.depthKey);

      wallStrips.forEach(({ slice, phi1, phi2, midPhi }) => {
        const x1 = cx + rx * Math.cos(phi1);
        const x2 = cx + rx * Math.cos(phi2);
        const y1Top = cy + rx * Math.sin(phi1) * sinE - halfDepth * cosE;
        const y2Top = cy + rx * Math.sin(phi2) * sinE - halfDepth * cosE;
        const y1Bot = cy + rx * Math.sin(phi1) * sinE + halfDepth * cosE;
        const y2Bot = cy + rx * Math.sin(phi2) * sinE + halfDepth * cosE;

        // Directional shading rotates smoothly around the curved rim
        const light = -0.44 + 0.24 * Math.cos(midPhi + 0.72);
        const wallColor = shadeColor(slice.color, light);
        const wallD =
          `M ${x1.toFixed(2)} ${y1Top.toFixed(2)} ` +
          `L ${x2.toFixed(2)} ${y2Top.toFixed(2)} ` +
          `L ${x2.toFixed(2)} ${y2Bot.toFixed(2)} ` +
          `L ${x1.toFixed(2)} ${y1Bot.toFixed(2)} Z`;
        const strip = el("path", {
          d: wallD,
          fill: wallColor,
          stroke: wallColor,
          "stroke-width": "0.55",
          class: "lf-pie-slice lf-pie-wall",
        });
        if (!isDragging) {
          bindTooltipTarget(strip, host, tip, slice.label, slice.tipRows);
        }
        sceneGroup.appendChild(strip);
      });

      // 3) Visible front cap on top
      if (Math.abs(sinE) > 0.03) {
        drawCap(frontIsTop ? halfDepth : -halfDepth, sinE, cosE, ry, true);
      }
    }

    function stopAnim() {
      if (animFrame !== null) {
        cancelAnimationFrame(animFrame);
        animFrame = null;
      }
    }

    function startInertia() {
      stopAnim();
      const step = () => {
        cam.yaw += cam.vx;
        cam.elev = Math.max(-1.08, Math.min(1.24, cam.elev + cam.vy));
        cam.vx *= 0.9;
        cam.vy *= 0.88;
        drawScene();
        if (Math.abs(cam.vx) > 0.0012 || Math.abs(cam.vy) > 0.0012) {
          animFrame = requestAnimationFrame(step);
        } else {
          cam.vx = 0;
          cam.vy = 0;
          animFrame = null;
        }
      };
      animFrame = requestAnimationFrame(step);
    }

    function animateTo(targetYaw, targetElev) {
      stopAnim();
      const step = () => {
        const dY = targetYaw - cam.yaw;
        const dE = targetElev - cam.elev;
        cam.yaw += dY * 0.16;
        cam.elev += dE * 0.16;
        drawScene();
        if (Math.abs(dY) > 0.004 || Math.abs(dE) > 0.004) {
          animFrame = requestAnimationFrame(step);
        } else {
          cam.yaw = targetYaw;
          cam.elev = targetElev;
          drawScene();
          animFrame = null;
        }
      };
      animFrame = requestAnimationFrame(step);
    }

    let lastX = 0;
    let lastY = 0;
    svgWrap.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 && e.pointerType === "mouse") return;
      stopAnim();
      isDragging = true;
      movedDuringDrag = false;
      lastX = e.clientX;
      lastY = e.clientY;
      cam.vx = 0;
      cam.vy = 0;
      svgWrap.classList.add("is-dragging");
      hideTooltip(tip);
      try {
        svgWrap.setPointerCapture(e.pointerId);
      } catch {
        // Ignore capture failure on synthetic pointer events
      }
    });

    svgWrap.addEventListener("pointermove", (e) => {
      if (!isDragging) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      if (Math.abs(dx) > 2 || Math.abs(dy) > 2) {
        movedDuringDrag = true;
      }
      lastX = e.clientX;
      lastY = e.clientY;
      cam.vx = dx * 0.012;
      cam.vy = dy * 0.009;
      cam.yaw += cam.vx;
      cam.elev = Math.max(-1.08, Math.min(1.24, cam.elev + cam.vy));
      drawScene();
    });

    const endDrag = (e) => {
      if (!isDragging) return;
      isDragging = false;
      svgWrap.classList.remove("is-dragging");
      try {
        svgWrap.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore release errors
      }
      if (!movedDuringDrag) {
        if (activeOrbitWrap && activeOrbitWrap !== svgWrap) {
          activeOrbitWrap.setAttribute("data-orbit", "idle");
        }
        const nextActive = svgWrap.getAttribute("data-orbit") !== "active";
        svgWrap.setAttribute("data-orbit", nextActive ? "active" : "idle");
        activeOrbitWrap = nextActive ? svgWrap : null;
      }
      if (Math.abs(cam.vx) > 0.002 || Math.abs(cam.vy) > 0.002) {
        startInertia();
      } else {
        drawScene();
      }
    };

    svgWrap.addEventListener("pointerup", endDrag);
    svgWrap.addEventListener("pointercancel", endDrag);

    svgWrap.addEventListener(
      "wheel",
      (e) => {
        if (svgWrap.getAttribute("data-orbit") !== "active") return;
        e.preventDefault();
        stopAnim();
        if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
          cam.elev = Math.max(-1.08, Math.min(1.24, cam.elev + (e.deltaY || e.deltaX) * 0.0024));
        } else {
          cam.yaw += e.deltaY * 0.0045;
        }
        drawScene();
      },
      { passive: false }
    );

    svgWrap.addEventListener("dblclick", () => {
      animateTo(0, 0.62);
    });

    svgWrap.addEventListener("keydown", (e) => {
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        cam.yaw -= 0.22;
        drawScene();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        cam.yaw += 0.22;
        drawScene();
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        cam.elev = Math.max(-1.08, cam.elev - 0.14);
        drawScene();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        cam.elev = Math.min(1.24, cam.elev + 0.14);
        drawScene();
      } else if (e.key === "0" || e.key.toLowerCase() === "r") {
        e.preventDefault();
        animateTo(0, 0.62);
      }
    });

    const reduceMotion =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!cam.introDone && !reduceMotion) {
      cam.introDone = true;
      cam.yaw = -0.34;
      cam.elev = 0.54;
      drawScene();
      animateTo(0, 0.62);
    } else {
      cam.introDone = true;
      drawScene();
    }

    svgWrap.appendChild(svg);
    host.appendChild(svgWrap);
    appendLegend(host, legendItems);

    const hint = document.createElement("p");
    hint.className = "lf-pie-hint";
    hint.textContent = "Drag to rotate · Click and scroll to spin 3D";
    host.appendChild(hint);
  }

  globalScope.LedgerCharts = {
    readColors,
    renderComboChart,
    renderProfitChart,
    renderCategoryChart,
    renderPieChart,
    showEmptyState,
  };
})(window);
