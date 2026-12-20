import { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  Search, RefreshCw, AlertCircle, Eye, X, Layers, Clock,
  CheckCircle2, Calendar, Activity, ChevronRight, FileText, Info,
  Calculator, Sparkles, AlertTriangle, ExternalLink
} from 'lucide-react';
import clsx from 'clsx';
import { apiClient } from '../../services/apiClient';
import Loader, { Spinner } from '../Common/Loader';

const BUCKET_OPTIONS = [
  { id: 'ALL', label: 'All' },
  { id: 'OPEN', label: 'Open' },
  { id: 'UPCOMING', label: 'Upcoming' },
  { id: 'CLOSED', label: 'Completed / Closed' },
];

function TonePill({ label, tone = 'neutral' }) {
  return (
    <span
      className={clsx(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-bold whitespace-nowrap',
        tone === 'emerald'
          ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25'
          : tone === 'amber'
          ? 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/25'
          : 'bg-background text-textMuted border-border'
      )}
    >
      {tone === 'emerald' && <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />}
      {label || 'Listed'}
    </span>
  );
}

function CompanyLogo({ logoUrl, title }) {
  const [imgFailed, setImgFailed] = useState(false);
  const initials = (title || 'CA').replace(/[^A-Za-z0-9]/g, '').slice(0, 2).toUpperCase() || 'CA';

  if (!logoUrl || imgFailed) {
    return (
      <div className="w-10 h-10 shrink-0 rounded-xl bg-primary/10 border border-primary/20 flex items-center justify-center font-bold text-xs text-primary">
        {initials}
      </div>
    );
  }

  return (
    <div className="w-10 h-10 shrink-0 rounded-xl bg-white border border-border p-1.5 flex items-center justify-center overflow-hidden">
      <img
        src={logoUrl}
        alt=""
        loading="lazy"
        onError={() => setImgFailed(true)}
        className="w-full h-full object-contain"
      />
    </div>
  );
}

function RightsEntitlementCalculator({ calc }) {
  const [mode, setMode] = useState('shares');
  const [qtyRaw, setQtyRaw] = useState('100');

  if (!calc || !calc.ratioNum || !calc.ratioDen) return null;

  const qty = Math.max(0, Math.floor(Number(qtyRaw) || 0));
  const held = mode === 're' ? 0 : qty;
  const exactEnt = mode === 're' ? qty : (qty * calc.ratioNum) / calc.ratioDen;
  const entitled = Math.floor(exactEnt + 1e-9);
  const payNowAmt = Math.round(entitled * (calc.payNow || calc.issuePrice || 0));
  const totalOutlayAmt = Math.round(entitled * (calc.issuePrice || 0));

  const terp = calc.isExRights
    ? calc.cumPrice > 0
      ? (calc.ratioDen * calc.cumPrice + calc.ratioNum * calc.issuePrice) / (calc.ratioNum + calc.ratioDen)
      : 0
    : calc.marketPrice > 0
    ? (calc.ratioDen * calc.marketPrice + calc.ratioNum * calc.issuePrice) / (calc.ratioNum + calc.ratioDen)
    : 0;
  const exRefPrice = calc.isExRights ? calc.marketPrice : terp;
  const reValPerShare = exRefPrice > 0 ? Math.max(0, exRefPrice - calc.issuePrice) : 0;
  const reTotalPaper = Math.round(entitled * reValPerShare);

  const fmtINR = (val) => `₹${Math.round(val).toLocaleString('en-IN')}`;
  const fmtPx = (val) =>
    `₹${(Math.round(val * 100) / 100).toLocaleString('en-IN', {
      minimumFractionDigits: val % 1 ? 2 : 0,
      maximumFractionDigits: 2,
    })}`;

  return (
    <div className="rounded-2xl border border-border bg-surface overflow-hidden shadow-sm">
      <div className="px-4 py-3 border-b border-border flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Calculator className="w-4 h-4 text-primary" />
          <h4 className="text-xs sm:text-sm font-bold text-textPrimary">
            Entitlement &amp; Cost Calculator
          </h4>
          <span className="px-2 py-0.5 rounded-md bg-primary/10 text-primary border border-primary/20 text-[10px] font-bold font-mono">
            Ratio {calc.ratioNum}:{calc.ratioDen}
          </span>
        </div>

        <div className="inline-flex rounded-xl border border-border bg-background p-0.5">
          {[
            { id: 'shares', label: 'Shares Held' },
            { id: 're', label: 'REs Held' },
          ].map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setMode(opt.id)}
              className={clsx(
                'px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors cursor-pointer',
                mode === opt.id ? 'bg-primary text-white' : 'text-textMuted hover:text-textPrimary'
              )}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      <div className="p-4 grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
        <div className="lg:col-span-4 space-y-1.5">
          <label className="block text-[11px] font-bold uppercase tracking-wider text-textMuted">
            {mode === 're' ? 'Rights Entitlements (REs)' : 'Shares Held on Record Date'}
          </label>
          <input
            type="number"
            min="1"
            step="1"
            value={qtyRaw}
            onChange={(e) => setQtyRaw(e.target.value)}
            className="w-full h-10 rounded-xl border border-border bg-background px-3 text-sm font-bold font-mono text-textPrimary outline-none focus:border-primary focus:ring-2 focus:ring-primary/10"
          />
          <p className="text-[11px] text-textMuted">
            Issue Price {fmtPx(calc.issuePrice)}/sh{calc.payNow < calc.issuePrice ? ` (${fmtPx(calc.payNow)} payable now)` : ''}
          </p>
        </div>

        <div className="lg:col-span-8 grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <div className="rounded-xl border border-border bg-background p-3">
            <p className="text-[10px] uppercase tracking-wider font-bold text-textMuted">Eligible Rights</p>
            <p className="text-base font-extrabold font-mono text-primary mt-1">
              {entitled.toLocaleString('en-IN')}
            </p>
            <p className="text-[10px] text-textMuted mt-0.5 truncate">new shares</p>
          </div>

          <div className="rounded-xl border border-border bg-background p-3">
            <p className="text-[10px] uppercase tracking-wider font-bold text-textMuted">
              {calc.payNow < calc.issuePrice ? 'Payable Now' : 'Amount Needed'}
            </p>
            <p className="text-base font-extrabold font-mono text-textPrimary mt-1">
              {fmtINR(payNowAmt)}
            </p>
            <p className="text-[10px] text-textMuted mt-0.5 truncate">
              {calc.payNow < calc.issuePrice ? `Total ${fmtINR(totalOutlayAmt)}` : 'full application'}
            </p>
          </div>

          <div className="rounded-xl border border-border bg-background p-3">
            <p className="text-[10px] uppercase tracking-wider font-bold text-textMuted">Post-Issue Qty</p>
            <p className="text-base font-extrabold font-mono text-textPrimary mt-1">
              {(held + entitled).toLocaleString('en-IN')}
            </p>
            <p className="text-[10px] text-textMuted mt-0.5 truncate">
              {mode === 're' ? 'rights allotment' : `${held} + ${entitled}`}
            </p>
          </div>

          <div className="rounded-xl border border-border bg-background p-3">
            <p className="text-[10px] uppercase tracking-wider font-bold text-textMuted">Paper RE Value</p>
            <p className="text-base font-extrabold font-mono text-emerald-600 dark:text-emerald-400 mt-1">
              {reTotalPaper > 0 ? fmtINR(reTotalPaper) : '—'}
            </p>
            <p className="text-[10px] text-textMuted mt-0.5 truncate">
              {reValPerShare > 0 ? `${fmtPx(reValPerShare)}/RE · TERP ${terp ? fmtPx(terp) : '—'}` : (terp ? `TERP ${fmtPx(terp)}` : 'at record px')}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function BidsCategoryView({ sectionMeta, refreshSignal = 0 }) {
  const categoryId = sectionMeta.id;
  const SectionIcon = sectionMeta.icon;

  // Persist category data across tab switches in module session state to avoid redundant API calls
  const [cacheByCat, setCacheByCat] = useState({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [bucketFilter, setBucketFilter] = useState('ALL');

  // Detail modal state
  const [selectedItem, setSelectedItem] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailRefreshing, setDetailRefreshing] = useState(false);
  const [detailData, setDetailData] = useState(null);
  const [detailError, setDetailError] = useState(null);
  const [showAllInsights, setShowAllInsights] = useState(false);
  const detailReqRef = useRef(0);

  const payload = cacheByCat[categoryId] || null;
  const items = payload?.data || [];
  const chips = payload?.summaryChips || [];

  const fetchCategoryData = async (forceRefresh = false) => {
    setLoading(true);
    setError(null);
    try {
      const url = forceRefresh
        ? `/api/market/bids/${categoryId}?refresh=true`
        : `/api/market/bids/${categoryId}`;
      const res = await apiClient(url);
      if (res && Array.isArray(res.data)) {
        setCacheByCat((prev) => ({ ...prev, [categoryId]: res }));
      }
    } catch (err) {
      console.error(err);
      setError(err.message || `Failed to load ${sectionMeta.label} data`);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setSearchQuery('');
    setBucketFilter('ALL');
    if (!cacheByCat[categoryId]) {
      fetchCategoryData(false);
    }
  }, [categoryId]);

  useEffect(() => {
    if (refreshSignal > 0) {
      fetchCategoryData(true);
    }
  }, [refreshSignal]);

  const loadItemDetail = async (item, forceRefresh = false) => {
    const reqId = ++detailReqRef.current;
    if (!forceRefresh) {
      setSelectedItem(item);
      setDetailData(null);
      setDetailLoading(true);
      setShowAllInsights(false);
    } else {
      setDetailRefreshing(true);
    }
    setDetailError(null);

    if (!item?.slug) {
      setDetailError('Detailed schedule & terms are unavailable for this row.');
      setDetailLoading(false);
      setDetailRefreshing(false);
      return;
    }

    try {
      const url = forceRefresh
        ? `/api/market/bids/${categoryId}/${item.slug}?refresh=true`
        : `/api/market/bids/${categoryId}/${item.slug}`;
      const res = await apiClient(url);
      if (detailReqRef.current !== reqId) return;
      setDetailData(res);
    } catch (err) {
      if (detailReqRef.current !== reqId) return;
      console.error(err);
      setDetailError('Could not load issue details. Please try again.');
    } finally {
      if (detailReqRef.current === reqId) {
        setDetailLoading(false);
        setDetailRefreshing(false);
      }
    }
  };

  const closeDetailModal = () => {
    detailReqRef.current += 1;
    setSelectedItem(null);
    setDetailData(null);
    setDetailError(null);
    setDetailLoading(false);
    setDetailRefreshing(false);
  };

  useEffect(() => {
    if (!selectedItem) return undefined;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e) => {
      if (e.key === 'Escape') closeDetailModal();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [selectedItem]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (bucketFilter !== 'ALL' && item.sectionBucket !== bucketFilter) return false;
      if (!q) return true;
      const metricBlob = (item.metrics || []).map((m) => `${m.value} ${m.sub}`).join(' ').toLowerCase();
      return (
        (item.title || '').toLowerCase().includes(q) ||
        (item.subtitle || '').toLowerCase().includes(q) ||
        (item.statusLabel || '').toLowerCase().includes(q) ||
        metricBlob.includes(q)
      );
    });
  }, [items, bucketFilter, searchQuery]);

  // Determine uniform table column headers across current filtered slice (use up to 5 clean columns)
  const displayHeaders = useMemo(() => {
    const sourceRow = filteredItems[0] || items[0];
    if (!sourceRow?.metrics?.length) return [];
    return sourceRow.metrics.slice(0, 5).map((m) => m.label);
  }, [filteredItems, items]);

  const bucketCounts = useMemo(() => ({
    ALL: items.length,
    OPEN: items.filter((i) => i.sectionBucket === 'OPEN').length,
    UPCOMING: items.filter((i) => i.sectionBucket === 'UPCOMING').length,
    CLOSED: items.filter((i) => i.sectionBucket === 'CLOSED').length,
  }), [items]);

  const detailModal = selectedItem
    ? createPortal(
        <div
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeDetailModal();
          }}
          className="fixed inset-0 z-[100] flex items-center justify-center p-0 sm:p-4 md:p-6 bg-slate-900/55 dark:bg-black/80 backdrop-blur-sm animate-fade-in"
        >
          <div className="w-full h-full sm:h-[88vh] sm:max-h-[820px] max-w-5xl rounded-none sm:rounded-2xl overflow-hidden border border-border bg-surface shadow-2xl flex flex-col">
            {/* Modal Header */}
            <div className="shrink-0 px-4 sm:px-6 py-4 border-b border-border bg-surface flex items-start sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3.5 min-w-0">
                <CompanyLogo logoUrl={selectedItem.logoUrl} title={selectedItem.title} />
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-base sm:text-lg font-bold text-textPrimary font-display truncate">
                      {detailData?.title || selectedItem.title}
                    </h3>
                    <TonePill label={selectedItem.statusLabel} tone={selectedItem.statusTone} />
                  </div>
                  {(detailData?.tickerMeta || selectedItem.subtitle || detailData?.lead) && (
                    <p className="text-xs text-textMuted mt-1 truncate">
                      {detailData?.tickerMeta || selectedItem.subtitle || detailData?.lead}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {selectedItem.slug && (
                  <button
                    type="button"
                    onClick={() => loadItemDetail(selectedItem, true)}
                    disabled={detailLoading || detailRefreshing}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-border bg-surface hover:bg-surfaceHover text-xs font-semibold text-textPrimary transition-colors disabled:opacity-50 cursor-pointer"
                  >
                    <RefreshCw className={clsx('w-3.5 h-3.5 text-primary', detailRefreshing && 'animate-spin')} />
                    <span className="hidden sm:inline">Refresh</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={closeDetailModal}
                  aria-label="Close dialog"
                  className="w-9 h-9 flex items-center justify-center rounded-xl border border-border bg-surface hover:bg-surfaceHover text-textMuted hover:text-textPrimary transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Modal Scrollable Body */}
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain bg-background/70 dark:bg-background/60 p-4 sm:p-6 space-y-5">
              {detailLoading ? (
                <div className="min-h-[300px] flex items-center justify-center">
                  <Loader text={`Loading ${sectionMeta.label} details...`} />
                </div>
              ) : detailError ? (
                <div className="p-5 bg-surface border border-rose-500/25 rounded-2xl flex items-start gap-3">
                  <AlertCircle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                  <div>
                    <p className="text-sm font-bold text-rose-700 dark:text-rose-300">Unable to load details</p>
                    <p className="text-xs text-textMuted mt-1">{detailError}</p>
                  </div>
                </div>
              ) : detailData ? (
                <>
                  {/* Status Banner & Concise Overview */}
                  {detailData.statusBanner?.headline && (
                    <div
                      className={clsx(
                        'rounded-2xl border p-4 shadow-sm',
                        detailData.statusBanner.state === 'OPEN'
                          ? 'border-emerald-500/30 bg-emerald-500/[0.06]'
                          : detailData.statusBanner.state === 'CLOSED'
                          ? 'border-border bg-surface'
                          : 'border-amber-500/30 bg-amber-500/[0.06]'
                      )}
                    >
                      <div className="flex items-start justify-between gap-3 flex-wrap">
                        <div>
                          <p className="text-[10px] font-bold uppercase tracking-wider text-textMuted">
                            {detailData.statusBanner.kicker || 'Issue Window Status'}
                          </p>
                          <p className="text-sm sm:text-base font-bold text-textPrimary mt-1">
                            {detailData.statusBanner.headline}
                          </p>
                          {detailData.statusBanner.note && (
                            <p className="text-xs text-textSecondary mt-1 leading-relaxed">
                              {detailData.statusBanner.note}
                            </p>
                          )}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Top Key Metrics Chips */}
                  {detailData.summaryChips?.length > 0 && (
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                      {detailData.summaryChips.map((chip, idx) => (
                        <div key={idx} className="rounded-xl border border-border bg-surface px-3.5 py-3 shadow-sm">
                          <p className="text-[10px] uppercase tracking-wider font-bold text-textMuted truncate">
                            {chip.label}
                          </p>
                          <p
                            className={clsx(
                              'text-base sm:text-lg font-extrabold font-mono mt-1 truncate',
                              chip.tone === 'good'
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : chip.tone === 'warn'
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-primary'
                            )}
                          >
                            {chip.value}
                          </p>
                          {chip.sub && (
                            <p className="text-[11px] text-textMuted mt-0.5 truncate">{chip.sub}</p>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {/* 6-Step Key Milestone Timeline */}
                  {detailData.timeline?.length > 0 && (
                    <div className="rounded-2xl border border-border bg-surface p-4 shadow-sm">
                      <div className="flex items-center gap-2 mb-3">
                        <Calendar className="w-4 h-4 text-primary" />
                        <h4 className="text-xs sm:text-sm font-bold text-textPrimary">Key Dates &amp; Schedule</h4>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                        {detailData.timeline.map((step, si) => (
                          <div
                            key={`${step.label}-${si}`}
                            className={clsx(
                              'rounded-xl border p-2.5 transition-colors',
                              step.state === 'now'
                                ? 'border-primary/40 bg-primary/10'
                                : step.state === 'done'
                                ? 'border-border bg-background/70'
                                : 'border-border bg-background'
                            )}
                          >
                            <div className="flex items-center justify-between gap-1.5">
                              <span className="text-[10px] uppercase tracking-wider font-bold text-textMuted truncate">
                                {step.label}
                              </span>
                              {step.state === 'done' ? (
                                <CheckCircle2 className="w-3 h-3 text-emerald-500 shrink-0" />
                              ) : (
                                <Clock className="w-3 h-3 text-primary shrink-0" />
                              )}
                            </div>
                            <p className="text-xs sm:text-sm font-bold font-mono text-textPrimary mt-1">
                              {step.date}
                            </p>
                            {step.year && (
                              <p className="text-[10px] font-mono text-textMuted">{step.year}</p>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Interactive Rights Entitlement Calculator */}
                  {detailData.calculator && (
                    <RightsEntitlementCalculator calc={detailData.calculator} />
                  )}

                  {/* Key Takeaways / Quantitative Insights (compact, max 4 unless expanded) */}
                  {detailData.insights?.length > 0 && (
                    <div className="rounded-2xl border border-border bg-surface overflow-hidden shadow-sm">
                      <div className="px-4 py-3 border-b border-border flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Sparkles className="w-4 h-4 text-primary" />
                          <h4 className="text-xs sm:text-sm font-bold text-textPrimary">Key Insights</h4>
                        </div>
                        {detailData.insights.length > 4 && (
                          <button
                            type="button"
                            onClick={() => setShowAllInsights((v) => !v)}
                            className="text-[11px] font-bold text-primary hover:underline cursor-pointer"
                          >
                            {showAllInsights ? 'Show Top 4' : `Show All (${detailData.insights.length})`}
                          </button>
                        )}
                      </div>
                      <div className="p-3.5 grid grid-cols-1 md:grid-cols-2 gap-2.5">
                        {(showAllInsights ? detailData.insights : detailData.insights.slice(0, 4)).map((ins, ii) => (
                          <div
                            key={ii}
                            className={clsx(
                              'rounded-xl border p-3 flex items-start gap-2.5',
                              ins.tone === 'warn'
                                ? 'border-amber-500/25 bg-amber-500/[0.05]'
                                : ins.tone === 'good'
                                ? 'border-emerald-500/25 bg-emerald-500/[0.05]'
                                : 'border-border bg-background'
                            )}
                          >
                            {ins.tone === 'warn' ? (
                              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                            ) : ins.tone === 'good' ? (
                              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                            ) : (
                              <Info className="w-4 h-4 text-primary shrink-0 mt-0.5" />
                            )}
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-textPrimary leading-snug">{ins.title}</p>
                              {ins.summary && (
                                <p className="text-[11px] text-textMuted mt-1 leading-relaxed line-clamp-3">
                                  {ins.summary}
                                </p>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Key Facts Grid */}
                  {detailData.facts?.length > 0 && (
                    <div className="rounded-2xl border border-border bg-surface overflow-hidden shadow-sm">
                      <div className="px-4 py-3 border-b border-border flex items-center gap-2">
                        <FileText className="w-4 h-4 text-primary" />
                        <h4 className="text-xs sm:text-sm font-bold text-textPrimary">Issue Terms &amp; Valuation</h4>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:gap-px bg-border">
                        {detailData.facts.map((fact, idx) => (
                          <div
                            key={`${fact.label}-${idx}`}
                            className="bg-surface px-4 py-3 flex items-start justify-between gap-4 text-xs"
                          >
                            <span className="text-textMuted font-medium shrink-0 max-w-[46%]">{fact.label}</span>
                            <span className="text-textPrimary font-bold font-mono text-right break-words">
                              {fact.value}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Partly-Paid Installments Schedule (if any) */}
                  {detailData.paymentSchedule?.length > 0 && (
                    <div className="rounded-2xl border border-border bg-surface overflow-hidden shadow-sm">
                      <div className="px-4 py-3 border-b border-border flex items-center gap-2">
                        <Layers className="w-4 h-4 text-primary" />
                        <h4 className="text-xs sm:text-sm font-bold text-textPrimary">Partly-Paid Call Schedule</h4>
                      </div>
                      <div className="divide-y divide-border">
                        {detailData.paymentSchedule.map((step, pi) => (
                          <div key={pi} className="px-4 py-3 flex items-start justify-between gap-4 text-xs">
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="font-bold text-textPrimary">{step.name}</span>
                                {step.badge && (
                                  <span className="px-2 py-0.5 rounded-full border border-border bg-background text-[10px] font-bold text-textMuted">
                                    {step.badge}
                                  </span>
                                )}
                              </div>
                              {step.when && <p className="text-textMuted mt-0.5">{step.when}</p>}
                            </div>
                            <div className="text-right shrink-0">
                              <p className="font-bold font-mono text-primary">{step.amount}</p>
                              {step.sharesNote && <p className="text-[10px] text-textMuted">{step.sharesNote}</p>}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Breakdown Tables (Daily Subscription, Financials, Objects, NCD Series) */}
                  {(detailData.tables || []).map((tbl, idx) => (
                    <div key={idx} className="rounded-2xl border border-border bg-surface overflow-hidden shadow-sm">
                      <div className="px-4 py-3 border-b border-border flex items-center justify-between gap-2">
                        <h4 className="text-xs sm:text-sm font-bold text-textPrimary">{tbl.title}</h4>
                        <span className="text-[11px] font-mono text-textMuted">{tbl.rows.length} rows</span>
                      </div>
                      <div className={clsx('overflow-x-auto', tbl.rows.length > 7 && 'max-h-[300px] overflow-y-auto')}>
                        <table className="w-full text-left text-xs border-collapse">
                          <thead className="sticky top-0 z-10 bg-background border-b border-border text-[10px] uppercase tracking-wider font-bold text-textMuted">
                            <tr>
                              {tbl.headers.map((h, hi) => (
                                <th key={hi} className="px-4 py-2.5 whitespace-nowrap">
                                  {h}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-border">
                            {tbl.rows.map((rowVals, ri) => (
                              <tr key={ri} className="hover:bg-surfaceHover transition-colors">
                                {rowVals.map((val, ci) => (
                                  <td
                                    key={ci}
                                    className={clsx(
                                      'px-4 py-2.5',
                                      ci === 0 ? 'font-bold text-textPrimary' : 'font-mono text-textSecondary'
                                    )}
                                  >
                                    {val || '—'}
                                  </td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ))}

                  {/* Official Filings & Offer Documents */}
                  {detailData.documents?.length > 0 && (
                    <div className="rounded-2xl border border-border bg-surface p-4 shadow-sm flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-2 text-xs font-bold text-textPrimary">
                        <FileText className="w-4 h-4 text-primary" />
                        <span>Official Filings</span>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {detailData.documents.map((doc, di) => (
                          <a
                            key={di}
                            href={doc.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-background hover:bg-surfaceHover px-3 py-1.5 text-xs font-bold text-primary transition-colors"
                          >
                            <span>{doc.label}</span>
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        ))}
                      </div>
                    </div>
                  )}

                  {!detailData.summaryChips?.length && !detailData.facts?.length && !detailData.tables?.length && (
                    <div className="rounded-2xl border border-border bg-surface p-8 text-center">
                      <Info className="w-7 h-7 mx-auto text-textMuted mb-2" />
                      <p className="text-sm font-bold text-textPrimary">Summary View Only</p>
                      <p className="text-xs text-textMuted mt-1">
                        Additional tabular schedules are not yet published for this issue.
                      </p>
                    </div>
                  )}
                </>
              ) : null}
            </div>

            {/* Modal Footer */}
            <div className="shrink-0 px-4 sm:px-6 py-3 border-t border-border bg-surface flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-[11px] text-textMuted min-w-0">
                <Clock className="w-3.5 h-3.5 shrink-0 text-primary" />
                <span className="truncate">
                  {detailData?.scrapedAt
                    ? `Synced ${new Date(detailData.scrapedAt).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })} IST`
                    : `${sectionMeta.label} Details`}
                </span>
              </div>
              <button
                type="button"
                onClick={closeDetailModal}
                className="px-4 py-2 rounded-xl border border-border bg-background hover:bg-surfaceHover text-textPrimary text-xs font-bold transition-colors cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>,
        document.body
      )
    : null;

  return (
    <>
      {/* 4 Clean KPI Cards */}
      <section className="grid grid-cols-2 xl:grid-cols-4 gap-3">
        {loading && !payload ? (
          [0, 1, 2, 3].map((k) => (
            <div key={k} className="rounded-2xl border border-border bg-surface p-4 sm:p-5 flex items-center gap-4 animate-pulse shadow-sm">
              <div className="w-11 h-11 rounded-xl bg-surfaceHover" />
              <div className="flex-1 space-y-2">
                <div className="h-2.5 bg-surfaceHover rounded w-1/2" />
                <div className="h-6 bg-surfaceHover rounded w-3/4" />
              </div>
            </div>
          ))
        ) : chips.length > 0 ? (
          chips.slice(0, 4).map((chip, idx) => {
            const ChipIcon = idx === 0 ? Activity : idx === 1 ? Calendar : idx === 2 ? Layers : CheckCircle2;
            return (
              <div
                key={idx}
                className="rounded-2xl border border-border bg-surface p-4 sm:p-5 flex items-center gap-4 shadow-sm"
              >
                <div className="w-11 h-11 rounded-xl bg-primary/10 border border-primary/20 text-primary flex items-center justify-center shrink-0">
                  <ChipIcon className="w-5 h-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-textMuted truncate">
                    {chip.label}
                  </p>
                  <p className="text-xl sm:text-2xl font-bold font-mono tabular-nums text-textPrimary mt-0.5 truncate">
                    {chip.value}
                  </p>
                </div>
              </div>
            );
          })
        ) : (
          <div className="col-span-2 xl:col-span-4 rounded-2xl border border-border bg-surface p-4 text-xs text-textMuted flex items-center gap-2">
            <SectionIcon className="w-4 h-4 text-primary" />
            <span>Showing {items.length} tracked {sectionMeta.label.toLowerCase()} records.</span>
          </div>
        )}
      </section>

      {/* Error Notice */}
      {error && (
        <div className="rounded-2xl border border-rose-500/25 bg-surface px-4 py-3.5 flex items-start gap-3 shadow-sm">
          <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold text-rose-700 dark:text-rose-300">Unable to refresh {sectionMeta.label}</p>
            <p className="text-xs text-textMuted mt-0.5">{error}</p>
          </div>
        </div>
      )}

      {/* Workspace Container */}
      <section className="rounded-2xl sm:rounded-3xl border border-border bg-surface shadow-sm overflow-hidden">
        {/* Search + Filter Toolbar */}
        <div className="p-4 sm:p-5 border-b border-border flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="relative w-full sm:w-[340px]">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-textMuted pointer-events-none" />
            <input
              type="text"
              placeholder={`Search ${sectionMeta.label.toLowerCase()} company, symbol or terms...`}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full h-10 rounded-xl border border-border bg-background pl-10 pr-9 text-sm text-textPrimary placeholder:text-textMuted/60 outline-none focus:border-primary focus:ring-2 focus:ring-primary/10"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-lg flex items-center justify-center text-textMuted hover:text-textPrimary hover:bg-surfaceHover"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-hide">
            {BUCKET_OPTIONS.map((b) => (
              <button
                key={b.id}
                type="button"
                onClick={() => setBucketFilter(b.id)}
                className={clsx(
                  'inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 py-1.5 text-xs font-bold transition-colors cursor-pointer',
                  bucketFilter === b.id
                    ? 'border-primary bg-primary text-white shadow-sm'
                    : 'border-border bg-background text-textMuted hover:bg-surfaceHover hover:text-textPrimary'
                )}
              >
                <span>{b.label}</span>
                <span
                  className={clsx(
                    'px-1.5 py-0.2 rounded-md text-[10px] font-mono',
                    bucketFilter === b.id ? 'bg-white/20 text-white' : 'bg-surface text-textMuted border border-border'
                  )}
                >
                  {bucketCounts[b.id] || 0}
                </span>
              </button>
            ))}

            <button
              type="button"
              onClick={() => fetchCategoryData(true)}
              disabled={loading}
              className="ml-1 inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl border border-border bg-background hover:bg-surfaceHover px-3 py-1.5 text-xs font-bold text-textPrimary transition-colors disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={clsx('w-3.5 h-3.5 text-primary', loading && 'animate-spin')} />
              <span>Sync</span>
            </button>
          </div>
        </div>

        {/* Count Strip */}
        <div className="px-4 sm:px-5 py-2.5 border-b border-border bg-background/80 flex flex-wrap items-center justify-between gap-2 text-xs text-textMuted">
          <div className="flex items-center gap-2">
            <span>Showing</span>
            <span className="px-2 py-0.5 rounded-md bg-surface border border-border text-[11px] font-bold text-textPrimary font-mono">
              {filteredItems.length}
            </span>
            <span>of {items.length} issues</span>
          </div>
          {payload?.scrapedAt && (
            <span className="text-[11px] font-mono">
              Synced {new Date(payload.scrapedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })} IST
            </span>
          )}
        </div>

        {/* Data Body */}
        {loading && items.length === 0 ? (
          <div className="py-20 flex items-center justify-center">
            <Loader text={`Loading ${sectionMeta.label}...`} />
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="py-16 text-center px-5">
            <Search className="w-6 h-6 mx-auto text-textMuted mb-2" />
            <p className="text-sm font-bold text-textPrimary">No matching {sectionMeta.label.toLowerCase()} records</p>
            <p className="text-xs text-textMuted mt-1">Try switching status tabs or clearing your search filter.</p>
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead className="bg-background border-b border-border text-[10px] uppercase tracking-wider font-bold text-textMuted">
                  <tr>
                    <th className="px-5 py-3.5">Company / Issue</th>
                    {displayHeaders.map((h, hi) => (
                      <th key={hi} className="px-4 py-3.5 whitespace-nowrap">
                        {h}
                      </th>
                    ))}
                    <th className="px-4 py-3.5 text-center">Status</th>
                    <th className="px-5 py-3.5 text-right">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filteredItems.map((item) => {
                    const isItemLoading = detailLoading && selectedItem?.id === item.id;
                    return (
                      <tr key={item.id} className="group hover:bg-surfaceHover transition-colors">
                        <td className="px-5 py-3.5">
                          <div className="flex items-center gap-3 min-w-[210px]">
                            <CompanyLogo logoUrl={item.logoUrl} title={item.title} />
                            <div className="min-w-0">
                              <p className="font-bold text-sm text-textPrimary group-hover:text-primary transition-colors truncate max-w-[240px]">
                                {item.title}
                              </p>
                              {item.subtitle && (
                                <p className="text-[11px] text-textMuted truncate max-w-[240px] mt-0.5">
                                  {item.subtitle}
                                </p>
                              )}
                            </div>
                          </div>
                        </td>

                        {displayHeaders.map((headerName, hi) => {
                          const cell = (item.metrics || []).find((m) => m.label === headerName) || item.metrics?.[hi];
                          return (
                            <td key={hi} className="px-4 py-3.5 align-middle">
                              <p className="font-mono text-xs sm:text-sm font-semibold text-textPrimary whitespace-nowrap">
                                {cell?.value || '—'}
                              </p>
                              {cell?.sub && (
                                <p className="text-[11px] text-textMuted truncate max-w-[170px] mt-0.5">
                                  {cell.sub}
                                </p>
                              )}
                            </td>
                          );
                        })}

                        <td className="px-4 py-3.5 text-center">
                          <TonePill label={item.statusLabel} tone={item.statusTone} />
                        </td>

                        <td className="px-5 py-3.5 text-right">
                          <button
                            type="button"
                            onClick={() => loadItemDetail(item, false)}
                            disabled={isItemLoading || !item.slug}
                            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-primary/25 bg-primary/10 hover:bg-primary hover:text-white px-3.5 py-2 text-xs font-bold text-primary transition-colors disabled:opacity-45 cursor-pointer"
                          >
                            {isItemLoading ? <Spinner size="xs" /> : <Eye className="w-3.5 h-3.5" />}
                            <span>{isItemLoading ? 'Loading' : 'View'}</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Card Stack */}
            <div className="md:hidden p-3 space-y-2.5">
              {filteredItems.map((item) => {
                const isItemLoading = detailLoading && selectedItem?.id === item.id;
                return (
                  <article key={item.id} className="rounded-2xl border border-border bg-surface overflow-hidden shadow-sm">
                    <div className="p-4">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <CompanyLogo logoUrl={item.logoUrl} title={item.title} />
                          <div className="min-w-0">
                            <h3 className="text-sm font-bold text-textPrimary truncate">{item.title}</h3>
                            {item.subtitle && (
                              <p className="text-[11px] text-textMuted truncate mt-0.5">{item.subtitle}</p>
                            )}
                          </div>
                        </div>
                        <TonePill label={item.statusLabel} tone={item.statusTone} />
                      </div>

                      <div className="grid grid-cols-2 gap-2 mt-3.5">
                        {(item.metrics || []).slice(0, 4).map((m, mi) => (
                          <div key={mi} className="rounded-xl bg-background border border-border p-2.5">
                            <p className="text-[9px] uppercase tracking-wider font-bold text-textMuted truncate">
                              {m.label}
                            </p>
                            <p className="text-xs font-bold font-mono text-textPrimary mt-0.5 truncate">
                              {m.value || '—'}
                            </p>
                            {m.sub && (
                              <p className="text-[10px] text-textMuted truncate mt-0.5">{m.sub}</p>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>

                    {item.slug && (
                      <div className="px-4 py-3 border-t border-border bg-background/60">
                        <button
                          type="button"
                          onClick={() => loadItemDetail(item, false)}
                          disabled={isItemLoading}
                          className="w-full h-10 inline-flex items-center justify-center gap-2 rounded-xl bg-primary/10 hover:bg-primary hover:text-white border border-primary/25 text-xs font-bold text-primary transition-colors cursor-pointer disabled:opacity-50"
                        >
                          {isItemLoading ? (
                            <>
                              <Spinner size="xs" />
                              Loading details...
                            </>
                          ) : (
                            <>
                              <Eye className="w-3.5 h-3.5" />
                              View Details &amp; Schedule
                              <ChevronRight className="w-3.5 h-3.5 ml-auto opacity-70" />
                            </>
                          )}
                        </button>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          </>
        )}
      </section>

      {detailModal}
    </>
  );
}
