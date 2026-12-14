'use strict';

/**
 * Dashboard aggregation service.
 * Uses authoritative BSE endpoints matched with bseRoutes.js and spurtStore.js.
 */

const { bseGet, getBseCookies } = require('../lib/apiClients');
const { getAnnouncements } = require('../lib/announcementStore');
const { getWatchlist } = require('../lib/watchlistStore');
const { startSpurtPoller, getLatestSpurt } = require('../lib/spurtStore');
const { getLatestFiiDiiData } = require('./fiiDiiService');
const axios = require('axios');

// Ensure spurt poller is initialized
let _spurtPromise = null;
function ensureSpurtPoller() {
  if (!_spurtPromise) {
    _spurtPromise = startSpurtPoller().catch(e => console.error('[Spurt Poller Init]', e.message));
  }
  return _spurtPromise;
}
ensureSpurtPoller();

// ── Date Formatting Helpers ───────────────────────────────────────────────────
function getFormattedDates() {
  const now = new Date(Date.now() + 5.5 * 60 * 60 * 1000); // IST
  const pastWeek = new Date(now);
  pastWeek.setDate(now.getDate() - 14); // 14 days back

  const futureMonth = new Date(now);
  futureMonth.setDate(now.getDate() + 30); // 30 days ahead

  const dd = (d) => String(d.getDate()).padStart(2, '0');
  const mm = (d) => String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = (d) => d.getFullYear();

  return {
    todayDDMMYYYY:  `${dd(now)}/${mm(now)}/${yyyy(now)}`,
    pastDDMMYYYY:   `${dd(pastWeek)}/${mm(pastWeek)}/${yyyy(pastWeek)}`,
    futureDDMMYYYY: `${dd(futureMonth)}/${mm(futureMonth)}/${yyyy(futureMonth)}`,

    todayYYYYMMDD:  `${yyyy(now)}${mm(now)}${dd(now)}`,
    pastYYYYMMDD:   `${yyyy(pastWeek)}${mm(pastWeek)}${dd(pastWeek)}`,
    futureYYYYMMDD: `${yyyy(futureMonth)}${mm(futureMonth)}${dd(futureMonth)}`,
  };
}

// ── In-memory TTL cache ────────────────────────────────────────────────────────
const _cache = new Map();
function fromCache(key, ttlMs) {
  const e = _cache.get(key);
  if (e && Date.now() < e.exp) return e.data;
  return null;
}
function toCache(key, data, ttlMs) {
  _cache.set(key, { data, exp: Date.now() + ttlMs });
}

// Safe wrapper — returns { status, data } or { status:'error', message }
async function safe(label, fn) {
  try {
    const data = await fn();
    return { status: 'success', data };
  } catch (err) {
    console.warn(`[DashboardService] ${label} failed:`, err.message);
    return { status: 'error', message: err.message || 'Provider unavailable' };
  }
}

// ── Direct ASPX Fallback Scrapers for Cheerio ─────────────────────────────────
async function scrapeBoardMeetingsAspxDirect() {
  try {
    const res = await axios.get('https://beta.bseindia.com/corporates/board_meeting.aspx?expandable=0', {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Referer': 'https://www.bseindia.com/'
      },
      timeout: 10000
    });
    const cheerio = require('cheerio');
    const $ = cheerio.load(res.data);
    const rows = [];
    $('#ContentPlaceHolder1_gvData tr').each((i, el) => {
      const tds = $(el).find('td');
      if (tds.length >= 5) {
        rows.push({
          bseCode: $(tds[0]).text().trim(),
          company: $(tds[1]).text().trim(),
          purpose: $(tds[3]).text().trim(),
          date: $(tds[4]).text().trim(),
          type: 'BOARD'
        });
      }
    });
    return rows;
  } catch (e) {
    console.warn('[Dashboard Board Meetings ASPX Fallback Error]', e.message);
    return [];
  }
}

async function scrapeBulkDealsAspxDirect() {
  try {
    const res = await axios.get('https://beta.bseindia.com/markets/equity/EQReports/bulk_deals.aspx?expandable=3', {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Referer': 'https://www.bseindia.com/'
      },
      timeout: 10000
    });
    const cheerio = require('cheerio');
    const $ = cheerio.load(res.data);
    const rows = [];
    $('#ContentPlaceHolder1_gvbulk_deals tr').each((i, el) => {
      const tds = $(el).find('td');
      if (tds.length >= 7) {
        const qty = parseFloat($(tds[5]).text().replace(/,/g, '')) || null;
        const price = parseFloat($(tds[6]).text().replace(/,/g, '')) || null;
        rows.push({
          company: $(tds[2]).text().trim(),
          bseCode: $(tds[1]).text().trim(),
          dealType: 'BULK',
          client: $(tds[3]).text().trim(),
          quantity: qty || 0,
          price: price || 0,
          value: qty && price ? qty * price : 0
        });
      }
    });
    return rows;
  } catch (e) {
    console.warn('[Dashboard Bulk Deals ASPX Fallback Error]', e.message);
    return [];
  }
}

// ── Data Fetchers ─────────────────────────────────────────────────────────────
let _lastIndicesSnapshot = null;

const NSE_KEY_INDICES = new Set([
  'NIFTY 50',
  'NIFTY BANK',
  'NIFTY NEXT 50',
  'NIFTY MIDCAP 100',
  'NIFTY SMALLCAP 100',
  'INDIA VIX',
  'NIFTY IT',
  'NIFTY AUTO',
  'NIFTY PHARMA',
  'NIFTY FMCG',
  'NIFTY METAL',
  'NIFTY FINANCIAL SERVICES',
  'NIFTY PSU BANK',
  'NIFTY ENERGY',
  'NIFTY REALTY',
  'NIFTY HEALTHCARE INDEX',
  'NIFTY OIL & GAS',
  'NIFTY INFRASTRUCTURE',
  'NIFTY MEDIA',
]);

const NSE_INDEX_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Accept': 'application/json, text/plain, */*',
  'Accept-Language': 'en-US,en;q=0.9',
  'Accept-Encoding': 'gzip, deflate, br',
  'Referer': 'https://www.nseindia.com/market-data/live-market-indices',
  'sec-ch-ua': '"Google Chrome";v="131", "Chromium";v="131", "Not_A Brand";v="24"',
  'sec-ch-ua-mobile': '?0',
  'sec-ch-ua-platform': '"Windows"',
  'Sec-Fetch-Dest': 'empty',
  'Sec-Fetch-Mode': 'cors',
  'Sec-Fetch-Site': 'same-origin',
  'Connection': 'keep-alive',
};

function parseMktCapBoardList(raw, category) {
  const rows = Array.isArray(raw?.RealTime) ? raw.RealTime : [];
  return rows.map(item => {
    const name = String(item.IndexName || item.INDX_CD || '').trim();
    const val  = parseFloat(String(item.Curvalue ?? 0).replace(/,/g, '')) || 0;
    const chg  = parseFloat(String(item.Chg ?? 0).replace(/,/g, '')) || 0;
    const pchg = parseFloat(String(item.ChgPer ?? 0).replace(/[,%]/g, '')) || 0;
    return { name, value: val, change: chg, changePercent: pchg, exchange: 'BSE', category };
  }).filter(i => i.name && i.value > 0);
}

/** 1. Primary Market Indices + BSE & NSE Sectoral Indices */
async function fetchIndices(force = false) {
  const CACHE_KEY = 'dashboard:indices';
  if (!force) {
    const cached = fromCache(CACHE_KEY, 30_000);
    if (cached) return cached;
  }

  // Warm BSE cookies quickly (capped at 3s so it never stalls the dashboard)
  const bseCookie = await Promise.race([
    getBseCookies().catch(() => ''),
    new Promise(resolve => setTimeout(() => resolve(''), 3000)),
  ]);
  const bseHdr = bseCookie ? { Cookie: bseCookie } : {};

  // Fetch BSE Broad, BSE Sectors, BSE RealTime Sensex, and NSE AllIndices in parallel
  const [bseBroadRes, bseSectorRes, bseSensexRes, nseRes] = await Promise.allSettled([
    bseGet('https://api.bseindia.com/BseIndiaAPI/api/MktCapBoard/w?cat=1&type=2', {}, 7_000, bseHdr),
    bseGet('https://api.bseindia.com/BseIndiaAPI/api/MktCapBoard/w?cat=2&type=2', {}, 7_000, bseHdr),
    bseGet('https://api.bseindia.com/RealTimeBseIndiaAPI/api/GetSensexDatanew/w', {}, 6_000, bseHdr),
    axios.get('https://www.nseindia.com/api/allIndices', {
      headers: NSE_INDEX_HEADERS,
      timeout: 7_000,
      validateStatus: (s) => s === 200,
    }),
  ]);

  const bseBroad = bseBroadRes.status === 'fulfilled' ? parseMktCapBoardList(bseBroadRes.value, 'broad') : [];
  const bseSectors = bseSectorRes.status === 'fulfilled' ? parseMktCapBoardList(bseSectorRes.value, 'sector') : [];

  let bseRealtime = [];
  if (bseSensexRes.status === 'fulfilled') {
    let raw = bseSensexRes.value;
    if (typeof raw === 'string') {
      try { raw = JSON.parse(raw); } catch { raw = []; }
    }
    const list = Array.isArray(raw) ? raw : (Array.isArray(raw?.Table) ? raw.Table : []);
    bseRealtime = list.map(item => {
      const name = (item.indxnm || item.indexname || item.name || '').trim();
      const val  = parseFloat(String(item.ltp || item.currentValue || item.val || 0).replace(/,/g, '')) || 0;
      const chg  = parseFloat(String(item.chg || item.change || 0).replace(/,/g, '')) || 0;
      const pchg = parseFloat(String(item.perchg || item.perChange || item.pChange || 0).replace(/[,%]/g, '')) || 0;
      return {
        name,
        value: val,
        change: chg,
        changePercent: pchg,
        exchange: 'BSE',
        category: name.toUpperCase().includes('SENSEX') ? 'broad' : 'sector',
      };
    }).filter(i => i.name && i.value > 0);
  }

  let nseIndices = [];
  if (nseRes.status === 'fulfilled' && Array.isArray(nseRes.value?.data?.data)) {
    nseIndices = nseRes.value.data.data
      .filter(item => item && NSE_KEY_INDICES.has(String(item.index || '').trim().toUpperCase()))
      .map(item => {
        const name = String(item.index || '').trim();
        const val  = parseFloat(item.last) || 0;
        const chg  = parseFloat(item.variation) || 0;
        const pchg = parseFloat(item.percentChange) || 0;
        const isBroad = ['NIFTY 50', 'NIFTY NEXT 50', 'NIFTY MIDCAP 100', 'NIFTY SMALLCAP 100', 'INDIA VIX'].includes(name.toUpperCase());
        return {
          name,
          value: val,
          change: +chg.toFixed(2),
          changePercent: +pchg.toFixed(2),
          exchange: 'NSE',
          category: isBroad ? 'broad' : 'sector',
        };
      })
      .filter(i => i.name && i.value > 0);
  }

  // Merge BSE sources cleanly
  const allBse = [];
  const seenBse = new Set();
  for (const item of [...bseRealtime, ...bseBroad, ...bseSectors]) {
    const key = item.name.replace(/\s+/g, ' ').trim().toUpperCase();
    if (!seenBse.has(key)) {
      seenBse.add(key);
      allBse.push(item);
    }
  }

  // Always verify core benchmarks (SENSEX, NIFTY 50, BANK) via Yahoo if missing
  const hasSensex = allBse.some(i => i.name.toUpperCase() === 'BSE SENSEX' || i.name.toUpperCase().includes('SENSEX'));
  const hasNifty50 = nseIndices.some(i => i.name.toUpperCase() === 'NIFTY 50');
  const hasBank = allBse.some(i => i.name.toUpperCase().includes('BANKEX')) || nseIndices.some(i => i.name.toUpperCase() === 'NIFTY BANK');

  let yahooFallback = [];
  if (!hasSensex || !hasNifty50 || !hasBank) {
    const { getYahooIndices } = require('../lib/apiClients');
    yahooFallback = await getYahooIndices().catch(() => []);
  }

  // Recover BSE sectors/broad indices from snapshot if BSE API temporarily returned empty
  let recoveredBse = [];
  if (allBse.length < 3) {
    let snap = _lastIndicesSnapshot;
    if (!snap) {
      try {
        const { getDb } = require('../lib/mongoClient');
        const db = await getDb();
        const doc = await db.collection('market_indices_snapshot').findOne({ _id: 'latest' });
        if (doc && Array.isArray(doc.items)) snap = doc.items;
      } catch {}
    }
    if (Array.isArray(snap)) {
      recoveredBse = snap.filter(i => i.exchange === 'BSE');
    }
  }

  const bsePool = allBse.length >= 3 ? allBse : [...allBse, ...recoveredBse];
  const nsePool = nseIndices;

  // Assemble priority-ordered list:
  // Top 4 Benchmarks: SENSEX, NIFTY 50, BSE BANKEX (or NIFTY BANK), BSE Information Technology / Focused IT (or NIFTY IT)
  const result = [];
  const seenNames = new Set();
  const pushUnique = (item) => {
    if (!item || !item.name || !item.value) return;
    const normKey = item.name.replace(/\s+/g, ' ').trim().toUpperCase();
    // Treat 'S&P BSE SENSEX' and 'BSE SENSEX' as aliases so SENSEX never duplicates
    const aliasKey = normKey.includes('SENSEX') && !normKey.includes('50') && !normKey.includes('NEXT') && !normKey.includes('SIXTY') && !normKey.includes('EQUAL')
      ? 'BSE_SENSEX_BENCHMARK'
      : normKey;
    if (!seenNames.has(aliasKey)) {
      seenNames.add(aliasKey);
      result.push({
        name: item.name.replace(/\s+/g, ' ').trim(),
        value: Number(item.value),
        change: Number(item.change || 0),
        changePercent: Number(item.changePercent || 0),
        exchange: item.exchange || (normKey.includes('NIFTY') || normKey.includes('VIX') ? 'NSE' : 'BSE'),
        category: item.category || 'broad',
      });
    }
  };

  const findItem = (pool, matcher) => pool.find(i => matcher(i.name.toUpperCase()));

  const sensexPrimary = findItem(bsePool, n => n === 'BSE SENSEX')
    || findItem(yahooFallback, n => n.includes('SENSEX'));
  const nifty50Primary = findItem(nsePool, n => n === 'NIFTY 50')
    || findItem(yahooFallback, n => n === 'NIFTY 50');
  const bankPrimary = findItem(bsePool, n => n.includes('BANKEX'))
    || findItem(nsePool, n => n === 'NIFTY BANK')
    || findItem(yahooFallback, n => n === 'NIFTY BANK');
  const itPrimary = findItem(bsePool, n => n === 'BSE INFORMATION TECHNOLOGY')
    || findItem(bsePool, n => n.includes('FOCUSED IT'))
    || findItem(nsePool, n => n === 'NIFTY IT')
    || findItem(bsePool, n => n.includes('HEALTHCARE'));

  pushUnique(sensexPrimary);
  pushUnique(nifty50Primary);
  pushUnique(bankPrimary);
  pushUnique(itPrimary);

  // Append remaining BSE broad/sector indices and NSE benchmarks/sectors
  for (const item of bsePool) pushUnique(item);
  for (const item of nsePool) pushUnique(item);
  for (const item of yahooFallback) pushUnique(item);

  if (!result.length) throw new Error('Indices unavailable');

  if (result.length >= 5) {
    _lastIndicesSnapshot = result;
    (async () => {
      try {
        const { getDb } = require('../lib/mongoClient');
        const db = await getDb();
        await db.collection('market_indices_snapshot').updateOne(
          { _id: 'latest' },
          { $set: { items: result, updatedAt: new Date() } },
          { upsert: true }
        );
      } catch {}
    })();
  }

  toCache(CACHE_KEY, result, 30_000);
  return result;
}

/** 2. Announcement Statistics & Top Categories (Optimized via MongoDB Aggregation) */
async function fetchAnnouncementStatsAndCategories() {
  const CACHE_KEY = 'dashboard:ann_stats_cats';
  const cached = fromCache(CACHE_KEY, 30_000);
  if (cached) return cached;

  const { getDb } = require('../lib/mongoClient');
  const mongoDb = await getDb();
  const col = mongoDb.collection('announcements');

  const [facetRes, catAgg] = await Promise.all([
    col.aggregate([
      {
        $facet: {
          total: [{ $count: 'count' }],
          bse: [{ $match: { exchange: 'BSE' } }, { $count: 'count' }],
          nse: [{ $match: { exchange: 'NSE' } }, { $count: 'count' }],
        }
      }
    ]).toArray(),
    col.aggregate([
      { $project: { cat: { $arrayElemAt: [{ $split: ['$category', ' / '] }, 0] } } },
      { $group: { _id: { $ifNull: ['$cat', 'Other'] }, count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $limit: 10 }
    ]).toArray(),
  ]);

  const facet = facetRes[0] || {};
  const total = facet.total?.[0]?.count || 0;
  const bse = facet.bse?.[0]?.count || 0;
  const nse = facet.nse?.[0]?.count || 0;

  const categories = (catAgg || []).map(c => ({
    name: c._id || 'Other',
    count: c.count || 0,
  }));

  const result = { total, bse, nse, categories };
  toCache(CACHE_KEY, result, 30_000);
  return result;
}

/** 3. Market Movers (Top Gainers & Losers) */
async function fetchMarketMovers() {
  const CACHE_KEY = 'dashboard:movers';
  const cached = fromCache(CACHE_KEY, 45_000);
  if (cached) return cached;

  const cookies = await getBseCookies();
  const sessionHdr = cookies ? { Cookie: cookies } : {};

  const [gainersRes, losersRes] = await Promise.allSettled([
    bseGet('/MktRGainerLoserDataeqto/w', { GLtype: 'gainer', IndxGrp: 'AllMkt', IndxGrpval: 'AllMkt', orderby: 'all' }, 8_000, sessionHdr),
    bseGet('/MktRGainerLoserDataeqto/w', { GLtype: 'loser', IndxGrp: 'AllMkt', IndxGrpval: 'AllMkt', orderby: 'all' }, 8_000, sessionHdr),
  ]);

  function parseMovers(res) {
    if (res.status !== 'fulfilled' || !res.value) return [];
    let raw = res.value;
    if (typeof raw === 'string') {
      try { raw = JSON.parse(raw); } catch { raw = []; }
    }
    const table = Array.isArray(raw)
      ? raw
      : (Array.isArray(raw?.Table) ? raw.Table : (Array.isArray(raw?.Table1) ? raw.Table1 : (Array.isArray(raw?.MktRGainerLoserDataeqto) ? raw.MktRGainerLoserDataeqto : [])));
    
    return table.slice(0, 5).map(item => {
      const name = (item.scrip_name || item.scripname || item.SLONGNAME || item.scrip_cd || item.scripcode || item.scrip_id || '').trim();
      const bseCode = String(item.scrip_cd || item.scripcode || '').trim();
      const ltp = parseFloat(String(item.ltp || item.Ltp || item.LTP || item.ltradert || 0).replace(/,/g, '')) || 0;
      const change = parseFloat(String(item.change || item.chg || item.change_val || 0).replace(/,/g, '')) || 0;
      const changePercent = parseFloat(String(item.per_chg || item.perchg || item.pctChange || item.change_percent || 0).replace(/[,%]/g, '')) || 0;
      return { name, bseCode, ltp, change, changePercent };
    }).filter(m => m.name && m.ltp > 0);
  }

  let gainers = parseMovers(gainersRes);
  let losers  = parseMovers(losersRes);

  if (gainers.length === 0 || losers.length === 0) {
    try {
      const { getNseGainersLosers } = require('./nseService');
      const [nseG, nseL] = await Promise.allSettled([
        getNseGainersLosers('gainer', 'allSec'),
        getNseGainersLosers('loser', 'allSec')
      ]);
      if (gainers.length === 0 && nseG.status === 'fulfilled' && Array.isArray(nseG.value?.data)) {
        gainers = nseG.value.data.slice(0, 5).map(i => ({
          name: i.symbol,
          bseCode: i.symbol,
          ltp: i.ltp,
          change: i.percentChange ? +((i.ltp * i.percentChange / 100).toFixed(2)) : 0,
          changePercent: i.percentChange
        }));
      }
      if (losers.length === 0 && nseL.status === 'fulfilled' && Array.isArray(nseL.value?.data)) {
        losers = nseL.value.data.slice(0, 5).map(i => ({
          name: i.symbol,
          bseCode: i.symbol,
          ltp: i.ltp,
          change: i.percentChange ? +((i.ltp * i.percentChange / 100).toFixed(2)) : 0,
          changePercent: i.percentChange
        }));
      }
    } catch (nseErr) {
      console.warn('[Dashboard Movers NSE Fallback Error]', nseErr.message);
    }
  }

  const result = { gainers, losers };
  toCache(CACHE_KEY, result, 45_000);
  return result;
}

/** 4. Active OPEN IPO Symbols (Real-time from ipoService) */
async function fetchIpo() {
  const CACHE_KEY = 'dashboard:open_ipos';
  const cached = fromCache(CACHE_KEY, 5 * 60_000); // 5 min
  if (cached) return cached;

  let openSymbols = [];
  try {
    const { fetchIpoGmpData } = require('./ipoService');
    const ipoData = await fetchIpoGmpData(1, '');
    
    const all = ipoData?.data || [];
    const openIpos = all.filter(i => {
      const s = (i.tab_status || '').toLowerCase();
      return s === 'open' || s === 'ct';
    });
    openSymbols = openIpos.map(i => {
      const gmp = parseFloat(i.gmp) || 0;
      const issuePriceMatch = (i.issue_price || '').match(/\d+(\.\d+)?/g);
      let issuePrice = 0;
      if (issuePriceMatch) {
        issuePrice = parseFloat(issuePriceMatch[issuePriceMatch.length - 1]);
      }
      const estGain = issuePrice > 0 ? (gmp / issuePrice) * 100 : 0;
      
      return {
        name: i.company_name,
        gmp: (i.gmp !== 'NA' && i.gmp != null && i.gmp !== '') ? parseFloat(i.gmp) : null,
        estGain: estGain,
        status: (i.tab_status || '').toUpperCase()
      };
    }).filter(s => Boolean(s.name));

    // Guarantee ALL CT first (sorted by estGain desc), followed by ALL OPEN (sorted by estGain desc)
    openSymbols.sort((a, b) => {
      const isCTA = a.status === 'CT';
      const isCTB = b.status === 'CT';
      if (isCTA && !isCTB) return -1;
      if (!isCTA && isCTB) return 1;
      return (b.estGain || 0) - (a.estGain || 0);
    });
  } catch (e) {
    console.warn('[DashboardService] Open IPO fetch failed:', e.message);
  }

  const result = { activeCount: openSymbols.length, symbols: openSymbols };
  toCache(CACHE_KEY, result, 5 * 60_000);
  return result;
}

/** 5. Upcoming & Today's Board Meetings */
async function fetchBoardMeetings() {
  const CACHE_KEY = 'dashboard:todays_board_meetings';
  const cached = fromCache(CACHE_KEY, 5 * 60_000);
  if (cached) return cached;

  const dates = getFormattedDates();
  const cookies = await getBseCookies();
  const sessionHdr = cookies ? { Cookie: cookies } : {};

  let list = [];
  try {
    const raw = await bseGet(
      '/Corp_Fetch_BoardMeeting_With_Filter_ng/w',
      {
        SCRIPCODE: '',
        fromDT: dates.todayDDMMYYYY,
        ToDt: dates.futureDDMMYYYY,
        purposeCode: '',
        IsCanRev: '0',
        FLAGDUR: '0',
        ISUBGROUP_CODE: ' ',
        LnFlag: 'en'
      },
      8_000,
      sessionHdr
    );
    if (raw && typeof raw === 'object') {
      list = raw.Corp_fetch_BoardMeeting_Table1 || raw.Table || (Array.isArray(raw) ? raw : []);
    }
  } catch (err) {
    console.warn('[Dashboard Board Meetings primary error]', err.message);
  }

  let items = list.slice(0, 5).map(r => ({
    company: (r.Long_Name || r.SHORT_NAME || r.SLONGNAME || r.scripname || r.companyName || '').trim(),
    bseCode: String(r.scrip_code || r.SCRIP_CD || r.scripcode || '').trim(),
    date:    (r.MEETING_DATE || r.MEETING_BOARD_DATE || r.BOARD_DATE || 'Upcoming').trim(),
    purpose: (r.PURPOSE_NAME || r.PURPOSE || r.purpose || '').trim(),
    type:    'BOARD',
  })).filter(i => i.company);

  if (items.length === 0) {
    try {
      const aspxRows = await scrapeBoardMeetingsAspxDirect();
      if (aspxRows.length > 0) items = aspxRows.slice(0, 5);
    } catch {}
  }

  toCache(CACHE_KEY, items, 5 * 60_000);
  return items;
}

/** 6. Upcoming & Today's AGMs */
async function fetchAgms() {
  const CACHE_KEY = 'dashboard:todays_agms';
  const cached = fromCache(CACHE_KEY, 5 * 60_000);
  if (cached) return cached;

  const dates = getFormattedDates();
  const cookies = await getBseCookies();
  const sessionHdr = cookies ? { Cookie: cookies } : {};

  let list = [];
  try {
    const raw = await bseGet(
      '/Corp_Fetch_BoardMeeting_With_Filter_ng/w',
      {
        SCRIPCODE: '',
        fromDT: dates.todayDDMMYYYY,
        ToDt: dates.futureDDMMYYYY,
        purposeCode: '',
        IsCanRev: '0',
        FLAGDUR: '0',
        ISUBGROUP_CODE: ' ',
        LnFlag: 'en'
      },
      8_000,
      sessionHdr
    );
    if (raw && typeof raw === 'object') {
      const all = raw.Corp_fetch_BoardMeeting_Table1 || raw.Table || (Array.isArray(raw) ? raw : []);
      list = all.filter(r => (r.PURPOSE_NAME || '').toLowerCase().includes('agm') || (r.PURPOSE_NAME || '').toLowerCase().includes('annual general') || (r.PURPOSE_NAME || '').toLowerCase().includes('general'));
      if (!list.length) list = all.slice(0, 5);
    }
  } catch (err) {
    console.warn('[Dashboard AGMs primary error]', err.message);
  }

  let items = list.slice(0, 5).map(r => ({
    company: (r.Long_Name || r.SHORT_NAME || r.Short_name || r.SLONGNAME || r.companyName || '').trim(),
    bseCode: String(r.scrip_code || r.SCRIP_CD || r.scripcode || '').trim(),
    date:    (r.MEETING_DATE || r.MEETING_BOARD_DATE || r.BOARD_DATE || 'Upcoming').trim(),
    purpose: (r.PURPOSE_NAME || r.PURPOSE || r.purpose || '').trim(),
    type:    'AGM',
  })).filter(i => i.company);

  if (items.length === 0) {
    try {
      const aspxRows = await scrapeBoardMeetingsAspxDirect();
      if (aspxRows.length > 0) {
        items = aspxRows.map(r => ({ ...r, type: 'AGM' })).slice(0, 5);
      }
    } catch {}
  }

  toCache(CACHE_KEY, items, 5 * 60_000);
  return items;
}

/** 7. Volume Spurts */
async function fetchVolumeSpurts() {
  const CACHE_KEY = 'dashboard:spurts';
  const cached = fromCache(CACHE_KEY, 45_000);
  if (cached) return cached;

  const { getOrFetchSpurt } = require('../lib/spurtStore');
  const snapshot = await getOrFetchSpurt();

  const list = snapshot?.stocks || [];
  const items = list.slice(0, 5).map(s => ({
    name:       s.company || s.symbol || s.bseCode,
    bseCode:    s.bseCode,
    multiplier: s.volMultiple || 0,
    volume:     s.currentVolume || 0,
  }));

  toCache(CACHE_KEY, items, 45_000);
  return items;
}

/** 8. Bulk & Block Deals */
async function fetchDeals() {
  const CACHE_KEY = 'dashboard:deals';
  const cached = fromCache(CACHE_KEY, 2 * 60_000);
  if (cached) return cached;

  const dates = getFormattedDates();
  const cookies = await getBseCookies();
  const sessionHdr = cookies ? { Cookie: cookies } : {};

  let list = [];
  try {
    const raw = await bseGet(
      '/BulkDealData_ng/w',
      { DealType: 1, sc_code: '', FDate: dates.pastDDMMYYYY, TDate: dates.todayDDMMYYYY },
      4_500,
      sessionHdr
    );
    if (raw && typeof raw === 'object') {
      list = raw.Table || (Array.isArray(raw) ? raw : []);
    }
  } catch (err) {
    console.warn('[Dashboard Deals primary error]', err.message);
  }

  let items = list.slice(0, 5).map(r => {
    const qty   = Number(r.QUANTITY || r.quantity || 0);
    const price = parseFloat(String(r.PRICE || r.price || 0));
    return {
      company:     (r.scripname || r.SCRIP_NAME || r.CompanyName || '').trim(),
      bseCode:     String(r.SCRIP_CODE || r.SCRIP_CD || r.scripcode || '').trim(),
      dealType:    r.DEAL_TYPE === 2 ? 'BLOCK' : 'BULK',
      client:      (r.CLIENT_NAME || r.client_name || '').trim(),
      quantity:    qty,
      price:       price,
      value:       qty && price ? qty * price : 0,
    };
  }).filter(d => d.company);

  if (items.length === 0) {
    try {
      const aspxDeals = await scrapeBulkDealsAspxDirect();
      if (aspxDeals.length > 0) items = aspxDeals.slice(0, 5);
    } catch {}
  }

  toCache(CACHE_KEY, items, 2 * 60_000);
  return items;
}

// ── Shared Global Market Snapshot Engine with In-Flight Deduplication ──────────
let _inFlightGlobalPromise = null;

async function getGlobalMarketData(options = {}) {
  const force = Boolean(options.force);
  const GLOBAL_CACHE_KEY = 'dashboard:global_market';
  if (!force) {
    const cached = fromCache(GLOBAL_CACHE_KEY, 45_000);
    if (cached) return cached;
  }

  if (!force && _inFlightGlobalPromise) {
    return _inFlightGlobalPromise;
  }

  _inFlightGlobalPromise = (async () => {
    try {
      const [
        indicesResult,
        annStatsResult,
        moversResult,
        ipoResult,
        boardResult,
        agmResult,
        spurtsResult,
        dealsResult,
        fiiDiiResult,
      ] = await Promise.all([
        safe('indices',          () => fetchIndices(force)),
        safe('announcementStats', fetchAnnouncementStatsAndCategories),
        safe('marketMovers',     fetchMarketMovers),
        safe('ipo',              fetchIpo),
        safe('boardMeetings',    fetchBoardMeetings),
        safe('agms',             fetchAgms),
        safe('volumeSpurts',     fetchVolumeSpurts),
        safe('deals',            fetchDeals),
        safe('fiiDii',           () => getLatestFiiDiiData(force)),
      ]);

      const globalData = {
        indicesResult,
        annStatsResult,
        moversResult,
        ipoResult,
        boardResult,
        agmResult,
        spurtsResult,
        dealsResult,
        fiiDiiResult,
      };

      toCache(GLOBAL_CACHE_KEY, globalData, 45_000);
      return globalData;
    } finally {
      _inFlightGlobalPromise = null;
    }
  })();

  return _inFlightGlobalPromise;
}

/** 9. Watchlist Summary (Ultra-Fast Lean Query) */
async function buildWatchlistSummary(uid, boardMeetingItems = [], spurtItems = []) {
  if (!uid) {
    return {
      scriptCount: 0,
      announcementCount: 0,
      boardMeetingCount: 0,
      volumeSpurtCount: 0,
      topCompanies: [],
      groups: [],
    };
  }

  const watchlist = await getWatchlist(uid);
  const scriptCount = watchlist.length;

  if (scriptCount === 0) {
    return {
      scriptCount: 0,
      announcementCount: 0,
      boardMeetingCount: 0,
      volumeSpurtCount: 0,
      topCompanies: [],
      groups: [],
    };
  }

  const watchlistBseCodes = watchlist.map(s => s.ltdCode).filter(Boolean);
  const watchlistNseSymbols = watchlist.map(s => s.symbol).filter(Boolean);
  const watchlistCodesSet = new Set([...watchlistBseCodes, ...watchlistNseSymbols]);

  const { getDb } = require('../lib/mongoClient');
  const mongoDb = await getDb();
  const col = mongoDb.collection('announcements');

  const matchingAnnouncements = await col.find(
    {
      $or: [
        { scriptCode: { $in: watchlistBseCodes } },
        { bseCode: { $in: watchlistBseCodes } },
        { nseSymbol: { $in: watchlistNseSymbols } }
      ]
    },
    { projection: { scriptCode: 1, bseCode: 1, nseSymbol: 1, scriptName: 1, companyName: 1, exchange: 1 } }
  ).limit(300).toArray();

  const announcementCount = matchingAnnouncements.length;
  const boardMeetingCount = boardMeetingItems.filter(m => watchlistCodesSet.has(m.bseCode)).length;
  const volumeSpurtCount = spurtItems.filter(s => watchlistCodesSet.has(s.bseCode)).length;

  const companyMap = {};
  for (const a of matchingAnnouncements) {
    const code = a.scriptCode || a.bseCode || '';
    const sym  = a.nseSymbol  || '';
    const name = a.scriptName || a.companyName || code || sym;
    if (!name) continue;
    if (!companyMap[name]) companyMap[name] = { name, bseCode: code, symbol: sym, total: 0, bse: 0, nse: 0 };
    companyMap[name].total++;
    if (a.exchange === 'NSE') companyMap[name].nse++; else companyMap[name].bse++;
  }
  const topCompanies = Object.values(companyMap)
    .sort((a, b) => b.total - a.total).slice(0, 5);

  const groupMap = {};
  for (const s of watchlist) {
    const g = (s.group || '').trim();
    if (!g) continue;
    groupMap[g] = (groupMap[g] || 0) + 1;
  }
  const groups = Object.entries(groupMap)
    .map(([group, scripts]) => ({ group, scripts }))
    .sort((a, b) => b.scripts - a.scripts)
    .slice(0, 6);

  return {
    scriptCount,
    announcementCount,
    boardMeetingCount,
    volumeSpurtCount,
    topCompanies,
    groups,
  };
}

// ── Main Aggregator ────────────────────────────────────────────────────────────

async function getDashboardOverview(uid, options = {}) {
  const generatedAt = new Date().toISOString();

  // Run Global Market and User Watchlist in parallel
  const [globalData, watchlistSummaryResult] = await Promise.all([
    getGlobalMarketData(options),
    (async () => {
      try {
        const summary = await buildWatchlistSummary(uid);
        return { status: 'success', data: summary };
      } catch (err) {
        console.warn('[DashboardService] Watchlist summary error:', err.message);
        return { status: 'error', message: 'Could not load watchlist data' };
      }
    })(),
  ]);

  const {
    indicesResult,
    annStatsResult,
    moversResult,
    ipoResult,
    boardResult,
    agmResult,
    spurtsResult,
    dealsResult,
    fiiDiiResult,
  } = globalData;

  const annData = annStatsResult.status === 'success' ? annStatsResult.data : null;

  return {
    success: true,
    generatedAt,

    sources: {
      indices:          { status: indicesResult.status    },
      announcements:    { status: annStatsResult.status   },
      marketMovers:     { status: moversResult.status     },
      ipo:              { status: ipoResult.status        },
      boardMeetings:    { status: boardResult.status      },
      agms:             { status: agmResult.status        },
      volumeSpurts:     { status: spurtsResult.status     },
      deals:            { status: dealsResult.status      },
      fiiDii:           { status: fiiDiiResult?.status || 'unknown' },
      watchlist:        { status: watchlistSummaryResult.status  },
    },

    indices:      indicesResult.status === 'success'    ? indicesResult.data    : null,
    announcements: annData ? { total: annData.total, bse: annData.bse, nse: annData.nse, categories: annData.categories } : null,
    marketMovers: moversResult.status === 'success'     ? moversResult.data     : null,
    ipo:          ipoResult.status === 'success'        ? ipoResult.data        : null,
    boardMeetings: boardResult.status === 'success'     ? { items: boardResult.data }  : null,
    agms:         agmResult.status === 'success'        ? { items: agmResult.data }    : null,
    volumeSpurts: spurtsResult.status === 'success'     ? { items: spurtsResult.data } : null,
    deals:        dealsResult.status === 'success'      ? { items: dealsResult.data }  : null,
    fiiDii:       fiiDiiResult?.status === 'success'    ? fiiDiiResult.data            : null,
    watchlist:    watchlistSummaryResult.status === 'success'  ? watchlistSummaryResult.data  : null,
  };
}

module.exports = { getDashboardOverview, fetchIndices };
