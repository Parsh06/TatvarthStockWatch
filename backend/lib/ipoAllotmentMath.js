'use strict';

/**
 * ipoAllotmentMath.js
 *
 * Core mathematical engine for SEBI IPO Lot Applications, Allotment Odds,
 * Family PAN Binomial Probability, and Strategic Advisory.
 */

/**
 * Calculates SEBI standard IPO application bidding lots, shares, and amounts
 * for Retail (Min/Max), Small HNI (Min/Max), and Big HNI (Min).
 *
 * @param {number|string} lotSize - IPO minimum bidding lot size (e.g. 182, "1,500")
 * @param {number|string} issuePrice - Issue cut-off price (e.g. 82, "₹67.00")
 * @returns {Array<Object>|null} List of 5 standardized application tiers or null if invalid inputs
 */
function computeLotApplications(lotSize, issuePrice) {
  if (lotSize === null || lotSize === undefined || issuePrice === null || issuePrice === undefined) {
    return null;
  }
  if (typeof lotSize === 'number' && lotSize <= 0) return null;
  if (typeof issuePrice === 'number' && issuePrice <= 0) return null;

  const rawLotStr = String(lotSize).trim();
  const rawPriceStr = String(issuePrice).trim();
  if (rawLotStr.startsWith('-') || rawPriceStr.startsWith('-')) return null;

  const cleanLotStr = rawLotStr.replace(/[^0-9]/g, '');
  const cleanPriceStr = rawPriceStr.replace(/[^0-9.]/g, '');

  const lot = parseInt(cleanLotStr, 10);
  const price = parseFloat(cleanPriceStr);

  if (isNaN(lot) || lot <= 0 || isNaN(price) || price <= 0) return null;

  const costPerLot = Math.round(lot * price);
  if (costPerLot <= 0) return null;

  // Retail: Max amount <= 2,00,000 (₹2 Lakhs)
  const retailMinLots = 1;
  const retailMaxLots = Math.max(1, Math.floor(200000 / costPerLot));

  // Small HNI (sHNI): > 2,00,000 and <= 10,00,000 (₹2L – ₹10L)
  const sHniMinLots = retailMaxLots + 1;
  const sHniMaxLots = Math.max(sHniMinLots, Math.floor(1000000 / costPerLot));

  // Big HNI (bHNI): strictly > 10,00,000 (> ₹10 Lakhs)
  const bHniMinLots = sHniMaxLots + 1;

  return [
    {
      category: 'Retail (Min)',
      type: 'retail',
      lots: retailMinLots,
      shares: retailMinLots * lot,
      amount: retailMinLots * costPerLot,
      badge: 'Min Bid',
      badgeClass: 'text-emerald-500 bg-emerald-500/10 border-emerald-500/20',
      tag: '≤ ₹2 Lakhs'
    },
    {
      category: 'Retail (Max)',
      type: 'retail',
      lots: retailMaxLots,
      shares: retailMaxLots * lot,
      amount: retailMaxLots * costPerLot,
      badge: 'Max Retail',
      badgeClass: 'text-emerald-500 bg-emerald-500/10 border-emerald-500/20',
      tag: '≤ ₹2 Lakhs'
    },
    {
      category: 'S-HNI (Min)',
      type: 'shni',
      lots: sHniMinLots,
      shares: sHniMinLots * lot,
      amount: sHniMinLots * costPerLot,
      badge: 'Small HNI Min',
      badgeClass: 'text-amber-500 bg-amber-500/10 border-amber-500/20',
      tag: '₹2L – ₹10L'
    },
    {
      category: 'S-HNI (Max)',
      type: 'shni',
      lots: sHniMaxLots,
      shares: sHniMaxLots * lot,
      amount: sHniMaxLots * costPerLot,
      badge: 'Small HNI Max',
      badgeClass: 'text-amber-500 bg-amber-500/10 border-amber-500/20',
      tag: '₹2L – ₹10L'
    },
    {
      category: 'B-HNI (Min)',
      type: 'bhni',
      lots: bHniMinLots,
      shares: bHniMinLots * lot,
      amount: bHniMinLots * costPerLot,
      badge: 'Big HNI Min',
      badgeClass: 'text-blue-500 bg-blue-500/10 border-blue-500/20',
      tag: '> ₹10 Lakhs'
    }
  ];
}

/**
 * Parses raw subscription string or number into a valid positive float.
 * Handles strings like "28.68x", " 10.5 ", "-", "NA", null, undefined.
 */
function parseSubscriptionValue(val) {
  if (val === null || val === undefined || val === '' || val === '-' || val === 'NA' || val === 'N/A') {
    return 0;
  }
  if (typeof val === 'number') {
    return val <= 0 || isNaN(val) ? 0 : val;
  }
  const str = String(val).trim();
  if (str.startsWith('-')) return 0;
  const clean = str.replace(/[^0-9.]/g, '');
  const n = parseFloat(clean);
  return isNaN(n) || n < 0 ? 0 : n;
}

/**
 * Strict subscription parser that NEVER converts missing / '-' / null / unavailable into 0.
 * Zero (0) is ONLY returned when the upstream string explicitly represents numeric 0 (e.g. "0", "0.00x").
 */
function parseSubscriptionValueStrict(val) {
  if (val === null || val === undefined) return null;
  if (typeof val === 'number') return Number.isFinite(val) && val >= 0 ? val : null;
  const str = String(val).trim();
  if (!str || str === '-' || str === '—' || /^n\/?a$/i.test(str) || str.startsWith('--')) return null;
  const clean = str.replace(/[xX,\s]/g, '');
  if (!clean || !/^\d+(?:\.\d+)?$/.test(clean)) return null;
  const n = parseFloat(clean);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/**
 * Computes exact SEBI allotment probability and odds across Retail, Small HNI, and Big HNI.
 * Supports both Share-Basis subscription demand and SEBI Application (Form/PAN) Basis lottery odds.
 *
 * @param {Object} subObj - Object containing { retail, shni, bhni, nii, total }
 * @param {string} segment - "MAINBOARD" or "SME"
 * @param {number} familyPans - Number of distinct family PAN cards (1 to 25)
 * @param {number} minInvestment - Approximate minimum lot cost in INR
 * @param {number|string} lotSize - IPO minimum bidding lot size (e.g. 182)
 * @param {number|string} issuePrice - Issue cut-off price (e.g. 82)
 * @returns {Object} Comprehensive odds, probabilities, badges, and strategic advisory recommendations
 */
function computeAllotmentOdds(subObj, segment = 'MAINBOARD', familyPans = 1, minInvestment = 15000, lotSize = 0, issuePrice = 0) {
  const pansCount = Math.max(1, parseInt(familyPans, 10) || 1);
  const isSme = String(segment || '').toUpperCase().includes('SME');

  const subRetail = parseSubscriptionValue(subObj?.retail);
  const subShni   = parseSubscriptionValue(subObj?.shni);
  const subBhni   = parseSubscriptionValue(subObj?.bhni);
  const subNii    = parseSubscriptionValue(subObj?.nii);
  const subTotal  = parseSubscriptionValue(subObj?.total);

  // If specific HNI tiers are not yet segregated, derive from Total NII or Total
  const effectiveRetail = subRetail > 0 ? subRetail : (subTotal > 0 ? subTotal * 0.75 : 0);
  const effectiveShni   = subShni > 0 ? subShni : (subNii > 0 ? subNii * 0.85 : (subTotal > 0 ? subTotal * 1.5 : 0));
  const effectiveBhni   = subBhni > 0 ? subBhni : (subNii > 0 ? subNii * 1.15 : (subTotal > 0 ? subTotal * 2.0 : 0));

  // Determine lot applications to compute exact bHNI lottery leverage ratio
  let bHniLeverage = 5.0; // Standard mainboard default (₹10L / ₹2L = 5.0)
  let retailBidIntensity = isSme ? 1.0 : 1.26; // Multi-lot bidding intensity factor in mainboard retail
  let shniBidIntensity = isSme ? 1.0 : 1.04;   // Slight multi-lot bidding intensity factor in mainboard sHNI

  const cleanLot = parseInt(String(lotSize || '').replace(/[^0-9]/g, ''), 10) || 0;
  const cleanPrice = parseFloat(String(issuePrice || '').replace(/[^0-9.]/g, '')) || 0;

  if (isSme) {
    bHniLeverage = 1.0;
  } else if (cleanLot > 0 && cleanPrice > 0) {
    const costPerLot = Math.round(cleanLot * cleanPrice);
    if (costPerLot > 0) {
      const retailMaxLots = Math.max(1, Math.floor(200000 / costPerLot));
      const sHniMin = retailMaxLots + 1;
      const sHniMax = Math.max(sHniMin, Math.floor(1000000 / costPerLot));
      const bHniMin = sHniMax + 1;
      if (sHniMin > 0 && bHniMin >= sHniMin) {
        bHniLeverage = bHniMin / sHniMin;
      }
    }
  }

  const buildCategoryOdds = (rawMult, divisor, categoryTitle, sebiRule, categoryQuotaTag) => {
    if (rawMult <= 0) {
      return {
        rawMultiplier: 0,
        formMultiplier: 0,
        multiplier: 0,
        probabilitySingle: 0,
        probabilityFamily: 0,
        oddsRatioText: 'Awaiting Live Bids',
        roundOdds: 0,
        status: 'AWAITING',
        rule: sebiRule,
        quotaTag: categoryQuotaTag,
        badge: 'Early / Upcoming',
        badgeClass: 'text-textMuted bg-slate-100 dark:bg-white/5 border-border',
        leverage: divisor
      };
    }

    // Effective form/application subscription multiplier
    const formMult = rawMult / divisor;

    if (formMult <= 1.0) {
      return {
        rawMultiplier: rawMult,
        formMultiplier: parseFloat(formMult.toFixed(2)),
        multiplier: rawMult,
        probabilitySingle: 100,
        probabilityFamily: 100,
        oddsRatioText: '1 in 1 (100% Guaranteed)',
        roundOdds: 1,
        status: 'GUARANTEED',
        rule: 'Every valid applicant receives 1 lot guaranteed. Remaining shares allotted pro-rata.',
        quotaTag: categoryQuotaTag,
        badge: '100% Guaranteed',
        badgeClass: 'text-emerald-500 bg-emerald-500/10 border-emerald-500/20',
        leverage: divisor
      };
    }

    // Oversubscribed: Computerized lottery based on applicant forms (PANs)
    const probSingle = Math.min(100, Math.max(0.01, 100 / formMult));
    const roundOdds  = Math.max(1, Math.round(formMult));
    
    // Binomial Probability for N family PANs: 1 - (1 - p)^N
    // If pansCount === 1, exactly equals probSingle without floating-point cancellation drift
    const pDecimal   = probSingle / 100;
    const probFamily = pansCount === 1
      ? probSingle
      : Math.min(100, (1 - Math.pow(1 - pDecimal, pansCount)) * 100);
    const oddsBoost  = probSingle > 0 ? (probFamily / probSingle).toFixed(1) : '1.0';

    return {
      rawMultiplier: rawMult,
      formMultiplier: parseFloat(formMult.toFixed(2)),
      multiplier: rawMult,
      probabilitySingle: probSingle,
      probabilityFamily: probFamily,
      oddsBoost,
      oddsRatioText: `1 in ${roundOdds} applicants`,
      roundOdds,
      status: 'OVERSUBSCRIBED',
      rule: sebiRule,
      quotaTag: categoryQuotaTag,
      badge: probSingle >= 20 ? 'High Odds' : probSingle >= 5 ? 'Moderate Odds' : 'Competitive Lottery',
      badgeClass: probSingle >= 20 
        ? 'text-emerald-500 bg-emerald-500/10 border-emerald-500/20'
        : probSingle >= 5 
        ? 'text-amber-500 bg-amber-500/10 border-amber-500/20'
        : 'text-rose-500 bg-rose-500/10 border-rose-500/20',
      leverage: divisor
    };
  };

  const retail = buildCategoryOdds(
    effectiveRetail,
    retailBidIntensity,
    'Retail (RII)',
    'SEBI Draw of Lots (Pure Computerized Lottery for 1 Min Lot / lucky PAN. Multi-lot bids do not increase lottery odds.)',
    '≤ ₹2 Lakhs (35% Quota)'
  );

  const shni = buildCategoryOdds(
    effectiveShni,
    shniBidIntensity,
    'Small HNI (sHNI)',
    'SEBI April 2022 Lottery (Only Min sHNI Lot allotted, excess bid refunded. Lottery among valid PAN forms.)',
    '₹2L – ₹10L (5% Quota)'
  );

  const bhni = buildCategoryOdds(
    effectiveBhni,
    bHniLeverage,
    'Big HNI (bHNI)',
    effectiveBhni > 10
      ? `SEBI bHNI Lottery: Each winning applicant receives the minimum sHNI allotment size (~₹2 Lakhs), satisfying ${bHniLeverage.toFixed(1)}x more applicants than raw share quota!`
      : 'SEBI Min Lot + Pro-Rata Distribution of surplus',
    '> ₹10 Lakhs (10% Quota)'
  );

  // Strategic Advisor Comparison
  let advisorTitle = '';
  let advisorMessage = '';

  if (effectiveRetail > 0 && effectiveShni > 0) {
    if (retail.roundOdds <= 1) {
      advisorTitle = `Retail Category Undersubscribed (100% Guaranteed)`;
      advisorMessage = `All valid Retail applicants will receive 1 full lot guaranteed. This is an optimal entry window for 1-lot applicants.`;
    } else if (shni.roundOdds > retail.roundOdds) {
      const timesBetter = (shni.roundOdds / retail.roundOdds).toFixed(1);
      advisorTitle = `Retail Family Strategy is ~${timesBetter}x More Capital-Efficient`;
      advisorMessage = `Instead of blocking ~₹2 Lakhs in 1 Small HNI application (${shni.oddsRatioText}, ${shni.probabilitySingle.toFixed(2)}% chance), distributing that same capital across ${pansCount > 1 ? pansCount : '10–13'} Retail Family PANs surges your winning chance to ~${retail.probabilityFamily.toFixed(1)}%!`;
    } else {
      advisorTitle = `Balanced Demand Across Categories`;
      advisorMessage = `Both Retail and HNI are experiencing steady bidding. Ensure you check 'Cut-Off Price' in Retail to avoid price-band disqualification.`;
    }
  } else {
    advisorTitle = `Bidding In Progress`;
    advisorMessage = `Subscription numbers will ramp up during market hours. Final odds typically crystallize on Day 3 between 2:00 PM and 4:30 PM IST.`;
  }

  return {
    retail,
    shni,
    bhni,
    hasLiveBids: effectiveRetail > 0 || effectiveShni > 0 || effectiveBhni > 0,
    advisorTitle,
    advisorMessage
  };
}

/**
 * Validates whether a fetched listing date is genuine and chronologically plausible
 * relative to the issue closing date.
 * Under SEBI regulations (T+3 settlement), an IPO never lists on or before its closing date.
 * Upstream scrapers (e.g. MainboardGMP) occasionally populate listing_date = close_date as a placeholder.
 *
 * @param {string|null} listingDate - Formatted listing date string (e.g. "05 Nov 2026", "2026-11-05")
 * @param {string|null} closeDate - Formatted closing date string (e.g. "02 Nov 2026", "2026-11-02")
 * @returns {boolean} True if listing date is genuine and strictly after close date; false if invalid/placeholder
 */
function isValidListingDate(listingDate, closeDate) {
  if (!listingDate || typeof listingDate !== 'string') return false;
  const cleanList = listingDate.trim();
  if (!cleanList || cleanList === '-' || cleanList === '0000-00-00' || cleanList === 'TBD' || cleanList === 'NA' || cleanList === 'N/A') {
    return false;
  }
  if (!closeDate || typeof closeDate !== 'string') return true;
  const cleanClose = closeDate.trim();
  if (!cleanClose || cleanClose === '-' || cleanClose === '0000-00-00') return true;

  // Exact string match (e.g. "02 Nov 2026" and "02 Nov 2026") indicates an upstream placeholder
  if (cleanList.toLowerCase() === cleanClose.toLowerCase()) {
    return false;
  }

  const dList = new Date(cleanList);
  const dClose = new Date(cleanClose);
  if (!isNaN(dList.getTime()) && !isNaN(dClose.getTime())) {
    // Listing must be strictly after closing date
    if (dList.getTime() <= dClose.getTime()) {
      return false;
    }
  }

  return true;
}

/**
 * Mechanism-aware SEBI ICDR v2 Allotment Engine (Mainboard vs SME).
 * Never labels estimated bounds as exact probability and never forces
 * lottery percentages onto SME NII proportionate quotas.
 *
 * @param {object} params
 * @param {'MAINBOARD'|'SME'} params.segment
 * @param {number} params.lotSize
 * @param {number} params.upperPrice
 * @param {object} [params.subscriptions] - { retail, shni, bhni, nii, qib, total }
 * @param {Array<object>} [params.reservations] - [{ category, shares, netIssuePct }]
 * @param {Array<object>} [params.liveSubscriptionTable] - [{ category, subscriptionX, sharesOffered, sharesBidFor, totalApplications }]
 */
function computeMechanismAwareAllotment({
  segment = 'MAINBOARD',
  lotSize = 0,
  upperPrice = 0,
  subscriptions = {},
  reservations = [],
  liveSubscriptionTable = [],
  lotSizeTable = [],
} = {}) {
  const isSme = String(segment || '').toUpperCase().includes('SME');
  const lot = parseInt(String(lotSize || '0').replace(/,/g, ''), 10) || 0;
  const price = parseFloat(String(upperPrice || '0').replace(/[^0-9.]/g, '')) || 0;
  const costPerLot = lot > 0 && price > 0 ? Math.round(lot * price) : 0;

  // Helpers to look up reserved shares and live application counts from normalized tables
  const parseIntStrict = (val) => {
    const n = parseInt(String(val || '').replace(/[^0-9]/g, ''), 10);
    return isNaN(n) || n <= 0 ? null : n;
  };

  const findReservationShares = (rx) => {
    const row = (reservations || []).find(r => rx.test(String(r.category || '')));
    return row ? parseIntStrict(row.shares) : null;
  };

  const findLiveRow = (rx) => {
    const row = (liveSubscriptionTable || []).find(r => rx.test(String(r.category || '')));
    if (!row) return { apps: null, offered: null, bidFor: null };
    return {
      apps: parseIntStrict(row.totalApplications ?? row.applications),
      offered: parseIntStrict(row.sharesOffered),
      bidFor: parseIntStrict(row.sharesBidFor),
    };
  };

  const retailSub = parseSubscriptionValueStrict(subscriptions?.retail);
  const shniSub = parseSubscriptionValueStrict(subscriptions?.shni);
  const bhniSub = parseSubscriptionValueStrict(subscriptions?.bhni);
  const niiSub = parseSubscriptionValueStrict(subscriptions?.nii);

  const retailLive = findLiveRow(/retail|individual|\brii\b/i);
  const shniLive = findLiveRow(/snii|small/i);
  const bhniLive = findLiveRow(/bnii|big/i);
  const niiLive = findLiveRow(/^nii/i);

  const retailReservedShares = retailLive.offered || findReservationShares(/retail|individual/i);
  const shniReservedShares = shniLive.offered || findReservationShares(/snii/i);
  const bhniReservedShares = bhniLive.offered || findReservationShares(/bnii/i);
  const niiReservedShares = niiLive.offered || findReservationShares(/^nii/i);

  // Respect explicit issue-specific RHP lotSizeTable when present (e.g. SME min 2 lots = ₹2,32,800)
  const indLotRow = (lotSizeTable || []).find(r => /individual|retail|ind\s*\(min\)/i.test(String(r.application || r.category || '')));
  const explicitIndMinLots = indLotRow ? parseIntStrict(indLotRow.lots) : null;
  const explicitIndMinShares = indLotRow ? parseIntStrict(indLotRow.shares) : null;

  const retailMinLots = explicitIndMinLots || (lot > 0 ? (isSme && costPerLot > 0 && costPerLot <= 125000 ? 2 : 1) : 1);
  const retailMinShares = explicitIndMinShares || (lot > 0 ? retailMinLots * lot : null);
  const retailMinAmount = (retailMinShares && price > 0) ? Math.round(retailMinShares * price) : (costPerLot * retailMinLots || null);

  const retailMaxLots = isSme
    ? retailMinLots
    : (costPerLot > 0 ? Math.max(1, Math.floor(200000 / costPerLot)) : 1);
  const sHniMinLots = explicitIndMinLots ? (explicitIndMinLots + 1) : (costPerLot > 0 ? (Math.floor(200000 / costPerLot) + 1) : null);
  const sHniMinShares = lot > 0 && sHniMinLots ? sHniMinLots * lot : null;

  const evalRetail = () => {
    const categoryLabel = isSme
      ? `Individual Investors (SME Min ${retailMinLots} ${retailMinLots > 1 ? 'Lots' : 'Lot'})`
      : 'Retail Individual Investors (RII ≤ ₹2L)';
    const mechanism = isSme
      ? `SEBI SME ICDR Draw of Lots (Min ${retailMinLots} ${retailMinLots > 1 ? 'lots' : 'lot'}${retailMinShares ? ` / ${retailMinShares.toLocaleString('en-IN')} shares` : ''}${retailMinAmount ? ` ≈ ₹${retailMinAmount.toLocaleString('en-IN')}` : ''})`
      : 'SEBI Mainboard Draw of Lots (1 Min Lot per Lucky PAN)';
    const maxAllottees = (retailReservedShares && retailMinShares)
      ? Math.floor(retailReservedShares / retailMinShares)
      : null;

    if (retailSub === null || retailSub === undefined) {
      return {
        category: categoryLabel,
        subscriptionMultiple: null,
        minApplicationLots: retailMinLots,
        minApplicationShares: retailMinShares,
        minApplicationAmount: retailMinAmount,
        reservedShares: retailReservedShares,
        maxAllottees,
        validApplications: retailLive.apps,
        mechanism,
        estimateType: 'unavailable',
        minProbPct: null,
        maxProbPct: null,
        displayText: 'Subscription Data Unavailable',
        limitations: ['Live category subscription was not returned by upstream feeds; never treated as zero.'],
      };
    }

    if (retailSub === 0) {
      return {
        category: categoryLabel,
        subscriptionMultiple: 0,
        minApplicationLots: retailMinLots,
        minApplicationShares: retailMinShares,
        minApplicationAmount: retailMinAmount,
        reservedShares: retailReservedShares,
        maxAllottees,
        validApplications: retailLive.apps,
        mechanism,
        estimateType: 'awaiting_bids',
        minProbPct: null,
        maxProbPct: null,
        displayText: 'Awaiting Active Bids (0x Reported)',
        limitations: ['Bidding recorded at 0x as of last exchange timestamp.'],
      };
    }

    if (retailSub <= 1.0) {
      return {
        category: categoryLabel,
        subscriptionMultiple: retailSub,
        minApplicationLots: retailMinLots,
        minApplicationShares: retailMinShares,
        minApplicationAmount: retailMinAmount,
        reservedShares: retailReservedShares,
        maxAllottees,
        validApplications: retailLive.apps,
        mechanism,
        estimateType: 'undersubscribed',
        minProbPct: 100,
        maxProbPct: 100,
        displayText: `Up to 100% (Currently ${retailSub}x Undersubscribed)`,
        limitations: ['Subject to valid UPI/ASBA mandate, non-rejection, and cut-off price compliance before close.'],
      };
    }

    if (maxAllottees && retailLive.apps && retailLive.apps > 0) {
      if (retailLive.apps <= maxAllottees) {
        return {
          category: categoryLabel,
          subscriptionMultiple: retailSub,
          minApplicationLots: retailMinLots,
          minApplicationShares: retailMinShares,
          minApplicationAmount: retailMinAmount,
          reservedShares: retailReservedShares,
          maxAllottees,
          validApplications: retailLive.apps,
          mechanism,
          estimateType: 'application_count_lottery',
          minProbPct: 100,
          maxProbPct: 100,
          displayText: '100% Expected (Applications ≤ Max Lots)',
          limitations: ['Based on latest provisional application count; closing-hour bids can reduce allotment odds.'],
        };
      }
      const prob = Math.min(100, Math.round((maxAllottees / retailLive.apps) * 10000) / 100);
      return {
        category: categoryLabel,
        subscriptionMultiple: retailSub,
        minApplicationLots: retailMinLots,
        minApplicationShares: retailMinShares,
        minApplicationAmount: retailMinAmount,
        reservedShares: retailReservedShares,
        maxAllottees,
        validApplications: retailLive.apps,
        mechanism,
        estimateType: 'application_count_lottery',
        minProbPct: prob,
        maxProbPct: prob,
        displayText: `Est. ~${prob.toFixed(2)}% (~1 in ${Math.max(1, Math.round(retailLive.apps / maxAllottees))} forms)`,
        limitations: [
          'Estimated from reported application count; does not account for technical/UPI rejections.',
          'Multi-lot retail bids do not improve lottery odds once oversubscribed.',
        ],
      };
    }

    // Application count undisclosed: strict conservative mechanism bounds
    const avgLotUpper = isSme ? 1.0 : Math.min(retailMaxLots, 1.35);
    const minProb = Math.min(100, Math.round((100 / retailSub) * 100) / 100);
    const maxProb = Math.min(100, Math.round(((100 * avgLotUpper) / retailSub) * 100) / 100);
    return {
      category: categoryLabel,
      subscriptionMultiple: retailSub,
      minApplicationLots: retailMinLots,
      minApplicationShares: retailMinShares,
      minApplicationAmount: retailMinAmount,
      reservedShares: retailReservedShares,
      maxAllottees,
      validApplications: null,
      mechanism,
      estimateType: 'provisional_mechanism_bounds',
      minProbPct: minProb,
      maxProbPct: maxProb,
      displayText: isSme
        ? `Share Demand: ${retailSub}x (~${minProb.toFixed(2)}% bound; Form count pending)`
        : `Est. ${minProb.toFixed(2)}% – ${maxProb.toFixed(2)}% (App count undisclosed)`,
      limitations: [
        'Exact valid application count is not yet disclosed by the exchange.',
        'Actual lottery probability requires form count and final BoA validation.',
      ],
    };
  };

  const evalMainboardHni = (label, subMult, reservedShares, liveInfo) => {
    const mechanism = 'SEBI Mainboard NII Lottery (Min sHNI ~₹2L Lot Size)';
    const maxAllottees = (reservedShares && sHniMinShares) ? Math.floor(reservedShares / sHniMinShares) : null;

    if (subMult === null || subMult === undefined) {
      return {
        category: label,
        subscriptionMultiple: null,
        reservedShares,
        maxAllottees,
        validApplications: liveInfo.apps,
        mechanism,
        estimateType: 'unavailable',
        minProbPct: null,
        maxProbPct: null,
        displayText: 'Subscription Data Unavailable',
        limitations: ['Subscription multiple unavailable for this tier; not assumed to be zero.'],
      };
    }

    if (subMult <= 0) {
      return {
        category: label,
        subscriptionMultiple: 0,
        reservedShares,
        maxAllottees,
        validApplications: liveInfo.apps,
        mechanism,
        estimateType: 'awaiting_bids',
        minProbPct: null,
        maxProbPct: null,
        displayText: 'Awaiting Active Bids (0x Reported)',
        limitations: ['No bids recorded yet for this NII tier.'],
      };
    }

    if (maxAllottees && liveInfo.apps && liveInfo.apps > 0) {
      const prob = Math.min(100, Math.round((maxAllottees / liveInfo.apps) * 10000) / 100);
      return {
        category: label,
        subscriptionMultiple: subMult,
        reservedShares,
        maxAllottees,
        validApplications: liveInfo.apps,
        mechanism,
        estimateType: 'application_count_lottery',
        minProbPct: prob,
        maxProbPct: prob,
        displayText: `Est. ~${prob.toFixed(2)}% (~1 in ${Math.max(1, Math.round(liveInfo.apps / maxAllottees))} forms)`,
        limitations: ['Each allotted applicant receives only the minimum sHNI (~₹2L) allotment regardless of larger bid size.'],
      };
    }

    return {
      category: label,
      subscriptionMultiple: subMult,
      reservedShares,
      maxAllottees,
      validApplications: null,
      mechanism,
      estimateType: 'insufficient_application_count',
      minProbPct: null,
      maxProbPct: null,
      displayText: `Share Demand: ${subMult}x (App-level lottery odds require form count)`,
      limitations: [
        'Because HNI bidders apply for multi-lot sizes while lottery awards 1 minimum sHNI lot, share subscription alone cannot establish form odds.',
      ],
    };
  };

  const effectiveSmeNiiSub = niiSub ?? shniSub ?? bhniSub ?? null;
  const evalSmeNii = () => ({
    category: 'SME NII (HNI Non-Institutional)',
    subscriptionMultiple: effectiveSmeNiiSub,
    reservedShares: niiReservedShares,
    maxAllottees: null,
    validApplications: niiLive.apps,
    mechanism: 'SEBI SME Proportionate Allotment (ICDR Reg 253)',
    estimateType: effectiveSmeNiiSub === null ? 'unavailable' : 'proportionate',
    minProbPct: null,
    maxProbPct: null,
    displayText: effectiveSmeNiiSub === null
      ? 'Subscription Data Unavailable'
      : effectiveSmeNiiSub <= 1.0
        ? `Up to 100% Proportionate (Currently ${effectiveSmeNiiSub}x)`
        : `Proportionate (~1 lot per ~${effectiveSmeNiiSub.toFixed(1)}x demand, rounded to lots)`,
    limitations: [
      'Under SEBI ICDR Reg 253(2), SME Non-Institutional bids are allotted proportionately rather than pure 1-lot draw.',
    ],
  });

  return {
    allotmentRulesVersion: 'sebi_icdr_v2',
    segment: isSme ? 'SME' : 'MAINBOARD',
    retail: evalRetail(),
    ...(isSme
      ? { nii: evalSmeNii() }
      : {
          shni: evalMainboardHni('Small HNI (sHNI)', shniSub, shniReservedShares, shniLive),
          bhni: evalMainboardHni('Big HNI (bHNI)', bhniSub, bhniReservedShares, bhniLive),
        }),
  };
}

module.exports = {
  computeLotApplications,
  parseSubscriptionValue,
  parseSubscriptionValueStrict,
  computeAllotmentOdds,
  computeMechanismAwareAllotment,
  isValidListingDate
};
