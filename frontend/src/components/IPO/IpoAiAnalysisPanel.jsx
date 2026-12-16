import { useState, useEffect, useCallback, useMemo } from 'react';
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
  CheckSquare,
  Square,
  FileText,
  PieChart,
  HelpCircle,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import clsx from 'clsx';
import { apiClient } from '../../services/apiClient';
import UpgradePromptModal from '../Plans/UpgradePromptModal';

const INVESTOR_CHECKLIST_ITEMS = [
  'Read the Draft / Red Herring Prospectus (RHP) risk factors section',
  'Understand the company revenue model and key customer dependencies',
  'Check at least 2–3 years of audited financials and operating profit trends',
  'Verify operating cash flow (CFO) against reported profit after tax (PAT)',
  'Review total borrowings, interest coverage, and debt-to-equity ratio',
  'Inspect how Fresh Issue proceeds will be used vs existing shareholder OFS',
  'Check promoter post-IPO holding, lock-in, and related-party transactions',
  'Compare IPO valuation (P/E, P/B) against comparable listed peers',
  'Check latest official exchange subscription demand (especially QIB & NII)',
  'Confirm minimum lot capital and match investment horizon to risk tolerance',
];

const MISSING_STATE_DEFINITIONS = [
  {
    state: 'Not Disclosed',
    desc: 'The company or exchange feed has not published this metric in the reviewed disclosure.',
    cls: 'bg-red-500/10 text-red-600 dark:text-red-400 border-red-500/20',
  },
  {
    state: 'Not Extracted',
    desc: 'The figure may exist inside the full RHP document, but has not been extracted from summary feeds yet.',
    cls: 'bg-sky-500/10 text-sky-700 dark:text-sky-400 border-sky-500/20',
  },
  {
    state: 'Not Verified',
    desc: 'A preliminary figure was observed from a secondary source without primary RHP confirmation.',
    cls: 'bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/20',
  },
  {
    state: 'Not Comparable',
    desc: 'Period length or entity basis differs (e.g., 3M/6M interim stub vs 12M full financial year).',
    cls: 'bg-slate-200 dark:bg-white/10 text-textMuted border-border/60',
  },
];

function getInvestorActionLabel(action = '') {
  const s = String(action || '').toLowerCase();
  if (s.includes('strong apply')) return 'Worth Considering (Strong)';
  if (s.includes('apply (long-term')) return 'Worth Considering';
  if (s.includes('apply (listing')) return 'Worth Considering (Listing Focus)';
  if (s.includes('avoid')) return 'Not Attractive at Current Valuation';
  if (s.includes('insufficient')) return 'Unable to Assess Reliably';
  if (s.includes('selective') || s.includes('neutral')) return 'Consider Only After Reviewing Risks';
  return action || 'Review Required';
}

function getActionTone(action = '') {
  const s = String(action).toLowerCase();
  if (s.includes('strong apply')) return 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30';
  if (s.includes('apply')) return 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/25';
  if (s.includes('avoid') || s.includes('insufficient')) return 'bg-red-500/10 text-red-700 dark:text-red-400 border-red-500/25';
  return 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/25';
}

function getEvidenceTone(status = '') {
  if (status === 'Verified') return 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/30';
  if (status === 'Partially Verified') return 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30';
  return 'bg-red-500/10 text-red-700 dark:text-red-400 border-red-500/30';
}

function getRiskBadgeTone(severity = '') {
  if (severity === 'Critical') return 'bg-red-600 text-white';
  if (severity === 'High') return 'bg-red-500/15 text-red-600 dark:text-red-400 border border-red-500/30';
  if (severity === 'Medium') return 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30';
  return 'bg-slate-200 dark:bg-white/10 text-textMuted';
}

function getMissingStateTone(state = '') {
  if (state === 'Not Disclosed') return 'bg-red-500/10 text-red-600 dark:text-red-400 border-red-500/20';
  if (state === 'Not Comparable') return 'bg-slate-200 dark:bg-white/10 text-textMuted border-border/60';
  if (state === 'Not Extracted') return 'bg-sky-500/10 text-sky-700 dark:text-sky-400 border-sky-500/20';
  if (state === 'Not Verified') return 'bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/20';
  return 'bg-slate-200 dark:bg-white/10 text-textMuted border-border/60';
}

function formatConflictName(field = '') {
  const map = {
    REC_01_ISSUE_SPLIT: 'Issue Size Breakdown Reconciliation',
    REC_02_SHP_SUM_PRE: 'Pre-IPO Shareholding Reconciliation',
    REC_02_SHP_SUM_POST: 'Post-IPO Shareholding Reconciliation',
    REC_03_PE_ANNUALISED_LABEL: 'FY Audited P/E vs Annualised Interim P/E Difference',
    REC_03_PE_MATH: 'Reported vs Calculated P/E Variance',
    REC_04_SUB_CROSS: 'Exchange vs Tracker Subscription Timing Variance',
    REC_05_BASIS_GUARD: 'Financial Reporting Basis Check',
  };
  return map[field] || String(field).replace(/_/g, ' ');
}

function formatAuditStatusLabel(status = '') {
  const map = {
    exchange_verified: 'Official Exchange Filing',
    secondary_verified: 'RHP Summary / Tracker',
    derived: 'Calculated by Research Engine',
    conflicting: 'Sources Differ (Flagged)',
    missing: 'Unavailable',
  };
  return map[status] || String(status || 'Verified').replace(/_/g, ' ');
}

function formatLiveStatusBadge(subState = '', rawStatus = '') {
  if (subState === 'live') return { label: 'Live Bids', cls: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-500/25' };
  if (subState === 'last_available') return { label: 'Last Available Snapshot', cls: 'bg-sky-500/15 text-sky-700 dark:text-sky-400 border-sky-500/25' };
  if (subState === 'awaiting_bids') return { label: 'Awaiting Bids', cls: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/25' };
  if (subState === 'unavailable') return { label: 'Data Unavailable', cls: 'bg-slate-200 dark:bg-white/10 text-textMuted border-border' };
  return { label: rawStatus || 'Reported', cls: 'bg-primary/10 text-primary border-primary/20' };
}

function formatIssueLifecycleStatus(openDate, closeDate, rawStatus) {
  const statusStr = String(rawStatus || '').toUpperCase();
  const todayStr = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  if (openDate && closeDate) {
    if (todayStr < openDate) return { label: 'Upcoming', cls: 'bg-sky-500/10 text-sky-700 dark:text-sky-400 border-sky-500/25' };
    if (todayStr === closeDate) return { label: 'Open · Closing Today', cls: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30' };
    if (todayStr >= openDate && todayStr < closeDate) return { label: 'Open / Live', cls: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-500/30' };
    if (todayStr > closeDate) return { label: 'Bidding Closed', cls: 'bg-slate-200 dark:bg-white/10 text-textMuted border-border' };
  }
  if (statusStr === 'CT') return { label: 'Closing Today', cls: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30' };
  if (statusStr === 'OPEN') return { label: 'Open / Live', cls: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-500/30' };
  if (statusStr === 'UPCOMING') return { label: 'Upcoming', cls: 'bg-sky-500/10 text-sky-700 dark:text-sky-400 border-sky-500/25' };
  return { label: statusStr || 'Active Issue', cls: 'bg-slate-200 dark:bg-white/10 text-textMuted border-border' };
}

function SectionHeading({ num, title, subtitle, rightSlot }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-border/60">
      <div className="flex items-center gap-2.5 min-w-0">
        <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-md bg-primary/10 text-primary border border-primary/20 flex-shrink-0">
          {num}
        </span>
        <div className="min-w-0">
          <h4 className="text-xs sm:text-sm font-bold text-textPrimary tracking-tight truncate">{title}</h4>
          {subtitle && <p className="text-[11px] text-textMuted leading-snug">{subtitle}</p>}
        </div>
      </div>
      {rightSlot}
    </div>
  );
}

function FinTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="bg-surface border border-border rounded-lg px-2.5 py-1.5 shadow-lg text-[11px]">
      <p className="font-bold text-textPrimary mb-0.5">{label}</p>
      {payload.map((entry, idx) => (
        <p key={idx} className="font-mono font-semibold text-primary">
          {entry.name}: ₹{Number(entry.value).toLocaleString('en-IN')} Cr
        </p>
      ))}
    </div>
  );
}

export default function IpoAiAnalysisPanel({ ipo, cachedReports, onReportCached }) {
  const [objective, setObjective] = useState('balanced');
  const [viewMode, setViewMode] = useState('full'); // 'full' | 'overview' | 'fundamentals' | 'listing'
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [report, setReport] = useState(() => cachedReports?.[`${ipo?.company_name}:balanced`] || null);
  const [activeEvidenceId, setActiveEvidenceId] = useState(null);
  const [expandedRatioKey, setExpandedRatioKey] = useState(null);
  const [showRubric, setShowRubric] = useState(false);
  const [showTechnicalSources, setShowTechnicalSources] = useState(false);
  const [upgradePrompt, setUpgradePrompt] = useState(null);

  const checklistStorageKey = useMemo(() => {
    const slug = String(ipo?.company_name || 'ipo').toLowerCase().replace(/[^a-z0-9]+/g, '_');
    return `tatvarth_ipo_checklist_${slug}`;
  }, [ipo?.company_name]);

  const [checkedItems, setCheckedItems] = useState(() => {
    try {
      const saved = localStorage.getItem(checklistStorageKey);
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });

  useEffect(() => {
    try {
      const saved = localStorage.getItem(checklistStorageKey);
      setCheckedItems(saved ? JSON.parse(saved) : {});
    } catch {
      setCheckedItems({});
    }
  }, [checklistStorageKey]);

  const toggleCheckItem = (idx) => {
    setCheckedItems(prev => {
      const next = { ...prev, [idx]: !prev[idx] };
      try {
        localStorage.setItem(checklistStorageKey, JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  useEffect(() => {
    const cached = cachedReports?.[`${ipo?.company_name}:${objective}`] || null;
    setReport(cached);
    setError(null);
    setActiveEvidenceId(null);
    setExpandedRatioKey(null);
  }, [ipo?.company_name, objective, cachedReports]);

  const runAnalysis = useCallback(async (selectedObj = objective, forceRefresh = false) => {
    if (!ipo?.company_name) return;
    setLoading(true);
    setError(null);
    try {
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
          message: data?.message || 'Verification or analysis could not be completed.',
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
          message: err?.data?.message || err?.message || 'Unable to run IPO research analysis right now.',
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

  const inspectCitation = (evId) => {
    if (!evId) return;
    setActiveEvidenceId(prev => prev === evId ? null : evId);
    setShowTechnicalSources(true);
  };

  // Subtle reader-friendly citation link instead of inline raw [EV_*] codes
  const renderHumanCitation = (ids = []) => {
    if (!Array.isArray(ids) || ids.length === 0 || !report?.sourceReferences) return null;
    const validIds = ids.filter(id => Boolean(report.sourceReferences[id]));
    if (validIds.length === 0) return null;
    const first = report.sourceReferences[validIds[0]];
    const shortSource = String(first?.sourceName || 'Source').includes('NSE')
      ? 'NSE'
      : String(first?.sourceName || 'Source').includes('GMP') || String(first?.sourceName || '').includes('InvestorGain')
        ? 'GMP Feed'
        : 'RHP Summary';
    const label = first?.period ? `${shortSource} · ${first.period}` : shortSource;

    return (
      <button
        type="button"
        onClick={() => inspectCitation(validIds[0])}
        title="Inspect verified source & audit basis"
        className="inline-flex items-center gap-1 ml-1.5 text-[10px] font-medium px-1.5 py-0.5 rounded bg-slate-100 dark:bg-white/[0.06] text-textMuted hover:text-primary hover:bg-primary/10 border border-border/60 transition-colors align-middle"
      >
        <FileText className="w-2.5 h-2.5" />
        <span>{label}</span>
      </button>
    );
  };

  const sortedRisks = useMemo(() => {
    if (!report?.riskRedFlags) return [];
    const order = { Critical: 0, High: 1, Medium: 2, Low: 3 };
    return [...report.riskRedFlags].sort((a, b) => (order[a.severity] ?? 4) - (order[b.severity] ?? 4));
  }, [report?.riskRedFlags]);

  const annualChartData = useMemo(() => {
    const fys = report?.financialPeriods?.fullFiscalYears;
    if (!Array.isArray(fys) || fys.length === 0) return [];
    // Sort chronological oldest -> newest for charts
    return [...fys]
      .reverse()
      .map(fy => ({
        period: fy.periodLabel?.replace(/^31\s+Mar\s+/i, 'FY') || fy.periodLabel,
        income: fy.totalIncomeCr?.value ?? null,
        ebitda: fy.ebitdaCr?.value ?? null,
        pat: fy.patCr?.value ?? null,
      }));
  }, [report?.financialPeriods?.fullFiscalYears]);

  const showOverviewBand = viewMode === 'full' || viewMode === 'overview';
  const showFundamentalsBand = viewMode === 'full' || viewMode === 'fundamentals';
  const showListingBand = viewMode === 'full' || viewMode === 'listing';

  // Derived plain-English Glance observations
  const glanceStats = useMemo(() => {
    if (!report) return null;
    const ps = report.pricingAndStructure || {};
    const fm = report.financialMetrics || {};
    const fys = report.financialPeriods?.fullFiscalYears || [];
    const latestFy = fys[0];
    const positives = [];
    const attentions = [];

    if (fm.revYoY1 != null && fm.revYoY1 > 0) {
      positives.push(`Total income grew ${fm.revYoY1}% YoY in ${latestFy?.periodLabel || 'the latest FY'}.`);
    }
    if (fm.patYoY1 != null && fm.patYoY1 > 0) {
      positives.push(`Profit after tax (PAT) expanded ${fm.patYoY1}% YoY to ${latestFy?.patCr?.displayValue || 'higher levels'}.`);
    }
    if (ps.freshIssuePct?.value != null && ps.freshIssuePct.value >= 65) {
      positives.push(`${ps.freshIssuePct.displayValue} of the issue goes directly into the company as fresh capital.`);
    }
    if (ps.roePct?.value != null && ps.roePct.value >= 18) {
      positives.push(`Healthy return on equity (ROE) reported at ${ps.roePct.displayValue}.`);
    }

    if (!fys.some(y => y.revenueFromOperationsCr?.value != null)) {
      attentions.push('Revenue from operations has not been separated from total income.');
    }
    if (report.financialPeriods?.cashFlow?.cfoLatestFyCr?.value == null) {
      attentions.push('Operating cash flow (CFO) figures have not been extracted from RHP schedules.');
    }
    if (ps.debtToEquity?.value == null) {
      attentions.push('Borrowings and debt-to-equity figures are unavailable in the extracted financial summary.');
    } else if (ps.debtToEquity.value >= 1.0) {
      attentions.push(`Pre-IPO leverage is elevated (${ps.debtToEquity.displayValue} Debt/Equity).`);
    }
    if ((report.peerComparison?.meaningfulPeerCount ?? 0) < 2) {
      attentions.push('No comparable same-subsector listed peers established for relative valuation.');
    }

    return { latestFy, positives, attentions };
  }, [report]);

  // Financial Ratios with clickable Formula / Period / Source breakdown
  const ratioCards = useMemo(() => {
    if (!report) return [];
    const ps = report.pricingAndStructure || {};
    const fm = report.financialMetrics || {};
    const latestFy = report.financialPeriods?.fullFiscalYears?.[0];
    const ebitdaMargin = ps.ebitdaMarginPct?.value ?? fm.derivedEbitdaMargin;
    const patMargin = ps.patMarginPct?.value;
    const cfo = report.financialPeriods?.cashFlow?.cfoLatestFyCr?.value;
    const pat = latestFy?.patCr?.value;
    const cfoPat = (cfo != null && pat && pat > 0) ? `${Math.round((cfo / pat) * 100)}%` : 'Not available';

    return [
      {
        key: 'ebitda_margin',
        label: 'EBITDA Margin',
        value: ebitdaMargin != null ? `${ebitdaMargin}%` : 'Not available',
        summary: 'Operating profit efficiency before depreciation, interest & tax',
        formula: 'EBITDA ÷ Income Denominator × 100',
        period: ps.ebitdaMarginPct?.period || latestFy?.periodLabel || 'Latest FY',
        source: ps.ebitdaMarginPct?.sourceName || 'RHP Key Performance Indicators',
        basis: formatAuditStatusLabel(ps.ebitdaMarginPct?.verificationStatus || 'derived'),
      },
      {
        key: 'roe',
        label: 'Return on Equity (ROE)',
        value: ps.roePct?.displayValue || 'Not available',
        summary: 'Net profit generated per rupee of shareholders’ equity',
        formula: 'PAT ÷ Shareholders’ Net Worth × 100',
        period: ps.roePct?.period || latestFy?.periodLabel || 'Latest FY',
        source: ps.roePct?.sourceName || 'RHP Key Performance Indicators',
        basis: formatAuditStatusLabel(ps.roePct?.verificationStatus),
      },
      {
        key: 'fy_pe',
        label: 'Post-IPO P/E (Full-Year FY)',
        value: ps.fyPostIpoPe?.displayValue || 'Not available',
        summary: 'Price paid relative to audited full-year earnings after issue dilution',
        formula: 'Post-Issue Market Cap ÷ Audited Latest FY PAT',
        period: ps.fyPostIpoPe?.period || latestFy?.periodLabel || 'Latest FY',
        source: ps.fyPostIpoPe?.sourceName || 'Calculated from Audited PAT & Issue Cap',
        basis: formatAuditStatusLabel(ps.fyPostIpoPe?.verificationStatus || 'derived'),
      },
      {
        key: 'pb',
        label: 'Price-to-Book (P/B)',
        value: ps.pbRatio?.displayValue || 'Not available',
        summary: 'Issue price multiple over pre/reported Net Asset Value per share',
        formula: 'Upper Issue Price ÷ Net Asset Value (NAV) per Share',
        period: ps.pbRatio?.period || latestFy?.periodLabel || 'Latest Period',
        source: ps.pbRatio?.sourceName || 'RHP Valuation Summary',
        basis: formatAuditStatusLabel(ps.pbRatio?.verificationStatus),
      },
      {
        key: 'dte',
        label: 'Debt / Equity',
        value: ps.debtToEquity?.displayValue || 'Not available',
        summary: ps.debtToEquity?.value != null ? 'Total borrowings relative to net worth' : 'Cannot assess leverage until borrowings are extracted',
        formula: 'Total Borrowings ÷ Shareholders’ Net Worth',
        period: ps.debtToEquity?.period || latestFy?.periodLabel || 'Latest Balance Sheet',
        source: ps.debtToEquity?.sourceName || 'Balance Sheet Summary',
        basis: ps.debtToEquity?.value != null ? formatAuditStatusLabel(ps.debtToEquity?.verificationStatus) : 'Not extracted / available',
      },
      {
        key: 'cfo_pat',
        label: 'Cash Conversion (CFO / PAT)',
        value: cfoPat,
        summary: cfo != null ? 'Share of reported accounting profit converted into operating cash' : 'Cash conversion cannot be assessed yet',
        formula: 'Cash Flow from Operations (CFO) ÷ Profit After Tax (PAT)',
        period: latestFy?.periodLabel || 'Latest FY',
        source: 'Cash Flow Statement',
        basis: cfo != null ? 'Primary Financial Statement' : 'Not extracted from summary feed',
      },
      ...(patMargin != null
        ? [{
            key: 'pat_margin',
            label: 'PAT Margin',
            value: `${patMargin}%`,
            summary: 'Net profit retained after all operating, interest & tax costs',
            formula: 'Profit After Tax ÷ Total Income / Operating Revenue × 100',
            period: ps.patMarginPct?.period || latestFy?.periodLabel || 'Latest FY',
            source: ps.patMarginPct?.sourceName || 'RHP Key Performance Indicators',
            basis: formatAuditStatusLabel(ps.patMarginPct?.verificationStatus),
          }]
        : []),
    ];
  }, [report]);

  // Long-Term Investment Pillars (Section 09)
  const longTermPillars = useMemo(() => {
    if (!report) return [];
    const fm = report.financialMetrics || {};
    const ps = report.pricingAndStructure || {};
    const hasCfo = report.financialPeriods?.cashFlow?.cfoLatestFyCr?.value != null;
    const hasDebt = ps.debtToEquity?.value != null;
    const hasPeers = (report.peerComparison?.meaningfulPeerCount ?? 0) >= 2;

    return [
      {
        title: 'Revenue Growth',
        status: fm.revYoY1 != null ? (fm.revYoY1 >= 10 ? 'Positive Evidence' : fm.revYoY1 >= 0 ? 'Moderate' : 'Weak') : 'Incomplete',
        tone: fm.revYoY1 != null && fm.revYoY1 >= 10 ? 'emerald' : fm.revYoY1 != null && fm.revYoY1 < 0 ? 'red' : 'amber',
        text: fm.revYoY1 != null
          ? `Reported total income changed ${fm.revYoY1 >= 0 ? '+' : ''}${fm.revYoY1}% YoY in the latest full financial year.`
          : 'Multi-year revenue trajectory requires complete RHP P&L history.',
      },
      {
        title: 'Profitability',
        status: fm.patYoY1 != null ? (fm.patYoY1 >= 10 ? 'Positive Evidence' : 'Mixed') : 'Incomplete',
        tone: fm.patYoY1 != null && fm.patYoY1 >= 10 ? 'emerald' : 'amber',
        text: fm.patYoY1 != null
          ? `Net profit grew ${fm.patYoY1}% YoY${ps.roePct?.displayValue ? ` with ROE of ${ps.roePct.displayValue}` : ''}.`
          : 'Profitability trend cannot be fully established.',
      },
      {
        title: 'Cash Generation',
        status: hasCfo ? 'Verified' : 'Unverified',
        tone: hasCfo ? 'emerald' : 'amber',
        text: hasCfo
          ? `Operating cash flow (${report.financialPeriods.cashFlow.cfoLatestFyCr.displayValue}) confirms real cash generation.`
          : 'Operating Cash Flow (CFO) and Free Cash Flow are not yet extracted to verify profit quality.',
      },
      {
        title: 'Balance Sheet',
        status: hasDebt ? (ps.debtToEquity.value <= 0.8 ? 'Healthy' : 'Elevated Debt') : 'Incomplete',
        tone: hasDebt ? (ps.debtToEquity.value <= 0.8 ? 'emerald' : 'amber') : 'amber',
        text: hasDebt
          ? `Debt-to-Equity sits at ${ps.debtToEquity.displayValue}${ps.interimDebtToEquity?.displayValue ? ` (latest interim: ${ps.interimDebtToEquity.displayValue})` : ''}.`
          : 'Borrowing figures are not present in the extracted summary balance sheet.',
      },
      {
        title: 'Relative Valuation',
        status: hasPeers ? (report.peerComparison.valuationVerdict || 'Benchmarked') : 'Incomplete',
        tone: hasPeers ? 'emerald' : 'amber',
        text: hasPeers
          ? `Post-IPO P/E trades at ${ps.fyPostIpoPe?.displayValue} vs sector peer median of ${report.peerComparison.medianPeerPe}x.`
          : 'Insufficient comparable listed peers to benchmark whether the issue multiple is cheap or expensive.',
      },
      {
        title: 'Capital Allocation',
        status: ps.freshIssuePct?.value >= 65 ? 'Growth Oriented' : 'Mixed / Exit Heavy',
        tone: ps.freshIssuePct?.value >= 65 ? 'emerald' : 'amber',
        text: `${ps.freshIssuePct?.displayValue || '-'} Fresh Issue for company needs vs ${ps.ofsPct?.displayValue || '-'} Offer for Sale to existing holders.`,
      },
    ];
  }, [report]);

  const checkedCount = Object.values(checkedItems).filter(Boolean).length;

  return (
    <div className="space-y-4 min-w-0">
      {/* Research Header Bar */}
      <div className="bg-slate-50/90 dark:bg-white/[0.025] border border-border/80 rounded-2xl p-3.5 sm:p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Sparkles className="w-4 h-4 text-primary flex-shrink-0" />
            <h3 className="text-xs sm:text-sm font-bold tracking-tight text-textPrimary">
              Tatvarth IPO Research
            </h3>
            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-primary/10 text-primary border border-primary/20">
              Evidence-Verified
            </span>
          </div>
          <p className="text-[11px] text-textMuted leading-snug">
            Structured equity research covering business quality, financials, valuation, live demand, and verifiable risks.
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
                <span>Generating...</span>
              </>
            ) : report ? (
              <>
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Refresh Report</span>
              </>
            ) : (
              <>
                <Sparkles className="w-3.5 h-3.5" />
                <span>Generate Research Report</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Loading State */}
      {loading && (
        <div className="bg-surface border border-border/80 rounded-2xl p-6 sm:p-10 flex flex-col items-center justify-center text-center space-y-2.5">
          <RefreshCw className="w-6 h-6 text-primary animate-spin" />
          <p className="text-xs sm:text-sm font-semibold text-textPrimary">
            Compiling verified financials, exchange bid demand & risk audit for {ipo?.company_name}...
          </p>
          <p className="text-[11px] text-textMuted max-w-md">
            Cross-checking audited fiscal years, interim filings, use of proceeds, and peer comparables.
          </p>
        </div>
      )}

      {/* Error State */}
      {!loading && error && (
        <div className="bg-red-500/10 border border-red-500/25 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <AlertCircle className="w-5 h-5 text-red-500 mt-0.5 flex-shrink-0" />
            <div className="space-y-1 text-xs min-w-0">
              <p className="font-bold text-red-600 dark:text-red-400">Research Verification Incomplete</p>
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

      {/* Initial Empty Launch State */}
      {!loading && !error && !report && (
        <div className="bg-slate-50/50 dark:bg-white/[0.015] border border-dashed border-border rounded-2xl p-6 sm:p-10 text-center space-y-3.5">
          <div className="w-12 h-12 rounded-2xl bg-primary/10 border border-primary/20 flex items-center justify-center mx-auto">
            <FileSearch className="w-6 h-6 text-primary" />
          </div>
          <div className="max-w-lg mx-auto space-y-1.5">
            <p className="text-sm sm:text-base font-bold text-textPrimary">
              Tatvarth IPO Research Report · {ipo?.company_name}
            </p>
            <p className="text-xs text-textMuted leading-relaxed">
              Generate a structured 13-part equity research note covering the overall verdict, 3-year financial trends, valuation & peer checks, IPO fund usage, live demand, and risk factors.
            </p>
          </div>
          <button
            type="button"
            onClick={() => runAnalysis(objective, false)}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-primary hover:bg-primary/90 text-white text-xs font-bold shadow-md shadow-primary/20 transition-all"
          >
            <Sparkles className="w-4 h-4" />
            <span>Generate Research Report</span>
          </button>
        </div>
      )}

      {/* Complete 13-Section Research Report */}
      {!loading && report && (
        <div className="space-y-4">
          {/* Interactive View Filter Tabs */}
          <div className="flex flex-wrap items-center justify-between gap-2 bg-surface border border-border/80 rounded-xl p-1.5">
            <div className="flex flex-wrap items-center gap-1">
              {[
                { id: 'full', label: 'All Sections (01–13)' },
                { id: 'overview', label: 'Overview & Business' },
                { id: 'fundamentals', label: 'Financials & Valuation' },
                { id: 'listing', label: 'Listing, Risks & Checklist' },
              ].map(tab => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setViewMode(tab.id)}
                  className={clsx(
                    'px-3 py-1.5 rounded-lg text-[11px] font-semibold transition-colors whitespace-nowrap',
                    viewMode === tab.id
                      ? 'bg-primary text-white shadow-sm'
                      : 'text-textMuted hover:text-textPrimary hover:bg-slate-100 dark:hover:bg-white/5'
                  )}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => {
                setShowTechnicalSources(true);
                setTimeout(() => {
                  document.getElementById('tatvarth-sources-section')?.scrollIntoView({ behavior: 'smooth' });
                }, 50);
              }}
              className="text-[11px] font-semibold text-primary hover:underline px-2 py-1 inline-flex items-center gap-1"
            >
              <Database className="w-3.5 h-3.5" />
              <span>Sources & Audit Layer</span>
            </button>
          </div>

          {/* ════════════════════════════════════════════════════════════════════════
              BAND 1: SECTIONS 01 – 04 (OVERVIEW, ASSESSMENT, AT A GLANCE, BUSINESS)
             ════════════════════════════════════════════════════════════════════════ */}
          {showOverviewBand && (
            <>
              {/* 01 · IPO Overview & Key Information */}
              <section className="bg-surface border border-border/80 rounded-2xl p-4 sm:p-5 space-y-3">
                {(() => {
                  const ps = report.pricingAndStructure || {};
                  const life = formatIssueLifecycleStatus(ps.openDate?.value, ps.closeDate?.value, report.meta?.status);
                  const minLots = report.allotmentMechanics?.retail?.minApplicationLots || 1;
                  const minAmt = report.allotmentMechanics?.retail?.minApplicationAmount || ps.minRetailAmount?.value;
                  const minShares = report.allotmentMechanics?.retail?.minApplicationShares || ps.lotSize?.value;
                  return (
                    <>
                      <SectionHeading
                        num="01"
                        title={`${report.meta?.companyName || ipo?.company_name} — IPO Overview`}
                        subtitle={`${(report.meta?.listingExchanges || []).join(', ') || report.meta?.segment} · ${report.meta?.segment === 'SME' ? 'SME Public Issue' : 'Mainboard Public Issue'}`}
                        rightSlot={
                          <span className={clsx('text-[10px] font-bold px-2.5 py-0.5 rounded-full border whitespace-nowrap', life.cls)}>
                            {life.label}
                          </span>
                        }
                      />
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                        <div className="bg-slate-50/80 dark:bg-white/[0.025] border border-border/60 rounded-xl p-3">
                          <span className="text-[10px] text-textMuted block">Issue Price Band</span>
                          <p className="text-sm sm:text-base font-extrabold font-mono text-textPrimary mt-0.5">
                            {ps.lowerPrice?.value != null && ps.upperPrice?.value != null && ps.lowerPrice.value !== ps.upperPrice.value
                              ? `${ps.lowerPrice.displayValue} – ${ps.upperPrice.displayValue}`
                              : (ps.upperPrice?.displayValue || 'Not disclosed')}
                          </p>
                          <span className="text-[10px] text-textMuted block">
                            Face Value: {ps.faceValue?.displayValue || '₹10'}
                          </span>
                        </div>

                        <div className="bg-slate-50/80 dark:bg-white/[0.025] border border-border/60 rounded-xl p-3">
                          <span className="text-[10px] text-textMuted block">Total Issue Size</span>
                          <p className="text-sm sm:text-base font-extrabold font-mono text-textPrimary mt-0.5">
                            {ps.issueSizeCr?.displayValue || 'Not disclosed'}
                          </p>
                          <span className="text-[10px] text-textMuted block">
                            Fresh {ps.freshIssuePct?.displayValue || '-'} · OFS {ps.ofsPct?.displayValue || '-'}
                          </span>
                        </div>

                        <div className="bg-slate-50/80 dark:bg-white/[0.025] border border-border/60 rounded-xl p-3">
                          <span className="text-[10px] text-textMuted block">Minimum Application</span>
                          <p className="text-sm sm:text-base font-extrabold font-mono text-textPrimary mt-0.5">
                            {minAmt != null ? `₹${Number(minAmt).toLocaleString('en-IN')}` : 'Not disclosed'}
                          </p>
                          <span className="text-[10px] text-textMuted block">
                            {minShares ? `${Number(minShares).toLocaleString('en-IN')} shares` : ps.lotSize?.displayValue} ({minLots} {minLots > 1 ? 'lots' : 'lot'})
                          </span>
                        </div>

                        <div className="bg-slate-50/80 dark:bg-white/[0.025] border border-border/60 rounded-xl p-3">
                          <span className="text-[10px] text-textMuted block">Issue Schedule & Registrar</span>
                          <p className="text-xs sm:text-sm font-bold text-textPrimary mt-0.5 truncate" title={ps.registrar?.name}>
                            {ps.registrar?.name || 'Not disclosed'}
                          </p>
                          <span className="text-[10px] text-textMuted block truncate">
                            {ps.openDate?.displayValue && ps.closeDate?.displayValue
                              ? `${ps.openDate.displayValue} → ${ps.closeDate.displayValue}`
                              : 'Dates per exchange schedule'}
                          </span>
                        </div>
                      </div>
                    </>
                  );
                })()}
              </section>

              {/* 02 · Our Overall Assessment */}
              <section className="bg-surface border border-border/80 rounded-2xl p-4 sm:p-5 space-y-3.5">
                <SectionHeading
                  num="02"
                  title="Our Overall Assessment"
                  subtitle={`Evaluation focus: ${String(report.meta?.objective || 'balanced').replace('_', ' ')}`}
                  rightSlot={
                    report.verdict?.criticalRiskOverride ? (
                      <span className="text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-red-600 text-white">
                        High-Risk Guard Triggered
                      </span>
                    ) : null
                  }
                />

                <div className={clsx('rounded-2xl p-4 border space-y-2', getActionTone(report.verdict?.shouldApply))}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h5 className="text-base sm:text-lg font-extrabold tracking-tight">
                      {getInvestorActionLabel(report.verdict?.shouldApply)}
                    </h5>
                    <span className="text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-md bg-surface/80 dark:bg-black/30 border border-border/50">
                      {report.dataConfidence?.evidenceStatus || 'Verified'}
                    </span>
                  </div>
                  <p className="text-xs leading-relaxed opacity-95">
                    {report.fundamentalAssessment?.businessModelThesis}{' '}
                    {report.verdict?.forLongTermInvestors}
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs">
                  <div className="bg-slate-50/80 dark:bg-white/[0.025] border border-border/70 rounded-xl p-3.5 space-y-1">
                    <span className="text-[10px] font-bold uppercase text-textMuted block">Fundamental Quality</span>
                    <p className="font-bold text-sm text-textPrimary">
                      {report.verdict?.fundamentalVerdict || 'Neutral'}
                      {(report.scores?.unscoredMaxPoints ?? 0) > 0 && ' · With Data Gaps'}
                    </p>
                    <p className="text-[11px] text-textMuted leading-relaxed">
                      {report.fundamentalAssessment?.revenueAndProfitQuality}
                    </p>
                  </div>

                  <div className="bg-slate-50/80 dark:bg-white/[0.025] border border-border/70 rounded-xl p-3.5 space-y-1">
                    <span className="text-[10px] font-bold uppercase text-textMuted block">Listing Outlook</span>
                    <p className="font-bold text-sm text-textPrimary">
                      {report.verdict?.listingVerdict || 'Uncertain / Neutral'}
                    </p>
                    <p className="text-[11px] text-textMuted leading-relaxed">
                      {report.verdict?.forListingTraders}
                    </p>
                  </div>

                  <div className="bg-slate-50/80 dark:bg-white/[0.025] border border-border/70 rounded-xl p-3.5 space-y-1">
                    <span className="text-[10px] font-bold uppercase text-textMuted block">Long-Term Outlook</span>
                    <p className="font-bold text-sm text-textPrimary">
                      {report.verdict?.longTermHorizonDecision || report.verdict?.fundamentalVerdict}
                    </p>
                    <p className="text-[11px] text-textMuted leading-relaxed">
                      {report.fundamentalAssessment?.balanceSheetAndCashFlow}
                    </p>
                  </div>
                </div>
              </section>

              {/* 03 · IPO at a Glance */}
              <section className="bg-surface border border-border/80 rounded-2xl p-4 sm:p-5 space-y-3.5">
                <SectionHeading
                  num="03"
                  title="IPO at a Glance"
                  subtitle="Headline financial numbers and immediate takeaways"
                />

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                  <div className="bg-slate-50/80 dark:bg-white/[0.025] border border-border/60 rounded-xl p-3">
                    <span className="text-[10px] text-textMuted block">Post-Issue Market Cap</span>
                    <p className="text-sm sm:text-base font-extrabold font-mono text-textPrimary mt-0.5">
                      {report.pricingAndStructure?.postIssueMarketCapCr?.displayValue || 'Not disclosed'}
                    </p>
                  </div>
                  <div className="bg-slate-50/80 dark:bg-white/[0.025] border border-border/60 rounded-xl p-3">
                    <span className="text-[10px] text-textMuted block">
                      {glanceStats?.latestFy?.periodLabel ? `PAT (${glanceStats.latestFy.periodLabel})` : 'Latest FY PAT'}
                    </span>
                    <p className="text-sm sm:text-base font-extrabold font-mono text-textPrimary mt-0.5">
                      {glanceStats?.latestFy?.patCr?.displayValue || 'Not disclosed'}
                    </p>
                  </div>
                  <div className="bg-slate-50/80 dark:bg-white/[0.025] border border-border/60 rounded-xl p-3">
                    <span className="text-[10px] text-textMuted block">EBITDA Margin</span>
                    <p className="text-sm sm:text-base font-extrabold font-mono text-textPrimary mt-0.5">
                      {report.pricingAndStructure?.ebitdaMarginPct?.displayValue
                        || (report.financialMetrics?.derivedEbitdaMargin != null ? `${report.financialMetrics.derivedEbitdaMargin}%` : 'Not available')}
                    </p>
                  </div>
                  <div className="bg-slate-50/80 dark:bg-white/[0.025] border border-border/60 rounded-xl p-3">
                    <span className="text-[10px] text-textMuted block">Post-Issue P/E (Full-Year)</span>
                    <p className="text-sm sm:text-base font-extrabold font-mono text-textPrimary mt-0.5">
                      {report.pricingAndStructure?.fyPostIpoPe?.displayValue || 'Not available'}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  <div className="bg-emerald-500/[0.05] border border-emerald-500/20 rounded-xl p-3.5 space-y-1.5">
                    <span className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Positive Observations
                    </span>
                    <ul className="space-y-1 text-textPrimary list-disc pl-4">
                      {(glanceStats?.positives?.length ? glanceStats.positives : (report.executiveSummary || []).slice(0, 3).map(x => x.statement)).map((p, i) => (
                        <li key={i} className="leading-snug">{p}</li>
                      ))}
                    </ul>
                  </div>

                  <div className="bg-amber-500/[0.05] border border-amber-500/20 rounded-xl p-3.5 space-y-1.5">
                    <span className="text-[11px] font-bold text-amber-700 dark:text-amber-300 flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5" />
                      Points Requiring Attention
                    </span>
                    <ul className="space-y-1 text-textPrimary list-disc pl-4">
                      {(glanceStats?.attentions?.length ? glanceStats.attentions : ['Review full RHP disclosures before final bidding.']).map((a, i) => (
                        <li key={i} className="leading-snug">{a}</li>
                      ))}
                    </ul>
                  </div>
                </div>

                {/* Plain-English Key Findings */}
                {report.executiveSummary?.length > 0 && (
                  <div className="space-y-1.5 pt-1">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-textMuted block">
                      Key Research Findings
                    </span>
                    <div className="space-y-1.5">
                      {report.executiveSummary.map((pt, idx) => {
                        const roleMap = {
                          verdict_rationale: { label: 'Why This Verdict', cls: 'bg-primary/10 text-primary border-primary/25' },
                          strength: { label: 'Strength', cls: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/25' },
                          risk: { label: 'Key Risk', cls: 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/25' },
                          context: { label: 'Context', cls: 'bg-slate-200 dark:bg-white/10 text-textMuted border-border/60' },
                        };
                        const roleBadge = pt.role ? roleMap[pt.role] : null;
                        return (
                          <div key={idx} className="text-xs text-textPrimary bg-slate-50/70 dark:bg-white/[0.02] px-3 py-2.5 rounded-xl border border-border/50 leading-relaxed flex flex-col sm:flex-row sm:items-start gap-2">
                            {roleBadge && (
                              <span className={clsx('text-[9px] font-bold uppercase px-1.5 py-0.5 rounded border flex-shrink-0 self-start mt-0.5', roleBadge.cls)}>
                                {roleBadge.label}
                              </span>
                            )}
                            <div className="min-w-0">
                              <span>{pt.statement}</span>
                              {renderHumanCitation(pt.evidenceIds)}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </section>

              {/* 04 · Business Overview */}
              <section className="bg-surface border border-border/80 rounded-2xl p-4 sm:p-5 space-y-3.5">
                <SectionHeading
                  num="04"
                  title="Business Overview"
                  subtitle="What the company does, disclosed strengths, and open business questions"
                  rightSlot={renderHumanCitation(report.fundamentalAssessment?.evidenceIds)}
                />

                <div className="bg-slate-50/80 dark:bg-white/[0.025] border border-border/60 rounded-xl p-3.5 space-y-2 text-xs">
                  <div className="flex items-center gap-2 font-bold text-textPrimary">
                    <Building2 className="w-4 h-4 text-primary" />
                    <span>Business Model Explanation</span>
                  </div>
                  <p className="text-textPrimary leading-relaxed">
                    {report.fundamentalAssessment?.businessModelThesis}
                  </p>
                  {report.companyProfile?.aboutSummary && (
                    <p className="text-[11px] text-textMuted leading-relaxed pt-1 border-t border-border/40">
                      <strong className="text-textPrimary">Filing Profile:</strong> {report.companyProfile.aboutSummary}
                    </p>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="bg-slate-50/60 dark:bg-white/[0.02] border border-border/60 rounded-xl p-3.5 space-y-1.5">
                    <span className="font-bold text-textPrimary block">Disclosed Strengths</span>
                    {report.companyProfile?.highlights?.length > 0 ? (
                      <ul className="list-disc pl-4 space-y-1 text-textMuted">
                        {report.companyProfile.highlights.map((h, i) => (
                          <li key={i} className="leading-snug">{h.text}</li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-textMuted">Specific RHP competitive strength bullets were not extracted in summary feeds.</p>
                    )}
                  </div>

                  <div className="bg-slate-50/60 dark:bg-white/[0.02] border border-border/60 rounded-xl p-3.5 space-y-1.5">
                    <span className="font-bold text-textPrimary block">Areas Investors Should Verify in RHP</span>
                    <ul className="list-disc pl-4 space-y-1 text-textMuted">
                      <li>Segment-wise revenue split & top customer concentration</li>
                      <li>Recurring vs one-time contract revenue visibility</li>
                      <li>Working-capital cycle & customer acquisition costs</li>
                      <li>Dependence on key promoters, licenses, or third-party tech</li>
                    </ul>
                  </div>
                </div>
              </section>
            </>
          )}

          {/* ════════════════════════════════════════════════════════════════════════
              BAND 2: SECTIONS 05 – 07 (FINANCIALS, VALUATION & PEERS, PROCEEDS)
             ════════════════════════════════════════════════════════════════════════ */}
          {showFundamentalsBand && (
            <>
              {/* 05 · Financial Performance */}
              <section className="bg-surface border border-border/80 rounded-2xl p-4 sm:p-5 space-y-4">
                <SectionHeading
                  num="05"
                  title="Financial Performance"
                  subtitle={`Reporting basis: ${report.financialPeriods?.reportingBasis || 'As disclosed'} · ${report.financialMetrics?.topLineGrowthBasis || 'Total Income'}`}
                />

                {report.financialPeriods?.fullFiscalYears?.length > 0 && (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse min-w-[480px] text-xs">
                      <thead>
                        <tr className="border-b border-border/60 text-[10px] uppercase text-textMuted">
                          <th className="py-2 pr-3">Full Financial Year</th>
                          <th className="py-2 px-2 text-right">Total Income</th>
                          <th className="py-2 px-2 text-right">EBITDA</th>
                          <th className="py-2 px-2 text-right">PAT</th>
                          <th className="py-2 px-2 text-right">Net Worth</th>
                          <th className="py-2 pl-2 text-right">Borrowings</th>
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
                            <td className="py-2 pl-2 text-right text-textMuted">
                              {fy.totalBorrowingCr?.value != null ? fy.totalBorrowingCr.displayValue : 'Not available'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {/* What These Numbers Tell Us */}
                <div className="bg-slate-50/70 dark:bg-white/[0.02] border border-border/50 rounded-xl p-3.5 text-xs space-y-1">
                  <span className="font-bold text-textPrimary block">What These Numbers Tell Us</span>
                  <p className="text-textMuted leading-relaxed">
                    {report.fundamentalAssessment?.revenueAndProfitQuality} {report.fundamentalAssessment?.balanceSheetAndCashFlow}
                  </p>
                </div>

                {/* 3 Clean Trend Charts */}
                {annualChartData.length >= 2 && (
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    {[
                      { key: 'income', title: 'Total Income (₹ Cr)', color: '#3b82f6' },
                      { key: 'ebitda', title: 'EBITDA (₹ Cr)', color: '#6366f1' },
                      { key: 'pat', title: 'Profit After Tax (₹ Cr)', color: '#10b981' },
                    ].map(chart => (
                      <div key={chart.key} className="bg-slate-50/60 dark:bg-white/[0.02] border border-border/60 rounded-xl p-3">
                        <span className="text-[11px] font-bold text-textPrimary block mb-2">{chart.title}</span>
                        <div className="h-32 w-full">
                          <ResponsiveContainer width="100%" height="100%">
                            <BarChart data={annualChartData} margin={{ top: 4, right: 4, left: -20, bottom: 0 }}>
                              <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.2)" vertical={false} />
                              <XAxis dataKey="period" tick={{ fontSize: 10, fill: '#94a3b8' }} axisLine={false} tickLine={false} />
                              <YAxis tick={{ fontSize: 10, fill: '#94a3b8' }} axisLine={false} tickLine={false} />
                              <Tooltip content={<FinTooltip />} />
                              <Bar dataKey={chart.key} name={chart.title.replace(' (₹ Cr)', '')} fill={chart.color} radius={[5, 5, 0, 0]} maxBarSize={36} />
                            </BarChart>
                          </ResponsiveContainer>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Separated Unaudited Interim Results */}
                {report.financialPeriods?.stubPeriods?.length > 0 && (
                  <div className="bg-amber-500/[0.06] border border-amber-500/25 rounded-xl p-3.5 text-xs space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-amber-700 dark:text-amber-300">
                        Latest Interim Results (Kept Separate from Full-Year Comparison)
                      </span>
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300">
                        Unaudited Interim
                      </span>
                    </div>
                    {report.financialPeriods.stubPeriods.map((st, idx) => (
                      <div key={idx} className="grid grid-cols-2 sm:grid-cols-6 gap-2 pt-1">
                        <div>
                          <span className="text-[10px] text-textMuted block">Period</span>
                          <span className="font-bold text-textPrimary">{st.months}M ended {st.periodLabel}</span>
                        </div>
                        <div>
                          <span className="text-[10px] text-textMuted block">Total Income</span>
                          <span className="font-mono font-bold text-textPrimary">{st.totalIncomeCr?.displayValue}</span>
                        </div>
                        <div>
                          <span className="text-[10px] text-textMuted block">EBITDA</span>
                          <span className="font-mono font-bold text-textPrimary">{st.ebitdaCr?.displayValue || 'Not disclosed'}</span>
                        </div>
                        <div>
                          <span className="text-[10px] text-textMuted block">PAT</span>
                          <span className="font-mono font-bold text-textPrimary">{st.patCr?.displayValue}</span>
                        </div>
                        <div>
                          <span className="text-[10px] text-textMuted block">Net Worth</span>
                          <span className="font-mono font-bold text-textPrimary">{st.netWorthCr?.displayValue || 'Not disclosed'}</span>
                        </div>
                        <div>
                          <span className="text-[10px] text-textMuted block">Borrowings</span>
                          <span className="font-mono font-bold text-textPrimary">
                            {st.totalBorrowingCr?.value != null ? st.totalBorrowingCr.displayValue : 'Not available'}
                          </span>
                        </div>
                      </div>
                    ))}
                    <p className="text-[11px] text-textMuted">
                      Unaudited interim results reflect a partial year and are not directly comparable with a 12-month financial year.
                    </p>
                  </div>
                )}

                {/* Key Financial Ratios with Click-to-Inspect Formula */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-textMuted">
                      Key Financial Ratios (Tap any ratio for formula & source)
                    </span>
                  </div>
                  <div className="divide-y divide-border/50 border border-border/70 rounded-xl overflow-hidden text-xs">
                    {ratioCards.map(r => {
                      const isOpen = expandedRatioKey === r.key;
                      return (
                        <div key={r.key} className="bg-surface">
                          <button
                            type="button"
                            onClick={() => setExpandedRatioKey(isOpen ? null : r.key)}
                            className="w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-slate-50/70 dark:hover:bg-white/[0.02] transition-colors"
                          >
                            <div className="min-w-0">
                              <span className="font-semibold text-textPrimary inline-flex items-center gap-1.5">
                                {r.label}
                                <HelpCircle className="w-3 h-3 text-textMuted" />
                              </span>
                              <p className="text-[11px] text-textMuted truncate">{r.summary}</p>
                            </div>
                            <span className="font-mono font-bold text-textPrimary flex-shrink-0">{r.value}</span>
                          </button>
                          {isOpen && (
                            <div className="px-3.5 pb-3 pt-1 bg-slate-50/90 dark:bg-white/[0.025] border-t border-border/40 grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                              <div><span className="text-textMuted">Formula:</span> <span className="font-mono text-textPrimary">{r.formula}</span></div>
                              <div><span className="text-textMuted">Period:</span> <span className="font-semibold text-textPrimary">{r.period}</span></div>
                              <div><span className="text-textMuted">Source:</span> <span className="font-semibold text-textPrimary">{r.source}</span></div>
                              <div><span className="text-textMuted">Verification:</span> <span className="font-semibold text-textPrimary">{r.basis}</span></div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </section>

              {/* 06 · Valuation & Peer Comparison */}
              <section className="bg-surface border border-border/80 rounded-2xl p-4 sm:p-5 space-y-4">
                <SectionHeading
                  num="06"
                  title="Valuation & Peer Comparison"
                  subtitle="Absolute issue valuation, comparable listed peers, and scenario reliability"
                  rightSlot={
                    <span className="text-[11px] font-bold text-primary">
                      {report.peerComparison?.valuationVerdict || 'Pending Benchmark'}
                    </span>
                  }
                />

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                  <div className="bg-slate-50/80 dark:bg-white/[0.025] border border-border/60 rounded-xl p-3">
                    <span className="text-[10px] text-textMuted block">Full-Year FY P/E</span>
                    <p className="font-mono font-extrabold text-sm text-textPrimary mt-0.5">
                      {report.pricingAndStructure?.fyPostIpoPe?.displayValue || 'Not available'}
                    </p>
                    <span className="text-[10px] text-textMuted">Audited full-year earnings</span>
                  </div>
                  <div className="bg-slate-50/80 dark:bg-white/[0.025] border border-border/60 rounded-xl p-3">
                    <span className="text-[10px] text-textMuted block">Price / Book (P/B)</span>
                    <p className="font-mono font-extrabold text-sm text-textPrimary mt-0.5">
                      {report.pricingAndStructure?.pbRatio?.displayValue || 'Not available'}
                    </p>
                    <span className="text-[10px] text-textMuted">Issue price vs book value</span>
                  </div>
                  <div className="bg-slate-50/80 dark:bg-white/[0.025] border border-border/60 rounded-xl p-3">
                    <span className="text-[10px] text-textMuted block">Peer Median P/E</span>
                    <p className="font-mono font-extrabold text-sm text-textPrimary mt-0.5">
                      {report.peerComparison?.medianPeerPe != null ? `${report.peerComparison.medianPeerPe}x` : 'Not established'}
                    </p>
                    <span className="text-[10px] text-textMuted">
                      {report.peerComparison?.meaningfulPeerCount || 0} comparable peer(s)
                    </span>
                  </div>
                  <div className="bg-slate-50/80 dark:bg-white/[0.025] border border-border/60 rounded-xl p-3">
                    <span className="text-[10px] text-textMuted block">Annualised Interim P/E (Est.)</span>
                    <p className="font-mono font-bold text-sm text-textPrimary mt-0.5">
                      {report.pricingAndStructure?.annualizedInterimPe?.displayValue || 'Not applicable'}
                    </p>
                    <span className="text-[10px] text-amber-600 dark:text-amber-400">
                      {report.pricingAndStructure?.annualizedInterimPe?.value != null ? 'Secondary annualized ref.' : 'No stub period'}
                    </span>
                  </div>
                </div>

                {/* Comparable Companies */}
                {(report.peerComparison?.meaningfulPeerCount ?? 0) >= 2 && report.peerComparison?.peers?.length > 0 ? (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse min-w-[440px] text-xs">
                      <thead>
                        <tr className="border-b border-border/60 text-[10px] uppercase text-textMuted">
                          <th className="py-2 pr-3">Comparable Company</th>
                          <th className="py-2 px-2 text-right">P/E</th>
                          <th className="py-2 px-2 text-right">Listing Gain</th>
                          <th className="py-2 px-2 text-right">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/40">
                        {report.peerComparison.peers.map((p, idx) => (
                          <tr key={idx}>
                            <td className="py-2 pr-3 font-semibold text-textPrimary">{p.company}</td>
                            <td className="py-2 px-2 text-right font-mono">{p.peRatio != null ? `${p.peRatio}x` : 'N/A'}</td>
                            <td className="py-2 px-2 text-right font-mono">{p.listingGainPct != null ? `${p.listingGainPct >= 0 ? '+' : ''}${p.listingGainPct}%` : 'N/A'}</td>
                            <td className="py-2 px-2 text-right text-[11px] text-textMuted">
                              {p.included ? 'Included' : (p.exclusionReason || 'Excluded')}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="bg-slate-50/80 dark:bg-white/[0.025] border border-border/70 rounded-xl p-3.5 text-xs space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-textPrimary">Peer Comparison Unavailable</span>
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300">
                        Insufficient Evidence
                      </span>
                    </div>
                    <p className="text-textMuted leading-relaxed">
                      {report.fundamentalAssessment?.valuationVsPeers || `Fewer than 2 comparable same-subsector listed peers were verified (${report.peerComparison?.meaningfulPeerCount ?? 0} found). While the IPO's own P/E (${report.pricingAndStructure?.fyPostIpoPe?.displayValue || 'N/A'}) is known, relative sector cheapness or expensiveness cannot be reliably benchmarked.`}
                    </p>
                  </div>
                )}

                {/* Valuation Scenarios */}
                {report.listingScenarios?.fundamentalScenarios?.estimable ? (
                  <div className="bg-slate-50/70 dark:bg-white/[0.02] border border-border/70 rounded-xl p-3.5 space-y-2.5 text-xs">
                    <span className="font-bold text-textPrimary block">Fundamental Valuation Range (Peer Multiple Model)</span>
                    <p className="text-[11px] text-textMuted">{report.listingScenarios.fundamentalScenarios.methodology}</p>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      {['bearish', 'base', 'bullish'].map(key => {
                        const sc = report.listingScenarios.fundamentalScenarios[key];
                        return (
                          <div key={key} className="bg-surface border border-border/60 rounded-xl p-3">
                            <span className="text-[10px] uppercase font-bold text-textMuted block">{key} Case</span>
                            <p className="font-mono font-bold text-sm text-textPrimary mt-0.5">₹{sc?.price}</p>
                            <span className={clsx('text-[11px] font-semibold block', (sc?.pctVsIssue ?? 0) >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-500')}>
                              {(sc?.pctVsIssue ?? 0) >= 0 ? '+' : ''}{sc?.pctVsIssue}% vs Issue
                            </span>
                            <p className="text-[10px] text-textMuted mt-1 leading-snug">{sc?.assumption}</p>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <div className="bg-slate-50/70 dark:bg-white/[0.02] border border-border/70 rounded-xl p-3.5 text-xs space-y-1">
                    <span className="font-bold text-textPrimary block">Scenario Valuation Unavailable (Not Estimable)</span>
                    <p className="text-textMuted">
                      {report.listingScenarios?.fundamentalScenarios?.reason || 'A reliable bearish/base/bullish range requires at least 2 profitable comparable listed peers.'}
                    </p>
                  </div>
                )}
              </section>

              {/* 07 · IPO Structure & Use of Funds */}
              <section className="bg-surface border border-border/80 rounded-2xl p-4 sm:p-5 space-y-3.5">
                <SectionHeading
                  num="07"
                  title="IPO Structure & Use of Funds"
                  subtitle={`Fresh Capital vs Offer for Sale · Total Issue: ${report.pricingAndStructure?.issueSizeCr?.displayValue || 'N/A'}`}
                />

                {(() => {
                  const ps = report.pricingAndStructure || {};
                  const freshPct = ps.freshIssuePct?.value ?? 0;
                  const ofsPct = ps.ofsPct?.value ?? 0;
                  return (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                      <div className="bg-slate-50/80 dark:bg-white/[0.025] border border-border/60 rounded-xl p-3.5 space-y-2">
                        <div className="flex justify-between font-semibold text-textPrimary">
                          <span>Fresh Issue: {ps.freshIssueCr?.displayValue || '-'} ({ps.freshIssuePct?.displayValue || '0%'})</span>
                          <span>OFS: {ps.ofsCr?.displayValue || '-'} ({ps.ofsPct?.displayValue || '0%'})</span>
                        </div>
                        <div className="w-full h-2.5 rounded-full bg-slate-200 dark:bg-white/10 overflow-hidden flex">
                          <div className="bg-emerald-500 h-full" style={{ width: `${Math.min(100, Math.max(0, freshPct))}%` }} />
                          <div className="bg-amber-500 h-full" style={{ width: `${Math.min(100, Math.max(0, ofsPct))}%` }} />
                        </div>
                        <p className="text-[11px] text-textMuted">
                          Fresh issue money goes into the company balance sheet; Offer for Sale proceeds go to selling shareholders.
                        </p>
                      </div>

                      <div className="bg-slate-50/80 dark:bg-white/[0.025] border border-border/60 rounded-xl p-3.5 space-y-1.5">
                        <span className="font-bold text-textPrimary block">Promoter Shareholding & Dilution</span>
                        <div className="flex items-center gap-4 font-mono text-sm font-bold text-textPrimary">
                          <span>Pre-IPO: {ps.promoterPrePct?.displayValue || 'N/A'}</span>
                          <span className="text-textMuted">→</span>
                          <span>Post-IPO: {ps.promoterPostPct?.displayValue || 'N/A'}</span>
                        </div>
                        <p className="text-[11px] text-textMuted leading-snug">
                          {report.fundamentalAssessment?.promoterAndObjects}
                        </p>
                      </div>
                    </div>
                  );
                })()}

                {report.pricingAndStructure?.objectsOfIssue?.length > 0 && (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse min-w-[420px] text-xs">
                      <thead>
                        <tr className="border-b border-border/60 text-[10px] uppercase text-textMuted">
                          <th className="py-1.5 pr-3">Specified Purpose</th>
                          <th className="py-1.5 px-2 text-right">Amount</th>
                          <th className="py-1.5 px-2 text-right">% of Gross Issue</th>
                          <th className="py-1.5 pl-2 text-right">% of Fresh Issue</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/40">
                        {report.pricingAndStructure.objectsOfIssue.map((obj, idx) => (
                          <tr key={idx}>
                            <td className="py-1.5 pr-3 text-textPrimary">{obj.object}</td>
                            <td className="py-1.5 px-2 text-right font-mono">{obj.amountCr != null ? `₹${obj.amountCr} Cr` : '-'}</td>
                            <td className="py-1.5 px-2 text-right font-mono font-bold text-textPrimary">{obj.pctOfGrossIssue != null ? `${obj.pctOfGrossIssue}%` : '-'}</td>
                            <td className="py-1.5 pl-2 text-right font-mono text-textMuted">{obj.pctOfFreshIssue != null ? `${obj.pctOfFreshIssue}%` : '-'}</td>
                          </tr>
                        ))}
                        {report.pricingAndStructure.objectsUnallocatedRemainderCr > 0 && (
                          <tr className="bg-slate-50/60 dark:bg-white/[0.015] text-textMuted">
                            <td className="py-1.5 pr-3">Remaining Issue Expenses / Market Maker / Unspecified Portion</td>
                            <td className="py-1.5 px-2 text-right font-mono">₹{report.pricingAndStructure.objectsUnallocatedRemainderCr} Cr</td>
                            <td className="py-1.5 px-2 text-right font-mono" colSpan={2}>Reconcile with full RHP offer expenses</td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </>
          )}

          {/* ════════════════════════════════════════════════════════════════════════
              BAND 3: SECTIONS 08 – 13 (DEMAND, LONG-TERM, RISKS, MISSING, CHECKLIST, SOURCES)
             ════════════════════════════════════════════════════════════════════════ */}
          {showListingBand && (
            <>
              {/* 08 · Subscription & Listing Outlook */}
              <section className="bg-surface border border-border/80 rounded-2xl p-4 sm:p-5 space-y-3.5">
                {(() => {
                  const subBadge = formatLiveStatusBadge(report.liveMarket?.subscriptionState, report.liveMarket?.subscriptionStatus);
                  const subs = report.liveMarket?.subscriptions || {};
                  const allotmentCats = [
                    report.allotmentMechanics?.retail,
                    report.allotmentMechanics?.shni,
                    report.allotmentMechanics?.bhni,
                    report.allotmentMechanics?.nii,
                  ].filter(Boolean);

                  return (
                    <>
                      <SectionHeading
                        num="08"
                        title="Subscription & Listing Outlook"
                        subtitle={report.liveMarket?.subscriptionUpdatedAt
                          ? `Last reported snapshot: ${report.liveMarket.subscriptionUpdatedAt}`
                          : 'Exchange demand & allotment rules'}
                        rightSlot={
                          <span className={clsx('text-[10px] font-bold px-2.5 py-0.5 rounded-full border', subBadge.cls)}>
                            {subBadge.label}
                          </span>
                        }
                      />

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                        {[
                          { label: 'Retail / Individual', val: subs.retail?.displayValue || 'Not disclosed' },
                          { label: 'NII (Non-Institutional)', val: subs.nii?.displayValue || 'Not disclosed' },
                          { label: 'QIB (Institutional)', val: subs.qib?.displayValue || 'Not disclosed' },
                          {
                            label: 'Total Subscription',
                            val: subs.total?.displayValue || 'Not disclosed',
                            extra: subs.retailApplications?.value != null ? `${Number(subs.retailApplications.value).toLocaleString('en-IN')} Retail apps` : null,
                          },
                        ].map((b, i) => (
                          <div key={i} className="bg-slate-50/80 dark:bg-white/[0.025] border border-border/60 rounded-xl p-3">
                            <span className="text-[10px] text-textMuted block">{b.label}</span>
                            <p className="font-mono font-extrabold text-sm sm:text-base text-textPrimary mt-0.5">{b.val}</p>
                            {b.extra && <span className="text-[10px] text-textMuted">{b.extra}</span>}
                          </div>
                        ))}
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                        <div className="bg-slate-50/80 dark:bg-white/[0.025] border border-border/70 rounded-xl p-3.5 space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[10px] font-bold uppercase text-textMuted">Grey Market Premium</span>
                            <span className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300">
                              Unofficial
                            </span>
                          </div>
                          {report.listingScenarios?.gmpImplied?.available ? (
                            <>
                              <p className="text-base font-extrabold font-mono text-textPrimary">
                                {report.liveMarket?.gmp?.currentGmp?.displayValue || '₹0'}{' '}
                                <span className={clsx('text-xs', report.listingScenarios.gmpImplied.pctChange >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-500')}>
                                  ({report.listingScenarios.gmpImplied.pctChange >= 0 ? '+' : ''}{report.listingScenarios.gmpImplied.pctChange}%)
                                </span>
                              </p>
                              <p className="text-[11px] text-textMuted leading-snug">
                                Indicative level: ₹{report.listingScenarios.gmpImplied.indicativePrice}. Unofficial sentiment indicator only — never guaranteed.
                              </p>
                            </>
                          ) : (
                            <p className="text-textMuted">No reliable grey market quote available.</p>
                          )}
                        </div>

                        <div className="md:col-span-2 bg-slate-50/80 dark:bg-white/[0.025] border border-border/70 rounded-xl p-3.5 space-y-1.5">
                          <span className="text-[10px] font-bold uppercase text-textMuted block">Demand & Listing Takeaway</span>
                          <p className="text-textPrimary leading-relaxed">
                            {report.demandAndGmpInterpretation?.subscriptionTakeaway} {report.demandAndGmpInterpretation?.gmpCaveatAndContext}
                          </p>
                        </div>
                      </div>

                      {allotmentCats.length > 0 && (
                        <div className="space-y-2">
                          <span className="text-[11px] font-bold uppercase tracking-wider text-textMuted block">
                            Allotment Rules by Category ({report.allotmentMechanics?.segment})
                          </span>
                          {report.demandAndGmpInterpretation?.categoryAllocationNote && (
                            <p className="text-[11px] text-textMuted leading-relaxed">
                              {report.demandAndGmpInterpretation.categoryAllocationNote}
                            </p>
                          )}
                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
                            {allotmentCats.map((cat, idx) => (
                              <div key={idx} className="bg-slate-50/60 dark:bg-white/[0.02] border border-border/60 rounded-xl p-3 space-y-1">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-bold text-textPrimary">{cat.category}</span>
                                  <span className="font-mono text-xs font-bold text-primary">
                                    {cat.subscriptionMultiple != null ? `${cat.subscriptionMultiple}x` : 'Unavailable'}
                                  </span>
                                </div>
                                <p className="text-[11px] text-textPrimary font-medium">
                                  {cat.estimateType === 'application_count_lottery'
                                    ? cat.displayText
                                    : cat.subscriptionMultiple != null && cat.subscriptionMultiple <= 1 && cat.category?.includes('Retail')
                                      ? 'All valid bids at cut-off eligible (≤ 1x)'
                                      : cat.estimateType === 'proportionate'
                                        ? 'Proportionate allotment based on bid size'
                                        : 'Exact individual odds require valid application count'}
                                </p>
                                <p className="text-[10px] text-textMuted leading-snug">{cat.mechanism}</p>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </>
                  );
                })()}
              </section>

              {/* 09 · Long-Term Investment Outlook */}
              <section className="bg-surface border border-border/80 rounded-2xl p-4 sm:p-5 space-y-3.5">
                <SectionHeading
                  num="09"
                  title="Long-Term Investment Outlook"
                  subtitle="Pillar-by-pillar evaluation independent of short-term listing hype"
                  rightSlot={
                    <span className="text-xs font-bold text-primary">
                      {report.verdict?.fundamentalVerdict}
                    </span>
                  }
                />

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
                  {longTermPillars.map((p, idx) => (
                    <div key={idx} className="bg-slate-50/70 dark:bg-white/[0.02] border border-border/60 rounded-xl p-3 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-textPrimary">{p.title}</span>
                        <span className={clsx(
                          'text-[9px] font-bold uppercase px-1.5 py-0.5 rounded border',
                          p.tone === 'emerald'
                            ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/25'
                            : p.tone === 'red'
                              ? 'bg-red-500/10 text-red-600 dark:text-red-400 border-red-500/25'
                              : 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/25'
                        )}>
                          {p.status}
                        </span>
                      </div>
                      <p className="text-[11px] text-textMuted leading-snug">{p.text}</p>
                    </div>
                  ))}
                </div>
              </section>

              {/* 10 · Risk Factors & Red Flags */}
              <section className="bg-surface border border-red-500/20 rounded-2xl p-4 sm:p-5 space-y-3">
                <SectionHeading
                  num="10"
                  title={`Risk Factors & Red Flags (${sortedRisks.length})`}
                  subtitle={`${report.scores?.evaluatedRiskCategories ?? 7} of ${report.scores?.totalRiskCategories ?? 9} risk categories reviewed`}
                />

                {sortedRisks.length > 0 ? (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
                    {sortedRisks.map((risk, idx) => (
                      <div key={idx} className="bg-slate-50/70 dark:bg-white/[0.02] border border-border/70 rounded-xl p-3.5 space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className={clsx('text-[9px] font-bold uppercase px-1.5 py-0.5 rounded flex-shrink-0', getRiskBadgeTone(risk.severity))}>
                              {risk.severity}
                            </span>
                            <span className="font-bold text-textPrimary">{risk.title}</span>
                          </div>
                          <span className="text-[10px] text-textMuted flex-shrink-0">
                            {String(risk.category || '').replace(/_/g, ' ')}
                          </span>
                        </div>
                        <p className="text-textMuted leading-relaxed">
                          {risk.detail}
                          {renderHumanCitation(risk.evidenceIds)}
                        </p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-textMuted">No material red flags triggered in evaluated risk categories.</p>
                )}
              </section>

              {/* 11 · Missing Information & Research Data Quality */}
              <section className="bg-surface border border-border/80 rounded-2xl p-4 sm:p-5 space-y-3.5">
                <SectionHeading
                  num="11"
                  title="What Is Missing or Not Verified?"
                  subtitle="Standardized disclosure transparency and research quality summary"
                  rightSlot={
                    <span className={clsx('text-[10px] font-bold px-2.5 py-0.5 rounded-full border', getEvidenceTone(report.dataConfidence?.evidenceStatus))}>
                      {report.dataConfidence?.evidenceStatus}
                    </span>
                  }
                />

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  {MISSING_STATE_DEFINITIONS.map(def => (
                    <div key={def.state} className="bg-slate-50/70 dark:bg-white/[0.02] border border-border/60 rounded-xl p-2.5 space-y-1">
                      <span className={clsx('text-[9px] font-bold uppercase px-1.5 py-0.5 rounded border inline-block', def.cls)}>
                        {def.state}
                      </span>
                      <p className="text-[10px] text-textMuted leading-snug">{def.desc}</p>
                    </div>
                  ))}
                </div>

                {(report.dataConfidence?.missingDisclosuresStructured?.length > 0 || report.dataConfidence?.conflicts?.length > 0) && (
                  <div className="border border-border/70 rounded-xl divide-y divide-border/50 text-xs overflow-hidden">
                    {report.dataConfidence?.conflicts?.map((c, idx) => (
                      <div key={`conf-${idx}`} className="p-3 bg-amber-500/[0.04] flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
                        <div className="space-y-0.5">
                          <span className="font-bold text-textPrimary block">{formatConflictName(c.field)}</span>
                          <span className="text-[11px] text-textMuted">
                            {c.sourceA} ({c.valueA}) vs {c.sourceB} ({c.valueB})
                          </span>
                        </div>
                        <span className="text-[9px] font-bold uppercase px-2 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/25 self-start sm:self-center">
                          Basis Check
                        </span>
                      </div>
                    ))}
                    {(report.dataConfidence?.missingDisclosuresStructured || []).map((item, idx) => (
                      <div key={idx} className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-surface">
                        <div>
                          <span className="font-semibold text-textPrimary block">{item.category}</span>
                          <span className="text-[11px] text-textMuted">{item.detail}</span>
                        </div>
                        <span className={clsx('text-[9px] font-bold uppercase px-2 py-0.5 rounded border flex-shrink-0 self-start sm:self-center', getMissingStateTone(item.state))}>
                          {item.state}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {report.analysisLimitations?.length > 0 && (
                  <div className="bg-slate-50/70 dark:bg-white/[0.02] border border-border/60 rounded-xl p-3.5 text-xs space-y-1.5">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-textMuted block">
                      Key Research Limitations & Impact on Verdict
                    </span>
                    <ul className="list-disc pl-4 space-y-1 text-textMuted">
                      {report.analysisLimitations
                        .filter(lim => !/^\[(Not Disclosed|Not Extracted|Not Comparable|Not Verified)\]/i.test(lim))
                        .map((lim, i) => (
                          <li key={i} className="leading-snug">{lim}</li>
                        ))}
                    </ul>
                  </div>
                )}

                {/* Research Data Quality Metrics (Replaces "6D Split") */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs pt-1">
                  <div className="bg-slate-50/80 dark:bg-white/[0.025] border border-border/60 rounded-xl p-3">
                    <span className="text-[10px] text-textMuted block">Source Verification</span>
                    <span className="font-mono font-bold text-textPrimary">
                      {report.dataConfidence?.dimensions?.sourceAuthority ?? '-'}%
                    </span>
                  </div>
                  <div className="bg-slate-50/80 dark:bg-white/[0.025] border border-border/60 rounded-xl p-3">
                    <span className="text-[10px] text-textMuted block">Financial Coverage</span>
                    <span className="font-mono font-bold text-textPrimary">
                      {report.dataConfidence?.coveragePercentage ?? 0}%
                    </span>
                  </div>
                  <div className="bg-slate-50/80 dark:bg-white/[0.025] border border-border/60 rounded-xl p-3">
                    <span className="text-[10px] text-textMuted block">Live Feed Freshness</span>
                    <span className="font-mono font-bold text-textPrimary">
                      {report.dataConfidence?.dimensions?.freshness ?? '-'}%
                    </span>
                  </div>
                  <div className="bg-slate-50/80 dark:bg-white/[0.025] border border-border/60 rounded-xl p-3">
                    <span className="text-[10px] text-textMuted block">Risk Audit Scope</span>
                    <span className="font-mono font-bold text-textPrimary">
                      {report.scores?.evaluatedRiskCategories ?? 7} / {report.scores?.totalRiskCategories ?? 9} areas
                    </span>
                  </div>
                </div>
              </section>

              {/* 12 · Final Investor Checklist */}
              <section className="bg-surface border border-border/80 rounded-2xl p-4 sm:p-5 space-y-3">
                <SectionHeading
                  num="12"
                  title="Final Investor Checklist"
                  subtitle="Pre-application due diligence tracker (saved locally in your browser)"
                  rightSlot={
                    <span className="text-[11px] font-mono font-bold text-primary">
                      {checkedCount}/{INVESTOR_CHECKLIST_ITEMS.length} Reviewed
                    </span>
                  }
                />

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  {INVESTOR_CHECKLIST_ITEMS.map((item, idx) => {
                    const checked = Boolean(checkedItems[idx]);
                    return (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => toggleCheckItem(idx)}
                        className={clsx(
                          'flex items-start gap-2.5 p-2.5 rounded-xl border text-left transition-colors',
                          checked
                            ? 'bg-emerald-500/[0.06] border-emerald-500/25 text-textPrimary'
                            : 'bg-slate-50/60 dark:bg-white/[0.02] border-border/60 text-textMuted hover:text-textPrimary'
                        )}
                      >
                        {checked
                          ? <CheckSquare className="w-4 h-4 text-emerald-500 flex-shrink-0 mt-0.5" />
                          : <Square className="w-4 h-4 text-textMuted flex-shrink-0 mt-0.5" />}
                        <span className={clsx('leading-snug', checked && 'line-through opacity-80')}>{item}</span>
                      </button>
                    );
                  })}
                </div>
              </section>

              {/* 13 · Sources & Detailed Technical Evidence Layer */}
              <section id="tatvarth-sources-section" className="bg-slate-50/70 dark:bg-white/[0.02] border border-border/80 rounded-2xl p-4 sm:p-5 space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-md bg-slate-200 dark:bg-white/10 text-textPrimary">
                      13
                    </span>
                    <div>
                      <h4 className="text-xs sm:text-sm font-bold text-textPrimary">Sources, Scoring Methodology & Detailed Evidence</h4>
                      <p className="text-[11px] text-textMuted">
                        Sources used: {(report.dataConfidence?.sourcesUsed || []).join(' · ') || 'Official & RHP Feeds'}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowTechnicalSources(v => !v)}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary hover:underline"
                  >
                    <span>{showTechnicalSources ? 'Hide Audit Details' : 'Inspect Evidence & Rubric'}</span>
                    {showTechnicalSources ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  </button>
                </div>

                {/* Selected Provenance Drawer */}
                {selectedEvidence && (
                  <div className="bg-primary/5 border border-primary/30 rounded-xl p-3.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-bold text-primary text-[11px] break-all">
                        Evidence Record: {selectedEvidence.evidenceId}
                      </span>
                      <button
                        type="button"
                        onClick={() => setActiveEvidenceId(null)}
                        className="text-[11px] font-semibold text-textMuted hover:text-textPrimary"
                      >
                        Close
                      </button>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                      <div>
                        <span className="text-[10px] text-textMuted block">Verified Value</span>
                        <span className="font-bold text-textPrimary">{selectedEvidence.displayValue}</span>
                      </div>
                      <div>
                        <span className="text-[10px] text-textMuted block">Source</span>
                        <span className="font-semibold text-textPrimary">{selectedEvidence.sourceName}</span>
                      </div>
                      <div>
                        <span className="text-[10px] text-textMuted block">Period / Basis</span>
                        <span className="font-semibold text-textPrimary">
                          {[selectedEvidence.period, selectedEvidence.reportingBasis].filter(Boolean).join(' · ') || 'Issue Disclosure'}
                        </span>
                      </div>
                      <div>
                        <span className="text-[10px] text-textMuted block">Verification</span>
                        <span className="font-semibold text-textPrimary">{formatAuditStatusLabel(selectedEvidence.verificationStatus)}</span>
                      </div>
                    </div>
                    {selectedEvidence.sourceUrl && (
                      <a
                        href={selectedEvidence.sourceUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary hover:underline"
                      >
                        Open Source Document <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                )}

                {showTechnicalSources && (
                  <div className="space-y-3 pt-2 border-t border-border/50">
                    {/* Deterministic Scoring Breakdown Toggle */}
                    <div className="bg-surface border border-border/70 rounded-xl p-3.5 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold text-textPrimary">
                          Deterministic Scoring Breakdown (Fundamental {report.scores?.fundamentalScore}/{report.scores?.scorableMaxPoints} pts • Listing {report.scores?.listingScore ?? 'N/A'}/100)
                        </span>
                        <button
                          type="button"
                          onClick={() => setShowRubric(v => !v)}
                          className="text-[11px] font-semibold text-primary hover:underline"
                        >
                          {showRubric ? 'Collapse Rubric' : 'Show Full Rubric'}
                        </button>
                      </div>
                      {showRubric && (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-border/40">
                          <div className="space-y-1.5">
                            <span className="text-[10px] font-bold uppercase text-textMuted block">Fundamental Dimensions</span>
                            {(report.scores?.fundamentalBreakdown || []).map(dim => (
                              <div key={dim.id} className="flex items-start justify-between gap-2 py-1 border-b border-border/30 last:border-0">
                                <div>
                                  <p className="font-semibold text-textPrimary">{dim.name}</p>
                                  <p className="text-[10px] text-textMuted">{dim.rationale}</p>
                                </div>
                                <span className="font-mono font-bold flex-shrink-0">
                                  {dim.score === null ? `N/D (${dim.maxPoints})` : `${dim.score}/${dim.maxPoints}`}
                                </span>
                              </div>
                            ))}
                          </div>
                          <div className="space-y-1.5">
                            <span className="text-[10px] font-bold uppercase text-textMuted block">Listing Demand Dimensions</span>
                            {(report.scores?.listingBreakdown || []).map(dim => (
                              <div key={dim.id} className="flex items-start justify-between gap-2 py-1 border-b border-border/30 last:border-0">
                                <div>
                                  <p className="font-semibold text-textPrimary">{dim.name}</p>
                                  <p className="text-[10px] text-textMuted">{dim.rationale}</p>
                                </div>
                                <span className="font-mono font-bold flex-shrink-0">
                                  {dim.score === null ? `N/D (${dim.maxPoints})` : `${dim.score}/${dim.maxPoints}`}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Cited Evidence Records List */}
                    {report.sourceReferences && (
                      <div className="space-y-1.5">
                        <span className="text-[10px] font-bold uppercase text-textMuted block">
                          Verified Evidence Records (Click any pill to inspect)
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          {Object.keys(report.sourceReferences).slice(0, 24).map(evId => (
                            <button
                              key={evId}
                              type="button"
                              onClick={() => setActiveEvidenceId(prev => prev === evId ? null : evId)}
                              className={clsx(
                                'text-[10px] font-mono px-2 py-0.5 rounded border transition-colors',
                                activeEvidenceId === evId
                                  ? 'bg-primary text-white border-primary'
                                  : 'bg-surface text-textMuted border-border/70 hover:border-primary/50 hover:text-primary'
                              )}
                            >
                              {evId}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Clean Audit Metadata Footer */}
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-textMuted pt-2 border-t border-border/40 font-mono">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        Data As Of: {report.meta?.dataAsOf ? new Date(report.meta.dataAsOf).toLocaleString('en-IN') : 'Live'}
                      </span>
                      <span>
                        Model: {report.meta?.modelVersion} · Ruleset: {report.meta?.rulesetVersion}
                      </span>
                      <span>
                        {report.meta?.cacheHit ? `Cached (${report.meta.cacheLayer})` : `Latency: ${report.meta?.latencyMs}ms`}
                      </span>
                    </div>
                  </div>
                )}
              </section>
            </>
          )}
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
