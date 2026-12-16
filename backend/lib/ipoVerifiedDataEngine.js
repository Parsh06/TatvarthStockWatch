'use strict';

/**
 * ipoVerifiedDataEngine.js (Layer 1 — Zero-Trust Verified Data Engine)
 *
 * Resolves official IPO identity across NSE Official APIs, Chittorgarh RHP Extracts,
 * and InvestorGain/MainboardGMP trackers. Enforces provenance envelopes (ProvenanceField<T>),
 * separates full 12M Fiscal Years from stub periods, runs REC_01..REC_05 financial
 * reconciliation checks, and calculates the 5-dimension Data Confidence & Coverage metrics.
 *
 * Strictly zero-trust: never accepts financials, GMP, subscriptions, or PANs from clients.
 */

const crypto = require('crypto');
const axios = require('axios');
const { getCanonicalIpoKey, computeNameSimilarity } = require('./ipoUtils');
const {
  getChittorgarhDirectory,
  fetchIpoFundamentals,
  sanitizeUntrustedText,
} = require('./chittorgarhScraper');
const { fetchIpoGmpData } = require('../services/ipoService');
const { getNSECookies, getNSEHeaders, resetNSESession } = require('./nseScraper');
const { parseSubscriptionValueStrict } = require('./ipoAllotmentMath');

const NSE_IPO_CURRENT_URL = 'https://www.nseindia.com/api/ipo-current-issue';
const NSE_IPO_UPCOMING_URL = 'https://www.nseindia.com/api/all-upcoming-issues?category=ipo';
const NSE_IPO_DETAIL_URL = 'https://www.nseindia.com/api/ipo-detail';

let _nseIpoListCache = { data: null, fetchedAt: 0 };
const NSE_LIST_TTL_MS = 5 * 60 * 1000;
const _lastValidSubSnapshotCache = new Map(); // canonicalKey -> { subs, subUpdatedAt, subSrcName, retrievedAt }

function toFiniteNumber(val) {
  if (val === null || val === undefined || val === '' || val === '—' || val === '-' || val === 'N/A') return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  const cleaned = String(val).replace(/[₹,%xX,\s]/g, '').trim();
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function parseFirstNumber(val) {
  const direct = toFiniteNumber(val);
  if (direct !== null) return direct;
  if (val === null || val === undefined) return null;
  const m = String(val).replace(/,/g, '').match(/-?\d+(?:\.\d+)?/);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) ? n : null;
}

function normalizeDateIso(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const s = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const parsed = Date.parse(s);
  if (!Number.isNaN(parsed)) {
    const d = new Date(parsed);
    const yyyy = d.getUTCFullYear();
    const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(d.getUTCDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  }
  return null;
}

function daysBetweenIso(d1, d2) {
  const iso1 = normalizeDateIso(d1);
  const iso2 = normalizeDateIso(d2);
  if (!iso1 || !iso2) return null;
  const t1 = Date.parse(iso1);
  const t2 = Date.parse(iso2);
  if (Number.isNaN(t1) || Number.isNaN(t2)) return null;
  return Math.abs(Math.round((t1 - t2) / (24 * 60 * 60 * 1000)));
}

function makeProvenance({
  evidenceId,
  value,
  displayValue,
  currency = null,
  unit = null,
  period = null,
  reportingBasis = null,
  auditStatus = null,
  sourceName = 'System',
  sourceUrl = null,
  extractedAt = new Date().toISOString(),
  verificationStatus = 'missing',
}) {
  const isNull = value === null || value === undefined || value === '' || (typeof value === 'number' && !Number.isFinite(value));
  return {
    evidenceId,
    value: isNull ? null : value,
    displayValue: isNull ? 'Not Disclosed' : (displayValue != null ? String(displayValue) : String(value)),
    currency,
    unit,
    period,
    reportingBasis,
    auditStatus,
    sourceName,
    sourceUrl,
    extractedAt,
    verificationStatus: isNull ? 'missing' : verificationStatus,
  };
}

function formatInrCr(num) {
  if (num === null || num === undefined || !Number.isFinite(num)) return 'Not Disclosed';
  return `₹${Number(num).toLocaleString('en-IN', { maximumFractionDigits: 2 })} Cr`;
}

async function fetchNseJson(url, timeoutMs = 8000) {
  try {
    const cookieStr = await getNSECookies().catch(() => '');
    const headers = getNSEHeaders(cookieStr);
    const res = await axios.get(url, { headers, timeout: timeoutMs });
    return res.data;
  } catch (err) {
    if (err?.response?.status === 401 || err?.response?.status === 403) {
      try {
        await resetNSESession();
        const cookieStr = await getNSECookies().catch(() => '');
        const headers = getNSEHeaders(cookieStr);
        const retry = await axios.get(url, { headers, timeout: timeoutMs });
        return retry.data;
      } catch {
        return null;
      }
    }
    return null;
  }
}

async function fetchNseIpoCatalog(force = false) {
  if (!force && _nseIpoListCache.data && (Date.now() - _nseIpoListCache.fetchedAt) < NSE_LIST_TTL_MS) {
    return _nseIpoListCache.data;
  }
  const [currentRes, upcomingRes] = await Promise.allSettled([
    fetchNseJson(NSE_IPO_CURRENT_URL, 7000),
    fetchNseJson(NSE_IPO_UPCOMING_URL, 7000),
  ]);
  const combined = [];
  if (currentRes.status === 'fulfilled' && Array.isArray(currentRes.value)) {
    combined.push(...currentRes.value.map(x => ({ ...x, _sourceBucket: 'current' })));
  }
  if (upcomingRes.status === 'fulfilled' && Array.isArray(upcomingRes.value)) {
    combined.push(...upcomingRes.value.map(x => ({ ...x, _sourceBucket: 'upcoming' })));
  }
  if (combined.length > 0) {
    _nseIpoListCache = { data: combined, fetchedAt: Date.now() };
  }
  return combined;
}

async function fetchNseIpoDetail(symbol, series) {
  if (!symbol) return null;
  const cleanSym = encodeURIComponent(String(symbol).trim().toUpperCase());
  const cleanSeries = encodeURIComponent(String(series || 'EQ').trim().toUpperCase());
  const url = `${NSE_IPO_DETAIL_URL}?symbol=${cleanSym}&series=${cleanSeries}`;
  return fetchNseJson(url, 7000);
}

/**
 * Extracts explicit period duration from column label.
 * e.g. "31 Mar 2026" or "FY26" -> 12 months (full fiscal year)
 *      "30 Sep 2026" or "6M Sep 2026" or "30 Jun 2026" -> stub (<12 months)
 */
function classifyFinancialPeriod(periodLabel) {
  const s = String(periodLabel || '').trim();
  if (!s) return { kind: 'unknown', months: null, sortKey: 0 };

  // Extract explicit month prefix like "6M", "9M", "3M"
  const explicitMonthsMatch = s.match(/\b(3|6|9)\s*M\b/i);
  const yearMatch = s.match(/(20\d{2}|19\d{2}|\b\d{2}\b)/);
  let yearNum = 0;
  if (yearMatch) {
    const y = parseInt(yearMatch[1], 10);
    yearNum = y < 100 ? 2000 + y : y;
  }

  // Indian FY typically ends 31 Mar (Feb/Mar treated as FY end)
  const isMarchEnd = /\bmar(?:ch)?\b/i.test(s) || /^fy\s*\d{2,4}$/i.test(s);
  const monthIdx = /\bjan/i.test(s) ? 1
    : /\bfeb/i.test(s) ? 2
    : /\bmar/i.test(s) ? 3
    : /\bapr/i.test(s) ? 4
    : /\bmay/i.test(s) ? 5
    : /\bjun/i.test(s) ? 6
    : /\bjul/i.test(s) ? 7
    : /\baug/i.test(s) ? 8
    : /\bsep/i.test(s) ? 9
    : /\boct/i.test(s) ? 10
    : /\bnov/i.test(s) ? 11
    : /\bdec/i.test(s) ? 12 : 3;

  const sortKey = yearNum * 100 + monthIdx;

  if (explicitMonthsMatch) {
    return { kind: 'stub', months: parseInt(explicitMonthsMatch[1], 10), sortKey };
  }

  if (isMarchEnd) {
    return { kind: 'full_fy', months: 12, sortKey };
  }

  // Indian interim RHP columns end Jun (3M), Sep (6M), Dec (9M)
  if (monthIdx === 6) return { kind: 'stub', months: 3, sortKey };
  if (monthIdx === 9) return { kind: 'stub', months: 6, sortKey };
  if (monthIdx === 12) return { kind: 'stub', months: 9, sortKey };

  // Fallback for full FY labels that contain "FY"
  if (/fy/i.test(s)) return { kind: 'full_fy', months: 12, sortKey };

  return { kind: 'stub', months: 6, sortKey };
}

function parsePriceBandNumbers(priceBandStr, nseIssuePriceStr) {
  const text = String(priceBandStr || nseIssuePriceStr || '').replace(/,/g, '');
  const nums = (text.match(/\d+(?:\.\d+)?/g) || []).map(Number).filter(n => n > 0 && Number.isFinite(n));
  if (nums.length === 0) return { lower: null, upper: null };
  if (nums.length === 1) return { lower: nums[0], upper: nums[0] };
  return { lower: Math.min(nums[0], nums[nums.length - 1]), upper: Math.max(nums[0], nums[nums.length - 1]) };
}

function detectBasisAndAuditStatus(rawTexts = []) {
  const joined = rawTexts.filter(Boolean).join(' ').toLowerCase();
  let reportingBasis = 'Unknown';
  if (/\bconsolidated\b/.test(joined) && /\bstandalone\b/.test(joined)) {
    reportingBasis = 'Mixed';
  } else if (/\bconsolidated\b/.test(joined)) {
    reportingBasis = 'Consolidated';
  } else if (/\bstandalone\b/.test(joined)) {
    reportingBasis = 'Standalone';
  }

  let auditStatus = 'Restated_Audited';
  if (/\bunaudited\b|\blimited review\b/.test(joined)) {
    auditStatus = 'Unaudited_Stub';
  } else if (/\brestated\b/.test(joined)) {
    auditStatus = 'Restated_Audited';
  }
  return { reportingBasis, auditStatus };
}

/**
 * Matches an IPO identity across NSE Official Catalog, Chittorgarh RHP Catalog, and Market GMP feed.
 */
function findBestCandidate(queryName, symbol, ipoId, list, extractNameFn, extractSymFn, extractIdFn) {
  if (!Array.isArray(list) || list.length === 0) return { match: null, score: 0, candidates: [] };
  const qKey = getCanonicalIpoKey(queryName || '');
  const qSym = symbol ? String(symbol).trim().toUpperCase() : null;
  const qId = ipoId ? String(ipoId).trim() : null;

  const scored = [];
  for (const item of list) {
    const itemId = extractIdFn ? String(extractIdFn(item) || '') : '';
    const itemSym = extractSymFn ? String(extractSymFn(item) || '').toUpperCase() : '';
    const itemName = String(extractNameFn(item) || '');

    if (qId && itemId && (qId === itemId || qId.endsWith(`:${itemId}`))) {
      scored.push({ item, score: 1.0, exactBy: 'id' });
      continue;
    }
    if (qSym && itemSym && qSym === itemSym) {
      scored.push({ item, score: 0.99, exactBy: 'symbol' });
      continue;
    }
    const itemKey = getCanonicalIpoKey(itemName);
    if (qKey && itemKey && qKey === itemKey) {
      scored.push({ item, score: 0.98, exactBy: 'canonical' });
      continue;
    }
    const sim = computeNameSimilarity(queryName, itemName);
    if (sim >= 0.72) {
      scored.push({ item, score: sim, exactBy: 'similarity' });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return {
    match: scored[0]?.item || null,
    score: scored[0]?.score || 0,
    candidates: scored,
  };
}

/**
 * Computes the 5-dimension Data Confidence Score and Evidence Status.
 */
/**
 * Computes the 6-dimension Data Confidence Score and Evidence Status honestly.
 * Never yields ~95+ confidence when RHP Cash Flow / Litigation schedules or active bids are unextracted.
 */
function computeDataConfidence({
  hasNseOfficial,
  hasChittorgarhFund,
  hasMarketGmp,
  hasCashFlow,
  hasLiveBidsDuringOpen,
  status,
  requiredFields,
  extractedAgesMinutes,
  conflicts,
  failedChecksCount,
  hardGateFailed,
}) {
  // 1. Source Authority (20%)
  let sAuth = 20;
  if (hasNseOfficial && hasChittorgarhFund) sAuth = 92;
  else if (hasChittorgarhFund) sAuth = 74; // Secondary structured summary without direct NSE official match
  else if (hasNseOfficial) sAuth = 65;
  else if (hasMarketGmp) sAuth = 35;

  // 2. Completeness / Coverage (25%)
  const totalReq = requiredFields.length || 1;
  const presentReq = requiredFields.filter(f => f && f.verificationStatus !== 'missing' && f.value !== null && f.value !== undefined).length;
  const coveragePercentage = Math.round((presentReq / totalReq) * 100);
  const sComp = coveragePercentage;

  // 3. Freshness (15%)
  let sFresh = 100;
  for (const ageMin of extractedAgesMinutes) {
    if (ageMin === null || ageMin === undefined) continue;
    if (ageMin > 24 * 60) sFresh -= 35;
    else if (ageMin > 120) sFresh -= 20;
    else if (ageMin > 60) sFresh -= 10;
  }
  if ((status === 'OPEN' || status === 'CT') && !hasLiveBidsDuringOpen) {
    sFresh = Math.min(sFresh, 55);
  }
  sFresh = Math.max(0, Math.min(100, sFresh));

  // 4. Reconciliation / Cross-Source Consistency (15%)
  let sRecon = 100;
  let criticalCount = 0;
  for (const c of conflicts) {
    if (c.severity === 'critical') {
      criticalCount++;
      sRecon -= 45;
    } else {
      sRecon -= 15;
    }
  }
  sRecon = Math.max(0, Math.min(100, sRecon));

  // 5. Extraction Confidence (15% — penalized when RHP Cash Flow & litigation schedules unextracted)
  let sExtract = Math.max(0, 100 - failedChecksCount * 15);
  if (!hasCashFlow) sExtract -= 15;
  sExtract = Math.max(0, Math.min(100, sExtract));

  // 6. Calculation Confidence (10%)
  const sCalc = Math.max(0, 100 - failedChecksCount * 20);

  let confidenceScore = Math.round(
    0.20 * sAuth +
    0.25 * sComp +
    0.15 * sFresh +
    0.15 * sRecon +
    0.15 * sExtract +
    0.10 * sCalc
  );

  // Hard cap: secondary summary missing cash-flow statements cannot exceed 82 confidence
  if (!hasCashFlow) {
    confidenceScore = Math.min(confidenceScore, 82);
  }

  let evidenceStatus = 'Verified';
  if (hardGateFailed || coveragePercentage < 45) {
    evidenceStatus = 'Insufficient Data';
  } else if (criticalCount > 0) {
    evidenceStatus = 'Conflicting Data';
  } else if (sFresh < 40) {
    evidenceStatus = 'Stale Data';
  } else if (!hasCashFlow || confidenceScore < 82) {
    evidenceStatus = 'Partially Verified';
  }

  return {
    confidenceScore,
    coveragePercentage,
    evidenceStatus,
    dimensions: {
      sourceAuthority: sAuth,
      completeness: sComp,
      freshness: sFresh,
      consistency: sRecon,
      reconciliationConfidence: sRecon,
      extractionReliability: sExtract,
      extractionConfidence: sExtract,
      calculationConfidence: sCalc,
    },
  };
}

/**
 * Main Layer 1 entry point.
 * Resolves official identity and constructs a full VerifiedIpoRecord with evidence provenance.
 * Accepts optional `deps` for deterministic offline testing.
 */
async function resolveVerifiedIpo(rawRequest, deps = {}) {
  const request = rawRequest || {};
  const companyName = String(request.companyName || '').trim();
  const symbolHint = request.symbol ? String(request.symbol).trim().toUpperCase() : null;
  const ipoIdHint = request.ipoId ? String(request.ipoId).trim() : null;
  const exchangeHint = request.exchangeHint ? String(request.exchangeHint).trim() : null;

  if (!companyName && !symbolHint && !ipoIdHint) {
    return {
      ok: false,
      errorCode: 'IDENTITY_UNVERIFIED',
      message: 'Company name, symbol, or IPO identifier is required.',
    };
  }

  const nowIso = new Date().toISOString();

  // Parallel authoritative source resolution (with optional dependency injection)
  const [nseListRes, cgDirRes, igFeedRes] = await Promise.allSettled([
    deps.fetchNseCatalog ? deps.fetchNseCatalog() : fetchNseIpoCatalog(),
    deps.fetchChittorgarhDir ? deps.fetchChittorgarhDir() : getChittorgarhDirectory(),
    deps.fetchGmpFeed ? deps.fetchGmpFeed() : fetchIpoGmpData(1, companyName),
  ]);

  const nseCatalog = nseListRes.status === 'fulfilled' && Array.isArray(nseListRes.value) ? nseListRes.value : [];
  const rawCgVal = cgDirRes.status === 'fulfilled' ? cgDirRes.value : null;
  const cgDir = Array.isArray(rawCgVal)
    ? rawCgVal
    : (Array.isArray(rawCgVal?.entries) ? rawCgVal.entries : []);

  const rawIgVal = igFeedRes.status === 'fulfilled' ? igFeedRes.value : null;
  let igItems = Array.isArray(rawIgVal?.data)
    ? rawIgVal.data
    : (Array.isArray(rawIgVal?.ipos) ? rawIgVal.ipos : []);

  // If targeted search on igFeed yielded nothing, do quick broad page-1 lookup (free memory/service cache)
  if (!deps.fetchGmpFeed && igItems.length === 0 && companyName) {
    try {
      const broad = await fetchIpoGmpData(1, '');
      igItems = Array.isArray(broad?.data) ? broad.data : [];
    } catch {}
  }

  const extractCgId = (x) => {
    if (!x) return '';
    if (x.id) return String(x.id);
    if (x.url) {
      const m = String(x.url).match(/\/(\d+)\/?$/);
      if (m) return m[1];
    }
    return '';
  };

  const nseMatchInfo = findBestCandidate(
    companyName || symbolHint,
    symbolHint,
    ipoIdHint,
    nseCatalog,
    x => x.companyName,
    x => x.symbol,
    x => x.symbol ? `nse:${x.symbol}` : ''
  );

  const cgIdNum = ipoIdHint && ipoIdHint.startsWith('chittorgarh:') ? ipoIdHint.replace('chittorgarh:', '') : ipoIdHint;
  const cgMatchInfo = findBestCandidate(
    companyName || nseMatchInfo.match?.companyName || symbolHint,
    symbolHint || nseMatchInfo.match?.symbol,
    cgIdNum,
    cgDir,
    x => x.name || x.companyName,
    null,
    extractCgId
  );

  const igMatchInfo = findBestCandidate(
    companyName || nseMatchInfo.match?.companyName || cgMatchInfo.match?.name || cgMatchInfo.match?.companyName,
    symbolHint || nseMatchInfo.match?.symbol,
    ipoIdHint,
    igItems,
    x => x.company_name || x.name || x.company_short_name,
    x => x.nse_symbol || x.symbol,
    x => x.id ? String(x.id) : ''
  );

  const nseItem = nseMatchInfo.match;
  const cgEntry = cgMatchInfo.match;
  const igItem = igMatchInfo.match;

  // Ambiguity check: reject if two matched sources refer to completely different dates (> 5 days apart)
  const nseOpen = normalizeDateIso(nseItem?.issueStartDate);
  const igOpen = normalizeDateIso(igItem?.open_date || igItem?.openDate || igItem?.start_date);
  const cgClose = normalizeDateIso(cgEntry?.closingDate);
  const nseClose = normalizeDateIso(nseItem?.issueEndDate);
  const openGap = daysBetweenIso(nseOpen, igOpen);
  const closeGap = daysBetweenIso(nseClose, cgClose);

  if (
    (!nseItem && !cgEntry && !igItem) ||
    Math.max(nseMatchInfo.score, cgMatchInfo.score, igMatchInfo.score) < 0.72
  ) {
    return {
      ok: false,
      errorCode: 'IDENTITY_UNVERIFIED',
      message: `Could not verify "${companyName || symbolHint || ipoIdHint}" against NSE, Chittorgarh, or exchange IPO records.`,
    };
  }

  if ((openGap !== null && openGap > 5) || (closeGap !== null && closeGap > 5)) {
    return {
      ok: false,
      errorCode: 'IDENTITY_AMBIGUOUS',
      message: `Matched sources have conflicting issue dates (${nseOpen || nseClose} vs ${igOpen || cgClose}). Verification rejected.`,
    };
  }

  // Deep fetch NSE ipo-detail and Chittorgarh fundamentals
  const cgEntryId = extractCgId(cgEntry);
  const cgEntryName = cgEntry?.name || cgEntry?.companyName || null;
  const igItemName = igItem?.company_name || igItem?.name || null;
  const resolvedSymbol = nseItem?.symbol || symbolHint || igItem?.nse_symbol || igItem?.symbol || null;
  const resolvedSeries = nseItem?.series || ((cgEntry?.isSme || /sme/i.test(cgEntry?.category || cgEntry?.listingAt || igItem?.listing_exch || igItem?.segment || '')) ? 'SM' : 'EQ');
  const resolvedName = nseItem?.companyName || cgEntryName || igItemName || companyName;
  const resolvedSegment = (
    String(nseItem?.series || '').toUpperCase() === 'SM' ||
    cgEntry?.isSme ||
    igItem?.isSme ||
    /sme/i.test(String(nseItem?.category || cgEntry?.category || cgEntry?.listingAt || igItem?.segment || igItem?.listing_exch || igItem?.category || exchangeHint || ''))
  ) ? 'SME' : 'MAINBOARD';

  const [nseDetailRes, cgFundRes] = await Promise.allSettled([
    deps.fetchNseDetail
      ? deps.fetchNseDetail(resolvedSymbol, resolvedSeries)
      : (resolvedSymbol ? fetchNseIpoDetail(resolvedSymbol, resolvedSeries) : Promise.resolve(null)),
    deps.fetchChittorgarhFund
      ? deps.fetchChittorgarhFund(resolvedName, { status: igItem?.tab_status || cgEntry?.status })
      : fetchIpoFundamentals(resolvedName, { status: igItem?.tab_status || cgEntry?.status }),
  ]);

  const nseDetail = nseDetailRes.status === 'fulfilled' ? nseDetailRes.value : null;
  const cgFundWrapper = cgFundRes.status === 'fulfilled' ? cgFundRes.value : null;
  const cgFund = cgFundWrapper?.fundamentals || cgFundWrapper || null;

  const officialIpoId = cgFund?.chittorgarhId
    ? `chittorgarh:${cgFund.chittorgarhId}`
    : (cgEntryId ? `chittorgarh:${cgEntryId}` : (resolvedSymbol ? `nse:${resolvedSymbol}` : `canon:${getCanonicalIpoKey(resolvedName)}`));

  const cgSourceUrl = cgFund?.sourceUrl || cgEntry?.url || (cgEntryId ? `https://www.chittorgarh.com/ipo/${cgEntry?.slug || 'ipo'}/${cgEntryId}/` : null);
  const nseSourceUrl = resolvedSymbol ? `https://www.nseindia.com/market-data/all-upcoming-issues-ipo` : null;

  // Segment-normalized status
  const rawTabStatus = String(igItem?.tab_status || '').toUpperCase();
  const nseStatusStr = String(nseItem?.status || '').toLowerCase();
  let status = 'UPCOMING';
  if (rawTabStatus === 'CT') status = 'CT';
  else if (rawTabStatus === 'OPEN' || nseStatusStr === 'active') status = 'OPEN';
  else if (rawTabStatus === 'CLOSED' || nseStatusStr === 'closed') status = 'CLOSED';
  else if (cgEntry?.status === 'current') status = 'OPEN';
  else if (cgEntry?.status === 'past') status = 'CLOSED';

  const evidenceMap = {};
  const addEv = (prov) => {
    evidenceMap[prov.evidenceId] = prov;
    return prov;
  };

  // ── Pricing, Size, Issue Structure & Dates ────────────────────────────────
  const issueDet = cgFund?.issueDetails || {};
  const struct = cgFund?.structure || cgFund?.issueStructure || {};
  const nsePrice = parsePriceBandNumbers(null, nseItem?.issuePrice);
  const cgPrice = parsePriceBandNumbers(issueDet.priceBand || cgFund?.priceBand || cgEntry?.priceBand, igItem?.price_band || igItem?.issue_price);
  const lowerVal = nsePrice.lower ?? cgPrice.lower ?? toFiniteNumber(igItem?.price_min) ?? parseFirstNumber(igItem?.issue_price);
  const upperVal = nsePrice.upper ?? cgPrice.upper ?? toFiniteNumber(igItem?.price_max) ?? parseFirstNumber(igItem?.price) ?? parseFirstNumber(igItem?.issue_price);
  const priceSource = nsePrice.upper != null ? 'NSE Official Issue API' : (cgPrice.upper != null ? 'Chittorgarh RHP Summary' : 'Market Tracker');
  const priceStatus = nsePrice.upper != null ? 'exchange_verified' : (cgPrice.upper != null ? 'secondary_verified' : 'stale');

  const faceValueVal = parseFirstNumber(nseDetail?.issueInfo?.dataList?.find?.(d => /face value/i.test(d.title))?.value)
    ?? parseFirstNumber(issueDet.faceValue ?? cgFund?.faceValue);
  const lotSizeVal = parseFirstNumber(nseDetail?.issueInfo?.dataList?.find?.(d => /bid lot/i.test(d.title))?.value)
    ?? parseFirstNumber(cgFund?.lotSize ?? cgEntry?.lotSize)
    ?? parseFirstNumber(igItem?.lot_size);
  const minRetailAmtVal = (lotSizeVal && upperVal) ? lotSizeVal * upperVal : parseFirstNumber(cgFund?.minInvestment ?? igItem?.min_investment);

  const issueSizeCrVal = parseFirstNumber(struct.totalCr ?? cgFund?.issueSizeCr ?? cgEntry?.totalCr ?? cgEntry?.issueSizeCr)
    ?? parseFirstNumber(igItem?.issue_size_cr ?? igItem?.ipo_size);
  const freshIssueCrVal = parseFirstNumber(struct.freshCr ?? struct.freshIssueCr ?? issueDet.freshRaw ?? cgEntry?.freshCr);
  const ofsCrVal = parseFirstNumber(struct.ofsCr ?? issueDet.ofsRaw ?? cgEntry?.ofsCr);

  let freshPctVal = toFiniteNumber(struct.freshPct ?? cgEntry?.freshPct);
  let ofsPctVal = toFiniteNumber(struct.ofsPct ?? cgEntry?.ofsPct);
  if ((freshPctVal === null || ofsPctVal === null) && issueSizeCrVal && issueSizeCrVal > 0) {
    if (freshIssueCrVal !== null && ofsCrVal !== null) {
      freshPctVal = +((freshIssueCrVal / issueSizeCrVal) * 100).toFixed(1);
      ofsPctVal = +((ofsCrVal / issueSizeCrVal) * 100).toFixed(1);
    } else if (freshIssueCrVal !== null) {
      freshPctVal = +Math.min(100, (freshIssueCrVal / issueSizeCrVal) * 100).toFixed(1);
      ofsPctVal = +(100 - freshPctVal).toFixed(1);
    } else if (/fresh capital only/i.test(issueDet.saleType || cgFund?.saleType || '')) {
      freshPctVal = 100;
      ofsPctVal = 0;
    } else if (/offer for sale only/i.test(issueDet.saleType || cgFund?.saleType || '')) {
      freshPctVal = 0;
      ofsPctVal = 100;
    }
  }

  const lowerPrice = addEv(makeProvenance({
    evidenceId: 'EV_PRICE_LOWER',
    value: lowerVal,
    displayValue: lowerVal != null ? `₹${lowerVal}` : null,
    currency: 'INR',
    unit: 'INR_Per_Share',
    sourceName: priceSource,
    sourceUrl: nseSourceUrl || cgSourceUrl,
    extractedAt: nowIso,
    verificationStatus: priceStatus,
  }));

  const upperPrice = addEv(makeProvenance({
    evidenceId: 'EV_PRICE_UPPER',
    value: upperVal,
    displayValue: upperVal != null ? `₹${upperVal}` : null,
    currency: 'INR',
    unit: 'INR_Per_Share',
    sourceName: priceSource,
    sourceUrl: nseSourceUrl || cgSourceUrl,
    extractedAt: nowIso,
    verificationStatus: priceStatus,
  }));

  const faceValue = addEv(makeProvenance({
    evidenceId: 'EV_FACE_VALUE',
    value: faceValueVal,
    displayValue: faceValueVal != null ? `₹${faceValueVal}` : null,
    currency: 'INR',
    unit: 'INR_Per_Share',
    sourceName: cgFund?.faceValue ? 'Chittorgarh RHP Summary' : 'NSE Official Issue API',
    sourceUrl: cgSourceUrl || nseSourceUrl,
    extractedAt: nowIso,
    verificationStatus: faceValueVal != null ? 'secondary_verified' : 'missing',
  }));

  const lotSize = addEv(makeProvenance({
    evidenceId: 'EV_LOT_SIZE',
    value: lotSizeVal,
    displayValue: lotSizeVal != null ? `${lotSizeVal} shares` : null,
    unit: 'Shares',
    sourceName: cgFund?.lotSize ? 'Chittorgarh RHP Summary' : 'NSE Official Issue API',
    sourceUrl: cgSourceUrl || nseSourceUrl,
    extractedAt: nowIso,
    verificationStatus: lotSizeVal != null ? 'secondary_verified' : 'missing',
  }));

  const minRetailAmount = addEv(makeProvenance({
    evidenceId: 'EV_MIN_INVESTMENT',
    value: minRetailAmtVal,
    displayValue: minRetailAmtVal != null ? `₹${minRetailAmtVal.toLocaleString('en-IN')}` : null,
    currency: 'INR',
    unit: 'INR_Per_Share',
    sourceName: 'Derived from Lot Size × Upper Price',
    sourceUrl: cgSourceUrl || nseSourceUrl,
    extractedAt: nowIso,
    verificationStatus: minRetailAmtVal != null ? 'derived' : 'missing',
  }));

  const issueSizeCr = addEv(makeProvenance({
    evidenceId: 'EV_ISSUE_SIZE_CR',
    value: issueSizeCrVal,
    displayValue: formatInrCr(issueSizeCrVal),
    currency: 'INR',
    unit: 'Crore',
    sourceName: cgFund ? 'Chittorgarh RHP Summary' : 'Market Tracker',
    sourceUrl: cgSourceUrl,
    extractedAt: cgFund?.fetchedAt || nowIso,
    verificationStatus: cgFund ? 'secondary_verified' : 'stale',
  }));

  const freshIssueCr = addEv(makeProvenance({
    evidenceId: 'EV_FRESH_ISSUE_CR',
    value: freshIssueCrVal,
    displayValue: formatInrCr(freshIssueCrVal),
    currency: 'INR',
    unit: 'Crore',
    sourceName: 'Chittorgarh RHP Summary',
    sourceUrl: cgSourceUrl,
    extractedAt: cgFund?.fetchedAt || nowIso,
    verificationStatus: freshIssueCrVal != null ? 'secondary_verified' : 'missing',
  }));

  const ofsCr = addEv(makeProvenance({
    evidenceId: 'EV_OFS_CR',
    value: ofsCrVal,
    displayValue: formatInrCr(ofsCrVal),
    currency: 'INR',
    unit: 'Crore',
    sourceName: 'Chittorgarh RHP Summary',
    sourceUrl: cgSourceUrl,
    extractedAt: cgFund?.fetchedAt || nowIso,
    verificationStatus: ofsCrVal != null ? 'secondary_verified' : 'missing',
  }));

  const freshIssuePct = addEv(makeProvenance({
    evidenceId: 'EV_FRESH_PCT',
    value: freshPctVal,
    displayValue: freshPctVal != null ? `${freshPctVal}%` : null,
    unit: 'Percent',
    sourceName: 'Derived from RHP Issue Structure',
    sourceUrl: cgSourceUrl,
    extractedAt: nowIso,
    verificationStatus: freshPctVal != null ? 'derived' : 'missing',
  }));

  const ofsPct = addEv(makeProvenance({
    evidenceId: 'EV_OFS_PCT',
    value: ofsPctVal,
    displayValue: ofsPctVal != null ? `${ofsPctVal}%` : null,
    unit: 'Percent',
    sourceName: 'Derived from RHP Issue Structure',
    sourceUrl: cgSourceUrl,
    extractedAt: nowIso,
    verificationStatus: ofsPctVal != null ? 'derived' : 'missing',
  }));

  const postMcapVal = parseFirstNumber(cgFund?.valuation?.postIpo?.marketCap ?? cgFund?.valuation?.postIpoMarketCapCr ?? issueDet.marketCapUpper ?? cgFund?.marketCapCr);
  const postIssueMarketCapCr = addEv(makeProvenance({
    evidenceId: 'EV_POST_MCAP_CR',
    value: postMcapVal,
    displayValue: formatInrCr(postMcapVal),
    currency: 'INR',
    unit: 'Crore',
    sourceName: 'Chittorgarh RHP Valuation',
    sourceUrl: cgSourceUrl,
    extractedAt: cgFund?.fetchedAt || nowIso,
    verificationStatus: postMcapVal != null ? 'secondary_verified' : 'missing',
  }));

  const openDate = addEv(makeProvenance({
    evidenceId: 'EV_OPEN_DATE',
    value: normalizeDateIso(nseItem?.issueStartDate || cgFund?.timetable?.openDate || cgEntry?.openingDate || igItem?.openDate),
    displayValue: nseItem?.issueStartDate || cgFund?.timetable?.openDate || cgEntry?.openingDate || igItem?.openDate || null,
    sourceName: nseItem?.issueStartDate ? 'NSE Official Issue API' : 'Chittorgarh RHP Timetable',
    sourceUrl: nseSourceUrl || cgSourceUrl,
    extractedAt: nowIso,
    verificationStatus: nseItem?.issueStartDate ? 'exchange_verified' : ((cgFund?.timetable?.openDate || cgEntry?.openingDate) ? 'secondary_verified' : 'missing'),
  }));

  const closeDate = addEv(makeProvenance({
    evidenceId: 'EV_CLOSE_DATE',
    value: normalizeDateIso(nseItem?.issueEndDate || cgFund?.timetable?.closeDate || cgEntry?.closingDate || igItem?.closeDate),
    displayValue: nseItem?.issueEndDate || cgFund?.timetable?.closeDate || cgEntry?.closingDate || igItem?.closeDate || null,
    sourceName: nseItem?.issueEndDate ? 'NSE Official Issue API' : 'Chittorgarh RHP Timetable',
    sourceUrl: nseSourceUrl || cgSourceUrl,
    extractedAt: nowIso,
    verificationStatus: nseItem?.issueEndDate ? 'exchange_verified' : ((cgFund?.timetable?.closeDate || cgEntry?.closingDate) ? 'secondary_verified' : 'missing'),
  }));

  const listingDate = addEv(makeProvenance({
    evidenceId: 'EV_LISTING_DATE',
    value: normalizeDateIso(cgFund?.timetable?.listingDate || cgEntry?.listingDate || igItem?.listingDate),
    displayValue: cgFund?.timetable?.listingDate || cgEntry?.listingDate || igItem?.listingDate || null,
    sourceName: 'Chittorgarh RHP Timetable',
    sourceUrl: cgSourceUrl,
    extractedAt: nowIso,
    verificationStatus: (cgFund?.timetable?.listingDate || cgEntry?.listingDate || igItem?.listingDate) ? 'secondary_verified' : 'missing',
  }));

  const registrarProv = addEv(makeProvenance({
    evidenceId: 'EV_REGISTRAR',
    value: cgFund?.registrar?.name || null,
    displayValue: cgFund?.registrar?.name || null,
    sourceName: 'Chittorgarh RHP Registry',
    sourceUrl: cgSourceUrl,
    extractedAt: nowIso,
    verificationStatus: cgFund?.registrar?.name ? 'secondary_verified' : 'missing',
  }));

  // ── Financials: Strict Separation of Revenue from Ops vs Total Income & 12M FY vs Interim Stubs ─
  const rawPeriods = Array.isArray(cgFund?.financials?.periods) ? cgFund.financials.periods : [];
  const rawFinRows = cgFund?.financials?.rows || {};
  let rows = rawFinRows;
  if (Array.isArray(rawFinRows)) {
    const findFinArr = (rx) => rawFinRows.find(r => rx.test(String(r.metric || '')))?.values || [];
    rows = {
      revenueFromOperations: findFinArr(/revenue from operations|operating revenue/i),
      totalIncome: findFinArr(/^total income$|total income|\brevenue\b/i),
      ebitda: findFinArr(/\bebitda\b/i),
      pat: findFinArr(/profit after tax|\bpat\b|net profit/i),
      netWorth: findFinArr(/net\s*worth/i),
      totalBorrowing: findFinArr(/borrowing|\bdebt\b/i),
      assets: findFinArr(/^total\s*assets$|^assets$/i),
    };
  }
  const aboutSummaryStr = Array.isArray(cgFund?.about?.summary)
    ? cgFund.about.summary.join(' ')
    : (cgFund?.about?.summary || cgFund?.aboutText || '');
  const { reportingBasis: detectedBasis, auditStatus: detectedAudit } = detectBasisAndAuditStatus([
    issueDet.reportingBasis,
    cgFund?.financials?.reportingBasis,
    cgFund?.financials?.basis,
    aboutSummaryStr,
    ...(cgFund?.about?.strengths || cgFund?.highlights || []),
  ]);

  const rawBasis = cgFund?.financials?.reportingBasis || issueDet.reportingBasis || detectedBasis || 'Unknown';
  const basisFromFund = (detectedBasis === 'Mixed' || /\bmixed\b/i.test(rawBasis)) ? 'Mixed' : rawBasis;
  const basisConsistent = basisFromFund !== 'Mixed';

  const fullFiscalYears = [];
  const stubPeriods = [];

  for (let idx = 0; idx < rawPeriods.length; idx++) {
    const pLabel = rawPeriods[idx];
    const cls = classifyFinancialPeriod(pLabel);
    const opRevVal = toFiniteNumber(rows.revenueFromOperations?.[idx]);
    const incVal = toFiniteNumber(rows.totalIncome?.[idx]);
    const ebitdaVal = toFiniteNumber(rows.ebitda?.[idx]);
    const patVal = toFiniteNumber(rows.pat?.[idx]);
    const nwVal = toFiniteNumber(rows.netWorth?.[idx]);
    const debtVal = toFiniteNumber(rows.totalBorrowing?.[idx]);
    const astVal = toFiniteNumber(rows.assets?.[idx]);

    const periodTag = pLabel.replace(/[^A-Za-z0-9]/g, '_').toUpperCase();
    const rowBasis = basisFromFund;
    const rowAudit = cls.kind === 'stub' ? 'Unaudited_Stub' : (cgFund?.financials?.auditStatus || detectedAudit);

    if (cls.kind === 'full_fy') {
      fullFiscalYears.push({
        _sortKey: cls.sortKey,
        periodLabel: pLabel,
        revenueFromOperationsCr: addEv(makeProvenance({
          evidenceId: `EV_FIN_OP_REV_${periodTag}`,
          value: opRevVal,
          displayValue: formatInrCr(opRevVal),
          currency: 'INR',
          unit: 'Crore',
          period: `FY (${pLabel})`,
          reportingBasis: rowBasis,
          auditStatus: rowAudit,
          sourceName: opRevVal != null ? 'Chittorgarh Restated Financials' : 'Summary lists Total Income only (Op. Revenue separate in RHP)',
          sourceUrl: cgSourceUrl,
          extractedAt: cgFund?.fetchedAt || nowIso,
          verificationStatus: opRevVal != null ? 'secondary_verified' : 'missing',
        })),
        totalIncomeCr: addEv(makeProvenance({
          evidenceId: `EV_FIN_REV_${periodTag}`,
          value: incVal,
          displayValue: formatInrCr(incVal),
          currency: 'INR',
          unit: 'Crore',
          period: `FY (${pLabel})`,
          reportingBasis: rowBasis,
          auditStatus: rowAudit,
          sourceName: 'Chittorgarh Restated Financials (Total Income)',
          sourceUrl: cgSourceUrl,
          extractedAt: cgFund?.fetchedAt || nowIso,
          verificationStatus: incVal != null ? 'secondary_verified' : 'missing',
        })),
        ebitdaCr: addEv(makeProvenance({
          evidenceId: `EV_FIN_EBITDA_${periodTag}`,
          value: ebitdaVal,
          displayValue: formatInrCr(ebitdaVal),
          currency: 'INR',
          unit: 'Crore',
          period: `FY (${pLabel})`,
          reportingBasis: rowBasis,
          auditStatus: rowAudit,
          sourceName: 'Chittorgarh Restated Financials',
          sourceUrl: cgSourceUrl,
          extractedAt: cgFund?.fetchedAt || nowIso,
          verificationStatus: ebitdaVal != null ? 'secondary_verified' : 'missing',
        })),
        patCr: addEv(makeProvenance({
          evidenceId: `EV_FIN_PAT_${periodTag}`,
          value: patVal,
          displayValue: formatInrCr(patVal),
          currency: 'INR',
          unit: 'Crore',
          period: `FY (${pLabel})`,
          reportingBasis: rowBasis,
          auditStatus: rowAudit,
          sourceName: 'Chittorgarh Restated Financials',
          sourceUrl: cgSourceUrl,
          extractedAt: cgFund?.fetchedAt || nowIso,
          verificationStatus: patVal != null ? 'secondary_verified' : 'missing',
        })),
        netWorthCr: addEv(makeProvenance({
          evidenceId: `EV_FIN_NW_${periodTag}`,
          value: nwVal,
          displayValue: formatInrCr(nwVal),
          currency: 'INR',
          unit: 'Crore',
          period: `FY (${pLabel})`,
          reportingBasis: rowBasis,
          auditStatus: rowAudit,
          sourceName: 'Chittorgarh Restated Financials',
          sourceUrl: cgSourceUrl,
          extractedAt: cgFund?.fetchedAt || nowIso,
          verificationStatus: nwVal != null ? 'secondary_verified' : 'missing',
        })),
        totalBorrowingCr: addEv(makeProvenance({
          evidenceId: `EV_FIN_DEBT_${periodTag}`,
          value: debtVal,
          displayValue: formatInrCr(debtVal),
          currency: 'INR',
          unit: 'Crore',
          period: `FY (${pLabel})`,
          reportingBasis: rowBasis,
          auditStatus: rowAudit,
          sourceName: 'Chittorgarh Restated Financials',
          sourceUrl: cgSourceUrl,
          extractedAt: cgFund?.fetchedAt || nowIso,
          verificationStatus: debtVal != null ? 'secondary_verified' : 'missing',
        })),
        assetsCr: addEv(makeProvenance({
          evidenceId: `EV_FIN_ASSETS_${periodTag}`,
          value: astVal,
          displayValue: formatInrCr(astVal),
          currency: 'INR',
          unit: 'Crore',
          period: `FY (${pLabel})`,
          reportingBasis: rowBasis,
          auditStatus: rowAudit,
          sourceName: 'Chittorgarh Restated Financials',
          sourceUrl: cgSourceUrl,
          extractedAt: cgFund?.fetchedAt || nowIso,
          verificationStatus: astVal != null ? 'secondary_verified' : 'missing',
        })),
      });
    } else {
      stubPeriods.push({
        _sortKey: cls.sortKey,
        periodLabel: pLabel,
        months: cls.months || 6,
        revenueFromOperationsCr: addEv(makeProvenance({
          evidenceId: `EV_STUB_OP_REV_${periodTag}`,
          value: opRevVal,
          displayValue: formatInrCr(opRevVal),
          currency: 'INR',
          unit: 'Crore',
          period: `${cls.months || 6}M Stub (${pLabel})`,
          reportingBasis: rowBasis,
          auditStatus: 'Unaudited_Stub',
          sourceName: 'Chittorgarh Restated Financials',
          sourceUrl: cgSourceUrl,
          extractedAt: cgFund?.fetchedAt || nowIso,
          verificationStatus: opRevVal != null ? 'secondary_verified' : 'missing',
        })),
        totalIncomeCr: addEv(makeProvenance({
          evidenceId: `EV_STUB_REV_${periodTag}`,
          value: incVal,
          displayValue: formatInrCr(incVal),
          currency: 'INR',
          unit: 'Crore',
          period: `${cls.months || 6}M Stub (${pLabel})`,
          reportingBasis: rowBasis,
          auditStatus: 'Unaudited_Stub',
          sourceName: 'Chittorgarh Restated Financials (Total Income)',
          sourceUrl: cgSourceUrl,
          extractedAt: cgFund?.fetchedAt || nowIso,
          verificationStatus: incVal != null ? 'secondary_verified' : 'missing',
        })),
        ebitdaCr: addEv(makeProvenance({
          evidenceId: `EV_STUB_EBITDA_${periodTag}`,
          value: ebitdaVal,
          displayValue: formatInrCr(ebitdaVal),
          currency: 'INR',
          unit: 'Crore',
          period: `${cls.months || 6}M Stub (${pLabel})`,
          reportingBasis: rowBasis,
          auditStatus: 'Unaudited_Stub',
          sourceName: 'Chittorgarh Restated Financials',
          sourceUrl: cgSourceUrl,
          extractedAt: cgFund?.fetchedAt || nowIso,
          verificationStatus: ebitdaVal != null ? 'secondary_verified' : 'missing',
        })),
        patCr: addEv(makeProvenance({
          evidenceId: `EV_STUB_PAT_${periodTag}`,
          value: patVal,
          displayValue: formatInrCr(patVal),
          currency: 'INR',
          unit: 'Crore',
          period: `${cls.months || 6}M Stub (${pLabel})`,
          reportingBasis: rowBasis,
          auditStatus: 'Unaudited_Stub',
          sourceName: 'Chittorgarh Restated Financials',
          sourceUrl: cgSourceUrl,
          extractedAt: cgFund?.fetchedAt || nowIso,
          verificationStatus: patVal != null ? 'secondary_verified' : 'missing',
        })),
        netWorthCr: addEv(makeProvenance({
          evidenceId: `EV_STUB_NW_${periodTag}`,
          value: nwVal,
          displayValue: formatInrCr(nwVal),
          currency: 'INR',
          unit: 'Crore',
          period: `${cls.months || 6}M Stub (${pLabel})`,
          reportingBasis: rowBasis,
          auditStatus: 'Unaudited_Stub',
          sourceName: 'Chittorgarh Interim Balance Sheet',
          sourceUrl: cgSourceUrl,
          extractedAt: cgFund?.fetchedAt || nowIso,
          verificationStatus: nwVal != null ? 'secondary_verified' : 'missing',
        })),
        totalBorrowingCr: addEv(makeProvenance({
          evidenceId: `EV_STUB_DEBT_${periodTag}`,
          value: debtVal,
          displayValue: formatInrCr(debtVal),
          currency: 'INR',
          unit: 'Crore',
          period: `${cls.months || 6}M Stub (${pLabel})`,
          reportingBasis: rowBasis,
          auditStatus: 'Unaudited_Stub',
          sourceName: 'Chittorgarh Interim Balance Sheet',
          sourceUrl: cgSourceUrl,
          extractedAt: cgFund?.fetchedAt || nowIso,
          verificationStatus: debtVal != null ? 'secondary_verified' : 'missing',
        })),
        assetsCr: addEv(makeProvenance({
          evidenceId: `EV_STUB_ASSETS_${periodTag}`,
          value: astVal,
          displayValue: formatInrCr(astVal),
          currency: 'INR',
          unit: 'Crore',
          period: `${cls.months || 6}M Stub (${pLabel})`,
          reportingBasis: rowBasis,
          auditStatus: 'Unaudited_Stub',
          sourceName: 'Chittorgarh Interim Balance Sheet',
          sourceUrl: cgSourceUrl,
          extractedAt: cgFund?.fetchedAt || nowIso,
          verificationStatus: astVal != null ? 'secondary_verified' : 'missing',
        })),
      });
    }
  }

  // Sort newest -> oldest
  fullFiscalYears.sort((a, b) => b._sortKey - a._sortKey);
  stubPeriods.sort((a, b) => b._sortKey - a._sortKey);
  fullFiscalYears.forEach(y => delete y._sortKey);
  stubPeriods.forEach(s => delete s._sortKey);

  // Explicit Cash Flow tracking (never invented if missing)
  const cfoVal = toFiniteNumber(cgFund?.cashFlow?.cfoLatestFyCr);
  const fcfVal = toFiniteNumber(cgFund?.cashFlow?.fcfLatestFyCr);
  const cashFlow = {
    cfoLatestFyCr: addEv(makeProvenance({
      evidenceId: 'EV_CF_CFO',
      value: cfoVal,
      displayValue: formatInrCr(cfoVal),
      currency: 'INR',
      unit: 'Crore',
      period: fullFiscalYears[0]?.periodLabel || null,
      reportingBasis: basisFromFund,
      auditStatus: 'Restated_Audited',
      sourceName: cfoVal !== null ? 'RHP Cash Flow Statement' : 'Unavailable in Summary Extract',
      sourceUrl: cgSourceUrl,
      extractedAt: nowIso,
      verificationStatus: cfoVal !== null ? 'secondary_verified' : 'missing',
    })),
    fcfLatestFyCr: addEv(makeProvenance({
      evidenceId: 'EV_CF_FCF',
      value: fcfVal,
      displayValue: formatInrCr(fcfVal),
      currency: 'INR',
      unit: 'Crore',
      period: fullFiscalYears[0]?.periodLabel || null,
      reportingBasis: basisFromFund,
      auditStatus: 'Restated_Audited',
      sourceName: fcfVal !== null ? 'Derived Cash Flow' : 'Unavailable in Summary Extract',
      sourceUrl: cgSourceUrl,
      extractedAt: nowIso,
      verificationStatus: fcfVal !== null ? 'derived' : 'missing',
    })),
  };

  // ── Ratios & Valuation ─────────────────────────────────────────────────────
  const rawKpiRows = cgFund?.kpis?.rows || {};
  const kpiHighlights = cgFund?.kpis?.highlights || {};
  const valBlock = cgFund?.valuation || {};
  const pickKpi = (key, highlightKey) => {
    if (highlightKey && toFiniteNumber(kpiHighlights[highlightKey]) !== null) {
      return toFiniteNumber(kpiHighlights[highlightKey]);
    }
    let arr = null;
    if (Array.isArray(rawKpiRows)) {
      const rx = key === 'roe' ? /^roe$/i
        : key === 'ronw' ? /^ronw$/i
        : key === 'ebitdaMargin' ? /ebitda margin/i
        : key === 'patMargin' ? /pat margin/i
        : key === 'debtEquity' ? /debt\s*\/\s*equity/i
        : /p\/b/i;
      arr = rawKpiRows.find(r => rx.test(String(r.metric || '')))?.values || null;
    } else {
      arr = rawKpiRows[key];
    }
    if (!Array.isArray(arr) || arr.length === 0) return null;
    const colPeriods = cgFund?.kpis?.periods || [];
    if (colPeriods.length === arr.length) {
      const fyIdx = colPeriods.findIndex(p => classifyFinancialPeriod(p).kind === 'full_fy');
      if (fyIdx >= 0 && toFiniteNumber(arr[fyIdx]) !== null) return toFiniteNumber(arr[fyIdx]);
    }
    return toFiniteNumber(arr[0]);
  };

  const preEpsVal = toFiniteNumber(valBlock.preIpo?.eps ?? valBlock.preIpoEps);
  const postEpsVal = toFiniteNumber(valBlock.postIpo?.eps ?? valBlock.postIpoEps);
  const prePeVal = toFiniteNumber(valBlock.preIpo?.pe ?? valBlock.preIpoPe);
  let reportedPostPeVal = toFiniteNumber(valBlock.postIpo?.pe ?? valBlock.postIpoPe);
  let postPeVal = reportedPostPeVal;

  // Separate Audited Full-Year FY P/E from Annualised Interim Stub P/E (Section 1B Fix)
  const postIssueSharesCount = parseFirstNumber(issueDet.postIssueShares);
  const latestFyPatVal = fullFiscalYears[0]?.patCr?.value ?? null;
  const latestStubPatVal = stubPeriods[0]?.patCr?.value ?? null;
  const latestStubMonths = stubPeriods[0]?.months ?? null;

  let fyPostIpoPeVal = null;
  if (postMcapVal != null && postMcapVal > 0 && latestFyPatVal != null && latestFyPatVal > 0) {
    fyPostIpoPeVal = +(postMcapVal / latestFyPatVal).toFixed(2);
  } else if (latestFyPatVal != null && latestFyPatVal > 0 && postIssueSharesCount && postIssueSharesCount > 0 && upperVal > 0) {
    const impliedFyEps = (latestFyPatVal * 1e7) / postIssueSharesCount;
    if (impliedFyEps > 0) fyPostIpoPeVal = +(upperVal / impliedFyEps).toFixed(2);
  } else if (reportedPostPeVal != null && !latestStubPatVal) {
    fyPostIpoPeVal = reportedPostPeVal;
  }

  let annualizedInterimPeVal = null;
  if (postMcapVal != null && postMcapVal > 0 && latestStubPatVal != null && latestStubPatVal > 0 && latestStubMonths > 0) {
    const annStubPat = latestStubPatVal * (12 / latestStubMonths);
    annualizedInterimPeVal = +(postMcapVal / annStubPat).toFixed(2);
  }

  // Latest Interim Balance Sheet Position (Section 1D Fix)
  const latestStub = stubPeriods[0] || null;
  const latestFy = fullFiscalYears[0] || null;
  const interimDebtVal = latestStub?.totalBorrowingCr?.value ?? null;
  const interimNwVal = latestStub?.netWorthCr?.value ?? null;
  const fyDebtVal = latestFy?.totalBorrowingCr?.value ?? null;
  const interimDteVal = (interimDebtVal !== null && interimNwVal && interimNwVal > 0)
    ? +(interimDebtVal / interimNwVal).toFixed(2)
    : null;
  const borrowingChangeCr = (interimDebtVal !== null && fyDebtVal !== null)
    ? +(interimDebtVal - fyDebtVal).toFixed(2)
    : null;

  const roeVal = pickKpi('roe', 'roe') ?? toFiniteNumber(cgFund?.roe);
  const ronwVal = pickKpi('ronw', 'ronw');
  const ebitdaMarginVal = pickKpi('ebitdaMargin', 'ebitdaMargin');
  const patMarginVal = pickKpi('patMargin', 'patMargin');
  const dteVal = pickKpi('debtEquity', 'debtToEquity');
  const pbVal = pickKpi('pb', 'pb');

  const preIpoEps = addEv(makeProvenance({
    evidenceId: 'EV_VAL_PRE_EPS',
    value: preEpsVal,
    displayValue: preEpsVal != null ? `₹${preEpsVal}` : null,
    currency: 'INR',
    unit: 'INR_Per_Share',
    sourceName: 'Chittorgarh RHP Valuation',
    sourceUrl: cgSourceUrl,
    extractedAt: cgFund?.fetchedAt || nowIso,
    verificationStatus: preEpsVal != null ? 'secondary_verified' : 'missing',
  }));

  const postIpoEps = addEv(makeProvenance({
    evidenceId: 'EV_VAL_POST_EPS',
    value: postEpsVal,
    displayValue: postEpsVal != null ? `₹${postEpsVal}` : null,
    currency: 'INR',
    unit: 'INR_Per_Share',
    sourceName: 'Chittorgarh RHP Valuation',
    sourceUrl: cgSourceUrl,
    extractedAt: cgFund?.fetchedAt || nowIso,
    verificationStatus: postEpsVal != null ? 'secondary_verified' : 'missing',
  }));

  const preIpoPe = addEv(makeProvenance({
    evidenceId: 'EV_VAL_PRE_PE',
    value: prePeVal,
    displayValue: prePeVal != null ? `${prePeVal}x` : null,
    unit: 'Times',
    sourceName: 'Chittorgarh RHP Valuation',
    sourceUrl: cgSourceUrl,
    extractedAt: cgFund?.fetchedAt || nowIso,
    verificationStatus: prePeVal != null ? 'secondary_verified' : 'missing',
  }));

  const postIpoPe = addEv(makeProvenance({
    evidenceId: 'EV_VAL_POST_PE',
    value: fyPostIpoPeVal ?? postPeVal,
    displayValue: (fyPostIpoPeVal ?? postPeVal) != null ? `${fyPostIpoPeVal ?? postPeVal}x` : null,
    unit: 'Times',
    period: fullFiscalYears[0]?.periodLabel ? `Audited FY (${fullFiscalYears[0].periodLabel})` : null,
    auditStatus: 'Restated_Audited',
    sourceName: fyPostIpoPeVal != null ? 'Derived from Post-Issue MCap / Audited FY PAT' : 'Chittorgarh RHP Valuation',
    sourceUrl: cgSourceUrl,
    extractedAt: cgFund?.fetchedAt || nowIso,
    verificationStatus: (fyPostIpoPeVal ?? postPeVal) != null ? 'derived' : 'missing',
  }));

  const fyPostIpoPe = addEv(makeProvenance({
    evidenceId: 'EV_VAL_FY_PE',
    value: fyPostIpoPeVal,
    displayValue: fyPostIpoPeVal != null ? `${fyPostIpoPeVal}x` : null,
    unit: 'Times',
    period: fullFiscalYears[0]?.periodLabel ? `Full Year (${fullFiscalYears[0].periodLabel})` : null,
    auditStatus: 'Restated_Audited',
    sourceName: 'Derived from Post-Issue MCap / Full-Year FY PAT',
    sourceUrl: cgSourceUrl,
    extractedAt: cgFund?.fetchedAt || nowIso,
    verificationStatus: fyPostIpoPeVal != null ? 'derived' : 'missing',
  }));

  const annualizedInterimPe = addEv(makeProvenance({
    evidenceId: 'EV_VAL_ANNUALIZED_INTERIM_PE',
    value: annualizedInterimPeVal,
    displayValue: annualizedInterimPeVal != null ? `${annualizedInterimPeVal}x` : null,
    unit: 'Times',
    period: latestStub ? `Annualised ${latestStub.months}M Stub (${latestStub.periodLabel})` : null,
    auditStatus: 'Unaudited_Stub',
    sourceName: 'Derived from Post-Issue MCap / (Interim PAT × Annualisation Factor)',
    sourceUrl: cgSourceUrl,
    extractedAt: cgFund?.fetchedAt || nowIso,
    verificationStatus: annualizedInterimPeVal != null ? 'derived' : 'missing',
  }));

  const interimDebtToEquity = addEv(makeProvenance({
    evidenceId: 'EV_KPI_INTERIM_DE',
    value: interimDteVal,
    displayValue: interimDteVal != null ? `${interimDteVal}x` : null,
    unit: 'Ratio',
    period: latestStub ? `Interim (${latestStub.periodLabel})` : null,
    auditStatus: 'Unaudited_Stub',
    sourceName: 'Derived from Latest Interim Borrowing / Net Worth',
    sourceUrl: cgSourceUrl,
    extractedAt: cgFund?.fetchedAt || nowIso,
    verificationStatus: interimDteVal != null ? 'derived' : 'missing',
  }));

  const roePct = addEv(makeProvenance({
    evidenceId: 'EV_KPI_ROE',
    value: roeVal,
    displayValue: roeVal != null ? `${roeVal}%` : null,
    unit: 'Percent',
    sourceName: 'Chittorgarh RHP KPIs',
    sourceUrl: cgSourceUrl,
    extractedAt: cgFund?.fetchedAt || nowIso,
    verificationStatus: roeVal != null ? 'secondary_verified' : 'missing',
  }));

  const ronwPct = addEv(makeProvenance({
    evidenceId: 'EV_KPI_RONW',
    value: ronwVal,
    displayValue: ronwVal != null ? `${ronwVal}%` : null,
    unit: 'Percent',
    sourceName: 'Chittorgarh RHP KPIs',
    sourceUrl: cgSourceUrl,
    extractedAt: cgFund?.fetchedAt || nowIso,
    verificationStatus: ronwVal != null ? 'secondary_verified' : 'missing',
  }));

  const ebitdaMarginPct = addEv(makeProvenance({
    evidenceId: 'EV_KPI_EBITDA_MARGIN',
    value: ebitdaMarginVal,
    displayValue: ebitdaMarginVal != null ? `${ebitdaMarginVal}%` : null,
    unit: 'Percent',
    sourceName: 'Chittorgarh RHP KPIs',
    sourceUrl: cgSourceUrl,
    extractedAt: cgFund?.fetchedAt || nowIso,
    verificationStatus: ebitdaMarginVal != null ? 'secondary_verified' : 'missing',
  }));

  const patMarginPct = addEv(makeProvenance({
    evidenceId: 'EV_KPI_PAT_MARGIN',
    value: patMarginVal,
    displayValue: patMarginVal != null ? `${patMarginVal}%` : null,
    unit: 'Percent',
    sourceName: 'Chittorgarh RHP KPIs',
    sourceUrl: cgSourceUrl,
    extractedAt: cgFund?.fetchedAt || nowIso,
    verificationStatus: patMarginVal != null ? 'secondary_verified' : 'missing',
  }));

  const debtToEquity = addEv(makeProvenance({
    evidenceId: 'EV_KPI_DE',
    value: dteVal,
    displayValue: dteVal != null ? `${dteVal}x` : null,
    unit: 'Ratio',
    sourceName: 'Chittorgarh RHP KPIs',
    sourceUrl: cgSourceUrl,
    extractedAt: cgFund?.fetchedAt || nowIso,
    verificationStatus: dteVal != null ? 'secondary_verified' : 'missing',
  }));

  const pbRatio = addEv(makeProvenance({
    evidenceId: 'EV_KPI_PB',
    value: pbVal,
    displayValue: pbVal != null ? `${pbVal}x` : null,
    unit: 'Times',
    sourceName: 'Chittorgarh RHP KPIs',
    sourceUrl: cgSourceUrl,
    extractedAt: cgFund?.fetchedAt || nowIso,
    verificationStatus: pbVal != null ? 'secondary_verified' : 'missing',
  }));

  // ── Structure, Governance, Objects & Promoters ─────────────────────────────
  const promPre = toFiniteNumber(cgFund?.shareholding?.promoterPrePct ?? cgFund?.shareholding?.promoterPre);
  const promPost = toFiniteNumber(cgFund?.shareholding?.promoterPostPct ?? cgFund?.shareholding?.promoterPost);
  const pubPre = toFiniteNumber(cgFund?.shareholding?.publicPrePct ?? cgFund?.shareholding?.publicPre);
  const pubPost = toFiniteNumber(cgFund?.shareholding?.publicPostPct ?? cgFund?.shareholding?.publicPost);

  const promoterPrePct = addEv(makeProvenance({
    evidenceId: 'EV_SHP_PROM_PRE',
    value: promPre,
    displayValue: promPre != null ? `${promPre}%` : null,
    unit: 'Percent',
    sourceName: 'Chittorgarh RHP Shareholding',
    sourceUrl: cgSourceUrl,
    extractedAt: cgFund?.fetchedAt || nowIso,
    verificationStatus: promPre != null ? 'secondary_verified' : 'missing',
  }));

  const promoterPostPct = addEv(makeProvenance({
    evidenceId: 'EV_SHP_PROM_POST',
    value: promPost,
    displayValue: promPost != null ? `${promPost}%` : null,
    unit: 'Percent',
    sourceName: 'Chittorgarh RHP Shareholding',
    sourceUrl: cgSourceUrl,
    extractedAt: cgFund?.fetchedAt || nowIso,
    verificationStatus: promPost != null ? 'secondary_verified' : 'missing',
  }));

  const grossDenominator = (issueSizeCrVal && issueSizeCrVal > 0) ? issueSizeCrVal : freshIssueCrVal;
  const freshDenominator = (freshIssueCrVal && freshIssueCrVal > 0) ? freshIssueCrVal : issueSizeCrVal;
  const objectsOfIssue = (cgFund?.objectsOfIssue || []).map((obj, idx) => {
    const amt = toFiniteNumber(obj.amountCr);
    const pctOfGrossIssue = (amt != null && grossDenominator && grossDenominator > 0) ? +((amt / grossDenominator) * 100).toFixed(2) : null;
    const pctOfFreshIssue = (amt != null && freshDenominator && freshDenominator > 0) ? +((amt / freshDenominator) * 100).toFixed(2) : null;
    const evId = `EV_OBJ_${idx + 1}`;
    addEv(makeProvenance({
      evidenceId: evId,
      value: amt ?? obj.object,
      displayValue: `${sanitizeUntrustedText(obj.object, 180)}${amt != null ? ` (${formatInrCr(amt)}${pctOfGrossIssue != null ? `, ${pctOfGrossIssue}% of Gross Issue` : ''})` : ''}`,
      currency: amt != null ? 'INR' : null,
      unit: amt != null ? 'Crore' : null,
      sourceName: 'Chittorgarh Objects of Issue',
      sourceUrl: cgSourceUrl,
      extractedAt: nowIso,
      verificationStatus: 'secondary_verified',
    }));
    return {
      evidenceId: evId,
      object: sanitizeUntrustedText(obj.object, 200),
      amountCr: amt,
      sharePct: pctOfGrossIssue,
      pctOfGrossIssue,
      pctOfFreshIssue,
      denominatorUsed: grossDenominator ? `Gross Issue (₹${grossDenominator} Cr)` : null,
    };
  });
  const objectsSpecifiedTotalCr = +objectsOfIssue.reduce((s, o) => s + (o.amountCr || 0), 0).toFixed(2);
  const objectsUnallocatedRemainderCr = (issueSizeCrVal && objectsSpecifiedTotalCr > 0)
    ? +Math.max(0, issueSizeCrVal - objectsSpecifiedTotalCr).toFixed(2)
    : null;

  const reservations = (cgFund?.reservations || []).map(r => ({
    category: sanitizeUntrustedText(r.category, 60),
    shares: toFiniteNumber(r.shares) || 0,
    netIssuePct: toFiniteNumber(r.netIssuePct),
  }));

  const anchorSummaryObj = issueDet.anchorSummary || cgFund?.anchorSummary;
  const hasAnchorNse = Boolean(nseDetail?.activeCat?.dataList?.some?.(c => /anchor/i.test(c.category || '')));
  const hasAnchorCg = Boolean(anchorSummaryObj?.hasAnchor || anchorSummaryObj?.totalCr || /yes/i.test(igItem?.anchor_quota || ''));
  const anchorText = hasAnchorNse
    ? 'Anchor Investor Tranche Verified via NSE Filing'
    : (anchorSummaryObj?.details || anchorSummaryObj?.text || (hasAnchorCg ? 'Anchor Investor Allocation Disclosed' : (resolvedSegment === 'SME' ? 'No Separate Anchor Disclosure (Typical SME Structure)' : 'Anchor Details Unavailable')));

  const anchorPresence = addEv(makeProvenance({
    evidenceId: 'EV_ANCHOR_STATUS',
    value: anchorText,
    displayValue: anchorText,
    sourceName: hasAnchorNse ? 'NSE Official Issue Detail' : 'Chittorgarh RHP Summary',
    sourceUrl: nseSourceUrl || cgSourceUrl,
    extractedAt: nowIso,
    verificationStatus: (hasAnchorNse || hasAnchorCg) ? 'exchange_verified' : 'secondary_verified',
  }));

  const disclosedRisksFromRhp = [];
  const rawAboutSummary = aboutSummaryStr || null;
  if (rawAboutSummary) {
    const cleanAbout = sanitizeUntrustedText(rawAboutSummary, 1400);
    addEv(makeProvenance({
      evidenceId: 'EV_RHP_BUSINESS_PROFILE',
      value: cleanAbout,
      displayValue: cleanAbout.slice(0, 140) + (cleanAbout.length > 140 ? '...' : ''),
      sourceName: 'Chittorgarh Business Summary (RHP)',
      sourceUrl: cgSourceUrl,
      extractedAt: nowIso,
      verificationStatus: 'secondary_verified',
    }));
  }
  const rawHighlights = Array.isArray(cgFund?.about?.strengths) && cgFund.about.strengths.length > 0
    ? cgFund.about.strengths
    : (cgFund?.highlights || []);
  rawHighlights.slice(0, 6).forEach((h, idx) => {
    const clean = sanitizeUntrustedText(h, 240);
    if (!clean) return;
    const evId = `EV_RHP_HIGHLIGHT_${idx + 1}`;
    addEv(makeProvenance({
      evidenceId: evId,
      value: clean,
      displayValue: clean,
      sourceName: 'Chittorgarh Competitive Strength / Risk Note',
      sourceUrl: cgSourceUrl,
      extractedAt: nowIso,
      verificationStatus: 'secondary_verified',
    }));
    disclosedRisksFromRhp.push({ evidenceId: evId, text: clean });
  });

  // ── Peers (Raw Sector Pool — Outlier Exclusion happens in Layer 2 too) ──────
  const peers = (cgFund?.peers || []).map((p, idx) => {
    const pe = toFiniteNumber(p.peRatio);
    const issueP = toFiniteNumber(p.issuePrice);
    const gain = toFiniteNumber(p.listingGainPct);
    const ltp = toFiniteNumber(p.currentLtp ?? p.ltp);
    const evId = `EV_PEER_${idx + 1}`;
    addEv(makeProvenance({
      evidenceId: evId,
      value: pe ?? gain ?? p.company,
      displayValue: `${p.company}${pe != null ? ` (P/E ${pe}x)` : ''}${gain != null ? ` [${gain >= 0 ? '+' : ''}${gain}% list]` : ''}`,
      sourceName: 'Chittorgarh Same-Industry Listed Cohort',
      sourceUrl: cgSourceUrl,
      extractedAt: nowIso,
      verificationStatus: 'secondary_verified',
    }));
    return {
      evidenceId: evId,
      company: sanitizeUntrustedText(p.company, 80),
      issueType: p.issueType || resolvedSegment,
      peRatio: pe,
      issuePrice: issueP,
      listingGainPct: gain,
      currentLtp: ltp,
      excludedFromMedian: false,
      exclusionReason: null,
    };
  });

  // ── Live Market: Strict Subscription (NEVER treat '-' / null / overnight absence as 0!) ─
  const nseCats = Array.isArray(nseDetail?.activeCat?.dataList) ? nseDetail.activeCat.dataList : [];
  const findNseCatSub = (regex) => {
    const row = nseCats.find(c => regex.test(String(c.category || '')));
    return row ? parseSubscriptionValueStrict(row.noOfTimeOfTotalMeant) : null;
  };
  const nseTotalSub = findNseCatSub(/^total$/i);
  const nseQibSub = findNseCatSub(/\bqib\b|qualified institutional/i);
  const nseNiiSub = findNseCatSub(/\bnii\b|non institutional/i);
  const nseRetailSub = findNseCatSub(/\bretail\b|\brii\b/i);

  const cgLiveRows = Array.isArray(cgFund?.liveSubscriptionTable) ? cgFund.liveSubscriptionTable : [];
  const findCgLiveSub = (rx) => {
    const row = cgLiveRows.find(r => rx.test(String(r.category || '')));
    return row ? parseSubscriptionValueStrict(row.subscriptionX) : null;
  };
  const cgSubs = cgFund?.subscriptions || {};
  const igSubs = igItem?.subscriptions || {};

  // Use strict parser: only a genuine numeric >= 0 matches; '-' / '' / null fall through to next verified source
  const pickPositiveFirst = (...vals) => {
    const valid = vals.filter(v => v !== null && v !== undefined && Number.isFinite(v));
    if (valid.length === 0) return null;
    const nonZero = valid.find(v => v > 0);
    return nonZero !== undefined ? nonZero : valid[0];
  };

  let qibVal = pickPositiveFirst(nseQibSub, parseSubscriptionValueStrict(cgSubs.qib), findCgLiveSub(/\bqib\b/i), parseSubscriptionValueStrict(igSubs.qib));
  let niiVal = pickPositiveFirst(nseNiiSub, parseSubscriptionValueStrict(cgSubs.nii), findCgLiveSub(/^nii\*?$|\bnii\b/i), parseSubscriptionValueStrict(igSubs.nii));
  let shniVal = pickPositiveFirst(parseSubscriptionValueStrict(cgSubs.shni), findCgLiveSub(/\bsnii\b|small/i), parseSubscriptionValueStrict(igSubs.shni));
  let bhniVal = pickPositiveFirst(parseSubscriptionValueStrict(cgSubs.bhni), findCgLiveSub(/\bbnii\b|big/i), parseSubscriptionValueStrict(igSubs.bhni));
  let retailVal = pickPositiveFirst(nseRetailSub, parseSubscriptionValueStrict(cgSubs.retail), findCgLiveSub(/individual|retail|\brii\b/i), parseSubscriptionValueStrict(igSubs.retail));
  let totalSubVal = pickPositiveFirst(nseTotalSub, parseSubscriptionValueStrict(cgSubs.total), findCgLiveSub(/^total$/i), parseSubscriptionValueStrict(igSubs.total));

  const canonicalSubKey = getCanonicalIpoKey(resolvedName);
  let subUpdatedAt = nseDetail?.bidDetails?.asOnDate || cgFund?.subscriptions?.updatedAt || igSubs?.updatedAt || igItem?.sub_updated_at || null;
  let subSrcName = nseTotalSub !== null
    ? 'NSE Official Bid Book'
    : ((findCgLiveSub(/^total$/i) !== null || cgSubs.total != null) ? 'Chittorgarh Live Subscription Table' : 'InvestorGain Tracker');
  let subUsedLastSnapshot = false;

  const hasLivePositiveBids = [qibVal, niiVal, retailVal, totalSubVal].some(v => v !== null && v > 0);

  if (hasLivePositiveBids) {
    _lastValidSubSnapshotCache.set(canonicalSubKey, {
      qibVal, niiVal, shniVal, bhniVal, retailVal, totalSubVal,
      subUpdatedAt: subUpdatedAt || nowIso,
      subSrcName,
      retrievedAt: nowIso,
    });
  } else if ((status === 'OPEN' || status === 'CT' || status === 'CLOSED') && _lastValidSubSnapshotCache.has(canonicalSubKey)) {
    // Overnight/throttled gap: retain last valid non-zero exchange snapshot rather than displaying 0x!
    const snap = _lastValidSubSnapshotCache.get(canonicalSubKey);
    qibVal = snap.qibVal;
    niiVal = snap.niiVal;
    shniVal = snap.shniVal;
    bhniVal = snap.bhniVal;
    retailVal = snap.retailVal;
    totalSubVal = snap.totalSubVal;
    subUpdatedAt = snap.subUpdatedAt;
    subSrcName = `${snap.subSrcName} (Last Available Snapshot)`;
    subUsedLastSnapshot = true;
  }

  let subState = 'unavailable';
  if (status === 'CLOSED' && totalSubVal !== null) subState = 'final';
  else if (subUsedLastSnapshot) subState = 'last_available';
  else if (totalSubVal !== null && totalSubVal > 0) subState = 'live';
  else if (totalSubVal === 0 && (nseTotalSub === 0 || cgLiveRows.length > 0)) subState = 'awaiting_bids';

  const subStatus = (subState === 'final') ? 'final' : (subState === 'live' || subState === 'last_available' ? 'provisional' : 'unavailable');
  const subVerStatus = nseTotalSub !== null ? 'exchange_verified' : (totalSubVal !== null ? (subUsedLastSnapshot ? 'stale' : 'secondary_verified') : 'missing');

  // Extract retail & total application counts from Chittorgarh liveSubscriptionTable
  const retailAppRow = cgLiveRows.find(r => /individual|retail|rii/i.test(r.category || ''));
  const totalAppRow = cgLiveRows.find(r => /^total$/i.test((r.category || '').trim()));
  const totalAppsVal = parseFirstNumber(cgFund?.totalApplications ?? cgSubs.totalApplications ?? totalAppRow?.totalApplications ?? totalAppRow?.applications);
  const retailAppsVal = parseFirstNumber(retailAppRow?.totalApplications ?? retailAppRow?.applications);

  const subscriptions = {
    qib: addEv(makeProvenance({
      evidenceId: 'EV_SUB_QIB', value: qibVal, displayValue: qibVal != null ? `${qibVal}x` : null,
      unit: 'Times', sourceName: subSrcName, sourceUrl: nseSourceUrl || cgSourceUrl,
      auditStatus: subStatus === 'final' ? 'Final' : 'Provisional', extractedAt: subUpdatedAt || nowIso, verificationStatus: subVerStatus,
    })),
    nii: addEv(makeProvenance({
      evidenceId: 'EV_SUB_NII', value: niiVal, displayValue: niiVal != null ? `${niiVal}x` : null,
      unit: 'Times', sourceName: subSrcName, sourceUrl: nseSourceUrl || cgSourceUrl,
      auditStatus: subStatus === 'final' ? 'Final' : 'Provisional', extractedAt: subUpdatedAt || nowIso, verificationStatus: subVerStatus,
    })),
    shni: addEv(makeProvenance({
      evidenceId: 'EV_SUB_SHNI', value: shniVal, displayValue: shniVal != null ? `${shniVal}x` : null,
      unit: 'Times', sourceName: 'Chittorgarh Subscription Tracker', sourceUrl: cgSourceUrl,
      auditStatus: subStatus === 'final' ? 'Final' : 'Provisional', extractedAt: subUpdatedAt || nowIso, verificationStatus: shniVal != null ? 'secondary_verified' : 'missing',
    })),
    bhni: addEv(makeProvenance({
      evidenceId: 'EV_SUB_BHNI', value: bhniVal, displayValue: bhniVal != null ? `${bhniVal}x` : null,
      unit: 'Times', sourceName: 'Chittorgarh Subscription Tracker', sourceUrl: cgSourceUrl,
      auditStatus: subStatus === 'final' ? 'Final' : 'Provisional', extractedAt: subUpdatedAt || nowIso, verificationStatus: bhniVal != null ? 'secondary_verified' : 'missing',
    })),
    retail: addEv(makeProvenance({
      evidenceId: 'EV_SUB_RETAIL', value: retailVal, displayValue: retailVal != null ? `${retailVal}x` : null,
      unit: 'Times', sourceName: subSrcName, sourceUrl: nseSourceUrl || cgSourceUrl,
      auditStatus: subStatus === 'final' ? 'Final' : 'Provisional', extractedAt: subUpdatedAt || nowIso, verificationStatus: subVerStatus,
    })),
    total: addEv(makeProvenance({
      evidenceId: 'EV_SUB_TOTAL', value: totalSubVal, displayValue: totalSubVal != null ? `${totalSubVal}x` : null,
      unit: 'Times', sourceName: subSrcName, sourceUrl: nseSourceUrl || cgSourceUrl,
      auditStatus: subStatus === 'final' ? 'Final' : 'Provisional', extractedAt: subUpdatedAt || nowIso, verificationStatus: subVerStatus,
    })),
    totalApplications: addEv(makeProvenance({
      evidenceId: 'EV_SUB_TOTAL_APPS', value: totalAppsVal, displayValue: totalAppsVal != null ? totalAppsVal.toLocaleString('en-IN') : null,
      sourceName: 'Chittorgarh Application Count', sourceUrl: cgSourceUrl, extractedAt: subUpdatedAt || nowIso,
      verificationStatus: totalAppsVal != null ? 'secondary_verified' : 'missing',
    })),
    retailApplications: addEv(makeProvenance({
      evidenceId: 'EV_SUB_RETAIL_APPS', value: retailAppsVal, displayValue: retailAppsVal != null ? retailAppsVal.toLocaleString('en-IN') : null,
      sourceName: 'Chittorgarh Application Count', sourceUrl: cgSourceUrl, extractedAt: subUpdatedAt || nowIso,
      verificationStatus: retailAppsVal != null ? 'secondary_verified' : 'missing',
    })),
  };

  // Multi-source GMP observations
  const gmpUpdatedRaw = igItem?.gmp_updated_on || igItem?.gmp_updated_at || null;
  const gmpObservations = [];
  if (igItem?.gmp !== null && igItem?.gmp !== undefined && Number.isFinite(Number(igItem.gmp))) {
    const srcLabel = Array.isArray(igItem.sources) && igItem.sources.length > 0 ? igItem.sources.join(' + ') : (igItem.source || 'InvestorGain / MainboardGMP');
    gmpObservations.push({
      source: srcLabel,
      value: Number(igItem.gmp),
      updatedAt: gmpUpdatedRaw || nowIso,
    });
  }
  if (igItem?.gmp_min !== null && igItem?.gmp_min !== undefined && igItem?.gmp_max !== null && igItem?.gmp_max !== undefined && igItem.gmp_min !== igItem.gmp_max) {
    gmpObservations.push({
      source: 'Secondary Grey Market Range',
      value: Number(igItem.gmp_max),
      updatedAt: gmpUpdatedRaw || nowIso,
    });
  }
  const currentGmpVal = igItem?.gmp !== undefined && igItem?.gmp !== null && Number.isFinite(Number(igItem.gmp)) ? Number(igItem.gmp) : null;
  const gmpPctVal = (currentGmpVal !== null && upperVal && upperVal > 0) ? +((currentGmpVal / upperVal) * 100).toFixed(2) : null;
  const obsValues = gmpObservations.map(o => o.value).filter(v => Number.isFinite(v));
  const obsMin = igItem?.gmp_min !== undefined && igItem?.gmp_min !== null ? Number(igItem.gmp_min) : (obsValues.length ? Math.min(...obsValues) : null);
  const obsMax = igItem?.gmp_max !== undefined && igItem?.gmp_max !== null ? Number(igItem.gmp_max) : (obsValues.length ? Math.max(...obsValues) : null);

  const currentGmpProv = addEv(makeProvenance({
    evidenceId: 'EV_GMP_VALUE',
    value: currentGmpVal,
    displayValue: currentGmpVal != null ? `${currentGmpVal >= 0 ? '+' : ''}₹${currentGmpVal}` : null,
    currency: 'INR',
    unit: 'INR_Per_Share',
    auditStatus: 'Unofficial',
    sourceName: gmpObservations[0]?.source || 'Grey Market Tracker (Unofficial)',
    sourceUrl: null,
    extractedAt: gmpUpdatedRaw || nowIso,
    verificationStatus: currentGmpVal != null ? 'secondary_verified' : 'missing',
  }));

  const gmpPctProv = addEv(makeProvenance({
    evidenceId: 'EV_GMP_PCT',
    value: gmpPctVal,
    displayValue: gmpPctVal != null ? `${gmpPctVal >= 0 ? '+' : ''}${gmpPctVal}%` : null,
    unit: 'Percent',
    auditStatus: 'Unofficial',
    sourceName: 'Derived from Current GMP / Upper Price',
    extractedAt: gmpUpdatedRaw || nowIso,
    verificationStatus: gmpPctVal != null ? 'derived' : 'missing',
  }));

  // ── Reconciliation Rules (REC_01 .. REC_05) ───────────────────────────────
  const passedChecks = [];
  const conflicts = [];
  const missingDisclosures = [];
  let failedChecksCount = 0;

  // REC_01_ISSUE_SPLIT (Accounts for mandatory SME Market Maker firm reservation when Fresh+OFS represent Net Public Offer)
  if (issueSizeCrVal && issueSizeCrVal > 0 && freshIssueCrVal !== null && ofsCrVal !== null) {
    const mmRawMatch = String(issueDet.marketMaker || '').match(/₹\s*([\d.]+)\s*Cr/i);
    const mmResRow = reservations.find(r => /market\s*maker/i.test(r.category || ''));
    const mmCr = mmRawMatch
      ? parseFirstNumber(mmRawMatch[1])
      : ((mmResRow?.shares && upperVal) ? +((mmResRow.shares * upperVal) / 1e7).toFixed(2) : 0);

    const netSum = freshIssueCrVal + ofsCrVal;
    const sumWithMm = netSum + (mmCr || 0);
    const diffRatioRaw = Math.abs(netSum - issueSizeCrVal) / issueSizeCrVal;
    const diffRatioWithMm = Math.abs(sumWithMm - issueSizeCrVal) / issueSizeCrVal;
    const bestDiffRatio = Math.min(diffRatioRaw, diffRatioWithMm);
    const recThreshold = resolvedSegment === 'SME' ? 0.065 : 0.03;

    if (bestDiffRatio > recThreshold) {
      failedChecksCount++;
      conflicts.push({
        field: 'REC_01_ISSUE_SPLIT',
        sourceA: 'Total Issue Size',
        valueA: issueSizeCrVal,
        sourceB: 'Fresh + OFS (+ Market Maker)',
        valueB: +sumWithMm.toFixed(2),
        severity: 'critical',
      });
    } else {
      passedChecks.push('REC_01_ISSUE_SPLIT');
    }
  }

  // REC_02_SHP_SUM
  let shpBlocked = false;
  if (promPre !== null && pubPre !== null) {
    if (Math.abs((promPre + pubPre) - 100) > 0.5) {
      shpBlocked = true;
      failedChecksCount++;
      conflicts.push({
        field: 'REC_02_SHP_SUM_PRE',
        sourceA: 'Pre-IPO Promoter %',
        valueA: promPre,
        sourceB: '100 - Public %',
        valueB: +(100 - pubPre).toFixed(2),
        severity: 'minor',
      });
    } else if (promPost !== null && pubPost !== null && Math.abs((promPost + pubPost) - 100) > 0.5) {
      shpBlocked = true;
      failedChecksCount++;
      conflicts.push({
        field: 'REC_02_SHP_SUM_POST',
        sourceA: 'Post-IPO Promoter %',
        valueA: promPost,
        sourceB: '100 - Public %',
        valueB: +(100 - pubPost).toFixed(2),
        severity: 'minor',
      });
    } else {
      passedChecks.push('REC_02_SHP_SUM');
    }
  }

  // REC_03_PE_MATH — Reconcile Reported P/E against Full-Year Audited PAT P/E vs Annualised Stub P/E
  if (fyPostIpoPeVal !== null && reportedPostPeVal !== null) {
    const matchesAnnualizedStub = annualizedInterimPeVal !== null && Math.abs(reportedPostPeVal - annualizedInterimPeVal) / annualizedInterimPeVal <= 0.05;
    const divergesFromFy = Math.abs(reportedPostPeVal - fyPostIpoPeVal) / fyPostIpoPeVal > 0.08;
    if (matchesAnnualizedStub && divergesFromFy) {
      conflicts.push({
        field: 'REC_03_PE_ANNUALISED_LABEL',
        sourceA: `FY26 Full-Year PAT P/E`,
        valueA: `${fyPostIpoPeVal}x`,
        sourceB: `Reported Annualised Interim P/E`,
        valueB: `${reportedPostPeVal}x (based on ${latestStub?.months || 6}M stub PAT)`,
        severity: 'minor',
      });
    } else if (!matchesAnnualizedStub && divergesFromFy) {
      failedChecksCount++;
      conflicts.push({
        field: 'REC_03_PE_MATH',
        sourceA: 'Reported Post-IPO P/E',
        valueA: reportedPostPeVal,
        sourceB: 'Deterministic Full-Year FY P/E',
        valueB: fyPostIpoPeVal,
        severity: 'minor',
      });
    } else {
      passedChecks.push('REC_03_PE_MATH');
    }
  } else if (postEpsVal !== null && postEpsVal > 0 && upperVal !== null && upperVal > 0) {
    const calcPe = +(upperVal / postEpsVal).toFixed(2);
    if (postPeVal !== null && postPeVal > 0 && Math.abs(calcPe - postPeVal) / calcPe > 0.08) {
      failedChecksCount++;
      conflicts.push({
        field: 'REC_03_PE_MATH',
        sourceA: 'Reported Post-IPO P/E',
        valueA: postPeVal,
        sourceB: 'Deterministic Upper Price / Post-EPS',
        valueB: calcPe,
        severity: 'minor',
      });
      postPeVal = calcPe;
      postIpoPe.value = calcPe;
      postIpoPe.displayValue = `${calcPe}x`;
      postIpoPe.verificationStatus = 'conflicting';
    } else {
      passedChecks.push('REC_03_PE_MATH');
    }
  }

  // REC_04_SUB_CROSS
  const igTotalParsed = parseSubscriptionValueStrict(igSubs.total);
  if (nseTotalSub !== null && igTotalParsed !== null && Math.max(nseTotalSub, igTotalParsed) > 0) {
    const denom = Math.max(nseTotalSub, igTotalParsed);
    const subDrift = Math.abs(nseTotalSub - igTotalParsed) / denom;
    if (subDrift > 0.15) {
      failedChecksCount++;
      conflicts.push({
        field: 'REC_04_SUB_CROSS',
        sourceA: 'NSE Official Bid Book',
        valueA: nseTotalSub,
        sourceB: 'Secondary Market Tracker',
        valueB: igTotalParsed,
        severity: 'minor',
      });
    } else {
      passedChecks.push('REC_04_SUB_CROSS');
    }
  }

  // REC_05_BASIS_GUARD
  if (!basisConsistent) {
    failedChecksCount++;
    conflicts.push({
      field: 'REC_05_BASIS_GUARD',
      sourceA: 'Financial Columns',
      valueA: 'Mixed Standalone / Consolidated',
      sourceB: 'Consistency Rule',
      valueB: 'Uniform Basis Required',
      severity: 'critical',
    });
  } else if (fullFiscalYears.length > 0) {
    passedChecks.push('REC_05_BASIS_GUARD');
  }

  // Explicit 4-State Missing Disclosures Classification
  const missingDisclosuresStructured = [];
  const pushMissing = (category, state, detail) => {
    missingDisclosures.push(`[${state}] ${category}: ${detail}`);
    missingDisclosuresStructured.push({ category, state, detail });
  };

  if (fullFiscalYears.length < 2) {
    pushMissing('Restated Financials', 'Not Disclosed', 'Fewer than 2 full 12-month fiscal years available');
  }
  const hasAnyOpRev = fullFiscalYears.some(y => y.revenueFromOperationsCr?.value != null);
  if (!hasAnyOpRev) {
    pushMissing('Operating vs Total Income Split', 'Not Extracted', 'Summary table reports Total Income only; Revenue from Operations excluding Other Income requires full RHP P&L schedule');
  }
  const oldestFy = fullFiscalYears[fullFiscalYears.length - 1];
  if (oldestFy && oldestFy.totalIncomeCr?.value === null && oldestFy.patCr?.value === null && oldestFy.ebitdaCr?.value !== null) {
    pushMissing(`Historical Comparability (${oldestFy.periodLabel})`, 'Not Comparable', 'Earlier period shows partial predecessor metrics; business takeover / recent incorporation prevents direct full-year YoY comparison');
  }
  if (cfoVal === null) {
    pushMissing('Cash Flow Statement (CFO / FCF)', 'Not Extracted', 'Operating Cash Flow & Free Cash Flow are not present in summary feed; cash conversion unverified');
  }
  if (postEpsVal === null) {
    pushMissing('Post-IPO Diluted EPS', 'Not Disclosed', 'Diluted post-issue EPS figure missing from valuation table');
  }
  if (peers.length < 2) {
    pushMissing('Sector Valuation Peers', 'Not Disclosed', 'Fewer than 2 same-subsector comparable peers listed');
  } else {
    pushMissing('Peer Fundamental Comparability', 'Not Verified', 'Summary peers only provide P/E & listing gain; EV/EBITDA, sub-model match & equivalent period comparability unverified');
  }
  if (objectsOfIssue.length === 0) {
    pushMissing('Objects of the Issue', 'Not Extracted', 'Detailed IPO fund allocation schedule unavailable');
  }
  if (promoterPostPct.value === null) {
    pushMissing('Promoter Holding Dilution', 'Not Disclosed', 'Post-IPO Promoter Shareholding % missing');
  }
  if (stubPeriods.length > 0) {
    pushMissing('Interim Stub Period Separation', 'Not Comparable', `${stubPeriods[0].months}M interim (${stubPeriods[0].periodLabel}) kept separate from 12M FY YoY growth & FY P/E`);
  }
  pushMissing('Governance, Leases & Litigation Schedules', 'Not Extracted', 'RHP litigation tables, tax disputes, and promoter/related-party lease agreements are not included in summary HTML');

  // Required baseline fields for completeness ratio
  const requiredFields = [
    upperPrice,
    lotSize,
    issueSizeCr,
    freshIssuePct,
    fullFiscalYears[0]?.totalIncomeCr,
    fullFiscalYears[1]?.totalIncomeCr,
    fullFiscalYears[0]?.patCr,
    fullFiscalYears[1]?.patCr,
    postIpoEps,
    roePct,
    debtToEquity,
    promoterPostPct,
    cashFlow.cfoLatestFyCr,
  ];

  // Freshness calculation in minutes
  const gmpAgeMin = gmpUpdatedRaw ? Math.max(0, (Date.now() - Date.parse(gmpUpdatedRaw)) / 60000) : null;
  const subAgeMin = (subUpdatedAt && !Number.isNaN(Date.parse(subUpdatedAt))) ? Math.max(0, (Date.now() - Date.parse(subUpdatedAt)) / 60000) : null;
  const activeFreshCheck = (status === 'OPEN' || status === 'CT') ? [subAgeMin, gmpAgeMin].filter(v => v !== null && !Number.isNaN(v)) : [];

  const provisionalCoverage = Math.round(
    (requiredFields.filter(f => f && f.verificationStatus !== 'missing' && f.value !== null).length / requiredFields.length) * 100
  );

  const hasCriticalRec01 = conflicts.some(c => c.field === 'REC_01_ISSUE_SPLIT' && c.severity === 'critical');
  const hardGateReasons = [];
  if (!upperVal || upperVal <= 0) hardGateReasons.push('Official IPO Price Band missing or <= ₹0');
  if (fullFiscalYears.length < 2) hardGateReasons.push('Fewer than 2 full fiscal years of restated financials verified');
  if (provisionalCoverage < 45) hardGateReasons.push(`Data coverage (${provisionalCoverage}%) below minimum 45% verification threshold`);
  if (hasCriticalRec01) hardGateReasons.push('Critical issue split reconciliation mismatch (Fresh + OFS vs Total Size)');

  const hardGateFailed = hardGateReasons.length > 0;

  const dataConfidence = computeDataConfidence({
    hasNseOfficial: Boolean(nseItem || nseDetail),
    hasChittorgarhFund: Boolean(cgFund),
    hasMarketGmp: Boolean(igItem),
    hasCashFlow: cfoVal !== null,
    hasLiveBidsDuringOpen: totalSubVal !== null && (totalSubVal > 0 || status === 'UPCOMING'),
    status,
    requiredFields,
    extractedAgesMinutes: activeFreshCheck,
    conflicts,
    failedChecksCount,
    hardGateFailed,
  });

  // ── Immutable Snapshot Hashes (Separating Fundamentals from Live Sentiment) ─
  const fundamentalPayloadForHash = {
    officialIpoId,
    upperVal,
    issueSizeCrVal,
    freshPctVal,
    fullFiscalYears: fullFiscalYears.map(y => ({
      p: y.periodLabel,
      rev: y.totalIncomeCr.value,
      ebitda: y.ebitdaCr.value,
      pat: y.patCr.value,
      nw: y.netWorthCr.value,
      debt: y.totalBorrowingCr.value,
    })),
    postEpsVal,
    roeVal,
    dteVal,
    promPost,
    objectsLen: objectsOfIssue.length,
    peersLen: peers.length,
  };
  const sentimentPayloadForHash = {
    status,
    qibVal,
    niiVal,
    retailVal,
    totalSubVal,
    currentGmpVal,
    obsCount: gmpObservations.length,
  };

  const fundamentalSnapshotHash = crypto.createHash('sha256').update(JSON.stringify(fundamentalPayloadForHash)).digest('hex').slice(0, 16);
  const sentimentSnapshotHash = crypto.createHash('sha256').update(JSON.stringify(sentimentPayloadForHash)).digest('hex').slice(0, 16);
  const snapshotHash = `${fundamentalSnapshotHash}_${sentimentSnapshotHash}`;

  const verifiedRecord = {
    meta: {
      ipoId: officialIpoId,
      canonicalKey: getCanonicalIpoKey(resolvedName),
      companyName: resolvedName,
      symbol: resolvedSymbol,
      series: resolvedSeries,
      segment: resolvedSegment,
      listingExchanges: nseItem?.issueType || cgFund?.listingAt ? [cgFund?.listingAt || (resolvedSegment === 'SME' ? 'NSE SME' : 'NSE / BSE')] : [resolvedSegment === 'SME' ? 'NSE SME' : 'NSE / BSE'],
      status,
      snapshotHash,
      fundamentalSnapshotHash,
      sentimentSnapshotHash,
      extractedAt: nowIso,
      sourcesUsed: [
        nseItem || nseDetail ? 'NSE Official API' : null,
        cgFund ? 'Chittorgarh RHP Summary' : null,
        igItem ? 'InvestorGain / MainboardGMP' : null,
      ].filter(Boolean),
    },
    pricingAndDates: {
      lowerPrice,
      upperPrice,
      faceValue,
      lotSize,
      minRetailAmount,
      issueSizeCr,
      freshIssueCr,
      ofsCr,
      freshIssuePct,
      ofsPct,
      postIssueMarketCapCr,
      openDate,
      closeDate,
      listingDate,
      registrar: {
        name: registrarProv.value,
        portalUrl: cgFund?.registrar?.url || null,
        evidenceId: registrarProv.evidenceId,
      },
      leadManagers: (cgFund?.leadManagers || []).map(lm => sanitizeUntrustedText(typeof lm === 'string' ? lm : lm.name, 100)).filter(Boolean),
    },
    financials: {
      basisConsistent,
      reportingBasis: basisFromFund,
      fullFiscalYears,
      stubPeriods,
      cashFlow,
    },
    ratiosAndValuation: {
      preIpoEps,
      postIpoEps,
      preIpoPe,
      postIpoPe,
      fyPostIpoPe,
      annualizedInterimPe,
      reportedPostPe: reportedPostPeVal,
      postIssueSharesCount,
      roePct,
      ronwPct,
      ebitdaMarginPct,
      patMarginPct,
      debtToEquity,
      interimDebtToEquity,
      borrowingChangeCr,
      pbRatio,
    },
    structureAndGovernance: {
      promoterPrePct,
      promoterPostPct,
      publicPrePct: pubPre,
      publicPostPct: pubPost,
      shareholdingBlocked: shpBlocked,
      objectsOfIssue,
      objectsSpecifiedTotalCr,
      objectsUnallocatedRemainderCr,
      reservations,
      anchorPresence,
      aboutSummary: rawAboutSummary ? sanitizeUntrustedText(rawAboutSummary, 1400) : null,
      disclosedRisksFromRhp,
      lotSizeTable: cgFund?.lotSizeTable || [],
    },
    peers,
    liveMarket: {
      subscriptionState: subState,
      subscriptionStatus: subStatus,
      subscriptionUpdatedAt: subUpdatedAt,
      subscriptionRetrievedAt: nowIso,
      liveSubscriptionTable: cgLiveRows,
      subscriptions,
      gmp: {
        currentGmp: currentGmpProv,
        gmpPct: gmpPctProv,
        observedMin: obsMin,
        observedMax: obsMax,
        sourcesCount: gmpObservations.length,
        observations: gmpObservations,
      },
    },
    reconciliation: {
      passedChecks,
      conflicts,
      missingDisclosures,
      missingDisclosuresStructured,
      hardGateFailed,
      hardGateReasons,
    },
    dataConfidence,
    evidenceMap,
  };

  return { ok: true, verifiedRecord };
}

module.exports = {
  resolveVerifiedIpo,
  classifyFinancialPeriod,
  computeDataConfidence,
  findBestCandidate,
  makeProvenance,
  toFiniteNumber,
};
