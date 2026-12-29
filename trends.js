/* Trends tab: stock-market style charts of the portfolio's daily series.
 *
 * Every daily chart plots a moving average, not the raw day: one day's
 * installs or sales jump around too much to read a direction from. The line
 * is green where the trend is good and red where it is bad; for most metrics
 * that is rising vs falling, and for the ones where up is bad (deletions,
 * uninstalls, crashes) the colours flip while the arrow still says which way
 * the number went. A dashed rule marks the starting value, the
 * "previous close".
 *
 * Rates (conversion, retention, fill rate...) are ratios of moving SUMS, not
 * averages of daily ratios: a day with 2 impressions and 1 download is not
 * a 50% day worth the same as a day with 1,000 impressions.
 *
 * Apple and Google series stay on separate charts (different metrics and a
 * different reporting lag), and AdMob is never added to App Store proceeds.
 *
 * Data: data/portfolio.json via index.html's DATA; data/subs.json and
 * data/paid.json (hand-kept ad spend ledger) fetched here. Reads index.html's
 * globals: combined, proceedsUSD, rangeSpan, addDays, money2, fmt, DATA_START.
 */
(function () {
  const DAY = 864e5;
  const SMOOTH_KEY = "portfolio.trendSmooth";
  const SMOOTHS = [7, 30];
  const iso = (t) => new Date(t).toISOString().slice(0, 10);
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const nice = (d) => (d.length === 7 ? `${MON[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}`
                                      : `${MON[+d.slice(5, 7) - 1]} ${+d.slice(8)}`);
  const firstKey = (s) => Object.keys(s || {}).sort()[0] || null;
  const lastKey = (s) => Object.keys(s || {}).sort().pop() || null;
  const later = (a, b) => (!a ? b : !b ? a : a > b ? a : b);
  const earlier = (a, b) => (!a ? b : !b ? a : a < b ? a : b);

  // Formatters. `count` keeps one decimal below 10 so a 1.4/day app does
  // not read as 1; `pct` takes a fraction; `pts` prints a change in a rate.
  const count = (n) => (Math.abs(n) >= 10 ? fmt(Math.round(n)) : n.toFixed(1));
  const cash = (n) => (Math.abs(n) >= 1000 ? "$" + fmt(Math.round(n)) : money2(n));
  const pct = (n) => (n * 100).toFixed(1) + "%";
  const pts = (n) => (n * 100).toFixed(1) + " pts";
  const mins = (n) => n.toFixed(1) + " min";
  const stars = (n) => n.toFixed(2) + "★";

  let EXTRA = { subs: null, paid: null, loaded: false };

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

  /* ---- series builders -------------------------------------------------- */

  /** Trailing average for every day in [from, to]. Days before `floor` (the
   *  first day this series has data for) are left out of the divisor rather
   *  than counted as zeros. */
  function movingAvg(series, from, to, floor, win = smoothing()) {
    if (!from || !to || from > to) return [];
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

  /** num/den over the same trailing window, for rates. Days with no
   *  denominator in the window are skipped rather than drawn as zero. */
  function movingRatio(num, den, from, to, floor, scale = 1, win = smoothing()) {
    if (!from || !to || from > to) return [];
    const keys = dayList(addDays(from, -(win - 1)), to);
    const out = [];
    for (let i = win - 1; i < keys.length; i++) {
      let a = 0, b = 0;
      for (let j = i - win + 1; j <= i; j++) {
        const k = keys[j];
        if (floor && k < floor) continue;
        a += num[k] || 0; b += den[k] || 0;
      }
      if (b > 0) out.push({ day: keys[i], v: (a / b) * scale });
    }
    return out;
  }

  const sumApps = (apps, pick) => combined(apps, pick);

  /* ---- the chart -------------------------------------------------------- */

  const W = 1000, H = 220;
  let CHARTS = [];

  function changeText(a, b, show, minBase, showDelta) {
    const d = b - a;
    const sd = showDelta || show;
    const flat = Math.abs(d) < 1e-9 || sd(Math.abs(d)) === sd(0);
    const dir = flat ? "flat" : d > 0 ? "up" : "down";
    const arrow = { up: "▲", down: "▼", flat: "▬" }[dir];
    if (flat) return { dir, text: `${arrow} no change` };
    const p = a >= minBase && a > 0 ? ` (${d >= 0 ? "+" : "−"}${Math.abs(d / a * 100).toFixed(1)}%)` : "";
    return { dir, text: `${arrow} ${d >= 0 ? "+" : "−"}${sd(Math.abs(d))}${p}` };
  }
  // Colour by whether the move is good: flips for metrics where up is bad.
  const tone = (dir, invert) => (dir === "flat" ? "flat" : invert ? (dir === "up" ? "down" : "up") : dir);

  function scale(points, base) {
    const vs = points.map((p) => p.v).concat(base);
    let lo = Math.min(...vs), hi = Math.max(...vs);
    if (hi - lo < 1e-9) { hi += Math.abs(hi) * 0.1 || 1; lo -= Math.abs(lo) * 0.1 || 0; }
    const pad = (hi - lo) * 0.08;
    lo = lo >= 0 ? Math.max(0, lo - pad) : lo - pad; hi += pad;
    return { lo, hi, x: (i) => (points.length < 2 ? W / 2 : (i / (points.length - 1)) * W),
             y: (v) => H - ((v - lo) / (hi - lo)) * H };
  }

  function area(points, sc, cls) {
    const p = points.map((q, i) => `${sc.x(i).toFixed(1)},${sc.y(q.v).toFixed(1)}`);
    const base = sc.y(Math.max(sc.lo, 0)).toFixed(1);
    return `<polygon class="tfill ${cls}" points="0,${base} ${p.join(" ")} ${W},${base}"/>`;
  }

  function segments(points, sc, invert) {
    let html = "", dir = null, run = [];
    const flush = () => {
      if (run.length < 2) return;
      const p = run.map((i) => `${sc.x(i).toFixed(1)},${sc.y(points[i].v).toFixed(1)}`);
      html += `<polyline class="tline ${tone(dir, invert) === "down" ? "down" : "up"}" points="${p.join(" ")}"/>`;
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

  /** One stock-style card. `points` = [{day, v, raw?}], already smoothed. */
  function chart({ title, note, points, show, per = "", minBase = 1, invert = false,
                   showDelta, smoothed = true, rawShow }) {
    if (!points || points.length < 2) return "";
    const first = points[0].v, last = points[points.length - 1].v;
    const ch = changeText(first, last, show, minBase, showDelta);
    const t = tone(ch.dir, invert);
    const sc = scale(points, first);
    const id = CHARTS.length;
    CHARTS.push({ pts: points, show, sc, per, rawShow: rawShow || show, smoothed });
    const ticks = [sc.hi, (sc.hi + sc.lo) / 2, sc.lo];
    const hi = points.reduce((m, p) => (p.v > m.v ? p : m), points[0]);
    const lo = points.reduce((m, p) => (p.v < m.v ? p : m), points[0]);
    return `
      <div class="card tcard">
        <div class="thead">
          <div>
            <div class="name">${esc(title)}</div>
            <div class="meta">${note}${smoothed ? ` · ${smoothing()}-day ${points[0].raw === undefined ? "window" : "average"}` : ""}</div>
          </div>
          <div class="tquote">
            <b>${show(last)}<small>${per}</small></b>
            <span class="tchg ${t}">${ch.text} <small>since ${nice(points[0].day)}</small></span>
          </div>
        </div>
        <div class="tplot">
          <div class="yaxis">${ticks.map((v) =>
            `<span style="top:${(sc.y(v) / H * 100).toFixed(2)}%">${show(v)}</span>`).join("")}</div>
          <div class="tcanvas" data-chart="${id}">
            <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
              ${ticks.map((v) => `<line class="tgrid" x1="0" x2="${W}" y1="${sc.y(v).toFixed(1)}" y2="${sc.y(v).toFixed(1)}"/>`).join("")}
              <line class="tbase" x1="0" x2="${W}" y1="${sc.y(first).toFixed(1)}" y2="${sc.y(first).toFixed(1)}"/>
              ${area(points, sc, t === "down" ? "down" : "up")}
              ${segments(points, sc, invert)}
            </svg>
            <div class="tdot ${t}" style="left:100%;top:${(sc.y(last) / H * 100).toFixed(2)}%"></div>
            <div class="thair" hidden><i></i><b></b><div class="ttip"></div></div>
          </div>
        </div>
        <div class="axis"><span>${nice(points[0].day)}</span><span>${nice(points[points.length - 1].day)}</span></div>
        <div class="tstats">
          <span>High <b>${show(hi.v)}</b> ${nice(hi.day)}</span>
          <span>Low <b>${show(lo.v)}</b> ${nice(lo.day)}</span>
          <span>Open <b>${show(first)}</b></span>
          <span>Last <b>${show(last)}</b></span>
        </div>
      </div>`;
  }

  /** Where a section's data has not arrived yet, say so instead of vanishing. */
  const waiting = (title, why) => `
      <div class="card tcard twait"><div class="name">${esc(title)}</div>
        <div class="meta">${why}</div></div>`;

  /* ---- watchlists ------------------------------------------------------- */

  function spark(p, cls) {
    const w = 120, h = 32;
    const vs = p.map((q) => q.v);
    const lo = Math.min(...vs), hi = Math.max(...vs), span = hi - lo || 1;
    const line = p.map((q, i) =>
      `${(i / (p.length - 1) * w).toFixed(1)},${(h - 2 - (q.v - lo) / span * (h - 4)).toFixed(1)}`).join(" ");
    return `<svg class="tspark ${cls}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">
      <polyline points="${line}"/></svg>`;
  }

  /** rows: [{name, points}] */
  function watchlist(title, rows, show, { minBase = 1, per = "", invert = false, showDelta, limit = 99 } = {}) {
    const built = rows.filter((r) => r.points && r.points.length >= 2).map((r) => {
      const a = r.points[0].v, b = r.points[r.points.length - 1].v;
      const ch = changeText(a, b, show, minBase, showDelta);
      return { ...r, a, b, ch, t: tone(ch.dir, invert) };
    }).filter((r) => r.a > 0 || r.b > 0)
      .sort((x, y) => y.b - x.b).slice(0, limit);
    if (!built.length) return "";
    return `
      <div class="tsub">${esc(title)}</div>
      <div class="twatch">
        <div class="trow thead2"><span>Name</span><span>Trend</span><span>Now${per}</span><span>Change</span></div>
        ${built.map((r) => `
          <div class="trow">
            <span class="tname">${esc(r.name)}</span>
            <span>${spark(r.points, r.t)}</span>
            <span class="tnum">${show(r.b)}</span>
            <span class="tnum tchg ${r.t}">${r.ch.text}</span>
          </div>`).join("")}
      </div>`;
  }

  /* ---- sections --------------------------------------------------------- */

  function sections(data, from, to) {
    const apps = data.apps || [];
    const win = smoothing();
    const S = [];
    const add = (id, title, body) => { if (body.trim()) S.push({ id, title, body }); };

    /* Growth */
    const store = sumApps(apps, (a) => a.downloads);
    const play = sumApps(apps, (a) => (a.android || {}).installs);
    const playFrom = later(from, firstKey(play)), playTo = lastKey(play);
    const units = sumApps(apps, (a) => a.iapUnits);
    add("growth", "Growth",
      chart({ title: "App Store installs", note: "First-time downloads, all apps",
        points: movingAvg(store, from, to, DATA_START), show: count, per: "/day", minBase: 5 })
      + (playTo ? chart({ title: "Google Play installs",
          note: `All apps · Google reports ~a week late, through ${nice(playTo)}`,
          points: movingAvg(play, playFrom, playTo, firstKey(play)), show: count, per: "/day", minBase: 5 }) : "")
      + chart({ title: "Purchases", note: "In-app purchases and subscriptions, App Store",
        points: movingAvg(units, from, earlier(to, data.salesThrough), DATA_START), show: count, per: "/day" }));

    /* App Store funnel */
    const U = (k) => sumApps(apps, (a) => (a.usage || {})[k]);
    const imp = U("impressions"), views = U("pageViews");
    const uFloor = firstKey(imp), uTo = lastKey(imp);
    const uFrom = later(from, uFloor);
    if (uTo) {
      // Downloads from apps that report impressions, so the rate's two
      // halves cover the same apps.
      const withUsage = apps.filter((a) => Object.keys((a.usage || {}).impressions || {}).length);
      const dl = sumApps(withUsage, (a) => a.downloads);
      add("funnel", "App Store funnel",
        chart({ title: "Impressions", note: "Times an app appeared in search, browse or a referral (unique devices)",
          points: movingAvg(imp, uFrom, uTo, uFloor), show: count, per: "/day", minBase: 50 })
        + chart({ title: "Product page views", note: "Unique devices that opened a product page",
          points: movingAvg(views, uFrom, uTo, uFloor), show: count, per: "/day", minBase: 10 })
        + chart({ title: "Conversion rate", note: "First-time downloads ÷ impressions, all apps",
          points: movingRatio(dl, imp, uFrom, uTo, uFloor), show: pct, showDelta: pts, minBase: Infinity })
        + chart({ title: "Page-view rate", note: "Product page views ÷ impressions (did the icon and name earn a tap)",
          points: movingRatio(views, imp, uFrom, uTo, uFloor), show: pct, showDelta: pts, minBase: Infinity }));
    } else {
      add("funnel", "App Store funnel", waiting("Impressions, page views, conversion rate",
        "Collected from Apple's analytics reports starting with the next refresh; about five weeks of history arrive on the first run."));
    }

    /* Engagement & retention */
    const active = U("activeDevices"), sess = U("sessions"), secs = U("sessionSeconds");
    // Installs and deletions only from the apps that also report sessions, so
    // retention and deletion rate compare like with like: an app with
    // installs but no session report would otherwise read as 0% retained.
    const sessApps = apps.filter((a) => Object.keys((a.usage || {}).activeDevices || {}).length);
    const US = (k) => sumApps(sessApps, (a) => (a.usage || {})[k]);
    const inst = US("installs"), dels = US("deletions");
    const eFloor = firstKey(active), eTo = lastKey(active);
    if (eTo) {
      const eFrom = later(from, eFloor);
      // Apple publishes session and install/deletion reports only for apps
      // with enough analytics-sharing users, so these charts cover a subset.
      // Name it, or a single app's figures read as the portfolio's.
      const short = (n) => n.split(":")[0];
      const covered = apps.filter((a) => Object.keys((a.usage || {}).activeDevices || {}).length).map((a) => short(a.name));
      const who = ` · ${covered.length === 1 ? `${covered[0]} only` : covered.join(", ")}: Apple reports usage only for apps with enough analytics-sharing users`;
      // Retention for install day X = devices active on X+age ÷ installs on X.
      const cohort = (age) => {
        const r = US(`r${age}`), num = {}, den = {};
        const lastInstall = addDays(eTo, -age);
        for (const [x, n] of Object.entries(inst)) {
          if (x > lastInstall) continue;
          den[x] = n; num[x] = r[addDays(x, age)] || 0;
        }
        return movingRatio(num, den, eFrom, earlier(lastInstall, eTo), eFloor);
      };
      add("engagement", "Engagement & retention",
        chart({ title: "Active devices", note: "Devices that opened the app, per day (iOS)" + who,
          points: movingAvg(active, eFrom, eTo, eFloor), show: count, per: "/day", minBase: 5 })
        + chart({ title: "Sessions per active device", note: "How often a player comes back in a day" + who,
          points: movingRatio(sess, active, eFrom, eTo, eFloor), show: (n) => n.toFixed(2), minBase: 0.5 })
        + chart({ title: "Average session length", note: "Total session time ÷ sessions" + who,
          points: movingRatio(secs, sess, eFrom, eTo, eFloor, 1 / 60), show: mins, minBase: 0.5 })
        + chart({ title: "Day-1 retention", note: "Share of new installs active the next day, by install day. Only analytics-sharing users count as active, so it reads lower than App Analytics: watch the direction" + who,
          points: cohort(1), show: pct, showDelta: pts, minBase: Infinity })
        + chart({ title: "Day-7 retention", note: "Share of new installs active 7 days later, by install day. Same caveat as day 1" + who,
          points: cohort(7), show: pct, showDelta: pts, minBase: Infinity })
        + chart({ title: "Deletion rate", note: "App deletions ÷ new installs (first-time + redownloads; updates excluded). Lower is better" + who,
          points: movingRatio(dels, inst, eFrom, eTo, eFloor), show: pct, showDelta: pts, minBase: Infinity, invert: true }));
    } else {
      add("engagement", "Engagement & retention", waiting("Active devices, sessions, retention, deletions",
        "Collected from Apple's analytics reports starting with the next refresh."));
    }

    /* Google Play health */
    if (playTo) {
      const P = (k) => sumApps(apps, (a) => (a.android || {})[k]);
      const unin = P("uninstalls"), act = P("active"), crash = P("crashes"), anr = P("anrs");
      const net = {};
      for (const d of new Set([...Object.keys(play), ...Object.keys(unin)])) net[d] = (play[d] || 0) - (unin[d] || 0);
      const hasUnin = Object.keys(unin).length, hasCrash = Object.keys(crash).length;
      const pFloor = firstKey(play);
      add("android", "Google Play health",
        chart({ title: "Installed base", note: "Active Android installs, all apps (Google's count)",
          points: movingAvg(act, playFrom, playTo, pFloor, 1), show: count, smoothed: false, minBase: 10 })
        + (hasUnin ? chart({ title: "Uninstalls", note: "People who uninstalled, all apps. Lower is better",
            points: movingAvg(unin, playFrom, playTo, pFloor), show: count, per: "/day", invert: true })
          + chart({ title: "Net installs", note: "Installs minus uninstalls",
            points: movingAvg(net, playFrom, playTo, pFloor), show: count, per: "/day" })
          : waiting("Uninstalls and net installs", "Read from Google's install reports starting with the next refresh."))
        + (hasCrash ? chart({ title: "Crashes per 1,000 installs", note: "Daily crashes ÷ installed base. Lower is better",
            points: movingRatio(crash, act, playFrom, lastKey(crash) || playTo, pFloor, 1000), show: (n) => n.toFixed(2), invert: true, minBase: Infinity })
          + chart({ title: "Freezes (ANRs) per 1,000 installs", note: "App-not-responding events ÷ installed base. Lower is better",
            points: movingRatio(anr, act, playFrom, lastKey(anr) || playTo, pFloor, 1000), show: (n) => n.toFixed(2), invert: true, minBase: Infinity })
          : waiting("Crashes and freezes", "Read from Google's crash reports starting with the next refresh. Apple publishes no crash data for these apps.")));
    }

    /* Money */
    const earned = proceedsUSD(apps, data.fx).usd;
    const playMoney = proceedsUSD(apps.map((a) => ({ revenue: (a.android || {}).revenue })), data.fx).usd;
    const ads = data.admob || {};
    add("money", "Money",
      chart({ title: "App Store earnings", note: "Proceeds after Apple's cut, USD",
        points: movingAvg(earned, from, earlier(to, data.salesThrough), DATA_START), show: cash, per: "/day" })
      + chart({ title: "Average sale", note: "App Store earnings ÷ purchases (bundles and price changes show here)",
        points: movingRatio(earned, units, from, earlier(to, data.salesThrough), DATA_START), show: cash, minBase: 1 })
      // Always a 30-day window, ending where Google's money data ends.
      + (Object.keys(playMoney).length ? chart({ title: "Google Play earnings",
          note: `After Google's fee, USD · 30-day average${
            (data.play || {}).moneyThrough ? `, through ${nice((data.play || {}).moneyThrough)}` : ""}${
            (data.play || {}).recent ? ` · estimated since ${nice(data.play.revenueThrough)}` : ""}`,
          points: movingAvg(playMoney, later(from, firstKey(playMoney)),
            earlier(to, (data.play || {}).moneyThrough || lastKey(playMoney)), firstKey(playMoney), 30),
          show: cash, per: "/day", smoothed: false }) : "")
      + (Object.keys(ads).length ? chart({ title: "Ad income", note: "AdMob estimate, all apps, kept apart from App Store",
          points: movingAvg(ads, later(from, firstKey(ads)), lastKey(ads), firstKey(ads)), show: cash, per: "/day" }) : ""));

    /* Ad performance */
    const stat = (k) => sumApps(apps, (a) => {
      const o = {}; for (const [d, v] of Object.entries(a.adStats || {})) o[d] = v[k] || 0; return o; });
    const req = stat("req"), matched = stat("matched"), aimp = stat("imp");
    if (Object.keys(aimp).length) {
      const aFloor = firstKey(aimp), aTo = lastKey(aimp), aFrom = later(from, aFloor);
      const adEarn = sumApps(apps.filter((a) => Object.keys(a.adStats || {}).length), (a) => a.ads);
      add("ads", "Ad performance",
        chart({ title: "Ad impressions", note: "Ads shown, all linked apps",
          points: movingAvg(aimp, aFrom, aTo, aFloor), show: count, per: "/day", minBase: 10 })
        + chart({ title: "Fill rate", note: "Ad requests AdMob filled",
          points: movingRatio(matched, req, aFrom, aTo, aFloor), show: pct, showDelta: pts, minBase: Infinity })
        + chart({ title: "Earnings per 1,000 impressions", note: "eCPM: ad income ÷ impressions × 1,000",
          points: movingRatio(adEarn, aimp, aFrom, aTo, aFloor, 1000), show: cash }));
    } else {
      add("ads", "Ad performance", waiting("Ad impressions, fill rate, eCPM",
        "Read from AdMob starting with the next refresh (120 days of history on the first run)."));
    }

    /* Paid acquisition */
    const paid = (EXTRA.paid || {}).campaigns || [];
    if (paid.length) {
      const spend = {};
      for (const c of paid) {
        const ds = dayList(c.start, c.end);
        for (const d of ds) spend[d] = (spend[d] || 0) + c.spend / ds.length;
      }
      const names = Object.fromEntries(apps.map((a) => [a.id, a.name]));
      const rows = [...paid].sort((a, b) => (a.end < b.end ? 1 : -1)).map((c) => `
        <div class="trow tpaid">
          <span class="tname" title="${esc(c.note || "")}">${esc(c.name)}<small>${esc(names[c.app] || c.app)} · ${esc(c.channel)}</small></span>
          <span class="tnum">${nice(c.start)}–${nice(c.end)}</span>
          <span class="tnum">${money2(c.spend)}</span>
          <span class="tnum">${c.installs == null ? "—" : fmt(c.installs)}</span>
          <span class="tnum ${c.installs ? (c.spend / c.installs <= 2 ? "tchg up" : "tchg down") : ""}">${
            c.installs ? money2(c.spend / c.installs) : c.installs === 0 ? "no installs" : "unknown"}</span>
        </div>`).join("");
      const total = paid.reduce((n, c) => n + c.spend, 0);
      const inst = paid.reduce((n, c) => n + (c.installs || 0), 0);
      add("paid", "Paid acquisition",
        chart({ title: "Ad spend", note: `Apple Search Ads + Meta, from the hand-kept ledger (data/paid.json) · $${total.toFixed(2)} total, ${inst} attributed installs`,
          points: movingAvg(spend, later(from, firstKey(spend)), later(lastKey(spend), to), firstKey(spend)), show: cash, per: "/day" })
        + `<div class="twatch">
            <div class="trow tpaid thead2"><span>Campaign</span><span>Dates</span><span>Spend</span><span>Installs</span><span>Cost per install</span></div>
            ${rows}</div>`);
    }

    /* Ratings & reviews */
    const ratingDays = new Set();
    for (const a of apps) for (const d of Object.keys(a.storeRatingHistory || {})) ratingDays.add(d);
    const rd = [...ratingDays].sort().filter((d) => d >= from && d <= to);
    if (rd.length >= 2) {
      const avgPts = rd.map((d) => {
        let s = 0, c = 0;
        for (const a of apps) { const h = (a.storeRatingHistory || {})[d]; if (h && h.count) { s += h.avg * h.count; c += h.count; } }
        return c ? { day: d, v: s / c } : null;
      }).filter(Boolean);
      // New ratings per day: each app's count change, summed.
      const fresh = {};
      for (const a of apps) {
        const h = a.storeRatingHistory || {}, ks = Object.keys(h).sort();
        for (let i = 1; i < ks.length; i++) {
          const d = (h[ks[i]].count || 0) - (h[ks[i - 1]].count || 0);
          if (d > 0) fresh[ks[i]] = (fresh[ks[i]] || 0) + d;
        }
      }
      const revN = {}, revStars = {};
      for (const a of apps) for (const r of a.reviews || []) {
        if (!r.date) continue;
        revN[r.date] = (revN[r.date] || 0) + 1; revStars[r.date] = (revStars[r.date] || 0) + (r.rating || 0);
      }
      const rFloor = rd[0];
      add("ratings", "Ratings & reviews",
        chart({ title: "Store rating", note: "All star ratings, all apps, weighted by count (daily snapshots)",
          points: avgPts, show: stars, smoothed: false, showDelta: (n) => n.toFixed(2), minBase: Infinity })
        + chart({ title: "New ratings", note: "Star ratings added, all apps",
          points: movingAvg(fresh, later(from, rFloor), to, rFloor), show: count, per: "/day" })
        + chart({ title: "Written reviews", note: "Reviews posted, all apps (the most recent Apple returns)",
          points: movingAvg(revN, from, to, DATA_START, Math.max(win, 30)), show: count, per: "/day" }));
    }

    /* Subscriptions */
    const months = ((EXTRA.subs || {}).play || {}).months || {};
    const mk = Object.keys(months).sort();
    if (mk.length >= 2) {
      add("subs", "Subscriptions",
        chart({ title: "Google Play paying subscribers", note: "Charges per month (Apple serves no subscriber report for this account)",
          points: mk.map((m) => ({ day: m, v: Object.values(months[m]).reduce((n, s) => n + (s.charges || 0), 0) })),
          show: count, smoothed: false }));
    }

    /* Watchlists */
    const appRows = (pick, opts = {}) => apps.map((a) => ({ name: a.name,
      points: movingAvg(pick(a) || {}, opts.from || from, opts.to || to, opts.floor || DATA_START) }));
    const cty = {};
    for (const a of apps) for (const [d, by] of Object.entries(a.countries || {}))
      for (const [c, n] of Object.entries(by)) (cty[c] = cty[c] || {})[d] = (cty[c][d] || 0) + n;
    let regionName = (c) => c;
    try { const dn = new Intl.DisplayNames(["en"], { type: "region" }); regionName = (c) => dn.of(c) || c; } catch { /* old browser */ }
    const convRows = apps.filter((a) => Object.keys((a.usage || {}).impressions || {}).length).map((a) => ({
      name: a.name, points: movingRatio(a.downloads || {}, a.usage.impressions, uFrom, uTo, uFloor) }));
    add("watch", "Watchlists",
      watchlist("Installs by app", appRows((a) => a.downloads), count, { minBase: 5, per: "/day" })
      + watchlist("Conversion rate by app", convRows, pct, { minBase: Infinity, showDelta: pts })
      + watchlist("Earnings by app", appRows((a) => proceedsUSD([a], data.fx).usd), cash, { per: "/day" })
      + watchlist("Ad income by app", appRows((a) => a.ads, { floor: firstKey(ads) }), cash, { per: "/day" })
      + watchlist("Installs by country (top 12)", Object.entries(cty).map(([c, s]) => ({
          name: regionName(c), points: movingAvg(s, from, to, DATA_START) })), count, { minBase: 5, per: "/day", limit: 12 }));
    return S;
  }

  /* ---- the tab ---------------------------------------------------------- */

  function renderTrends(data) {
    const host = document.getElementById("trends");
    if (!host || !data) return;
    if (!EXTRA.loaded) {
      EXTRA.loaded = true;
      const get = (u) => fetch(u, { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
      Promise.all([get("data/subs.json"), get("data/paid.json")]).then(([subs, paid]) => {
        EXTRA.subs = subs; EXTRA.paid = paid;
        renderTrends(typeof DATA !== "undefined" && DATA ? DATA : data);
      });
    }
    const apps = data.apps || [];
    const [from, to] = rangeSpan(apps);
    if (!from) { host.innerHTML = '<div class="empty">No data yet.</div>'; return; }
    CHARTS = [];
    const win = smoothing();
    const S = sections(data, from, to);

    host.innerHTML = `
      <div class="tbar">
        <div class="range tsmooth"><span>Smoothing</span>${SMOOTHS.map((s) =>
          `<button type="button" data-smooth="${s}" aria-pressed="${s === win}">${s}-day</button>`).join("")}</div>
        <nav class="tjump">${S.map((s) => `<a href="#t-${s.id}">${esc(s.title)}</a>`).join("")}</nav>
      </div>
      ${S.map((s) => `<div class="section" id="t-${s.id}">${esc(s.title)}</div>${s.body}`).join("")}`;

    host.querySelectorAll("[data-smooth]").forEach((b) =>
      b.addEventListener("click", () => {
        try { localStorage.setItem(SMOOTH_KEY, b.dataset.smooth); } catch { /* ignore */ }
        renderTrends(data);
      }));
    host.querySelectorAll(".tjump a").forEach((a) => a.addEventListener("click", (e) => {
      e.preventDefault();
      const el = document.getElementById(a.getAttribute("href").slice(1));
      if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
    }));

    // The crosshair: nearest point under the pointer.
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
        hair.querySelector(":scope > i").style.left = x + "%";
        const dot = hair.querySelector(":scope > b");
        dot.style.left = x + "%"; dot.style.top = y + "%";
        const tip = hair.querySelector(".ttip");
        tip.innerHTML = `<b>${nice(p.day)}</b> ${c.show(p.v)}${c.per}${c.smoothed && p.raw !== undefined ? " avg" : ""}`
          + (p.raw !== undefined && c.smoothed ? `<br><small>that day: ${c.rawShow(p.raw)}</small>` : "");
        tip.style.left = x + "%";
        tip.style.transform = `translateX(${x > 70 ? "-105%" : "5%"})`;
      };
      cv.addEventListener("pointermove", move);
      cv.addEventListener("pointerdown", move);
      cv.addEventListener("pointerleave", () => { hair.hidden = true; });
    });
  }

  window.renderTrends = renderTrends;
  try { if (typeof DATA !== "undefined" && DATA) renderTrends(DATA); } catch { /* ignore */ }
})();
