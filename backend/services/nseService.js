const axios = require('axios');
const nseCache = require('../cache/nseCache');
const { normalizeNseDataset } = require('../utils/normalizeNseData');
const { generateNseCsv } = require('../utils/generateCsv');
const { getNSECookies } = require('../lib/nseScraper');
const { getDb } = require('../lib/mongoClient');

const NSE_CATEGORIES = ['allSec', 'NIFTY', 'BANKNIFTY', 'NIFTYNEXT50', 'SecGtr20', 'SecLwr20', 'FOSec'];

const NSE_MOVERS_PROFILES = [
  {
    name: 'Chrome 131 Windows',
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      'Accept': 'application/json, text/plain, */*',
      'Accept-Language': 'en-US,en;q=0.9',
      'Accept-Encoding': 'gzip, deflate, br',
      'Referer': 'https://www.nseindia.com/market-data/live-equity-market',
      'sec-ch-ua': '"Google Chrome";v="131", "Chromium";v="131", "Not_A Brand";v="24"',
      'sec-ch-ua-mobile': '?0',
      'sec-ch-ua-platform': '"Windows"',
      'Sec-Fetch-Dest': 'empty',
      'Sec-Fetch-Mode': 'cors',
      'Sec-Fetch-Site': 'same-origin',
      'Connection': 'keep-alive',
    },
  },
  {
    name: 'Edge 131 Windows',
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
      'Accept': 'application/json, text/plain, */*',
      'Accept-Language': 'en-US,en;q=0.9',
      'Accept-Encoding': 'gzip, deflate, br',
      'Referer': 'https://www.nseindia.com/market-data/live-equity-market',
      'sec-ch-ua': '"Microsoft Edge";v="131", "Chromium";v="131", "Not_A Brand";v="24"',
      'sec-ch-ua-mobile': '?0',
      'sec-ch-ua-platform': '"Windows"',
      'Sec-Fetch-Dest': 'empty',
      'Sec-Fetch-Mode': 'cors',
      'Sec-Fetch-Site': 'same-origin',
      'Connection': 'keep-alive',
    },
  },
  {
    name: 'Safari macOS',
    headers: {
      'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Safari/605.1.15',
      'Accept': 'application/json, text/plain, */*',
      'Accept-Language': 'en-US,en;q=0.9',
      'Referer': 'https://www.nseindia.com/market-data/live-equity-market',
      'Connection': 'keep-alive',
    },
  },
];

// Persistent in-memory fallback cache across requests (pure NSE only)
const _fallbackDatasetCache = new Map(); // key -> { data, csv, timestamp }

async function saveNseSnapshotToDb(type, index, data, csv) {
  if (!Array.isArray(data) || data.length === 0) return;
  try {
    const db = await getDb();
    await db.collection('nse_movers_snapshots').updateOne(
      { _id: `${type}_${index}` },
      {
        $set: {
          type,
          index,
          data,
          csv,
          updatedAt: new Date(),
        },
      },
      { upsert: true }
    );
  } catch (err) {
    console.warn(`[nseService] Snapshot save warning (${type}_${index}):`, err.message);
  }
}

async function loadNseSnapshotFromDb(type, index) {
  try {
    const db = await getDb();
    const doc = await db.collection('nse_movers_snapshots').findOne({ _id: `${type}_${index}` });
    if (doc && Array.isArray(doc.data) && doc.data.length > 0) {
      return {
        data: doc.data,
        csv: doc.csv || generateNseCsv(doc.data),
        timestamp: doc.updatedAt ? new Date(doc.updatedAt).getTime() : Date.now(),
      };
    }
  } catch (err) {
    console.warn(`[nseService] Snapshot load warning (${type}_${index}):`, err.message);
  }
  return null;
}

/**
 * Queries NSE live-analysis-variations using direct-first desktop profiles,
 * with cookie-authenticated session fallback if challenged.
 */
async function fetchLiveVariationsFromNse(normType) {
  const nseIndexParam = normType === 'loser' ? 'loosers' : 'gainers';
  const nseUrl = `https://www.nseindia.com/api/live-analysis-variations?index=${nseIndexParam}`;
  let lastErr = null;

  // Strategy 1: Direct fast browser fetch across rotating desktop profiles (bypasses homepage Akamai barrier)
  for (const profile of NSE_MOVERS_PROFILES) {
    try {
      const res = await axios.get(nseUrl, {
        headers: profile.headers,
        timeout: 8000,
        validateStatus: (s) => s === 200,
      });
      if (res?.data && typeof res.data === 'object' && (res.data.allSec || res.data.NIFTY)) {
        return res.data;
      }
    } catch (err) {
      lastErr = err;
    }
  }

  // Strategy 2: Session cookie fallback if direct profiles were challenged
  try {
    const cookies = await getNSECookies().catch(() => '');
    if (cookies) {
      const res = await axios.get(nseUrl, {
        headers: {
          ...NSE_MOVERS_PROFILES[0].headers,
          'Cookie': cookies,
        },
        timeout: 10000,
        validateStatus: (s) => s === 200,
      });
      if (res?.data && typeof res.data === 'object' && (res.data.allSec || res.data.NIFTY)) {
        return res.data;
      }
    }
  } catch (err) {
    lastErr = err;
  }

  if (lastErr) {
    console.warn(`[nseService] Direct NSE live variations unavailable (${normType}):`, lastErr.message);
  }
  return null;
}

/**
 * Fetches and normalizes pure NSE Gainers or Losers dataset for a specific index category.
 * Implements multi-profile direct fetching, 30s server-side caching, in-flight deduplication,
 * all-category cache hydration, and NSE-only snapshot recovery (never mixes BSE stocks).
 */
async function getNseGainersLosers(type = 'gainer', index = 'allSec') {
  const normType = type === 'loser' ? 'loser' : 'gainer';
  const normIndex = index || 'allSec';
  const cacheKey = `NSE:${normType}:${normIndex}`;

  // 1. Check Hot Cache
  const cachedEntry = nseCache.get(cacheKey);
  if (cachedEntry && !cachedEntry.isStale && Array.isArray(cachedEntry.data)) {
    return {
      success: true,
      cached: true,
      exchange: 'NSE',
      type: normType,
      index: normIndex,
      timestamp: cachedEntry.timestamp,
      data: cachedEntry.data,
      csv: cachedEntry.csv,
      gateway: 'direct-cached',
    };
  }

  // 2. Request Deduplication: Reuse active in-flight request if present
  const activeInFlight = nseCache.getInFlight(cacheKey);
  if (activeInFlight) {
    const result = await activeInFlight;
    return { ...result, cached: true };
  }

  // 3. Fetch fresh pure NSE data (or recover NSE-only snapshot if NSE is challenged)
  const fetchPromise = (async () => {
    const rawData = await fetchLiveVariationsFromNse(normType);
    let fetchSucceeded = false;
    let normalizedData = [];

    if (rawData) {
      fetchSucceeded = true;

      // Hydrate all 7 categories from the single NSE response so category switches are instant
      for (const catKey of NSE_CATEGORIES) {
        if (rawData[catKey] && Array.isArray(rawData[catKey].data)) {
          const catNorm = normalizeNseDataset(rawData[catKey].data, normType);
          const catCsv = generateNseCsv(catNorm);
          const catCacheKey = `NSE:${normType}:${catKey}`;
          nseCache.set(catCacheKey, catNorm, catCsv);
          if (catNorm.length > 0) {
            _fallbackDatasetCache.set(catCacheKey, { data: catNorm, csv: catCsv, timestamp: Date.now() });
            saveNseSnapshotToDb(normType, catKey, catNorm, catCsv);
          }
          if (catKey === normIndex) {
            normalizedData = catNorm;
          }
        }
      }

      // Handle requested index if custom/unlisted key exists in rawData
      if (!NSE_CATEGORIES.includes(normIndex) && rawData[normIndex]?.data) {
        normalizedData = normalizeNseDataset(rawData[normIndex].data, normType);
      }
    }

    // 4. NSE-Only Memory Snapshot Fallback (if NSE fetch failed)
    let isStale = false;
    let gateway = fetchSucceeded ? 'direct' : 'unavailable';
    let snapshotTimestamp = Date.now();

    if (!fetchSucceeded && _fallbackDatasetCache.has(cacheKey)) {
      const snap = _fallbackDatasetCache.get(cacheKey);
      normalizedData = snap.data;
      snapshotTimestamp = snap.timestamp;
      isStale = true;
      gateway = 'nse-memory-snapshot';
      console.warn(`[nseService] Serving NSE memory snapshot for ${cacheKey} (${normalizedData.length} rows)`);
    }

    // 5. NSE-Only MongoDB Snapshot Fallback (survives cold boots/restarts without mixing BSE)
    if (!fetchSucceeded && normalizedData.length === 0) {
      const dbSnap = await loadNseSnapshotFromDb(normType, normIndex);
      if (dbSnap) {
        normalizedData = dbSnap.data;
        snapshotTimestamp = dbSnap.timestamp;
        isStale = true;
        gateway = 'nse-db-snapshot';
        _fallbackDatasetCache.set(cacheKey, dbSnap);
        console.warn(`[nseService] Serving NSE MongoDB snapshot for ${cacheKey} (${normalizedData.length} rows)`);
      }
    }

    const csvContent = generateNseCsv(normalizedData || []);
    if (fetchSucceeded) {
      nseCache.set(cacheKey, normalizedData, csvContent);
    }

    return {
      success: true,
      cached: false,
      stale: isStale,
      exchange: 'NSE',
      type: normType,
      index: normIndex,
      timestamp: snapshotTimestamp,
      data: normalizedData || [],
      csv: csvContent,
      gateway,
    };
  })();

  nseCache.setInFlight(cacheKey, fetchPromise);

  try {
    const result = await fetchPromise;
    return result;
  } catch (err) {
    console.error(`[nseService] Error fetching ${cacheKey}:`, err.message);

    if (cachedEntry && Array.isArray(cachedEntry.data) && cachedEntry.data.length > 0) {
      return {
        success: true,
        cached: true,
        stale: true,
        exchange: 'NSE',
        type: normType,
        index: normIndex,
        timestamp: cachedEntry.timestamp,
        data: cachedEntry.data,
        csv: cachedEntry.csv,
        gateway: 'nse-stale-cache',
      };
    }

    throw new Error(`Unable to fetch NSE data for ${normIndex}: ${err.message}`);
  } finally {
    nseCache.clearInFlight(cacheKey);
  }
}

module.exports = {
  getNseGainersLosers,
};
