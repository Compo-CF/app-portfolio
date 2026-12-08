/* Trends tab: stock-market style charts of the portfolio's daily series.
 *
 * Every chart plots a moving average, not the raw day: one day's installs or
 * sales jump around too much to read a direction from, and the average is what a
 * ticker's line is in spirit. The line is green where the average is rising
 * and red where it is falling; the header says where it ended against where
 * the range began, green or red the same way. A dashed rule marks the
 * starting value, the "previous close".
 *
 * Apple and Google series stay on separate charts (different metrics and a
 * different reporting lag), and AdMob is never added to App Store proceeds.
 *
 * Reads index.html's globals: DATA, combined, proceedsUSD, rangeSpan,
 * addDays, money2, fmt, DATA_START. Drawn by renderTrends(DATA), which
 * index.html calls on load and whenever the range changes.
 */
(function () {
  const DAY = 864e5;
  const SMOOTH_KEY = "portfolio.trendSmooth";
  const SMOOTHS = [7, 30];
  const iso = (t) => new Date(t).toISOString().slice(0, 10);
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const nice = (d) => `${MON[+d.slice(5, 7) - 1]} ${+d.slice(8)}`;

  const smoothing = () => {
    try {
      const v = Number(localStorage.getItem(SMOOTH_KEY));
      if (SMOOTHS.includes(v)) return v;
    } catch { /* ignore */ }
    return 7;
  };

  function dayList(from, to) {
    const out = [];
    for (let t = Date.parse(from + "T00:00:00Z"); t <= Date.parse(to + "T00:00:00Z"); t += DAY)
      out.push(iso(t));
    return out;
  }

  /** Trailing average for every day in [from, to]. Days before `floor` (the
   *  first day this series has data for) are left out of the divisor rather
   *  than counted as zeros, so a chart's first week does not ramp up from
   *  nothing just because the fetch began there. */
  function movingAvg(series, from, to, win, floor) {
    const keys = dayList(addDays(from, -(win - 1)), to);
    const vals = keys.map((k) => (floor && k < floor ? null : (series[k] || 0)));
    const out = [];
    for (let i = win - 1; i < keys.length; i++) {
      let s = 0, n = 0;
      for (let j = i - win + 1; j <= i; j++) if (vals[j] != null) { s += vals[j]; n++; }
      if (n) out.push({ day: keys[i], v: s / n, raw: series[keys[i]] || 0 });
    }
    return out;
  }

  const firstKey = (s) => Object.keys(s || {}).sort()[0] || null;

  /** Signed change and, when the base is big enough to mean something, a
   *  percentage. From a base under `minBase` a percentage is noise. */
  function changeText(a, b, show, minBase) {
    const d = b - a;
    // Flat when the change would print as zero, not only when it is zero.
    const dir = Math.abs(d) < 1e-9 || show(Math.abs(d)) === show(0) ? "flat" : d > 0 ? "up" : "down";
    const arrow = { up: "▲", down: "▼", flat: "▬" }[dir];
    if (dir === "flat") return { dir, text: `${arrow} no change` };
    const pct = a >= minBase ? ` (${d >= 0 ? "+" : "−"}${Math.abs(d / a * 100).toFixed(1)}%)` : "";
    return { dir, text: `${arrow} ${d >= 0 ? "+" : "−"}${show(Math.abs(d))}${pct}` };
  }

  /* ---- the big chart ---------------------------------------------------- */

  const W = 1000, H = 220;
  let CHARTS = [];   // points per drawn chart, for the hover crosshair

  function scale(points, base) {
    const vs = points.map((p) => p.v).concat(base);
    let lo = Math.min(...vs), hi = Math.max(...vs);
    if (hi - lo < 1e-9) { hi += 1; lo = Math.max(0, lo - 1); }
    const pad = (hi - lo) * 0.08;
    lo = Math.max(0, lo - pad); hi += pad;
    return { lo, hi, x: (i) => (points.length < 2 ? W / 2 : (i / (points.length - 1)) * W),
             y: (v) => H - ((v - lo) / (hi - lo)) * H };
  }

  /** One soft fill under the whole line, coloured by the range's overall
   *  direction (per-run fills left hairline seams where runs met). */
  function area(points, sc, dir) {
    const pts = points.map((p, i) => `${sc.x(i).toFixed(1)},${sc.y(p.v).toFixed(1)}`);
    return `<polygon class="tfill ${dir === "down" ? "down" : "up"}" points="0,${H} ${pts.join(" ")} ${W},${H}"/>`;
  }

  /** The line split into runs of one direction, each run its own colour. */
  function segments(points, sc) {
    let html = "";
    let dir = null, run = [];
    const flush = () => {
      if (run.length < 2) return;
      const pts = run.map((i) => `${sc.x(i).toFixed(1)},${sc.y(points[i].v).toFixed(1)}`);
      html += `<polyline class="tline ${dir === "down" ? "down" : "up"}" points="${pts.join(" ")}"/>`;
    };
    for (let i = 0; i < points.length; i++) {
      if (i === 0) { run = [0]; continue; }
      const d = points[i].v - points[i - 1].v;
      const here = Math.abs(d) < 1e-9 ? (dir || "up") : d > 0 ? "up" : "down";
      if (dir && here !== dir) { flush(); run = [i - 1]; }
      dir = here;
      run.push(i);
    }
    flush();
    return html;
  }

  function bigChart({ title, note, series, from, to, floor, show, minBase, per }) {
    const win = smoothing();
    const pts = movingAvg(series, from, to, win, floor);
    if (pts.length < 2) return "";
    const first = pts[0].v, last = pts[pts.length - 1].v;
    const ch = changeText(first, last, show, minBase);
    const sc = scale(pts, first);
    const id = CHARTS.length;
    CHARTS.push({ pts, show, sc, per });
    const ticks = [sc.hi, (sc.hi + sc.lo) / 2, sc.lo];
    const hi = pts.reduce((m, p) => (p.v > m.v ? p : m), pts[0]);
    const lo = pts.reduce((m, p) => (p.v < m.v ? p : m), pts[0]);
    return `
      <div class="card tcard">
        <div class="thead">
          <div>
            <div class="name">${esc(title)}</div>
            <div class="meta">${note} · ${win}-day average</div>
          </div>
          <div class="tquote">
            <b>${show(last)}<small>${per}</small></b>
            <span class="tchg ${ch.dir}">${ch.text} <small>since ${nice(pts[0].day)}</small></span>
          </div>
        </div>
        <div class="tplot">
          <div class="yaxis">${ticks.map((t) =>
            `<span style="top:${(sc.y(t) / H * 100).toFixed(2)}%">${show(t)}</span>`).join("")}</div>
          <div class="tcanvas" data-chart="${id}">
            <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
              ${ticks.map((t) => `<line class="tgrid" x1="0" x2="${W}" y1="${sc.y(t).toFixed(1)}" y2="${sc.y(t).toFixed(1)}"/>`).join("")}
              <line class="tbase" x1="0" x2="${W}" y1="${sc.y(first).toFixed(1)}" y2="${sc.y(first).toFixed(1)}"/>
              ${area(pts, sc, ch.dir)}
              ${segments(pts, sc)}
            </svg>
            <div class="tdot ${ch.dir}" style="left:100%;top:${(sc.y(last) / H * 100).toFixed(2)}%"></div>
            <div class="thair" hidden><i></i><b></b><div class="ttip"></div></div>
          </div>
        </div>
        <div class="axis"><span>${nice(pts[0].day)}</span><span>${nice(pts[pts.length - 1].day)}</span></div>
        <div class="tstats">
          <span>High <b>${show(hi.v)}</b> ${nice(hi.day)}</span>
          <span>Low <b>${show(lo.v)}</b> ${nice(lo.day)}</span>
          <span>Open <b>${show(first)}</b></span>
          <span>Last <b>${show(last)}</b></span>
        </div>
      </div>`;
  }

  /* ---- the watchlist ---------------------------------------------------- */

  function spark(pts, dir) {
    const w = 120, h = 32;
    const vs = pts.map((p) => p.v);
    const lo = Math.min(...vs), hi = Math.max(...vs), span = hi - lo || 1;
    const line = pts.map((p, i) =>
      `${(i / (pts.length - 1) * w).toFixed(1)},${(h - 2 - (p.v - lo) / span * (h - 4)).toFixed(1)}`).join(" ");
    return `<svg class="tspark ${dir}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">
      <polyline points="${line}"/></svg>`;
  }

  function watchlist(title, rows, show, minBase, per) {
    const win = smoothing();
    const built = rows.map((r) => {
      const pts = movingAvg(r.series, r.from, r.to, win, r.floor);
      if (pts.length < 2) return null;
      const a = pts[0].v, b = pts[pts.length - 1].v;
      return { ...r, pts, a, b, ch: changeText(a, b, show, minBase) };
    }).filter(Boolean).filter((r) => r.a > 0 || r.b > 0)
      .sort((x, y) => y.b - x.b);
    if (!built.length) return "";
    return `
      <div class="section">${esc(title)}</div>
      <div class="twatch">
        <div class="trow thead2"><span>App</span><span>Trend</span><span>Now${per}</span><span>Change</span></div>
        ${built.map((r) => `
          <div class="trow">
            <span class="tname">${esc(r.name)}</span>
            <span>${spark(r.pts, r.ch.dir)}</span>
            <span class="tnum">${show(r.b)}</span>
            <span class="tnum tchg ${r.ch.dir}">${r.ch.text}</span>
          </div>`).join("")}
      </div>`;
  }

  /* ---- the tab ---------------------------------------------------------- */

  function renderTrends(data) {
    const host = document.getElementById("trends");
    if (!host || !data) return;
    const apps = data.apps || [];
    const [from, to] = rangeSpan(apps);
    if (!from) { host.innerHTML = '<div class="empty">No data yet.</div>'; return; }
    CHARTS = [];
    const win = smoothing();
    const count = (n) => (n >= 10 ? fmt(Math.round(n)) : n.toFixed(1));
    const cash = (n) => money2(n);

    const store = combined(apps, (a) => a.downloads);
    const play = combined(apps, (a) => (a.android || {}).installs);
    const earned = proceedsUSD(apps, data.fx).usd;
    const ads = data.admob || {};
    const units = combined(apps, (a) => a.iapUnits);
    const playTo = Object.keys(play).sort().pop();

    let html = `
      <div class="range tsmooth"><span>Smoothing</span>${SMOOTHS.map((s) =>
        `<button type="button" data-smooth="${s}" aria-pressed="${s === win}">${s}-day</button>`).join("")}
      </div>`;

    html += bigChart({ title: "App Store installs", note: "First-time downloads, all apps",
      series: store, from, to, floor: DATA_START, show: count, minBase: 5, per: "/day" });
    if (playTo) html += bigChart({ title: "Google Play installs",
      note: `All apps · Google reports ~a week late, through ${nice(playTo)}`,
      series: play, from: from < firstKey(play) ? firstKey(play) : from, to: playTo,
      floor: firstKey(play), show: count, minBase: 5, per: "/day" });
    html += bigChart({ title: "App Store earnings", note: "Proceeds after Apple's cut, USD",
      series: earned, from, to, floor: DATA_START, show: cash, minBase: 1, per: "/day" });
    if (Object.keys(ads).length) html += bigChart({ title: "Ad income", note: "AdMob estimate, all apps, kept apart from App Store",
      series: ads, from: from < firstKey(ads) ? firstKey(ads) : from, to,
      floor: firstKey(ads), show: cash, minBase: 1, per: "/day" });
    html += bigChart({ title: "Purchases", note: "In-app purchases and subscriptions, App Store",
      series: units, from, to, floor: DATA_START, show: count, minBase: 1, per: "/day" });

    html += watchlist("Watchlist: installs by app", apps.map((a) => ({
      name: a.name, series: a.downloads || {}, from, to, floor: DATA_START })),
      count, 5, "/day");
    html += watchlist("Watchlist: earnings by app", apps.map((a) => ({
      name: a.name, series: proceedsUSD([a], data.fx).usd, from, to, floor: DATA_START })),
      cash, 1, "/day");

    host.innerHTML = html;

    host.querySelectorAll("[data-smooth]").forEach((b) =>
      b.addEventListener("click", () => {
        try { localStorage.setItem(SMOOTH_KEY, b.dataset.smooth); } catch { /* ignore */ }
        renderTrends(data);
      }));

    // The crosshair: nearest day under the pointer, its average and the raw
    // day behind it.
    host.querySelectorAll(".tcanvas").forEach((cv) => {
      const c = CHARTS[+cv.dataset.chart];
      const hair = cv.querySelector(".thair");
      const move = (e) => {
        const r = cv.getBoundingClientRect();
        const f = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
        const i = Math.round(f * (c.pts.length - 1));
        const p = c.pts[i];
        const x = c.sc.x(i) / W * 100, y = c.sc.y(p.v) / H * 100;
        hair.hidden = false;
        hair.querySelector("i").style.left = x + "%";
        const dot = hair.querySelector("b");
        dot.style.left = x + "%"; dot.style.top = y + "%";
        const tip = hair.querySelector(".ttip");
        tip.innerHTML = `<b>${nice(p.day)}</b> ${c.show(p.v)}${c.per} avg<br><small>that day: ${c.show(p.raw)}</small>`;
        tip.style.left = x + "%";
        tip.style.transform = `translateX(${x > 70 ? "-105%" : "5%"})`;
      };
      cv.addEventListener("pointermove", move);
      cv.addEventListener("pointerdown", move);
      cv.addEventListener("pointerleave", () => { hair.hidden = true; });
    });
  }

  window.renderTrends = renderTrends;
  // index.html may have rendered before this file finished loading.
  try { if (typeof DATA !== "undefined" && DATA) renderTrends(DATA); } catch { /* ignore */ }
})();
