import { useState, useEffect, useCallback } from 'react';
import {
  Sparkles,
  ShieldCheck,
  AlertTriangle,
  AlertCircle,
  CheckCircle2,
  RefreshCw,
  ExternalLink,
  Scale,
  Database,
  TrendingUp,
  Info,
  Layers,
  ChevronDown,
  ChevronUp,
  Clock,
  FileSearch,
} from 'lucide-react';
import clsx from 'clsx';
import { apiClient } from '../../services/apiClient';
import UpgradePromptModal from '../Plans/UpgradePromptModal';

function getActionTone(action = '') {
  const s = String(action).toLowerCase();
  if (s.includes('strong apply')) return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30';
  if (s.includes('apply')) return 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/25';
  if (s.includes('avoid') || s.includes('insufficient')) return 'bg-red-500/10 text-red-600 dark:text-red-400 border-red-500/25';
  return 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/25';
}

function getEvidenceTone(status = '') {
  if (status === 'Verified') return 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30';
  if (status === 'Partially Verified') return 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30';
  return 'bg-red-500/15 text-red-600 dark:text-red-400 border-red-500/30';
}

function getRiskBadgeTone(severity = '') {
  if (severity === 'Critical') return 'bg-red-600 text-white';
  if (severity === 'High') return 'bg-red-500/15 text-red-600 dark:text-red-400 border border-red-500/30';
  if (severity === 'Medium') return 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30';
  return 'bg-slate-200 dark:bg-white/10 text-textMuted';
}

function PointTypeBadge({ type }) {
  const map = {
    confirmed_fact: { label: 'Fact', cls: 'bg-sky-500/15 text-sky-600 dark:text-sky-400' },
    calculated_metric: { label: 'Metric', cls: 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-400' },
    interpretation: { label: 'Analyst View', cls: 'bg-primary/15 text-primary' },
    risk: { label: 'Risk Signal', cls: 'bg-red-500/15 text-red-600 dark:text-red-400' },
  };
  const cfg = map[type] || { label: 'Finding', cls: 'bg-slate-200 dark:bg-white/10 text-textMuted' };
  return (
    <span className={clsx('text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded-md flex-shrink-0', cfg.cls)}>
      {cfg.label}
    </span>
  );
}

export default function IpoAiAnalysisPanel({ ipo, cachedReport, onReportCached }) {
  const [objective, setObjective] = useState('balanced');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [report, setReport] = useState(cachedReport || null);
  const [activeEvidenceId, setActiveEvidenceId] = useState(null);
  const [showBreakdowns, setShowBreakdowns] = useState(false);
  const [upgradePrompt, setUpgradePrompt] = useState(null);

  // Sync cached parent state if IPO switches
  useEffect(() => {
    setReport(cachedReport || null);
    setError(null);
    setActiveEvidenceId(null);
  }, [ipo?.company_name, cachedReport]);

  const runAnalysis = useCallback(async (selectedObj = objective, forceRefresh = false) => {
    if (!ipo?.company_name) return;
    setLoading(true);
    setError(null);
    try {
      // Strictly Zero-Trust payload: ONLY identifier + objective + optional forceRefresh
      const data = await apiClient.post('/api/market/ipo-analyze', {
        ipoId: ipo.chittorgarh_id ? `chittorgarh:${ipo.chittorgarh_id}` : undefined,
        symbol: ipo.nse_symbol || ipo.symbol || undefined,
        companyName: ipo.company_name,
        exchangeHint: ipo.is_sme ? 'SME' : 'MAINBOARD',
        objective: selectedObj,
        forceRefresh,
      });

      if (!data?.success) {
        setError(data?.message || 'Verification or analysis did not succeed.');
        return;
      }

      setReport(data);
      if (onReportCached) {
        onReportCached(selectedObj, data);
      }
    } catch (err) {
      if (err?.status === 403 && (err?.data?.code === 'PLAN_LIMIT_REACHED' || err?.code === 'PLAN_LIMIT_REACHED')) {
        setUpgradePrompt(err.data || {
          feature: 'ai_analysis',
          error: err.message,
        });
      } else {
        setError(err?.data?.message || err?.message || 'Unable to run institutional AI analysis.');
      }
    } finally {
      setLoading(false);
    }
  }, [ipo, objective, onReportCached]);

  const handleObjectiveChange = (nextObj) => {
    setObjective(nextObj);
    if (report) {
      runAnalysis(nextObj, false);
    }
  };

  const selectedEvidence = activeEvidenceId && report?.sourceReferences?.[activeEvidenceId]
    ? report.sourceReferences[activeEvidenceId]
    : null;

  const renderEvidenceChips = (ids = []) => {
    if (!Array.isArray(ids) || ids.length === 0 || !report?.sourceReferences) return null;
    const validIds = ids.filter(id => Boolean(report.sourceReferences[id]));
    if (validIds.length === 0) return null;
    return (
      <span className="inline-flex flex-wrap items-center gap-1 ml-1.5 align-middle">
        {validIds.slice(0, 4).map(evId => (
          <button
            key={evId}
            type="button"
            onClick={() => setActiveEvidenceId(prev => prev === evId ? null : evId)}
            title="Inspect verified data source & reporting period"
            className={clsx(
              'text-[9px] font-mono px-1.5 py-0.5 rounded border transition-colors',
              activeEvidenceId === evId
                ? 'bg-primary text-white border-primary'
                : 'bg-slate-100 dark:bg-white/5 text-textMuted border-border/80 hover:border-primary/50 hover:text-primary'
            )}
          >
            [{evId.replace(/^EV_/, '')}]
          </button>
        ))}
      </span>
    );
  };

  // Prioritize Critical/High risks visibly before positive sentiment
  const sortedRisks = report?.riskRedFlags
    ? [...report.riskRedFlags].sort((a, b) => {
        const order = { Critical: 0, High: 1, Medium: 2, Low: 3 };
        return (order[a.severity] ?? 4) - (order[b.severity] ?? 4);
      })
    : [];

  return (
    <div className="space-y-4">
      {/* Objective Selector & Action Header */}
      <div className="bg-slate-50/80 dark:bg-white/[0.02] border border-border/80 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-primary" />
            <h3 className="text-xs font-bold uppercase tracking-wider text-textPrimary">
              Tatvarth Institutional AI Analyst
            </h3>
            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-primary/10 text-primary">
              Evidence-Verified
            </span>
          </div>
          <p className="text-[11px] text-textMuted">
            Deterministic RHP financials, NSE bid book verification & strict evidence-cited assessment.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl bg-slate-200/70 dark:bg-white/5 p-0.5 border border-border/60">
            {[
              { id: 'balanced', label: 'Balanced' },
              { id: 'listing', label: 'Listing' },
              { id: 'long_term', label: 'Long-Term' },
            ].map(opt => (
              <button
                key={opt.id}
                type="button"
                disabled={loading}
                onClick={() => handleObjectiveChange(opt.id)}
                className={clsx(
                  'px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-all',
                  objective === opt.id
                    ? 'bg-primary text-white shadow-sm'
                    : 'text-textMuted hover:text-textPrimary'
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={loading}
            onClick={() => runAnalysis(objective, Boolean(report))}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-primary hover:bg-primary/90 text-white text-xs font-semibold shadow-sm transition-all disabled:opacity-60"
          >
            {loading ? (
              <>
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                <span>Verifying & Analyzing...</span>
              </>
            ) : report ? (
              <>
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Refresh Live Bids & AI</span>
              </>
            ) : (
              <>
                <Sparkles className="w-3.5 h-3.5" />
                <span>Generate Verdict</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Honest Single Loading Indicator (Zero simulated fake steps) */}
      {loading && (
        <div className="bg-surface border border-border/80 rounded-2xl p-8 flex flex-col items-center justify-center text-center space-y-2">
          <RefreshCw className="w-6 h-6 text-primary animate-spin" />
          <p className="text-xs font-semibold text-textPrimary">
            Cross-verifying exchange filings, restated financials, and peer multiples...
          </p>
          <p className="text-[11px] text-textMuted">
            Backend zero-trust verification and strict schema synthesis in progress.
          </p>
        </div>
      )}

      {/* Error State */}
      {!loading && error && (
        <div className="bg-red-500/10 border border-red-500/25 rounded-2xl p-4 flex items-start gap-3">
          <AlertCircle className="w-4 h-4 text-red-500 mt-0.5 flex-shrink-0" />
          <div className="space-y-1 text-xs">
            <p className="font-bold text-red-600 dark:text-red-400">Analysis Could Not Be Verified</p>
            <p className="text-textPrimary">{error}</p>
          </div>
        </div>
      )}

      {/* Initial Empty Prompt */}
      {!loading && !error && !report && (
        <div className="bg-slate-50/50 dark:bg-white/[0.015] border border-dashed border-border rounded-2xl p-8 text-center space-y-3">
          <FileSearch className="w-8 h-8 text-primary mx-auto opacity-80" />
          <div className="max-w-md mx-auto space-y-1">
            <p className="text-sm font-bold text-textPrimary">
              Run Institutional Pre-Apply Audit for {ipo?.company_name}
            </p>
            <p className="text-xs text-textMuted">
              Separates verified 12M RHP fundamentals from unofficial grey market sentiment, computes mechanism-aware SEBI allotment bounds, and highlights critical disclosures or missing data gaps.
            </p>
          </div>
          <button
            type="button"
            onClick={() => runAnalysis(objective, false)}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-primary hover:bg-primary/90 text-white text-xs font-bold shadow-md shadow-primary/20 transition-all"
          >
            <Sparkles className="w-4 h-4" />
            <span>Analyze IPO Now</span>
          </button>
        </div>
      )}

      {/* Full Verified Report Output */}
      {!loading && report && (
        <div className="space-y-4">
          {/* 1. Verdict + Evidence Confidence Side-by-Side (Never hidden!) */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className={clsx('md:col-span-2 rounded-2xl p-4 border space-y-2.5', getActionTone(report.verdict?.shouldApply))}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[10px] font-bold uppercase tracking-wider opacity-80">
                  Institutional Action ({report.meta?.objective?.replace('_', '-')})
                </span>
                {report.verdict?.criticalRiskOverride && (
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-red-600 text-white">
                    Risk Override Active
                  </span>
                )}
              </div>
              <h4 className="text-lg sm:text-xl font-extrabold tracking-tight">
                {report.verdict?.shouldApply}
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 text-xs">
                <div className="bg-surface/60 dark:bg-black/25 rounded-xl p-2.5 border border-border/50">
                  <span className="text-[10px] font-bold uppercase text-textMuted block">Fundamental Verdict</span>
                  <span className="font-bold text-textPrimary">{report.verdict?.fundamentalVerdict}</span>
                </div>
                <div className="bg-surface/60 dark:bg-black/25 rounded-xl p-2.5 border border-border/50">
                  <span className="text-[10px] font-bold uppercase text-textMuted block">Listing Sentiment</span>
                  <span className="font-bold text-textPrimary">{report.verdict?.listingVerdict}</span>
                </div>
              </div>
            </div>

            <div className={clsx('rounded-2xl p-4 border space-y-2', getEvidenceTone(report.dataConfidence?.evidenceStatus))}>
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase tracking-wider opacity-85">Evidence Confidence</span>
                <Database className="w-4 h-4 opacity-80" />
              </div>
              <p className="text-base font-extrabold">{report.dataConfidence?.evidenceStatus}</p>
              <div className="grid grid-cols-2 gap-2 text-xs pt-0.5">
                <div>
                  <span className="text-[10px] text-textMuted block">Confidence</span>
                  <span className="font-bold font-mono">{report.dataConfidence?.confidenceScore ?? 0}/100</span>
                </div>
                <div>
                  <span className="text-[10px] text-textMuted block">Data Coverage</span>
                  <span className="font-bold font-mono">{report.dataConfidence?.coveragePercentage ?? 0}%</span>
                </div>
              </div>
              <p className="text-[10px] opacity-85 truncate" title={(report.dataConfidence?.sourcesUsed || []).join(', ')}>
                Sources: {(report.dataConfidence?.sourcesUsed || []).join(' • ') || 'None'}
              </p>
            </div>
          </div>

          {/* 2. Separated Deterministic Scores (Fundamental vs Listing vs Risk) */}
          <div className="bg-surface border border-border/80 rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Scale className="w-4 h-4 text-primary" />
                <h4 className="text-xs font-bold uppercase tracking-wider text-textPrimary">
                  Deterministic Score Breakdown
                </h4>
              </div>
              <button
                type="button"
                onClick={() => setShowBreakdowns(v => !v)}
                className="text-[11px] font-semibold text-primary hover:underline inline-flex items-center gap-1"
              >
                <span>{showBreakdowns ? 'Hide Rubric' : 'Inspect Scoring Rubric'}</span>
                {showBreakdowns ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="bg-slate-50 dark:bg-white/[0.03] border border-border/70 rounded-xl p-3">
                <span className="text-[10px] font-semibold uppercase text-textMuted block">Fundamental Score</span>
                <p className="text-lg font-extrabold font-mono text-textPrimary mt-0.5">
                  {report.scores?.fundamentalScore != null ? `${report.scores.fundamentalScore} / 100` : 'Not Scorable'}
                </p>
                <span className="text-[10px] text-textMuted block mt-0.5">
                  {report.scores?.scorableMaxPoints ?? 0} pts verifiable ({report.scores?.unscoredMaxPoints ?? 0} undisclosed)
                </span>
              </div>

              <div className="bg-slate-50 dark:bg-white/[0.03] border border-border/70 rounded-xl p-3">
                <span className="text-[10px] font-semibold uppercase text-textMuted block">
                  Listing Score ({report.scores?.listingSubscriptionStatus || 'live'})
                </span>
                <p className="text-lg font-extrabold font-mono text-textPrimary mt-0.5">
                  {report.scores?.listingScore != null ? `${report.scores.listingScore} / 100` : 'Not Scorable'}
                </p>
                <span className="text-[10px] text-textMuted block mt-0.5">
                  GMP weight capped strictly at 20 pts
                </span>
              </div>

              <div className="bg-slate-50 dark:bg-white/[0.03] border border-border/70 rounded-xl p-3">
                <span className="text-[10px] font-semibold uppercase text-textMuted block">Risk Severity Index</span>
                <p className={clsx(
                  'text-lg font-extrabold font-mono mt-0.5',
                  (report.scores?.riskScore ?? 0) >= 40 ? 'text-red-500' : (report.scores?.riskScore ?? 0) >= 20 ? 'text-amber-500' : 'text-emerald-500'
                )}>
                  {report.scores?.riskScore ?? 0} / 100
                </p>
                <span className="text-[10px] text-textMuted block mt-0.5">
                  {sortedRisks.length} flagged risk factor(s)
                </span>
              </div>
            </div>

            {showBreakdowns && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-border/50 text-xs">
                <div className="space-y-1.5">
                  <span className="text-[10px] font-bold uppercase text-textMuted block">Fundamental Rubric (Zero Redistribution)</span>
                  {(report.scores?.fundamentalBreakdown || []).map(dim => (
                    <div key={dim.id} className="flex items-center justify-between gap-2 py-1 border-b border-border/40 last:border-0">
                      <div className="min-w-0">
                        <p className="font-semibold text-textPrimary truncate">{dim.name}</p>
                        <p className="text-[10px] text-textMuted truncate" title={dim.rationale}>{dim.rationale}</p>
                      </div>
                      <span className={clsx('font-mono font-bold flex-shrink-0', dim.score === null ? 'text-amber-500 text-[10px]' : 'text-textPrimary')}>
                        {dim.score === null ? `N/D (${dim.maxPoints})` : `${dim.score}/${dim.maxPoints}`}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="space-y-1.5">
                  <span className="text-[10px] font-bold uppercase text-textMuted block">Listing Demand & Sentiment Rubric</span>
                  {(report.scores?.listingBreakdown || []).map(dim => (
                    <div key={dim.id} className="flex items-center justify-between gap-2 py-1 border-b border-border/40 last:border-0">
                      <div className="min-w-0">
                        <p className="font-semibold text-textPrimary truncate">{dim.name}</p>
                        <p className="text-[10px] text-textMuted truncate" title={dim.rationale}>{dim.rationale}</p>
                      </div>
                      <span className={clsx('font-mono font-bold flex-shrink-0', dim.score === null ? 'text-amber-500 text-[10px]' : 'text-textPrimary')}>
                        {dim.score === null ? `N/D (${dim.maxPoints})` : `${dim.score}/${dim.maxPoints}`}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* 3. Clickable Provenance Inspector Drawer (when any [EV_*] badge clicked) */}
          {selectedEvidence && (
            <div className="bg-primary/5 border border-primary/30 rounded-2xl p-3.5 text-xs space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-mono font-bold text-primary">
                  Evidence Record: {selectedEvidence.evidenceId}
                </span>
                <button
                  type="button"
                  onClick={() => setActiveEvidenceId(null)}
                  className="text-[11px] font-semibold text-textMuted hover:text-textPrimary"
                >
                  Dismiss
                </button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                <div>
                  <span className="text-[10px] text-textMuted block">Verified Value</span>
                  <span className="font-bold text-textPrimary">{selectedEvidence.displayValue}</span>
                </div>
                <div>
                  <span className="text-[10px] text-textMuted block">Source Authority</span>
                  <span className="font-semibold text-textPrimary">{selectedEvidence.sourceName}</span>
                </div>
                <div>
                  <span className="text-[10px] text-textMuted block">Period / Basis</span>
                  <span className="font-semibold text-textPrimary">
                    {[selectedEvidence.period, selectedEvidence.reportingBasis].filter(Boolean).join(' • ') || 'Current Issue'}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-textMuted block">Verification</span>
                  <span className="font-semibold text-textPrimary capitalize">
                    {String(selectedEvidence.verificationStatus || '').replace(/_/g, ' ')}
                  </span>
                </div>
              </div>
              {selectedEvidence.sourceUrl && (
                <a
                  href={selectedEvidence.sourceUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary hover:underline pt-1"
                >
                  Open Original Filing / Source <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>
          )}

          {/* 4. Risk Red Flags FIRST (Displayed prominently above positive analysis) */}
          {sortedRisks.length > 0 && (
            <div className="bg-slate-50/70 dark:bg-white/[0.02] border border-red-500/20 rounded-2xl p-4 space-y-2.5">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-red-500" />
                <h4 className="text-xs font-bold uppercase tracking-wider text-textPrimary">
                  Risk & Red-Flag Audit ({sortedRisks.length})
                </h4>
              </div>
              <div className="space-y-2">
                {sortedRisks.map((risk, idx) => (
                  <div key={idx} className="bg-surface border border-border/70 rounded-xl p-3 space-y-1 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <div className="flex items-center gap-2">
                        <span className={clsx('text-[9px] font-bold uppercase px-1.5 py-0.5 rounded', getRiskBadgeTone(risk.severity))}>
                          {risk.severity}
                        </span>
                        <span className="font-bold text-textPrimary">{risk.title}</span>
                      </div>
                      <span className="text-[10px] text-textMuted font-mono">{risk.category}</span>
                    </div>
                    <p className="text-textMuted leading-relaxed">
                      {risk.detail}
                      {renderEvidenceChips(risk.evidenceIds)}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 5. Executive Summary (3–5 Findings with Facts vs Interpretation pills & clickable sources) */}
          <div className="bg-surface border border-border/80 rounded-2xl p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-primary" />
                <h4 className="text-xs font-bold uppercase tracking-wider text-textPrimary">
                  Executive Summary (Facts vs Analyst View)
                </h4>
              </div>
              <span className="text-[10px] text-textMuted">Click any [EV] badge to inspect source</span>
            </div>
            <div className="space-y-2">
              {(report.executiveSummary || []).map((pt, idx) => (
                <div key={idx} className="flex items-start gap-2.5 text-xs bg-slate-50/70 dark:bg-white/[0.02] p-2.5 rounded-xl border border-border/50">
                  <PointTypeBadge type={pt.pointType} />
                  <p className="text-textPrimary leading-relaxed">
                    {pt.statement}
                    {renderEvidenceChips(pt.evidenceIds)}
                  </p>
                </div>
              ))}
            </div>
          </div>

          {/* 6. Horizon Guidance & Deep Research Assessment */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="bg-slate-50/70 dark:bg-white/[0.02] border border-border/80 rounded-2xl p-4 space-y-2 text-xs">
              <div className="flex items-center gap-2 text-textPrimary font-bold">
                <TrendingUp className="w-4 h-4 text-primary" />
                <span>For Listing-Gain Traders</span>
              </div>
              <p className="text-textMuted leading-relaxed">{report.verdict?.forListingTraders}</p>
            </div>
            <div className="bg-slate-50/70 dark:bg-white/[0.02] border border-border/80 rounded-2xl p-4 space-y-2 text-xs">
              <div className="flex items-center gap-2 text-textPrimary font-bold">
                <ShieldCheck className="w-4 h-4 text-emerald-500" />
                <span>For Long-Term Investors (3–5 Yrs)</span>
              </div>
              <p className="text-textMuted leading-relaxed">{report.verdict?.forLongTermInvestors}</p>
            </div>
          </div>

          {/* 7. Detailed Pillar Review */}
          <div className="bg-surface border border-border/80 rounded-2xl p-4 space-y-3 text-xs">
            <h4 className="text-xs font-bold uppercase tracking-wider text-textPrimary flex items-center gap-2">
              <Layers className="w-4 h-4 text-primary" />
              Fundamental & Demand Research Dossier
              {renderEvidenceChips(report.fundamentalAssessment?.evidenceIds)}
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <span className="font-bold text-textPrimary block">Business Model & Edge</span>
                <p className="text-textMuted leading-relaxed">{report.fundamentalAssessment?.businessModelThesis}</p>
              </div>
              <div className="space-y-1">
                <span className="font-bold text-textPrimary block">Revenue & Profit Quality</span>
                <p className="text-textMuted leading-relaxed">{report.fundamentalAssessment?.revenueAndProfitQuality}</p>
              </div>
              <div className="space-y-1">
                <span className="font-bold text-textPrimary block">Balance Sheet & Cash Conversion</span>
                <p className="text-textMuted leading-relaxed">{report.fundamentalAssessment?.balanceSheetAndCashFlow}</p>
              </div>
              <div className="space-y-1">
                <span className="font-bold text-textPrimary block">Peer Valuation & Issue Objects</span>
                <p className="text-textMuted leading-relaxed">
                  {report.fundamentalAssessment?.valuationVsPeers} {report.fundamentalAssessment?.promoterAndObjects}
                </p>
              </div>
            </div>
            <div className="pt-2 border-t border-border/50 grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <span className="font-bold text-textPrimary block">Subscription & Allocation Context</span>
                <p className="text-textMuted leading-relaxed">{report.demandAndGmpInterpretation?.subscriptionTakeaway}</p>
              </div>
              <div>
                <span className="font-bold text-textPrimary block">GMP Reality Check</span>
                <p className="text-textMuted leading-relaxed">
                  {report.demandAndGmpInterpretation?.gmpCaveatAndContext}
                  {renderEvidenceChips(report.demandAndGmpInterpretation?.evidenceIds)}
                </p>
              </div>
            </div>
          </div>

          {/* 8. Separated GMP Reference vs Fundamental Valuation Scenarios */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            <div className="bg-slate-50 dark:bg-white/[0.03] border border-border/80 rounded-2xl p-4 space-y-1.5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-textMuted block">
                Unofficial GMP Reference
              </span>
              {report.listingScenarios?.gmpImplied?.available ? (
                <>
                  <p className="text-lg font-extrabold font-mono text-textPrimary">
                    ₹{report.listingScenarios.gmpImplied.indicativePrice}{' '}
                    <span className="text-xs font-semibold text-emerald-500">
                      ({report.listingScenarios.gmpImplied.pctChange >= 0 ? '+' : ''}{report.listingScenarios.gmpImplied.pctChange}%)
                    </span>
                  </p>
                  <p className="text-[10px] text-amber-600 dark:text-amber-400">
                    {report.listingScenarios.gmpImplied.disclaimer}
                  </p>
                </>
              ) : (
                <p className="text-textMuted">Unavailable</p>
              )}
            </div>

            <div className="md:col-span-2 bg-slate-50 dark:bg-white/[0.03] border border-border/80 rounded-2xl p-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase tracking-wider text-textMuted">
                  Deterministic Valuation Scenarios (Peer Multiple Model)
                </span>
                <span className="text-[10px] font-mono text-primary font-semibold">
                  {report.peerComparison?.valuationVerdict}
                </span>
              </div>

              {report.listingScenarios?.fundamentalScenarios?.estimable ? (
                <div className="grid grid-cols-3 gap-2">
                  {['bearish', 'base', 'bullish'].map(key => {
                    const sc = report.listingScenarios.fundamentalScenarios[key];
                    return (
                      <div key={key} className="bg-surface border border-border/60 rounded-xl p-2.5">
                        <span className="text-[10px] uppercase font-bold text-textMuted block">{key}</span>
                        <p className="font-mono font-bold text-sm text-textPrimary">₹{sc?.price}</p>
                        <span className={clsx('text-[10px] font-semibold', (sc?.pctVsIssue ?? 0) >= 0 ? 'text-emerald-500' : 'text-red-500')}>
                          {(sc?.pctVsIssue ?? 0) >= 0 ? '+' : ''}{sc?.pctVsIssue}% vs Issue
                        </span>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="bg-surface border border-border/60 rounded-xl p-3 text-textMuted">
                  <strong className="text-textPrimary">Not Estimable:</strong>{' '}
                  {report.listingScenarios?.fundamentalScenarios?.reason}
                </div>
              )}
            </div>
          </div>

          {/* 9. Explicit Missing Disclosures & Limitations */}
          {(report.analysisLimitations?.length > 0 || report.dataConfidence?.conflicts?.length > 0) && (
            <div className="bg-amber-500/5 border border-amber-500/20 rounded-2xl p-4 space-y-2 text-xs">
              <div className="flex items-center gap-2 text-amber-600 dark:text-amber-400 font-bold">
                <Info className="w-4 h-4" />
                <span>Missing Disclosures, Data Limitations & Reconciliations</span>
              </div>
              {report.dataConfidence?.conflicts?.length > 0 && (
                <ul className="list-disc pl-4 space-y-1 text-red-600 dark:text-red-400">
                  {report.dataConfidence.conflicts.map((c, idx) => (
                    <li key={idx}>
                      <strong>{c.field}:</strong> {c.sourceA} ({c.valueA}) vs {c.sourceB} ({c.valueB})
                    </li>
                  ))}
                </ul>
              )}
              <ul className="list-disc pl-4 space-y-1 text-textMuted">
                {report.analysisLimitations.map((lim, idx) => (
                  <li key={idx}>{lim}</li>
                ))}
              </ul>
            </div>
          )}

          {/* 10. Honest Provenance & Telemetry Footer */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-textMuted px-1 pt-1 border-t border-border/50 font-mono">
            <span className="inline-flex items-center gap-1">
              <Clock className="w-3 h-3" />
              Data As Of: {report.meta?.dataAsOf ? new Date(report.meta.dataAsOf).toLocaleString('en-IN') : 'Live'}
            </span>
            <span>
              Model: {report.meta?.modelVersion} | Ruleset: {report.meta?.rulesetVersion} | Allotment: {report.meta?.allotmentRulesVersion}
            </span>
            <span>
              {report.meta?.cacheHit ? `Cached (${report.meta.cacheLayer})` : `Generated in ${report.meta?.latencyMs}ms`}
            </span>
          </div>
        </div>
      )}

      {upgradePrompt && (
        <UpgradePromptModal
          errorData={upgradePrompt}
          onClose={() => setUpgradePrompt(null)}
        />
      )}
    </div>
  );
}
