/* GE Price Disparity — ranks every tradeable RS3 item by real Grand Exchange trade-price gaps.
 * Data: prices.runescape.wiki/api/v2/rs (latest, 1h, 24h, mapping) + runescape.wiki Module:GEPrices (guide prices).
 * Bundled snapshot in data.js; live data is fetched on open and cached in localStorage for offline use. */
(function () {
  'use strict';
  const D = window.GE_DATA;
  const API = 'https://prices.runescape.wiki/api/v2/rs/';
  const GUIDE_URL = 'https://runescape.wiki/w/Module:GEPrices/data.json?action=raw';
  const ITEM_URL = id => 'https://prices.runescape.wiki/rs/item/' + id;
  const WIKI_URL = id => 'https://runescape.wiki/w/Special:Lookup?type=item&id=' + id;
  const ICON_URL = f => 'https://runescape.wiki/images/' + encodeURIComponent(f.replace(/ /g, '_'));
  const LS_MARKET = 'geDisparity.market.v1';
  const LS_SET = 'geDisparity.settings.v1';
  const TAX_FREE = new Set([29492]); // Bond: tax-free, same exemption as the wiki price site
  const SPIKE = 1.5; // latest trade this far beyond its 24h average (on the side that inflates the margin) = one-off spike
  const AUTO_MS = 60 * 1000;
  // Alching. Manual High Level Alchemy is costed with a fire staff (no fire runes), so a cast costs one nature rune.
  // Alchemiser mk. II (runescape.wiki, Nov 2026): 1 nature rune + 8 machine charge per item, no fire runes,
  // 360 items/day, 3,000 machine charge per divine charge, won't take items with a GE price over 500,000.
  const NATURE_RUNE = 561, DIVINE_CHARGE = 36390;
  const MK2 = { charge: 8, perDivine: 3000, perDay: 360, maxPrice: 500000 };

  const $ = s => document.querySelector(s);
  const $$ = s => Array.from(document.querySelectorAll(s));
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function lsGet(k) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : null; } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } }

  // ---------------- formatting ----------------
  const nf = new Intl.NumberFormat('en-US');
  const gp = v => v == null || !isFinite(v) ? '<span class="na">–</span>' : nf.format(Math.round(v));
  const sgp = v => v == null || !isFinite(v) ? '<span class="na">–</span>' : `<span class="${v > 0 ? 'pos' : v < 0 ? 'neg' : ''}">${v > 0 ? '+' : ''}${nf.format(Math.round(v))}</span>`;
  function pct(v, signed) {
    if (v == null || !isFinite(v)) return '<span class="na">–</span>';
    const a = Math.abs(v), s = a >= 1000 ? nf.format(Math.round(v)) : a >= 100 ? v.toFixed(0) : a >= 10 ? v.toFixed(1) : v.toFixed(2);
    return `<span class="${v > 0 ? 'pos' : v < 0 ? 'neg' : ''}">${signed && v > 0 ? '+' : ''}${s}%</span>`;
  }
  function ago(sec) {
    if (sec == null) return '–';
    if (sec < 90) return 'now';
    if (sec < 3600) return Math.round(sec / 60) + 'm';
    if (sec < 86400 * 2) return Math.round(sec / 3600) + 'h';
    return Math.round(sec / 86400) + 'd';
  }
  const ageCls = sec => sec == null ? 'na' : sec > 86400 ? 'age old' : sec > 6 * 3600 ? 'age warn' : 'age';

  // ---------------- market data ----------------
  const M = { items: [], latest: {}, h1: {}, d1: {}, guide: {}, guideUpdated: null, guideText: '', fetchedAt: null, origin: 'snapshot' };
  function itemsFromBundle() {
    return D.items.map(([id, name, limit, members, icon, highalch]) => ({ id, name, limit, members: !!members, icon: icon || name + '.png', highalch }));
  }
  function applySnap(s) {
    M.latest = s.latest; M.h1 = s.h1.d; M.d1 = s.d1.d;
    M.guide = s.guide.prices; M.guideUpdated = s.guide.updated; M.guideText = s.guide.updatedText;
    M.fetchedAt = s.fetchedAt;
  }
  M.items = itemsFromBundle();
  applySnap(D.snap);
  const cached = lsGet(LS_MARKET);
  if (cached && cached.fetchedAt > (M.fetchedAt || 0)) {
    applySnap(cached);
    if (cached.items) M.items = cached.items.map(([id, name, limit, members, icon, highalch]) => ({ id, name, limit, members: !!members, icon: icon || name + '.png', highalch }));
    M.origin = 'cache';
  }

  async function fetchJSON(url, ms) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), ms || 20000);
    try {
      const r = await fetch(url, { cache: 'no-store', signal: ctl.signal });
      if (!r.ok) throw new Error(r.status + ' ' + url);
      return await r.json();
    } finally { clearTimeout(t); }
  }
  const lat = v => [v.high, v.highTime, v.low, v.lowTime];
  const avg = v => [v.avgHighPrice, v.highPriceVolume || 0, v.avgLowPrice, v.lowPriceVolume || 0];
  function mapObj(o, fn) { const r = {}; for (const k in o) r[k] = fn(o[k]); return r; }

  let busy = false;
  async function refreshPrices(full) {
    if (busy) return; busy = true;
    setStatus('loading');
    try {
      const [latest, h1, d1, guide, mapping] = await Promise.all([
        fetchJSON(API + 'latest'), fetchJSON(API + '1h'), fetchJSON(API + '24h'),
        full ? fetchJSON(GUIDE_URL + '&_=' + Date.now()).catch(() => null) : Promise.resolve(null),
        full ? fetchJSON(API + 'mapping', 40000).catch(() => null) : Promise.resolve(null),
      ]);
      M.latest = mapObj(latest.data, lat);
      M.h1 = mapObj(h1.data, avg);
      M.d1 = mapObj(d1.data, avg);
      if (mapping && mapping.length > 1000) {
        M.items = mapping.map(m => ({ id: m.id, name: m.name, limit: m.limit || 0, members: !!m.members, icon: m.icon || m.name + '.png', highalch: m.highalch || 0 }))
          .sort((a, b) => a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1);
      }
      if (guide && guide['%LAST_UPDATE%']) {
        const names = new Set(M.items.map(i => i.name)), g = {};
        for (const k in guide) if (names.has(k)) g[k] = guide[k];
        M.guide = g; M.guideUpdated = guide['%LAST_UPDATE%']; M.guideText = guide['%LAST_UPDATE_F%'];
      }
      M.fetchedAt = Date.now(); M.origin = 'live';
      const ok = lsSet(LS_MARKET, {
        fetchedAt: M.fetchedAt, latest: M.latest, h1: { d: M.h1 }, d1: { d: M.d1 },
        guide: { prices: M.guide, updated: M.guideUpdated, updatedText: M.guideText },
        items: M.items.map(i => [i.id, i.name, i.limit, i.members ? 1 : 0, i.icon === i.name + '.png' ? 0 : i.icon, i.highalch]),
      });
      if (!ok) console.warn('GE Disparity: could not save the price cache (storage full or blocked)');
      setStatus('live');
    } catch (e) {
      console.warn('GE Disparity: live price fetch failed', e);
      setStatus('offline');
    } finally {
      busy = false;
      recompute(); render();
    }
  }

  function setStatus(st) {
    $('#priceStatus').dataset.state = st;
    const when = M.fetchedAt ? new Date(M.fetchedAt) : null;
    const whenTxt = when ? when.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '?';
    if (st === 'loading') { $('#priceText').textContent = 'Loading live prices…'; $('#priceSub').textContent = ''; }
    else if (st === 'live') {
      $('#priceText').textContent = 'Live prices';
      $('#priceSub').textContent = `Fetched ${when.toLocaleTimeString([], { timeStyle: 'short' })} · guide prices ${M.guideText ? M.guideText.replace(/ \(UTC\)$/, ' UTC') : '?'}`;
    } else {
      $('#priceText').textContent = M.origin === 'cache' ? 'Offline · last saved prices' : 'Offline · bundled prices';
      $('#priceSub').textContent = 'From ' + whenTxt;
    }
  }

  // ---------------- settings ----------------
  const DEFAULTS = {
    tab: 'flip', search: '', members: 'all', minLimit: 0, minVol: 100, maxAge: 6, minPrice: 0, hideSpikes: true, xfer: 5, auto: false, mk2: false,
    flip: { basis: '24h', sort: 'daily', desc: true, show: 100, page: 0 },
    guide: { basis: '24h', dir: 'both', sort: 'absPct', desc: true, show: 100, page: 0 },
    all: { sort: 'name', desc: false, show: 250, page: 0 },
  };
  const S = Object.assign(JSON.parse(JSON.stringify(DEFAULTS)), lsGet(LS_SET) || {});
  for (const t of ['flip', 'guide', 'all']) S[t] = Object.assign({}, DEFAULTS[t], S[t]);
  const save = () => lsSet(LS_SET, S);
  const hashTab = location.hash.slice(1);
  if (['flip', 'guide', 'all'].includes(hashTab)) S.tab = hashTab;

  // ---------------- rows ----------------
  let ROWS = [];
  function recompute() {
    const now = Date.now() / 1000;
    const byId = new Map();
    for (const it of M.items) { // a few items are listed under two names with one id (e.g. "Deathdealer hood (tier 90)")
      const prev = byId.get(it.id);
      if (!prev) { byId.set(it.id, it); continue; }
      const g = M.guide[it.name] != null, pg = M.guide[prev.name] != null;
      if ((g && !pg) || (g === pg && it.name.length > prev.name.length)) byId.set(it.id, it);
    }
    ROWS = Array.from(byId.values()).map(it => {
      const k = String(it.id), L = M.latest[k], H = M.h1[k], A = M.d1[k];
      const vol24 = A ? (A[1] || 0) + (A[3] || 0) : 0;
      return {
        it, name: it.name, nameLc: it.name.toLowerCase(), limit: it.limit, members: it.members, highalch: it.highalch,
        guide: M.guide[it.name] ?? aliasGuide(it.id),
        lHigh: L ? L[0] ?? null : null, lHighAge: L && L[1] ? now - L[1] : null,
        lLow: L ? L[2] ?? null : null, lLowAge: L && L[3] ? now - L[3] : null,
        h1: H || null, d1: A || null, vol24,
        avg24: A ? vwap(A) : null,
      };
    });
  }
  function aliasGuide(id) {
    for (const o of M.items) if (o.id === id && M.guide[o.name] != null) return M.guide[o.name];
    return null;
  }
  function vwap(a) {
    const [h, hv, l, lv] = a;
    if (h != null && l != null && hv + lv > 0) return (h * hv + l * lv) / (hv + lv);
    return h ?? l ?? null;
  }
  function isSpike(r, p) {
    const a = r.d1; if (!a) return false;
    return (a[0] && p.high > a[0] * SPIKE) || (a[2] && p.low < a[2] / SPIKE);
  }
  // Gold transfers: players move gp between accounts by trading junk at absurd prices (e.g. willow stock at 993k).
  // Real trades, but not market prices — so ignore any price more than S.xfer times above/below the official guide price.
  function isXfer(r, hi, lo) {
    const m = S.xfer, g = r.guide;
    if (!m || !g) return false;
    return (hi != null && hi > g * m) || (lo != null && lo < g / m);
  }
  // ---------------- alching ----------------
  // What you pay for a rune or charge: 24h average instabuy, else the last instabuy, else the guide price.
  function buyPrice(id) {
    const k = String(id), A = M.d1[k], L = M.latest[k];
    if (A && A[0] != null) return A[0];
    if (L && L[0] != null) return L[0];
    const it = M.items.find(i => i.id === id);
    return it ? M.guide[it.name] ?? null : null;
  }
  const ALCH = { nature: null, charge: null, cost: null };
  function updateAlchCost() {
    ALCH.nature = buyPrice(NATURE_RUNE);
    const divine = buyPrice(DIVINE_CHARGE);
    ALCH.charge = S.mk2 && divine != null ? divine * MK2.charge / MK2.perDivine : 0;
    ALCH.cost = ALCH.nature == null || ALCH.charge == null ? null : ALCH.nature + ALCH.charge;
  }
  // Profit from buying the item at `buy` and alching it. null = unknown or (mk. II) not allowed.
  function alchFields(r, buy) {
    const blocked = S.mk2 && (r.guide ?? buy ?? 0) > MK2.maxPrice;
    const alchProfit = blocked || !r.highalch || buy == null || ALCH.cost == null ? null : r.highalch - buy - ALCH.cost;
    return { alchProfit, alchBlocked: blocked, alchBuy: buy };
  }
  function alchTd(r) {
    if (r.alchBlocked) return `<td><span class="na" title="GE price over ${nf.format(MK2.maxPrice)}: the Alchemiser mk. II won't take it">too valuable</span></td>`;
    if (r.alchProfit == null) return `<td>${gp(null)}</td>`;
    const how = `${gp(r.highalch)} alch − ${gp(r.alchBuy)} instabuy − ${gp(ALCH.cost)} ${S.mk2 ? 'nature rune + charge' : 'nature rune'}`;
    const day = S.mk2 ? ` · × ${MK2.perDay}/day = ${nf.format(Math.round(r.alchProfit * MK2.perDay))} gp/day` : '';
    return `<td class="strong" title="${how}${day}">${sgp(r.alchProfit)}</td>`;
  }
  const alchCol = () => ({
    k: 'alchProfit', t: S.mk2 ? 'Alch profit (mk. II)' : 'Alch profit',
    tip: S.mk2 ? 'High alch − instabuy − nature rune − 8 machine charge (Alchemiser mk. II, 360 items/day). Hover a value for the per-day total.'
      : 'High alch − instabuy − nature rune (cast with a fire staff, so no fire runes)',
  });

  const tax = (id, sell) => sell == null ? null : (sell < 50 || TAX_FREE.has(id) ? 0 : Math.floor(sell * 0.02));

  // price pair (instabuy/high, instasell/low) per basis
  function pair(r, basis) {
    if (basis === 'latest') return { high: r.lHigh, low: r.lLow, hAge: r.lHighAge, lAge: r.lLowAge };
    const a = basis === '1h' ? r.h1 : r.d1;
    if (!a) return { high: null, low: null };
    return { high: a[0], low: a[2], hVol: a[1], lVol: a[3] };
  }

  function baseFilter(r, liquidity) {
    if (S.search) { const q = S.search.toLowerCase().trim(); if (q && !r.nameLc.includes(q)) return false; }
    if (S.members === 'p2p' && !r.members) return false;
    if (S.members === 'f2p' && r.members) return false;
    if (S.minLimit && (r.limit || 0) < S.minLimit) return false;
    if (liquidity && S.minVol && r.vol24 < S.minVol) return false;
    return true;
  }

  // ---------------- tables ----------------
  function itemCell(r) {
    const it = r.it;
    return `<td class="l"><span class="item"><img loading="lazy" src="${esc(ICON_URL(it.icon))}" alt="" onerror="this.style.visibility='hidden'">` +
      `<a href="${ITEM_URL(it.id)}" target="_blank" rel="noopener" title="Price chart on prices.runescape.wiki">${esc(it.name)}</a>` +
      `<a class="wk" href="${WIKI_URL(it.id)}" target="_blank" rel="noopener" title="Wiki page">wiki</a>` +
      (it.members ? '' : '<span class="chip f2p" title="Free-to-play">F2P</span>') + '</span></td>';
  }
  const ageTd = sec => `<span class="${ageCls(sec)}" title="${sec == null ? '' : 'Last trade ' + ago(sec) + ' ago'}">${ago(sec)}</span>`;

  const TABLES = {
    flip: {
      build() {
        const st = S.flip, b = st.basis, out = []; let noSpread = 0, stale = 0, filtered = 0, spikes = 0, xfer = 0;
        for (const r of ROWS) {
          if (!baseFilter(r, true)) { filtered++; continue; }
          const p = pair(r, b);
          if (p.high == null || p.low == null) { noSpread++; continue; }
          if (b === 'latest' && S.maxAge && Math.max(p.hAge ?? Infinity, p.lAge ?? Infinity) > S.maxAge * 3600) { stale++; continue; }
          if (S.minPrice && p.low < S.minPrice) { filtered++; continue; }
          if (p.low > p.high) { noSpread++; continue; } // inverted: someone sold instantly above the last instabuy
          if (b === 'latest' && S.hideSpikes && isSpike(r, p)) { spikes++; continue; }
          if (isXfer(r, p.high, p.low)) { xfer++; continue; }
          const t = tax(r.it.id, p.high), margin = p.high - p.low - t;
          // realistic units per day: you can only buy what people instasell and sell what people instabuy, max 6 buy limits
          let qty = r.d1 ? Math.min(r.d1[1], r.d1[3]) : 0;
          if (r.limit) qty = Math.min(qty, r.limit * 6);
          out.push(Object.assign({}, r, p, {
            tax: t, margin, roi: p.low > 0 ? margin / p.low * 100 : null, perLimit: r.limit ? margin * r.limit : null, qty, daily: margin * qty,
            oldest: b === 'latest' ? Math.max(p.hAge ?? 0, p.lAge ?? 0) : null,
          }, alchFields(r, p.high)));
        }
        return { rows: out, note: { noSpread, stale, filtered, spikes, xfer } };
      },
      cols() {
        const latest = S.flip.basis === 'latest';
        return [
          { k: 'rank', t: '#', nosort: true },
          { k: 'name', t: 'Item', l: true },
          { k: 'limit', t: 'Buy limit', tip: 'GE buy limit per 4 hours' },
          { k: 'low', t: latest ? 'Instasell' : 'Avg instasell', tip: 'Price people sold at instantly: roughly what you buy for' },
          { k: 'high', t: latest ? 'Instabuy' : 'Avg instabuy', tip: 'Price people bought at instantly: roughly what you sell for' },
          latest ? { k: 'oldest', t: 'Trade age', tip: 'Age of the older of the two trades. Amber > 6h, red > 24h' } : null,
          { k: 'highalch', t: 'High alch', tip: 'High Level Alchemy value' },
          alchCol(),
          { k: 'tax', t: 'Tax', tip: '2% GE tax on the sale (0 under 50 gp)' },
          { k: 'margin', t: 'Margin', tip: 'Instabuy − instasell − tax, per item' },
          { k: 'roi', t: 'ROI', tip: 'Margin ÷ instasell' },
          { k: 'perLimit', t: 'Margin × limit', tip: 'Profit from one full buy limit if prices hold (often more than actually trades)' },
          { k: 'daily', t: 'Est. profit / day', tip: 'Margin × the smaller of: instabuys in 24h, instasells in 24h, 6 buy limits' },
          { k: 'vol24', t: '24h volume', tip: 'Items traded in the last 24 hours (instabuys / instasells)' },
        ].filter(Boolean);
      },
      row(r, i) {
        const latest = S.flip.basis === 'latest';
        return `<tr><td class="rank">${i}</td>${itemCell(r)}<td>${gp(r.limit || null)}</td>` +
          `<td>${gp(r.low)}${latest ? ' ' + ageTd(r.lAge) : ''}</td><td>${gp(r.high)}${latest ? ' ' + ageTd(r.hAge) : ''}</td>` +
          (latest ? `<td>${ageTd(r.oldest)}</td>` : '') + `<td>${gp(r.highalch || null)}</td>` + alchTd(r) +
          `<td class="muted">${gp(r.tax)}</td><td class="strong">${sgp(r.margin)}</td><td>${pct(r.roi)}</td>` +
          `<td>${sgp(r.perLimit)}</td><td class="strong" title="${gp(r.qty)} items/day">${sgp(r.daily)}</td>` +
          `<td title="${r.d1 ? nf.format(r.d1[1]) + ' instabuys / ' + nf.format(r.d1[3]) + ' instasells' : ''}">${gp(r.vol24)}</td></tr>`;
      },
      foot(n, note) {
        const parts = [];
        if (note.xfer) parts.push(xferNote(note.xfer));
        if (note.spikes) parts.push(`${nf.format(note.spikes)} whose latest trade is a one-off spike (over ${SPIKE}× its 24h average)`);
        if (note.stale) parts.push(`${nf.format(note.stale)} with a trade older than ${$('#fMaxAge').selectedOptions[0].text}`);
        if (note.noSpread) parts.push(`${nf.format(note.noSpread)} with no usable buy/sell pair for this basis`);
        if (note.filtered) parts.push(`${nf.format(note.filtered)} hidden by the filters above`);
        return `${nf.format(n)} of ${nf.format(ROWS.length)} tradeable items ranked.` + (parts.length ? ' Not shown: ' + parts.join(', ') + '.' : '');
      },
    },

    guide: {
      build() {
        const st = S.guide, b = st.basis, out = []; let noData = 0, stale = 0, filtered = 0, xfer = 0;
        const m = S.xfer;
        for (const r of ROWS) {
          if (!baseFilter(r, true)) { filtered++; continue; }
          const g = r.guide;
          if (!g) { noData++; continue; }
          let hi, lo, hAge = null, lAge = null;
          if (b === 'latest') {
            const maxSec = S.maxAge ? S.maxAge * 3600 : Infinity;
            hi = r.lHigh != null && (r.lHighAge ?? Infinity) <= maxSec ? r.lHigh : null;
            lo = r.lLow != null && (r.lLowAge ?? Infinity) <= maxSec ? r.lLow : null;
            if (hi == null && lo == null) { (r.lHigh != null || r.lLow != null) ? stale++ : noData++; continue; }
            hAge = hi != null ? r.lHighAge : null; lAge = lo != null ? r.lLowAge : null;
          } else {
            const a = b === '1h' ? r.h1 : r.d1;
            hi = a ? a[0] : null; lo = a ? a[2] : null;
            if (hi == null && lo == null) { noData++; continue; }
          }
          // drop any side that looks like a gold transfer (too far from guide), then measure what's left
          const far = v => m && v != null && (v > g * m || v < g / m);
          const hiX = far(hi), loX = far(lo);
          if (hiX) hi = null; if (loX) lo = null;
          if (hi == null && lo == null) { xfer++; continue; }
          const bandLo = Math.min(hi ?? Infinity, lo ?? Infinity), bandHi = Math.max(hi ?? -Infinity, lo ?? -Infinity);
          const near = g < bandLo ? bandLo : g > bandHi ? bandHi : g; // nearest real trade price to the guide
          if (S.minPrice && Math.max(bandHi, g) < S.minPrice) { filtered++; continue; }
          const diff = near - g, p = diff / g * 100;
          if (st.dir === 'above' && diff <= 0) continue;
          if (st.dir === 'below' && diff >= 0) continue;
          out.push(Object.assign({}, r, {
            hi, lo, hiX, loX, near, diff, pct: p, absPct: Math.abs(p), absDiff: Math.abs(diff),
            perLimit: r.limit ? Math.abs(diff) * r.limit : null,
            age: b === 'latest' ? Math.max(hAge ?? 0, lAge ?? 0) : null,
          }, alchFields(r, hi)));
        }
        return { rows: out, note: { noData, stale, filtered, xfer } };
      },
      cols() {
        const latest = S.guide.basis === 'latest';
        return [
          { k: 'rank', t: '#', nosort: true },
          { k: 'name', t: 'Item', l: true },
          { k: 'limit', t: 'Buy limit' },
          { k: 'guide', t: 'GE guide price', tip: 'The price the game shows (updated daily)' },
          { k: 'lo', t: latest ? 'Instasell' : 'Avg instasell', tip: 'Real instant-sell price. Struck through = ignored as a likely gold transfer' },
          { k: 'hi', t: latest ? 'Instabuy' : 'Avg instabuy', tip: 'Real instant-buy price. Struck through = ignored as a likely gold transfer' },
          latest ? { k: 'age', t: 'Trade age', tip: 'Age of the older trade used' } : null,
          { k: 'highalch', t: 'High alch', tip: 'High Level Alchemy value' },
          alchCol(),
          { k: 'diff', t: 'Gap from guide', tip: 'How far the guide price is outside the range real trades happened in (instasell to instabuy). 0 when the guide is inside that range.' },
          { k: 'absPct', t: 'Gap %', tip: 'Gap ÷ guide price; sorted by size either way' },
          { k: 'perLimit', t: 'Gap × limit', tip: 'Size of the gap over one full buy limit' },
          { k: 'vol24', t: '24h volume' },
        ].filter(Boolean);
      },
      row(r, i) {
        const leg = (v, x, raw) => x ? `<s class="na" title="Ignored: over ${S.xfer}× from guide">${gp(raw)}</s>` : v === r.near && r.diff ? `<b>${gp(v)}</b>` : gp(v);
        const a = S.guide.basis === 'latest' ? null : (S.guide.basis === '1h' ? r.h1 : r.d1);
        const rawHi = a ? a[0] : r.lHigh, rawLo = a ? a[2] : r.lLow;
        return `<tr><td class="rank">${i}</td>${itemCell(r)}<td>${gp(r.limit || null)}</td><td>${gp(r.guide)}</td>` +
          `<td>${leg(r.lo, r.loX, rawLo)}</td><td>${leg(r.hi, r.hiX, rawHi)}</td>` +
          (S.guide.basis === 'latest' ? `<td>${ageTd(r.age)}</td>` : '') + `<td>${gp(r.highalch || null)}</td>` + alchTd(r) +
          `<td>${sgp(r.diff)}</td><td class="strong">${pct(r.pct, true)}</td><td>${gp(r.perLimit)}</td><td>${gp(r.vol24)}</td></tr>`;
      },
      foot(n, note) {
        const parts = [];
        if (note.xfer) parts.push(xferNote(note.xfer));
        if (note.noData) parts.push(`${nf.format(note.noData)} with no guide price or no trades for this basis`);
        if (note.stale) parts.push(`${nf.format(note.stale)} whose last trades are older than ${$('#fMaxAge').selectedOptions[0].text}`);
        if (note.filtered) parts.push(`${nf.format(note.filtered)} hidden by the filters above`);
        return `${nf.format(n)} of ${nf.format(ROWS.length)} tradeable items compared.` + (parts.length ? ' Not shown: ' + parts.join(', ') + '.' : '');
      },
    },

    all: {
      build() {
        const out = [];
        for (const r of ROWS) if (baseFilter(r, false)) out.push(Object.assign({}, r, { lastAge: Math.min(r.lHighAge ?? Infinity, r.lLowAge ?? Infinity) }, alchFields(r, r.lHigh)));
        for (const r of out) if (r.lastAge === Infinity) r.lastAge = null;
        return { rows: out, note: {} };
      },
      cols() {
        return [
          { k: 'name', t: 'Item', l: true },
          { k: 'limit', t: 'GE buy limit', tip: 'Per 4 hours' },
          { k: 'guide', t: 'Guide price' },
          { k: 'lLow', t: 'Instasell', tip: 'Last instant sell' },
          { k: 'lHigh', t: 'Instabuy', tip: 'Last instant buy' },
          { k: 'lastAge', t: 'Last trade' },
          { k: 'avg24', t: '24h avg price', tip: 'Volume-weighted average trade price, last 24 hours' },
          { k: 'vol24', t: '24h volume' },
          { k: 'highalch', t: 'High alch', tip: 'High Level Alchemy value' },
          alchCol(),
          { k: 'members', t: 'Members' },
        ];
      },
      row(r) {
        return `<tr>${itemCell(r)}<td class="strong">${gp(r.limit || null)}</td><td>${gp(r.guide)}</td><td>${gp(r.lLow)}</td><td>${gp(r.lHigh)}</td>` +
          `<td>${ageTd(r.lastAge)}</td><td>${gp(r.avg24)}</td><td>${gp(r.vol24 || null)}</td><td>${gp(r.highalch || null)}</td>${alchTd(r)}` +
          `<td>${r.members ? '<img class="mem" src="img/p2p.png" alt="Members" title="Members">' : '<img class="mem" src="img/f2p.png" alt="Free" title="Free-to-play">'}</td></tr>`;
      },
      foot(n) { return `${nf.format(n)} of ${nf.format(ROWS.length)} tradeable items.`; },
    },
  };

  const xferNote = n => `${nf.format(n)} priced over ${S.xfer}× away from guide (likely gold transfers)`;

  function sortRows(rows, key, desc) {
    if (key === 'name') {
      rows.sort((a, b) => a.nameLc < b.nameLc ? -1 : a.nameLc > b.nameLc ? 1 : 0);
      if (desc) rows.reverse();
      return rows;
    }
    const v = r => { const x = r[key]; return typeof x === 'boolean' ? (x ? 1 : 0) : x; };
    return rows.sort((a, b) => {
      const x = v(a), y = v(b), xn = x == null || !isFinite(x), yn = y == null || !isFinite(y);
      if (xn || yn) return xn === yn ? 0 : xn ? 1 : -1; // missing values always last
      return desc ? y - x : x - y;
    });
  }

  const SHOW_OPTS = [[50, 'Top 50'], [100, 'Top 100'], [250, 'Top 250'], [1000, 'Top 1,000'], [0, 'All']];
  function renderTable(tab) {
    const T = TABLES[tab], st = S[tab];
    const { rows, note } = T.build();
    const cols = T.cols();
    if (!cols.some(c => c.k === st.sort)) { st.sort = DEFAULTS[tab].sort; st.desc = DEFAULTS[tab].desc; }
    sortRows(rows, st.sort, st.desc);
    const size = st.show || rows.length || 1, pages = Math.max(1, Math.ceil(rows.length / size));
    if (st.page >= pages) st.page = pages - 1;
    const start = st.page * size, slice = rows.slice(start, start + size);
    const head = '<thead><tr>' + cols.map(c => `<th${c.l ? ' class="l' : ' class="'}${c.k === st.sort ? ' sorted' + (st.desc ? ' desc' : '') : ''}"` +
      (c.nosort ? '' : ` data-key="${c.k}"`) + (c.tip ? ` title="${esc(c.tip)}"` : '') + `>${c.t}</th>`).join('') + '</tr></thead>';
    const body = slice.length ? slice.map((r, i) => T.row(r, start + i + 1)).join('')
      : `<tr><td class="l empty" colspan="${cols.length}">No items match. Loosen the filters above, or click “Show everything”.</td></tr>`;
    $('#' + tab + 'Table').innerHTML = head + '<tbody>' + body + '</tbody>';
    $('#' + tab + 'Foot').textContent = T.foot(rows.length, note);
    // pager
    const pg = $('#' + tab + 'Pager');
    if (pages <= 1) pg.innerHTML = '';
    else {
      pg.innerHTML = `<button type="button" class="btn" data-p="${st.page - 1}" ${st.page ? '' : 'disabled'}>‹ Prev</button>` +
        `<span class="muted">Page ${st.page + 1} of ${pages} · items ${nf.format(start + 1)}–${nf.format(Math.min(rows.length, start + size))}</span>` +
        `<button type="button" class="btn" data-p="${st.page + 1}" ${st.page < pages - 1 ? '' : 'disabled'}>Next ›</button>`;
    }
    if (tab === 'all') $('#allCount').textContent = `· ${nf.format(rows.length)} shown`;
    if (tab === 'flip') renderFlipCards(rows);
    return rows;
  }

  function renderFlipCards(rows) {
    const best = (key, flt) => rows.filter(flt || (() => true)).reduce((m, r) => r[key] != null && (m == null || r[key] > m[key]) ? r : m, null);
    const cards = [
      ['Best est. profit / day', best('daily'), r => sgp(r.daily) + ' gp', r => `${gp(r.margin)} margin × ${gp(r.qty)}/day`],
      ['Biggest gp margin', best('margin'), r => sgp(r.margin) + ' gp', r => `buy ${gp(r.low)} → sell ${gp(r.high)}`],
      ['Best ROI (1,000+ traded/day)', best('roi', r => r.vol24 >= 1000), r => pct(r.roi), r => `${gp(r.margin)} gp on ${gp(r.low)}`],
      ['Most liquid with margin', best('vol24', r => r.margin > 0 && r.roi >= 1), r => gp(r.vol24) + '<small class="muted"> /day</small>', r => `${sgp(r.margin)} gp · ${pct(r.roi)} ROI`],
    ];
    $('#flipCards').innerHTML = cards.map(([lbl, r, val, det], i) => r ? `<div class="card${i === 0 ? ' gold' : ''}"><span class="lbl">${lbl}</span>` +
      `<span class="cname"><img src="${esc(ICON_URL(r.it.icon))}" alt="" onerror="this.style.visibility='hidden'"><a href="${ITEM_URL(r.it.id)}" target="_blank" rel="noopener">${esc(r.name)}</a></span>` +
      `<span class="val">${val(r)}</span><span class="det">${det(r)}</span></div>` : `<div class="card"><span class="lbl">${lbl}</span><span class="det">Nothing matches the filters</span></div>`).join('');
  }

  // ---------------- UI ----------------
  function render() {
    for (const b of $$('.tabs button')) b.setAttribute('aria-selected', b.dataset.tab === S.tab ? 'true' : 'false');
    for (const t of ['flip', 'guide', 'all']) $('#tab-' + t).hidden = t !== S.tab;
    for (const b of $$('#flipBasis button')) b.classList.toggle('on', b.dataset.basis === S.flip.basis);
    for (const b of $$('#guideBasis button')) b.classList.toggle('on', b.dataset.basis === S.guide.basis);
    for (const b of $$('#guideDir button')) b.classList.toggle('on', b.dataset.dir === S.guide.dir);
    const usesAge = (S.tab === 'flip' && S.flip.basis === 'latest') || (S.tab === 'guide' && S.guide.basis === 'latest');
    $('#fMaxAge').disabled = !usesAge || S.tab === 'all';
    $('#fMinVol').disabled = $('#fMinPrice').disabled = $('#fXfer').disabled = S.tab === 'all';
    $('#fXfer').closest('.field').classList.toggle('off', S.tab === 'all');
    $('#fMaxAge').closest('.field').classList.toggle('off', $('#fMaxAge').disabled);
    $('#fSpikes').disabled = !(S.tab === 'flip' && S.flip.basis === 'latest');
    $('#fSpikes').closest('.field').classList.toggle('off', $('#fSpikes').disabled);
    $('#fMinVol').closest('.field').classList.toggle('off', S.tab === 'all');
    $('#fMinPrice').closest('.field').classList.toggle('off', S.tab === 'all');
    updateAlchCost();
    const info = $('#alchInfo');
    if (ALCH.cost == null) { info.innerHTML = '<span class="na">no price</span>'; info.title = ''; }
    else if (S.mk2) {
      info.innerHTML = `${gp(ALCH.cost)} gp <small class="muted">= ${gp(ALCH.nature)} nature + ${gp(ALCH.charge)} charge</small>`;
      info.title = `Nature rune ${nf.format(Math.round(ALCH.nature))} gp + 8 machine charge (${nf.format(MK2.perDivine)} per divine charge at ${nf.format(Math.round(buyPrice(DIVINE_CHARGE)))} gp). 24h average instabuy prices.`;
    } else {
      info.innerHTML = `${gp(ALCH.cost)} gp <small class="muted">nature rune</small>`;
      info.title = 'One nature rune per cast, at its 24h average instabuy price. Fire runes come free from a fire staff.';
    }
    renderTable(S.tab);
  }

  function syncInputs() {
    $('#fSearch').value = S.search; $('#fMembers').value = S.members; $('#fMinLimit').value = String(S.minLimit);
    $('#fMinVol').value = S.minVol; $('#fMaxAge').value = String(S.maxAge); $('#fMinPrice').value = S.minPrice;
    $('#autoRefresh').checked = !!S.auto; $('#fMk2').checked = !!S.mk2; $('#fXfer').value = String(S.xfer); $('#fSpikes').checked = !!S.hideSpikes;
    for (const t of ['flip', 'guide', 'all']) {
      $('#' + t + 'Show').innerHTML = SHOW_OPTS.map(([v, l]) => `<option value="${v}">${l}${v ? '' : ' (' + (t === 'all' ? 'every item' : 'paged off') + ')'}</option>`).join('');
      $('#' + t + 'Show').value = String(S[t].show);
    }
  }

  function bind() {
    for (const b of $$('.tabs button')) b.addEventListener('click', () => { S.tab = b.dataset.tab; history.replaceState(null, '', '#' + S.tab); save(); render(); });
    const resetPages = () => { for (const t of ['flip', 'guide', 'all']) S[t].page = 0; };
    let tmr;
    $('#fSearch').addEventListener('input', e => { clearTimeout(tmr); tmr = setTimeout(() => { S.search = e.target.value; resetPages(); save(); render(); }, 150); });
    const num = (el, key) => el.addEventListener('change', () => { S[key] = Math.max(0, Number(el.value) || 0); resetPages(); save(); render(); });
    $('#fSpikes').addEventListener('change', e => { S.hideSpikes = e.target.checked; resetPages(); save(); render(); });
    $('#fMk2').addEventListener('change', e => { S.mk2 = e.target.checked; save(); render(); });
    $('#fMembers').addEventListener('change', e => { S.members = e.target.value; resetPages(); save(); render(); });
    num($('#fXfer'), 'xfer');
    num($('#fMinLimit'), 'minLimit'); num($('#fMinVol'), 'minVol'); num($('#fMaxAge'), 'maxAge'); num($('#fMinPrice'), 'minPrice');
    $('#resetFilters').addEventListener('click', () => {
      for (const k of ['search', 'members', 'minLimit', 'minVol', 'maxAge', 'minPrice', 'hideSpikes', 'xfer']) S[k] = DEFAULTS[k];
      resetPages(); save(); syncInputs(); render();
    });
    $('#noFilters').addEventListener('click', () => {
      Object.assign(S, { search: '', members: 'all', minLimit: 0, minVol: 0, maxAge: 0, minPrice: 0, hideSpikes: false, xfer: 0 });
      resetPages(); save(); syncInputs(); render();
    });
    for (const [grp, key] of [['#flipBasis', 'flip'], ['#guideBasis', 'guide']]) {
      $(grp).addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; S[key].basis = b.dataset.basis; S[key].page = 0; save(); render(); });
    }
    $('#guideDir').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; S.guide.dir = b.dataset.dir; S.guide.page = 0; save(); render(); });
    for (const t of ['flip', 'guide', 'all']) {
      $('#' + t + 'Show').addEventListener('change', e => { S[t].show = Number(e.target.value); S[t].page = 0; save(); render(); });
      $('#' + t + 'Table').addEventListener('click', e => {
        const th = e.target.closest('th[data-key]'); if (!th) return;
        const k = th.dataset.key, st = S[t];
        if (st.sort === k) st.desc = !st.desc; else { st.sort = k; st.desc = !(k === 'name'); }
        st.page = 0; save(); render();
      });
      $('#' + t + 'Pager').addEventListener('click', e => {
        const b = e.target.closest('button[data-p]'); if (!b || b.disabled) return;
        S[t].page = Number(b.dataset.p); save(); render();
        $('#tab-' + t + ' .table-wrap').scrollIntoView({ block: 'start', behavior: 'smooth' });
      });
    }
    $('#refreshBtn').addEventListener('click', () => refreshPrices(true));
    let auto = null;
    const setAuto = () => { clearInterval(auto); auto = S.auto ? setInterval(() => { if (!document.hidden) refreshPrices(false); }, AUTO_MS) : null; };
    $('#autoRefresh').addEventListener('change', e => { S.auto = e.target.checked; save(); setAuto(); });
    setAuto();
  }

  $('#buildInfo').textContent = `Item list built ${new Date(D.built * 1000).toLocaleDateString([], { dateStyle: 'medium' })}.`;
  syncInputs();
  bind();
  recompute();
  render();
  refreshPrices(true);
})();
