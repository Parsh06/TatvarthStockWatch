'use strict';

/**
 * ipoAiAnalyzer.js (Layer 3 — Evidence-Controlled Orchestrator & Split Cache)
 *
 * Orchestrates Layer 1 (resolveVerifiedIpo) -> Layer 2 (analyzeIpoDeterministically)
 * -> Hard Data Gate -> Split Cache / Concurrency Lock -> Layer 3 (Groq Strict JSON
 * Schema with Ajv & verifyEvidenceClaims Guard + Gemini failover).
 *
 * Strictly zero Upstash Redis commands. Uses in-memory Map + MongoDB Atlas collections.
 */

const Ajv = require('ajv');
const { resolveVerifiedIpo } = require('./ipoVerifiedDataEngine');
const { analyzeIpoDeterministically, RULESET_VERSION, ALLOTMENT_RULES_VERSION } = require('./ipoDeterministicEngine');
const {
  IPO_PROMPT_VERSION,
  IPO_ANALYST_SYSTEM_PROMPT,
  IPO_REPORT_STRICT_SCHEMA,
  buildIpoAnalysisPrompt,
  finalizeIpoReport,
} = require('./prompts');
const { callGroq, GROQ_MODELS } = require('./providers/grokProvider');
const { safeParseJson } = require('./aiSummarizer');
const { getDb } = require('./mongoClient');

const ajv = new Ajv({ allErrors: true, strict: false });
const validateReportSchema = ajv.compile(IPO_REPORT_STRICT_SCHEMA);

const FUND_CACHE_COLLECTION = 'ipo_fundamental_cache';
const SENT_CACHE_COLLECTION = 'ipo_sentiment_cache';
const LOCK_COLLECTION = 'ipo_analysis_locks';
const MAX_FUND_CACHE_MS = 7 * 24 * 60 * 60 * 1000; // 7-day ceiling (real invalidation via snapshotHash)

// Process-level L1 memory Map (zero network cost for hot repeats within instance)
const _memCache = new Map();
let _indexesEnsured = false;

function getSentimentFreshnessMs(status) {
  const s = String(status || '').toUpperCase();
  if (s === 'CT') return 5 * 60 * 1000;      // 5 minutes on Closing Today
  if (s === 'OPEN') return 15 * 60 * 1000;   // 15 minutes while OPEN
  return 2 * 60 * 60 * 1000;                 // 2 hours UPCOMING/CLOSED
}

async function ensureMongoIndexes(db) {
  if (_indexesEnsured || !db) return;
  _indexesEnsured = true;
  try {
    await Promise.all([
      db.collection(FUND_CACHE_COLLECTION).createIndex({ createdAt: 1 }, { expireAfterSeconds: 7 * 24 * 60 * 60 }),
      db.collection(SENT_CACHE_COLLECTION).createIndex({ createdAt: 1 }, { expireAfterSeconds: 24 * 60 * 60 }),
      db.collection(LOCK_COLLECTION).createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    ]);
  } catch (err) {
    console.warn('[IpoAiAnalyzer] Index creation skipped:', err.message);
  }
}

async function acquireLock(db, lockKey) {
  if (!db) return true;
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 45 * 1000);
  try {
    await db.collection(LOCK_COLLECTION).insertOne({ _id: lockKey, createdAt: now, expiresAt });
    return true;
  } catch (err) {
    if (err.code === 11000) {
      return false; // Held by another instance
    }
    return true; // Fail-open on DB connectivity blip
  }
}

async function releaseLock(db, lockKey) {
  if (!db) return;
  try {
    await db.collection(LOCK_COLLECTION).deleteOne({ _id: lockKey });
  } catch {}
}

/**
 * Strips any leaked internal evidence IDs, reconciliation codes, or JSON variable names from
 * investor-facing narrative prose while rescuing valid cited IDs into evidenceIdsTarget.
 */
function sanitizeNarrativeText(text, evidenceMap = {}, evidenceIdsTarget = null) {
  if (typeof text !== 'string' || !text.trim()) return text;
  let cleaned = text;

  // 1. Rescue & remove parenthetical or bracketed EV_* / CF_* / REC_* tags e.g. "(EV_VAL_POST_PE, EV_PRICE_UPPER)" or "[EV_...]"
  cleaned = cleaned.replace(/\s*[\(\[]\s*(?:EV|CF|REC)_[A-Z0-9_]+(?:\s*,\s*(?:EV|CF|REC)_[A-Z0-9_]+)*\s*[\)\]]/g, (match) => {
    if (Array.isArray(evidenceIdsTarget)) {
      const tokens = match.match(/EV_[A-Z0-9_]+/g) || [];
      for (const id of tokens) {
        if (Object.prototype.hasOwnProperty.call(evidenceMap, id) && !evidenceIdsTarget.includes(id)) {
          evidenceIdsTarget.push(id);
        }
      }
    }
    return '';
  });

  // 2. Remove stray standalone EV_* / REC_* tokens or JSON property references like "(peerSummary.meaningfulPeerCount = 0)"
  cleaned = cleaned.replace(/\bEV_[A-Z0-9_]+\b/g, (id) => {
    if (Array.isArray(evidenceIdsTarget) && Object.prototype.hasOwnProperty.call(evidenceMap, id) && !evidenceIdsTarget.includes(id)) {
      evidenceIdsTarget.push(id);
    }
    return '';
  });
  cleaned = cleaned.replace(/\bREC_\d+_[A-Z0-9_]+\b/g, 'valuation basis check');
  cleaned = cleaned.replace(/\(\s*(?:peerSummary|liveMarket|deterministicResult|verifiedRecord)\.[a-zA-Z0-9_.]+(?:\s*=\s*[^)]+)?\s*\)/g, '');
  cleaned = cleaned.replace(/\b(?:peerSummary|liveMarket|deterministicResult|verifiedRecord)\.[a-zA-Z0-9_.]+\b/g, 'available data');

  // 3. Replace speculative "hidden liabilities" language when schedules are simply unextracted
  cleaned = cleaned.replace(
    /(?:which\s+)?could\s+pose\s+hidden\s+liabilities/gi,
    'leaving potential legal or related-party exposure unassessed until reviewed'
  );
  cleaned = cleaned.replace(/\bhidden\s+liabilities\b/gi, 'unassessed exposures');

  // 4. Clean spacing and dangling punctuation
  return cleaned
    .replace(/\(\s*,?\s*\)/g, '')
    .replace(/\[\s*,?\s*\]/g, '')
    .replace(/\s+([.,;:])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Classifies risk topic buckets to eliminate duplicate risk cards across deterministic + LLM checks.
 */
function getRiskTopicKey(risk) {
  const blob = `${risk?.title || ''} ${risk?.detail || ''}`.toLowerCase();
  if (/cash conversion|operating cash flow|\bcfo\b|\bfcf\b|cash flow/.test(blob)) return 'cash_conversion';
  if (/litigation|related-party|tax schedule|governance schedule|legal proceedings/.test(blob)) return 'litigation_governance';
  if (/peer comparable|no meaningful peer|meaningful sector peers|valuation benchmark|peer comparison/.test(blob)) return 'peer_comparables';
  if (/leverage|debt\/equity|debt-to-equity|rising interim borrowing/.test(blob)) return 'leverage';
  if (/offer-for-sale|\bofs\b|selling shareholders/.test(blob)) return 'ofs_structure';
  if (/geographic|concentration|regional/.test(blob)) return 'concentration';
  return null;
}

/**
 * Validates parsed LLM report structure (Ajv + v5.1 finalizeIpoReport numeric & citation grounding).
 * Enforces consistency checks, prose sanitization, Risk Override & deduplication.
 */
function verifyEvidenceClaims(parsedReport, verifiedRecord, deterministicResult) {
  const schemaValid = validateReportSchema(parsedReport);
  if (!schemaValid) {
    return {
      valid: false,
      schemaErrors: ajv.errorsText(validateReportSchema.errors),
      unsupportedClaims: ['SCHEMA_VALIDATION_FAILED'],
      sanitizedReport: null,
    };
  }

  // Run v5.1 strict evidence + figure grounding + duplicate risk filter + flattening
  const finalized = finalizeIpoReport(parsedReport, verifiedRecord, deterministicResult);
  if (!finalized.ok) {
    return {
      valid: false,
      schemaErrors: null,
      verificationFeedback: finalized.feedback,
      unsupportedClaims: [finalized.feedback],
      sanitizedReport: null,
    };
  }

  const evidenceMap = verifiedRecord.evidenceMap || {};
  const unsupportedClaims = [];
  const allCited = new Set(finalized.report.citedEvidenceIds || []);
  const sanitized = JSON.parse(JSON.stringify(finalized.report));

  // Secondary safety pass on prose (removes any residual EV_*, REC_*, "hidden liabilities")
  sanitized.executiveSummary = (sanitized.executiveSummary || []).map(item => {
    const ids = Array.isArray(item.evidenceIds) ? [...item.evidenceIds] : [];
    const cleanStmt = sanitizeNarrativeText(item.statement, evidenceMap, ids);
    ids.forEach(id => allCited.add(id));
    return { ...item, statement: cleanStmt, evidenceIds: ids };
  });

  if (sanitized.fundamentalAssessment) {
    const fIds = Array.isArray(sanitized.fundamentalAssessment.evidenceIds) ? [...sanitized.fundamentalAssessment.evidenceIds] : [];
    for (const k of ['businessModelThesis', 'revenueAndProfitQuality', 'balanceSheetAndCashFlow', 'valuationVsPeers', 'promoterAndObjects']) {
      if (sanitized.fundamentalAssessment[k]) {
        sanitized.fundamentalAssessment[k] = sanitizeNarrativeText(sanitized.fundamentalAssessment[k], evidenceMap, fIds);
      }
    }
    fIds.forEach(id => allCited.add(id));
    sanitized.fundamentalAssessment.evidenceIds = fIds;
  }

  if (sanitized.demandAndGmpInterpretation) {
    const dIds = Array.isArray(sanitized.demandAndGmpInterpretation.evidenceIds) ? [...sanitized.demandAndGmpInterpretation.evidenceIds] : [];
    for (const k of ['subscriptionTakeaway', 'gmpCaveatAndContext', 'categoryAllocationNote']) {
      if (sanitized.demandAndGmpInterpretation[k]) {
        sanitized.demandAndGmpInterpretation[k] = sanitizeNarrativeText(sanitized.demandAndGmpInterpretation[k], evidenceMap, dIds);
      }
    }
    dIds.forEach(id => allCited.add(id));
    sanitized.demandAndGmpInterpretation.evidenceIds = dIds;
  }

  if (sanitized.horizonVerdicts) {
    sanitized.horizonVerdicts.forListingTraders = sanitizeNarrativeText(sanitized.horizonVerdicts.forListingTraders, evidenceMap);
    sanitized.horizonVerdicts.forLongTermInvestors = sanitizeNarrativeText(sanitized.horizonVerdicts.forLongTermInvestors, evidenceMap);
  }

  sanitized.riskAssessments = (sanitized.riskAssessments || []).map(r => {
    const rIds = Array.isArray(r.evidenceIds) ? [...r.evidenceIds] : [];
    const cleanTitle = sanitizeNarrativeText(r.title, evidenceMap, rIds);
    const cleanDetail = sanitizeNarrativeText(r.detail, evidenceMap, rIds);
    rIds.forEach(id => allCited.add(id));
    return { ...r, title: cleanTitle, detail: cleanDetail, evidenceIds: rIds };
  });

  sanitized.analysisLimitations = (sanitized.analysisLimitations || []).map(l => sanitizeNarrativeText(l, evidenceMap));
  sanitized.citedEvidenceIds = Array.from(allCited).filter(id => Object.prototype.hasOwnProperty.call(evidenceMap, id));

  // Consistency Guard: reject contradictory factual claims (zero bids when sub > 0, zero risk when riskScore > 0)
  const narrativeBlob = [
    ...(sanitized.executiveSummary || []).map(x => x.statement),
    sanitized.demandAndGmpInterpretation?.subscriptionTakeaway,
    sanitized.demandAndGmpInterpretation?.gmpCaveatAndContext,
    sanitized.horizonVerdicts?.forListingTraders,
  ].filter(Boolean).join(' ');

  const totalSubVal = verifiedRecord.liveMarket?.subscriptions?.total?.value;
  if (totalSubVal !== null && totalSubVal > 0 && /\b(zero bids|0x subscription|no subscription bids)\b/i.test(narrativeBlob)) {
    unsupportedClaims.push('CONTRADICTION:Claimed_Zero_Bids_When_Total_Subscription_Positive');
  }
  if (deterministicResult.scores?.riskScore > 0 && /\b(zero risk|no risk factors identified)\b/i.test(narrativeBlob)) {
    unsupportedClaims.push('CONTRADICTION:Claimed_Zero_Risk_When_Risks_Exist');
  }

  // Merge deterministic risks alongside distinct LLM risk assessments with topic-level deduplication
  const mergedRisks = [...(deterministicResult.deterministicRisks || [])];
  const seenTopics = new Set(mergedRisks.map(getRiskTopicKey).filter(Boolean));
  if ((deterministicResult.peerStats?.meaningfulPeerCount ?? 0) < 2) {
    seenTopics.add('peer_comparables');
  }

  for (const r of (sanitized.riskAssessments || [])) {
    const topic = getRiskTopicKey(r);
    const sameTitle = mergedRisks.some(m => m.title.toLowerCase() === String(r.title || '').toLowerCase());
    if (sameTitle || (topic && seenTopics.has(topic))) {
      continue;
    }
    if (topic) seenTopics.add(topic);
    mergedRisks.push(r);
  }
  sanitized.riskAssessments = mergedRisks;

  return {
    valid: unsupportedClaims.length === 0,
    schemaErrors: null,
    verificationFeedback: unsupportedClaims.join('; ') || null,
    unsupportedClaims,
    sanitizedReport: sanitized,
  };
}

function buildInsufficientDataReport(verifiedRecord, deterministicResult) {
  const reasons = [
    ...verifiedRecord.reconciliation.hardGateReasons,
    ...verifiedRecord.reconciliation.missingDisclosures,
  ];
  const uniqueReasons = Array.from(new Set(reasons)).slice(0, 6);

  return {
    executiveSummary: [
      {
        pointType: 'risk',
        statement: `Insufficient verified financial disclosures (${verifiedRecord.dataConfidence.coveragePercentage}% coverage) to issue a fundamental apply recommendation for ${verifiedRecord.meta.companyName}.`,
        evidenceIds: ['EV_PRICE_UPPER'].filter(id => id in verifiedRecord.evidenceMap),
      },
      {
        pointType: 'confirmed_fact',
        statement: `Primary gaps identified: ${uniqueReasons[0] || 'Core restated fiscal years or price band unverified'}.`,
        evidenceIds: [],
      },
      {
        pointType: 'interpretation',
        statement: 'Tatvarth Evidence Engine halted scoring cleanly instead of guessing missing metrics.',
        evidenceIds: [],
      },
    ],
    fundamentalAssessment: {
      businessModelThesis: verifiedRecord.structureAndGovernance.aboutSummary || 'Business overview awaiting verified RHP filings.',
      revenueAndProfitQuality: 'Not Scorable — fewer than 2 audited full fiscal years verified in current feed.',
      balanceSheetAndCashFlow: 'Not Scorable due to insufficient verified balance sheet/cash flow disclosures.',
      valuationVsPeers: 'Not Comparable due to missing earnings or peer multiples.',
      promoterAndObjects: 'Promoter dilution & objects breakdown unavailable in verified summary.',
      evidenceIds: [],
    },
    demandAndGmpInterpretation: {
      subscriptionTakeaway: verifiedRecord.liveMarket.subscriptions.total.value != null
        ? `Current tracked subscription is ${verifiedRecord.liveMarket.subscriptions.total.displayValue} (${verifiedRecord.liveMarket.subscriptionStatus}).`
        : 'Exchange bid book subscription unavailable.',
      gmpCaveatAndContext: verifiedRecord.liveMarket.gmp.currentGmp.value != null
        ? `Unofficial GMP tracked at ${verifiedRecord.liveMarket.gmp.currentGmp.displayValue}; unregulated sentiment cannot substitute for audited fundamentals.`
        : 'No verified grey market quote available.',
      categoryAllocationNote: 'See deterministic SEBI allotment panel for category rules.',
      evidenceIds: ['EV_SUB_TOTAL', 'EV_GMP_VALUE'].filter(id => id in verifiedRecord.evidenceMap),
    },
    riskAssessments: deterministicResult.deterministicRisks.length > 0
      ? deterministicResult.deterministicRisks
      : [{
          severity: 'Critical',
          category: 'Governance',
          title: 'Insufficient Verified Data for Institutional Scoring',
          detail: uniqueReasons.join('; '),
          evidenceIds: [],
        }],
    horizonVerdicts: {
      fundamentalVerdict: 'Insufficient Data',
      listingVerdict: 'Insufficient Data',
      recommendedAction: 'Insufficient Verified Data – No Recommendation',
      forListingTraders: 'Do not rely on grey market quotes alone without full RHP financial disclosure verification.',
      forLongTermInvestors: 'Deferred: Wait for complete 2–3 year restated financial filings before capital commitment.',
    },
    citedEvidenceIds: [],
    analysisLimitations: uniqueReasons,
  };
}

/**
 * Formats final unified institutional response conforming to Spec Section 10.
 */
function buildFinalResponsePayload({
  verifiedRecord,
  deterministicResult,
  narrative,
  unsupportedClaims,
  modelUsed,
  providerUsed,
  requestId,
  latencyMs,
  cacheHit,
  cacheLayer,
}) {
  // Build click-through source reference map containing only cited or key core IDs
  const sourceReferences = {};
  for (const [evId, prov] of Object.entries(verifiedRecord.evidenceMap)) {
    sourceReferences[evId] = prov;
  }

  return {
    success: true,
    meta: {
      ...verifiedRecord.meta,
      objective: deterministicResult.objective,
      dataAsOf: verifiedRecord.meta.extractedAt,
      analysisGeneratedAt: new Date().toISOString(),
      rulesetVersion: RULESET_VERSION,
      allotmentRulesVersion: ALLOTMENT_RULES_VERSION,
      promptVersion: IPO_PROMPT_VERSION,
      modelVersion: modelUsed || 'deterministic-gate',
      provider: providerUsed || 'layer2-gate',
      requestId: requestId || null,
      latencyMs: latencyMs || 0,
      cacheHit: Boolean(cacheHit),
      cacheLayer: cacheLayer || 'none',
    },
    verdict: {
      shouldApply: deterministicResult.deterministicVerdict?.recommendedAction || narrative.horizonVerdicts.recommendedAction,
      fundamentalVerdict: deterministicResult.deterministicVerdict?.fundamentalVerdict || narrative.horizonVerdicts.fundamentalVerdict,
      listingVerdict: deterministicResult.deterministicVerdict?.listingVerdict || narrative.horizonVerdicts.listingVerdict,
      listingHorizonDecision: deterministicResult.deterministicVerdict?.listingHorizonDecision || null,
      longTermHorizonDecision: deterministicResult.deterministicVerdict?.longTermHorizonDecision || null,
      forListingTraders: narrative.horizonVerdicts.forListingTraders,
      forLongTermInvestors: narrative.horizonVerdicts.forLongTermInvestors,
      criticalRiskOverride: deterministicResult.criticalRiskOverride,
    },
    scores: {
      fundamentalScore: deterministicResult.scores.fundamentalScore,
      normalizedFundamentalScore: deterministicResult.scores.normalizedFundamentalScore,
      scorableMaxPoints: deterministicResult.scores.scorableMaxPoints,
      unscoredMaxPoints: deterministicResult.scores.unscoredMaxPoints,
      listingScore: deterministicResult.scores.listingScore,
      listingSubscriptionStatus: deterministicResult.scores.listingSubscriptionStatus,
      riskScore: deterministicResult.scores.riskScore,
      riskCoveragePct: deterministicResult.scores.riskCoveragePct,
      evaluatedRiskCategories: deterministicResult.scores.evaluatedRiskCategories,
      totalRiskCategories: deterministicResult.scores.totalRiskCategories,
      combinedScore: deterministicResult.scores.combinedScore,
      fundamentalBreakdown: deterministicResult.scores.fundamentalBreakdown,
      listingBreakdown: deterministicResult.scores.listingBreakdown,
    },
    dataConfidence: {
      evidenceStatus: verifiedRecord.dataConfidence.evidenceStatus,
      confidenceScore: verifiedRecord.dataConfidence.confidenceScore,
      coveragePercentage: verifiedRecord.dataConfidence.coveragePercentage,
      dimensions: verifiedRecord.dataConfidence.dimensions,
      sourcesUsed: verifiedRecord.meta.sourcesUsed,
      passedChecks: verifiedRecord.reconciliation.passedChecks,
      conflicts: verifiedRecord.reconciliation.conflicts,
      missingDisclosures: verifiedRecord.reconciliation.missingDisclosures,
      missingDisclosuresStructured: verifiedRecord.reconciliation.missingDisclosuresStructured || [],
    },
    executiveSummary: narrative.executiveSummary,
    fundamentalAssessment: narrative.fundamentalAssessment,
    demandAndGmpInterpretation: narrative.demandAndGmpInterpretation,
    riskRedFlags: narrative.riskAssessments,
    deterministicRisks: deterministicResult.deterministicRisks,
    financialMetrics: deterministicResult.financialMetrics,
    financialPeriods: {
      reportingBasis: verifiedRecord.financials.reportingBasis,
      basisConsistent: verifiedRecord.financials.basisConsistent,
      fullFiscalYears: verifiedRecord.financials.fullFiscalYears,
      stubPeriods: verifiedRecord.financials.stubPeriods,
      cashFlow: verifiedRecord.financials.cashFlow,
    },
    peerComparison: {
      valuationVerdict: deterministicResult.peerStats.valuationVerdict,
      valuationPremiumPct: deterministicResult.peerStats.valuationPremiumPct,
      medianPeerPe: deterministicResult.peerStats.medianPeerPe,
      meanPeerPe: deterministicResult.peerStats.meanPeerPe,
      meaningfulPeerCount: deterministicResult.peerStats.meaningfulPeerCount,
      medianPeerListingGainPct: deterministicResult.peerStats.medianPeerListingGainPct,
      survivalAboveIssueCount: deterministicResult.peerStats.survivalAboveIssueCount,
      survivalCheckedCount: deterministicResult.peerStats.survivalCheckedCount,
      peers: deterministicResult.peerStats.evaluatedPeers,
    },
    listingScenarios: deterministicResult.listingScenarios,
    allotmentMechanics: deterministicResult.allotment,
    liveMarket: verifiedRecord.liveMarket,
    pricingAndStructure: {
      lowerPrice: verifiedRecord.pricingAndDates.lowerPrice,
      upperPrice: verifiedRecord.pricingAndDates.upperPrice,
      faceValue: verifiedRecord.pricingAndDates.faceValue,
      lotSize: verifiedRecord.pricingAndDates.lotSize,
      minRetailAmount: verifiedRecord.pricingAndDates.minRetailAmount,
      issueSizeCr: verifiedRecord.pricingAndDates.issueSizeCr,
      freshIssueCr: verifiedRecord.pricingAndDates.freshIssueCr,
      ofsCr: verifiedRecord.pricingAndDates.ofsCr,
      freshIssuePct: verifiedRecord.pricingAndDates.freshIssuePct,
      ofsPct: verifiedRecord.pricingAndDates.ofsPct,
      postIssueMarketCapCr: verifiedRecord.pricingAndDates.postIssueMarketCapCr,
      fyPostIpoPe: verifiedRecord.ratiosAndValuation.fyPostIpoPe,
      annualizedInterimPe: verifiedRecord.ratiosAndValuation.annualizedInterimPe,
      roePct: verifiedRecord.ratiosAndValuation.roePct,
      ronwPct: verifiedRecord.ratiosAndValuation.ronwPct,
      ebitdaMarginPct: verifiedRecord.ratiosAndValuation.ebitdaMarginPct,
      patMarginPct: verifiedRecord.ratiosAndValuation.patMarginPct,
      pbRatio: verifiedRecord.ratiosAndValuation.pbRatio,
      debtToEquity: verifiedRecord.ratiosAndValuation.debtToEquity,
      interimDebtToEquity: verifiedRecord.ratiosAndValuation.interimDebtToEquity,
      borrowingChangeCr: verifiedRecord.ratiosAndValuation.borrowingChangeCr,
      promoterPrePct: verifiedRecord.structureAndGovernance.promoterPrePct,
      promoterPostPct: verifiedRecord.structureAndGovernance.promoterPostPct,
      objectsOfIssue: verifiedRecord.structureAndGovernance.objectsOfIssue,
      objectsSpecifiedTotalCr: verifiedRecord.structureAndGovernance.objectsSpecifiedTotalCr,
      objectsUnallocatedRemainderCr: verifiedRecord.structureAndGovernance.objectsUnallocatedRemainderCr,
      openDate: verifiedRecord.pricingAndDates.openDate,
      closeDate: verifiedRecord.pricingAndDates.closeDate,
      listingDate: verifiedRecord.pricingAndDates.listingDate,
      registrar: verifiedRecord.pricingAndDates.registrar,
      leadManagers: verifiedRecord.pricingAndDates.leadManagers || [],
    },
    companyProfile: {
      aboutSummary: verifiedRecord.structureAndGovernance.aboutSummary,
      highlights: verifiedRecord.structureAndGovernance.disclosedRisksFromRhp || [],
      anchorPresence: verifiedRecord.structureAndGovernance.anchorPresence,
      reservations: verifiedRecord.structureAndGovernance.reservations || [],
    },
    unsupportedClaims,
    analysisLimitations: Array.from(new Set([
      ...(narrative.analysisLimitations || []),
      ...verifiedRecord.reconciliation.missingDisclosures,
    ])),
    sourceReferences,
  };
}

/**
 * Calls Groq Strict JSON first (with optional Gemini fallback) + 1 retry on unsupported claim.
 */
async function invokeLlmNarrative(verifiedRecord, deterministicResult, deps = {}) {
  const groqCaller = deps.callGroq || callGroq;
  let retryFeedback = null;
  let lastMeta = {};

  for (let attempt = 1; attempt <= 2; attempt++) {
    const userPrompt = buildIpoAnalysisPrompt(verifiedRecord, deterministicResult, retryFeedback);
    const res = await groqCaller(userPrompt, null, {
      systemPrompt: IPO_ANALYST_SYSTEM_PROMPT,
      jsonSchema: IPO_REPORT_STRICT_SCHEMA,
      schemaName: 'tatvarth_ipo_research_report',
      temperature: 0.15,
      maxTokens: 3600,
      reasoningEffort: 'low',
      timeout: 35000,
      skipBudgeting: true,
    });

    lastMeta = {
      model: res?.model || GROQ_MODELS[0],
      provider: res?.provider || 'groq',
      requestId: res?.requestId || null,
      statusCode: res?.statusCode || null,
      latencyMs: res?.latencyMs || 0,
      fallbackReason: res?.fallbackReason || null,
    };

    if (!res || !res.success || !res.text) {
      if (attempt === 1 && !res?.fatalConfigOrSchema) {
        retryFeedback = 'Previous AI call failed/timed out; produce complete strict JSON response.';
        continue;
      }
      return { ok: false, error: res?.error || 'AI generation failed', meta: lastMeta };
    }

    const parsed = safeParseJson(res.text);
    if (!parsed) {
      retryFeedback = 'Response could not be parsed as strict JSON.';
      continue;
    }

    const verification = verifyEvidenceClaims(parsed, verifiedRecord, deterministicResult);
    if (verification.valid) {
      return {
        ok: true,
        narrative: verification.sanitizedReport,
        unsupportedClaims: [],
        meta: lastMeta,
      };
    }

    retryFeedback = verification.schemaErrors
      ? `JSON Schema error: ${verification.schemaErrors}`
      : (verification.verificationFeedback || `Cited unsupported evidenceIds (${verification.unsupportedClaims.join(', ')}).`);

    console.warn(`[IpoAiAnalyzer] Attempt ${attempt} verification failed: ${retryFeedback}`);

    if (attempt === 2) {
      return {
        ok: false,
        error: `Evidence guard rejected response: ${retryFeedback}`,
        unsupportedClaims: verification.unsupportedClaims || [],
        meta: lastMeta,
      };
    }
  }

  return { ok: false, error: 'Exhausted AI verification attempts', meta: lastMeta };
}

/**
 * Main Public Entry: Orchestrates Verification -> Scoring -> Split Caching -> Groq Strict JSON.
 *
 * Returns `{ statusCode, payload, quotaShouldRefund }`
 */
async function analyzeIpo(rawRequest, deps = {}) {
  const t0 = Date.now();

  // Strip strictly to whitelisted zero-trust fields
  const cleanRequest = {
    ipoId: rawRequest?.ipoId,
    symbol: rawRequest?.symbol,
    companyName: rawRequest?.companyName,
    exchangeHint: rawRequest?.exchangeHint,
    objective: ['balanced', 'listing', 'long_term'].includes(rawRequest?.objective)
      ? rawRequest.objective
      : 'balanced',
  };

  // Layer 1: Resolve verified backend data
  const l1 = deps.resolveVerifiedIpo
    ? await deps.resolveVerifiedIpo(cleanRequest)
    : await resolveVerifiedIpo(cleanRequest, deps);

  if (!l1.ok) {
    return {
      statusCode: 422,
      quotaShouldRefund: true,
      payload: {
        success: false,
        error: l1.errorCode || 'IDENTITY_UNVERIFIED',
        message: l1.message || 'Could not verify IPO identity.',
      },
    };
  }

  const verifiedRecord = l1.verifiedRecord;
  const deterministicResult = analyzeIpoDeterministically(verifiedRecord, { objective: cleanRequest.objective });

  // Hard Rejection Gate -> Return structured Insufficient Data WITHOUT calling Groq (and refund quota)
  if (verifiedRecord.reconciliation.hardGateFailed) {
    const safeReport = buildInsufficientDataReport(verifiedRecord, deterministicResult);
    return {
      statusCode: 200,
      quotaShouldRefund: true,
      payload: buildFinalResponsePayload({
        verifiedRecord,
        deterministicResult,
        narrative: safeReport,
        unsupportedClaims: [],
        modelUsed: 'hard-gate-v2',
        providerUsed: 'deterministic-gate',
        latencyMs: Date.now() - t0,
        cacheHit: false,
        cacheLayer: 'gate',
      }),
    };
  }

  const fundCacheKey = `fund::${verifiedRecord.meta.ipoId}::${verifiedRecord.meta.fundamentalSnapshotHash}::${RULESET_VERSION}::${IPO_PROMPT_VERSION}::${cleanRequest.objective}`;
  const sentCacheKey = `sent::${verifiedRecord.meta.ipoId}::${verifiedRecord.meta.sentimentSnapshotHash}::${cleanRequest.objective}`;
  const forceRefresh = Boolean(rawRequest?.forceRefresh);
  const freshnessWindowMs = getSentimentFreshnessMs(verifiedRecord.meta.status);

  // Check L1 Process Memory Cache first (instant <1ms)
  if (!forceRefresh) {
    const memSent = _memCache.get(sentCacheKey);
    if (memSent && (Date.now() - memSent.storedAt) < freshnessWindowMs) {
      // Ensure fundamental hash still matches!
      if (memSent.fundCacheKey === fundCacheKey) {
        return {
          statusCode: 200,
          quotaShouldRefund: false, // Cached report served instantaneously
          payload: {
            ...memSent.payload,
            meta: {
              ...memSent.payload.meta,
              cacheHit: true,
              cacheLayer: 'memory',
              latencyMs: Date.now() - t0,
            },
          },
        };
      }
    }
  }

  // Check L2 MongoDB Split Caches (Fund + Sentiment) — ZERO Upstash Redis commands
  let db = null;
  if (!deps.skipDb) {
    try {
      db = await getDb();
      await ensureMongoIndexes(db);
    } catch {
      db = null;
    }
  }

  let cachedFundDoc = null;
  if (!forceRefresh && db) {
    const sentDoc = await db.collection(SENT_CACHE_COLLECTION).findOne({ _id: sentCacheKey });
    if (sentDoc && sentDoc.fundCacheKey === fundCacheKey && sentDoc.storedAt && (Date.now() - new Date(sentDoc.storedAt).getTime()) < freshnessWindowMs) {
      _memCache.set(sentCacheKey, { fundCacheKey, storedAt: new Date(sentDoc.storedAt).getTime(), payload: sentDoc.payload });
      return {
        statusCode: 200,
        quotaShouldRefund: false,
        payload: {
          ...sentDoc.payload,
          meta: {
            ...sentDoc.payload.meta,
            cacheHit: true,
            cacheLayer: 'mongodb-sentiment',
            latencyMs: Date.now() - t0,
          },
        },
      };
    }

    cachedFundDoc = await db.collection(FUND_CACHE_COLLECTION).findOne({ _id: fundCacheKey });
  }

  // Cross-instance distributed lock before calling Groq
  const lockKey = `lock::${sentCacheKey}`;
  const gotLock = await acquireLock(db, lockKey);
  if (!gotLock && db) {
    // Another worker is actively analyzing this exact IPO; wait briefly and read cache
    for (let w = 0; w < 5; w++) {
      await new Promise(r => setTimeout(r, 1500));
      const raceDoc = await db.collection(SENT_CACHE_COLLECTION).findOne({ _id: sentCacheKey });
      if (raceDoc && raceDoc.payload) {
        return {
          statusCode: 200,
          quotaShouldRefund: false,
          payload: {
            ...raceDoc.payload,
            meta: { ...raceDoc.payload.meta, cacheHit: true, cacheLayer: 'lock-coalesced', latencyMs: Date.now() - t0 },
          },
        };
      }
    }
  }

  try {
    let aiRes;
    let cacheLayerUsed = 'live-groq';

    // If Fundamentals snapshot hash is ALREADY cached (only live GMP/Subs changed!)
    if (cachedFundDoc && cachedFundDoc.narrative && (Date.now() - new Date(cachedFundDoc.createdAt).getTime()) < MAX_FUND_CACHE_MS) {
      // Reuse fundamental thesis + refresh AI demand/verdict OR splice updated deterministic live metrics cleanly
      aiRes = await invokeLlmNarrative(verifiedRecord, deterministicResult, deps);
      if (!aiRes.ok) {
        // Resilient degrade: keep cached fundamentalAssessment & refresh demand summary deterministically
        cacheLayerUsed = 'mongodb-fundamental-fallback';
        aiRes = {
          ok: true,
          narrative: {
            ...cachedFundDoc.narrative,
            demandAndGmpInterpretation: {
              ...cachedFundDoc.narrative.demandAndGmpInterpretation,
              subscriptionTakeaway: `Updated Live Subscription: ${verifiedRecord.liveMarket.subscriptions.total.displayValue} (${verifiedRecord.liveMarket.subscriptionStatus}).`,
              gmpCaveatAndContext: `Latest Unofficial GMP: ${verifiedRecord.liveMarket.gmp.currentGmp.displayValue} (${verifiedRecord.liveMarket.gmp.gmpPct.displayValue}). Unregulated indicator only.`,
            },
          },
          unsupportedClaims: [],
          meta: { model: cachedFundDoc.modelVersion, provider: cachedFundDoc.provider, latencyMs: Date.now() - t0 },
        };
      }
    } else {
      aiRes = await invokeLlmNarrative(verifiedRecord, deterministicResult, deps);
    }

    if (!aiRes.ok) {
      return {
        statusCode: 502,
        quotaShouldRefund: true,
        payload: {
          success: false,
          error: 'AI_VERIFICATION_FAILED',
          message: aiRes.error || 'AI analyst could not pass institutional evidence checks.',
          meta: aiRes.meta,
        },
      };
    }

    const payload = buildFinalResponsePayload({
      verifiedRecord,
      deterministicResult,
      narrative: aiRes.narrative,
      unsupportedClaims: aiRes.unsupportedClaims || [],
      modelUsed: aiRes.meta.model,
      providerUsed: aiRes.meta.provider,
      requestId: aiRes.meta.requestId,
      latencyMs: Date.now() - t0,
      cacheHit: false,
      cacheLayer: cacheLayerUsed,
    });

    // Save split caches (non-blocking if DB absent in unit test)
    _memCache.set(sentCacheKey, { fundCacheKey, storedAt: Date.now(), payload });
    if (db) {
      await Promise.allSettled([
        db.collection(FUND_CACHE_COLLECTION).updateOne(
          { _id: fundCacheKey },
          {
            $set: {
              ipoId: verifiedRecord.meta.ipoId,
              objective: cleanRequest.objective,
              narrative: {
                fundamentalAssessment: aiRes.narrative.fundamentalAssessment,
                demandAndGmpInterpretation: aiRes.narrative.demandAndGmpInterpretation,
                riskAssessments: aiRes.narrative.riskAssessments,
                executiveSummary: aiRes.narrative.executiveSummary,
                horizonVerdicts: aiRes.narrative.horizonVerdicts,
                citedEvidenceIds: aiRes.narrative.citedEvidenceIds,
                analysisLimitations: aiRes.narrative.analysisLimitations,
              },
              modelVersion: aiRes.meta.model,
              provider: aiRes.meta.provider,
              createdAt: new Date(),
            },
          },
          { upsert: true }
        ),
        db.collection(SENT_CACHE_COLLECTION).updateOne(
          { _id: sentCacheKey },
          {
            $set: {
              fundCacheKey,
              ipoId: verifiedRecord.meta.ipoId,
              storedAt: new Date(),
              createdAt: new Date(),
              payload,
            },
          },
          { upsert: true }
        ),
      ]);
    }

    return {
      statusCode: 200,
      quotaShouldRefund: false,
      payload,
    };
  } finally {
    await releaseLock(db, lockKey);
  }
}

module.exports = {
  analyzeIpo,
  verifyEvidenceClaims,
  buildInsufficientDataReport,
  getSentimentFreshnessMs,
  _memCache,
};
