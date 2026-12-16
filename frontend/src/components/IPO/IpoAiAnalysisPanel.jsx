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
  Users,
  BarChart3,
  Building2,
} from 'lucide-react';
import clsx from 'clsx';
import { apiClient } from '../../services/apiClient';
import UpgradePromptModal from '../Plans/UpgradePromptModal';

function getActionTone(action = '') {
  const s = String(action).toLowerCase();
  if (s.includes('strong apply')) return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30';
  if (s.includes('apply')) return 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/25';
  if (s.includes('avoid') || s.includes('insufficient')) return 'bg-red-500/10 text-red-700 dark:text-red-400 border-red-500/25';
  return 'bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/25';
}

function getEvidenceTone(status = '') {
  if (status === 'Verified') return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-500/30';
  if (status === 'Partially Verified') return 'bg-amber-500/15 text-amber-700 dark:text-amber-400 border-amber-500/30';
  return 'bg-red-500/15 text-red-700 dark:text-red-400 border-red-500/30';
}

function getRiskBadgeTone(severity = '') {
  if (severity === 'Critical') return 'bg-red-600 text-white';
  if (severity === 'High') return 'bg-red-500/15 text-red-600 dark:text-red-400 border border-red-500/30';
  if (severity === 'Medium') return 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30';
  return 'bg-slate-200 dark:bg-white/10 text-textMuted';
}

function PointTypeBadge({ type }) {
  const map = {
    confirmed_fact: { label: 'Verified Fact', cls: 'bg-sky-500/15 text-sky-700 dark:text-sky-400 border border-sky-500/25' },
    calculated_metric: { label: 'Calc Metric', cls: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-400 border border-indigo-500/25' },
    interpretation: { label: 'Analyst View', cls: 'bg-primary/15 text-primary border border-primary/25' },
    risk: { label: 'Risk Signal', cls: 'bg-red-500/15 text-red-700 dark:text-red-400 border border-red-500/25' },
  };
  const cfg = map[type] || { label: 'Finding', cls: 'bg-slate-200 dark:bg-white/10 text-textMuted' };
  return (
    <span className={clsx('text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded-md flex-shrink-0 whitespace-nowrap', cfg.cls)}>
      {cfg.label}
    </span>
  );
}

export default function IpoAiAnalysisPanel({ ipo, cachedReports, onReportCached }) {
  const [objective, setObjective] = useState('balanced');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [report, setReport] = useState(() => cachedReports?.[`${ipo?.company_name}:balanced`] || null);
  const [activeEvidenceId, setActiveEvidenceId] = useState(null);
  const [showBreakdowns, setShowBreakdowns] = useState(false);
  const [upgradePrompt, setUpgradePrompt] = useState(null);

  useEffect(() => {
    const cached = cachedReports?.[`${ipo?.company_name}:${objective}`] || null;
    setReport(cached);
    setError(null);
    setActiveEvidenceId(null);
  }, [ipo?.company_name, objective, cachedReports]);

  const runAnalysis = useCallback(async (selectedObj = objective, forceRefresh = false) => {
    if (!ipo?.company_name) return;
    setLoading(true);
    setError(null);
    try {
      // Zero-Trust request contract: ONLY verified identifiers + investor objective
      const data = await apiClient.post('/api/market/ipo-analyze', {
        ipoId: ipo.chittorgarh_id ? `chittorgarh:${ipo.chittorgarh_id}` : undefined,
        symbol: ipo.nse_symbol || ipo.symbol || undefined,
        companyName: ipo.company_name,
        exchangeHint: ipo.listing_exch || (ipo.is_sme ? 'SME' : 'MAINBOARD'),
        objective: selectedObj,
        forceRefresh,
      });

      if (!data?.success) {
        setError({
          code: data?.error || 'ANALYSIS_ERROR',
          message: data?.message || 'Verification or analysis did not succeed.',
        });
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
        setError({
          code: err?.code || err?.data?.error || 'REQUEST_FAILED',
          message: err?.data?.message || err?.message || 'Unable to run institutional IPO research analysis.',
        });
      }
    } finally {
      setLoading(false);
    }
  }, [ipo, objective, onReportCached]);

  const handleObjectiveChange = (nextObj) => {
    setObjective(nextObj);
    const cached = cachedReports?.[`${ipo?.company_name}:${nextObj}`] || null;
    if (cached) {
      setReport(cached);
    } else if (report) {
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
              'text-[9px] font-mono px-1.5 py-0.5 rounded border transition-colors cursor-pointer',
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

  // Prioritize Critical/High risks visibly before positive commentary (immutable sort)
  const sortedRisks = report?.riskRedFlags
    ? [...report.riskRedFlags].sort((a, b) => {
        const order = { Critical: 0, High: 1, Medium: 2, Low: 3 };
        return (order[a.severity] ?? 4) - (order[b.severity] ?? 4);
      })
    : [];

  const allotmentCats = report?.allotmentMechanics
    ? [
        report.allotmentMechanics.retail,
        report.allotmentMechanics.shni,
        report.allotmentMechanics.bhni,
        report.allotmentMechanics.nii,
      ].filter(Boolean)
    : [];

  return (
    <div className="space-y-4 min-w-0">
      {/* Objective Selector & Action Header (Mobile-first stacking -> Desktop horizontal bar) */}
      <div className="bg-slate-50/90 dark:bg-white/[0.025] border border-border/80 rounded-2xl p-3.5 sm:p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Sparkles className="w-4 h-4 text-primary flex-shrink-0" />
            <h3 className="text-xs sm:text-sm font-bold tracking-tight text-textPrimary">
              Tatvarth Institutional AI Analyst
            </h3>
            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-primary/10 text-primary border border-primary/20">
              Zero-Trust Evidence
            </span>
          </div>
          <p className="text-[11px] text-textMuted leading-snug">
            Cross-verifies exchange bid books, RHP financials & peer multiples with strict source provenance.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 flex-shrink-0">
          <div className="grid grid-cols-3 sm:inline-flex rounded-xl bg-slate-200/70 dark:bg-white/5 p-0.5 border border-border/60">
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
                  'px-2.5 py-1.5 sm:py-1 rounded-lg text-[11px] font-semibold transition-all text-center whitespace-nowrap',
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
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 sm:py-1.5 rounded-xl bg-primary hover:bg-primary/90 text-white text-xs font-bold shadow-sm shadow-primary/20 transition-all disabled:opacity-60 whitespace-nowrap"
          >
            {loading ? (
              <>
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                <span>Analyzing...</span>
              </>
            ) : report ? (
              <>
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Refresh Live AI</span>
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

      {/* Honest Single Loading Indicator (Zero simulated fake progress steps) */}
      {loading && (
        <div className="bg-surface border border-border/80 rounded-2xl p-6 sm:p-10 flex flex-col items-center justify-center text-center space-y-2.5">
          <RefreshCw className="w-6 h-6 text-primary animate-spin" />
          <p className="text-xs sm:text-sm font-semibold text-textPrimary">
            Verifying exchange identity, restated financials, and sector peers...
          </p>
          <p className="text-[11px] text-textMuted max-w-md">
            Running deterministic reconciliation checks (REC_01–05) and strict evidence-cited synthesis.
          </p>
        </div>
      )}

      {/* Clean Diagnostic Error Card with Retry CTA */}
      {!loading && error && (
        <div className="bg-red-500/10 border border-red-500/25 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <AlertCircle className="w-5 h-5 text-red-500 mt-0.5 flex-shrink-0" />
            <div className="space-y-1 text-xs min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <p className="font-bold text-red-600 dark:text-red-400">Verification / Analysis Incomplete</p>
                {error.code && (
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-red-500/15 text-red-600 dark:text-red-300">
                    {error.code}
                  </span>
                )}
              </div>
              <p className="text-textPrimary break-words">{error.message}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => runAnalysis(objective, true)}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-surface border border-border hover:border-primary/40 text-xs font-semibold text-textPrimary transition-colors flex-shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Retry
          </button>
        </div>
      )}

      {/* Initial Pre-Analyze Launch Card */}
      {!loading && !error && !report && (
        <div className="bg-slate-50/50 dark:bg-white/[0.015] border border-dashed border-border rounded-2xl p-6 sm:p-10 text-center space-y-3.5">
          <div className="w-12 h-12 rounded-2xl bg-primary/10 border border-primary/20 flex items-center justify-center mx-auto">
            <FileSearch className="w-6 h-6 text-primary" />
          </div>
          <div className="max-w-lg mx-auto space-y-1.5">
            <p className="text-sm sm:text-base font-bold text-textPrimary">
              Institutional Research Audit for {ipo?.company_name}
            </p>
            <p className="text-xs text-textMuted leading-relaxed">
              Computes a strict 100-point Fundamental Score without missing-metric redistribution, caps grey market influence, validates SEBI allotment mechanics, and cites verified RHP evidence IDs.
            </p>
          </div>
          <button
            type="button"
            onClick={() => runAnalysis(objective, false)}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-primary hover:bg-primary/90 text-white text-xs font-bold shadow-md shadow-primary/20 transition-all"
          >
            <Sparkles className="w-4 h-4" />
            <span>Analyze IPO Now</span>
          </button>
        </div>
      )}

      {/* Full Verified Institutional Report */}
      {!loading && report && (
        <div className="space-y-4">
          {/* 1. Primary Verdict & Evidence Confidence Grid */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className={clsx('md:col-span-2 rounded-2xl p-4 sm:p-5 border space-y-3 min-w-0', getActionTone(report.verdict?.shouldApply))}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[10px] font-bold uppercase tracking-wider opacity-85">
                  Institutional Recommendation • {String(report.meta?.objective || 'balanced').replace('_', ' ')} Mode
                </span>
                {report.verdict?.criticalRiskOverride && (
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-red-600 text-white">
                    Risk Override Active
                  </span>
                )}
              </div>
              <h4 className="text-lg sm:text-xl font-extrabold tracking-tight leading-snug break-words">
                {report.verdict?.shouldApply}
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-0.5 text-xs">
                <div className="bg-surface/80 dark:bg-black/30 rounded-xl p-2.5 sm:p-3 border border-border/60">
                  <span className="text-[10px] font-bold uppercase text-textMuted block mb-0.5">Fundamental Quality</span>
                  <span className="font-bold text-textPrimary">{report.verdict?.fundamentalVerdict}</span>
                </div>
                <div className="bg-surface/80 dark:bg-black/30 rounded-xl p-2.5 sm:p-3 border border-border/60">
                  <span className="text-[10px] font-bold uppercase text-textMuted block mb-0.5">Listing Sentiment</span>
                  <span className="font-bold text-textPrimary">{report.verdict?.listingVerdict}</span>
                </div>
              </div>
            </div>

            <div className={clsx('rounded-2xl p-4 sm:p-5 border flex flex-col justify-between space-y-2.5 min-w-0', getEvidenceTone(report.dataConfidence?.evidenceStatus))}>
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase tracking-wider opacity-85">Data Confidence</span>
                <Database className="w-4 h-4 opacity-80 flex-shrink-0" />
              </div>
              <div>
                <p className="text-base sm:text-lg font-extrabold">{report.dataConfidence?.evidenceStatus}</p>
                <div className="grid grid-cols-2 gap-2 text-xs mt-2">
                  <div className="bg-surface/60 dark:bg-black/25 rounded-lg p-2 border border-border/40">
                    <span className="text-[10px] text-textMuted block">Confidence</span>
                    <span className="font-bold font-mono">{report.dataConfidence?.confidenceScore ?? 0}/100</span>
                  </div>
                  <div className="bg-surface/60 dark:bg-black/25 rounded-lg p-2 border border-border/40">
                    <span className="text-[10px] text-textMuted block">Coverage</span>
                    <span className="font-bold font-mono">{report.dataConfidence?.coveragePercentage ?? 0}%</span>
                  </div>
                </div>
              </div>
              <p className="text-[10px] opacity-90 truncate" title={(report.dataConfidence?.sourcesUsed || []).join(', ')}>
                Sources: {(report.dataConfidence?.sourcesUsed || []).join(' • ') || 'None'}
              </p>
            </div>
          </div>

          {/* 2. Separated Deterministic Scores */}
          <div className="bg-surface border border-border/80 rounded-2xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Scale className="w-4 h-4 text-primary" />
                <h4 className="text-xs font-bold uppercase tracking-wider text-textPrimary">
                  Deterministic Quantitative Scores
                </h4>
              </div>
              <button
                type="button"
                onClick={() => setShowBreakdowns(v => !v)}
                className="text-[11px] font-semibold text-primary hover:underline inline-flex items-center gap-1"
              >
                <span>{showBreakdowns ? 'Hide Rubric' : 'Inspect 100-Pt Rubric'}</span>
                {showBreakdowns ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 sm:gap-3">
              <div className="bg-slate-50 dark:bg-white/[0.03] border border-border/70 rounded-xl p-3">
                <span className="text-[10px] font-semibold uppercase text-textMuted block">Fundamental Score</span>
                <p className="text-lg sm:text-xl font-extrabold font-mono text-textPrimary mt-0.5">
                  {report.scores?.fundamentalScore != null ? `${report.scores.fundamentalScore} / 100` : 'Not Scorable'}
                </p>
                <span className="text-[10px] text-textMuted block mt-0.5">
                  {report.scores?.scorableMaxPoints ?? 0} verifiable pts ({report.scores?.unscoredMaxPoints ?? 0} undisclosed)
                </span>
              </div>

              <div className="bg-slate-50 dark:bg-white/[0.03] border border-border/70 rounded-xl p-3">
                <span className="text-[10px] font-semibold uppercase text-textMuted block">
                  Listing Demand ({report.scores?.listingSubscriptionStatus || 'live'})
                </span>
                <p className="text-lg sm:text-xl font-extrabold font-mono text-textPrimary mt-0.5">
                  {report.scores?.listingScore != null ? `${report.scores.listingScore} / 100` : 'Not Scorable'}
                </p>
                <span className="text-[10px] text-textMuted block mt-0.5">
                  GMP weight capped strictly ≤ 20 pts
                </span>
              </div>

              <div className="bg-slate-50 dark:bg-white/[0.03] border border-border/70 rounded-xl p-3">
                <span className="text-[10px] font-semibold uppercase text-textMuted block">Risk Severity Index</span>
                <p className={clsx(
                  'text-lg sm:text-xl font-extrabold font-mono mt-0.5',
                  (report.scores?.riskScore ?? 0) >= 40 ? 'text-red-500' : (report.scores?.riskScore ?? 0) >= 20 ? 'text-amber-500' : 'text-emerald-500'
                )}>
                  {report.scores?.riskScore ?? 0} / 100
                </p>
                <span className="text-[10px] text-textMuted block mt-0.5">
                  {sortedRisks.length} flagged factor(s)
                </span>
              </div>
            </div>

            {showBreakdowns && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-3 border-t border-border/50 text-xs">
                <div className="space-y-1.5 min-w-0">
                  <span className="text-[10px] font-bold uppercase text-textMuted block">Fundamental Rubric (Zero Redistribution)</span>
                  {(report.scores?.fundamentalBreakdown || []).map(dim => (
                    <div key={dim.id} className="flex items-start justify-between gap-2 py-1.5 border-b border-border/40 last:border-0">
                      <div className="min-w-0">
                        <p className="font-semibold text-textPrimary">{dim.name}</p>
                        <p className="text-[10px] text-textMuted leading-snug">{dim.rationale}</p>
                      </div>
                      <span className={clsx('font-mono font-bold flex-shrink-0 whitespace-nowrap', dim.score === null ? 'text-amber-500 text-[10px]' : 'text-textPrimary')}>
                        {dim.score === null ? `N/D (${dim.maxPoints})` : `${dim.score}/${dim.maxPoints}`}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="space-y-1.5 min-w-0">
                  <span className="text-[10px] font-bold uppercase text-textMuted block">Listing Demand & Sentiment Rubric</span>
                  {(report.scores?.listingBreakdown || []).map(dim => (
                    <div key={dim.id} className="flex items-start justify-between gap-2 py-1.5 border-b border-border/40 last:border-0">
                      <div className="min-w-0">
                        <p className="font-semibold text-textPrimary">{dim.name}</p>
                        <p className="text-[10px] text-textMuted leading-snug">{dim.rationale}</p>
                      </div>
                      <span className={clsx('font-mono font-bold flex-shrink-0 whitespace-nowrap', dim.score === null ? 'text-amber-500 text-[10px]' : 'text-textPrimary')}>
                        {dim.score === null ? `N/D (${dim.maxPoints})` : `${dim.score}/${dim.maxPoints}`}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* 3. Interactive Source Provenance Drawer */}
          {selectedEvidence && (
            <div className="bg-primary/5 border border-primary/30 rounded-2xl p-3.5 sm:p-4 text-xs space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono font-bold text-primary break-all">
                  Verified Source Record • {selectedEvidence.evidenceId}
                </span>
                <button
                  type="button"
                  onClick={() => setActiveEvidenceId(null)}
                  className="text-[11px] font-semibold text-textMuted hover:text-textPrimary flex-shrink-0"
                >
                  Close
                </button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1">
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
                  <span className="text-[10px] text-textMuted block">Verification Status</span>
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
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary hover:underline pt-0.5"
                >
                  Open Original Filing / Source <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>
          )}

          {/* 4. Risk Red Flags FIRST (Ranked highest severity first) */}
          {sortedRisks.length > 0 && (
            <div className="bg-slate-50/70 dark:bg-white/[0.02] border border-red-500/20 rounded-2xl p-4 space-y-2.5">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-red-500 flex-shrink-0" />
                <h4 className="text-xs font-bold uppercase tracking-wider text-textPrimary">
                  Risk & Red-Flag Audit ({sortedRisks.length})
                </h4>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {sortedRisks.map((risk, idx) => (
                  <div key={idx} className="bg-surface border border-border/70 rounded-xl p-3 space-y-1.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className={clsx('text-[9px] font-bold uppercase px-1.5 py-0.5 rounded flex-shrink-0', getRiskBadgeTone(risk.severity))}>
                          {risk.severity}
                        </span>
                        <span className="font-bold text-textPrimary truncate">{risk.title}</span>
                      </div>
                      <span className="text-[10px] text-textMuted font-mono flex-shrink-0">{risk.category}</span>
                    </div>
                    <p className="text-textMuted leading-relaxed break-words">
                      {risk.detail}
                      {renderEvidenceChips(risk.evidenceIds)}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 5. Executive Summary (Facts vs Analyst View) */}
          <div className="bg-surface border border-border/80 rounded-2xl p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-primary" />
                <h4 className="text-xs font-bold uppercase tracking-wider text-textPrimary">
                  Executive Findings (Click [ID] for Provenance)
                </h4>
              </div>
            </div>
            <div className="space-y-2">
              {(report.executiveSummary || []).map((pt, idx) => (
                <div key={idx} className="flex flex-col sm:flex-row sm:items-start gap-2 text-xs bg-slate-50/70 dark:bg-white/[0.02] p-3 rounded-xl border border-border/50">
                  <div className="pt-0.5">
                    <PointTypeBadge type={pt.pointType} />
                  </div>
                  <p className="text-textPrimary leading-relaxed break-words">
                    {pt.statement}
                    {renderEvidenceChips(pt.evidenceIds)}
                  </p>
                </div>
              ))}
            </div>
          </div>

          {/* 6. Horizon Guidance */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="bg-slate-50/70 dark:bg-white/[0.02] border border-border/80 rounded-2xl p-4 space-y-2 text-xs">
              <div className="flex items-center gap-2 text-textPrimary font-bold">
                <TrendingUp className="w-4 h-4 text-primary" />
                <span>Listing-Gain Horizon</span>
              </div>
              <p className="text-textMuted leading-relaxed">{report.verdict?.forListingTraders}</p>
            </div>
            <div className="bg-slate-50/70 dark:bg-white/[0.02] border border-border/80 rounded-2xl p-4 space-y-2 text-xs">
              <div className="flex items-center gap-2 text-textPrimary font-bold">
                <ShieldCheck className="w-4 h-4 text-emerald-500" />
                <span>Long-Term Horizon (3–5 Yrs)</span>
              </div>
              <p className="text-textMuted leading-relaxed">{report.verdict?.forLongTermInvestors}</p>
            </div>
          </div>

          {/* 7. Audited 12M Restated Financials Table */}
          {report.financialPeriods?.fullFiscalYears?.length > 0 && (
            <div className="bg-surface border border-border/80 rounded-2xl p-4 space-y-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <BarChart3 className="w-4 h-4 text-primary" />
                  <h4 className="text-xs font-bold uppercase tracking-wider text-textPrimary">
                    Restated 12M Fiscal Trajectory ({report.financialPeriods.reportingBasis})
                  </h4>
                </div>
                {report.financialPeriods.stubPeriods?.length > 0 && (
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20">
                    {report.financialPeriods.stubPeriods[0].months}M stub excluded from P/E & YoY
                  </span>
                )}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse min-w-[440px]">
                  <thead>
                    <tr className="border-b border-border/60 text-[10px] uppercase text-textMuted">
                      <th className="py-1.5 pr-3">Fiscal Period</th>
                      <th className="py-1.5 px-2 text-right">Revenue</th>
                      <th className="py-1.5 px-2 text-right">EBITDA</th>
                      <th className="py-1.5 px-2 text-right">PAT</th>
                      <th className="py-1.5 px-2 text-right">Net Worth</th>
                      <th className="py-1.5 pl-2 text-right">Borrowing</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/40 font-mono">
                    {report.financialPeriods.fullFiscalYears.map((fy, i) => (
                      <tr key={i} className="hover:bg-slate-50/60 dark:hover:bg-white/[0.02]">
                        <td className="py-2 pr-3 font-sans font-semibold text-textPrimary">{fy.periodLabel}</td>
                        <td className="py-2 px-2 text-right text-textPrimary">{fy.totalIncomeCr?.displayValue}</td>
                        <td className="py-2 px-2 text-right text-textPrimary">{fy.ebitdaCr?.displayValue}</td>
                        <td className="py-2 px-2 text-right font-bold text-textPrimary">{fy.patCr?.displayValue}</td>
                        <td className="py-2 px-2 text-right text-textMuted">{fy.netWorthCr?.displayValue}</td>
                        <td className="py-2 pl-2 text-right text-textMuted">{fy.totalBorrowingCr?.displayValue}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 8. Detailed Pillar Research Dossier */}
          <div className="bg-surface border border-border/80 rounded-2xl p-4 space-y-3 text-xs">
            <h4 className="text-xs font-bold uppercase tracking-wider text-textPrimary flex flex-wrap items-center gap-2">
              <Layers className="w-4 h-4 text-primary" />
              <span>Fundamental & Demand Research Dossier</span>
              {renderEvidenceChips(report.fundamentalAssessment?.evidenceIds)}
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="space-y-1 bg-slate-50/60 dark:bg-white/[0.02] p-3 rounded-xl border border-border/40">
                <span className="font-bold text-textPrimary block">Business Model & Edge</span>
                <p className="text-textMuted leading-relaxed">{report.fundamentalAssessment?.businessModelThesis}</p>
              </div>
              <div className="space-y-1 bg-slate-50/60 dark:bg-white/[0.02] p-3 rounded-xl border border-border/40">
                <span className="font-bold text-textPrimary block">Revenue & Profit Quality</span>
                <p className="text-textMuted leading-relaxed">{report.fundamentalAssessment?.revenueAndProfitQuality}</p>
              </div>
              <div className="space-y-1 bg-slate-50/60 dark:bg-white/[0.02] p-3 rounded-xl border border-border/40">
                <span className="font-bold text-textPrimary block">Balance Sheet & Cash Flow</span>
                <p className="text-textMuted leading-relaxed">{report.fundamentalAssessment?.balanceSheetAndCashFlow}</p>
              </div>
              <div className="space-y-1 bg-slate-50/60 dark:bg-white/[0.02] p-3 rounded-xl border border-border/40">
                <span className="font-bold text-textPrimary block">Peer Valuation & Issue Objects</span>
                <p className="text-textMuted leading-relaxed">
                  {report.fundamentalAssessment?.valuationVsPeers} {report.fundamentalAssessment?.promoterAndObjects}
                </p>
              </div>
            </div>
            <div className="pt-2 border-t border-border/50 grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <span className="font-bold text-textPrimary block mb-0.5">Subscription & Demand Readout</span>
                <p className="text-textMuted leading-relaxed">{report.demandAndGmpInterpretation?.subscriptionTakeaway}</p>
              </div>
              <div>
                <span className="font-bold text-textPrimary block mb-0.5">GMP Caveat & Sentiment</span>
                <p className="text-textMuted leading-relaxed">
                  {report.demandAndGmpInterpretation?.gmpCaveatAndContext}
                  {renderEvidenceChips(report.demandAndGmpInterpretation?.evidenceIds)}
                </p>
              </div>
            </div>
          </div>

          {/* 9. Separated Unofficial GMP Reference vs Deterministic Valuation Scenarios */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            <div className="bg-slate-50 dark:bg-white/[0.03] border border-border/80 rounded-2xl p-4 space-y-1.5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-textMuted block">
                Unofficial GMP Reference
              </span>
              {report.listingScenarios?.gmpImplied?.available ? (
                <>
                  <p className="text-lg font-extrabold font-mono text-textPrimary">
                    ₹{report.listingScenarios.gmpImplied.indicativePrice}{' '}
                    <span className={clsx('text-xs font-semibold', report.listingScenarios.gmpImplied.pctChange >= 0 ? 'text-emerald-500' : 'text-red-500')}>
                      ({report.listingScenarios.gmpImplied.pctChange >= 0 ? '+' : ''}{report.listingScenarios.gmpImplied.pctChange}%)
                    </span>
                  </p>
                  <p className="text-[10px] text-amber-600 dark:text-amber-400 leading-snug">
                    {report.listingScenarios.gmpImplied.disclaimer}
                  </p>
                </>
              ) : (
                <p className="text-textMuted">No active grey market quote available.</p>
              )}
            </div>

            <div className="md:col-span-2 bg-slate-50 dark:bg-white/[0.03] border border-border/80 rounded-2xl p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[10px] font-bold uppercase tracking-wider text-textMuted">
                  Peer Multiple Valuation Scenarios
                </span>
                <span className="text-[10px] font-mono text-primary font-bold">
                  {report.peerComparison?.valuationVerdict}
                </span>
              </div>

              {report.listingScenarios?.fundamentalScenarios?.estimable ? (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {['bearish', 'base', 'bullish'].map(key => {
                    const sc = report.listingScenarios.fundamentalScenarios[key];
                    return (
                      <div key={key} className="bg-surface border border-border/60 rounded-xl p-2.5">
                        <span className="text-[10px] uppercase font-bold text-textMuted block">{key} Case</span>
                        <p className="font-mono font-bold text-sm text-textPrimary mt-0.5">₹{sc?.price}</p>
                        <span className={clsx('text-[10px] font-semibold block', (sc?.pctVsIssue ?? 0) >= 0 ? 'text-emerald-500' : 'text-red-500')}>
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

          {/* 10. Mechanism-Aware SEBI ICDR v2 Allotment Mechanics */}
          {allotmentCats.length > 0 && (
            <div className="bg-surface border border-border/80 rounded-2xl p-4 space-y-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Users className="w-4 h-4 text-primary" />
                  <h4 className="text-xs font-bold uppercase tracking-wider text-textPrimary">
                    SEBI Allotment Mechanics ({report.allotmentMechanics?.segment})
                  </h4>
                </div>
                <span className="text-[10px] font-mono text-textMuted">
                  Ruleset: {report.allotmentMechanics?.allotmentRulesVersion}
                </span>
              </div>
              <div className={clsx('grid grid-cols-1 gap-2.5', allotmentCats.length >= 3 ? 'sm:grid-cols-3' : 'sm:grid-cols-2')}>
                {allotmentCats.map((cat, idx) => (
                  <div key={idx} className="bg-slate-50/70 dark:bg-white/[0.025] border border-border/60 rounded-xl p-3 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-textPrimary">{cat.category}</span>
                      <span className="font-mono text-[10px] text-primary font-bold">
                        {cat.subscriptionMultiple > 0 ? `${cat.subscriptionMultiple}x` : 'Awaiting'}
                      </span>
                    </div>
                    <p className="font-semibold text-textPrimary text-[11px]">{cat.displayText}</p>
                    <p className="text-[10px] text-textMuted leading-snug">{cat.mechanism}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 11. Peer Cohort Strip (if any) */}
          {report.peerComparison?.peers?.length > 0 && (
            <div className="bg-surface border border-border/80 rounded-2xl p-4 space-y-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Building2 className="w-4 h-4 text-primary" />
                  <h4 className="text-xs font-bold uppercase tracking-wider text-textPrimary">
                    Controlled Industry Peers ({report.peerComparison.meaningfulPeerCount} Valid)
                  </h4>
                </div>
                {report.peerComparison.medianPeerPe != null && (
                  <span className="text-[11px] font-mono text-textMuted">
                    Median P/E: <strong className="text-textPrimary">{report.peerComparison.medianPeerPe}x</strong>
                  </span>
                )}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse min-w-[420px]">
                  <thead>
                    <tr className="border-b border-border/60 text-[10px] uppercase text-textMuted">
                      <th className="py-1.5 pr-3">Company</th>
                      <th className="py-1.5 px-2 text-right">Issue Price</th>
                      <th className="py-1.5 px-2 text-right">P/E</th>
                      <th className="py-1.5 pl-2 text-right">Listing Gain</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/40 font-mono">
                    {report.peerComparison.peers.map((p, i) => (
                      <tr key={i} className={p.excludedFromMedian ? 'opacity-60' : ''}>
                        <td className="py-2 pr-3 font-sans font-medium text-textPrimary">
                          {p.company}
                          {p.excludedFromMedian && (
                            <span className="ml-1.5 text-[9px] text-amber-500 font-normal">({p.exclusionReason})</span>
                          )}
                        </td>
                        <td className="py-2 px-2 text-right">{p.issuePrice != null ? `₹${p.issuePrice}` : '-'}</td>
                        <td className="py-2 px-2 text-right">{p.peRatio != null ? `${p.peRatio}x` : '-'}</td>
                        <td className={clsx('py-2 pl-2 text-right font-bold', (p.listingGainPct ?? 0) >= 0 ? 'text-emerald-500' : 'text-red-500')}>
                          {p.listingGainPct != null ? `${p.listingGainPct >= 0 ? '+' : ''}${p.listingGainPct}%` : '-'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 12. Missing Disclosures & Reconciliations */}
          {(report.analysisLimitations?.length > 0 || report.dataConfidence?.conflicts?.length > 0) && (
            <div className="bg-amber-500/5 border border-amber-500/20 rounded-2xl p-4 space-y-2 text-xs">
              <div className="flex items-center gap-2 text-amber-700 dark:text-amber-400 font-bold">
                <Info className="w-4 h-4 flex-shrink-0" />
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

          {/* 13. Honest Telemetry Footer */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 text-[10px] text-textMuted px-1 pt-2 border-t border-border/50 font-mono">
            <span className="inline-flex items-center gap-1">
              <Clock className="w-3 h-3" />
              Data As Of: {report.meta?.dataAsOf ? new Date(report.meta.dataAsOf).toLocaleString('en-IN') : 'Live'}
            </span>
            <span>
              Model: {report.meta?.modelVersion} • Ruleset: {report.meta?.rulesetVersion}
            </span>
            <span>
              {report.meta?.cacheHit ? `Cached (${report.meta.cacheLayer})` : `Latency: ${report.meta?.latencyMs}ms`}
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
