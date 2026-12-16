'use strict';

/**
 * chittorgarhScraper.js
 *
 * Institutional IPO Fundamental Intelligence Scraper & Analyzer.
 * Fetches structured company financials, KPIs, Pre/Post valuations, Fresh vs OFS split,
 * promoter shareholding, objects of the issue, sector peer comparisons, and registrar details
 * from Chittorgarh for both Mainboard and SME IPOs.
 *
 * Designed for Free-Tier Resilience:
 * - Directory (Report 82): cached 4 hours in memory (1 lightweight JSON request per 4h).
 * - Individual IPO fundamentals: lazy-fetched on modal open, cached 30m in memory + 7d in MongoDB (`ipo_fundamentals`).
 */

const axios = require('axios');
const cheerio = require('cheerio');
const { getDb } = require('./mongoClient');
const { getCanonicalIpoKey, computeNameSimilarity } = require('./ipoUtils');

const BROWSER_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,application/json,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
  'Referer': 'https://www.chittorgarh.com/',
};

// Tier 1 In-Memory Caches
let _directoryCache = null; // { entries: [], byKey: Map, expiresAt: number }
const DIRECTORY_TTL_MS = 4 * 60 * 60 * 1000; // 4 hours

const _fundamentalsMemCache = new Map(); // canonicalKey -> { data, expiresAt }
const FUNDAMENTALS_MEM_TTL_MS = 20 * 60 * 1000; // 20 minutes
const FUNDAMENTALS_DB_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

function cleanText(str) {
  return String(str || '').replace(/\s+/g, ' ').trim();
}

/**
 * Strips potential prompt-injection or control characters from untrusted scraped HTML narrative.
 */
function sanitizeUntrustedText(str, maxLen = 1500) {
  return cleanText(str)
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/(ignore previous instructions|system prompt|<\|.*?\|>)/gi, '[redacted]')
    .slice(0, maxLen);
}

function parseNumeric(str) {
  if (typeof str === 'number') return isNaN(str) ? null : str;
  const cleaned = String(str || '')
    .replace(/,/g, '')
    .replace(/[₹%\s]/g, '')
    .replace(/cr\.?/gi, '');
  const m = cleaned.match(/-?\d+(\.\d+)?/);
  if (!m) return null;
  const num = parseFloat(m[0]);
  return isNaN(num) ? null : num;
}

/**
 * Builds Report 82 URLs for the current Indian FY (plus previous FY fallback)
 */
function getReport82Urls() {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  // Indian FY starts in April (month >= 4)
  const fyStart = month >= 4 ? year : year - 1;
  const fyNext = String((fyStart + 1) % 100).padStart(2, '0');
  const prevStart = fyStart - 1;
  const prevNext = String(fyStart % 100).padStart(2, '0');

  return [
    `https://webnodejs.chittorgarh.com/cloud/report/data-read/82/1/${month}/${year}/${fyStart}-${fyNext}/0/all?search=&v=11-18`,
    `https://webnodejs.chittorgarh.com/cloud/report/data-read/82/1/3/${fyStart}/${prevStart}-${prevNext}/0/all?search=&v=11-18`,
  ];
}

/**
 * Fetches and caches Chittorgarh's Report 82 directory (Mainboard + SME URLs, logos, Fresh vs OFS %).
 */
async function getChittorgarhDirectory(force = false) {
  if (!force && _directoryCache && Date.now() < _directoryCache.expiresAt) {
    return _directoryCache;
  }

  const urls = getReport82Urls();
  const results = await Promise.allSettled(
    urls.map(url =>
      axios.get(url, {
        headers: BROWSER_HEADERS,
        timeout: 10000,
        validateStatus: (s) => s === 200,
      })
    )
  );

  const entries = [];
  const byKey = new Map();

  for (const res of results) {
    if (res.status !== 'fulfilled') continue;
    const rows = res.value?.data?.reportTableData;
    if (!Array.isArray(rows)) continue;

    for (const row of rows) {
      const companyHtml = row.Company || '';
      const urlMatch = companyHtml.match(/href="([^"]+)"/);
      const url = urlMatch ? urlMatch[1] : null;
      const rawName = cleanText(row['~IPO'] || companyHtml.replace(/<[^>]+>/g, '')).replace(/\bIPO\b/i, '').trim();
      if (!url || !rawName) continue;

      const canonicalKey = getCanonicalIpoKey(rawName);
      if (byKey.has(canonicalKey)) continue;

      const freshCr = parseNumeric(row['Fresh Capital (Rs.cr.)']);
      const freshPct = parseNumeric(row['Fresh Capital as % of Issue Amount']);
      const ofsCr = parseNumeric(row['Offer for sale (Rs.cr.)']);
      const ofsPct = parseNumeric(row['Offer for sale as % of Issue Amount']);
      const totalCr = parseNumeric(row['Total Issue Amount (Incl.Firm reservations) (Rs.cr.)']) || parseNumeric(row['Issue Amount (Rs.cr.)']);
      const leadManager = cleanText((row['Left Lead Manager'] || '').replace(/<[^>]+>/g, ''));

      const entry = {
        name: rawName,
        canonicalKey,
        url: url.startsWith('http') ? url : `https://www.chittorgarh.com${url}`,
        category: cleanText(row['Issue Category'] || ''),
        listingAt: cleanText(row['Listing at'] || ''),
        freshCr,
        freshPct,
        ofsCr,
        ofsPct,
        totalCr,
        leadManager: leadManager || null,
        logoUrl: row['~compare_image'] || null,
      };

      entries.push(entry);
      byKey.set(canonicalKey, entry);
    }
  }

  if (entries.length > 0) {
    _directoryCache = {
      entries,
      byKey,
      expiresAt: Date.now() + DIRECTORY_TTL_MS,
    };
  }

  return _directoryCache || { entries: [], byKey: new Map(), expiresAt: 0 };
}

/**
 * Resolves any IPO company name to its matching Chittorgarh directory entry.
 */
async function findChittorgarhEntry(companyName) {
  if (!companyName) return null;
  const dir = await getChittorgarhDirectory();
  if (!dir.entries.length) return null;

  const targetKey = getCanonicalIpoKey(companyName);
  if (dir.byKey.has(targetKey)) {
    return dir.byKey.get(targetKey);
  }

  // Fuzzy similarity matching fallback (reuses canonical Sørensen-Dice threshold)
  let bestMatch = null;
  let bestScore = 0;
  for (const entry of dir.entries) {
    const score = computeNameSimilarity(companyName, entry.name);
    if (score > bestScore) {
      bestScore = score;
      bestMatch = entry;
    }
  }

  return bestScore >= 0.72 ? bestMatch : null;
}

/**
 * Helper to extract generic HTML table into { headers, rows }
 */
function parseTable($, tableEl) {
  const rows = [];
  let headers = [];

  $(tableEl).find('tr').each((rowIdx, tr) => {
    const cells = $(tr).find('th, td').map((_, c) => cleanText($(c).text())).get();
    if (!cells.length) return;
    if (rowIdx === 0 && ($(tr).find('th').length > 0 || rows.length === 0)) {
      headers = cells;
    } else {
      rows.push(cells);
    }
  });

  return { headers, rows };
}

/**
 * Evaluates factual Green Flags & Watch/Risk Flags from parsed fundamentals.
 */
function evaluateFundamentalVerdict(parsed) {
  const greenFlags = [];
  const watchFlags = [];

  // 1. Fresh Issue vs OFS (Skin in the game)
  const freshPct = parsed.structure?.freshPct;
  const ofsPct = parsed.structure?.ofsPct;
  if (typeof freshPct === 'number') {
    if (freshPct >= 95) {
      greenFlags.push('100% Fresh Capital issue — entire proceeds fund company growth with zero promoter exit.');
    } else if (freshPct >= 65) {
      greenFlags.push(`Majority Fresh Issue (${freshPct.toFixed(0)}%) going directly into business expansion.`);
    } else if (typeof ofsPct === 'number' && ofsPct >= 65) {
      watchFlags.push(`High Offer for Sale (${ofsPct.toFixed(0)}% OFS) — majority of proceeds go to selling shareholders.`);
    }
  }

  // 2. Revenue & PAT YoY Growth (comparing latest full FY vs prior full FY)
  const fin = parsed.financials;
  if (fin && Array.isArray(fin.fullYearGrowth) && fin.fullYearGrowth.length > 0) {
    const latestYoY = fin.fullYearGrowth[0];
    if (typeof latestYoY.patGrowthPct === 'number') {
      if (latestYoY.patGrowthPct >= 20) {
        greenFlags.push(`Strong bottom-line momentum: PAT grew +${latestYoY.patGrowthPct.toFixed(1)}% YoY (${latestYoY.label}).`);
      } else if (latestYoY.patGrowthPct < 0) {
        watchFlags.push(`PAT contracted ${latestYoY.patGrowthPct.toFixed(1)}% YoY in ${latestYoY.label}.`);
      }
    }
    if (typeof latestYoY.revenueGrowthPct === 'number' && latestYoY.revenueGrowthPct >= 15) {
      greenFlags.push(`Healthy top-line expansion: Revenue up +${latestYoY.revenueGrowthPct.toFixed(1)}% YoY.`);
    }
  }

  // 3. Return Ratios & Margins
  const roe = parsed.kpis?.highlights?.roe;
  const ebitdaMargin = parsed.kpis?.highlights?.ebitdaMargin;
  const debtToEquity = parsed.kpis?.highlights?.debtToEquity;

  if (typeof roe === 'number') {
    if (roe >= 18) {
      greenFlags.push(`High capital efficiency with ${roe.toFixed(1)}% Return on Equity (ROE).`);
    } else if (roe < 10) {
      watchFlags.push(`Modest ROE at ${roe.toFixed(1)}% — below institutional 15%+ benchmark.`);
    }
  }

  if (typeof ebitdaMargin === 'number' && ebitdaMargin >= 20) {
    greenFlags.push(`Strong operating profitability (${ebitdaMargin.toFixed(1)}% EBITDA margin).`);
  }

  if (typeof debtToEquity === 'number') {
    if (debtToEquity <= 0.4) {
      greenFlags.push(`Low-leverage balance sheet (Debt/Equity: ${debtToEquity.toFixed(2)}x).`);
    } else if (debtToEquity >= 1.2) {
      watchFlags.push(`Elevated leverage (Debt/Equity: ${debtToEquity.toFixed(2)}x) — monitor interest burden.`);
    }
  }

  // 4. Debt Repayment Share in Objects of Issue
  const objects = parsed.objectsOfIssue || [];
  const debtObj = objects.filter(o => /repay|prepay|loan|debt|borrowing/i.test(o.object));
  const debtPct = debtObj.reduce((acc, o) => acc + (o.sharePct || 0), 0);
  if (debtPct >= 35) {
    watchFlags.push(`${debtPct.toFixed(0)}% of IPO proceeds earmarked for debt repayment rather than new capex.`);
  }

  // 5. Peer Valuation Check
  const postPe = parseNumeric(parsed.valuation?.postIpo?.pe);
  const peerPes = (parsed.peers || [])
    .map(p => parseNumeric(p.peRatio))
    .filter(v => typeof v === 'number' && v > 0 && v < 200);
  if (postPe && peerPes.length > 0) {
    const avgPeerPe = peerPes.reduce((a, b) => a + b, 0) / peerPes.length;
    if (postPe < avgPeerPe * 0.85) {
      greenFlags.push(`Attractively priced at ${postPe.toFixed(1)}x Post-IPO P/E vs ${avgPeerPe.toFixed(1)}x sector peer avg.`);
    } else if (postPe > avgPeerPe * 1.25) {
      watchFlags.push(`Premium valuation at ${postPe.toFixed(1)}x Post-IPO P/E vs ${avgPeerPe.toFixed(1)}x peer avg.`);
    }
  }

  let label = 'Balanced Fundamental Profile';
  let tone = 'neutral';
  if (greenFlags.length >= 3 && watchFlags.length <= 1) {
    label = 'Strong Fundamental Profile';
    tone = 'positive';
  } else if (watchFlags.length >= 3 && greenFlags.length <= 1) {
    label = 'Caution: Multiple Watch Flags';
    tone = 'caution';
  }

  return { label, tone, greenFlags, watchFlags };
}

/**
 * Parses Chittorgarh detail page HTML into curated high-signal JSON.
 */
function parseChittorgarhHtml(html, dirEntry = {}) {
  const $ = cheerio.load(html);

  // 1. Key Hero Stats (.ipo-stats .ipo-stat)
  const stats = {};
  $('.ipo-stats .ipo-stat').each((_, el) => {
    const label = cleanText($(el).find('.ipo-stat__label').text());
    const value = cleanText($(el).find('.ipo-stat__value').text());
    const sub = cleanText($(el).find('.ipo-stat__sub').text());
    if (label) {
      stats[label] = { value, sub };
    }
  });

  // 2. Semantic Issue & Structure Facts (.ipo-facts__groups .ipo-fact)
  const facts = {};
  $('.ipo-facts__groups .ipo-fact').each((_, el) => {
    const dt = cleanText($(el).find('dt').text());
    const dd = cleanText($(el).find('dd').text());
    if (dt && dd) {
      facts[dt] = dd;
    }
  });

  const priceBand = stats['Price Band']?.value || null;
  const marketCapUpper = stats['Market Cap']?.value || null;
  const issueSizeSub = stats['Issue Size']?.sub || null;
  const faceValue = facts['Face Value'] || null;
  const saleType = facts['Sale Type'] || null;
  const issueType = facts['Issue Type'] || null;
  const listingAt = facts['Listing At'] || dirEntry.listingAt || null;
  const preIssueShares = facts['Share Holding Pre Issue'] || null;
  const postIssueShares = facts['Share Holding Post Issue'] || null;

  // Detect reporting basis & audit cues from financial section caption/text
  const finSectionText = cleanText($('#ipofinancial').text());
  let reportingBasis = 'Unknown';
  if (/consolidated/i.test(finSectionText)) reportingBasis = 'Consolidated';
  else if (/standalone/i.test(finSectionText)) reportingBasis = 'Standalone';
  const auditStatus = /restated/i.test(finSectionText) ? 'Restated_Audited' : 'Unknown';

  // Extract Anchor Investors summary text if disclosed on page
  const anchorContainer = $('#anchorReadText').closest('div').parent();
  const anchorTextRaw = cleanText(anchorContainer.text());
  const anchorSummary = (anchorTextRaw && /anchor/i.test(anchorTextRaw) && anchorTextRaw.length > 20)
    ? sanitizeUntrustedText(anchorTextRaw.replace(/Read More|Read Less/gi, ''), 600)
    : null;

  // Market maker & Fresh / OFS extraction
  let marketMaker = null;
  for (const [k, v] of Object.entries(facts)) {
    if (/reserved for\s*market maker/i.test(k) && !/ex market maker/i.test(k)) {
      marketMaker = v;
      break;
    }
  }

  const freshRaw = Object.entries(facts).find(([k]) => /fresh issue/i.test(k))?.[1] || null;
  const ofsRaw = Object.entries(facts).find(([k]) => /offer for sale/i.test(k))?.[1] || null;

  let freshPct = dirEntry.freshPct;
  let ofsPct = dirEntry.ofsPct;
  if (freshPct == null && saleType) {
    if (/fresh capital only/i.test(saleType)) {
      freshPct = 100;
      ofsPct = 0;
    } else if (/offer for sale only/i.test(saleType)) {
      freshPct = 0;
      ofsPct = 100;
    }
  }
  const totalCr = dirEntry.totalCr || parseNumeric(stats['Issue Size']?.value);
  let freshCr = dirEntry.freshCr;
  let ofsCr = dirEntry.ofsCr;
  if (freshPct == null && totalCr && (freshCr || ofsCr)) {
    freshPct = freshCr ? Math.round((freshCr / totalCr) * 1000) / 10 : 0;
    ofsPct = ofsCr ? Math.round((ofsCr / totalCr) * 1000) / 10 : 0;
  }

  // 3. About & Competitive Strengths (#about-company-section)
  const aboutParagraphs = [];
  $('#about-company-section > p, #about-company-section div > p').each((_, p) => {
    const txt = cleanText($(p).text());
    if (
      txt.length > 45 &&
      !/^Updated on/i.test(txt) &&
      !/^Company Promoters:/i.test(txt)
    ) {
      aboutParagraphs.push(txt);
    }
  });
  // Keep top 3 concise paragraphs so takeover history / capacity context stays intact
  const summary = aboutParagraphs.slice(0, 3);

  const strengths = [];
  $('#about-company-section ul li').each((_, li) => {
    const txt = cleanText($(li).text());
    if (txt) strengths.push(txt);
  });

  const promoterText = cleanText($('p:contains("Company Promoters")').first().text())
    .replace(/^Company Promoters:\s*/i, '')
    .trim() || null;

  // 4. Parse all structured tables cleanly
  let financials = null;
  let kpis = null;
  let valuation = null;
  let shareholding = null;
  let objectsOfIssue = [];
  let reservations = [];
  let lotSizeTable = [];
  let liveSubscriptionTable = [];
  let totalApplications = null;
  let peers = [];
  let recommendations = null;

  $('table').each((_, tbl) => {
    const { headers, rows } = parseTable($, tbl);
    if (!headers.length || !rows.length) return;
    const hJoined = headers.join(' | ').toLowerCase();

    // Table A: Financials (Period Ended | ...)
    if (hJoined.includes('period ended')) {
      const periods = headers.slice(1);
      const parsedRows = rows.map(r => ({
        metric: r[0],
        values: r.slice(1),
      }));

      // Identify full FY columns (e.g. "31 Mar 2026", "31 Mar 2025") to compute YoY growth
      const fyIndices = [];
      periods.forEach((p, idx) => {
        if (/31\s*mar/i.test(p)) fyIndices.push({ idx, label: p });
      });

      const revRow = parsedRows.find(r => /total income|revenue/i.test(r.metric));
      const patRow = parsedRows.find(r => /profit after tax/i.test(r.metric));
      const fullYearGrowth = [];
      if (fyIndices.length >= 2) {
        const cur = fyIndices[0];
        const prev = fyIndices[1];
        const revCur = revRow ? parseNumeric(revRow.values[cur.idx]) : null;
        const revPrev = revRow ? parseNumeric(revRow.values[prev.idx]) : null;
        const patCur = patRow ? parseNumeric(patRow.values[cur.idx]) : null;
        const patPrev = patRow ? parseNumeric(patRow.values[prev.idx]) : null;

        fullYearGrowth.push({
          label: `${cur.label} vs ${prev.label}`,
          revenueGrowthPct: (revCur != null && revPrev && revPrev > 0) ? ((revCur - revPrev) / revPrev) * 100 : null,
          patGrowthPct: (patCur != null && patPrev && patPrev > 0) ? ((patCur - patPrev) / patPrev) * 100 : null,
        });
      }

      financials = {
        unit: '₹ Crore',
        periods,
        rows: parsedRows,
        fullYearGrowth,
      };
    }

    // Table B: KPIs
    else if (headers[0]?.toLowerCase() === 'kpi') {
      const periods = headers.slice(1);
      const parsedRows = rows.map(r => ({ metric: r[0], values: r.slice(1) }));
      // Pick the latest full FY value (or column 0 if only 1) for automated highlights
      const fyColIdx = periods.findIndex(p => /mar/i.test(p));
      const useIdx = fyColIdx >= 0 ? fyColIdx : 0;

      const pickVal = (regex) => {
        const row = parsedRows.find(r => regex.test(r.metric));
        return row ? parseNumeric(row.values[useIdx] ?? row.values[0]) : null;
      };

      kpis = {
        periods,
        rows: parsedRows,
        highlights: {
          roe: pickVal(/^roe$/i),
          ronw: pickVal(/^ronw$/i),
          debtToEquity: pickVal(/debt\/equity/i),
          patMargin: pickVal(/pat margin/i),
          ebitdaMargin: pickVal(/ebitda margin/i),
          nav: pickVal(/^nav$/i),
          pb: pickVal(/^p\/b/i),
        },
      };
    }

    // Table C: Valuation Metric (Pre IPO | Post IPO)
    else if (hJoined.includes('valuation metric')) {
      const findRow = (rx) => rows.find(r => rx.test(r[0]));
      const epsRow = findRow(/eps/i);
      const peRow = findRow(/p\/e/i);
      const mcapRow = findRow(/market cap/i);

      valuation = {
        preIpo: {
          eps: epsRow?.[1] || '-',
          pe: peRow?.[1] || '-',
          marketCap: mcapRow?.[1] || '-',
        },
        postIpo: {
          eps: epsRow?.[2] || '-',
          pe: peRow?.[2] || '-',
          marketCap: mcapRow?.[2] || '-',
        },
      };
    }

    // Table D: Shareholding Pattern (Category | Pre IPO | Post IPO)
    else if (headers[0]?.toLowerCase() === 'category' && hJoined.includes('pre ipo') && hJoined.includes('post ipo')) {
      const promoterRow = rows.find(r => /promoter/i.test(r[0]));
      const publicRow = rows.find(r => /public/i.test(r[0]));
      if (promoterRow || publicRow) {
        shareholding = {
          promoterPre: promoterRow?.[1] || '-',
          promoterPost: promoterRow?.[2] || '-',
          publicPre: publicRow?.[1] || '-',
          publicPost: publicRow?.[2] || '-',
        };
      }
    }

    // Table E: Objects of the Issue (# | Issue Objects | Est Amt)
    else if (hJoined.includes('issue objects')) {
      const rawItems = [];
      let totalAmt = 0;
      for (const r of rows) {
        const idxTxt = r[0];
        const objName = r[1];
        const amtNum = parseNumeric(r[2]);
        if (/^total$/i.test(idxTxt) || /^total$/i.test(objName)) {
          if (amtNum) totalAmt = amtNum;
          continue;
        }
        if (objName && !/^general corporate/i.test(objName) || amtNum) {
          rawItems.push({
            index: idxTxt,
            object: objName,
            amountCr: amtNum,
          });
        }
      }
      if (!totalAmt) {
        totalAmt = rawItems.reduce((acc, i) => acc + (i.amountCr || 0), 0);
      }
      objectsOfIssue = rawItems.map(item => ({
        ...item,
        sharePct: (totalAmt > 0 && item.amountCr != null)
          ? Math.round((item.amountCr / totalAmt) * 1000) / 10
          : null,
      }));
    }

    // Table F: Reservations (Investor Category | Shares | % of Net Issue | ...)
    else if (hJoined.includes('investor category')) {
      reservations = rows.map(r => ({
        category: r[0],
        shares: r[1] || '-',
        netIssuePct: r[2] || '-',
        totalIssuePct: r[3] || '-',
      }));
    }

    // Table G: Sector Peers (Company | Issue Type | Issue Size | Issue Price | PE Ratio | Listing Day Close ...)
    else if (hJoined.includes('issue type') && hJoined.includes('pe ratio')) {
      peers = rows.map(r => ({
        company: r[0],
        issueType: r[1] || '-',
        issueSize: r[2] || '-',
        issuePrice: r[3] || '-',
        peRatio: r[4] || '-',
        listingDayClose: r[5] || '-',
        listingGainPct: r[6] || '-',
        ltp: r[7] || '-',
      }));
    }

    // Table H: Recommendations (Review By | Subscribe | May Apply | Neutral | Avoid)
    else if (hJoined.includes('review by') && hJoined.includes('subscribe')) {
      const brokers = rows.find(r => /broker/i.test(r[0]));
      const members = rows.find(r => /member/i.test(r[0]));
      recommendations = {
        brokers: brokers ? {
          subscribe: parseNumeric(brokers[1]) || 0,
          mayApply: parseNumeric(brokers[2]) || 0,
          neutral: parseNumeric(brokers[3]) || 0,
          avoid: parseNumeric(brokers[4]) || 0,
        } : null,
        members: members ? {
          subscribe: parseNumeric(members[1]) || 0,
          mayApply: parseNumeric(members[2]) || 0,
          neutral: parseNumeric(members[3]) || 0,
          avoid: parseNumeric(members[4]) || 0,
        } : null,
      };
    }

    // Table I: Live Subscription Breakdown with Total Applications
    else if (hJoined.includes('subscription (x)') && hJoined.includes('shares bid for')) {
      liveSubscriptionTable = rows.map(r => {
        if (/^total$/i.test(r[0])) {
          totalApplications = r[4] || null;
        }
        return {
          category: r[0],
          subscriptionX: r[1] || '-',
          sharesOffered: r[2] || '-',
          sharesBidFor: r[3] || '-',
          totalApplications: r[4] || '-',
        };
      });
    }

    // Table J: IPO Lot Size Breakdown (Application | Lots | Shares | Amount)
    else if (hJoined.includes('application') && hJoined.includes('lots') && hJoined.includes('shares')) {
      lotSizeTable = rows.map(r => ({
        application: r[0],
        lots: r[1] || '-',
        shares: r[2] || '-',
        amount: r[3] || '-',
      }));
    }
  });

  // 5. Registrar & Lead Manager extraction
  let registrar = null;
  $('h2, h3').each((_, h) => {
    const ht = cleanText($(h).text());
    if (/^IPO Registrar$/i.test(ht)) {
      const box = $(h).parent();
      const nameLink = box.find('a[href*="ipo-registrar"]').first();
      const siteLink = box.find('a:contains("Visit Website")').first();
      const spacedText = cleanText((box.html() || '').replace(/<[^>]+>/g, ' '));
      const mailtoHref = box.find('a[href^="mailto:"]').first().attr('href');
      const emailMatch = mailtoHref
        ? mailtoHref.replace(/^mailto:/i, '').trim()
        : (spacedText.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/)?.[0] || null);
      registrar = {
        name: cleanText(nameLink.text()) || null,
        website: siteLink.attr('href') || null,
        email: emailMatch || null,
      };
    }
  });

  const leadManagers = [];
  $('h2, h3').each((_, h) => {
    const ht = cleanText($(h).text());
    if (/^IPO Lead Manager/i.test(ht)) {
      $(h).parent().find('a[href*="ipo-lead-manager-review"]').each((_, a) => {
        const lm = cleanText($(a).text());
        if (lm && !leadManagers.includes(lm)) leadManagers.push(lm);
      });
    }
  });
  if (leadManagers.length === 0 && dirEntry.leadManager) {
    leadManagers.push(dirEntry.leadManager);
  }

  const parsed = {
    sourceUrl: dirEntry.url || null,
    logoUrl: dirEntry.logoUrl || null,
    issueDetails: {
      priceBand,
      marketCapUpper,
      issueSizeSub,
      faceValue,
      saleType,
      issueType,
      listingAt,
      preIssueShares,
      postIssueShares,
      marketMaker,
      freshRaw,
      ofsRaw,
      reportingBasis,
      auditStatus,
      anchorSummary,
    },
    structure: {
      totalCr,
      freshCr,
      freshPct,
      ofsCr,
      ofsPct,
    },
    about: {
      summary,
      strengths,
      promoters: promoterText,
    },
    financials,
    kpis,
    valuation,
    shareholding,
    objectsOfIssue,
    reservations,
    lotSizeTable,
    liveSubscriptionTable,
    totalApplications,
    peers,
    recommendations,
    registrar,
    leadManagers,
  };

  parsed.verdict = evaluateFundamentalVerdict(parsed);
  return parsed;
}

/**
 * Main public API: Lazy-fetch curated IPO fundamental details with 20m memory + 7d MongoDB cache.
 */
async function fetchIpoFundamentals(companyName, options = {}) {
  const force = Boolean(options.force);
  if (!companyName || typeof companyName !== 'string') {
    return { success: false, fundamentals: null, reason: 'missing_name' };
  }

  const canonicalKey = getCanonicalIpoKey(companyName);

  // 1. Check In-Memory Cache
  if (!force && _fundamentalsMemCache.has(canonicalKey)) {
    const mem = _fundamentalsMemCache.get(canonicalKey);
    if (Date.now() < mem.expiresAt) {
      return {
        success: true,
        cached: true,
        stale: false,
        sourceUrl: mem.data.sourceUrl,
        fundamentals: mem.data,
      };
    }
  }

  // 2. Check MongoDB Snapshot Cache (unless force or very fresh active bid update needed)
  let dbDoc = null;
  try {
    const db = await getDb();
    dbDoc = await db.collection('ipo_fundamentals').findOne({ _id: canonicalKey });
    const isFreshInDb = dbDoc && dbDoc.updatedAt && (Date.now() - new Date(dbDoc.updatedAt).getTime() < FUNDAMENTALS_DB_TTL_MS);
    // For active/closing IPOs, refresh live apps/subs every 20m from upstream; for closed/upcoming, 7d DB cache is great
    const isActiveIssue = ['CT', 'OPEN'].includes(String(options.status || '').toUpperCase());
    const activeAgeOk = dbDoc && dbDoc.updatedAt && (Date.now() - new Date(dbDoc.updatedAt).getTime() < FUNDAMENTALS_MEM_TTL_MS);

    if (!force && dbDoc?.fundamentals && ((isActiveIssue && activeAgeOk) || (!isActiveIssue && isFreshInDb))) {
      _fundamentalsMemCache.set(canonicalKey, {
        data: dbDoc.fundamentals,
        expiresAt: Date.now() + FUNDAMENTALS_MEM_TTL_MS,
      });
      return {
        success: true,
        cached: true,
        stale: false,
        sourceUrl: dbDoc.fundamentals.sourceUrl,
        fundamentals: dbDoc.fundamentals,
      };
    }
  } catch (err) {
    console.warn('[ChittorgarhScraper] MongoDB read warning:', err.message);
  }

  // 3. Resolve Chittorgarh URL from Report 82 directory
  try {
    const dirEntry = await findChittorgarhEntry(companyName);
    if (!dirEntry || !dirEntry.url) {
      // Return DB snapshot if available even if directory didn't have it
      if (dbDoc?.fundamentals) {
        return { success: true, cached: true, stale: true, sourceUrl: dbDoc.fundamentals.sourceUrl, fundamentals: dbDoc.fundamentals };
      }
      return { success: false, fundamentals: null, reason: 'not_found_in_directory' };
    }

    const htmlRes = await axios.get(dirEntry.url, {
      headers: BROWSER_HEADERS,
      timeout: 12000,
      validateStatus: (s) => s === 200,
    });

    const fundamentals = parseChittorgarhHtml(htmlRes.data, dirEntry);
    fundamentals.fetchedAt = new Date().toISOString();

    _fundamentalsMemCache.set(canonicalKey, {
      data: fundamentals,
      expiresAt: Date.now() + FUNDAMENTALS_MEM_TTL_MS,
    });

    // Persist asynchronously in MongoDB Atlas
    (async () => {
      try {
        const db = await getDb();
        await db.collection('ipo_fundamentals').updateOne(
          { _id: canonicalKey },
          {
            $set: {
              companyName,
              canonicalKey,
              sourceUrl: dirEntry.url,
              fundamentals,
              updatedAt: new Date(),
            },
          },
          { upsert: true }
        );
      } catch {}
    })();

    return {
      success: true,
      cached: false,
      stale: false,
      sourceUrl: dirEntry.url,
      fundamentals,
    };
  } catch (err) {
    console.warn(`[ChittorgarhScraper] Live fetch failed for "${companyName}":`, err.message);
    if (dbDoc?.fundamentals) {
      return {
        success: true,
        cached: true,
        stale: true,
        sourceUrl: dbDoc.fundamentals.sourceUrl,
        fundamentals: dbDoc.fundamentals,
      };
    }
    return { success: false, fundamentals: null, reason: err.message };
  }
}

function clearChittorgarhCaches() {
  _directoryCache = null;
  _fundamentalsMemCache.clear();
}

module.exports = {
  getChittorgarhDirectory,
  findChittorgarhEntry,
  parseChittorgarhHtml,
  evaluateFundamentalVerdict,
  fetchIpoFundamentals,
  sanitizeUntrustedText,
  clearChittorgarhCaches,
};
