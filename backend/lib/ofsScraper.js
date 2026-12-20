'use strict';

const axios = require('axios');
const cheerio = require('cheerio');
const { getDb } = require('./mongoClient');

// In-memory live cache & snapshot
let _ofsListCache = { data: null, fetchedAt: 0, stale: false, consecutiveFailures: 0 };
const _ofsDetailCache = new Map(); // slug -> { data, fetchedAt, lastDbWriteAt, fingerprint, isClosed }
const _inFlightDetailPromises = new Map(); // slug -> Promise

const CACHE_TTL_MS = 60 * 1000; // 1 minute (60,000ms)
const DETAIL_LIVE_TTL_MS = 25 * 1000; // Coalesce 30s multi-user polls safely within 25s
const DETAIL_CLOSED_TTL_MS = 15 * 60 * 1000; // Cache closed/final bid books for 15m in RAM
const DETAIL_MONGO_SAVE_MS = 3 * 60 * 1000; // Throttle MongoDB writes unless book changed
let _pollerTimer = null;

const OFS_PROFILES = [
  {
    name: 'Chrome 131 Direct',
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.9',
      'Accept-Encoding': 'gzip, deflate, br',
      'sec-ch-ua': '"Google Chrome";v="131", "Chromium";v="131", "Not_A Brand";v="24"',
      'sec-ch-ua-mobile': '?0',
      'sec-ch-ua-platform': '"Windows"',
      'sec-fetch-dest': 'document',
      'sec-fetch-mode': 'navigate',
      'sec-fetch-site': 'none',
      'Upgrade-Insecure-Requests': '1',
    },
  },
  {
    name: 'Edge 131 Same-Origin',
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.9',
      'Accept-Encoding': 'gzip, deflate, br',
      'Referer': 'https://www.ipoguru.in/',
      'sec-ch-ua': '"Microsoft Edge";v="131", "Chromium";v="131", "Not_A Brand";v="24"',
      'sec-ch-ua-mobile': '?0',
      'sec-ch-ua-platform': '"Windows"',
      'sec-fetch-dest': 'document',
      'sec-fetch-mode': 'navigate',
      'sec-fetch-site': 'same-origin',
      'Upgrade-Insecure-Requests': '1',
    },
  },
  {
    name: 'Minimal HTTP Fetch',
    headers: {
      'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.9',
      'Accept-Encoding': 'gzip, deflate, br',
    },
  },
];

function isChallengeHtml(html) {
  if (!html || typeof html !== 'string') return true;
  const snippet = html.slice(0, 4000).toLowerCase();
  return (
    snippet.includes('just a moment...') ||
    snippet.includes('cf-browser-verification') ||
    snippet.includes('attention required! | cloudflare') ||
    snippet.includes('/cdn-cgi/challenge-platform')
  );
}

async function requestWithProfiles(url, customTimeout = 10000) {
  let lastError = null;
  for (const profile of OFS_PROFILES) {
    try {
      const res = await axios.get(url, {
        headers: profile.headers,
        timeout: customTimeout,
        validateStatus: () => true,
      });
      if (res.status >= 400) {
        lastError = new Error(`HTTP ${res.status} (${profile.name})`);
        continue;
      }
      if (!res.data || isChallengeHtml(res.data)) {
        lastError = new Error(`Upstream bot challenge / invalid HTML (${profile.name})`);
        continue;
      }
      return res;
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError || new Error(`Failed to fetch ${url} across all browser profiles`);
}

function normalizeCellValue(val, fallback = 'N/A') {
  const cleaned = String(val || '').replace(/\s+/g, ' ').trim();
  if (!cleaned || cleaned === '-' || cleaned === '—' || cleaned === '--') return fallback;
  return cleaned;
}

function recomputeOfsItemStatus(item, todayIST = getISTDateString()) {
  if (!item || typeof item !== 'object') return item;
  const offerDate = String(item.offerDate || '').trim();
  let status = 'CLOSED';
  if (item.isPastSection === true) {
    status = 'CLOSED';
  } else if (/^\d{4}-\d{2}-\d{2}$/.test(offerDate)) {
    if (offerDate === todayIST) status = 'OPEN';
    else if (offerDate > todayIST) status = 'UPCOMING';
    else status = 'CLOSED';
  }
  return {
    ...item,
    subscription: normalizeCellValue(item.subscription, 'N/A'),
    cutoffPrice: normalizeCellValue(item.cutoffPrice, 'N/A'),
    sharesOffered: normalizeCellValue(item.sharesOffered, 'N/A'),
    status,
    statusRaw: status === 'OPEN' ? 'Open Today' : (status === 'UPCOMING' ? 'Upcoming' : 'Closed'),
  };
}

function recomputeSnapshotStatuses(snapshot) {
  if (!snapshot || !Array.isArray(snapshot.data)) return snapshot;
  const todayIST = getISTDateString();
  const data = snapshot.data.map((item) => recomputeOfsItemStatus(item, todayIST));
  return {
    ...snapshot,
    total: data.length,
    data,
  };
}

function parseNumber(str) {
  if (!str) return 0;
  const cleaned = String(str).replace(/,/g, '').trim();
  const val = parseInt(cleaned, 10);
  return isNaN(val) ? 0 : val;
}

function getISTDateString() {
  const now = new Date();
  const istMs = now.getTime() + (5.5 * 60 * 60 * 1000);
  return new Date(istMs).toISOString().slice(0, 10);
}

/**
 * Returns the latest in-memory snapshot synchronously (Volume Spurt contract).
 * Returns null if the poller has not completed its first successful fetch.
 */
function getLatestOfs() {
  const now = Date.now();
  if (_ofsListCache.data && (now - _ofsListCache.fetchedAt) < CACHE_TTL_MS) {
    return recomputeSnapshotStatuses(_ofsListCache.data);
  }
  return null;
}

function resolveTableColumnIndexes($, $tbl) {
  const headers = $tbl.find('thead th').map((_, th) => $(th).text().replace(/\s+/g, ' ').trim().toLowerCase()).get();
  if (headers.length === 0) {
    return {
      headers,
      script: 0,
      offerDate: 1,
      category: 2,
      offered: 3,
      greenShoe: -1,
      subscription: 4,
      cutoff: 5,
      action: 6,
    };
  }
  const findIdx = (patterns, fallback = -1) => {
    const idx = headers.findIndex((h) => patterns.some((p) => h.includes(p)));
    return idx >= 0 ? idx : fallback;
  };
  return {
    headers,
    script: findIdx(['script', 'company', 'issue'], 0),
    offerDate: findIdx(['offer date', 'date'], 1),
    category: findIdx(['category'], 2),
    offered: findIdx(['offered', 'shares'], 3),
    greenShoe: findIdx(['green shoe'], -1),
    subscription: findIdx(['subscription', 'sub'], -1),
    cutoff: findIdx(['cutoff', 'cut-off', 'floor'], -1),
    action: findIdx(['action'], headers.length - 1),
  };
}

function parseOfsListHtml(html, todayIST, defaultPast = false) {
  const $ = cheerio.load(html);
  const bodyText = $('body').text().replace(/\s+/g, ' ');
  const hasExplicitEmpty = /no active or upcoming ofs/i.test(bodyText);
  const tableCount = $('table').length;

  if (tableCount === 0 && !hasExplicitEmpty) {
    throw new Error('Unexpected OFS HTML structure (no tables found)');
  }

  const ofsItems = [];
  $('table').each((_, tbl) => {
    const $tbl = $(tbl);
    const cols = resolveTableColumnIndexes($, $tbl);
    const headerBlob = cols.headers.join(' ');
    const headingText = $tbl.closest('section, div').prevAll('h1, h2, h3').first().text().trim()
      || $tbl.parent().prevAll('h1, h2, h3').first().text().trim()
      || $tbl.prevAll('h1, h2, h3').first().text().trim();

    const isPastSection = Boolean(
      defaultPast ||
      headerBlob.includes('final subscription') ||
      headerBlob.includes('green shoe') ||
      /past\s*ofs/i.test(headingText)
    );

    $tbl.find('tbody tr').each((__, element) => {
      const $row = $(element);
      const cells = $row.find('td');
      if (cells.length < 5) return;

      const scriptCell = cells.eq(cols.script);
      const scriptP = scriptCell.find('p.font-bold').first().text().trim()
        || scriptCell.find('p').first().text().trim()
        || scriptCell.find('div').first().text().trim();
      const fullTextCol0 = scriptCell.text().trim().replace(/\s+/g, ' ');
      const companyP = scriptCell.find('p.text-xs').text().trim()
        || (scriptP ? fullTextCol0.replace(scriptP, '').trim() : fullTextCol0);

      const offerDate = cells.eq(cols.offerDate).text().replace(/\s+/g, ' ').trim();
      const category = cells.eq(cols.category).text().replace(/\s+/g, ' ').trim() || 'Retail';
      const offeredSharesStr = cells.eq(cols.offered).text().trim();
      const greenShoeStr = cols.greenShoe >= 0 ? cells.eq(cols.greenShoe).text().trim() : '';
      const subscriptionStr = cols.subscription >= 0 ? cells.eq(cols.subscription).text().trim() : '';
      const cutoffStr = cols.cutoff >= 0 ? cells.eq(cols.cutoff).text().trim() : '';
      const actionCell = cols.action >= 0 ? cells.eq(cols.action) : cells.last();
      const href = actionCell.find('a').attr('href') || $row.find('a').attr('href') || '';

      let slug = '';
      if (href) {
        const parts = href.split('/ofs/');
        if (parts.length > 1) {
          slug = parts[1].replace(/\/$/, '');
        }
      }

      const scriptName = scriptP || fullTextCol0 || 'OFS Issue';
      const item = recomputeOfsItemStatus({
        id: slug || `${scriptName.toLowerCase().replace(/\s+/g, '-')}-${category.toLowerCase()}-${offerDate}`,
        scriptName,
        companyName: companyP || scriptName,
        offerDate,
        category,
        sharesOffered: normalizeCellValue(offeredSharesStr, 'N/A'),
        sharesOfferedNum: parseNumber(offeredSharesStr),
        greenShoe: normalizeCellValue(greenShoeStr, 'N/A'),
        subscription: normalizeCellValue(subscriptionStr, 'N/A'),
        cutoffPrice: normalizeCellValue(cutoffStr, 'N/A'),
        isPastSection,
        slug,
        detailUrl: href.startsWith('http') ? href : (href ? `https://www.ipoguru.in${href}` : ''),
      }, todayIST);

      ofsItems.push(item);
    });
  });

  return { items: ofsItems, hasExplicitEmpty };
}

/**
 * Scrapes live, upcoming & recent past OFS issues from https://www.ipoguru.in/ofs
 * (with /past-ofs history enrichment and MongoDB snapshot failover).
 */
async function fetchOfsList(options = {}) {
  const { forceRefresh = false } = options;
  const now = Date.now();

  if (!forceRefresh && _ofsListCache.data && (now - _ofsListCache.fetchedAt) < CACHE_TTL_MS) {
    return recomputeSnapshotStatuses(_ofsListCache.data);
  }

  try {
    const todayIST = getISTDateString();
    const res = await requestWithProfiles('https://www.ipoguru.in/ofs', 10000);
    const mainParsed = parseOfsListHtml(res.data, todayIST, false);

    const byKey = new Map();
    for (const item of mainParsed.items) {
      byKey.set(item.slug || item.id, item);
    }

    // Best-effort enrichment from /past-ofs so CLOSED filter includes recent issues beyond top 4
    try {
      const pastRes = await requestWithProfiles('https://www.ipoguru.in/past-ofs', 6000);
      const pastParsed = parseOfsListHtml(pastRes.data, todayIST, true);
      for (const item of pastParsed.items) {
        const key = item.slug || item.id;
        if (!byKey.has(key) && byKey.size < 12) {
          byKey.set(key, item);
        }
      }
    } catch {
      // Non-fatal: /ofs already carries live + latest 4 past rows
    }

    const ofsItems = Array.from(byKey.values());
    if (ofsItems.length === 0 && !mainParsed.hasExplicitEmpty) {
      throw new Error('Parsed 0 OFS issues from upstream without explicit empty notice');
    }

    const payload = {
      scrapedAt: new Date().toISOString(),
      total: ofsItems.length,
      stale: false,
      consecutiveFailures: 0,
      data: ofsItems
    };

    _ofsListCache = { data: payload, fetchedAt: now };

    // Asynchronously persist latest snapshot to MongoDB for cold-boot continuity
    try {
      getDb().then(db => {
        db.collection('ofs_snapshots').updateOne(
          { _id: 'latest' },
          { $set: { _id: 'latest', scrapedAt: payload.scrapedAt, total: payload.total, data: payload.data, updatedAt: new Date() } },
          { upsert: true }
        ).catch(() => {});
      }).catch(() => {});
    } catch {}

    // Asynchronously pre-fetch bid books for active OPEN/UPCOMING issues in background
    const activeSlugs = ofsItems.filter(i => (i.status === 'OPEN' || i.status === 'UPCOMING') && i.slug).map(i => i.slug);
    Promise.allSettled(activeSlugs.map(slug => fetchOfsDetail(slug, { forceRefresh: true }))).catch(() => {});

    return payload;

  } catch (err) {
    console.error('[OFS Scraper Error]', err.message);
    if (_ofsListCache.data && Array.isArray(_ofsListCache.data.data) && _ofsListCache.data.data.length > 0) {
      const refreshed = recomputeSnapshotStatuses({
        ..._ofsListCache.data,
        stale: true,
        consecutiveFailures: (_ofsListCache.data.consecutiveFailures || 0) + 1,
        lastError: err.message,
      });
      _ofsListCache.data = refreshed;
      return refreshed;
    }

    // Attempt MongoDB cold snapshot recovery before returning empty
    try {
      const db = await getDb();
      const snap = await db.collection('ofs_snapshots').findOne({ _id: 'latest' });
      if (snap && Array.isArray(snap.data)) {
        const refreshed = recomputeSnapshotStatuses({
          scrapedAt: snap.scrapedAt || new Date().toISOString(),
          total: snap.total || snap.data.length,
          stale: true,
          consecutiveFailures: 1,
          lastError: err.message,
          data: snap.data,
        });
        _ofsListCache = {
          data: refreshed,
          fetchedAt: Date.now(),
        };
        return refreshed;
      }
    } catch (dbErr) {
      console.warn('[OFS Scraper] MongoDB snapshot fallback error:', dbErr.message);
    }

    // Fail-safe graceful fallback — never crash the frontend
    return {
      scrapedAt: new Date().toISOString(),
      total: 0,
      stale: true,
      consecutiveFailures: 1,
      data: [],
      error: err.message,
    };
  }
}

function parseBidBookTable($, $tbl) {
  const headers = $tbl.find('thead th').map((_, th) => $(th).text().replace(/\s+/g, ' ').trim().toLowerCase()).get();
  const findCol = (matcher) => headers.findIndex((h) => matcher(h));

  const hasHeaders = headers.length > 0;
  const priceIdx = hasHeaders ? findCol((h) => h.includes('price')) : -1;
  const bseIdx = hasHeaders ? findCol((h) => h === 'bse' || h.includes('bse')) : -1;
  const nseIdx = hasHeaders ? findCol((h) => h === 'nse' || h.includes('nse')) : -1;
  const totalIdx = hasHeaders ? findCol((h) => h.includes('total')) : -1;
  const cutoffIdx = hasHeaders ? findCol((h) => h.includes('cut-off') || h.includes('cutoff') || h.includes('result') || h.includes('status')) : -1;

  const rows = [];
  $tbl.find('tbody tr').each((_, tr) => {
    const cells = $(tr).find('td').map((__, td) => $(td).text().replace(/\s+/g, ' ').trim()).get();
    if (cells.length < 3) return;

    const pIdx = hasHeaders ? (priceIdx >= 0 ? priceIdx : 0) : 0;
    const bIdx = hasHeaders ? bseIdx : 1;
    const nIdx = hasHeaders ? nseIdx : (cells.length >= 5 ? 2 : -1);
    const tIdx = hasHeaders ? (totalIdx >= 0 ? totalIdx : (cells.length >= 5 ? 3 : 2)) : (cells.length >= 5 ? 3 : 2);
    const cIdx = hasHeaders ? cutoffIdx : (cells.length >= 5 ? 4 : 3);

    rows.push({
      price: cells[pIdx] || 'N/A',
      bseQty: bIdx >= 0 ? (cells[bIdx] || '—') : '—',
      nseQty: nIdx >= 0 ? (cells[nIdx] || '—') : '—',
      totalQty: tIdx >= 0 ? (cells[tIdx] || '0') : '0',
      cutoffStatus: normalizeCellValue(cIdx >= 0 ? cells[cIdx] : '', '—'),
    });
  });

  return rows;
}

function isDetailClosed(slug, bodyText = '') {
  const listSnap = getLatestOfs();
  const match = (listSnap?.data || []).find((i) => i.slug === slug || i.id === slug);
  if (match && match.status === 'CLOSED') return true;
  if (match && (match.status === 'OPEN' || match.status === 'UPCOMING')) return false;
  return /\bStatus\s+Closed\b/i.test(bodyText);
}

/**
 * Scrapes specific OFS detail page for Cut-off Price & Live Combined NSE+BSE Bid Book.
 * Coalesces concurrent polls in-flight and respects tiered TTLs so 30s polling never hits
 * upstream or database limits regardless of active user count.
 */
async function fetchOfsDetail(slug, options = {}) {
  const cleanSlug = String(slug || '').trim().toLowerCase();
  if (!cleanSlug || !/^[a-z0-9-]+$/.test(cleanSlug)) {
    throw new Error('Invalid OFS slug');
  }
  const { forceRefresh = false, live = false } = options;
  const now = Date.now();

  const cached = _ofsDetailCache.get(cleanSlug);
  if (!forceRefresh && cached) {
    const effectiveTtl = live
      ? DETAIL_LIVE_TTL_MS
      : (cached.isClosed && cached.data?.bidBook?.length > 0 ? DETAIL_CLOSED_TTL_MS : CACHE_TTL_MS);
    if ((now - cached.fetchedAt) < effectiveTtl) {
      return cached.data;
    }
  }

  // Coalesce concurrent requests for the same slug into a single upstream fetch
  if (!forceRefresh && _inFlightDetailPromises.has(cleanSlug)) {
    return _inFlightDetailPromises.get(cleanSlug);
  }

  const promise = _executeFetchOfsDetail(cleanSlug, now, cached).finally(() => {
    if (_inFlightDetailPromises.get(cleanSlug) === promise) {
      _inFlightDetailPromises.delete(cleanSlug);
    }
  });
  _inFlightDetailPromises.set(cleanSlug, promise);
  return promise;
}

async function _executeFetchOfsDetail(slug, now, cached) {
  const url = `https://www.ipoguru.in/ofs/${slug}`;

  try {
    const res = await requestWithProfiles(url, 10000);

    const $ = cheerio.load(res.data);
    const pageTitle = $('title').text().trim();

    let cutoffPrice = 'N/A';
    let floorPrice = 'N/A';

    // Prefer compact metric cards / spans containing an explicit ₹ currency price
    $('.grid > div, table tr, div, p, li').each((_, el) => {
      const text = $(el).text().replace(/\s+/g, ' ').trim();
      if (!text || text.length > 180) return;

      if (cutoffPrice === 'N/A' && /(?:Cut-off Price|Indicative Price)/i.test(text)) {
        const match = text.match(/(?:Cut-off Price|Indicative Price)[^₹\d]{0,35}₹\s*([\d,]+(?:\.\d+)?)/i)
          || text.match(/(?:Cut-off Price|Indicative Price)[^₹\d]{0,15}([\d,]+(?:\.\d+)?)/i);
        if (match) cutoffPrice = `₹${match[1]}`;
      }
      if (floorPrice === 'N/A' && /Floor Price/i.test(text)) {
        const match = text.match(/Floor Price[^₹\d]{0,35}₹\s*([\d,]+(?:\.\d+)?)/i)
          || text.match(/Floor Price\s*[:\-]?\s*([\d,]+(?:\.\d+)?)/i);
        if (match) floorPrice = `₹${match[1]}`;
      }
    });

    const bodyText = $('body').text().replace(/\s+/g, ' ');
    const subMatch = bodyText.match(/Subscription\s+([\d,.]+x)/i);
    const updatedMatch = bodyText.match(/(?:Live\s+)?Bid\s+Book\s+Updated\s+([0-9:]+\s*(?:AM|PM)\s*IST)/i);
    const subscription = subMatch ? subMatch[1] : null;
    const exchangeUpdated = updatedMatch ? updatedMatch[1].trim() : null;

    const bidBook = [];
    $('table').each((_, tbl) => {
      const headerText = $(tbl).find('thead tr').text().toLowerCase();
      if (headerText.includes('price') || headerText.includes('bse') || headerText.includes('nse')) {
        bidBook.push(...parseBidBookTable($, $(tbl)));
      }
    });

    // OFS order-book quantities at each price level are ALREADY cumulative (>= price),
    // so peak demand across rows is the true cumulative bid book size (never summed across levels).
    const peakTotalBids = bidBook.reduce((max, row) => Math.max(max, parseNumber(row.totalQty)), 0);
    const peakBseBids = bidBook.reduce((max, row) => Math.max(max, parseNumber(row.bseQty)), 0);
    const peakNseBids = bidBook.reduce((max, row) => Math.max(max, parseNumber(row.nseQty)), 0);

    const detailPayload = {
      slug,
      pageTitle,
      scrapedAt: new Date().toISOString(),
      summary: {
        cutoffPrice: cutoffPrice !== 'N/A' ? cutoffPrice : 'At Market/Floor',
        floorPrice: floorPrice !== 'N/A' ? floorPrice : 'N/A',
        subscription,
        exchangeUpdated,
        totalBids: peakTotalBids,
        bseBids: peakBseBids,
        nseBids: peakNseBids,
      },
      bidBook
    };

    const fingerprint = `${detailPayload.summary.cutoffPrice}|${peakTotalBids}|${bidBook.length}|${subscription || ''}`;
    const closedStatus = isDetailClosed(slug, bodyText);
    const shouldWriteDb = !cached
      || cached.fingerprint !== fingerprint
      || (now - (cached.lastDbWriteAt || 0)) >= DETAIL_MONGO_SAVE_MS;

    _ofsDetailCache.set(slug, {
      data: detailPayload,
      fetchedAt: now,
      lastDbWriteAt: shouldWriteDb ? now : (cached?.lastDbWriteAt || 0),
      fingerprint,
      isClosed: closedStatus,
    });

    // Persist to MongoDB only when payload changed or throttle window elapsed
    if (shouldWriteDb) {
      try {
        const db = await getDb();
        await db.collection('ofs_details').updateOne(
          { _id: slug },
          { $set: { ...detailPayload, _id: slug, savedAt: new Date() } },
          { upsert: true }
        );
      } catch (dbErr) {
        console.warn('[OFS Scraper] MongoDB detail save warning:', dbErr.message);
      }
    }

    return detailPayload;

  } catch (err) {
    console.error(`[OFS Detail Scraper Error for ${slug}]`, err.message);
    if (cached) return { ...cached.data, stale: true };

    // Try loading snapshot from MongoDB
    try {
      const db = await getDb();
      const stored = await db.collection('ofs_details').findOne({ _id: slug });
      if (stored) {
        console.log(`[OFS Detail Scraper] Serving MongoDB snapshot for ${slug}`);
        delete stored._id;
        const payload = { ...stored, stale: true };
        _ofsDetailCache.set(slug, { data: payload, fetchedAt: now });
        return payload;
      }
    } catch (dbErr) {
      console.warn('[OFS Detail Scraper] MongoDB read warning:', dbErr.message);
    }

    // Graceful fallback from list snapshot metadata — never crash with 500
    const listSnapshot = getLatestOfs() || {};
    const issueMatch = (listSnapshot.data || []).find(i => i.slug === slug || i.id === slug);

    return {
      slug,
      pageTitle: issueMatch?.companyName || issueMatch?.scriptName || 'OFS Detail',
      scrapedAt: new Date().toISOString(),
      stale: true,
      summary: {
        cutoffPrice: issueMatch?.cutoffPrice && issueMatch.cutoffPrice !== 'N/A' ? issueMatch.cutoffPrice : 'At Market/Floor',
        floorPrice: issueMatch?.floorPrice && issueMatch.floorPrice !== 'N/A' ? issueMatch.floorPrice : 'N/A',
        totalBids: 0,
        bseBids: 0,
        nseBids: 0,
      },
      bidBook: [],
      isArchived: true,
    };
  }
}

/**
 * Starts background poller to keep OFS list and bid books pre-warmed every 60 seconds
 */
function startOfsPoller() {
  if (_pollerTimer) return;
  console.log('[OFS Poller] Started — pre-fetching list & bid books every 60 seconds');

  const poll = async () => {
    try {
      await fetchOfsList({ forceRefresh: true });
    } catch (e) {
      console.error('[OFS Poller Error]', e.message);
    }
  };

  poll();
  _pollerTimer = setInterval(poll, CACHE_TTL_MS);
}

module.exports = {
  getLatestOfs,
  fetchOfsList,
  fetchOfsDetail,
  startOfsPoller,
  parseOfsListHtml,
  parseBidBookTable,
  recomputeOfsItemStatus,
  recomputeSnapshotStatuses,
  requestWithProfiles,
  isChallengeHtml,
  normalizeCellValue,
};
