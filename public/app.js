/* global d3 */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const fmtGBP = (v) => (v == null ? '—' : (v < 0 ? '−£' : '£') + d3.format(',.2f')(Math.abs(v)));
  const fmtGBP0 = (v) => (v == null ? '—' : (v < 0 ? '−£' : '£') + d3.format(',.0f')(Math.abs(v)));
  const fmtSignedGBP = (v) => (v == null ? '—' : (v > 0 ? '+£' : v < 0 ? '−£' : '£') + d3.format(',.2f')(Math.abs(v)));
  const fmtPct = (v) => (v == null ? '—' : (v > 0 ? '+' : v < 0 ? '−' : '') + d3.format('.1%')(Math.abs(v)));
  const fmtW = (v) => (v == null ? '—' : d3.format('.1%')(v));
  const fmtUnits = (v) => (v == null ? '—' : d3.format(',.4~f')(v));
  const tone = (el, v) => { el.classList.toggle('pf-ok', v > 0); el.classList.toggle('pf-bad', v < 0); };
  const colors = () => {
    const cs = getComputedStyle(document.documentElement);
    return ['--c1', '--c2', '--c3', '--c4', '--c5', '--c6', '--c7', '--c8'].map((c) => cs.getPropertyValue(c).trim());
  };
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

  let state = null;
  let sort = { key: 'value', dir: -1 };
  let range = 0; // months shown in the history chart; 0 = all
  const hidden = new Set(); // series switched off in the history legend

  function setStatus(text, isError) {
    const s = $('status');
    s.textContent = text;
    s.classList.toggle('pf-error', !!isError);
  }
  function unskel() { document.querySelectorAll('.skel').forEach((n) => n.classList.remove('skel')); }

  async function load() {
    const btn = $('refresh');
    btn.disabled = true;
    setStatus(state ? 'Refreshing…' : 'Loading your sheet…');
    try {
      const res = await fetch('api/portfolio', { credentials: 'same-origin', cache: 'no-store' });
      const body = await res.json().catch(() => ({ error: 'The server sent an unreadable answer.' }));
      if (res.status === 401 || res.redirected) {
        unskel();
        if (!state) $('takeaway').textContent = 'No data yet.';
        setStatus('Your figures are hidden until the sign-in check passes: ' + (body.detail || 'no sign-in found.'), true);
        return;
      }
      if (!res.ok || body.error) throw new Error(body.error + (body.detail ? ' ' + body.detail : ''));
      state = body;
      render();
      const t = new Date(body.updatedAt);
      setStatus('Updated ' + t.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }));
    } catch (e) {
      unskel();
      setStatus('Couldn’t load your portfolio. ' + e.message, true);
      if (!state) $('takeaway').textContent = 'No data yet.';
    } finally {
      btn.disabled = false;
    }
  }

  function render() {
    unskel();
    const { summary: s, meta } = state;
    renderTakeaway(s);
    $('k-value').textContent = fmtGBP(s.value);
    $('k-gain').textContent = fmtSignedGBP(s.gain); tone($('k-gain'), s.gain);
    $('k-gainpct').textContent = fmtPct(s.gainPct); tone($('k-gainpct'), s.gainPct);
    $('k-realised').textContent = s.realised == null ? 'No Realised tab' : fmtSignedGBP(s.realised);
    $('k-divs').textContent = s.dividends == null ? 'No Dividends tab' : fmtGBP(s.dividends);
    $('card-realised').hidden = s.realised == null;
    $('card-divs').hidden = s.dividends == null;
    $('sec-divs').hidden = !meta.hasDividends;
    $('sec-realised').hidden = !meta.hasRealised;

    const missing = meta.missingPrices || [];
    $('k-value-sub').textContent = missing.length ? 'Excludes ' + missing.join(', ') + ' (no price right now)' : 'Across all your accounts';
    $('holdings-note').textContent = 'Prices from Google Finance via your sheet' + (meta.goldSource ? ', gold from ' + meta.goldSource : '') + '. Select a column to sort.';
    if (meta.goldSource) $('gold-note').textContent = 'Gold is priced per gram in pounds from ' + meta.goldSource + '. Glint’s own figure will differ slightly because of its buy and sell spread.';

    drawHistory(); drawBars(); drawAlloc(); drawLisa(); drawRows(); drawDivs(); drawRealised();
  }

  function renderTakeaway(s) {
    const p = $('takeaway');
    const b = (t) => el('b', null, t);
    const parts = ['Worth ', b(fmtGBP0(s.value)), ', ' + (s.gain < 0 ? 'down ' : 'up '), b(fmtGBP0(Math.abs(s.gain))), ' (', b(fmtW(s.gainPct == null ? null : Math.abs(s.gainPct))), ') on ', b(fmtGBP0(s.cost)), ' invested.'];
    if (s.topName) parts.push(' Your largest holding, ', b(s.topName), ', is ', b(fmtW(s.topWeight)), ' of the portfolio.');
    p.replaceChildren(...parts.map((x) => (typeof x === 'string' ? document.createTextNode(x) : x)));
  }

  function tipFor(box) {
    let tip = box.querySelector('.pf-tip');
    if (!tip) { tip = el('div', 'pf-tip'); tip.hidden = true; box.append(tip); }
    return {
      show(lines, x, y) {
        tip.replaceChildren(...lines.map(([a, b], i) => {
          const div = el('div');
          if (i === 0) { div.append(el('b', null, a)); return div; }
          const c = lines[i][2];
          if (c) { const sw = el('i'); sw.style.background = c; div.append(sw); }
          div.append(el('span', null, a + ' '), document.createTextNode(b));
          return div;
        }));
        tip.hidden = false;
        const w = box.clientWidth, tw = tip.offsetWidth;
        tip.style.left = Math.max(0, Math.min(w - tw, x + 12)) + 'px';
        tip.style.top = Math.max(0, y - tip.offsetHeight - 8) + 'px';
      },
      hide() { tip.hidden = true; },
    };
  }

  // ---- value over time ----
  const parseDay = (k) => new Date(k + 'T00:00:00Z');
  const fmtDay = d3.utcFormat('%-d %b %Y');

  function historySeries() {
    const h = state.history || { accounts: [], points: [] };
    const c = colors();
    const series = [{ key: '__total', name: 'Total', color: 'var(--total)', width: 2.5, get: (p) => p.total }];
    h.accounts.forEach((a, i) => series.push({ key: a, name: a, color: c[i % c.length], width: 2, get: (p) => p.byAccount[a] }));
    let points = h.points;
    if (range && points.length) {
      const end = parseDay(points[points.length - 1].date);
      const start = d3.utcMonth.offset(end, -range);
      points = points.filter((p) => parseDay(p.date) >= start);
    }
    return { series, points };
  }

  function drawHistoryLegend(series) {
    $('history-legend').replaceChildren(...series.map((s) => {
      const b = el('button');
      b.type = 'button';
      b.setAttribute('aria-pressed', String(!hidden.has(s.key)));
      const sw = el('i'); sw.style.background = s.color;
      b.append(sw, document.createTextNode(s.name));
      b.addEventListener('click', () => { hidden.has(s.key) ? hidden.delete(s.key) : hidden.add(s.key); drawHistory(); });
      return b;
    }));
  }

  function drawHistory() {
    const box = $('history');
    box.replaceChildren();
    const { series, points } = historySeries();
    drawHistoryLegend(series);
    drawHistoryTable(series, points);
    const shown = series.filter((s) => !hidden.has(s.key));
    const all = (state.history || {}).points || [];
    $('history-note').textContent = all.length <= 1
      ? 'Your whole portfolio and each account, in pounds. The history starts building today: a point is saved every evening.'
      : 'Your whole portfolio and each account, in pounds. Saved daily since ' + fmtDay(parseDay(all[0].date)) + '; the last point is live.';
    if (!points.length) { box.append(el('div', 'pf-empty', 'No history yet.')); return; }

    const W = box.clientWidth || 700, H = 300, m = { t: 12, r: 12, b: 26, l: 8 };
    const svg = d3.select(box).append('svg').attr('height', H).attr('viewBox', `0 0 ${W} ${H}`).attr('role', 'img')
      .attr('aria-label', 'Line chart of portfolio value over time, total and by account');
    const maxV = d3.max(points, (p) => d3.max(shown, (s) => s.get(p) || 0)) || 1;
    const y = d3.scaleLinear().domain([0, maxV]).nice().range([H - m.b, m.t]);
    const yAxis = svg.append('g').call(d3.axisLeft(y).ticks(5).tickFormat((v) => '£' + d3.format('~s')(v)).tickSize(0));
    let yl = 0; yAxis.selectAll('text').each(function () { yl = Math.max(yl, this.getComputedTextLength()); });
    m.l = yl + 10; yAxis.attr('transform', `translate(${m.l - 6},0)`); yAxis.select('.domain').remove();

    // Room on the right for end labels.
    const probe = svg.append('text').attr('class', 'pf-endlbl').text(shown.map((s) => s.name).reduce((a, b) => (b.length > a.length ? b : a), ''));
    const endW = shown.length ? probe.node().getComputedTextLength() + 14 : 0; probe.remove();
    const narrow = W < 520;
    if (!narrow) m.r = Math.max(m.r, endW);

    const dates = points.map((p) => parseDay(p.date));
    const single = points.length === 1;
    const x = single
      ? d3.scaleUtc().domain([d3.utcDay.offset(dates[0], -1), d3.utcDay.offset(dates[0], 1)]).range([m.l, W - m.r])
      : d3.scaleUtc().domain(d3.extent(dates)).range([m.l, W - m.r]);

    svg.append('g').selectAll('line').data(y.ticks(5)).join('line').attr('x1', m.l).attr('x2', W - m.r).attr('y1', y).attr('y2', y).style('stroke', 'var(--grid)');
    const xa = svg.append('g').attr('transform', `translate(0,${H - m.b})`)
      .call(single ? d3.axisBottom(x).tickValues([dates[0]]).tickSize(0).tickFormat(d3.utcFormat('%-d %b %Y')) : d3.axisBottom(x).ticks(Math.max(2, Math.floor((W - m.l - m.r) / 90))).tickSize(0));
    xa.select('.domain').style('stroke', 'var(--line)'); xa.selectAll('text').attr('dy', '1.2em');

    const line = (s) => d3.line().x((p) => x(parseDay(p.date))).y((p) => y(s.get(p) || 0)).curve(d3.curveMonotoneX);
    // Accounts first, total last so it sits on top.
    const order = [...shown.filter((s) => s.key !== '__total'), ...shown.filter((s) => s.key === '__total')];
    order.forEach((s) => {
      if (single) {
        svg.append('circle').attr('cx', x(dates[0])).attr('cy', y(s.get(points[0]) || 0)).attr('r', 5).style('fill', s.color).style('stroke', 'var(--panel)').style('stroke-width', 2);
      } else {
        svg.append('path').datum(points).attr('d', line(s)).style('fill', 'none').style('stroke', s.color).style('stroke-width', s.width).style('stroke-linejoin', 'round').style('stroke-linecap', 'round');
      }
    });

    // End labels, nudged apart so they never overlap.
    if (!narrow) {
      const last = points[points.length - 1];
      const labels = shown.map((s) => ({ s, y: y(s.get(last) || 0) })).sort((a, b) => a.y - b.y);
      for (let i = 1; i < labels.length; i++) labels[i].y = Math.max(labels[i].y, labels[i - 1].y + 15);
      const over = labels.length ? labels[labels.length - 1].y - (H - m.b) : 0;
      if (over > 0) labels.forEach((l) => { l.y -= over; });
      svg.append('g').selectAll('text').data(labels).join('text').attr('class', 'pf-lbl pf-endlbl')
        .attr('x', x(parseDay(last.date)) + 8).attr('y', (l) => l.y + 4).text((l) => l.s.name);
    }

    // Crosshair and tooltip.
    const tip = tipFor(box);
    const cross = svg.append('line').attr('y1', m.t).attr('y2', H - m.b).style('stroke', 'var(--muted)').style('stroke-dasharray', '3 3').style('display', 'none');
    const dots = svg.append('g').style('display', 'none');
    const bis = d3.bisector((p) => parseDay(p.date)).center;
    svg.append('rect').attr('x', m.l).attr('y', 0).attr('width', Math.max(1, W - m.l - m.r)).attr('height', H).style('fill', 'transparent')
      .on('pointermove', (ev) => {
        const [mx] = d3.pointer(ev);
        const p = points[bis(points, x.invert(mx))];
        const px = x(parseDay(p.date));
        cross.attr('x1', px).attr('x2', px).style('display', null);
        dots.style('display', null).selectAll('circle').data(order).join('circle').attr('cx', px).attr('cy', (s) => y(s.get(p) || 0)).attr('r', 4.5)
          .style('fill', (s) => s.color).style('stroke', 'var(--panel)').style('stroke-width', 2);
        const [bx, by] = d3.pointer(ev, box);
        tip.show([[fmtDay(parseDay(p.date))], ...shown.map((s) => [s.name, fmtGBP(s.get(p)), s.color])], bx, by);
      })
      .on('pointerleave', () => { cross.style('display', 'none'); dots.style('display', 'none'); tip.hide(); });
  }

  function drawHistoryTable(series, points) {
    const t = $('history-table');
    const head = el('tr');
    head.append(el('th', 'pf-l', 'Date'), ...series.map((s) => el('th', null, s.name)));
    const thead = el('thead'); thead.append(head);
    const tbody = el('tbody');
    [...points].reverse().forEach((p) => {
      const tr = el('tr');
      tr.append(el('td', 'pf-l', fmtDay(parseDay(p.date))), ...series.map((s) => el('td', null, fmtGBP(s.get(p)))));
      tbody.append(tr);
    });
    t.replaceChildren(thead, tbody);
  }

  // ---- Lifetime ISA bonus ----
  function drawLisa() {
    const l = state.lisa;
    $('sec-lisa').hidden = !l;
    if (!l) return;
    $('l-bonus').textContent = fmtGBP(l.bonus);
    $('l-paid').textContent = fmtGBP(l.paidIn);
    $('l-growth').textContent = fmtSignedGBP(l.growth); tone($('l-growth'), l.growth);
    $('l-value').textContent = fmtGBP(l.value);
    const est = l.source === 'estimate';
    $('lisa-note').textContent = 'What’s in your ' + l.account + ', split into what you paid in, the 25% bonus the government added, and investment growth.'
      + (est ? ' The bonus is estimated as one fifth of what you put in. Add a LISA tab with a Bonus column to your sheet for exact figures.' : ' Bonus figures come from the LISA tab in your sheet.');
    const c = colors();
    const parts = [
      { name: 'You paid in', v: l.paidIn, color: c[0] },
      { name: 'Government bonus', v: l.bonus, color: c[3] },
      { name: 'Growth', v: Math.max(0, l.growth || 0), color: c[2] },
    ];
    const tot = parts.reduce((s, p) => s + Math.max(0, p.v || 0), 0) || 1;
    const bar = $('lisa-bar');
    bar.setAttribute('aria-label', parts.map((p) => p.name + ' ' + fmtGBP0(p.v)).join(', '));
    bar.replaceChildren(...parts.filter((p) => p.v > 0).map((p) => {
      const d = el('div'); d.style.width = ((p.v / tot) * 100).toFixed(2) + '%'; d.style.background = p.color; d.title = p.name + ': ' + fmtGBP(p.v); return d;
    }));
    $('lisa-legend').replaceChildren(...parts.map((p) => {
      const k = el('span', 'pf-key'); const sw = el('i', 'pf-sq'); sw.style.background = p.color;
      k.append(sw, document.createTextNode(p.name + ' ' + fmtW(p.v / tot))); return k;
    }));
    if ((l.growth || 0) < 0) $('lisa-legend').append(el('span', 'pf-key', 'Investments are down ' + fmtGBP0(-l.growth) + ' on what went in.'));
  }

  function drawBars() {
    const box = $('bars');
    box.replaceChildren();
    const rows = state.holdings.filter((d) => d.value != null);
    if (!rows.length) { box.append(el('div', 'pf-empty', 'No prices yet.')); return; }
    const W = box.clientWidth || 600, rowH = 30, H = rows.length * rowH + 8;
    const svg = d3.select(box).append('svg').attr('height', H).attr('viewBox', `0 0 ${W} ${H}`).attr('role', 'img').attr('aria-label', 'Bar chart of current value by holding, largest first');
    const labels = svg.append('g');
    labels.selectAll('text').data(rows).join('text').attr('class', 'pf-lbl').attr('x', 0).attr('y', (d, i) => i * rowH + rowH / 2 + 4).text((d) => d.ticker);
    let left = 0; labels.selectAll('text').each(function () { left = Math.max(left, this.getComputedTextLength()); });
    left += 10;
    const valTxt = (d) => fmtGBP0(d.value) + '  ' + fmtPct(d.gainPct);
    const probe = svg.append('text').text(rows.map(valTxt).reduce((a, b) => (b.length > a.length ? b : a)));
    const right = probe.node().getComputedTextLength() + 10; probe.remove();
    const x = d3.scaleLinear().domain([0, d3.max(rows, (d) => d.value) || 1]).range([0, Math.max(40, W - left - right)]);
    const g = svg.append('g').attr('transform', `translate(${left},0)`);
    const c = colors();
    g.selectAll('rect').data(rows).join('rect').attr('x', 0).attr('y', (d, i) => i * rowH + 6).attr('height', rowH - 12)
      .attr('width', (d) => Math.max(1, x(d.value))).attr('rx', 3).style('fill', c[0]);
    const vt = g.selectAll('text').data(rows).join('text').attr('x', (d) => x(d.value) + 6).attr('y', (d, i) => i * rowH + rowH / 2 + 4);
    vt.append('tspan').attr('class', 'pf-lbl').text((d) => fmtGBP0(d.value));
    vt.append('tspan').attr('dx', 6).style('fill', (d) => (d.gainPct > 0 ? 'var(--ok)' : d.gainPct < 0 ? 'var(--bad)' : null)).text((d) => fmtPct(d.gainPct));
    const tip = tipFor(box);
    svg.append('g').selectAll('rect').data(rows).join('rect').attr('x', 0).attr('width', W).attr('y', (d, i) => i * rowH).attr('height', rowH).style('fill', 'transparent')
      .on('pointermove', (ev, d) => { const [mx, my] = d3.pointer(ev, box); tip.show([[d.name], ['Value', fmtGBP(d.value)], ['Cost', fmtGBP(d.cost)], ['Gain', fmtSignedGBP(d.gain) + ' (' + fmtPct(d.gainPct) + ')'], ['Weight', fmtW(d.weight)]], mx, my); })
      .on('pointerleave', () => tip.hide());
  }

  function drawAlloc() {
    const c = colors();
    ['type', 'region', 'sector', 'account'].forEach((dim) => {
      const box = $('alloc-' + dim);
      box.replaceChildren(...(state.allocation[dim] || []).map((d, i) => {
        const row = el('div', 'pf-barrow');
        const track = el('div', 'pf-track');
        const fill = el('div', 'pf-fill');
        fill.style.width = ((d.weight || 0) * 100).toFixed(2) + '%';
        fill.style.background = c[i % c.length];
        track.append(fill);
        row.append(el('span', null, d.group), el('span', 'pf-val', fmtW(d.weight) + ' · ' + fmtGBP0(d.value)), track);
        return row;
      }));
    });
  }

  function drawRows() {
    const { key, dir } = sort;
    const rows = [...state.holdings].sort((a, b) => {
      const x = a[key], y = b[key];
      if (x == null) return 1; if (y == null) return -1;
      return (typeof x === 'string' ? x.localeCompare(y) : x - y) * dir;
    });
    $('rows').replaceChildren(...rows.map((d) => {
      const tr = el('tr');
      const td = (t, cls) => el('td', cls, t);
      const first = td(d.ticker, 'pf-l'); first.append(el('span', 'pf-name', d.name));
      const gain = td(fmtSignedGBP(d.gain)); tone(gain, d.gain);
      const gp = td(fmtPct(d.gainPct)); tone(gp, d.gainPct);
      tr.append(first, td(d.account, 'pf-l'), td(fmtUnits(d.units)), td(fmtGBP(d.priceGBP)), td(fmtGBP(d.value)), td(fmtGBP(d.cost)), gain, gp, td(fmtW(d.weight)));
      return tr;
    }));
  }

  function drawDivs() {
    const box = $('divs');
    box.replaceChildren();
    const data = state.divMonthly;
    if (!data.length) return;
    const W = box.clientWidth || 400, H = 220, m = { t: 10, r: 8, b: 24, l: 8 };
    const svg = d3.select(box).append('svg').attr('height', H).attr('viewBox', `0 0 ${W} ${H}`).attr('role', 'img').attr('aria-label', 'Bar chart of dividends received each month');
    const y = d3.scaleLinear().domain([0, d3.max(data, (d) => d.amount) || 1]).nice().range([H - m.b, m.t]);
    const yAxis = svg.append('g').call(d3.axisLeft(y).ticks(4).tickFormat((v) => '£' + v).tickSize(0));
    let yl = 0; yAxis.selectAll('text').each(function () { yl = Math.max(yl, this.getComputedTextLength()); });
    m.l = yl + 8; yAxis.attr('transform', `translate(${m.l - 4},0)`); yAxis.select('.domain').remove();
    const x = d3.scaleBand().domain(data.map((d) => d.month)).range([m.l, W - m.r]).padding(0.2);
    svg.append('g').selectAll('line').data(y.ticks(4)).join('line').attr('x1', m.l).attr('x2', W - m.r).attr('y1', y).attr('y2', y).style('stroke', 'var(--grid)');
    svg.append('g').selectAll('rect').data(data).join('rect').attr('x', (d) => x(d.month)).attr('width', x.bandwidth()).attr('y', (d) => y(d.amount)).attr('height', (d) => y(0) - y(d.amount)).style('fill', colors()[0]);
    const fmtM = d3.utcFormat('%b %y');
    const every = Math.max(1, Math.ceil(data.length / Math.max(2, Math.floor((W - m.l) / 60))));
    const xa = svg.append('g').attr('transform', `translate(0,${H - m.b})`).call(d3.axisBottom(x).tickSize(0).tickValues(data.map((d) => d.month).filter((d, i) => i % every === 0)).tickFormat((k) => fmtM(new Date(k + '-01T00:00:00Z'))));
    xa.select('.domain').style('stroke', 'var(--line)'); xa.selectAll('text').attr('dy', '1.1em');
    const tip = tipFor(box);
    svg.append('g').selectAll('rect').data(data).join('rect').attr('x', (d) => x(d.month) - (x.step() * x.paddingInner()) / 2).attr('width', x.step()).attr('y', m.t).attr('height', H - m.t - m.b).style('fill', 'transparent')
      .on('pointermove', (ev, d) => { const [mx, my] = d3.pointer(ev, box); tip.show([[d3.utcFormat('%B %Y')(new Date(d.month + '-01T00:00:00Z'))], ['Dividends', fmtGBP(d.amount)]], mx, my); })
      .on('pointerleave', () => tip.hide());
  }

  function drawRealised() {
    $('realised-rows').replaceChildren(...state.realised.map((d) => {
      const tr = el('tr');
      const b = el('td', null, fmtSignedGBP(d.gain)); tone(b, d.gain);
      tr.append(el('td', 'pf-l', d.name), b);
      return tr;
    }));
  }

  document.querySelectorAll('#holdings-table th[data-sort] button').forEach((b) => {
    b.addEventListener('click', () => {
      const th = b.closest('th'); const k = th.dataset.sort;
      sort = { key: k, dir: sort.key === k ? -sort.dir : (['ticker', 'account'].includes(k) ? 1 : -1) };
      document.querySelectorAll('#holdings-table th[data-sort]').forEach((t) => t.removeAttribute('aria-sort'));
      th.setAttribute('aria-sort', sort.dir > 0 ? 'ascending' : 'descending');
      if (state) drawRows();
    });
  });
  $('refresh').addEventListener('click', load);

  let lastW = window.innerWidth;
  window.addEventListener('resize', () => {
    if (!state || Math.abs(window.innerWidth - lastW) < 20) return;
    lastW = window.innerWidth; drawHistory(); drawBars(); drawDivs();
  });
  document.querySelectorAll('#ranges button').forEach((b) => {
    b.addEventListener('click', () => {
      range = Number(b.dataset.range);
      document.querySelectorAll('#ranges button').forEach((o) => o.setAttribute('aria-pressed', String(o === b)));
      if (state) drawHistory();
    });
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state && Date.now() - new Date(state.updatedAt).getTime() > 5 * 60 * 1000) load();
  });

  load();
})();
