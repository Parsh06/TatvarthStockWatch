'use strict';

const cheerio = require('cheerio');
const { getDb } = require('./mongoClient');
const { requestWithProfiles, normalizeCellValue } = require('./ofsScraper');

/**
 * Corporate Actions / Bids Scraper
 * Unified, quota-conscious scraper powering:
 *   - BuyBack (https://www.ipoguru.in/buyback)
 *   - Rights Issue (https://www.ipoguru.in/rights-issue)
 *   - Bonus Issues (https://www.ipoguru.in/bonus-issue)
 *   - Stock Splits (https://www.ipoguru.in/stock-split)
 *   - NCD Issues (https://www.ipoguru.in/ncd)
 *   - Open Offers (https://www.ipoguru.in/open-offer)
 *
 * Quota Guarantees:
 *   - Lazy evaluation only on user selection (0 background cron polls).
 *   - In-memory TTL caching + in-flight request coalescing.
 *   - Diff/interval-throttled MongoDB snapshots (`bids_snapshots`, `bids_details`).
 *   - Zero Upstash Redis commands.
 */

const CATEGORY_CONFIG = {
  buyback: {
    id: 'buyback',
    label: 'BuyBack',
    listUrl: 'https://www.ipoguru.in/buyback',
    detailBaseUrl: 'https://www.ipoguru.in/buyback',
    slugMarker: '/buyback/',
  },
  'rights-issue': {
    id: 'rights-issue',
    label: 'Rights Issue',
    listUrl: 'https://www.ipoguru.in/rights-issue',
    detailBaseUrl: 'https://www.ipoguru.in/rights-issue',
    slugMarker: '/rights-issue/',
  },
  'bonus-issues': {
    id: 'bonus-issues',
    label: 'Bonus Issues',
    listUrl: 'https://www.ipoguru.in/bonus-issue',
    detailBaseUrl: 'https://www.ipoguru.in/bonus-issue',
    slugMarker: '/bonus-issue/',
  },
  'stock-splits': {
    id: 'stock-splits',
    label: 'Stock Splits',
    listUrl: 'https://www.ipoguru.in/stock-split',
    detailBaseUrl: 'https://www.ipoguru.in/stock-split',
    slugMarker: '/stock-split/',
  },
  'ncd-issues': {
    id: 'ncd-issues',
    label: 'NCD Issues',
    listUrl: 'https://www.ipoguru.in/ncd',
    detailBaseUrl: 'https://www.ipoguru.in/ncd',
    slugMarker: '/ncd/',
  },
  'open-offers': {
    id: 'open-offers',
    label: 'Open Offers',
    listUrl: 'https://www.ipoguru.in/open-offer',
    detailBaseUrl: 'https://www.ipoguru.in/open-offer',
    slugMarker: '/open-offer/',
  },
};

const CATEGORY_ALIASES = {
  'bonus-issue': 'bonus-issues',
  'stock-split': 'stock-splits',
  ncd: 'ncd-issues',
  'open-offer': 'open-offers',
};

const LIST_TTL_MS = 5 * 60 * 1000;
const DETAIL_TTL_MS = 10 * 60 * 1000;
const MONGO_SAVE_THROTTLE_MS = 10 * 60 * 1000;

const _listCache = new Map(); // catId -> { data, fetchedAt, lastDbWriteAt, fingerprint }
const _detailCache = new Map(); // `${catId}:${slug}` -> { data, fetchedAt, lastDbWriteAt }
const _inFlightList = new Map();
const _inFlightDetail = new Map();

function resolveCategoryConfig(rawCategory) {
  const key = String(rawCategory || '').toLowerCase().trim();
  const normalized = CATEGORY_ALIASES[key] || key;
  return CATEGORY_CONFIG[normalized] || null;
}

function cleanSpacedText($, $el) {
  const html = $el.html();
  if (!html) return $el.text().replace(/\s+/g, ' ').trim();
  const spaced = html
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/?(?:div|span|p|b|strong|a|small|li|td|th|time|em|i|h[1-6])\b[^>]*>/gi, (tag) => ` ${tag} `);
  return cheerio
    .load(`<div>${spaced}</div>`)('div')
    .text()
    .replace(/\s+/g, ' ')
    .replace(/\(\s+/g, '(')
    .replace(/\s+\)/g, ')')
    .replace(/\s+,/g, ',')
    .trim();
}

function classifySectionBucket(headingText = '', statusText = '') {
  const headLower = String(headingText || '').toLowerCase();
  const blob = `${headLower} ${statusText}`.toLowerCase();

  if (/open\s+now|live\s+offer|tendering\s+now|open\s*·/.test(blob)) return 'OPEN';
  if (/recent|completed|past|closed|track\s+record|done\s+in|waiting\s+for|ended/.test(blob)) return 'CLOSED';
  if (/upcoming|announced|buy\s+by|closing\s+soon|awaited|planned|filed/.test(blob)) return 'UPCOMING';
  if (/share\s+list\s+\d{4}|split\s+list\s+\d{4}/.test(headLower)) return 'CLOSED';
  return 'CLOSED';
}

function classifyStatusTone(text = '', bucket = 'UPCOMING') {
  const lower = String(text || '').toLowerCase();
  if (/open\s*·|open\s+now|tendering/.test(lower)) return 'emerald';
  if (/waiting|awaited|planned|upcoming|buy\s+by/.test(lower)) return 'amber';
  if (/completed|closed/.test(lower)) return 'neutral';
  if (bucket === 'OPEN') return 'emerald';
  if (bucket === 'CLOSED') return 'neutral';
  return 'amber';
}

function extractSlugFromHref(href = '', slugMarker = '') {
  if (!href || !slugMarker) return '';
  const cleanHref = href.split('#')[0].split('?')[0];
  const idx = cleanHref.indexOf(slugMarker);
  if (idx === -1) return '';
  return cleanHref.slice(idx + slugMarker.length).replace(/\/$/, '').trim();
}

function parseCellContent($, $td) {
  const $clone = $td.clone();
  const logoSrc = $clone.find('.bb-logo img').first().attr('src') || '';
  const href = $clone.find('a[href]').first().attr('href') || '';
  const linkText = $clone.find('a[href]').first().text().replace(/\s+/g, ' ').trim();

  const subParts = $clone
    .find('.bb-sub')
    .map((_, el) => $(el).text().replace(/\s+/g, ' ').trim())
    .get()
    .filter(Boolean);

  const pillText = $clone.find('.ig-pill').not('.bb-mst').first().text().replace(/\s+/g, ' ').trim();
  const buyByText = $clone.find('.bs-buyby').first().text().replace(/\s+/g, ' ').trim();

  $clone.find('.bb-m, .bb-mst, .bb-logo, .bb-sub').remove();
  const primaryRaw = cleanSpacedText($, $clone);
  const primary = normalizeCellValue(linkText || primaryRaw, '—');

  return {
    primary,
    sub: subParts.join(' • '),
    pill: pillText || buyByText || '',
    href,
    logoUrl: logoSrc.startsWith('http') ? logoSrc : (logoSrc ? `https://www.ipoguru.in${logoSrc}` : ''),
  };
}

function resolveCardHeading($, $tbl) {
  const $card = $tbl.closest('.bb-card, section, article, div[class*="rounded"]');
  const heading = $card.find('.bb-head h2, > h2, h2, h3').first().text().replace(/\s+/g, ' ').trim();
  const eyebrow = $card.find('.bb-head .bb-eyebrow').first().text().replace(/\s+/g, ' ').trim();
  return { heading, eyebrow };
}

function isAggregateOnlyTable(headers = []) {
  const blob = headers.join(' ').toLowerCase();
  if (!blob) return false;
  return (
    blob.includes('median top yield') ||
    (blob.includes('option') && blob.includes('shares + cash'))
  );
}

/**
 * Parses any of the 6 ipoguru corporate action / bids category HTML pages into
 * normalized KPI chips, columns metadata, and unified rows.
 */
function parseCategoryListHtml(html, categoryConfig) {
  const $ = cheerio.load(html);
  const pageTitle = $('h1').first().text().replace(/\s+/g, ' ').trim()
    || $('title').text().replace(/\s+/g, ' ').trim();

  const summaryChips = $('.ig-chip')
    .slice(0, 4)
    .map((_, el) => {
      const value = $(el).find('b').first().text().replace(/\s+/g, ' ').trim();
      const label = $(el).find('span').first().text().replace(/\s+/g, ' ').trim();
      return value && label ? { value, label } : null;
    })
    .get()
    .filter(Boolean);

  const leadText = $('.ig-lead p').first().text().replace(/\s+/g, ' ').trim();

  const items = [];
  const seenKeys = new Set();
  let lastHeaders = [];

  $('table').each((_, tbl) => {
    const $tbl = $(tbl);
    const $rows = $tbl.find('tbody tr');
    if ($rows.length === 0) return;

    let headers = $tbl
      .find('thead th')
      .map((__, th) => $(th).text().replace(/\s+/g, ' ').trim())
      .get()
      .filter(Boolean);

    // Continuation tables (e.g. Rights Issue table 3/5) omit <thead>; infer from .bb-m mobile labels or previous matching table
    if (headers.length === 0) {
      const firstRowTds = $rows.first().find('td');
      const inferred = firstRowTds
        .map((__, td) => $(td).find('.bb-m').first().text().replace(/\s+/g, ' ').trim())
        .get();
      if (inferred.some(Boolean)) {
        headers = inferred.map((lbl, idx) => lbl || (idx === 0 ? 'Company' : `Field ${idx + 1}`));
      } else if (lastHeaders.length === firstRowTds.length) {
        headers = [...lastHeaders];
      }
    }

    if (headers.length < 3 || isAggregateOnlyTable(headers)) return;
    lastHeaders = headers;

    const { heading, eyebrow } = resolveCardHeading($, $tbl);
    const sectionLabel = heading || eyebrow || 'All Issues';

    $rows.each((__, tr) => {
      const $tds = $(tr).find('td');
      if ($tds.length < 3) return;

      const parsedCells = $tds.map((idx, td) => {
        const headerName = headers[idx] || $(td).find('.bb-m').first().text().trim() || `Col ${idx + 1}`;
        const cell = parseCellContent($, $(td));
        return {
          key: headerName,
          primary: cell.primary,
          sub: cell.sub,
          pill: cell.pill,
          href: cell.href,
          logoUrl: cell.logoUrl,
        };
      }).get();

      const firstCell = parsedCells[0] || {};
      const detailLinkCell = parsedCells.find((c) => c.href && c.href.includes(categoryConfig.slugMarker));
      const detailUrl = detailLinkCell?.href || firstCell.href || '';
      const slug = extractSlugFromHref(detailUrl, categoryConfig.slugMarker);

      // Skip secondary non-issue rows (e.g. NCD per-series highlight table linking #series duplicates)
      if (detailUrl.includes('#series')) return;

      const title = firstCell.primary;
      if (!title || title === '—') return;

      // Determine explicit status string & bucket
      const statusCell = parsedCells.find((c) => /status/i.test(c.key)) || parsedCells[parsedCells.length - 1];
      const sectionBucket = classifySectionBucket(
        `${eyebrow} ${heading}`,
        `${statusCell?.primary || ''} ${firstCell.pill || ''} ${parsedCells.map((c) => `${c.primary} ${c.sub}`).join(' ')}`
      );

      let statusLabel = '';
      if (statusCell && /status/i.test(statusCell.key) && statusCell.primary !== '—') {
        statusLabel = statusCell.primary;
      } else if (firstCell.pill) {
        statusLabel = firstCell.pill;
      } else if (sectionBucket === 'OPEN') {
        statusLabel = 'Open';
      } else if (sectionBucket === 'CLOSED') {
        statusLabel = 'Completed';
      } else {
        statusLabel = 'Upcoming';
      }

      const statusTone = classifyStatusTone(statusLabel, sectionBucket);
      const uniqueKey = slug || `${title.toLowerCase()}-${parsedCells[1]?.primary || ''}-${parsedCells[3]?.primary || ''}`;
      if (seenKeys.has(uniqueKey)) return;
      seenKeys.add(uniqueKey);

      items.push({
        id: uniqueKey,
        category: categoryConfig.id,
        title,
        subtitle: firstCell.sub || '',
        logoUrl: firstCell.logoUrl || '',
        sectionTitle: sectionLabel,
        sectionBucket,
        statusLabel,
        statusTone,
        slug,
        detailUrl: detailUrl.startsWith('http') ? detailUrl : (detailUrl ? `https://www.ipoguru.in${detailUrl}` : ''),
        columns: headers.slice(1).filter((h) => !/^status$/i.test(h)),
        metrics: parsedCells
          .slice(1)
          .filter((c) => !/^status$/i.test(c.key))
          .map((c) => ({
            label: c.key,
            value: c.primary,
            sub: c.sub || (c.pill && c.pill !== c.primary ? c.pill : ''),
          })),
      });
    });
  });

  return {
    category: categoryConfig.id,
    label: categoryConfig.label,
    sourceUrl: categoryConfig.listUrl,
    pageTitle,
    leadText,
    summaryChips,
    total: items.length,
    data: items,
  };
}

/**
 * Parses an individual issue detail page across any of the 6 Bids categories.
 * Supports both classic `.bb-card` pages (BuyBack/Bonus/Splits/NCD/Open Offer)
 * and modern `.rx-hero` / `#terms` pages (Rights Issues), filtering noisy boilerplate
 * so only high-signal investment data is returned.
 */
function parseCategoryDetailHtml(html, categoryConfig, slug) {
  const $ = cheerio.load(html);
  const title = $('h1').first().text().replace(/\s+/g, ' ').trim()
    || $('title').text().replace(/\s+/g, ' ').trim();

  const isRxLayout = $('.rx-hero').length > 0 || $('.rx-nums').length > 0 || $('#terms').length > 0;

  const tickerMeta = $('.rx-tick').first().text().replace(/\s+/g, ' ').trim() || '';
  const lead = (
    (isRxLayout ? $('.rx-hero .rx-lead').first().text() : '') ||
    $('.ig-lead p').first().text() ||
    $('main p').not('.rx-tick').first().text()
  ).replace(/\s+/g, ' ').trim();

  // Status banner (`.rx-now`)
  let statusBanner = null;
  if ($('.rx-now').length > 0) {
    const headline = $('.rx-now-h').first().text().replace(/\s+/g, ' ').trim();
    const kicker = $('.rx-now-k').first().text().replace(/\s+/g, ' ').trim();
    const note = $('.rx-now-p').first().text().replace(/\s+/g, ' ').trim();
    if (headline) {
      statusBanner = {
        kicker,
        headline,
        note,
        state: $('.rx-now').hasClass('is-open') ? 'OPEN' : ($('.rx-now').hasClass('is-muted') ? 'CLOSED' : 'UPCOMING'),
      };
    }
  }

  // Hero summary KPI chips (`.rx-nums .rx-num` or `.ig-chip`)
  let summaryChips = [];
  if ($('.rx-nums .rx-num').length > 0) {
    summaryChips = $('.rx-nums .rx-num')
      .slice(0, 6)
      .map((_, el) => {
        const $el = $(el);
        const label = $el.find('.rx-num-k').first().text().replace(/\s+/g, ' ').trim();
        const value = $el.find('.rx-num-v').first().text().replace(/\s+/g, ' ').trim();
        const sub = $el.find('.rx-num-s').first().text().replace(/\s+/g, ' ').trim();
        const tone = $el.hasClass('is-good') ? 'good' : ($el.hasClass('is-warn') ? 'warn' : 'neutral');
        return label && value ? { label, value, sub, tone } : null;
      })
      .get()
      .filter(Boolean);
  } else {
    summaryChips = $('.ig-chip')
      .slice(0, 6)
      .map((_, el) => {
        const value = $(el).find('b').first().text().replace(/\s+/g, ' ').trim();
        const label = $(el).find('span').first().text().replace(/\s+/g, ' ').trim();
        return value && label ? { value, label } : null;
      })
      .get()
      .filter(Boolean);
  }

  // 6-step timeline strip (`.dc-tl-step`)
  const timeline = $('.dc-tl-step')
    .slice(0, 8)
    .map((_, el) => {
      const $li = $(el);
      const label = $li.find('.dc-tl-label').text().replace(/\s+/g, ' ').trim();
      const date = $li.find('.dc-tl-date').text().replace(/\s+/g, ' ').trim();
      const year = $li.find('.dc-tl-year').text().replace(/\s+/g, ' ').trim();
      const state = $li.hasClass('is-now') ? 'now' : ($li.hasClass('is-done') ? 'done' : 'future');
      return label && date ? { label, date, year, state } : null;
    })
    .get()
    .filter(Boolean);

  // Rights Issue interactive calculator params (`[data-rx-calc]`)
  let calculator = null;
  const calcRaw = $('[data-rx-calc]').first().attr('data-rx-calc');
  if (calcRaw) {
    try {
      const parsedCalc = JSON.parse(calcRaw);
      if (parsedCalc && Number(parsedCalc.num) > 0 && Number(parsedCalc.den) > 0) {
        calculator = {
          issuePrice: Number(parsedCalc.price) || 0,
          payNow: Number(parsedCalc.payNow ?? parsedCalc.price) || 0,
          ratioNum: Number(parsedCalc.num),
          ratioDen: Number(parsedCalc.den),
          marketPrice: Number(parsedCalc.market) || 0,
          cumPrice: Number(parsedCalc.cum) || 0,
          isExRights: Boolean(parsedCalc.ex),
          rePrice: Number(parsedCalc.rePrice) || 0,
          reEnded: parsedCalc.reEnded || '',
        };
      }
    } catch {
      // Ignore malformed JSON gracefully
    }
  }

  // High-signal insights (`#insights .rx-in`)
  const insights = $('#insights .rx-in')
    .slice(0, 6)
    .map((_, el) => {
      const $el = $(el);
      const heading = $el.find('h3').first().text().replace(/\s+/g, ' ').trim();
      const body = $el.find('p').first().text().replace(/\s+/g, ' ').trim();
      const tone = $el.hasClass('is-warn') ? 'warn' : ($el.hasClass('is-good') ? 'good' : 'info');
      return heading ? { title: heading, summary: body, tone } : null;
    })
    .get()
    .filter(Boolean);

  // Partly-paid call money steps (if applicable)
  const paymentSchedule = $('.rx-pay-step')
    .slice(0, 6)
    .map((_, el) => {
      const $el = $(el);
      const name = $el.find('.rx-pay-name b').first().text().replace(/\s+/g, ' ').trim();
      const badge = $el.find('.rx-pay-badge').first().text().replace(/\s+/g, ' ').trim();
      const amount = $el.find('.rx-pay-amt b').first().text().replace(/\s+/g, ' ').trim();
      const sharesNote = $el.find('.rx-pay-amt span').first().text().replace(/\s+/g, ' ').trim();
      const when = $el.find('.rx-pay-when').first().text().replace(/\s+/g, ' ').trim();
      return name ? { name, badge, amount, sharesNote, when } : null;
    })
    .get()
    .filter(Boolean);

  // Official documents links (`#documents a`) — excluding Cloudflare email protection & internal redirects
  const documents = [];
  $('#documents tr').each((_, tr) => {
    const label = $(tr).find('th').first().text().replace(/\s+/g, ' ').trim();
    const $link = $(tr).find('td a[href]').first();
    const href = $link.attr('href') || '';
    if (label && href && !href.includes('/cdn-cgi/') && /^https?:\/\//i.test(href)) {
      documents.push({ label, url: href });
    }
  });

  const facts = [];
  const seenFactLabels = new Set();
  const tables = [];

  const pushCleanFact = (rawLabel, rawValue) => {
    if (!rawLabel || !rawValue || facts.length >= 24) return;
    const labelLower = rawLabel.toLowerCase();

    // On modern Rights Issue pages, filter out verbose legal paragraphs & masked emails
    if (isRxLayout) {
      if (
        labelLower === 'promoters' ||
        labelLower === 'fractional entitlements' ||
        labelLower === 'application form' ||
        labelLower === 'letter of offer' ||
        labelLower.includes('email')
      ) {
        return;
      }
      // Trim verbose SEBI Reg 86 sentence to concise figure if present
      let conciseVal = rawValue;
      if (labelLower === 'minimum subscription') {
        const pctMatch = conciseVal.match(/(\d+(?:\.\d+)?%)\s+of\s+the\s+Issue\s+Size/i);
        if (pctMatch) {
          conciseVal = `${pctMatch[1]} of Issue Size (SEBI ICDR Reg. 86)`;
        }
      }
      if (conciseVal.length > 220) {
        conciseVal = `${conciseVal.slice(0, 217).trim()}...`;
      }
      if (seenFactLabels.has(labelLower)) return;
      seenFactLabels.add(labelLower);
      facts.push({ label: rawLabel, value: conciseVal });
      return;
    }

    if (seenFactLabels.has(labelLower)) return;
    seenFactLabels.add(labelLower);
    facts.push({ label: rawLabel, value: rawValue });
  };

  // On Rights Issue layout, prioritize structured `#terms` specification tables over `#dates` long prose
  const $factTables = isRxLayout && $('#terms table').length > 0
    ? $('#terms table')
    : $('table').filter((_, tbl) => $(tbl).closest('#dates, #documents, #more, #faq').length === 0);

  $factTables.each((_, tbl) => {
    const $tbl = $(tbl);
    const headers = $tbl.find('thead th').map((__, th) => $(th).text().replace(/\s+/g, ' ').trim()).get();
    const $rows = $tbl.find('tbody tr');
    if ($rows.length === 0) return;

    const firstRowCells = $rows.first().find('td, th').length;
    if (headers.length === 0 && firstRowCells === 2) {
      $rows.each((__, tr) => {
        const $pair = $(tr).find('td, th');
        const label = cleanSpacedText($, $pair.eq(0));
        const value = cleanSpacedText($, $pair.eq(1));
        pushCleanFact(label, value);
      });
    }
  });

  // Extract tabular schedules (daily subscription, annual/quarterly financials, issue objects, NCD series, etc.)
  $('table').each((_, tbl) => {
    const $tbl = $(tbl);
    if ($tbl.closest('#calculator, #more, #faq').length > 0) return;

    const headers = $tbl
      .find('thead th')
      .map((__, th) => $(th).text().replace(/\s+/g, ' ').trim())
      .get();

    const $rows = $tbl.find('tbody tr');
    if ($rows.length === 0 || headers.length < 2) return;

    const { heading, eyebrow } = resolveCardHeading($, $tbl);
    let tableTitle = heading || eyebrow || 'Breakdown';

    // Disambiguate Annual vs Quarterly Financials tables in Rights Issue `#company` section
    if ($tbl.closest('#company').length > 0) {
      const firstHeader = (headers[0] || '').toLowerCase();
      if (firstHeader === 'year') {
        tableTitle = 'Financial Performance (Annual, ₹ Cr)';
      } else if (firstHeader === 'quarter') {
        tableTitle = 'Recent Quarterly Results (₹ Cr)';
      }
    } else if ($tbl.closest('#subscription').length > 0) {
      tableTitle = 'Daily BSE ASBA Subscription';
    } else if ($tbl.closest('#objects').length > 0) {
      tableTitle = 'Objects of the Issue';
    }

    const parsedRows = [];
    $rows.slice(0, 40).each((__, tr) => {
      const rowVals = $(tr).find('td, th').map((___, td) => {
        const cell = parseCellContent($, $(td));
        return cell.sub ? `${cell.primary} (${cell.sub})` : cell.primary;
      }).get();
      if (rowVals.length > 0 && rowVals.some((v) => v && v !== '—')) {
        parsedRows.push(rowVals);
      }
    });

    if (parsedRows.length > 0 && tables.length < 6) {
      tables.push({
        title: tableTitle,
        headers: headers.map((h, i) => h || `Column ${i + 1}`),
        rows: parsedRows,
      });
    }
  });

  // Also grab .bb-fact cards if present
  if (facts.length === 0) {
    $('.bb-fact').each((_, el) => {
      const label = cleanSpacedText($, $(el).find('span').first());
      const value = cleanSpacedText($, $(el).find('b').first());
      pushCleanFact(label, value);
    });
  }

  return {
    category: categoryConfig.id,
    slug,
    title,
    tickerMeta,
    lead,
    sourceUrl: `${categoryConfig.detailBaseUrl}/${slug}`,
    scrapedAt: new Date().toISOString(),
    stale: false,
    statusBanner,
    summaryChips,
    timeline,
    calculator,
    paymentSchedule,
    insights,
    documents,
    facts,
    tables,
  };
}

async function fetchBidCategoryList(categoryId, options = {}) {
  const config = resolveCategoryConfig(categoryId);
  if (!config) {
    throw new Error(`Unsupported bids category: ${categoryId}`);
  }

  const { forceRefresh = false } = options;
  const now = Date.now();
  const cached = _listCache.get(config.id);

  if (!forceRefresh && cached && (now - cached.fetchedAt) < LIST_TTL_MS) {
    return cached.data;
  }

  if (!forceRefresh && _inFlightList.has(config.id)) {
    return _inFlightList.get(config.id);
  }

  const promise = (async () => {
    try {
      const res = await requestWithProfiles(config.listUrl, 10000);
      const parsed = parseCategoryListHtml(res.data, config);
      const payload = {
        ...parsed,
        scrapedAt: new Date().toISOString(),
        stale: false,
        consecutiveFailures: 0,
      };

      const fingerprint = `${payload.total}|${payload.data[0]?.id || ''}|${payload.data[0]?.statusLabel || ''}`;
      const shouldWriteDb = !cached
        || cached.fingerprint !== fingerprint
        || (now - (cached.lastDbWriteAt || 0)) >= MONGO_SAVE_THROTTLE_MS;

      _listCache.set(config.id, {
        data: payload,
        fetchedAt: now,
        lastDbWriteAt: shouldWriteDb ? now : (cached?.lastDbWriteAt || 0),
        fingerprint,
      });

      if (shouldWriteDb && payload.total > 0) {
        getDb()
          .then((db) =>
            db.collection('bids_snapshots').updateOne(
              { _id: config.id },
              { $set: { ...payload, _id: config.id, updatedAt: new Date() } },
              { upsert: true }
            )
          )
          .catch(() => {});
      }

      return payload;
    } catch (err) {
      console.error(`[Bids Scraper Error for ${config.id}]`, err.message);
      if (cached?.data) {
        const stalePayload = {
          ...cached.data,
          stale: true,
          consecutiveFailures: (cached.data.consecutiveFailures || 0) + 1,
          lastError: err.message,
        };
        _listCache.set(config.id, { ...cached, data: stalePayload });
        return stalePayload;
      }

      try {
        const db = await getDb();
        const snap = await db.collection('bids_snapshots').findOne({ _id: config.id });
        if (snap && Array.isArray(snap.data)) {
          delete snap._id;
          const recovered = { ...snap, stale: true, consecutiveFailures: 1, lastError: err.message };
          _listCache.set(config.id, { data: recovered, fetchedAt: Date.now(), lastDbWriteAt: Date.now() });
          return recovered;
        }
      } catch {}

      return {
        category: config.id,
        label: config.label,
        sourceUrl: config.listUrl,
        pageTitle: config.label,
        leadText: '',
        summaryChips: [],
        scrapedAt: new Date().toISOString(),
        total: 0,
        stale: true,
        consecutiveFailures: 1,
        error: err.message,
        data: [],
      };
    }
  })().finally(() => {
    _inFlightList.delete(config.id);
  });

  _inFlightList.set(config.id, promise);
  return promise;
}

async function fetchBidCategoryDetail(categoryId, slug, options = {}) {
  const config = resolveCategoryConfig(categoryId);
  if (!config) throw new Error(`Unsupported bids category: ${categoryId}`);

  const cleanSlug = String(slug || '').trim().toLowerCase();
  if (!cleanSlug || !/^[a-z0-9-]+$/.test(cleanSlug)) {
    throw new Error('Invalid issue slug');
  }

  const { forceRefresh = false } = options;
  const cacheKey = `${config.id}:${cleanSlug}`;
  const now = Date.now();
  const cached = _detailCache.get(cacheKey);

  if (!forceRefresh && cached && (now - cached.fetchedAt) < DETAIL_TTL_MS) {
    return cached.data;
  }

  if (!forceRefresh && _inFlightDetail.has(cacheKey)) {
    return _inFlightDetail.get(cacheKey);
  }

  const promise = (async () => {
    try {
      const res = await requestWithProfiles(`${config.detailBaseUrl}/${cleanSlug}`, 10000);
      const detailPayload = parseCategoryDetailHtml(res.data, config, cleanSlug);
      const shouldWriteDb = !cached || (now - (cached.lastDbWriteAt || 0)) >= MONGO_SAVE_THROTTLE_MS;

      _detailCache.set(cacheKey, {
        data: detailPayload,
        fetchedAt: now,
        lastDbWriteAt: shouldWriteDb ? now : (cached?.lastDbWriteAt || 0),
      });

      if (shouldWriteDb) {
        getDb()
          .then((db) =>
            db.collection('bids_details').updateOne(
              { _id: cacheKey },
              { $set: { ...detailPayload, _id: cacheKey, savedAt: new Date() } },
              { upsert: true }
            )
          )
          .catch(() => {});
      }

      return detailPayload;
    } catch (err) {
      console.error(`[Bids Detail Error for ${cacheKey}]`, err.message);
      if (cached?.data) return { ...cached.data, stale: true };

      try {
        const db = await getDb();
        const stored = await db.collection('bids_details').findOne({ _id: cacheKey });
        if (stored) {
          delete stored._id;
          const recovered = { ...stored, stale: true };
          _detailCache.set(cacheKey, { data: recovered, fetchedAt: now, lastDbWriteAt: now });
          return recovered;
        }
      } catch {}

      return {
        category: config.id,
        slug: cleanSlug,
        title: cleanSlug.replace(/-/g, ' '),
        lead: '',
        sourceUrl: `${config.detailBaseUrl}/${cleanSlug}`,
        scrapedAt: new Date().toISOString(),
        stale: true,
        summaryChips: [],
        facts: [],
        tables: [],
        error: err.message,
      };
    }
  })().finally(() => {
    _inFlightDetail.delete(cacheKey);
  });

  _inFlightDetail.set(cacheKey, promise);
  return promise;
}

module.exports = {
  CATEGORY_CONFIG,
  resolveCategoryConfig,
  parseCategoryListHtml,
  parseCategoryDetailHtml,
  fetchBidCategoryList,
  fetchBidCategoryDetail,
};
