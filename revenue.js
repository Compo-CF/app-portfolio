/* Revenue tab: Apple proceeds per fiscal period, by app and by product.
 *
 * Reads data/revenue.json (scripts/revenue.py, from Apple's financial
 * reports). Kept out of index.html's main script on purpose: it needs nothing
 * from portfolio.json, and a separate file means the two can change without
 * stepping on each other.
 *
 * Amounts are what Apple settled, net of its commission. Foreign currencies
 * are converted at the ECB rate on the period's last day (the same rate the
 * Payments tab uses); the native amounts are on hover. AdMob is not here.
 */
(function () {
  const host = document.getElementById("revenue");
  if (!host) return;

  const css = document.createElement("style");
  css.textContent = `
    .rv-grid{display:grid;gap:8px;padding:9px 14px;font-size:13.5px;
      font-variant-numeric:tabular-nums;border-bottom:1px solid var(--line);
      align-items:center}
    .rv-grid:last-child{border-bottom:0}
    .rv-grid > :not(:first-child){text-align:right}
    .rv-grid.head{color:var(--faint);font-size:11px;text-transform:uppercase;
      letter-spacing:.07em;font-weight:700}
    .rv-grid.total{font-weight:700}
    .rv-grid small{display:block;color:var(--faint);font-size:11px;font-weight:400}
    .rv-h{font-size:15px;font-weight:700;margin:26px 2px 10px}
    .rv-bars{background:var(--card);border:1px solid var(--line);border-radius:12px;
      padding:14px 16px}
    .rv-bar{display:grid;grid-template-columns:92px 1fr 78px;gap:10px;
      align-items:center;font-size:13px;margin:6px 0;font-variant-numeric:tabular-nums}
    .rv-bar .track{display:flex;height:18px;border-radius:5px;overflow:hidden;
      background:var(--line)}
    .rv-bar .track i{display:block;height:100%}
    .rv-bar b{text-align:right}
    .rv-key{display:flex;flex-wrap:wrap;gap:6px 14px;font-size:12px;
      color:var(--soft);margin-top:10px}
    .rv-key i{display:inline-block;width:10px;height:10px;border-radius:3px;
      margin-right:5px;vertical-align:-1px}
    .rv-share{display:block;height:4px;border-radius:2px;background:var(--accent);
      margin-top:4px;opacity:.55}
    .rv-grid.m{grid-template-columns:var(--lg)}
    .rv-open{color:var(--soft);font-style:italic}
    /* The unsettled bar, dashed and below a rule, so it cannot be mistaken
       for a settled period at a glance. */
    .rv-bar.open{margin-top:10px;padding-top:10px;border-top:1px dashed var(--line)}
    .rv-bar.open span,.rv-bar.open b{color:var(--soft);font-style:italic}
    .rv-bar.open .track{box-sizing:border-box;border:1px dashed var(--soft);
      background:transparent}
    .rv-bar.open .track i{opacity:.55}
    #revenue .stat.prov{border-style:dashed}
    #revenue .range{flex-wrap:wrap;row-gap:6px}
    @media (max-width:640px){
      .rv-grid.m{grid-template-columns:var(--sm)}
      .rv-grid{font-size:12.5px;padding:8px 10px;gap:6px}
      .rv-bar{grid-template-columns:64px 1fr 64px}
      .rv-hide-sm{display:none}
    }`;
  document.head.appendChild(css);

  const COLORS = ["var(--accent)", "var(--play)", "var(--warn)", "var(--bad)", "var(--soft)"];
  const MON = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) =>
    ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"}[c]));
  const usd = (n) => "$" + n.toLocaleString("en-US",
    {minimumFractionDigits: 2, maximumFractionDigits: 2});
  const day = (iso) => { const [, m, d] = iso.split("-"); return `${MON[+m - 1]} ${+d}`; };
  // A fiscal period is named for the calendar month it mostly covers: the
  // month of its midpoint. Not the end month: FY26 P10 runs Jun 28 - Aug 1
  // and is July's sales.
  const monthName = (p) => {
    const mid = new Date((Date.parse(p.start) + Date.parse(p.end)) / 2);
    return `${MON[mid.getUTCMonth()]} ${mid.getUTCFullYear()}`;
  };
  const fyLabel = (p) => { const [y, n] = p.label.split("-"); return `FY${y.slice(2)} P${n}`; };
  // Native amounts, one figure per currency however many rows carry it.
  const native = (rows) => {
    const by = {};
    for (const r of rows) by[r.currency] = (by[r.currency] || 0) + r.amount;
    return Object.entries(by).sort((a, b) => (a[0] === "USD" ? -1 : b[0] === "USD" ? 1 : a[0] < b[0] ? -1 : 1))
      .map(([c, v]) => `${v.toLocaleString("en-US", {maximumFractionDigits: 2})} ${c}`).join(", ");
  };
  const sum = (rows, f) => rows.reduce((n, r) => n + (f(r) || 0), 0);
  // A converted figure that leaves a currency out must say so.
  const shortBy = (rows) => {
    const c = [...new Set(rows.filter((r) => r.usd == null).map((r) => r.currency))];
    return c.length ? ` (${c.join(", ")} not converted: no ECB rate)` : "";
  };
  const range = (a, b) => (a.slice(0, 7) === b.slice(0, 7)
    ? `${day(a)}–${+b.slice(8)}` : `${day(a)} – ${day(b)}`);
  // Inclusive, so a period that starts and ends on the same day is one day.
  const spanDays = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5) + 1;

  // Not an exact dollar figure: foreign money, or a Google sale still waiting
  // for Google's monthly report.
  const soft = (r) => r.currency !== "USD" || r.est;
  const mark = (rs) => (rs.some(soft) ? "≈" : "");

  /** Google Play sales as rows shaped like Apple's, one per day of sale.
   *
   *  Google files by calendar month and Apple by fiscal period, which is why
   *  the two were once kept in separate tables. Both of Google's reports carry
   *  the day, though, so each sale can go in the Apple period containing it.
   *  The monthly report is already net of Google's fee; the daily one, used
   *  only for days past it, is gross and gets the fee (scripts/play.py FEE)
   *  taken off here and is flagged as an estimate.
   */
  const PLAY_FEE = 0.15;
  function playRows(play, fx) {
    const out = [], filed = (play || {}).through || "";
    const add = (list, est) => {
      for (const p of list || [])
        for (const [currency, days] of Object.entries(p.currency || {}))
          for (const [d, v] of Object.entries(days)) {
            if (est && d <= filed) continue;
            const amount = est ? v * (1 - PLAY_FEE) : v;
            const rate = currency === "USD" ? 1 : (fx[d] || {})[currency];
            out.push({play: true, est, day: d, appId: p.appId, app: p.app, sku: p.sku,
              product: `${(p.title || p.sku).replace(/\s*\(.*\)$/, "")} (Google Play)`,
              currency, units: (p.byDay || {})[d] || 0, amount,
              usd: rate === undefined ? null : amount * rate});
          }
    };
    add((play || {}).products, false);
    add(((play || {}).recentGross || {}).products, true);
    return out;
  }

  let DATA = null;
  let PICK = null;

  function render() {
    const G = DATA.google || [];
    const inSpan = (a, b) => G.filter((r) => r.day >= a && r.day <= b);
    // A sale from before the first Apple period goes in that first one.
    const periods = (DATA.periods || []).map((p, i) =>
      ({...p, rows: [...p.rows, ...inSpan(i ? p.start : "", p.end)]}));
    if (!periods.length) {
      host.innerHTML = `<p class="caveat">No Apple financial reports yet.</p>`;
      return;
    }
    const totalOf = (p) => sum(p.rows, (r) => r.usd);
    const foreignOf = (p) => p.rows.some(soft);
    const approx = (p) => (foreignOf(p) ? "≈" : "");
    const latest = periods[periods.length - 1];
    const prior = periods[periods.length - 2];

    // Two views beside the settled periods, for the Products picker and the
    // purchase table: the days since the newest financial report (daily sales
    // reports, not settled yet), and every settled period together.
    const od = (DATA.open && DATA.open.days) || {};
    // Google's daily report can run a day or two past Apple's, so the open
    // column ends at the later of the two and each keeps its own day count.
    const openStart = (DATA.open && DATA.open.start)
      || new Date(Date.parse(latest.end) + 864e5).toISOString().slice(0, 10);
    const appleEnd = (DATA.open && DATA.open.through) || "";
    const gNew = G.filter((r) => r.day >= openStart);
    const playEnd = gNew.length ? [((DATA.play || {}).recentGross || {}).through || "",
      (DATA.play || {}).through || "", ...gNew.map((r) => r.day)].sort().pop() : "";
    const openRows = [...(appleEnd ? Object.values(od).flat() : []), ...gNew];
    const OPEN = openRows.length
      ? {label: "open", open: true, start: openStart, end: appleEnd > playEnd ? appleEnd : playEnd,
         missing: (DATA.open || {}).missing || [], rows: openRows}
      : null;
    const openTip = OPEN ? `Not settled yet: daily sales reports, App Store ${
      appleEnd ? `through ${day(appleEnd)}` : "not in yet"}${playEnd ? `, Google Play through ${day(playEnd)}` : ""}` : "";
    const ALL = {label: "all", all: true, start: periods[0].start, end: latest.end,
                 rows: periods.flatMap((p) => p.rows)};
    const nameOf = (p) => (p.open ? range(p.start, p.end) : p.all ? "All periods" : monthName(p));
    const views = [...(OPEN ? [OPEN] : []), ...[...periods].reverse(), ALL];
    const pick = views.find((p) => p.label === PICK) || latest;

    // Apps ranked by all-time proceeds; the top four keep a colour, the rest
    // share "Other" so the chart stays readable as the portfolio grows.
    const appTotals = {};
    for (const p of periods) for (const r of p.rows)
      appTotals[r.app] = (appTotals[r.app] || 0) + (r.usd || 0);
    const apps = Object.keys(appTotals).sort((a, b) => appTotals[b] - appTotals[a]);
    const colorOf = (a) => COLORS[Math.min(apps.indexOf(a), COLORS.length - 1)];
    const keyed = apps.slice(0, COLORS.length - 1);
    const keyName = (a) => (keyed.includes(a) ? a : "Other");

    /* ---- headline numbers ---- */
    const lt = totalOf(latest);
    // Dollars, not a percentage: from small bases a percentage is noise
    // (Sep -> Oct 2026 read "+1791%").
    const change = prior
      ? `${monthName(prior)}: ${approx(prior)}${usd(totalOf(prior))}`
      : "first period";
    const all = sum(periods, totalOf);
    const units = sum(latest.rows, (r) => r.units);
    // Trend arrows come from index.html's trendTag; absent (an older page or
    // a test harness), the tiles simply go without.
    const arrow = (cur, prev, words) =>
      (typeof trendTag === "function" ? trendTag(cur, prev, usd, words) : "");
    const stats = [
      [`${approx(latest)}${usd(lt)}`, `${monthName(latest)} proceeds`, change, "",
        prior ? arrow(lt, totalOf(prior), `vs ${monthName(prior)}`) : ""],
      [`${usd(all)}`, "All periods", `${periods.length} fiscal periods since ${day(periods[0].start)} ${periods[0].start.slice(0, 4)}`],
      [String(units), `Purchases, ${monthName(latest)}`, `${usd(lt / Math.max(units, 1))} per purchase`],
      [`${((sum(latest.rows.filter((r) => r.app === apps[0]), (r) => r.usd) / lt) * 100).toFixed(0)}%`,
        `${esc(apps[0])} share`, monthName(latest)],
    ];
    // The running, unsettled total goes first: it is the only figure on this
    // tab that moves daily, and it is the question being asked by anyone
    // opening the tab mid-period. Per-day sits beside it because the open
    // window is shorter than a fiscal period, so the totals are not
    // comparable on their own.
    if (OPEN) {
      const ot = totalOf(OPEN);
      const perDay = (p, t) => t / Math.max(spanDays(p.start, p.end), 1);
      const gt = sum(gNew, (r) => r.usd);
      const openPerDay = (appleEnd ? (ot - gt) / Math.max(spanDays(OPEN.start, appleEnd), 1) : 0)
        + (playEnd ? gt / Math.max(spanDays(OPEN.start, playEnd), 1) : 0);
      stats.unshift([`${approx(OPEN)}${usd(ot)}`,
        `${range(OPEN.start, OPEN.end)}, unsettled`,
        `${usd(openPerDay)}/day vs ${usd(perDay(latest, lt))} in ${monthName(latest)}`,
        "prov",
        // Per day, since the open window is shorter than a settled period.
        arrow(openPerDay, perDay(latest, lt), `a day vs ${monthName(latest)}`)]);
    }
    let html = `<div class="totals">${stats.map(([v, l, e, c, t]) =>
      `<div class="stat${c ? " " + c : ""}"><b>${v}</b>${t || ""}<span>${l}</span><em>${e}</em></div>`).join("")}</div>`;

    /* ---- bars per period ---- */
    // The unsettled days ride along at the end, drawn dashed. Leaving them out
    // was the whole complaint: a month's earnings in hand and nothing on the
    // chart to show for it. Counted in max too, so its bar cannot overflow
    // the track on a month that outruns every settled period - which is
    // exactly what November 2026 was doing when this was added.
    const bars = [...periods, ...(OPEN ? [OPEN] : [])];
    const playOf = (p) => sum(p.rows.filter((r) => r.play), (r) => r.usd);
    const playIn = (p, k) => {
      const g = sum(p.rows.filter((r) => r.play && keyName(r.app) === k), (r) => r.usd);
      return g ? `, ${usd(g)} of it from Google Play` : "";
    };
    const max = Math.max(...bars.map(totalOf));
    html += `<div class="rv-h">Proceeds by period, App Store and Google Play</div><div class="rv-bars">`;
    for (const p of bars) {
      const t = totalOf(p);
      const byKey = {};
      for (const r of p.rows) byKey[keyName(r.app)] = (byKey[keyName(r.app)] || 0) + (r.usd || 0);
      const segs = Object.entries(byKey).sort((a, b) => b[1] - a[1]).map(([k, v]) =>
        `<i style="width:${(v / max) * 100}%;background:${k === "Other" ? COLORS[COLORS.length - 1] : colorOf(k)}"
            title="${esc(k)}: ${usd(v)}${playIn(p, k)}"></i>`).join("");
      const tip = p.open
        ? openTip
        : `${fyLabel(p)}, ${day(p.start)} – ${day(p.end)}`;
      html += `<div class="rv-bar${p.open ? " open" : ""}" title="${esc(tip)}">
        <span>${nameOf(p)}</span><div class="track">${segs}</div><b>${approx(p)}${usd(t)}</b></div>`;
    }
    // Keys for what is drawn, not all-time: an app whose first sale falls in
    // the open days maps to "Other" and would otherwise be a colour on the
    // chart with nothing in the legend to name it.
    const keys = [...new Set(bars.flatMap((p) => p.rows.map((r) => keyName(r.app))))]
      .sort((a, b) => (a === "Other") - (b === "Other") || (appTotals[b] || 0) - (appTotals[a] || 0));
    html += `<div class="rv-key">${keys.map((k) => `<span><i style="background:${
      k === "Other" ? COLORS[COLORS.length - 1] : colorOf(k)}"></i>${esc(k)}</span>`).join("")}</div></div>`;

    /* ---- app x period table ---- */
    // Settled periods, then the unsettled days, then a total that counts only
    // what Apple has actually settled - the same column set and the same rule
    // as the purchase table below. The last column is headed "Settled" rather
    // than "Total" because it deliberately excludes the open days: folding an
    // estimate into it would make the one authoritative figure on the row
    // unreliable, and there would be nothing on screen to say so.
    const shown = periods.slice(-6);
    const appCols = [...shown, ...(OPEN ? [OPEN] : [])];
    // Narrow screens keep the newest settled period, the open days and the
    // settled total. Seven columns do not fit a phone.
    const keepApp = (i) => i >= shown.length - 1;
    const acls = (p, i) => [keepApp(i) ? "" : "rv-hide-sm", p.open ? "rv-open" : ""].join(" ").trim();
    const cols = `--lg:minmax(0,1.6fr) repeat(${appCols.length + 1},minmax(0,1fr));` +
      `--sm:minmax(0,1.6fr) repeat(${appCols.filter((_, i) => keepApp(i)).length + 1},minmax(0,1fr))`;
    const appHead = (p, i) => (p.open
      ? `<span class="${acls(p, i)}" title="${openTip}">${nameOf(p)}</span>`
      : `<span class="${acls(p, i)}" title="${fyLabel(p)}, ${day(p.start)} – ${day(p.end)}">${monthName(p).slice(0, 3)} ${monthName(p).slice(-2)}</span>`);
    // Rows come from the settled ranking plus anything that has only ever sold
    // in the open days - a newly launched app would otherwise be missing from
    // this table entirely on the one day its first sale matters most.
    const appRows = [...new Set([...apps, ...(OPEN ? OPEN.rows.map((r) => r.app) : [])])];
    html += `<div class="rv-h">By app</div><div class="months">
      <div class="rv-grid head m" style="${cols}"><span>App</span>${appCols.map(appHead).join("")}
        <span title="All settled periods, the open days excluded">Settled</span></div>`;
    for (const a of appRows) {
      const cells = appCols.map((p, i) => {
        const rs = p.rows.filter((r) => r.app === a);
        const v = sum(rs, (r) => r.usd);
        return `<span class="${acls(p, i)}" title="${esc(native(rs) || "none")}">${v ? mark(rs) + usd(v) : "—"}</span>`;
      });
      html += `<div class="rv-grid m" style="${cols}"><span>${esc(a)}</span>${cells.join("")}<b>${usd(appTotals[a] || 0)}</b></div>`;
    }
    html += `<div class="rv-grid total m" style="${cols}"><span>Total</span>${appCols.map((p, i) =>
      `<span class="${acls(p, i)}">${approx(p)}${usd(totalOf(p))}</span>`).join("")}<span>${usd(all)}</span></div>`;
    if (G.length) html += `<div class="rv-grid m" style="${cols}"><span>Google Play share<small>included above</small></span>${
      appCols.map((p, i) => `<span class="${acls(p, i)}">${playOf(p)
        ? mark(p.rows.filter((r) => r.play)) + usd(playOf(p)) : "—"}</span>`).join("")}<b>${usd(sum(periods, playOf))}</b></div>`;
    html += `</div>`;

    /* ---- purchase x period table ---- */
    // Every purchase ever bought, a column per settled period, the open days
    // after them, and the settled total. Ranked by everything it has earned.
    const keyOf = (r) => `${r.app}\u0000${r.product}`;
    const buys = {};
    const entry = (r) => (buys[keyOf(r)] ||= {app: r.app, product: r.product, settled: [], open: []});
    for (const r of ALL.rows) entry(r).settled.push(r);
    for (const r of OPEN ? OPEN.rows : []) entry(r).open.push(r);
    const earned = (b) => sum(b.settled, (r) => r.usd) + sum(b.open, (r) => r.usd);
    const ranked = Object.values(buys).sort((x, y) => earned(y) - earned(x));
    const buyCols = [...shown, ...(OPEN ? [OPEN] : [])];
    // Narrow screens keep the newest settled period, the open days and the total.
    const keepSm = (i) => i >= shown.length - 1;
    const cls = (p, i) => [keepSm(i) ? "" : "rv-hide-sm", p.open ? "rv-open" : ""].join(" ").trim();
    const mcols = `--lg:minmax(0,1.9fr) repeat(${buyCols.length},minmax(0,1fr)) minmax(0,.6fr) minmax(0,1fr);` +
      `--sm:minmax(0,1.7fr) repeat(${buyCols.filter((_, i) => keepSm(i)).length},minmax(0,1fr)) minmax(0,1fr)`;
    const head = (p, i) => (p.open
      ? `<span class="${cls(p, i)}" title="${openTip}">${nameOf(p)}</span>`
      : `<span class="${cls(p, i)}" title="${fyLabel(p)}, ${day(p.start)} – ${day(p.end)}">${monthName(p).slice(0, 3)} ${monthName(p).slice(-2)}</span>`);
    html += `<div class="rv-h">By purchase</div><div class="months">
      <div class="rv-grid head m" style="${mcols}"><span>Purchase</span>${buyCols.map(head).join("")}
        <span class="rv-hide-sm" title="Settled periods">Units</span><span title="All settled periods">Settled</span></div>`;
    for (const b of ranked) {
      const units = sum(b.settled, (r) => r.units);
      const total = sum(b.settled, (r) => r.usd);
      const per = units > 0 ? ` · ${usd(total / units)} each` : "";
      const cells = buyCols.map((p, i) => {
        const rs = (p.open ? b.open : b.settled.filter((r) => p.rows.includes(r)));
        const tip = rs.length ? `${sum(rs, (r) => r.units)} sold · ${native(rs)}${shortBy(rs)}` : "none";
        return `<span class="${cls(p, i)}" title="${esc(tip)}">${rs.length ? mark(rs) + usd(sum(rs, (r) => r.usd)) : "—"}</span>`;
      });
      html += `<div class="rv-grid m" style="${mcols}">
        <span>${esc(b.product)}<small>${esc(b.app)}${per}</small></span>${cells.join("")}
        <span class="rv-hide-sm">${b.settled.length ? units : "—"}</span>
        <b title="${esc((native(b.settled) || "none") + shortBy(b.settled))}">${b.settled.length ? usd(total) : "—"}</b></div>`;
    }
    html += `<div class="rv-grid total m" style="${mcols}"><span>Total</span>${buyCols.map((p, i) =>
      `<span class="${cls(p, i)}">${approx(p)}${usd(totalOf(p))}</span>`).join("")}
      <span class="rv-hide-sm">${sum(ALL.rows, (r) => r.units)}</span><span>${usd(all)}</span></div></div>`;

    /* ---- products for one period ---- */
    html += `<div class="rv-h">Products</div>
      <div class="range" role="group" aria-label="Period"><span>Period</span>${
      views.map((p) => `<button type="button" data-label="${p.label}"
        aria-pressed="${p === pick}"${p.open ? ' title="Not settled yet"' : ""}>${nameOf(p)}</button>`).join("")}</div>`;
    const groups = {};
    for (const r of pick.rows) (groups[keyOf(r)] ||= []).push(r);
    const prods = Object.values(groups).sort((x, y) => sum(y, (r) => r.usd) - sum(x, (r) => r.usd));
    const pt = totalOf(pick);
    const pcols = "--lg:minmax(0,2fr) minmax(0,.6fr) minmax(0,1.6fr) minmax(0,.9fr);" +
      "--sm:minmax(0,2fr) minmax(0,.6fr) minmax(0,.9fr)";
    html += `<div class="months">
      <div class="rv-grid head m" style="${pcols}"><span>Product</span><span>Units</span>
        <span class="rv-hide-sm">${pick.open ? "Earned in" : "Settled in"}</span><span>USD</span></div>`;
    for (const rs of prods) {
      const v = sum(rs, (r) => r.usd);
      const foreign = rs.some(soft);
      const share = pt ? v / pt : 0;
      html += `<div class="rv-grid m" style="${pcols}">
        <span>${esc(rs[0].product)}<small>${esc(rs[0].app)} · ${(share * 100).toFixed(1)}%</small>
          <span class="rv-share" style="width:${Math.max(share, 0) * 100}%"></span></span>
        <span>${sum(rs, (r) => r.units)}</span>
        <span class="rv-hide-sm" style="font-size:12px;color:var(--soft)">${esc(native(rs) + shortBy(rs))}</span>
        <b>${foreign ? "≈" : ""}${usd(v)}</b></div>`;
    }
    const pickName = pick.open
      ? `${range(pick.start, pick.end)} · daily sales, not settled yet`
      : pick.all ? `All periods · ${day(pick.start)} ${pick.start.slice(0, 4)} – ${day(pick.end)} ${pick.end.slice(0, 4)}`
      : `${monthName(pick)} · ${fyLabel(pick)}, ${day(pick.start)} – ${day(pick.end)}`;
    html += `<div class="rv-grid total m" style="${pcols}"><span>${pickName}</span>
      <span>${sum(pick.rows, (r) => r.units)}</span>
      <span class="rv-hide-sm"></span><span>${approx(pick)}${usd(pt)}</span></div></div>`;

    html += `<div class="caveat">From Apple's financial reports: what Apple settled for each
      fiscal period, net of its commission, before tax and banking. Apple's fiscal months run
      Sunday to Saturday, so “${monthName(latest)}” is ${day(latest.start)} – ${day(latest.end)}.
      Each region settles in its own currency and Apple converts only when it pays, so amounts
      marked ≈ include foreign currency at the European Central Bank rate on the period's last
      day and will differ from the deposit by a few dollars; hover a cell for the native amounts.
      A region's sales can land a period late, because they appear only in the period Apple settles
      them. AdMob is not included.
      ${G.length ? `<br><br>Google Play sales sit in the period that contains the day of sale, after Google's fee.${
        (DATA.play || {}).through ? ` They come from its monthly report through ${day(DATA.play.through)};` : ""} later days are its daily
      sales less the ${PLAY_FEE * 100}% fee, marked ≈, until the next monthly report replaces them.` : ""} Updated ${esc((DATA.generated || "").slice(0, 10))}.${OPEN ? `
      <br><br><i>${range(OPEN.start, OPEN.end)}</i>, in italics, is not settled yet: it is read from
      daily sales reports (App Store${appleEnd ? ` through ${day(appleEnd)}` : " not in yet"}${playEnd ? `, Google Play through ${day(playEnd)}` : ""}), converted at
      each day's ECB rate, and moves into a fiscal period when Apple's next financial report closes. Treat it as an estimate.${
      OPEN.missing.length ? ` No report yet for ${OPEN.missing.map(day).join(", ")}, so it is short those days.` : ""}` : ""}</div>`;

    host.innerHTML = html;
    host.querySelectorAll(".range button").forEach((b) =>
      b.addEventListener("click", () => { PICK = b.dataset.label; render(); }));
  }

  // portfolio.json only for its exchange rates: it holds the days Google sold
  // on, which revenue.json's own table need not.
  const get = (u) => fetch(u, {cache: "no-cache"}).then((r) => (r.ok ? r.json() : Promise.reject(r.status)));
  Promise.all([get("data/revenue.json"), get("data/portfolio.json").catch(() => ({}))])
    .then(([d, port]) => {
      const fx = {...(d.fx || {})};
      for (const [k, v] of Object.entries(port.fx || {})) fx[k] = {...(fx[k] || {}), ...v};
      d.google = playRows(d.play, fx);
      DATA = d;
      render();
    })
    .catch(() => {
      host.innerHTML = `<p class="caveat">Revenue data could not be loaded.</p>`;
    });
})();
