/* Google Play money earned but not paid out yet, sale by sale, on the
 * Payments tab. Rebuilt from the daily data; nothing here needs typing in.
 *   - data/revenue.json play.products: Google's monthly report, already net.
 *   - data/revenue.json play.recentGross: its daily sales report, shown less
 *     the 15% fee (scripts/play.py FEE) at the ECB rate, so marked as estimates.
 *   - data/portfolio.json: rates, and which days a deposit has settled.
 *   - data/play_ledger.json: Google's own balance, read by hand now and then
 *     as a check on the estimate. Optional.
 * Reads index.html's money2.
 */
(function () {
  const host = document.getElementById("playledger");
  if (!host) return;
  const FEE = 0.15;
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const nice = (d) => `${MON[+d.slice(5, 7) - 1]} ${+d.slice(8, 10)}`;
  const price = (n, cur) => new Intl.NumberFormat("en-US", { style: "currency", currency: cur }).format(n);
  const css = document.createElement("style");
  css.textContent = `
    .pl-scroll{overflow-x:auto}
    .pl-tbl{width:100%;border-collapse:collapse;font-size:13.5px;font-variant-numeric:tabular-nums}
    .pl-tbl th,.pl-tbl td{padding:8px 6px;text-align:right;border-bottom:1px solid var(--line);font-weight:400;white-space:nowrap}
    .pl-tbl thead th{font-weight:700}
    .pl-tbl th:first-child,.pl-tbl td:first-child,.pl-tbl th:nth-child(2),.pl-tbl td:nth-child(2){text-align:left}
    .pl-tbl td:first-child{color:var(--soft)}
    .pl-tbl td:nth-child(2){white-space:normal}
    .pl-tbl td small{display:block;color:var(--faint);font-size:11.5px}
    .pl-tbl tfoot td{border-bottom:0;font-weight:700}
    .pl-tbl tfoot td:last-child{text-align:right}
    .pl-tbl tfoot td:first-child{color:inherit}`;
  document.head.appendChild(css);

  function draw(data, rev, led) {
    const play = rev?.play;
    if (!data || !play) return;
    const paid = (data.deposits || []).filter((d) => d.payer === "play" && d.coversThrough)
      .map((d) => d.coversThrough).sort().pop() || "";
    const filed = play.through || "", rows = [];
    const add = (list, est) => {
      for (const p of list || [])
        for (const [cur, days] of Object.entries(p.currency || {}))
          for (const [d, n] of Object.entries(days)) {
            if (d <= paid || !n || (est && d <= filed)) continue;
            const rate = cur === "USD" ? 1 : (data.fx?.[d] || {})[cur];
            rows.push({ d, est, app: p.app, what: p.title.replace(/\s*\(.*\)$/, "") || p.sku,
              gross: est ? price(n, cur) : "—",
              net: rate === undefined ? null : n * rate * (est ? 1 - FEE : 1) });
          }
    };
    add(play.products, false);
    add(play.recentGross?.products, true);
    if (!rows.length) { host.innerHTML = ""; return; }
    rows.sort((a, b) => (a.d < b.d ? 1 : a.d > b.d ? -1 : 0));
    const sum = rows.reduce((n, r) => n + (r.net || 0), 0), anyEst = rows.some((r) => r.est);
    const through = [play.recentGross?.through || "", filed].sort().pop();
    const check = led && led.asOf > paid && led.asOf > filed ? led : null;
    host.innerHTML = `<div class="section">Google Play, not paid out yet</div>
      <div class="card"><div class="pl-scroll"><table class="pl-tbl">
        <thead><tr><th>Date</th><th>Sale</th><th>Customer paid</th><th>You earn</th></tr></thead>
        <tbody>${rows.map((r) => `<tr><td>${nice(r.d)}</td><td>${esc(r.what)}<small>${esc(r.app)}</small></td>
          <td>${r.gross}</td><td>${r.net === null ? "—" : (r.est ? "&asymp;" : "") + money2(r.net)}</td></tr>`).join("")}</tbody>
        <tfoot><tr><td colspan="3">Total through ${nice(through)}</td><td>${anyEst ? "&asymp;" : ""}${money2(sum)}</td></tr></tfoot>
      </table></div></div>
      <div class="caveat">${anyEst ? `&asymp; is the sale converted to dollars at the European Central Bank's rate, less
        Google's 15% fee, until Google's monthly report replaces it. ` : ""}${check
        ? `Google's own balance on ${nice(check.asOf)} was <b>${money2(check.balance)}</b>. ` : ""}Google pays
        around the 15th for the month before. Updated daily.</div>`;
  }

  const get = (u) => fetch(u, { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  Promise.all(["portfolio", "revenue", "play_ledger"].map((f) => get(`data/${f}.json`)))
    .then(([d, r, l]) => draw(d, r, l));
})();
