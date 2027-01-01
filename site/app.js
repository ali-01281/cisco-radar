/* Cisco Radar, built for Ali Adnan. No frameworks, no tracking. Reads, stars, watchlist and quiz progress stay in this browser. */
{
  'use strict';
  const AREAS = [
    { name: 'Security', short: 'Security', c: '#d64545' },
    { name: 'Wireless', short: 'Wi-Fi', c: '#0a8fd1' },
    { name: 'Networking', short: 'Network', c: '#14917f' },
    { name: 'Data Center', short: 'DC', c: '#7b55c7' },
    { name: 'AI & Agentic', short: 'AI', c: '#d08a12' },
    { name: 'Splunk & Observability', short: 'Splunk', c: '#c9447a' },
    { name: 'Collaboration', short: 'Collab', c: '#4462d8' },
    { name: 'Partners & Company', short: 'Partners', c: '#7c828d' },
  ];
  const AREA = Object.fromEntries(AREAS.map((a) => [a.name, a]));
  const colorOf = (a) => (AREA[a] || AREA['Partners & Company']).c;
  const IMPACT = { High: 3, Medium: 2, Low: 1 };
  const DAY = 864e5, PAGE = 25;

  const store = {
    get(k, d) { try { const v = localStorage.getItem('radar.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem('radar.' + k, JSON.stringify(v)); } catch { /* blocked */ } },
  };
  const me = { reads: store.get('reads', {}), stars: store.get('stars', {}), watch: store.get('watch', []), known: store.get('known', {}) };
  const prevVisit = store.get('lastVisit', null);
  const DEFAULT_RANGE = 42; // days: the list shows the last 6 weeks unless 'All time' is chosen
  const state = { area: 'All', range: DEFAULT_RANGE, status: '', q: '', high: false, unread: false, starred: false, watch: false, shown: PAGE };
  let items = [], waiting = 0, status = null, current = [], openId = null, lastFocus = null;

  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = String(text); return e; };
  const t = (d) => { if (!d) return 0; const s = String(d); const x = Date.parse(s.length === 10 ? s + 'T00:00:00Z' : s.length === 7 ? s + '-01T00:00:00Z' : s); return isNaN(x) ? 0 : x; };
  const fmt = (d) => { const x = t(d); return x ? new Date(x).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : ''; };
  const fmtShort = (d) => { const x = t(d); return x ? new Date(x).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }) : ''; };
  const fmtMonth = (d) => { const x = t(d); return x ? new Date(x).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' }) : ''; };
  const ageDays = (d) => Math.max(0, (Date.now() - t(d)) / DAY);
  const relDay = (d) => { const a = Math.floor(ageDays(d)); return a < 1 ? 'Today' : a < 2 ? 'Yesterday' : fmtShort(d); };
  const ago = (iso) => { const s = (Date.now() - t(iso)) / 1000; if (s < 90) return 'just now'; if (s < 3600) return Math.round(s / 60) + ' min ago'; if (s < 86400) return Math.round(s / 3600) + ' h ago'; return Math.round(s / 86400) + ' days ago'; };
  const safe = (u) => (/^https?:\/\//i.test(String(u || '')) ? String(u) : null);
  const hash = (s) => { let h = 2166136261; for (const ch of String(s)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return (h >>> 0) / 4294967295; };
  const isNew = (it) => !!prevVisit && t(it.added || it.date) > t(prevVisit);
  const hay = (it) => [it.title, it.product, it.summary, it.plain, it.now, it.area, (it.details || []).join(' ')].join(' ').toLowerCase();
  const watchHit = (it) => me.watch.length > 0 && me.watch.some((w) => hay(it).includes(w.toLowerCase()));
  const statusCls = (s) => (s === 'Advisory' ? 'adv' : s === 'Available now' ? 'now' : ['Early access', 'Beta', 'Announced'].includes(s) ? 'soon' : '');
  const byNewest = (a, b) => t(b.date) - t(a.date) || t(b.added) - t(a.added) || (IMPACT[b.impact] || 0) - (IMPACT[a.impact] || 0);
  const sentences = (s) => String(s || '').trim().split(/(?<=[.!?])\s+(?=[A-Z0-9"'(‘“])/).filter(Boolean);
  const firstSentences = (s, n) => sentences(s).slice(0, n).join(' ');
  // A paragraph that shows its first n sentences, with a "More" link for the rest.
  function more(text, n = 2, cls) {
    const all = sentences(text), p = el('p', cls);
    if (all.length <= n) { p.textContent = text; return p; }
    const short = all.slice(0, n).join(' '), b = el('button', 'more', 'More'); b.type = 'button';
    p.append(short + ' ', b);
    b.addEventListener('click', () => { p.replaceChildren(text); });
    return p;
  }
  function toast(m) { const x = $('#toast'); x.textContent = m; x.hidden = false; clearTimeout(toast.h); toast.h = setTimeout(() => { x.hidden = true; }, 2400); }
  async function copy(text, msg) {
    try { await navigator.clipboard.writeText(text); toast(msg || 'Copied'); }
    catch { const ta = el('textarea'); ta.value = text; document.body.append(ta); ta.select(); try { document.execCommand('copy'); toast(msg || 'Copied'); } catch { toast('Copy blocked by the browser'); } ta.remove(); }
  }
  function norm(it) {
    const o = { ...it };
    o.summary = it.summary || it.what || '';
    o.customer_impact = it.customer_impact || it.why || '';
    o.talk = Array.isArray(it.talk) && it.talk.length ? it.talk : (it.se_angle ? [it.se_angle] : []);
    for (const k of ['details', 'compare', 'numbers', 'glossary']) o[k] = Array.isArray(it[k]) ? it[k] : [];
    o.area = AREA[it.area] ? it.area : 'Partners & Company';
    return o;
  }
  const dot = (area) => { const d = el('span', 'dot'); d.style.background = colorOf(area); return d; };
  function tagsFor(it) {
    const box = el('div', 'tags');
    if (isNew(it)) box.append(el('span', 'tag new', 'New'));
    const a = el('span', 'tag'); a.append(dot(it.area), it.area); box.append(a);
    if (it.status) box.append(el('span', 'tag ' + statusCls(it.status), it.status));
    if (it.impact === 'High' && it.status !== 'Advisory') box.append(el('span', 'tag hi', 'High impact'));
    if (watchHit(it)) box.append(el('span', 'tag', '★ Watchlist'));
    if (it.origin && it.origin !== 'curated') box.append(el('span', 'tag', it.origin === 'auto+ai' ? 'AI briefing' : 'Feed summary'));
    return box;
  }

  // theme
  document.documentElement.dataset.theme = store.get('theme', null) || 'dark'; // dark navy by default
  $('#themeBtn').addEventListener('click', () => {
    const cur = document.documentElement.dataset.theme || 'dark';
    document.documentElement.dataset.theme = cur === 'dark' ? 'light' : 'dark'; store.set('theme', document.documentElement.dataset.theme);
  });

  async function load() {
    const v = '?v=' + Math.floor(Date.now() / 60000);
    try {
      const [u, s] = await Promise.all([
        fetch('data/updates.json' + v).then((r) => r.json()),
        fetch('data/status.json' + v).then((r) => (r.ok ? r.json() : null)).catch(() => null),
      ]);
      const all = (u.items || []).map(norm);
      // Only show updates with a full briefing (hand-researched, or written by Claude from the Cisco article).
      // Plain feed items wait in the data until the robot has briefed them.
      items = all.filter((i) => i.origin !== 'auto').sort(byNewest);
      waiting = all.filter((i) => i.origin === 'auto' && ageDays(i.date) <= 42 && (i.ai_fail || 0) < 2).length;
      status = s;
      renderAll(); routeFromHash();
    } catch {
      $('#lead').replaceChildren(el('p', 'muted', 'Could not load the updates. If you opened index.html straight from your computer, run a small local server instead (see README).'));
    }
    store.set('lastVisit', new Date().toISOString());
  }

  // ---------- front page ----------
  function renderScan() {
    const run = status && status.last_run;
    const n = items.filter(isNew).length;
    $('#scan').textContent = (run ? `Last checked ${ago(run)} · checks Cisco about every 30 minutes` : 'Waiting for the first automatic check') + (prevVisit && n ? ` · ${n} new since your last visit` : '');
  }
  // Biggest-news card: the most important update from the last 7 days (widening to 14, then 42, only if a week is empty).
  // Order: product news before advisories, then High > Medium > Low, then real product changes before insight posts, then newest.
  const LEAD_WINDOWS = [[7, 'Biggest news this week'], [14, 'Biggest news, last 2 weeks'], [42, 'Biggest news, last 6 weeks']];
  const IMPACT_RANK = { High: 0, Medium: 1, Low: 2 };
  const PRODUCT = ['Available now', 'Announced', 'Early access', 'Beta'];
  let leadLabel = 'Biggest news';
  function bigOnes() {
    let pool = [];
    // Minor ("Low") posts never take the top spot while real news exists in the last 6 weeks.
    for (const [days, label] of LEAD_WINDOWS) { pool = items.filter((i) => ageDays(i.date) <= days && i.impact !== 'Low'); leadLabel = label; if (pool.length) break; }
    if (!pool.length) { pool = items.slice(); leadLabel = 'Latest news'; }
    return pool.slice().sort((a, b) => (a.status === 'Advisory') - (b.status === 'Advisory')
      || (IMPACT_RANK[a.impact] ?? 3) - (IMPACT_RANK[b.impact] ?? 3)
      || (PRODUCT.includes(a.status) ? 0 : 1) - (PRODUCT.includes(b.status) ? 0 : 1)
      || byNewest(a, b));
  }
  function renderLead() {
    const big = bigOnes(), it = big[0] || items[0], box = $('#lead'); box.replaceChildren(); if (!it) return;
    const k = el('div', 'kicker'); k.append(dot(it.area), leadLabel, el('span', 'sep', it.area), when(it.date));
    const h = el('h1'); const hb = el('button', null, it.title); hb.type = 'button'; hb.addEventListener('click', () => openDrawer(it.id)); h.append(hb);
    box.append(k, h);
    if (it.numbers.length) { const n = el('div', 'nums'); it.numbers.slice(0, 3).forEach((x) => { const d = el('div', 'num'); d.append(el('b', null, x.value), el('span', null, x.label)); n.append(d); }); box.append(n); }
    const a = el('div', 'acts');
    const o = el('button', 'btn primary', 'Open briefing'); o.type = 'button'; o.addEventListener('click', () => openDrawer(it.id)); a.append(o);
    const u = safe(it.url); if (u) { const s2 = el('a', 'btn', 'Cisco source ↗'); s2.href = u; s2.target = '_blank'; s2.rel = 'noopener'; a.append(s2); }
    box.append(a);
  }
  function when(date) { const d = Math.floor(ageDays(date)), w = el('span', 'when' + (d < 1 ? ' today' : d < 2 ? ' yday' : ''), relDay(date)); return w; }
  function card(it) {
    const li = el('li'), b = el('button', 'card' + (me.reads[it.id] ? ' read' : '')); b.type = 'button';
    const m = el('div', 'cm'); m.append(dot(it.area), AREA[it.area] ? AREA[it.area].short : it.area);
    if (it.status === 'Advisory') m.append(el('span', 'badge adv', 'Advisory'));
    else if (it.impact === 'High') m.append(el('span', 'badge hi', 'Big'));
    const cd = el('div', 'cd'); cd.append(when(it.date)); b.append(m, el('div', 'ct', it.title), cd);
    b.addEventListener('click', () => openDrawer(it.id)); li.append(b); return li;
  }
  function renderJustIn() {
    const ol = $('#justIn'); ol.replaceChildren();
    const lead = (bigOnes()[0] || {}).id;
    // Newest first, but minor ("Low") posts only fill spare slots, so real news isn't pushed out.
    const minorLast = (list) => list.filter((i) => i.impact !== 'Low').concat(list.filter((i) => i.impact === 'Low'));
    const wk = items.filter((i) => ageDays(i.date) <= 7 && i.id !== lead);
    const show = minorLast(items.filter((i) => i.id !== lead && ageDays(i.date) <= 42)).slice(0, 6);
    show.forEach((it) => ol.append(card(it)));
    $('#wkCount').textContent = wk.length ? `${wk.length} new this week` : '';
  }
  function renderAreaTiles() {
    const box = $('#areaTiles'); box.replaceChildren();
    AREAS.forEach((a) => {
      const inA = items.filter((i) => i.area === a.name && ageDays(i.date) <= 42); if (!inA.length) return;
      const wk = inA.filter((i) => ageDays(i.date) <= 7).length, adv = inA.filter((i) => i.status === 'Advisory').length;
      const b = el('button', 'tile'); b.type = 'button'; b.style.setProperty('--c', a.c);
      const top = el('div', 'tt'); top.append(el('span', 'tn', a.name), el('b', null, inA.length));
      const sub = el('div', 'ts'); sub.append(wk ? `${wk} this week` : 'Nothing new this week'); if (adv) sub.append(el('span', 'badge adv', `${adv} advisor${adv > 1 ? 'ies' : 'y'}`));
      b.append(top, sub); b.addEventListener('click', () => { setArea(a.name); openAll(true); });
      box.append(b);
    });
  }
  let allOpen = false;
  function openAll(scroll) {
    allOpen = true; $('#allBody').hidden = false; renderBrowse();
    if (scroll) $('#all').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  function renderBrowse() {
    const n = items.filter((i) => ageDays(i.date) <= 42).length, b = $('#browseBtn');
    b.hidden = allOpen; b.setAttribute('aria-expanded', String(allOpen));
    b.textContent = `Browse all ${n} updates from the last 6 weeks`;
  }
  $('#browseBtn').addEventListener('click', () => openAll(false));

  // ---------- filters + list ----------
  function renderChips() {
    const box = $('#areaChips'); box.replaceChildren();
    [{ name: 'All' }, ...AREAS].forEach((a) => {
      const inRange = items.filter((i) => !state.range || ageDays(i.date) <= state.range);
      const n = a.name === 'All' ? inRange.length : inRange.filter((i) => i.area === a.name).length; if (!n && state.area !== a.name) return;
      const b = el('button', 'chip' + (state.area === a.name ? ' on' : '')); b.type = 'button';
      if (a.c) b.append(dot(a.name)); b.append(a.name, el('small', null, n));
      b.addEventListener('click', () => setArea(a.name)); box.append(b);
    });
    const sel = $('#status'), cur = sel.value; sel.replaceChildren(new Option('Any status', ''));
    ['Advisory', 'Available now', 'Early access', 'Beta', 'Announced', 'Insight'].filter((s) => items.some((i) => i.status === s)).forEach((s) => sel.append(new Option(s, s)));
    sel.value = cur;
    $$('.tg').forEach((b) => b.classList.toggle('on', !!state[b.dataset.k]));
  }
  function setArea(a) { state.area = a; state.shown = PAGE; renderChips(); renderRadar(); renderList(); }
  $$('.tg').forEach((b) => b.addEventListener('click', () => { state[b.dataset.k] = !state[b.dataset.k]; state.shown = PAGE; renderChips(); renderList(); }));
  $('#range').addEventListener('change', (e) => { state.range = Number(e.target.value); state.shown = PAGE; renderChips(); renderList(); });
  $('#status').addEventListener('change', (e) => { state.status = e.target.value; state.shown = PAGE; renderList(); });
  $('#q').addEventListener('input', (e) => { state.q = e.target.value; state.shown = PAGE; if (state.q && !allOpen) openAll(false); renderList(); if (state.q && window.scrollY < 200) $('#all').scrollIntoView({ behavior: 'smooth' }); });
  $('#resetBtn').addEventListener('click', () => {
    Object.assign(state, { area: 'All', range: DEFAULT_RANGE, status: '', q: '', high: false, unread: false, starred: false, watch: false, shown: PAGE });
    $('#q').value = ''; $('#range').value = String(DEFAULT_RANGE); $('#status').value = ''; renderChips(); renderRadar(); renderList();
  });
  $('#more').addEventListener('click', () => { state.shown += PAGE; renderList(); });
  document.addEventListener('keydown', (e) => { if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) && $('#drawer').hidden && $('#modal').hidden) { e.preventDefault(); $('#q').focus(); } });

  function filtered() {
    const q = state.q.trim().toLowerCase();
    return items.filter((i) => {
      if (state.area !== 'All' && i.area !== state.area) return false;
      if (state.range && ageDays(i.date) > state.range) return false;
      if (state.status && i.status !== state.status) return false;
      if (state.high && i.impact !== 'High') return false;
      if (state.unread && me.reads[i.id]) return false;
      if (state.starred && !me.stars[i.id]) return false;
      if (state.watch && !watchHit(i)) return false;
      if (q && !(hay(i) + ' ' + i.talk.join(' ') + ' ' + (i.source || '')).includes(q)) return false;
      return true;
    });
  }
  function renderList() {
    const rows = filtered(); current = rows;
    const ul = $('#list'); ul.replaceChildren();
    $('#count').textContent = state.range ? `${rows.length} in the last ${state.range === 42 ? '6 weeks' : state.range + ' days'}` : `${rows.length} in total`;
    if (!rows.length) { ul.append(el('li', 'empty', 'Nothing matches. Try “Clear”.')); $('#more').hidden = true; return; }
    rows.slice(0, state.shown).forEach((it) => {
      const li = el('li', 'row' + (me.reads[it.id] ? ' read' : ''));
      const o = el('button', 'open'); o.type = 'button';
      o.append(dot(it.area), el('span', 'title', it.title));
      if (it.status === 'Advisory') o.append(el('span', 'badge adv', 'Advisory'));
      else if (it.impact === 'High') o.append(el('span', 'badge hi', 'Big'));
      o.addEventListener('click', () => openDrawer(it.id));
      const mid = el('div'); mid.append(o);
      const s = el('button', 'star' + (me.stars[it.id] ? ' on' : ''), me.stars[it.id] ? '★' : '☆'); s.type = 'button';
      s.setAttribute('aria-label', me.stars[it.id] ? 'Unstar' : 'Star'); s.addEventListener('click', () => toggleStar(it.id));
      const dt = el('div', 'date'); dt.append(when(it.date)); li.append(dt, mid, s); ul.append(li);
    });
    $('#more').hidden = rows.length <= state.shown;
  }
  function toggleStar(id) { if (me.stars[id]) delete me.stars[id]; else me.stars[id] = true; store.set('stars', me.stars); renderList(); if (openId === id) renderDrawer(id); }
  function setRead(id, v) { if (v) me.reads[id] = true; else delete me.reads[id]; store.set('reads', me.reads); }

  // ---------- side: radar, coming up, watchlist, health ----------
  const NS = 'http://www.w3.org/2000/svg';
  const sv = (tag, a, text) => { const e = document.createElementNS(NS, tag); for (const k in a) e.setAttribute(k, a[k]); if (text != null) e.textContent = text; return e; };
  // Tapping a radar dot shows a small preview of that update under the radar.
  const CAN_HOVER = matchMedia('(hover: hover) and (pointer: fine)').matches;
  const PEEK_HINT = () => el('p', 'tiny', CAN_HOVER ? 'Centre = newest. Bigger dot = bigger news. Hover a dot to preview, click to open.' : 'Centre = newest. Bigger dot = bigger news. Tap a dot for a preview.');
  let peekTimer;
  function hidePeek() { peeking = null; $$('#radar .blip.sel').forEach((y) => y.classList.remove('sel')); const box = $('#peek'); box.classList.remove('on'); box.replaceChildren(PEEK_HINT()); }
  function hidePeekSoon() { clearTimeout(peekTimer); peekTimer = setTimeout(hidePeek, 450); }
  let peeking = null;
  function peek(it) {
    if (peeking === it.id && $('#peek').classList.contains('on')) return;
    peeking = it.id;
    $$('#radar .blip.sel').forEach((x) => x.classList.remove('sel'));
    const dotEl = $(`#radar .blip[data-id="${CSS.escape(it.id)}"]`); if (dotEl) dotEl.classList.add('sel');
    const box = $('#peek'); box.replaceChildren();
    const m = el('div', 'cm'); m.append(dot(it.area), it.area, when(it.date));
    if (it.status === 'Advisory') m.append(el('span', 'badge adv', 'Advisory'));
    const t = el('div', 'pt', it.title);
    const a = el('div', 'pa'), o = el('button', 'btn primary', 'Open briefing'), x = el('button', 'btn', 'Close'); o.type = x.type = 'button';
    o.addEventListener('click', () => openDrawer(it.id));
    x.addEventListener('click', hidePeek);
    a.append(o, x); box.append(m, t, a); box.classList.add('on');
    const host = box.parentNode.getBoundingClientRect();
    if (dotEl) {
      const d = dotEl.getBoundingClientRect(), w = box.offsetWidth, h = box.offsetHeight;
      const cx = d.left + d.width / 2 - host.left, cy = d.top + d.height / 2 - host.top;
      const left = Math.max(8, Math.min(host.width - w - 8, cx - w / 2));
      const below = cy + 14 + h <= host.height - 6;
      box.style.left = left + 'px'; box.style.top = (below ? cy + 14 : Math.max(6, cy - h - 14)) + 'px';
    }
  }
  $('#peek').addEventListener('pointerenter', () => clearTimeout(peekTimer));
  $('#peek').addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') hidePeekSoon(); });
  hidePeek();
  if (!CAN_HOVER) $('#rdHint').textContent = 'tap a dot';
  function renderRadar() {
    const svg = $('#radar'); svg.replaceChildren();
    const C = 160, R = 120, step = (Math.PI * 2) / AREAS.length, start = -Math.PI / 2;
    [[40, '1 wk'], [80, '3 wks'], [120, '6 wks']].forEach(([r, l]) => { svg.append(sv('circle', { class: 'ring', cx: C, cy: C, r })); svg.append(sv('text', { class: 'rl', x: C + 3, y: C - r + 10 }, l)); });
    AREAS.forEach((a, i) => {
      const ang = start + i * step;
      svg.append(sv('line', { class: 'spoke', x1: C, y1: C, x2: C + R * Math.cos(ang), y2: C + R * Math.sin(ang) }));
      const mid = ang + step / 2, x = C + 140 * Math.cos(mid), y = C + 140 * Math.sin(mid);
      svg.append(sv('text', { class: 'sl', x, y: y + 3, 'text-anchor': 'middle' }, a.short));
    });
    const toR = (d) => (d <= 7 ? 8 + (d / 7) * 32 : d <= 21 ? 40 + ((d - 7) / 14) * 40 : 80 + ((Math.min(d, 42) - 21) / 21) * 40);
    items.filter((i) => ageDays(i.date) <= 42).forEach((it) => {
      const idx = AREAS.findIndex((a) => a.name === it.area);
      const ang = start + idx * step + step * (0.15 + 0.7 * hash(it.id)), r = toR(ageDays(it.date));
      const b = sv('circle', { class: 'blip' + (state.area !== 'All' && state.area !== it.area ? ' dim' : ''), cx: C + r * Math.cos(ang), cy: C + r * Math.sin(ang), r: it.impact === 'High' ? 6.5 : it.impact === 'Medium' ? 4.8 : 3.6, fill: colorOf(it.area), tabindex: '0', role: 'button', 'aria-label': it.title });
      b.append(sv('title', {}, `${it.title} (${fmtShort(it.date)})`));
      b.dataset.id = it.id;
      b.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') { clearTimeout(peekTimer); peek(it); } });
      b.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') hidePeekSoon(); });
      b.addEventListener('focus', () => peek(it));
      b.addEventListener('click', (e) => { if (e.pointerType === 'touch' || e.pointerType === 'pen') peek(it); else openDrawer(it.id); });
      b.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDrawer(it.id); } });
      svg.append(b);
    });
  }
  function renderComing() {
    const ul = $('#coming'); ul.replaceChildren();
    const m = new Date().toISOString().slice(0, 7);
    const rows = items.filter((i) => /^\d{4}-\d{2}/.test(i.next_date || '') && i.next_date.slice(0, 7) > m).sort((a, b) => a.next_date.localeCompare(b.next_date)).slice(0, 6);
    if (!rows.length) { ul.append(el('li', 'tiny', 'No dates announced right now.')); return; }
    rows.forEach((r) => { const li = el('li'), b = el('button'); b.type = 'button'; const txt = el('span', 'ct', r.title); b.append(el('span', 'w', r.next_when || fmtMonth(r.next_date)), txt); b.addEventListener('click', () => openDrawer(r.id)); li.append(b); ul.append(li); });
  }
  function renderWatch() {
    const box = $('#watchChips'); box.replaceChildren();
    if (!me.watch.length) { box.append(el('span', 'tiny', 'Updates that mention these words get tagged.')); return; }
    me.watch.forEach((w) => {
      const c = el('span', 'wchip'); const x = el('button', null, '×'); x.type = 'button'; x.setAttribute('aria-label', 'Remove ' + w);
      x.addEventListener('click', () => { me.watch = me.watch.filter((v) => v !== w); store.set('watch', me.watch); renderWatch(); renderList(); });
      c.append(`${w} (${items.filter((i) => hay(i).includes(w.toLowerCase())).length})`, x); box.append(c);
    });
  }
  $('#watchForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const words = $('#watchInput').value.split(',').map((s) => s.trim()).filter(Boolean);
    me.watch = Array.from(new Set([...me.watch, ...words])).slice(0, 30); store.set('watch', me.watch); $('#watchInput').value = ''; renderWatch(); renderList();
  });
  function renderHealth() {
    const ul = $('#health'); ul.replaceChildren();
    const f = (status && status.feeds) || [];
    if (!f.length) { ul.append(el('li', 'tiny', 'Source health appears after the first automatic check.')); return; }
    ul.append(el('li', null, `${f.filter((x) => x.ok).length} of ${f.length} Cisco sources reachable last check`));
    if (waiting) ul.append(el('li', 'tiny', status && status.ai_briefings
      ? `${waiting} more Cisco posts queued for a full briefing on the next check.`
      : `${waiting} more Cisco posts found, waiting for a full briefing (needs the AI key in GitHub).`));
    f.filter((x) => !x.ok).forEach((x) => ul.append(el('li', 'tiny', `Not reachable: ${x.name}`)));
    const sk = (status && Array.isArray(status.skipped)) ? status.skipped : [];
    if (sk.length) {
      const li = el('li'), d = el('details', 'skipped');
      d.append(el('summary', null, `${sk.length} Cisco post${sk.length > 1 ? 's' : ''} left out this week`));
      const list = el('ul');
      sk.forEach((x) => { const r = el('li'); r.append(el('span', 'when', fmtShort(x.date)), ' ', el('span', null, x.title), el('small', null, x.why)); list.append(r); });
      d.append(list, el('p', 'tiny', 'Only posts older than 30 days, links that lead off Cisco’s sites and security advisories below High are left out.'));
      li.append(d); ul.append(li);
    }
  }

  // ---------- briefing drawer ----------
  function plainText(it) {
    const L = [it.title, '', it.plain || it.summary, ''];
    if (it.glossary.length) { L.push('Key terms:'); it.glossary.forEach((g) => L.push(`- ${g.term}: ${g.meaning}`)); L.push(''); }
    L.push(`Source: ${it.url}`); return L.join('\n');
  }
  function block(title, ...kids) { const s = el('section', 'd-sec'); if (title) s.append(el('h3', null, title)); s.append(...kids.filter(Boolean)); return s; }
  function paneGlance(it) {
    const out = [];
    if (it.summary) out.push(el('p', 'lede', it.summary));
    if (it.numbers.length) { const g = el('div', 'd-nums'); it.numbers.slice(0, 4).forEach((x) => { const d = el('div', 'd-num'); d.append(el('b', null, x.value), el('span', null, x.label)); g.append(d); }); out.push(g); }
    if (it.customer_impact) { const f = el('div', 'fact'); f.append(el('small', null, 'Why it matters'), el('span', null, firstSentences(it.customer_impact, 1))); out.push(f); }
    return out;
  }
  function panePlain(it) {
    const box = el('div', 'plain'); box.append(el('p', null, it.plain));
    const out = [box];
    if (it.glossary.length) {
      const g = el('div', 'terms');
      it.glossary.forEach((x) => { const d = el('details', 'term'); d.append(el('summary', null, x.term), el('p', null, x.meaning)); g.append(d); });
      out.push(block('Words explained (tap one)', g));
    }
    return out;
  }
  function paneChange(it) {
    const out = [];
    if (it.problem) out.push(block('The problem', more(it.problem, 2)));
    if (it.before || it.now) {
      const bn = el('div', 'bn');
      if (it.before) { const b = el('div'); b.append(el('small', null, 'Before'), more(it.before, 2)); bn.append(b); }
      if (it.now) { const n = el('div', 'n'); n.append(el('small', null, 'Now'), more(it.now, 2)); bn.append(n); }
      out.push(block('Before → now', bn));
    }
    if (it.compare.length) {
      const tb = el('table', 'cmp'), thead = el('thead'), tr = el('tr'); tr.append(el('th', null, 'What'), el('th', null, 'Before'), el('th', null, 'Now')); thead.append(tr); tb.append(thead);
      const tbody = el('tbody'); it.compare.forEach((r) => { const row = el('tr'); row.append(el('td', null, r.aspect), el('td', null, r.before), el('td', null, r.now)); tbody.append(row); }); tb.append(tbody);
      const w = el('div', 'cmpw'); w.append(tb); out.push(block('Side by side', w));
    }
    if (it.details.length) {
      const ul = el('ul', 'ticks'), SHOW = 4;
      it.details.forEach((d, i) => { const li = el('li', null, d); if (i >= SHOW) li.hidden = true; ul.append(li); });
      const parts = [ul];
      if (it.details.length > SHOW) { const b = el('button', 'more', `Show all ${it.details.length}`); b.type = 'button'; b.addEventListener('click', () => { ul.querySelectorAll('li').forEach((li) => { li.hidden = false; }); b.remove(); }); parts.push(b); }
      out.push(block('The details that matter', ...parts));
    }
    if (it.next) out.push(block("What's next", more(it.next, 2)));
    return out;
  }
  function paneSell(it) {
    const out = [];
    if (it.customer_impact) out.push(block('Impact on customers', more(it.customer_impact, 2)));
    if (it.commercial) { const m = el('div', 'money'); m.append(more(it.commercial, 2)); out.push(block('Commercial angle', m, el('p', 'note', 'SE analysis to help you position it, not an official Cisco statement.'))); }
    if (it.buyers) out.push(block('Who to talk to', more(it.buyers, 2)));
    if (it.objection) { const o = el('div', 'obj'); o.append(more(it.objection, 3)); out.push(block('Questions they might ask', o)); }
    return out;
  }
  function paneTalk(it) {
    const out = [];
    if (it.talk.length) { const ol = el('ol', 'talk'); it.talk.forEach((tp) => { const li = el('li', null, tp), b = el('button', null, '⧉'); b.type = 'button'; b.title = 'Copy'; b.setAttribute('aria-label', 'Copy talking point'); b.addEventListener('click', () => copy(tp, 'Talking point copied')); li.append(b); ol.append(li); }); out.push(...ol.childElementCount ? [ol] : []); }
    return out;
  }
  function renderDrawer(id) {
    const it = items.find((i) => i.id === id); if (!it) return;
    const body = $('#dBody'); body.replaceChildren(); body.scrollTop = 0;
    const list = current.some((i) => i.id === id) ? current : items, idx = list.findIndex((i) => i.id === id);
    $('#dPos').textContent = `${idx + 1} of ${list.length}`;
    $('#dPrev').disabled = idx <= 0; $('#dNext').disabled = idx >= list.length - 1;
    $('#dPrev').onclick = () => idx > 0 && openDrawer(list[idx - 1].id, true);
    $('#dNext').onclick = () => idx < list.length - 1 && openDrawer(list[idx + 1].id, true);

    const head = el('header', 'd-head'); head.append(tagsFor(it));
    const h = el('h2', null, it.title); h.id = 'dTitle'; head.append(h);
    head.append(el('p', 'prod', `${fmt(it.date)}${it.product ? ' · ' + it.product : ''}`));

    body.append(head);
    const parts = [['At a glance', paneGlance(it)], ['Plain English', it.plain ? panePlain(it) : []], ['What changed', paneChange(it)], ['Selling it', paneSell(it)], ['Talking points', paneTalk(it)]];
    parts.forEach(([title, kids]) => { if (!kids.length) return; const sec = el('section', 'part'); sec.append(el('h2', 'part-h', title), ...kids); body.append(sec); });

    const foot = el('div', 'd-foot'), u = safe(it.url);
    if (u) { const a = el('a', 'btn primary', `Cisco source ↗`); a.href = u; a.target = '_blank'; a.rel = 'noopener'; foot.append(a); }
    (Array.isArray(it.sources) ? it.sources : []).forEach((x) => {
      const su = safe(x && x.url); if (!su) return;
      const b = el('a', 'btn', `Also on ${x.name || 'Cisco'} ↗`); b.href = su; b.target = '_blank'; b.rel = 'noopener'; foot.append(b);
    });
    const st = el('button', 'btn' + (me.stars[it.id] ? ' on' : ''), me.stars[it.id] ? '★ Starred' : '☆ Star'); st.type = 'button'; st.addEventListener('click', () => toggleStar(it.id));
    const rd = el('button', 'btn', 'Mark unread'); rd.type = 'button'; rd.addEventListener('click', () => { setRead(it.id, false); renderList(); toast('Marked unread'); });
    const ln = el('button', 'btn', 'Copy link'); ln.type = 'button'; ln.addEventListener('click', () => copy(location.href.split('#')[0] + '#u-' + it.id, 'Link copied'));
    foot.append(st, rd, ln); body.append(foot);
    $('#dJump').replaceChildren();
  }
  function openDrawer(id, keep) {
    if (!items.some((i) => i.id === id)) return;
    if (!keep && $('#drawer').hidden) lastFocus = document.activeElement;
    openId = id; renderDrawer(id); setRead(id, true);
    $('#scrim').hidden = false; $('#drawer').hidden = false; document.body.style.overflow = 'hidden';
    try { history.replaceState(null, '', '#u-' + id); } catch { /* ignore */ }
    if (!keep) $('#dClose').focus();
    renderList();
  }
  function closeDrawer() {
    $('#scrim').hidden = true; $('#drawer').hidden = true; document.body.style.overflow = ''; openId = null;
    try { history.replaceState(null, '', location.pathname + location.search); } catch { /* ignore */ }
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }
  $('#dClose').addEventListener('click', closeDrawer); $('#scrim').addEventListener('click', closeDrawer);
  function routeFromHash() { if (location.hash.startsWith('#u-')) openDrawer(location.hash.slice(3)); }
  addEventListener('hashchange', routeFromHash);

  // ---------- modal: quiz + weekly brief ----------
  function openModal(title, render) { $('#mTitle').textContent = title; render(); $('#modal').hidden = false; $('#mClose').focus(); }
  function closeModal() { $('#modal').hidden = true; }
  $('#mClose').addEventListener('click', closeModal);
  $('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); });
  document.addEventListener('keydown', (e) => {
    if (!$('#modal').hidden) { if (e.key === 'Escape') closeModal(); return; }
    if ($('#drawer').hidden) return;
    if (e.key === 'Escape') closeDrawer();
    if (e.key === 'ArrowRight' && !$('#dNext').disabled && !/INPUT|TEXTAREA/.test(document.activeElement.tagName)) $('#dNext').click();
    if (e.key === 'ArrowLeft' && !$('#dPrev').disabled && !/INPUT|TEXTAREA/.test(document.activeElement.tagName)) $('#dPrev').click();
  });

  let deck = [], qi = 0, shown = false;
  $('#quizBtn').addEventListener('click', () => {
    const pool = items.filter((i) => i.summary && ageDays(i.date) <= 42);
    deck = pool.filter((i) => !me.known[i.id]).concat(pool.filter((i) => me.known[i.id])).slice(0, 15); qi = 0; shown = false;
    if (!deck.length) { toast('Nothing to quiz yet'); return; }
    openModal('Quiz me', renderQuiz);
  });
  function renderQuiz() {
    const b = $('#mBody'); b.replaceChildren();
    if (qi >= deck.length) { b.append(el('p', 'q-q', 'Deck done. Nice work, Ali.'), el('p', 'muted', `${deck.filter((i) => me.known[i.id]).length} of ${deck.length} marked as known.`)); return; }
    const it = deck[qi], prod = (it.product || it.area).split(',')[0];
    b.append(el('div', 'q-meta', `Card ${qi + 1} of ${deck.length} · ${it.area} · ${fmt(it.date)}`), el('div', 'q-q', it.status === 'Advisory' ? `What's the security advisory for ${prod}?` : `What's new with ${prod}?`));
    const btns = el('div', 'm-btns');
    if (!shown) {
      b.append(el('p', 'muted', 'Say your answer out loud as you would to a customer, then reveal.'));
      const r = el('button', 'btn primary', 'Reveal answer'); r.type = 'button'; r.addEventListener('click', () => { shown = true; renderQuiz(); }); btns.append(r);
    } else {
      const a = el('div', 'q-ans'); a.append(el('h4', null, it.title), el('p', null, it.summary)); if (it.pitch) a.append(el('p', 'muted', 'Pitch: ' + it.pitch)); b.append(a);
      const k = el('button', 'btn primary', 'I knew it'), n = el('button', 'btn', 'Review again later'), o = el('button', 'btn', 'Open briefing'); k.type = n.type = o.type = 'button';
      k.addEventListener('click', () => { me.known[it.id] = true; store.set('known', me.known); qi++; shown = false; renderQuiz(); });
      n.addEventListener('click', () => { delete me.known[it.id]; store.set('known', me.known); qi++; shown = false; renderQuiz(); });
      o.addEventListener('click', () => { closeModal(); openDrawer(it.id); });
      btns.append(k, n, o);
    }
    b.append(btns);
  }

  function briefText(mode, days) {
    const rows = items.filter((i) => ageDays(i.date) <= days).sort((a, b) => (IMPACT[b.impact] || 0) - (IMPACT[a.impact] || 0) || byNewest(a, b));
    if (!rows.length) return 'No Cisco updates in this period.';
    const L = [mode === 'plain' ? `Cisco: what's new this week, in plain English (${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })})` : `Cisco Radar: this week's updates (${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })})`, ''];
    AREAS.forEach((a) => {
      const g = rows.filter((r) => r.area === a.name); if (!g.length) return;
      L.push(a.name.toUpperCase());
      g.forEach((r) => {
        L.push(`• ${r.title}${r.impact === 'High' ? ' (high impact)' : ''}`);
        if (mode === 'plain') L.push(`  ${firstSentences(r.plain || r.summary, 3)}`);
        else { if (r.summary) L.push(`  ${r.summary}`); if (r.talk[0]) L.push(`  Talking point: ${r.talk[0]}`); }
        L.push(`  ${r.url}`);
      });
      L.push('');
    });
    L.push('Shared from Ali Adnan’s Cisco Radar'); return L.join('\n');
  }
  $('#briefBtn').addEventListener('click', () => {
    let mode = 'se', days = 7;
    openModal('Weekly brief', function draw() {
      const b = $('#mBody'); b.replaceChildren();
      const seg = el('div', 'seg');
      [['se', 'For SEs'], ['plain', 'Plain English (for account managers)']].forEach(([v, l]) => { const x = el('button', mode === v ? 'on' : '', l); x.type = 'button'; x.addEventListener('click', () => { mode = v; draw(); }); seg.append(x); });
      const seg2 = el('div', 'seg');
      [[7, 'Last 7 days'], [14, 'Last 14 days']].forEach(([v, l]) => { const x = el('button', days === v ? 'on' : '', l); x.type = 'button'; x.addEventListener('click', () => { days = v; draw(); }); seg2.append(x); });
      const txt = briefText(mode, days), pre = el('pre', 'brief-pre', txt);
      const btns = el('div', 'm-btns'), c = el('button', 'btn primary', 'Copy brief'); c.type = 'button'; c.addEventListener('click', () => copy(txt, 'Brief copied. Paste it into Webex, Teams or email.')); btns.append(c);
      const row = el('div'); row.style.display = 'flex'; row.style.gap = '8px'; row.style.flexWrap = 'wrap'; row.append(seg, seg2);
      b.append(row, pre, btns);
    });
  });

  function renderAll() { renderScan(); renderLead(); renderJustIn(); renderAreaTiles(); renderBrowse(); renderChips(); renderList(); renderRadar(); renderComing(); renderWatch(); renderHealth(); }
  setInterval(() => { if (document.visibilityState === 'visible' && $('#drawer').hidden && $('#modal').hidden) load(); }, 10 * 60 * 1000);
  load();
}
