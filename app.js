(() => {
'use strict';
// Encrypted feed (ciphertext only). Decrypted here with WebCrypto; nothing readable is published.
const FEED = 'https://gist.githubusercontent.com/noxtom3000/c555d48709d596ffb0507ec86ee737ac/raw/phone-feed.enc.json';
const K_PASS = 'tb_passcode', K_LAST = 'tb_last';
const STALE_MS = 75 * 60 * 1000, REFRESH_MS = 60000;
const $ = id => document.getElementById(id);
let pass = null, busy = false, timer = null;

const b64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
async function decrypt(env, passcode) {
  const enc = new TextEncoder();
  const base = await crypto.subtle.importKey('raw', enc.encode(passcode), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({name: 'PBKDF2', salt: b64(env.salt), iterations: env.iter, hash: 'SHA-256'},
    base, {name: 'AES-GCM', length: 256}, false, ['decrypt']);
  const pt = await crypto.subtle.decrypt({name: 'AES-GCM', iv: b64(env.iv)}, key, b64(env.ct));
  return JSON.parse(new TextDecoder().decode(pt));
}
async function fetchEnv() {
  const r = await fetch(`${FEED}?t=${Date.now()}`);
  if (!r.ok) throw new Error('feed HTTP ' + r.status);
  return r.json();
}

const nf = (d, signed) => new Intl.NumberFormat('en-US', {style: 'currency', currency: 'USD', minimumFractionDigits: d, maximumFractionDigits: d, signDisplay: signed ? 'exceptZero' : 'auto'});
const money = (v, signed = false, d = 2) => v == null ? '—' : nf(d, signed).format(v);
const price = v => v == null ? '—' : money(v, false, v >= 100 ? 2 : v >= 1 ? 3 : 5);
const cls = v => v > 0 ? 'up' : v < 0 ? 'down' : 'muted';
const set = (id, text, c) => { const e = $(id); e.textContent = text; if (c !== undefined) e.className = e.className.replace(/\b(up|down|muted|side)\b/g, '').trim() + ' ' + c; };
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
const trendHtml = t => { const m = {up: ['▲ up', 'up'], down: ['▼ down', 'down'], sideways: ['● sideways', 'side']}[t] || ['n/a', 'muted']; return `<span class="tr ${m[1]}">${m[0]}</span>`; };
const chgHtml = v => v == null ? '' : `<span class="chg ${cls(v)}">${v > 0 ? '+' : ''}${v.toFixed(2)}%</span>`;
const hm = sec => viennaTime(sec * 1000) + ((viennaDay(sec * 1000) === viennaDay(Date.now())) ? '' : ' ' + viennaDay(sec * 1000));
const SESS = {'pre-market': 'PRE-MARKET', 'regular': 'OPEN', 'after-hours': 'AFTER-HOURS', 'closed': 'CLOSED'};
const pct = v => (v == null ? '' : ` (${v > 0 ? '+' : ''}${v}%)`);
const viennaTime = ms => new Intl.DateTimeFormat('en-GB', {timeZone: 'Europe/Bratislava', hour: '2-digit', minute: '2-digit', hour12: false}).format(ms);
const viennaDay = ms => new Intl.DateTimeFormat('en-GB', {timeZone: 'Europe/Bratislava', day: 'numeric', month: 'short'}).format(ms);

function teamLine(t) {
  return `P&amp;L since start <b class="${cls(t.pnl)}">${money(t.pnl, true)}${pct(t.pnl_pct)}</b> · realized <b>${money(t.realized, true)}</b> / open <b>${money(t.unrealized ?? t.open_pnl, true)}</b> · closed trades <b>${t.trades}</b>`;
}
function coinRows(list, plain) {
  return list.map(c => `<div class="row"><span class="sym">${esc(plain ? c.symbol : c.symbol.replace('/USD', ''))}</span><span class="r"><span class="px">${price(c.price)}</span>${trendHtml(c.trend)}</span></div>`).join('');
}

function quoteRows(list, stock) {
  return list.map(c => {
    const asof = c.as_of_epoch ? hm(c.as_of_epoch) : null;
    const src = stock && c.source_label ? ' · ' + c.source_label : '';
    const sub = c.stale ? `<span class="down">⚠ STALE · last price ${asof || 'unknown'}</span>`
      : asof ? `as of ${asof} CET${src}` : '';
    const nm = stock ? c.symbol : c.symbol.replace('/USD', '');
    return `<div class="row2"><div class="row"><span class="sym">${esc(nm)}</span><span class="r"><span class="px">${price(c.price)}</span>${chgHtml(c.chg_pct)}${trendHtml(c.trend)}</span></div><div class="asof">${sub}</div></div>`;
  }).join('');
}
function stopHtml(p) {
  const q = p.protection;
  if (!q) return '';
  if (q.state === 'ok') return `<span class="up">🛡 stop ${price(q.stop)} (GTC)</span>`;
  if (q.state === 'exiting') return `<span class="down">⏳ SELL ORDER QUEUED — ${(q.exit_tif || []).includes('opg') ? 'sells at the market open' : 'selling at market'}</span>`;
  if (q.state === 'day_only') return `<span class="down">⚠ stop ${price(q.stop)} expires today (day order)</span>`;
  if (q.state === 'partial') return `<span class="down">⚠ PARTIAL STOP — ${q.qty_covered} of ${p.qty} shares covered</span>`;
  return '<span class="down">⚠ NO STOP</span>';
}
function marketLine(m) {
  if (!m) return '';
  const nx = m.next_open ? Date.parse(m.next_open) : null;
  const opens = nx ? ` · next open ${hm(nx / 1000)} CET` : '';
  const what = {'pre-market': 'Pre-market trading — prices are live pre-market trades', 'regular': 'Market open', 'after-hours': 'After-hours trading', 'closed': 'Market closed — prices are the last trades'}[m.session] || m.session;
  return `<b>${SESS[m.session] || esc(m.session)}</b> · ${what}${m.session === 'regular' ? '' : opens}`;
}

function render(d) {
  const ts = d.as_of_epoch * 1000, age = Date.now() - ts;
  set('equity', money(d.account.equity)); set('cash', money(d.account.cash));
  set('day', money(d.account.day_pnl, true), cls(d.account.day_pnl));
  set('total', money(d.total.pnl, true), cls(d.total.pnl));
  const st = (d.regime && d.regime.state || '').toLowerCase(), m = $('mood');
  const k = st.includes('off') ? 'off' : st.includes('on') ? 'on' : 'neu';
  m.className = 'mood ' + k;
  const label = {off: 'RISK-OFF', neu: 'NEUTRAL', on: 'RISK-ON'}[k];
  m.textContent = `Market mood: ${label}` + (d.regime && d.regime.text ? ` — ${d.regime.text}` : '');
  set('cBal', money(d.crypto.balance)); $('cPnl').innerHTML = teamLine(d.crypto); $('coins').innerHTML = quoteRows(d.coins, false);
  const kr = d.kraken || {};
  set('kBal', money(kr.balance));
  $('kInfo').innerHTML = `P&amp;L since start <b class="${cls(kr.pnl)}">${money(kr.pnl, true)}${pct(kr.pnl_pct)}</b> · realized <b>${money(kr.realized, true)}</b> / open <b>${money(kr.open_pnl, true)}</b> · closed trades <b>${kr.trades ?? 0}</b> · fake money`;
  const kp = kr.open_positions || [];
  $('kPos').innerHTML = kp.length ? kp.map(p => `<div class="row"><span class="sym">${esc(p.symbol)}</span><span class="r">${p.qty} @ ${price(p.price)}<b class="${cls(p.unrealized)}">${money(p.unrealized, true)}</b></span></div>`).join('') : '<div class="sub">No open practice trades</div>';
  set('sBal', money(d.stock.balance)); $('sPnl').innerHTML = teamLine(d.stock); $('stocks').innerHTML = quoteRows(d.stocks, true); $('mkt').innerHTML = marketLine(d.market);
  const ps = (d.positions || []);
  $('posHead').hidden = !ps.length;
  $('positions').innerHTML = ps.map(p => `<div class="pos"><div class="l1"><span>${esc(p.symbol)}</span><span class="${cls(p.unrealized)}">${money(p.unrealized, true)}${pct(p.unrealized_pct)}</span></div><div class="l2">${p.qty} × ${price(p.price)} = ${money(p.qty * p.price)} · cost ${money(p.qty * p.entry)} · entry ${price(p.entry)}</div><div class="l2">${p.chg_today_pct == null ? '' : 'today ' + (p.chg_today_pct > 0 ? '+' : '') + p.chg_today_pct + '% · '}${stopHtml(p)}</div></div>`).join('');
  const sc = d.schedule || {};
  $('sched').innerHTML = `Crypto bots hourly at :05 · last <b>${esc(sc.crypto_last || '—')}</b><br>Stock bots weekdays 15:45–21:45 · next <b>${esc(sc.stock_next || '—')}</b>`;
  const today = viennaDay(Date.now()) === viennaDay(ts);
  $('upd').textContent = viennaTime(ts) + (today ? '' : ' (' + viennaDay(ts) + ')');
  const s = $('stale');
  s.hidden = age <= STALE_MS;
  if (!s.hidden) s.textContent = `⚠ Data is ${Math.floor(age / 60000)} min old — the bots' publisher may be offline.`;
}

function show(which) { $('lock').hidden = which !== 'lock'; $('app').hidden = which !== 'app'; }
function setErr(msg) { const e = $('err'); e.hidden = !msg; e.textContent = msg || ''; }

async function load(manual) {
  if (busy || !pass) return; busy = true; $('refresh').classList.add('spin');
  try {
    const env = await fetchEnv();
    let d;
    try { d = await decrypt(env, pass); } catch (e) { throw Object.assign(new Error('decrypt'), {bad: true}); }
    try { localStorage.setItem(K_LAST, JSON.stringify(d)); } catch (e) {}
    setErr(''); render(d);
  } catch (e) {
    if (e.bad) { localStorage.removeItem(K_PASS); localStorage.removeItem(K_LAST); pass = null; lock('Wrong passcode, or the feed changed. Enter it again.'); }
    else setErr('Could not refresh (' + (e.message || 'offline') + '). Showing the last data.');
  } finally { busy = false; $('refresh').classList.remove('spin'); }
}

function lock(msg) { show('lock'); $('lockMsg').textContent = msg || ''; $('pass').value = ''; clearInterval(timer); }
function start() {
  show('app');
  try { const last = JSON.parse(localStorage.getItem(K_LAST) || 'null'); if (last) render(last); } catch (e) {}
  load(); clearInterval(timer); timer = setInterval(load, REFRESH_MS);
}

$('lockForm').addEventListener('submit', async ev => {
  ev.preventDefault();
  const p = $('pass').value.trim(); if (!p) return;
  $('lockMsg').textContent = 'Checking…';
  try {
    const d = await decrypt(await fetchEnv(), p);
    pass = p; localStorage.setItem(K_PASS, p); localStorage.setItem(K_LAST, JSON.stringify(d)); start();
  } catch (e) { $('lockMsg').textContent = e instanceof TypeError || /feed/.test(e.message) ? 'Could not reach the feed. Try again.' : 'Wrong passcode.'; }
});
$('refresh').addEventListener('click', () => load(true));
$('forget').addEventListener('click', e => { e.preventDefault(); localStorage.removeItem(K_PASS); localStorage.removeItem(K_LAST); pass = null; lock(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });

// pull to refresh
let y0 = null;
addEventListener('touchstart', e => { y0 = window.scrollY <= 0 ? e.touches[0].clientY : null; }, {passive: true});
addEventListener('touchmove', e => { if (y0 != null) $('ptr').classList.toggle('show', e.touches[0].clientY - y0 > 40); }, {passive: true});
addEventListener('touchend', e => { if (y0 != null && e.changedTouches[0].clientY - y0 > 80) load(true); $('ptr').classList.remove('show'); y0 = null; });

// optional one-time setup link: https://site/#k=PASSCODE  (fragment never leaves the phone)
const m = location.hash.match(/[#&]k=([^&]+)/);
if (m) { localStorage.setItem(K_PASS, decodeURIComponent(m[1])); history.replaceState(null, '', location.pathname + location.search); }
pass = localStorage.getItem(K_PASS);
if (!crypto.subtle) { document.body.textContent = 'This page needs HTTPS.'; }
else if (pass) start(); else lock();
})();
