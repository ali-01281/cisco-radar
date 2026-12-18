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
  const firstSentences = (s, n) => (String(s || '').match(/[^.!?]+[.!?]+/g) || [s || '']).slice(0, n).map((x) => x.trim()).join(' ');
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
  const th = store.get('theme', null); if (th) document.documentElement.dataset.theme = th;
  $('#themeBtn').addEventListener('click', () => {
    const cur = document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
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
  const WINDOW = 14; // days that count as "recent" for the biggest-news card
  function bigOnes() {
    const recent = items.filter((i) => i.impact === 'High' && ageDays(i.date) <= WINDOW);
    const pool = recent.length ? recent : items.filter((i) => i.impact === 'High');
    return pool.sort((a, b) => (a.status === 'Advisory') - (b.status === 'Advisory') || byNewest(a, b));
  }
  function renderLead() {
    const big = bigOnes(), it = big[0] || items[0], box = $('#lead'); box.replaceChildren(); if (!it) return;
    const inWindow = ageDays(it.date) <= WINDOW;
    const k = el('div', 'kicker'); k.append(inWindow ? `Biggest news · last ${WINDOW} days` : 'Latest big news', el('span', 'sep', `· ${it.area} · ${fmt(it.date)}`));
    box.append(k, el('h1', null, it.title));
    if (it.summary) box.append(el('p', 'sum', it.summary));
    if (it.plain) { const p = el('p', 'plainp'); p.append(el('b', null, 'In plain English: '), firstSentences(it.plain, 2)); box.append(p); }
    if (it.customer_impact) { const w = el('p', 'why'); w.append(el('b', null, 'Why it matters: '), it.customer_impact); box.append(w); }
    if (it.numbers.length) { const n = el('div', 'nums'); it.numbers.slice(0, 3).forEach((x) => { const d = el('div', 'num'); d.append(el('b', null, x.value), el('span', null, x.label)); n.append(d); }); box.append(n); }
    const a = el('div', 'acts');
    const o = el('button', 'btn primary', 'Open full briefing'); o.type = 'button'; o.addEventListener('click', () => openDrawer(it.id)); a.append(o);
    if (it.pitch) { const p = el('button', 'btn', 'Copy pitch'); p.type = 'button'; p.addEventListener('click', () => copy(it.pitch, 'Pitch copied')); a.append(p); }
    const u = safe(it.url); if (u) { const s = el('a', 'btn', 'Cisco source ↗'); s.href = u; s.target = '_blank'; s.rel = 'noopener'; a.append(s); }
    box.append(a);
    const others = big.filter((x) => x !== it && ageDays(x.date) <= WINDOW).sort(byNewest).slice(0, 4);
    if (others.length) {
      const wrap = el('div', 'also'); wrap.append(el('div', 'also-h', `Also big in the last ${WINDOW} days`));
      const ul = el('ul');
      others.forEach((x) => { const li = el('li'), b = el('button', null, x.title); b.type = 'button'; b.addEventListener('click', () => openDrawer(x.id)); li.append(dot(x.area), b, el('span', 'muted', ` · ${fmtShort(x.date)}`)); ul.append(li); });
      wrap.append(ul); box.append(wrap);
    }
  }
  function renderJustIn() {
    const ol = $('#justIn'); ol.replaceChildren();
    items.slice(0, 7).forEach((it) => {
      const li = el('li'), b = el('button'); b.type = 'button';
      const m = el('div', 'm'); m.append(dot(it.area), `${relDay(it.date)} · ${it.area}${it.impact === 'High' ? ' · High impact' : ''}`);
      b.append(m, el('div', 't', it.title)); b.addEventListener('click', () => openDrawer(it.id));
      li.append(b); ol.append(li);
    });
  }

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
  $('#q').addEventListener('input', (e) => { state.q = e.target.value; state.shown = PAGE; renderList(); if (state.q && window.scrollY < 200) $('#all').scrollIntoView({ behavior: 'smooth' }); });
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
      o.append(el('div', 'title', it.title)); if (it.summary) o.append(el('div', 's', it.summary));
      o.addEventListener('click', () => openDrawer(it.id));
      const mid = el('div'); mid.append(o, tagsFor(it));
      const s = el('button', 'star' + (me.stars[it.id] ? ' on' : ''), me.stars[it.id] ? '★' : '☆'); s.type = 'button';
      s.setAttribute('aria-label', me.stars[it.id] ? 'Unstar' : 'Star'); s.addEventListener('click', () => toggleStar(it.id));
      li.append(el('div', 'date', relDay(it.date)), mid, s); ul.append(li);
    });
    $('#more').hidden = rows.length <= state.shown;
  }
  function toggleStar(id) { if (me.stars[id]) delete me.stars[id]; else me.stars[id] = true; store.set('stars', me.stars); renderList(); if (openId === id) renderDrawer(id); }
  function setRead(id, v) { if (v) me.reads[id] = true; else delete me.reads[id]; store.set('reads', me.reads); }

  // ---------- side: radar, coming up, watchlist, health ----------
  const NS = 'http://www.w3.org/2000/svg';
  const sv = (tag, a, text) => { const e = document.createElementNS(NS, tag); for (const k in a) e.setAttribute(k, a[k]); if (text != null) e.textContent = text; return e; };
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
      b.addEventListener('click', () => openDrawer(it.id)); b.addEventListener('keydown', (e) => { if (e.key === 'Enter') openDrawer(it.id); });
      svg.append(b);
    });
  }
  function renderComing() {
    const ul = $('#coming'); ul.replaceChildren();
    const m = new Date().toISOString().slice(0, 7);
    const rows = items.filter((i) => /^\d{4}-\d{2}/.test(i.next_date || '') && i.next_date.slice(0, 7) >= m).sort((a, b) => a.next_date.localeCompare(b.next_date)).slice(0, 6);
    if (!rows.length) { ul.append(el('li', 'tiny', 'No dates announced right now.')); return; }
    rows.forEach((r) => { const li = el('li'), b = el('button'); b.type = 'button'; const txt = el('span'); txt.append(el('b', null, (r.product || '').split(',')[0]), el('br'), el('small', 'muted', r.next.length > 90 ? r.next.slice(0, 88) + '…' : r.next)); b.append(el('span', 'w', r.next_when || fmtMonth(r.next_date)), txt); b.addEventListener('click', () => openDrawer(r.id)); li.append(b); ul.append(li); });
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
  }

  // ---------- briefing drawer ----------
  function sec(id, title, ...kids) { const s = el('section', 'd-sec'); s.id = 'd-' + id; s.append(el('h3', null, title), ...kids); return s; }
  function plainText(it) {
    const L = [it.title, '', it.plain || it.summary, ''];
    if (it.glossary.length) { L.push('Key terms:'); it.glossary.forEach((g) => L.push(`- ${g.term}: ${g.meaning}`)); L.push(''); }
    L.push(`Source: ${it.url}`); return L.join('\n');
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
    if (it.summary) head.append(el('p', 'sum', it.summary));
    head.append(el('p', 'prod', `${fmt(it.date)}${it.product ? ' · ' + it.product : ''}`));
    body.append(head);
    if (it.numbers.length) { const g = el('div', 'd-nums'); it.numbers.forEach((x) => { const d = el('div', 'd-num'); d.append(el('b', null, x.value), el('span', null, x.label)); g.append(d); }); body.append(g); }

    const jumps = [];
    if (it.plain) {
      const box = el('div', 'plain'); box.append(el('p', null, it.plain));
      if (it.glossary.length) {
        const dl = el('dl', 'gloss');
        it.glossary.forEach((g) => { const row = el('div'); row.append(el('dt', null, g.term), el('dd', null, g.meaning)); dl.append(row); });
        box.append(dl);
      }
      const a = el('div', 'acts'); const c = el('button', 'btn', 'Copy for an account manager'); c.type = 'button'; c.addEventListener('click', () => copy(plainText(it), 'Plain-English version copied')); a.append(c); box.append(a);
      body.append(sec('plain', 'In plain English (no technical knowledge needed)', box)); jumps.push(['plain', 'Plain English']);
    }
    if (it.problem) { body.append(sec('problem', 'The problem', el('p', null, it.problem))); jumps.push(['problem', 'Problem']); }
    if (it.before || it.now) {
      const bn = el('div', 'bn');
      if (it.before) { const b = el('div'); b.append(el('small', null, 'Before'), el('p', null, it.before)); bn.append(b); }
      if (it.now) { const n = el('div', 'n'); n.append(el('small', null, 'Now: what actually changed'), el('p', null, it.now)); bn.append(n); }
      const parts = [bn];
      if (it.compare.length) {
        const tb = el('table', 'cmp'), thead = el('thead'), tr = el('tr'); tr.append(el('th', null, 'What'), el('th', null, 'Before'), el('th', null, 'Now')); thead.append(tr); tb.append(thead);
        const tbody = el('tbody'); it.compare.forEach((r) => { const row = el('tr'); row.append(el('td', null, r.aspect), el('td', null, r.before), el('td', null, r.now)); tbody.append(row); }); tb.append(tbody);
        const w = el('div', 'cmpw'); w.append(tb); parts.push(w);
      }
      body.append(sec('change', 'Before → now', ...parts)); jumps.push(['change', 'Before → now']);
    }
    if (it.details.length) { const ul = el('ul'); it.details.forEach((d) => ul.append(el('li', null, d))); body.append(sec('details', 'The details that matter', ul)); jumps.push(['details', 'Details']); }
    if (it.customer_impact) body.append(sec('impact', 'Impact on customers', el('p', null, it.customer_impact)));
    if (it.commercial) {
      const m = el('div', 'money'); m.append(el('p', null, it.commercial));
      body.append(sec('sell', 'Commercial angle', m, el('p', 'note', 'SE analysis to help you position it, not an official Cisco statement.'))); jumps.push(['sell', 'Selling it']);
    }
    if (it.buyers) body.append(sec('buyers', 'Who to talk to', el('p', null, it.buyers)));
    if (it.talk.length || it.objection) {
      const parts = [];
      if (it.talk.length) { const ol = el('ol', 'talk'); it.talk.forEach((tp) => { const li = el('li', null, tp), b = el('button', null, '⧉'); b.type = 'button'; b.title = 'Copy'; b.setAttribute('aria-label', 'Copy talking point'); b.addEventListener('click', () => copy(tp, 'Talking point copied')); li.append(b); ol.append(li); }); parts.push(ol); }
      if (it.objection) { const o = el('div', 'obj'); o.append(el('b', null, 'If they push back: '), it.objection); parts.push(o); }
      body.append(sec('talk', 'SE talking points', ...parts)); jumps.push(['talk', 'Talking points']);
    }
    if (it.pitch) {
      const p = el('div', 'pitch'); p.append(el('p', null, it.pitch));
      const a = el('div', 'acts'), c = el('button', 'btn', 'Copy pitch'), pr = el('button', 'btn', 'Practise: hide it'); c.type = pr.type = 'button';
      c.addEventListener('click', () => copy(it.pitch, 'Pitch copied'));
      pr.addEventListener('click', () => { const on = p.classList.toggle('hidden-text'); pr.textContent = on ? 'Reveal' : 'Practise: hide it'; });
      a.append(c, pr); p.append(a); body.append(sec('pitch', 'Your 30-second pitch', p)); jumps.push(['pitch', 'Pitch']);
    }
    if (it.next) body.append(sec('next', "What's next", el('p', null, it.next)));
    const foot = el('div', 'd-foot'), u = safe(it.url);
    if (u) { const a = el('a', 'btn primary', `Read the Cisco source ↗`); a.href = u; a.target = '_blank'; a.rel = 'noopener'; foot.append(a); }
    (Array.isArray(it.sources) ? it.sources : []).forEach((x) => {
      const su = safe(x && x.url); if (!su) return;
      const b = el('a', 'btn', `Also on ${x.name || 'Cisco'} ↗`); b.href = su; b.target = '_blank'; b.rel = 'noopener'; foot.append(b);
    });
    const st = el('button', 'btn' + (me.stars[it.id] ? ' on' : ''), me.stars[it.id] ? '★ Starred' : '☆ Star'); st.type = 'button'; st.addEventListener('click', () => toggleStar(it.id));
    const rd = el('button', 'btn', 'Mark as unread'); rd.type = 'button'; rd.addEventListener('click', () => { setRead(it.id, false); renderList(); toast('Marked unread'); });
    const ln = el('button', 'btn', 'Copy link'); ln.type = 'button'; ln.addEventListener('click', () => copy(location.href.split('#')[0] + '#u-' + it.id, 'Link copied'));
    foot.append(st, rd, ln); body.append(foot);

    const jb = $('#dJump'); jb.replaceChildren();
    jumps.forEach(([id, label]) => { const b = el('button', null, label); b.type = 'button'; b.addEventListener('click', () => { const s = document.getElementById('d-' + id); if (s) body.scrollTop = s.offsetTop - 10; }); jb.append(b); });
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

  function renderAll() { renderScan(); renderLead(); renderJustIn(); renderChips(); renderList(); renderRadar(); renderComing(); renderWatch(); renderHealth(); }
  setInterval(() => { if (document.visibilityState === 'visible' && $('#drawer').hidden && $('#modal').hidden) load(); }, 10 * 60 * 1000);
  load();
}
