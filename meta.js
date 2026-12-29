/* Meta Ads tab: what the Facebook and Instagram tests cost and brought in.
 *
 * Two sources, updated on different clocks, and the page says which is which:
 *   - data/meta.json: Ads Manager readings, entered by hand at each readout.
 *   - DATA (portfolio.json): Apple's downloads by country and the app's
 *     earnings, refreshed daily. This is the independent check on Meta's
 *     own install count.
 * Follows neither the range picker nor the smoothing switch: a test has its
 * own dates. Reads index.html's globals: DATA, proceedsUSD, addDays, money2, fmt.
 */
(function () {
  const host = document.getElementById("metaads");
  if (!host) return;
  const css = document.createElement("style");
  css.textContent = `
    .ma-h{font-size:15px;font-weight:700;margin:26px 2px 10px}
    .ma-h small{font-weight:400;color:var(--faint);font-size:12.5px;margin-left:6px}
    .ma-card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:16px 18px}
    .ma-card h4{margin:0 0 10px;font-size:13.5px}
    .ma-card p{margin:0;color:var(--soft);font-size:13.5px}
    .ma-two{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),1fr))}
    .ma-cols{display:flex;align-items:flex-end;gap:2px;height:170px;border-bottom:1px solid var(--line)}
    .ma-cols > div{flex:1 1 0;min-width:0;height:100%;display:flex;flex-direction:column;
      justify-content:flex-end;align-items:center;font-size:10.5px;color:var(--soft);
      font-variant-numeric:tabular-nums}
    .ma-cols i{display:block;width:100%;max-width:24px;min-height:1px;border-radius:4px 4px 0 0;background:var(--faint);opacity:.55}
    .ma-cols .on i{background:var(--s1);opacity:1}
    .ma-axis{display:flex;justify-content:space-between;color:var(--faint);font-size:11px;margin-top:5px}
    .ma-key{display:flex;flex-wrap:wrap;gap:4px 16px;font-size:12px;color:var(--soft);margin:0 0 10px}
    .ma-key i{display:inline-block;width:10px;height:10px;border-radius:2px;background:var(--s1);margin-right:5px}
    .ma-key i.off{background:var(--faint);opacity:.55}
    .ma-row{display:grid;grid-template-columns:112px minmax(0,1fr) 34px 58px;gap:8px;align-items:center;
      font-size:13px;padding:3px 0;font-variant-numeric:tabular-nums}
    .ma-row > b,.ma-row > span:last-child{text-align:right}
    .ma-row > span:last-child{color:var(--soft)}
    .ma-row .t i{display:block;height:14px;border-radius:0 4px 4px 0;background:var(--s1)}
    .ma-row.head{color:var(--faint);font-size:11px}
    .ma-row.head b{font-weight:400}
    .ma-scroll{overflow-x:auto;padding:4px 18px}
    .ma-tbl{width:100%;border-collapse:collapse;font-size:13.5px;font-variant-numeric:tabular-nums}
    .ma-tbl th,.ma-tbl td{padding:8px 6px;text-align:right;border-bottom:1px solid var(--line);font-weight:400}
    .ma-tbl thead th{font-weight:700}
    .ma-tbl th:first-child{text-align:left;color:var(--soft)}
    .ma-tbl tr:last-child > *{border-bottom:0}
    @media (max-width:640px){.ma-row{grid-template-columns:92px minmax(0,1fr) 30px 50px;font-size:12.5px}
      .ma-cols > div{font-size:9px}}`;
  document.head.appendChild(css);

  const esc = (s) => String(s).replace(/[&<>"]/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const nice = (d) => `${MON[+d.slice(5, 7) - 1]} ${+d.slice(8, 10)}`;
  const each = (spend, n) => (n ? money2(spend / n) : "—");
  const sum = (o, a, b) => Object.entries(o || {}).reduce((n, [k, v]) => (k >= a && k <= b ? n + v : n), 0);
  const list = (a, b) => { const out = []; for (let d = a; d <= b; d = addDays(d, 1)) out.push(d); return out; };
  let META = null;

  /** Downloads in the ad's country, by day. A day Apple has reported with no
   *  downloads there is a real zero. */
  function local(app, country) {
    const out = {};
    for (const [d, by] of Object.entries(app.countries || {})) out[d] = by[country] || 0;
    return out;
  }

  /** What a download earned (sales after Apple's cut, plus ads) over the
   *  eight weeks before a test, so the test's own downloads don't dilute it. */
  function worth(app, data, start) {
    const a = addDays(start, -56), b = addDays(start, -1);
    const n = sum(app.downloads, a, b);
    return n ? (sum(proceedsUSD([app], data.fx || {}).usd, a, b) + sum(app.ads, a, b)) / n : null;
  }

  /** Apple's own view: downloads above the week before, on the full ad days
   *  Apple has reported. */
  function lift(app, c) {
    const dl = local(app, c.country), last = Object.keys(dl).sort().pop();
    if (!last) return null;
    const days = (c.days || []).filter((d) => !d.partial && !d.late && d.day <= last);
    if (!days.length) return null;
    const base = sum(dl, addDays(c.start, -7), addDays(c.start, -1)) / 7;
    const got = days.reduce((n, d) => n + (dl[d.day] || 0), 0);
    return { base, avg: got / days.length, extra: got - base * days.length,
             spend: days.reduce((n, d) => n + d.spend, 0) };
  }

  function bars(title, rows, unit) {
    if (!rows || !rows.length) return "";
    const top = Math.max(1, ...rows.map((r) => r.results || 0));
    return `<div class="ma-card"><h4>${title}</h4>
      <div class="ma-row head"><span></span><span></span><b>${unit}</b><span>each</span></div>
      ${rows.map((r) => `<div class="ma-row" title="${esc(r.name)}: ${money2(r.spend)} spent">
        <span>${esc(r.name)}</span><span class="t"><i style="width:${(r.results || 0) / top * 100}%"></i></span>
        <b>${r.results || 0}</b><span>${each(r.spend, r.results)}</span></div>`).join("")}</div>`;
  }

  function draw() {
    const data = typeof DATA !== "undefined" ? DATA : null;
    if (!META || !data) return;
    const cs = [...META.campaigns].sort((a, b) => (a.start < b.start ? 1 : -1));
    const appOf = (c) => data.apps.find((a) => String(a.id) === c.app) || {};
    const T = META.targets;
    // Every running test gets its own summary; with none running, the newest.
    const heads = cs.filter((x) => x.status === "Running");
    let html = "";
    for (const c of heads.length ? heads : cs.slice(0, 1)) {
    const app = appOf(c), w = worth(app, data, c.start), cpi = c.installs ? c.spend / c.installs : null;
    const read = new Date(c.read).toLocaleString("en-US",
      { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" });

    html += `<div class="ma-h">${esc(c.name)}<small>${esc(c.status)} · ${nice(c.start)}–${nice(c.end)} · Meta numbers read ${read} CT</small></div>
      <div class="totals">
        <div class="stat"><b>${money2(c.spend)}</b><span>Spent</span><em>of a ${money2(c.budget)} cap</em></div>
        <div class="stat"><b>${fmt(c.installs)}</b><span>Installs</span><em>counted by ${esc(c.installsFrom)}</em></div>
        <div class="stat"><b>${cpi == null ? "—" : money2(cpi)}</b><span>Cost per install</span>
          <em>spend more under ${money2(T.scaleUnder)}, stop over ${money2(T.stopOver)}</em></div>
        <div class="stat"><b>${w == null ? "—" : money2(w)}</b><span>Earned per download</span>
          <em>all players, 8 weeks before the test</em></div>
      </div>`;
    if (cpi != null && w != null) html += `<div class="ma-card"><p>${cpi < w
      ? `An install costs <b>${money2(w - cpi)} less</b> than a download has been earning. It pays back only if these players spend like earlier ones, which isn't known yet.`
      : `An install costs <b>${money2(cpi - w)} more</b> than a download has been earning, so at this price the ads lose money.`}</p></div>`;

    // Apple's daily downloads, with ad days marked.
    const same = cs.filter((x) => x.app === c.app && x.country === c.country);
    const dl = local(app, c.country), last = Object.keys(dl).sort().pop();
    if (last) {
      const from = addDays(same[same.length - 1].start, -7);
      const on = new Set(same.flatMap((x) => list(x.start, x.stopped || x.end)));
      const days = list(from, last), top = Math.max(1, ...days.map((d) => dl[d] || 0));
      html += `<div class="ma-h">Did downloads go up?<small>${esc(c.country)} downloads per day from Apple, updated daily</small></div>
        <div class="ma-card"><div class="ma-key"><span><i></i>Ads running</span><span><i class="off"></i>No ads</span></div>
        <div class="ma-cols" role="img" aria-label="${esc(c.country)} downloads per day, ${nice(from)} to ${nice(last)}">${
          days.map((d) => `<div class="${on.has(d) ? "on" : ""}" title="${nice(d)}: ${dl[d] || 0} downloads">${dl[d] || 0}<i style="height:${(dl[d] || 0) / top * 86}%"></i></div>`).join("")
        }</div><div class="ma-axis"><span>${nice(from)}</span><span>${nice(last)}</span></div></div>`;
    }
    }

    // Side by side.
    const L = cs.map((x) => lift(appOf(x), x));
    const line = (label, f) => `<tr><th scope="row">${label}</th>${cs.map((x, i) => `<td>${f(x, L[i])}</td>`).join("")}</tr>`;
    html += `<div class="ma-h">Tests compared</div><div class="ma-card ma-scroll"><table class="ma-tbl">
      <thead><tr><th></th>${cs.map((x) => `<th scope="col">${esc(x.name)}</th>`).join("")}</tr></thead><tbody>
      ${line("Dates", (x) => `${nice(x.start)}–${nice(x.end)}`)}
      ${line("Meta was asked for", (x) => esc(x.goal))}
      ${line("Spent", (x) => money2(x.spend))}
      ${line("Times shown", (x) => (x.impressions == null ? "—" : fmt(x.impressions)))}
      ${line("Link clicks", (x) => (x.clicks == null ? "—" : fmt(x.clicks)))}
      ${line("Clicks per 100 views", (x) => (x.impressions ? (x.clicks / x.impressions * 100).toFixed(1) : "—"))}
      ${line("Cost per click", (x) => each(x.spend, x.clicks))}
      ${line("Installs", (x) => fmt(x.installs))}
      ${line("Cost per install", (x) => `<b>${each(x.spend, x.installs)}</b>`)}
      ${line("Downloads per day, week before", (x, l) => (l ? l.base.toFixed(1) : "—"))}
      ${line("Downloads per day, with ads", (x, l) => (l ? l.avg.toFixed(1) : "—"))}
      ${line("Cost per extra download", (x, l) => (l && l.extra > 0 ? money2(l.spend / l.extra) : "—"))}
      </tbody></table></div>
      <div class="caveat">The two install counts come from different places: ${cs.map((x) => `${esc(x.name)} from ${esc(x.installsFrom)}`).join("; ")}.
        The last three rows use Apple's downloads in each ad's country on full ad days. Apple counts days in UTC, and anything else that moved downloads is included, so treat them as an estimate.</div>`;

    for (const x of cs) {
      const unit = x.goal;
      html += `<div class="ma-h">${esc(x.name)}: who and where<small>${esc(unit)} and cost of each</small></div>
        <div class="ma-two">
        ${bars("By day", (x.days || []).map((d) => ({ name: nice(d.day) + (d.partial ? " so far" : ""), spend: d.spend, results: d[unit] })), unit)}
        ${bars("By platform", x.platform, unit)}
        ${bars("By age", x.age, unit)}
        ${bars("By gender", x.gender, unit)}</div>`;
    }
    html += `<div class="caveat">Meta's numbers are entered by hand each time the ads are checked, so they stand still between checks. Meta can report installs a day or more late, which makes the newest day look expensive. Small groups swing a lot on one or two installs.</div>`;
    host.innerHTML = html;
  }

  window.renderMetaAds = draw;
  fetch("data/meta.json", { cache: "no-cache" })
    .then((r) => { if (!r.ok) throw new Error("no Meta ads data file"); return r.json(); })
    .then((m) => { META = m; draw(); })
    .catch((e) => { host.innerHTML = `<p class="caveat">Meta ads data could not be loaded. ${esc(e.message)}</p>`; });
})();
