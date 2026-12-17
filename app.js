/* Cisco Radar front end. No frameworks, no tracking. Your read/star/watchlist state stays in this browser. */
(() => {
  'use strict';
  const AREAS = ['Security', 'Wireless', 'Networking', 'Data Center', 'AI & Agentic', 'Splunk & Observability', 'Collaboration', 'Partners & Company'];
  const IMPACT = { High: 3, Medium: 2, Low: 1 };
  const PAGE = 25;
  const DAY = 864e5;

  // ---------- storage (fails safe if blocked) ----------
  const store = {
    get(k, d) { try { const v = localStorage.getItem('radar.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem('radar.' + k, JSON.stringify(v)); } catch { /* ignore */ } },
  };
  const me = { reads: store.get('reads', {}), stars: store.get('stars', {}), watch: store.get('watch', []) };
  const prevVisit = store.get('lastVisit', null);
  const state = { area: 'All', q: '', status: '', impact: '', range: 0, onlyNew: false, unread: false, starred: false, watch: false, shown: PAGE };
  let items = [];
  let status = null;

  // ---------- helpers ----------
  const $ = (s) => document.querySelector(s);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = String(text); return e; };
  const t = (d) => { const x = Date.parse(String(d).length === 10 ? d + 'T00:00:00Z' : d); return isNaN(x) ? 0 : x; };
  const fmt = (d) => { const x = t(d); return x ? new Date(x).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : ''; };
  const ago = (iso) => {
    const s = (Date.now() - t(iso)) / 1000;
    if (s < 90) return 'just now';
    if (s < 3600) return Math.round(s / 60) + ' min ago';
    if (s < 86400) return Math.round(s / 3600) + ' h ago';
    return Math.round(s / 86400) + ' days ago';
  };
  const safe = (u) => (/^https?:\/\//i.test(String(u || '')) ? String(u) : null);
  const isNew = (it) => prevVisit && t(it.added || it.date) > t(prevVisit);
  const watchHit = (it) => {
    if (!me.watch.length) return false;
    const hay = [it.title, it.product, it.what, it.why, it.area].join(' ').toLowerCase();
    return me.watch.some((w) => hay.includes(w.toLowerCase()));
  };
  const statusCls = (s) => (s === 'Available now' ? 'now' : ['Early access', 'Beta', 'Announced'].includes(s) ? 'soon' : '');
  const byNewest = (a, b) => t(b.date) - t(a.date) || (IMPACT[b.impact] || 0) - (IMPACT[a.impact] || 0) || t(b.added) - t(a.added);
  function toast(msg) { const x = $('#toast'); x.textContent = msg; x.hidden = false; clearTimeout(toast.h); toast.h = setTimeout(() => { x.hidden = true; }, 2200); }
  async function copy(text, msg) {
    try { await navigator.clipboard.writeText(text); toast(msg || 'Copied'); }
    catch { const ta = el('textarea'); ta.value = text; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); toast(msg || 'Copied'); } catch { toast('Copy failed'); } ta.remove(); }
  }

  // ---------- theme ----------
  const theme = store.get('theme', null);
  if (theme) document.documentElement.dataset.theme = theme;
  $('#themeBtn').addEventListener('click', () => {
    const dark = document.documentElement.dataset.theme ? document.documentElement.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
    document.documentElement.dataset.theme = dark ? 'light' : 'dark';
    store.set('theme', document.documentElement.dataset.theme);
  });

  // ---------- load ----------
  async function load() {
    const bust = '?v=' + Math.floor(Date.now() / 60000);
    try {
      const [u, s] = await Promise.all([
        fetch('data/updates.json' + bust).then((r) => r.json()),
        fetch('data/status.json' + bust).then((r) => (r.ok ? r.json() : null)).catch(() => null),
      ]);
      items = (u.items || []).slice().sort(byNewest);
      status = s;
      renderAll();
      if (location.hash.startsWith('#u-')) focusItem(location.hash.slice(3));
    } catch (e) {
      $('#lede').textContent = 'Could not load the updates file. If you opened index.html straight from your computer, run a small local server instead (see README).';
    }
    store.set('lastVisit', new Date().toISOString());
  }

  // ---------- header / kpis ----------
  function renderTop() {
    const run = status?.last_run || null;
    $('#lastRun').textContent = run ? `Checked ${ago(run)} · updates itself every 2 hours` : 'Updates itself every 2 hours';
    const newCount = items.filter(isNew).length;
    $('#kTotal').textContent = items.length;
    $('#kNew').textContent = prevVisit ? newCount : '—';
    $('#k30').textContent = items.filter((i) => Date.now() - t(i.date) <= 30 * DAY).length;
    $('#kUnread').textContent = items.filter((i) => !me.reads[i.id]).length;
    const top = items[0];
    const lede = $('#lede'); lede.replaceChildren();
    if (!top) { lede.textContent = 'No updates yet.'; return; }
    if (prevVisit && newCount) {
      lede.append(`${newCount} new since you last looked. Latest: `);
    } else {
      lede.append('Latest: ');
    }
    const b = el('b', null, top.title); lede.append(b, ` (${fmt(top.date)}, ${top.area}).`);
  }

  function renderHero() {
    const box = $('#hero'); box.replaceChildren();
    const top = items.filter((i) => i.impact === 'High').sort(byNewest)[0] || items[0];
    if (!top) return;
    box.append(el('div', 'eyebrow', 'Top story'));
    const meta = el('div', 'meta');
    meta.append(el('span', null, fmt(top.date)), el('span', 'badge', top.area), el('span', 'badge ' + statusCls(top.status), top.status));
    box.append(meta);
    const h = el('h3'); const url = safe(top.url);
    if (url) { const a = el('a', null, top.title); a.href = url; a.target = '_blank'; a.rel = 'noopener'; a.style.color = 'inherit'; h.append(a); } else h.textContent = top.title;
    box.append(h);
    if (top.what) box.append(el('p', null, top.what));
    if (top.why) box.append(el('div', 'lbl', 'Why customers care'), el('p', null, top.why));
    if (top.se_angle) box.append(el('div', 'lbl', 'Use it as an SE'), el('p', null, top.se_angle));
  }

  function renderBrief() {
    const ol = $('#brief'); ol.replaceChildren();
    const rows = items.filter((i) => i.impact === 'High' && Date.now() - t(i.date) <= 14 * DAY).sort(byNewest).slice(0, 6);
    if (!rows.length) { ol.append(el('li', 'muted', 'No high-impact news in the last 14 days. Quiet fortnight.')); return; }
    rows.forEach((r) => {
      const li = el('li'); const a = el('a', null, r.title); a.href = '#u-' + r.id;
      a.addEventListener('click', (e) => { e.preventDefault(); focusItem(r.id); });
      li.append(a, el('span', 'muted', ' — ' + (r.why || r.what || '')));
      ol.append(li);
    });
  }

  // ---------- watchlist ----------
  function renderWatch() {
    const box = $('#watchChips'); box.replaceChildren();
    if (!me.watch.length) { box.append(el('span', 'muted', 'No watch words yet. Add products, customers or topics you care about.')); return; }
    me.watch.forEach((w) => {
      const n = items.filter((i) => [i.title, i.product, i.what, i.why, i.area].join(' ').toLowerCase().includes(w.toLowerCase())).length;
      const c = el('span', 'chip watchword'); c.append(w, el('span', 'n', n));
      const x = el('button', null, '×'); x.setAttribute('aria-label', 'Remove ' + w);
      x.addEventListener('click', () => { me.watch = me.watch.filter((v) => v !== w); store.set('watch', me.watch); renderAll(); });
      c.append(x); box.append(c);
    });
  }
  $('#watchForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const words = $('#watchInput').value.split(',').map((s) => s.trim()).filter(Boolean);
    me.watch = Array.from(new Set([...me.watch, ...words])).slice(0, 30);
    store.set('watch', me.watch); $('#watchInput').value = ''; renderAll();
  });

  // ---------- filters ----------
  function renderAreaChips() {
    const box = $('#areaChips'); box.replaceChildren();
    ['All', ...AREAS].forEach((a) => {
      const n = a === 'All' ? items.length : items.filter((i) => i.area === a).length;
      const b = el('button', 'chip' + (state.area === a ? ' on' : '')); b.type = 'button';
      b.append(a, el('span', 'n', n));
      b.addEventListener('click', () => { state.area = a; state.shown = PAGE; renderAreaChips(); renderList(); });
      box.append(b);
    });
  }
  function filtered() {
    const q = state.q.trim().toLowerCase();
    return items.filter((i) => {
      if (state.area !== 'All' && i.area !== state.area) return false;
      if (state.status && i.status !== state.status) return false;
      if (state.impact && i.impact !== state.impact) return false;
      if (state.range && Date.now() - t(i.date) > state.range * DAY) return false;
      if (state.onlyNew && !isNew(i)) return false;
      if (state.unread && me.reads[i.id]) return false;
      if (state.starred && !me.stars[i.id]) return false;
      if (state.watch && !watchHit(i)) return false;
      if (q && ![i.title, i.product, i.what, i.why, i.se_angle, i.area, i.source].join(' ').toLowerCase().includes(q)) return false;
      return true;
    });
  }
  const bind = (sel, key, cast = (v) => v) => $(sel).addEventListener('input', (e) => { state[key] = cast(e.target.value); state.shown = PAGE; renderList(); });
  bind('#q', 'q'); bind('#status', 'status'); bind('#impact', 'impact'); bind('#range', 'range', Number);
  [['#fNew', 'onlyNew'], ['#fUnread', 'unread'], ['#fStar', 'starred'], ['#fWatch', 'watch']].forEach(([s, k]) =>
    $(s).addEventListener('click', (e) => { state[k] = !state[k]; e.currentTarget.classList.toggle('on', state[k]); state.shown = PAGE; renderList(); }));
  document.addEventListener('keydown', (e) => { if (e.key === '/' && document.activeElement.tagName !== 'INPUT') { e.preventDefault(); $('#q').focus(); } });
  $('#more').addEventListener('click', () => { state.shown += PAGE; renderList(); });

  // ---------- feed ----------
  function card(it) {
    const read = !!me.reads[it.id], star = !!me.stars[it.id];
    const c = el('article', 'item' + (it.impact === 'High' ? ' hi' : it.impact === 'Medium' ? ' med' : '') + (read ? ' read' : ''));
    c.id = 'u-' + it.id;
    const meta = el('div', 'meta');
    if (isNew(it)) meta.append(el('span', 'badge new', 'NEW'));
    meta.append(el('span', null, fmt(it.date)), el('span', 'badge', it.area));
    if (it.status) meta.append(el('span', 'badge ' + statusCls(it.status), it.status));
    if (it.impact === 'High') meta.append(el('span', 'badge hi', 'High impact'));
    if (watchHit(it)) meta.append(el('span', 'badge watch', '★ watch'));
    meta.append(el('span', 'badge origin', it.origin === 'curated' ? 'Curated' : it.origin === 'auto+ai' ? 'AI summary' : 'Auto'));
    if (it.product) meta.append(el('span', null, it.product));
    c.append(meta);
    const h = el('h3'); const url = safe(it.url);
    if (url) { const a = el('a', null, it.title); a.href = url; a.target = '_blank'; a.rel = 'noopener'; h.append(a); } else h.textContent = it.title;
    c.append(h);
    if (it.what) c.append(el('p', null, it.what));
    if (it.why || it.se_angle || it.next) {
      const d = el('details'); d.append(el('summary', null, 'Why it matters · SE talking point · what’s next'));
      if (it.why) d.append(el('div', 'lbl', 'Why customers care'), el('p', null, it.why));
      if (it.se_angle) d.append(el('div', 'lbl', 'Use it as an SE'), el('p', null, it.se_angle));
      if (it.next) d.append(el('div', 'lbl', 'What’s next'), el('p', null, it.next));
      c.append(d);
    }
    const act = el('div', 'actions');
    const rb = el('button', 'btn ghost small' + (read ? ' on' : ''), read ? '✓ Read' : 'Mark read');
    rb.addEventListener('click', () => { me.reads[it.id] = !read || undefined; if (!me.reads[it.id]) delete me.reads[it.id]; store.set('reads', me.reads); renderAll(); });
    const sb = el('button', 'btn ghost small' + (star ? ' on' : ''), star ? '★ Starred' : '☆ Star');
    sb.addEventListener('click', () => { if (star) delete me.stars[it.id]; else me.stars[it.id] = true; store.set('stars', me.stars); renderAll(); });
    act.append(rb, sb);
    if (it.se_angle) {
      const cp = el('button', 'btn ghost small', 'Copy talking point');
      cp.addEventListener('click', () => copy(`${it.title}\n${it.what || ''}\nWhy it matters: ${it.why || ''}\nTalking point: ${it.se_angle}\nSource: ${it.url}`, 'Talking point copied'));
      act.append(cp);
    }
    const ln = el('button', 'btn ghost small', 'Copy link');
    ln.addEventListener('click', () => copy(location.href.split('#')[0] + '#u-' + it.id, 'Link copied'));
    act.append(ln);
    if (url) { const s = el('a', 'muted', 'Source: ' + (it.source || 'link') + ' ↗'); s.href = url; s.target = '_blank'; s.rel = 'noopener'; act.append(s); }
    c.append(act);
    return c;
  }
  function renderList() {
    const rows = filtered();
    const list = $('#list'); list.replaceChildren();
    $('#count').textContent = `Showing ${Math.min(rows.length, state.shown)} of ${rows.length} matching (${items.length} total)`;
    if (!rows.length) { list.append(el('div', 'empty', 'Nothing matches these filters.')); $('#more').hidden = true; return; }
    rows.slice(0, state.shown).forEach((r) => list.append(card(r)));
    $('#more').hidden = rows.length <= state.shown;
  }
  function focusItem(id) {
    const idx = items.findIndex((i) => i.id === id); if (idx < 0) return;
    Object.assign(state, { area: 'All', q: '', status: '', impact: '', range: 0, onlyNew: false, unread: false, starred: false, watch: false, shown: Math.max(PAGE, idx + 5) });
    ['#q', '#status', '#impact'].forEach((s) => { $(s).value = ''; }); $('#range').value = '0';
    document.querySelectorAll('.filters .chip').forEach((c) => c.classList.remove('on'));
    renderAreaChips(); renderList();
    const node = document.getElementById('u-' + id);
    if (node) { node.scrollIntoView({ behavior: 'smooth', block: 'center' }); node.classList.add('flash'); const d = node.querySelector('details'); if (d) d.open = true; setTimeout(() => node.classList.remove('flash'), 2000); }
  }

  // ---------- charts (plain SVG) ----------
  const NS = 'http://www.w3.org/2000/svg';
  const svgEl = (tag, attrs, text) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (text != null) e.textContent = text; return e; };
  function barsH(box, data, onPick) {
    box.replaceChildren();
    const W = Math.max(280, box.clientWidth), rowH = 28, H = data.length * rowH + 8, left = Math.min(170, W * 0.45), max = Math.max(1, ...data.map((d) => d.n));
    const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Updates by area: ' + data.map((d) => `${d.k} ${d.n}`).join(', ') });
    data.forEach((d, i) => {
      const y = i * rowH + 4, w = ((W - left - 36) * d.n) / max;
      svg.append(svgEl('text', { x: left - 8, y: y + rowH / 2, 'text-anchor': 'end', 'dominant-baseline': 'middle' }, d.k));
      const r = svgEl('rect', { class: 'bar', x: left, y: y + 4, width: Math.max(2, w), height: rowH - 10, rx: 3 });
      r.append(svgEl('title', {}, `${d.k}: ${d.n}`)); r.addEventListener('click', () => onPick(d.k)); svg.append(r);
      svg.append(svgEl('text', { x: left + w + 6, y: y + rowH / 2, 'dominant-baseline': 'middle' }, d.n));
    });
    box.append(svg);
  }
  function barsV(box, data) {
    box.replaceChildren();
    const W = Math.max(280, box.clientWidth), H = 220, m = { t: 14, r: 8, b: 26, l: 28 }, max = Math.max(1, ...data.map((d) => d.n));
    const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Updates by month: ' + data.map((d) => `${d.k} ${d.n}`).join(', ') });
    const iw = W - m.l - m.r, ih = H - m.t - m.b, bw = iw / Math.max(1, data.length);
    const ticks = max <= 5 ? max : 4;
    for (let i = 0; i <= ticks; i++) {
      const v = Math.round((max * i) / ticks), y = m.t + ih - (ih * v) / max;
      svg.append(svgEl('line', { class: 'grid', x1: m.l, x2: W - m.r, y1: y, y2: y }), svgEl('text', { x: m.l - 6, y, 'text-anchor': 'end', 'dominant-baseline': 'middle' }, v));
    }
    const every = Math.ceil(data.length / Math.max(1, Math.floor(iw / 48)));
    data.forEach((d, i) => {
      const h = (ih * d.n) / max, x = m.l + i * bw + bw * 0.15;
      const r = svgEl('rect', { class: 'bar', x, y: m.t + ih - h, width: bw * 0.7, height: Math.max(1, h), rx: 3 });
      r.append(svgEl('title', {}, `${d.label}: ${d.n}`)); svg.append(r);
      if (i % every === 0) svg.append(svgEl('text', { x: x + bw * 0.35, y: H - 8, 'text-anchor': 'middle' }, d.label));
    });
    box.append(svg);
  }
  function renderCharts() {
    const areas = AREAS.map((k) => ({ k, n: items.filter((i) => i.area === k).length })).filter((d) => d.n).sort((a, b) => b.n - a.n);
    barsH($('#areaChart'), areas, (a) => { state.area = a; renderAreaChips(); renderList(); $('#feed').scrollIntoView({ behavior: 'smooth' }); });
    const months = {};
    items.forEach((i) => { const m = String(i.date).slice(0, 7); if (/^\d{4}-\d{2}$/.test(m)) months[m] = (months[m] || 0) + 1; });
    const keys = Object.keys(months).sort().slice(-12);
    barsV($('#monthChart'), keys.map((k) => ({ k, n: months[k], label: new Date(k + '-01T00:00:00Z').toLocaleDateString('en-GB', { month: 'short', year: '2-digit', timeZone: 'UTC' }) })));
  }

  function renderUpcoming() {
    const ul = $('#upcoming'); ul.replaceChildren();
    const rows = items.filter((i) => i.next && /^\d{4}-\d{2}/.test(i.next_date || '')).sort((a, b) => a.next_date.localeCompare(b.next_date));
    if (!rows.length) { ul.append(el('li', 'muted', 'No dated milestones yet.')); return; }
    rows.forEach((r) => {
      const li = el('li');
      li.append(el('span', 'when', new Date(r.next_date.slice(0, 7) + '-01T00:00:00Z').toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' })));
      const body = el('span'); const a = el('a', null, r.product || r.title); a.href = '#u-' + r.id;
      a.addEventListener('click', (e) => { e.preventDefault(); focusItem(r.id); });
      body.append(a, ': ' + r.next); li.append(body); ul.append(li);
    });
  }

  function renderHealth() {
    const ul = $('#health'); ul.replaceChildren();
    const feeds = status?.feeds || [];
    if (!feeds.length) { ul.append(el('li', 'muted', 'The robot hasn’t run yet. It will list each source here after its first run.')); $('#healthSummary').textContent = ''; return; }
    $('#healthSummary').textContent = `${feeds.filter((f) => f.ok).length}/${feeds.length} healthy`;
    feeds.forEach((f) => {
      const li = el('li'); li.append(el('span', f.ok ? 'dotok' : 'dotbad'));
      const name = el('a', null, f.name); name.href = safe(f.url) || '#'; name.target = '_blank'; name.rel = 'noopener';
      li.append(name, el('span', 'muted', f.ok ? ` ${f.new ? f.new + ' new last run' : 'no new items'}` : ` not reachable last run`));
      ul.append(li);
    });
  }

  // ---------- weekly brief ----------
  $('#briefBtn').addEventListener('click', () => {
    const rows = items.filter((i) => Date.now() - t(i.date) <= 7 * DAY).sort((a, b) => (IMPACT[b.impact] || 0) - (IMPACT[a.impact] || 0) || byNewest(a, b));
    if (!rows.length) { toast('Nothing new in the last 7 days'); return; }
    const lines = [`Cisco Radar: this week's updates (${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })})`, ''];
    AREAS.forEach((a) => {
      const g = rows.filter((r) => r.area === a); if (!g.length) return;
      lines.push(a.toUpperCase());
      g.forEach((r) => lines.push(`• ${r.title} [${r.status}${r.impact === 'High' ? ', high impact' : ''}]: ${r.why || r.what || ''} ${r.url}`));
      lines.push('');
    });
    copy(lines.join('\n'), `Weekly brief copied (${rows.length} updates). Paste it into Webex, Teams or email.`);
  });

  function renderAll() { renderTop(); renderHero(); renderBrief(); renderWatch(); renderAreaChips(); renderList(); renderCharts(); renderUpcoming(); renderHealth(); }
  let rt; addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(renderCharts, 150); });
  // Pick up the robot's new data if the tab stays open
  setInterval(() => { if (document.visibilityState === 'visible') load(); }, 15 * 60 * 1000);
  load();
})();
