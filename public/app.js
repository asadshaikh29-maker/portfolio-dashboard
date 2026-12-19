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
        setStatus('Not signed in, so your figures stay hidden. If this page didn’t ask you to sign in, Cloudflare Access isn’t switched on for this address yet. (' + (body.detail || 'no sign-in') + ')', true);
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

    drawBars(); drawAlloc(); drawRows(); drawDivs(); drawRealised();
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
          if (i === 0) div.append(el('b', null, a)); else div.append(el('span', null, a + ' '), document.createTextNode(b));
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
    lastW = window.innerWidth; drawBars(); drawDivs();
  });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (state) render(); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state && Date.now() - new Date(state.updatedAt).getTime() > 5 * 60 * 1000) load();
  });

  load();
})();
