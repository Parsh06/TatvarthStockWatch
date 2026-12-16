'use strict';

/**
 * groqProvider.js
 *
 * Groq provider for StockWatch AI analysis.
 * Uses the OpenAI-compatible chat completions API at api.groq.com.
 *
 * Groq provides ultra-fast inference for open-source models
 * (LLaMA, Mixtral, Gemma) via their custom LPU hardware.
 *
 * Supports:
 * - Text-only prompts (Groq does NOT support multimodal/PDF input)
 * - JSON mode via response_format
 * - 2-model cascade (llama-3.3-70b-versatile → gemma2-9b-it)
 */

const axios = require('axios');

const GROQ_API_URL = 'https://api.groq.com/openai/v1/chat/completions';
const GROQ_MODELS_URL = 'https://api.groq.com/openai/v1/models';

// Groq model cascade — active verified models (deprecated Llama 3.x developer IDs removed)
const GROQ_MODELS = [
  'openai/gpt-oss-120b',     // Primary: Deep reasoning, 131k context, strict json_schema support
  'qwen/qwen3.8-27b',        // Tier 2: Reliable strict json_schema reasoning fallback
  'openai/gpt-oss-20b',      // Tier 3: Fast compact fallback
];

let _verifiedGroqModelSet = null;
let _modelsCheckedAt = 0;
const MODELS_CHECK_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours

function getGroqApiKey() {
  return process.env.GROQ_API_KEY || process.env.GROK_API_KEY || '';
}

/**
 * Periodically verifies which configured GROQ_MODELS are currently active via Groq /v1/models.
 */
async function verifyGroqModelsAvailability(force = false) {
  const apiKey = getGroqApiKey();
  if (!apiKey) return [];
  if (!force && _verifiedGroqModelSet && (Date.now() - _modelsCheckedAt) < MODELS_CHECK_TTL_MS) {
    return GROQ_MODELS.filter(m => _verifiedGroqModelSet.has(m));
  }
  try {
    const res = await axios.get(GROQ_MODELS_URL, {
      headers: { 'Authorization': 'Bearer ' + apiKey },
      timeout: 5000,
    });
    const ids = (res.data?.data || []).map(d => d.id).filter(Boolean);
    if (ids.length > 0) {
      _verifiedGroqModelSet = new Set(ids);
      _modelsCheckedAt = Date.now();
      return GROQ_MODELS.filter(m => _verifiedGroqModelSet.has(m));
    }
  } catch (err) {
    console.warn('[GroqProvider] Models API verification skipped:', err.message);
  }
  return GROQ_MODELS;
}

/**
 * Calls a single Groq model via OpenAI-compatible API.
 * Supports Groq Strict Structured Outputs (`json_schema` with `strict: true`) when provided.
 *
 * @param {string} apiKey      - Groq API key (gsk_...)
 * @param {string} modelName   - e.g. 'openai/gpt-oss-120b'
 * @param {string} prompt      - User prompt text
 * @param {number} [timeout=15000] - Request timeout in ms
 * @param {object} [options]   - { systemPrompt, jsonSchema, schemaName, maxTokens, temperature }
 * @returns {Promise<{ success: boolean, text?: string, model: string, requestId?: string, statusCode?: number, latencyMs: number, rateLimited?: boolean, fatalConfigOrSchema?: boolean, error?: string }>}
 */
async function callGroqModel(apiKey, modelName, prompt, timeout = 15000, options = {}) {
  const t0 = Date.now();
  try {
    const isGptOss = modelName.includes('gpt-oss');
    const isQwen = modelName.includes('qwen');
    // Respect free-tier OTPM/TPM limits across models (qwen caps 1000 OTPM; gpt-oss uses reasoning+content inside max_completion_tokens)
    let maxTokens = options.maxTokens || (isGptOss ? 3500 : (isQwen ? 950 : 2800));
    if (isQwen && maxTokens > 950) maxTokens = 950;
    if (isGptOss && maxTokens > 4096 && options.reasoningEffort === 'low') maxTokens = 4096;
    const messages = [];
    if (options.systemPrompt) {
      messages.push({ role: 'system', content: options.systemPrompt });
    }
    messages.push({ role: 'user', content: prompt });

    const responseFormat = options.jsonSchema
      ? {
          type: 'json_schema',
          json_schema: {
            name: options.schemaName || 'structured_output',
            strict: true,
            schema: options.jsonSchema,
          },
        }
      : { type: 'json_object' };

    const requestBody = {
      model: modelName,
      messages,
      response_format: responseFormat,
      temperature: typeof options.temperature === 'number' ? options.temperature : 0.2,
      max_completion_tokens: maxTokens,
    };

    // Reasoning models on Groq consume reasoning tokens inside max_completion_tokens;
    // keep reasoning concise during strict JSON generation so the JSON payload never truncates.
    if (isGptOss && (options.jsonSchema || options.reasoningEffort)) {
      requestBody.reasoning_effort = options.reasoningEffort || 'low';
    }

    const response = await axios.post(GROQ_API_URL, requestBody, {
      headers: {
        'Authorization': 'Bearer ' + apiKey,
        'Content-Type': 'application/json',
      },
      timeout,
    });

    const rawText = response.data?.choices?.[0]?.message?.content;
    const latencyMs = Date.now() - t0;
    const requestId = response.headers?.['x-request-id'] || response.data?.id || null;

    if (!rawText) {
      return { success: false, model: modelName, requestId, statusCode: response.status, latencyMs, error: 'Empty response from Groq' };
    }

    return { success: true, text: rawText, model: modelName, requestId, statusCode: response.status, latencyMs };
  } catch (err) {
    const latencyMs = Date.now() - t0;
    const statusCode = err?.response?.status || err?.status;
    const errCode = err?.response?.data?.error?.code;
    const errMsg = err?.response?.data?.error?.message || err?.message || 'Unknown error';
    const isRateLimited = statusCode === 429 || statusCode === 503;
    // Allow json_validate_failed / truncated output 400s to cascade to fallback models; block only auth or bad request config
    const isOutputValidationFail = statusCode === 400 && (
      errCode === 'json_validate_failed' ||
      /failed to validate json|max completion tokens reached|does not validate/i.test(errMsg)
    );
    const fatalConfigOrSchema = statusCode === 401 || statusCode === 403 || (statusCode === 400 && !isOutputValidationFail);

    return {
      success: false,
      model: modelName,
      statusCode,
      latencyMs,
      rateLimited: isRateLimited,
      fatalConfigOrSchema,
      error: 'Status ' + (statusCode || 'N/A') + ': ' + errMsg,
    };
  }
}

/**
 * Ensures the prompt fits within Groq's 8,000 token limit (free tier).
 * If the prompt is excessively large (>20,000 characters), it condenses
 * boilerplate sections of AI_ANALYST_PROMPT while strictly preserving:
 * - 100% of the role & persona
 * - 100% of the rules & calculations (QoQ, YoY, Units, Notes)
 * - 100% of the exact JSON schema
 * - 100% of the extracted PDF text and metadata
 */
function budgetPromptForGroq(prompt) {
  if (!prompt || typeof prompt !== 'string' || prompt.length <= 18000) {
    return prompt;
  }

  const splitIdx = prompt.indexOf('# FILING METADATA & DETAILS');
  if (splitIdx === -1) return prompt;

  const filingData = prompt.substring(splitIdx);

  const compactInstructions = `You are Tatvarth AI, a senior institutional equity research analyst specializing in Indian listed companies (BSE/NSE filings).
Extract everything an institutional investor needs: hard numbers, comparative growth (QoQ and YoY), forward guidance, strategic direction, and risks.
Be completely factual. Extract only from the provided text and filing details. Never hallucinate, estimate, or invent numbers.
If data is unavailable but structurally relevant to this category -> "Not Reported".
If data is not relevant to this category -> "Not Applicable".
Units: Carefully check the unit in the financial results table header (e.g. ₹ in Lakhs vs ₹ in Crores). If the table is in Lakhs, provide the numbers clearly, e.g. "₹43.11 Cr (4,311.11 Lakhs)".
Always extract or calculate YoY% and QoQ% if prior periods are available.
Always scan "Notes to Financial Results / Explanatory Notes" for corporate actions (IPO, bonus, splits, dividends, capex, legal).

# RESPONSE FORMAT
Return ONLY valid JSON. No markdown. No explanations. No comments. No code block. No extra text.

{
  "announcementCategory": "Financial Results | Outcome of Board Meeting | AGM/EGM | Press Release | Company Update | Investor Presentation | Others",
  "announcementType": "Standalone | Consolidated | Procedural | Guidance",
  "headline": "Crisp institutional headline highlighting key numbers/decisions (max 20 words)",
  "summary": [
    "3 to 5 concise bullet points highlighting revenue, profits, growth rates, or key decisions",
    "Include exact figures and YoY/QoQ percentages"
  ],
  "financials": {
    "applicable": true,
    "period": "e.g. Q1 FY27 (Quarter ended June 30, 2026)",
    "revenue": { "current": "", "previousQuarter": "", "previousYear": "", "qoqPercent": "", "yoyPercent": "" },
    "grossProfit": { "current": "", "previousQuarter": "", "previousYear": "", "qoqPercent": "", "yoyPercent": "" },
    "ebitda": { "current": "", "previousQuarter": "", "previousYear": "", "qoqPercent": "", "yoyPercent": "", "margin": "" },
    "operatingProfit": { "current": "", "previousQuarter": "", "previousYear": "", "qoqPercent": "", "yoyPercent": "" },
    "netProfit": { "current": "", "previousQuarter": "", "previousYear": "", "qoqPercent": "", "yoyPercent": "" },
    "eps": { "current": "", "previousQuarter": "", "previousYear": "", "qoqPercent": "", "yoyPercent": "" },
    "marginAnalysis": { "grossMargin": "", "operatingMargin": "", "ebitdaMargin": "", "netMargin": "" },
    "balanceSheetSnapshot": { "totalDebt": "", "netDebt": "", "cashAndEquivalents": "", "netWorth": "", "debtToEquity": "" },
    "cashFlowHighlights": { "operatingCashFlow": "", "capex": "", "freeCashFlow": "" },
    "exceptionalItems": ""
  },
  "forwardLooking": {
    "applicable": true,
    "guidance": "",
    "capacityExpansionPlans": "",
    "capexPlans": "",
    "newProductOrServicePlans": "",
    "newMarketOrGeographyPlans": "",
    "orderBookOrPipeline": "",
    "mAndAOrInorganicIntent": "",
    "technologyOrDigitalInvestmentPlans": "",
    "mediumTermStrategicTargets": ""
  },
  "strategicInitiativesAndPartnerships": {
    "applicable": true,
    "newPartnershipsOrJVsOrMOUs": "",
    "subsidiariesOrStakeChanges": "",
    "technologyOrLicensingTieUps": "",
    "governmentSchemeParticipation": "",
    "esgOrSustainabilityInitiatives": ""
  },
  "managementCommentary": [
    "Paraphrased quote or commentary from named executive (CEO/MD/Chairman/CFO)"
  ],
  "riskFactorsAndRedFlags": {
    "applicable": true,
    "auditorQualificationOrGoingConcern": "",
    "materialRelatedPartyTransactions": "",
    "litigationOrRegulatoryNotices": "",
    "creditRatingConcerns": "",
    "guidanceMissOrDelay": "",
    "keyManagementDepartureWithoutSuccession": ""
  },
  "corporateActions": {
    "dividend": "",
    "stockSplit": "",
    "bonusIssue": "",
    "buyback": "",
    "rightsIssue": "",
    "ipo": "",
    "merger": "",
    "acquisition": "",
    "fundRaise": "",
    "boardChanges": "",
    "managementChanges": "",
    "creditRatingChange": "",
    "litigationOrRegulatory": ""
  },
  "categorySpecificDetails": {
    "meetingResolutions": "",
    "votingResults": "",
    "noticeDetails": "",
    "complianceStatus": "",
    "pressReleaseHighlights": ""
  },
  "keyHighlights": [
    "Up to 8 high-impact bullet points with hard facts, YoY/QoQ comparisons, and strategic highlights"
  ],
  "sentiment": "Positive | Neutral | Negative",
  "importance": "High | Medium | Low"
}

---
`;

  return `${compactInstructions}\n${filingData}`;
}

/**
 * Runs the Groq model cascade.
 *
 * @param {string} prompt      - Full prompt text
 * @param {string|null} _base64Pdf - Ignored (Groq doesn't support multimodal)
 * @param {object} [options]
 * @param {string[]} [options.models] - Override model list
 * @param {number}   [options.timeout] - Per-model timeout in ms
 * @returns {Promise<{ success: boolean, text?: string, model?: string, provider: string, allRateLimited?: boolean, error?: string }>}
 */
async function callGroq(prompt, _base64Pdf, options = {}) {
  const apiKey = getGroqApiKey();
  if (!apiKey) {
    return { success: false, provider: 'groq', error: 'Neither GROQ_API_KEY nor GROK_API_KEY configured' };
  }

  const groqPrompt = options.skipBudgeting ? prompt : budgetPromptForGroq(prompt);
  let models = options.models || GROQ_MODELS;
  if (!options.models) {
    const verified = await verifyGroqModelsAvailability();
    if (verified.length > 0) models = verified;
  }

  const timeout = options.timeout || 18000;
  let allRateLimited = true;
  const fallbackReasons = [];

  for (let i = 0; i < models.length; i++) {
    const modelName = models[i];
    console.log('[GroqProvider] Trying model "' + modelName + '" (tier ' + (i + 1) + '/' + models.length + ')');

    const result = await callGroqModel(apiKey, modelName, groqPrompt, timeout, options);

    if (result.success) {
      console.log('[GroqProvider] ✅ Model "' + modelName + '" succeeded in ' + result.latencyMs + 'ms');
      return {
        success: true,
        text: result.text,
        model: modelName,
        provider: 'groq',
        requestId: result.requestId,
        statusCode: result.statusCode,
        latencyMs: result.latencyMs,
        fallbackReason: fallbackReasons.length > 0 ? fallbackReasons.join(' -> ') : null,
      };
    }

    fallbackReasons.push(`${modelName}:${result.statusCode || 'ERR'}`);

    if (!result.rateLimited) {
      allRateLimited = false;
    }

    console.warn('[GroqProvider] Model "' + modelName + '" failed (' + result.latencyMs + 'ms): ' + result.error);

    // Fail fast on auth errors or invalid schema requests (never blindly retry 400/401/403)
    if (result.fatalConfigOrSchema) {
      return {
        success: false,
        provider: 'groq',
        model: modelName,
        statusCode: result.statusCode,
        latencyMs: result.latencyMs,
        fatalConfigOrSchema: true,
        allRateLimited: false,
        error: result.error,
      };
    }

    if (i < models.length - 1) {
      await new Promise(function(resolve) { setTimeout(resolve, 400); });
    }
  }

  return {
    success: false,
    provider: 'groq',
    allRateLimited: allRateLimited,
    fallbackReason: fallbackReasons.join(' -> '),
    error: 'All ' + models.length + ' Groq models failed (' + fallbackReasons.join(', ') + ')',
  };
}

module.exports = {
  GROQ_MODELS,
  getGroqApiKey,
  verifyGroqModelsAvailability,
  callGroq,
  callGroqModel,
};
