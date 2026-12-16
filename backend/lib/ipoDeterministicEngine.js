'use strict';

/**
 * ipoDeterministicEngine.js (Layer 2 — Deterministic Analytics & Scoring Engine)
 *
 * Performs 100% of mathematical calculations, peer outlier filtering, SEBI mechanism-aware
 * allotment computation, separated listing valuation scenarios, Risk Score, and exact
 * 100-point Fundamental & Listing Scores with ZERO weight redistribution for missing metrics.
 *
 * Ruleset Version: v2.0.0
 */

const { computeMechanismAwareAllotment } = require('./ipoAllotmentMath');

const RULESET_VERSION = 'v2.1.0';
const ALLOTMENT_RULES_VERSION = 'sebi_icdr_v2';

function median(arr) {
  if (!Array.isArray(arr) || arr.length === 0) return null;
  const sorted = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0 ? sorted[mid] : +((sorted[mid - 1] + sorted[mid]) / 2).toFixed(2);
}

function mean(arr) {
  if (!Array.isArray(arr) || arr.length === 0) return null;
  const sum = arr.reduce((acc, v) => acc + v, 0);
  return +(sum / arr.length).toFixed(2);
}

function percentile(arr, p) {
  if (!Array.isArray(arr) || arr.length === 0) return null;
  const sorted = [...arr].sort((a, b) => a - b);
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return +(sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo)).toFixed(2);
}

function yoyGrowth(curr, prev) {
  if (curr == null || prev == null || !Number.isFinite(curr) || !Number.isFinite(prev) || prev <= 0) return null;
  return +(((curr - prev) / Math.abs(prev)) * 100).toFixed(2);
}

function computePeerAnalysis(rawPeers, postIpoPe, upperPrice) {
  const evaluatedPeers = (rawPeers || []).map(p => {
    const pe = p.peRatio;
    const isInvalid = pe === null || pe === undefined || !Number.isFinite(pe) || pe <= 0 || pe > 150;
    return {
      ...p,
      excludedFromMedian: isInvalid,
      exclusionReason: isInvalid ? (pe == null ? 'P/E not disclosed' : 'Negative or extreme outlier P/E (>150x or <=0)') : null,
    };
  });

  const meaningfulPePeers = evaluatedPeers.filter(p => !p.excludedFromMedian && Number.isFinite(p.peRatio));
  const peValues = meaningfulPePeers.map(p => p.peRatio);
  const gainValues = evaluatedPeers.map(p => p.listingGainPct).filter(v => v !== null && Number.isFinite(v));
  const ltpCheckedPeers = evaluatedPeers.filter(p => p.issuePrice > 0 && p.currentLtp != null && Number.isFinite(p.currentLtp));
  const survivalAboveIssue = ltpCheckedPeers.filter(p => p.currentLtp >= p.issuePrice).length;

  const hasEnoughPeers = meaningfulPePeers.length >= 2;
  const medianPeerPe = hasEnoughPeers ? median(peValues) : null;
  const meanPeerPe = hasEnoughPeers ? mean(peValues) : null;
  const minMeaningfulPeerPe = hasEnoughPeers ? Math.min(...peValues) : null;
  const p75PeerPe = hasEnoughPeers ? percentile(peValues, 0.75) : null;
  const medianPeerListingGainPct = gainValues.length > 0 ? median(gainValues) : null;

  let valuationPremiumPct = null;
  let valuationVerdict = 'Not Comparable';
  if (hasEnoughPeers && postIpoPe != null && postIpoPe > 0 && medianPeerPe > 0) {
    valuationPremiumPct = +(((postIpoPe - medianPeerPe) / medianPeerPe) * 100).toFixed(2);
    if (valuationPremiumPct <= -20) valuationVerdict = 'Undervalued vs Sector';
    else if (valuationPremiumPct <= 10) valuationVerdict = 'Fairly Valued';
    else if (valuationPremiumPct <= 25) valuationVerdict = 'Slightly Expensive';
    else if (valuationPremiumPct <= 45) valuationVerdict = 'Expensive';
    else valuationVerdict = 'Significantly Overvalued';
  } else if (postIpoPe !== null && postIpoPe <= 0) {
    valuationVerdict = 'Loss-Making / Negative Earnings';
  }

  return {
    evaluatedPeers,
    meaningfulPeerCount: meaningfulPePeers.length,
    totalPeersCount: evaluatedPeers.length,
    hasEnoughPeers,
    medianPeerPe,
    meanPeerPe,
    minMeaningfulPeerPe,
    p75PeerPe,
    medianPeerListingGainPct,
    survivalAboveIssueCount: survivalAboveIssue,
    survivalCheckedCount: ltpCheckedPeers.length,
    valuationPremiumPct,
    valuationVerdict,
  };
}

/**
 * Computes Listing Reference Ranges cleanly separating:
 * 1) Unofficial GMP-Implied Price
 * 2) Quantitative Fundamental Valuation Ranges (or explicit 'Not Estimable')
 */
function computeListingScenarios(verifiedRecord, peerStats) {
  const upperPrice = verifiedRecord.pricingAndDates.upperPrice.value;
  const reportedPostEps = verifiedRecord.ratiosAndValuation.postIpoEps.value;
  const postShares = verifiedRecord.ratiosAndValuation.postIssueSharesCount;
  const latestFyPat = verifiedRecord.financials.fullFiscalYears[0]?.patCr?.value ?? null;
  const latestFyPeriod = verifiedRecord.financials.fullFiscalYears[0]?.periodLabel || 'Latest FY';

  // Prefer audited Full-Year FY Post-IPO EPS so P/E & scenarios never contradict
  const derivedFyEps = (latestFyPat != null && latestFyPat > 0 && postShares != null && postShares > 0)
    ? +((latestFyPat * 1e7) / postShares).toFixed(2)
    : null;
  const effectiveEps = derivedFyEps ?? reportedPostEps;
  const epsBasis = derivedFyEps != null
    ? `Audited ${latestFyPeriod} Diluted Post-IPO EPS (₹${derivedFyEps})`
    : (reportedPostEps != null ? `Reported Post-IPO EPS (₹${reportedPostEps})` : 'Unavailable');

  const qibSub = verifiedRecord.liveMarket.subscriptions.qib.value;
  const totalSub = verifiedRecord.liveMarket.subscriptions.total.value;
  const currentGmp = verifiedRecord.liveMarket.gmp.currentGmp.value;
  const obsMin = verifiedRecord.liveMarket.gmp.observedMin;
  const obsMax = verifiedRecord.liveMarket.gmp.observedMax;

  const gmpImplied = (upperPrice && currentGmp !== null && Number.isFinite(currentGmp))
    ? {
        available: true,
        indicativePrice: +(upperPrice + currentGmp).toFixed(2),
        pctChange: +((currentGmp / upperPrice) * 100).toFixed(2),
        rangeLow: obsMin !== null ? +(upperPrice + obsMin).toFixed(2) : +(upperPrice + currentGmp).toFixed(2),
        rangeHigh: obsMax !== null ? +(upperPrice + obsMax).toFixed(2) : +(upperPrice + currentGmp).toFixed(2),
        disclaimer: 'Unofficial, unregulated grey market quote only — never guaranteed listing gain.',
      }
    : {
        available: false,
        indicativePrice: null,
        pctChange: null,
        disclaimer: 'No verified grey market quote available.',
      };

  const estimable = Boolean(
    upperPrice && upperPrice > 0 &&
    effectiveEps !== null && effectiveEps > 0 &&
    peerStats.hasEnoughPeers &&
    peerStats.medianPeerPe > 0 &&
    peerStats.minMeaningfulPeerPe > 0 &&
    peerStats.p75PeerPe > 0
  );

  if (!estimable) {
    const reason = (effectiveEps === null || effectiveEps <= 0)
      ? 'Not Estimable: Negative, zero, or undisclosed Post-IPO EPS prohibits P/E multiple modeling.'
      : 'Not Estimable: Fewer than 2 meaningful profitable sector peers available for multiple calibration.';
    return {
      gmpImplied,
      fundamentalScenarios: {
        estimable: false,
        status: 'Not Estimable',
        reason,
        inputsUsed: { epsUsed: effectiveEps, epsBasis },
        bearish: null,
        base: null,
        bullish: null,
      },
    };
  }

  // Demand adjustment factor strictly bounded [0.95, 1.15] based on observed institutional/total demand
  let demandAdj = 1.0;
  if (qibSub !== null) {
    if (qibSub >= 30) demandAdj = 1.12;
    else if (qibSub >= 10) demandAdj = 1.07;
    else if (qibSub >= 3) demandAdj = 1.02;
    else if (qibSub < 1) demandAdj = 0.96;
  } else if (totalSub !== null) {
    if (totalSub >= 20) demandAdj = 1.08;
    else if (totalSub >= 5) demandAdj = 1.03;
    else if (totalSub < 1) demandAdj = 0.95;
  }

  const bearPrice = +Math.min(effectiveEps * peerStats.minMeaningfulPeerPe * 0.90, upperPrice * 0.88).toFixed(2);
  const basePrice = +(effectiveEps * peerStats.medianPeerPe * demandAdj).toFixed(2);
  const bullPrice = +(effectiveEps * peerStats.p75PeerPe * Math.min(1.20, demandAdj + 0.05)).toFixed(2);

  const fmtPct = (p) => +(((p - upperPrice) / upperPrice) * 100).toFixed(1);

  return {
    gmpImplied,
    fundamentalScenarios: {
      estimable: true,
      status: 'Calibrated from Peer Multiples & Audited FY EPS',
      methodology: `${epsBasis} × Sector P/E range (${peerStats.minMeaningfulPeerPe}x – ${peerStats.p75PeerPe}x across ${peerStats.meaningfulPeerCount} peers) × ${demandAdj.toFixed(2)}x demand scalar.`,
      peerComparabilityWarning: 'Summary peer cohort shares broad industry classification; sub-business model mix & exact reporting periods are not normalized.',
      inputsUsed: {
        epsUsed: effectiveEps,
        epsBasis,
        minPeerPe: peerStats.minMeaningfulPeerPe,
        medianPeerPe: peerStats.medianPeerPe,
        p75PeerPe: peerStats.p75PeerPe,
        demandScalar: demandAdj,
        peersCount: peerStats.meaningfulPeerCount,
      },
      bearish: {
        price: bearPrice,
        pctVsIssue: fmtPct(bearPrice),
        assumption: `₹${effectiveEps} × ${(peerStats.minMeaningfulPeerPe * 0.9).toFixed(2)}x (${peerStats.minMeaningfulPeerPe}x low peer × 0.90 discount) or 12% weak-market discount.`,
      },
      base: {
        price: basePrice,
        pctVsIssue: fmtPct(basePrice),
        assumption: `₹${effectiveEps} × ${peerStats.medianPeerPe}x median peer P/E × ${demandAdj.toFixed(2)}x demand scalar.`,
      },
      bullish: {
        price: bullPrice,
        pctVsIssue: fmtPct(bullPrice),
        assumption: `₹${effectiveEps} × ${peerStats.p75PeerPe}x (75th pct peer P/E) × ${Math.min(1.20, demandAdj + 0.05).toFixed(2)}x bull sentiment scalar.`,
      },
    },
  };
}

/**
 * Computes exact 100-point Fundamental Score without missing-weight redistribution.
 */
function computeFundamentalScore(verifiedRecord, peerStats, financialMetrics) {
  const fullFys = verifiedRecord.financials.fullFiscalYears;
  const stubs = verifiedRecord.financials.stubPeriods;
  const kpis = verifiedRecord.ratiosAndValuation;
  const structure = verifiedRecord.structureAndGovernance;
  const pricing = verifiedRecord.pricingAndDates;

  const dimensions = [];

  // 1. Revenue Growth & Consistency (Max 12)
  const g1 = financialMetrics.revYoY1;
  const g0 = financialMetrics.revYoY0;
  let revDim = { id: 'rev_growth', name: 'Revenue Growth & Consistency', maxPoints: 12, score: null, status: 'Not Disclosed', rationale: '' };
  if (g1 !== null) {
    let pts = g1 >= 25 ? 8 : (g1 >= 15 ? 6 : (g1 >= 8 ? 4 : (g1 >= 0 ? 2 : 0)));
    if (g0 !== null) {
      if (g1 >= 12 && g0 >= 12) pts += 4;
      else if (g1 > 0 && g0 > 0) pts += 2;
    } else if (g1 >= 15) {
      pts += 2;
    }
    if (financialMetrics.stubRunRateDropPct !== null && financialMetrics.stubRunRateDropPct > 20) {
      pts = Math.max(0, pts - 2);
    }
    pts = Math.min(12, pts);
    revDim.score = pts;
    revDim.status = 'scored';
    revDim.rationale = `Latest FY YoY revenue growth ${g1}%${g0 != null ? `, prior FY ${g0}%` : ''}.`;
  }
  dimensions.push(revDim);

  // 2. Profitability & Margin Quality (Max 12)
  const patYoy = financialMetrics.patYoY1;
  const ebitdaM = kpis.ebitdaMarginPct.value ?? financialMetrics.derivedEbitdaMargin;
  const roe = kpis.roePct.value;
  let profDim = { id: 'profitability', name: 'Profitability & Margin Quality', maxPoints: 12, score: null, status: 'Not Disclosed', rationale: '' };
  if (patYoy !== null && (ebitdaM !== null || roe !== null)) {
    const p1 = patYoy >= 25 ? 5 : (patYoy >= 12 ? 3 : (patYoy >= 0 ? 1 : 0));
    const p2 = ebitdaM !== null ? (ebitdaM >= 22 ? 4 : (ebitdaM >= 14 ? 3 : (ebitdaM >= 8 ? 1 : 0))) : 0;
    const p3 = roe !== null ? (roe >= 20 ? 3 : (roe >= 12 ? 2 : 0)) : 0;
    profDim.score = Math.min(12, p1 + p2 + p3);
    profDim.status = 'scored';
    profDim.rationale = `PAT YoY ${patYoy}%, EBITDA Margin ${ebitdaM != null ? ebitdaM + '%' : 'N/A'}, ROE ${roe != null ? roe + '%' : 'N/A'}.`;
  }
  dimensions.push(profDim);

  // 3. Cash Flow & Working Capital (Max 12) — NEVER redistributed if missing!
  const cfo = verifiedRecord.financials.cashFlow.cfoLatestFyCr.value;
  const fcf = verifiedRecord.financials.cashFlow.fcfLatestFyCr.value;
  const latestPat = fullFys[0]?.patCr.value;
  let cfDim = { id: 'cash_flow', name: 'Cash Flow & Working Capital', maxPoints: 12, score: null, status: 'Not Disclosed', rationale: 'Cash Flow Statement (CFO/FCF) unavailable in summary extract; points withheld without redistribution.' };
  if (cfo !== null && latestPat !== null && latestPat !== 0) {
    const ratio = latestPat > 0 ? cfo / latestPat : (cfo > 0 ? 1 : 0);
    let pts = ratio >= 0.9 ? 8 : (ratio >= 0.6 ? 5 : (ratio >= 0.2 ? 2 : 0));
    if (fcf !== null && fcf > 0) pts += 4;
    else if (cfo > 0) pts += 2;
    cfDim.score = Math.min(12, pts);
    cfDim.status = 'scored';
    cfDim.rationale = `CFO/PAT conversion ${(ratio * 100).toFixed(0)}%${fcf !== null ? `, FCF ₹${fcf} Cr` : ''}.`;
  }
  dimensions.push(cfDim);

  // 4. Balance Sheet & Leverage (Max 10)
  const latestDebt = fullFys[0]?.totalBorrowingCr.value;
  const prevDebt = fullFys[1]?.totalBorrowingCr.value;
  const latestNw = fullFys[0]?.netWorthCr.value;
  const dte = kpis.debtToEquity.value ?? ((latestDebt !== null && latestNw && latestNw > 0) ? +(latestDebt / latestNw).toFixed(2) : null);
  let bsDim = { id: 'balance_sheet', name: 'Balance Sheet & Leverage', maxPoints: 10, score: null, status: 'Not Disclosed', rationale: '' };
  if (dte !== null) {
    const d1 = dte <= 0.25 ? 6 : (dte <= 0.60 ? 5 : (dte <= 1.00 ? 3 : (dte <= 1.50 ? 1 : 0)));
    let d2 = 2;
    if (latestDebt !== null && latestNw !== null) {
      if ((prevDebt !== null && latestDebt <= prevDebt) || (latestNw > 2 * latestDebt)) d2 = 4;
      else if (prevDebt > 0 && latestDebt > prevDebt * 1.8 && latestNw < latestDebt) d2 = 0;
    }
    bsDim.score = Math.min(10, d1 + d2);
    bsDim.status = 'scored';
    bsDim.rationale = `Debt/Equity ${dte}x${latestNw != null ? `, Net Worth ₹${latestNw} Cr vs Debt ₹${latestDebt ?? 'N/A'} Cr` : ''}.`;
  }
  dimensions.push(bsDim);

  // 5. Controlled Peer Valuation (Max 18)
  let valDim = { id: 'valuation', name: 'Controlled Peer Valuation', maxPoints: 18, score: null, status: 'Not Disclosed', rationale: 'Insufficient valid peers or negative/missing Post-IPO EPS.' };
  if (peerStats.valuationPremiumPct !== null && kpis.postIpoEps.value > 0) {
    const prem = peerStats.valuationPremiumPct;
    let vPts = prem <= -25 ? 16 : (prem <= -10 ? 13 : (prem <= 10 ? 10 : (prem <= 25 ? 6 : (prem <= 45 ? 2 : 0))));
    // Quality premium adjustment (+2 max if higher ROE or strong growth)
    if (roe !== null && roe >= 20 && patYoy !== null && patYoy >= 20) vPts = Math.min(18, vPts + 2);
    valDim.score = vPts;
    valDim.status = 'scored';
    valDim.rationale = `Post-IPO P/E ${kpis.postIpoPe.value}x vs Sector Median ${peerStats.medianPeerPe}x (${prem >= 0 ? '+' : ''}${prem}% premium/discount).`;
  }
  dimensions.push(valDim);

  // 6. Industry-Aware Business Visibility (Max 14)
  let visDim = { id: 'visibility', name: 'Business Scale & Operating Visibility', maxPoints: 14, score: null, status: 'Not Disclosed', rationale: '' };
  const latestRev = fullFys[0]?.totalIncomeCr.value;
  if (latestRev !== null && ebitdaM !== null) {
    const baseScale = latestRev >= 500 ? 8 : (latestRev >= 100 ? 6 : (latestRev >= 40 ? 4 : 2));
    const marginStability = ebitdaM >= 22 ? 6 : (ebitdaM >= 14 ? 4 : (ebitdaM >= 8 ? 2 : 1));
    visDim.score = Math.min(14, baseScale + marginStability);
    visDim.status = 'scored';
    visDim.rationale = `Annual revenue scale ₹${latestRev} Cr with ${ebitdaM}% EBITDA margin.`;
  }
  dimensions.push(visDim);

  // 7. Issue Structure & Objects (Max 10)
  const freshPct = pricing.freshIssuePct.value;
  let objDim = { id: 'issue_structure', name: 'Issue Structure & Proceeds Quality', maxPoints: 10, score: null, status: 'Not Disclosed', rationale: '' };
  if (freshPct !== null) {
    const fPts = freshPct >= 90 ? 6 : (freshPct >= 65 ? 4 : (freshPct >= 35 ? 2 : 0));
    const objs = structure.objectsOfIssue || [];
    let pPts = 2;
    if (objs.length > 0) {
      const capexAmt = objs.filter(o => /capex|capital|plant|machinery|hospital|equipment|expansion|setup|project/i.test(o.object))
        .reduce((s, o) => s + (o.amountCr || 0), 0);
      const totalObjAmt = objs.reduce((s, o) => s + (o.amountCr || 0), 0);
      if (totalObjAmt > 0 && (capexAmt / totalObjAmt) >= 0.45) pPts = 4;
      else if (capexAmt === 0 && objs.some(o => /loan|repay|borrowing|general corporate/i.test(o.object))) pPts = 1;
    }
    objDim.score = Math.min(10, fPts + pPts);
    objDim.status = 'scored';
    objDim.rationale = `${freshPct}% Fresh Issue; ${objs.length} RHP objects verified.`;
  }
  dimensions.push(objDim);

  // 8. Promoters & Corporate Governance (Max 12)
  const promPost = structure.promoterPostPct.value;
  const promPre = structure.promoterPrePct.value;
  let govDim = { id: 'governance', name: 'Promoters & Governance', maxPoints: 12, score: null, status: 'Not Disclosed', rationale: '' };
  if (promPost !== null && !structure.shareholdingBlocked) {
    const hPts = promPost >= 60 ? 5 : (promPost >= 45 ? 4 : (promPost >= 26 ? 2 : 1));
    const dilution = (promPre !== null && promPre > 0) ? +(promPre - promPost).toFixed(1) : null;
    const dPts = dilution === null ? 2 : (dilution <= 15 ? 4 : (dilution <= 30 ? 2 : 1));
    const cleanDisclosure = structure.aboutSummary ? 3 : 2;
    govDim.score = Math.min(12, hPts + dPts + cleanDisclosure);
    govDim.status = 'scored';
    govDim.rationale = `Promoters retain ${promPost}% post-IPO${dilution !== null ? ` (dilution ${dilution}%)` : ''}.`;
  }
  dimensions.push(govDim);

  const awardedPoints = dimensions.reduce((sum, d) => sum + (d.score !== null ? d.score : 0), 0);
  const scorableMaxPoints = dimensions.reduce((sum, d) => sum + (d.score !== null ? d.maxPoints : 0), 0);
  const unscoredMaxPoints = 100 - scorableMaxPoints;
  const normalizedFundamentalScore = scorableMaxPoints > 0
    ? +((awardedPoints / scorableMaxPoints) * 100).toFixed(1)
    : null;

  const hardGateFailed = verifiedRecord.reconciliation.hardGateFailed;

  return {
    fundamentalScore: hardGateFailed ? null : awardedPoints,
    normalizedFundamentalScore: hardGateFailed ? null : normalizedFundamentalScore,
    scorableMaxPoints,
    unscoredMaxPoints,
    coveragePctOfPoints: scorableMaxPoints,
    dimensions,
  };
}

/**
 * Computes exact 100-point Listing Demand & Sentiment Score (Strictly independent).
 */
function computeListingScore(verifiedRecord, peerStats) {
  const subs = verifiedRecord.liveMarket.subscriptions;
  const gmp = verifiedRecord.liveMarket.gmp;
  const anchorText = verifiedRecord.structureAndGovernance.anchorPresence.value || '';

  const qib = subs.qib.value;
  const nii = subs.nii.value;
  const retail = subs.retail.value;
  const gmpPct = gmp.gmpPct.value;

  const dimensions = [];

  // 1. Official QIB Non-Anchor Demand (Max 25)
  const qibPts = qib === null ? 0 : (qib >= 50 ? 25 : (qib >= 20 ? 20 : (qib >= 5 ? 14 : (qib >= 1 ? 8 : 2))));
  dimensions.push({
    id: 'qib_demand', name: 'QIB Non-Anchor Demand', maxPoints: 25,
    score: qib !== null ? qibPts : null, status: qib !== null ? 'scored' : 'Not Disclosed',
    rationale: qib !== null ? `QIB subscribed ${qib}x.` : 'QIB bids unavailable.',
  });

  // 2. NII & Retail Depth (Max 20)
  let depthScore = null;
  if (nii !== null || retail !== null) {
    const niiPts = nii === null ? 0 : (nii >= 50 ? 12 : (nii >= 15 ? 9 : (nii >= 3 ? 5 : 1)));
    const retPts = retail === null ? 0 : (retail >= 15 ? 8 : (retail >= 5 ? 6 : (retail >= 1 ? 3 : 0)));
    depthScore = Math.min(20, niiPts + retPts);
  }
  dimensions.push({
    id: 'nii_retail_depth', name: 'NII & Retail Depth', maxPoints: 20,
    score: depthScore, status: depthScore !== null ? 'scored' : 'Not Disclosed',
    rationale: depthScore !== null ? `NII ${nii ?? 'N/A'}x, Retail ${retail ?? 'N/A'}x.` : 'NII/Retail bids unavailable.',
  });

  // 3. GMP % & Stability (Max 20 — STRICTLY CAPPED AT 20)
  let gmpScore = null;
  if (gmpPct !== null) {
    const baseG = gmpPct >= 40 ? 14 : (gmpPct >= 20 ? 11 : (gmpPct >= 10 ? 7 : (gmpPct >= 1 ? 3 : 0)));
    let stab = 3;
    if (gmp.sourcesCount >= 2 && gmp.observedMax > 0) {
      const spread = Math.abs(gmp.observedMax - gmp.observedMin) / Math.max(1, gmp.observedMax);
      stab = spread < 0.15 ? 6 : 3;
    }
    gmpScore = Math.min(20, baseG + stab);
  }
  dimensions.push({
    id: 'gmp_sentiment', name: 'Grey Market Premium (Capped 20%)', maxPoints: 20,
    score: gmpScore, status: gmpScore !== null ? 'scored' : 'Not Disclosed',
    rationale: gmpPct !== null ? `Unofficial GMP ${gmpPct}% (${gmp.sourcesCount} source(s)).` : 'No GMP quote available.',
  });

  // 4. Anchor Allocation Presence (Max 10)
  const hasAnchor = /verified|disclosed/i.test(anchorText);
  const smeNeutral = /sme/i.test(anchorText) && verifiedRecord.meta.segment === 'SME';
  const anchorPts = hasAnchor ? 10 : (smeNeutral ? 4 : 2);
  dimensions.push({
    id: 'anchor_presence', name: 'Anchor Allocation Presence', maxPoints: 10,
    score: anchorPts, status: 'scored', rationale: anchorText,
  });

  // 5. Valuation Margin of Safety (Max 15)
  let valMos = null;
  if (peerStats.valuationPremiumPct !== null) {
    const prem = peerStats.valuationPremiumPct;
    valMos = prem <= 0 ? 15 : (prem <= 15 ? 10 : (prem <= 35 ? 5 : 0));
  }
  dimensions.push({
    id: 'valuation_mos', name: 'Valuation Margin of Safety', maxPoints: 15,
    score: valMos, status: valMos !== null ? 'scored' : 'Not Disclosed',
    rationale: valMos !== null ? `Issue vs Sector Median spread ${peerStats.valuationPremiumPct}%.` : 'Insufficient sector peers.',
  });

  // 6. Peer Listing Cohort Track Record (Max 10)
  let cohortScore = null;
  if (peerStats.medianPeerListingGainPct !== null) {
    const g = peerStats.medianPeerListingGainPct;
    cohortScore = g >= 25 ? 10 : (g >= 10 ? 7 : (g >= 0 ? 4 : 0));
  }
  dimensions.push({
    id: 'peer_cohort', name: 'Recent Sector IPO Cohort', maxPoints: 10,
    score: cohortScore, status: cohortScore !== null ? 'scored' : 'Not Disclosed',
    rationale: cohortScore !== null ? `Median sector peer listing gain ${peerStats.medianPeerListingGainPct}%.` : 'No historical sector IPO cohort.',
  });

  const listingScore = verifiedRecord.reconciliation.hardGateFailed
    ? null
    : dimensions.reduce((sum, d) => sum + (d.score !== null ? d.score : 0), 0);

  return {
    listingScore,
    subscriptionStatus: verifiedRecord.liveMarket.subscriptionStatus,
    dimensions,
  };
}

/**
 * Deterministic 9-Category Institutional Red-Flag & Risk Taxonomy (0..100) + Risk Coverage %.
 * Never emits "Zero risk" when RHP cash flow or governance/litigation schedules are unextracted.
 */
function computeRiskEvaluation(verifiedRecord, peerStats, financialMetrics) {
  const flags = [];
  const dte = verifiedRecord.ratiosAndValuation.debtToEquity.value;
  const interimDte = verifiedRecord.ratiosAndValuation.interimDebtToEquity?.value;
  const borrowingChangeCr = verifiedRecord.ratiosAndValuation.borrowingChangeCr;
  const freshPct = verifiedRecord.pricingAndDates.freshIssuePct.value;
  const ofsPct = verifiedRecord.pricingAndDates.ofsPct.value;
  const issueSizeCr = verifiedRecord.pricingAndDates.issueSizeCr.value;
  const minRetailAmt = verifiedRecord.pricingAndDates.minRetailAmount.value;
  const cfo = verifiedRecord.financials.cashFlow.cfoLatestFyCr.value;
  const latestPat = verifiedRecord.financials.fullFiscalYears[0]?.patCr.value;
  const postEps = verifiedRecord.ratiosAndValuation.postIpoEps.value;
  const promPost = verifiedRecord.structureAndGovernance.promoterPostPct.value;
  const objects = verifiedRecord.structureAndGovernance.objectsOfIssue || [];
  const aboutText = String(verifiedRecord.structureAndGovernance.aboutSummary || '');

  // Track which risk categories were deterministically inspectable vs unextracted
  const evaluatedCategories = new Set();

  // 1. Governance / Reconciliation
  evaluatedCategories.add('Reconciliation_Integrity');
  if (verifiedRecord.reconciliation.conflicts.some(c => c.severity === 'critical')) {
    flags.push({
      severity: 'Critical',
      category: 'Governance',
      title: 'Critical Financial Reconciliation Conflict',
      detail: 'Reported RHP/exchange tables contradict each other (mixed accounting basis or Fresh+OFS size mismatch).',
      evidenceIds: ['EV_ISSUE_SIZE_CR'],
    });
  }

  // 2. Earnings & Cash Conversion Quality
  evaluatedCategories.add('Cash_Conversion');
  if (postEps !== null && postEps <= 0) {
    flags.push({
      severity: 'High',
      category: 'Financial',
      title: 'Negative or Zero Post-IPO Earnings',
      detail: 'Company is loss-making or zero EPS on a post-IPO diluted basis.',
      evidenceIds: ['EV_VAL_POST_EPS'],
    });
  }

  if (cfo === null) {
    flags.push({
      severity: 'Medium',
      category: 'Financial',
      title: 'Cash Conversion Unverified (CFO / FCF Not Extracted)',
      detail: 'Operating Cash Flow and Free Cash Flow are not present in summary financials; reported profitability cannot yet be verified against cash generation.',
      evidenceIds: ['EV_CF_CFO'],
    });
  } else if (latestPat !== null && latestPat > 0 && cfo < latestPat * 0.35) {
    flags.push({
      severity: 'High',
      category: 'Financial',
      title: 'Weak Operating Cash Conversion',
      detail: `CFO (₹${cfo} Cr) converts less than 35% of reported PAT (₹${latestPat} Cr), signalling working-capital or receivable stress.`,
      evidenceIds: ['EV_CF_CFO'],
    });
  }

  // 3. Leverage & Interim Debt Movement
  evaluatedCategories.add('Financial_Leverage');
  if (dte !== null && dte >= 1.5) {
    flags.push({
      severity: 'High',
      category: 'Financial',
      title: 'High Pre-IPO Leverage (>= 1.5x Debt/Equity)',
      detail: `FY Debt/Equity ratio stands at ${dte}x${interimDte != null ? ` (latest interim ${interimDte}x)` : ''}.`,
      evidenceIds: ['EV_KPI_DE'],
    });
  } else if (dte !== null && dte >= 1.0) {
    flags.push({
      severity: 'Medium',
      category: 'Financial',
      title: 'Elevated Pre-IPO Leverage (>= 1.0x Debt/Equity)',
      detail: `FY Debt/Equity sits at ${dte}x${interimDte != null ? ` and interim Debt/Equity at ${interimDte}x` : ''}, heightening interest-servicing sensitivity until debt repayment is completed.`,
      evidenceIds: ['EV_KPI_DE', ...(interimDte != null ? ['EV_KPI_INTERIM_DE'] : [])],
    });
  }

  evaluatedCategories.add('Borrowing_Trend');
  if (borrowingChangeCr !== null && borrowingChangeCr > 1.0) {
    flags.push({
      severity: 'Medium',
      category: 'Financial',
      title: `Rising Interim Borrowings (+₹${borrowingChangeCr} Cr)`,
      detail: `Total borrowings increased by ₹${borrowingChangeCr} Cr between latest FY balance sheet and interim stub period.`,
      evidenceIds: ['EV_KPI_INTERIM_DE'],
    });
  }

  // 4. Controlled Peer Valuation & Comparability
  evaluatedCategories.add('Valuation_Peer');
  if (peerStats.valuationPremiumPct !== null && peerStats.valuationPremiumPct > 40) {
    flags.push({
      severity: 'High',
      category: 'Valuation',
      title: 'Aggressive Valuation Premium vs Sector Peers',
      detail: `Priced at ${peerStats.valuationPremiumPct}% premium over sector median P/E (${peerStats.medianPeerPe}x).`,
      evidenceIds: ['EV_VAL_POST_PE'],
    });
  } else if (peerStats.valuationPremiumPct !== null && peerStats.valuationPremiumPct > 15) {
    flags.push({
      severity: 'Medium',
      category: 'Valuation',
      title: 'Valuation Priced at Moderate Premium to Peers',
      detail: `Audited FY P/E trades ${peerStats.valuationPremiumPct}% above peer median (${peerStats.medianPeerPe}x).`,
      evidenceIds: ['EV_VAL_POST_PE'],
    });
  }

  // 5. IPO Structure & Proceeds Usage (OFS exits & heavy loan paydown)
  evaluatedCategories.add('IPO_Structure');
  if (ofsPct !== null && ofsPct >= 75) {
    flags.push({
      severity: 'Medium',
      category: 'IPO_Structure',
      title: 'Heavy Offer-for-Sale (Investor/Promoter Exit)',
      detail: `${ofsPct}% of issue proceeds go to selling shareholders rather than balance sheet expansion (Fresh Issue ${freshPct}%).`,
      evidenceIds: ['EV_OFS_PCT'],
    });
  }

  const loanRepayAmt = objects
    .filter(o => /repay|pre-?payment|loan|debt|borrowing/i.test(o.object || ''))
    .reduce((s, o) => s + (o.amountCr || 0), 0);
  if (issueSizeCr > 0 && loanRepayAmt > 0 && (loanRepayAmt / issueSizeCr) >= 0.25) {
    const pct = ((loanRepayAmt / issueSizeCr) * 100).toFixed(1);
    flags.push({
      severity: 'Low',
      category: 'IPO_Structure',
      title: `Meaningful Share Earmarked for Debt Repayment (${pct}% Gross Issue)`,
      detail: `₹${loanRepayAmt} Cr (${pct}% of ₹${issueSizeCr} Cr gross issue) is allocated to repaying existing borrowings rather than greenfield expansion.`,
      evidenceIds: objects.filter(o => /repay|pre-?payment|loan|debt/i.test(o.object || '')).map(o => o.evidenceId),
    });
  }

  // 6. Business Revenue Contraction / Operating Concentration
  evaluatedCategories.add('Operating_Footprint');
  if (financialMetrics.revYoY1 !== null && financialMetrics.revYoY1 < 0) {
    flags.push({
      severity: 'High',
      category: 'Business',
      title: 'Top-Line Income Contraction',
      detail: `Latest full fiscal year total income declined by ${Math.abs(financialMetrics.revYoY1)}% YoY.`,
      evidenceIds: [verifiedRecord.financials.fullFiscalYears[0]?.totalIncomeCr.evidenceId].filter(Boolean),
    });
  }

  // Single-region / young incorporation / takeover / bed concentration detection from RHP business text
  const recentIncMatch = aboutText.match(/incorporated\s+(?:on|in)\s+[^.,]*(202[4-9])/i);
  if (recentIncMatch) {
    flags.push({
      severity: 'Medium',
      category: 'Business',
      title: `Limited Corporate Operating History (Incorporated ${recentIncMatch[1]})`,
      detail: `Present corporate entity was incorporated in ${recentIncMatch[1]}; historical financials before conversion/takeover are not directly comparable.`,
      evidenceIds: ['EV_RHP_BUSINESS_PROFILE'].filter(id => id in verifiedRecord.evidenceMap),
    });
  }

  const unitMatch = aboutText.match(/two\s+hospital|150-bed|50-bed|single\s+facility|regional|bhilwara|shahpura|rajasthan/i);
  if (unitMatch) {
    flags.push({
      severity: 'Medium',
      category: 'Business',
      title: 'Geographic & Asset Concentration Risk',
      detail: 'Operations are concentrated across a small number of regional facilities, increasing sensitivity to local demand, key talent retention, and regional competition.',
      evidenceIds: ['EV_RHP_BUSINESS_PROFILE'].filter(id => id in verifiedRecord.evidenceMap),
    });
  }

  // 7. Promoter Holding & Liquidity Ticket Size
  evaluatedCategories.add('Promoter_And_Liquidity');
  if (promPost !== null && promPost < 35) {
    flags.push({
      severity: 'Medium',
      category: 'Governance',
      title: 'Low Post-IPO Promoter Skin-in-the-Game',
      detail: `Promoter stake drops to ${promPost}% post-listing.`,
      evidenceIds: ['EV_SHP_PROM_POST'],
    });
  }

  if (verifiedRecord.meta.segment === 'SME' && minRetailAmt !== null && minRetailAmt >= 200000) {
    flags.push({
      severity: 'Low',
      category: 'Market',
      title: `High SME Minimum Retail Ticket (₹${minRetailAmt.toLocaleString('en-IN')})`,
      detail: 'SME board lot rules require higher capital outlay per application, reducing post-listing market depth and liquidity compared to Mainboard.',
      evidenceIds: ['EV_MIN_INVESTMENT'],
    });
  }

  // 8 & 9. Unextracted RHP Legal / Litigation & Related-Party Leases (Tracked honestly into coverage!)
  const totalRiskCategories = 9; // Governance/Litigation + Related-Party Leases not in summary HTML -> 7/9 evaluated
  const evaluatedCount = evaluatedCategories.size;
  const riskCoveragePct = Math.round((evaluatedCount / totalRiskCategories) * 100);

  if (verifiedRecord.reconciliation.missingDisclosures.length >= 3) {
    flags.push({
      severity: 'Medium',
      category: 'Governance',
      title: 'Legal, Tax & Related-Party Review Incomplete',
      detail: 'The RHP litigation, tax dispute, and related-party schedules have not been extracted from summary disclosures. Potential exposure cannot be assessed until the relevant RHP schedules are reviewed.',
      evidenceIds: [],
    });
  }

  const weights = { Critical: 35, High: 20, Medium: 10, Low: 3 };
  const riskScore = Math.min(100, flags.reduce((s, f) => s + (weights[f.severity] || 0), 0));
  const criticalRiskOverride = flags.some(f => f.severity === 'Critical');

  return {
    riskScore,
    riskCoveragePct,
    evaluatedRiskCategories: evaluatedCount,
    totalRiskCategories,
    criticalRiskOverride,
    flags,
  };
}

/**
 * Computes completely deterministic Listing vs Long-Term Horizon Verdicts (Zero LLM override!).
 */
function computeDeterministicVerdict({ verifiedRecord, fundamentalEval, listingEval, riskEval, listingScenarios, peerStats }) {
  const hardGate = verifiedRecord.reconciliation.hardGateFailed;
  const subState = verifiedRecord.liveMarket.subscriptionState;
  const totalSub = verifiedRecord.liveMarket.subscriptions.total.value;
  const qibSub = verifiedRecord.liveMarket.subscriptions.qib.value;
  const normFund = fundamentalEval.normalizedFundamentalScore;
  const hasCashFlow = verifiedRecord.financials.cashFlow.cfoLatestFyCr.value !== null;
  const basePct = listingScenarios.fundamentalScenarios?.base?.pctVsIssue ?? null;
  const gmpPct = verifiedRecord.liveMarket.gmp.gmpPct.value;
  const premPct = peerStats.valuationPremiumPct;

  if (hardGate || normFund === null) {
    return {
      fundamentalVerdict: 'Insufficient Data',
      listingVerdict: 'Insufficient Data',
      listingHorizonDecision: 'Insufficient Verified Data',
      longTermHorizonDecision: 'Insufficient Verified Data',
      recommendedAction: 'Insufficient Verified Data – No Recommendation',
      rationaleSummary: 'Critical underlying financial statements or pricing disclosures failed verification.',
    };
  }

  // 1. Long-Term Investment Verdict (strictly excludes GMP & demand hype)
  const highRisksCount = (riskEval.flags || []).filter(f => f.severity === 'High' || f.severity === 'Critical').length;
  let fundamentalVerdict = 'Neutral';
  let longTermHorizonDecision = 'Selective / Neutral';
  if (riskEval.criticalRiskOverride || highRisksCount >= 2 || riskEval.riskScore >= 75 || normFund < 45) {
    fundamentalVerdict = 'High Risk';
    longTermHorizonDecision = 'Caution / Avoid Long-Term';
  } else if (normFund >= 78 && riskEval.riskScore <= 30 && hasCashFlow && (premPct === null || premPct <= 15)) {
    fundamentalVerdict = 'Strongly Attractive';
    longTermHorizonDecision = 'Attractive for Long-Term (3–5 Yrs)';
  } else if (normFund >= 65 && riskEval.riskScore < 75) {
    fundamentalVerdict = 'Attractive';
    longTermHorizonDecision = hasCashFlow
      ? 'Constructive (Verify Valuation & Growth Sustainability)'
      : 'Selective (Verify Missing Cash Flow & RHP Litigation First)';
  }

  // 2. Listing Horizon Verdict (driven by verified institutional/total bids & peer valuation cushion, capped GMP)
  let listingVerdict = 'Uncertain / Neutral';
  let listingHorizonDecision = 'Neutral / Watch Closing Bids';

  if (subState === 'unavailable' || subState === 'awaiting_bids' || totalSub === null || totalSub < 1.0) {
    listingVerdict = (gmpPct != null && gmpPct >= 25) ? 'Moderate Sentiment' : 'Uncertain / Neutral';
    listingHorizonDecision = 'Cautious — Weak/Pending Institutional & Overall Subscription';
  } else if ((qibSub >= 15 || totalSub >= 25) && (basePct === null || basePct >= 0) && (listingEval.listingScore ?? 0) >= 65) {
    listingVerdict = 'Strong Listing Sentiment';
    listingHorizonDecision = 'Favourable Listing Momentum';
  } else if (totalSub >= 5 && (basePct === null || basePct > -10)) {
    listingVerdict = 'Moderate Sentiment';
    listingHorizonDecision = 'Moderate Listing Sentiment — Watch QIB Final Close';
  } else if (basePct !== null && basePct < -5 && totalSub < 3) {
    listingVerdict = 'Discount Risk';
    listingHorizonDecision = 'Elevated Listing Discount Risk';
  }

  // 3. Authoritative Recommended Action (never blindly says Strong Apply when Base Scenario < Issue or CFO missing)
  let recommendedAction = 'Neutral / Selective';
  if (riskEval.criticalRiskOverride || normFund < 45 || (fundamentalVerdict === 'High Risk' && (listingEval.listingScore ?? 0) < 40)) {
    recommendedAction = 'Avoid (High Risk)';
  } else if (
    fundamentalVerdict === 'Strongly Attractive' &&
    listingVerdict === 'Strong Listing Sentiment' &&
    hasCashFlow &&
    riskEval.riskScore <= 25
  ) {
    recommendedAction = 'Strong Apply';
  } else if (
    (fundamentalVerdict === 'Attractive' || fundamentalVerdict === 'Strongly Attractive') &&
    hasCashFlow &&
    (listingVerdict === 'Strong Listing Sentiment' || listingVerdict === 'Moderate Sentiment') &&
    (basePct === null || basePct >= 0)
  ) {
    recommendedAction = 'Apply (Long-Term + Listing)';
  } else if (listingVerdict === 'Strong Listing Sentiment' && normFund >= 50) {
    recommendedAction = 'Apply (Listing Only)';
  } else {
    recommendedAction = 'Neutral / Selective';
  }

  return {
    fundamentalVerdict,
    listingVerdict,
    listingHorizonDecision,
    longTermHorizonDecision,
    recommendedAction,
  };
}

/**
 * Full Layer 2 Orchestrator.
 */
function analyzeIpoDeterministically(verifiedRecord, options = {}) {
  const fullFys = verifiedRecord.financials.fullFiscalYears;
  const stubs = verifiedRecord.financials.stubPeriods;

  const fy0 = fullFys[0] || null;
  const fy1 = fullFys[1] || null;
  const fy2 = fullFys[2] || null;

  const revYoY1 = yoyGrowth(fy0?.totalIncomeCr.value, fy1?.totalIncomeCr.value);
  const revYoY0 = yoyGrowth(fy1?.totalIncomeCr.value, fy2?.totalIncomeCr.value);
  const opRevYoY1 = yoyGrowth(fy0?.revenueFromOperationsCr?.value, fy1?.revenueFromOperationsCr?.value);
  const patYoY1 = yoyGrowth(fy0?.patCr.value, fy1?.patCr.value);
  const derivedEbitdaMargin = (fy0?.ebitdaCr.value != null && fy0?.totalIncomeCr.value > 0)
    ? +((fy0.ebitdaCr.value / fy0.totalIncomeCr.value) * 100).toFixed(2)
    : null;

  let stubRunRateDropPct = null;
  if (stubs[0]?.totalIncomeCr.value != null && stubs[0]?.months > 0 && fy0?.totalIncomeCr.value > 0) {
    const annualizedStubIndicator = (stubs[0].totalIncomeCr.value / stubs[0].months) * 12;
    stubRunRateDropPct = +(((fy0.totalIncomeCr.value - annualizedStubIndicator) / fy0.totalIncomeCr.value) * 100).toFixed(1);
  }

  const financialMetrics = {
    revYoY1,
    totalIncomeYoY1: revYoY1,
    operatingRevenueYoY1: opRevYoY1,
    topLineGrowthBasis: opRevYoY1 !== null ? 'Revenue from Operations' : 'Total Income (Includes Other Income)',
    revYoY0,
    patYoY1,
    derivedEbitdaMargin,
    marginBasis: verifiedRecord.ratiosAndValuation.ebitdaMarginPct.value != null
      ? 'Reported RHP KPI (Operating Revenue / Total Income basis)'
      : 'Derived on Total Income',
    stubRunRateDropPct,
    hasStubWarning: stubRunRateDropPct !== null && stubRunRateDropPct > 20,
  };

  const peerStats = computePeerAnalysis(
    verifiedRecord.peers,
    verifiedRecord.ratiosAndValuation.postIpoPe.value,
    verifiedRecord.pricingAndDates.upperPrice.value
  );

  const fundamentalEval = computeFundamentalScore(verifiedRecord, peerStats, financialMetrics);
  const listingEval = computeListingScore(verifiedRecord, peerStats);
  const riskEval = computeRiskEvaluation(verifiedRecord, peerStats, financialMetrics);
  const listingScenarios = computeListingScenarios(verifiedRecord, peerStats);
  const deterministicVerdict = computeDeterministicVerdict({
    verifiedRecord,
    fundamentalEval,
    listingEval,
    riskEval,
    listingScenarios,
    peerStats,
  });

  // Mechanism-aware SEBI allotment across Retail / SME Individual, sHNI, bHNI / SME NII
  const subsMap = verifiedRecord.liveMarket.subscriptions;
  const allotment = computeMechanismAwareAllotment({
    segment: verifiedRecord.meta.segment,
    lotSize: verifiedRecord.pricingAndDates.lotSize.value,
    upperPrice: verifiedRecord.pricingAndDates.upperPrice.value,
    subscriptions: {
      retail: subsMap.retail.value,
      shni: subsMap.shni.value,
      bhni: subsMap.bhni.value,
      nii: subsMap.nii.value,
    },
    reservations: verifiedRecord.structureAndGovernance.reservations,
    liveSubscriptionTable: verifiedRecord.liveMarket.liveSubscriptionTable?.length
      ? verifiedRecord.liveMarket.liveSubscriptionTable
      : [{ category: 'Retail', applications: subsMap.retailApplications.value }],
    lotSizeTable: verifiedRecord.structureAndGovernance.lotSizeTable,
  });

  // Objective weighting for comparative priority score
  const objective = ['balanced', 'listing', 'long_term'].includes(options.objective)
    ? options.objective
    : 'balanced';

  const weightsByObj = {
    balanced: { f: 0.65, l: 0.35 },
    listing: { f: 0.30, l: 0.70 },
    long_term: { f: 0.85, l: 0.15 },
  };
  const w = weightsByObj[objective];

  let combinedScore = null;
  if (fundamentalEval.fundamentalScore !== null && listingEval.listingScore !== null) {
    combinedScore = Math.round(fundamentalEval.fundamentalScore * w.f + listingEval.listingScore * w.l);
  } else if (fundamentalEval.fundamentalScore !== null) {
    combinedScore = fundamentalEval.fundamentalScore;
  }

  return {
    rulesetVersion: RULESET_VERSION,
    allotmentRulesVersion: ALLOTMENT_RULES_VERSION,
    objective,
    financialMetrics,
    peerStats,
    deterministicVerdict,
    scores: {
      fundamentalScore: fundamentalEval.fundamentalScore,
      normalizedFundamentalScore: fundamentalEval.normalizedFundamentalScore,
      scorableMaxPoints: fundamentalEval.scorableMaxPoints,
      unscoredMaxPoints: fundamentalEval.unscoredMaxPoints,
      fundamentalBreakdown: fundamentalEval.dimensions,
      listingScore: listingEval.listingScore,
      listingSubscriptionStatus: listingEval.subscriptionStatus,
      listingBreakdown: listingEval.dimensions,
      riskScore: riskEval.riskScore,
      riskCoveragePct: riskEval.riskCoveragePct,
      evaluatedRiskCategories: riskEval.evaluatedRiskCategories,
      totalRiskCategories: riskEval.totalRiskCategories,
      combinedScore,
    },
    criticalRiskOverride: riskEval.criticalRiskOverride,
    deterministicRisks: riskEval.flags,
    listingScenarios,
    allotment,
  };
}

module.exports = {
  RULESET_VERSION,
  ALLOTMENT_RULES_VERSION,
  analyzeIpoDeterministically,
  computePeerAnalysis,
  computeListingScenarios,
  computeFundamentalScore,
  computeListingScore,
  computeRiskEvaluation,
  computeDeterministicVerdict,
};
