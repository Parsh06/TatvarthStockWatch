import { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  RefreshCw, Search, AlertCircle, Eye, X, Layers,
  TrendingUp, Calendar, CheckCircle2, ArrowUpDown, Filter, Building2,
  Clock, ShieldAlert, CheckCircle, Sparkles, ChevronRight, BarChart3,
  Target, Scale, Check, AlertTriangle, Activity, Repeat, PlusCircle,
  Award, Scissors, Landmark, Briefcase
} from 'lucide-react';
import clsx from 'clsx';
import { apiClient } from '../../services/apiClient';
import { isIpoBiddingHoursIST, isPageVisible } from '../../utils/marketHours';

import PageTransition from '../Common/PageTransition';
import Loader, { Spinner } from '../Common/Loader';
import BidsCategoryView from './BidsCategoryView';

const BIDS_SECTIONS = [
  {
    id: 'ofs',
    label: 'OFS',
    title: 'Offer For Sale (OFS)',
    subtitle: 'Track active, upcoming, and recently closed NSE + BSE Offer For Sale issues with cumulative bid books and indicative clearing prices.',
    icon: Building2,
    live: true,
  },
  {
    id: 'buyback',
    label: 'BuyBack',
    title: 'Share Buybacks',
    subtitle: 'Monitor tender-offer and open-market corporate buybacks, buyback price vs CMP spread, record dates, and entitlement ratios.',
    icon: Repeat,
    live: true,
    metrics: ['Buyback Price & CMP Premium', 'Record Date & Tender Window', 'Issue Size & Acceptance Ratio', 'SEBI Route (Tender / Open Market)'],
  },
  {
    id: 'rights-issue',
    label: 'Rights Issue',
    title: 'Rights Issues',
    subtitle: 'Follow active and upcoming Rights Issues with issue price, Rights Entitlement (RE) ratios, RE trading windows, and record dates.',
    icon: PlusCircle,
    live: true,
    metrics: ['Rights Ratio & Offer Price', 'RE Listing & Renunciation Window', 'Record Date & Closing Date', 'Issue Size & Discount to CMP'],
  },
  {
    id: 'bonus-issues',
    label: 'Bonus Issues',
    title: 'Bonus Issues',
    subtitle: 'Track declared and upcoming bonus share ratios, record dates, ex-bonus trading sessions, and allotment timelines.',
    icon: Award,
    live: true,
    metrics: ['Bonus Ratio (e.g. 1:1, 2:1)', 'Ex-Bonus & Record Dates', 'Board Approval vs Shareholder Nod', 'Demat Credit Timeline'],
  },
  {
    id: 'stock-splits',
    label: 'Stock Splits',
    title: 'Stock Splits',
    subtitle: 'Track face-value sub-divisions across BSE and NSE equities, old vs new face value ratios, ex-split dates, and record dates.',
    icon: Scissors,
    live: true,
    metrics: ['Face Value Change (e.g. ₹10 → ₹2)', 'Split Multiplier Ratio', 'Ex-Split & Record Dates', 'Post-Split Liquidity Factor'],
  },
  {
    id: 'ncd-issues',
    label: 'NCD Issues',
    title: 'NCD Issues',
    subtitle: 'Track Non-Convertible Debenture public tranches with coupon rates, effective yields, credit ratings, tenors, and closing dates.',
    icon: Landmark,
    live: true,
    metrics: ['Coupon Rate & Effective Yield', 'Credit Rating (CRISIL / ICRA / CARE)', 'Base + Green Shoe Issue Size', 'Issue Open / Close Schedule'],
  },
  {
    id: 'open-offers',
    label: 'Open Offers',
    title: 'Open Offers (SAST)',
    subtitle: 'Track SEBI takeover open offers with acquirer identities, offer price, tendering open/close dates, and public shareholding size.',
    icon: Briefcase,
    live: true,
    metrics: ['Acquirer & Target Company', 'Offer Price vs CMP Spread', 'Tendering Period Dates', 'Shares Sought & Registrar'],
  },
];

const EMPTY_VALUE_SET = new Set(['', 'N/A', '-', '—', '--']);

function isPresentValue(val) {
  return val != null && !EMPTY_VALUE_SET.has(String(val).trim());
}

function parseNumber(str) {
  if (!str) return 0;
  const val = parseInt(String(str).replace(/,/g, '').trim(), 10);
  return Number.isNaN(val) ? 0 : val;
}

function formatTimeAgo(seconds) {
  if (Number.isNaN(seconds) || seconds < 0) return 'just now';
  if (seconds < 5) return 'just now';
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(seconds / 3600);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(seconds / 86400);
  return `${days}d ago`;
}

function formatCompactShares(num) {
  if (!num || num <= 0) return '0';
  if (num >= 1e7) return `${(num / 1e7).toFixed(2)} Cr`;
  if (num >= 1e5) return `${(num / 1e5).toFixed(2)} L`;
  return num.toLocaleString('en-IN');
}

function StatCard({ label, value, sub, valueColor = 'text-textPrimary', icon: Icon, iconTone, loading }) {
  if (loading) {
    return (
      <div className="rounded-2xl border border-border bg-surface p-4 sm:p-5 flex items-center gap-4 animate-pulse shadow-sm">
        <div className="w-11 h-11 rounded-xl bg-surfaceHover" />
        <div className="flex-1 space-y-2">
          <div className="h-2.5 bg-surfaceHover rounded w-1/2" />
          <div className="h-6 bg-surfaceHover rounded w-3/4" />
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-border bg-surface hover:border-primary/30 transition-all duration-200 p-4 sm:p-5 flex items-center gap-4 shadow-sm">
      {Icon && (
        <div className={clsx('w-11 h-11 rounded-xl flex items-center justify-center flex-shrink-0 border', iconTone || 'bg-primary/10 border-primary/20 text-primary')}>
          <Icon className="w-5 h-5" />
        </div>
      )}
      <div className="min-w-0 flex-1">
        <p className="text-[10px] font-bold uppercase tracking-wider text-textMuted mb-0.5 truncate">{label}</p>
        <p className={clsx('text-xl sm:text-2xl font-bold font-mono tabular-nums tracking-tight truncate', valueColor)}>{value}</p>
        {sub && <p className="text-[11px] text-textMuted mt-0.5 truncate">{sub}</p>}
      </div>
    </div>
  );
}

function StatusBadge({ status, statusRaw, compact = false }) {
  const isOpen = status === 'OPEN';
  const isUpcoming = status === 'UPCOMING';
  return (
    <span
      className={clsx(
        'inline-flex items-center gap-1.5 rounded-full border font-bold',
        compact ? 'px-2 py-0.5 text-[10px]' : 'px-2.5 py-1 text-[10px]',
        isOpen
          ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/25'
          : isUpcoming
          ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/25'
          : 'bg-background text-textMuted border-border'
      )}
    >
      {isOpen && <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />}
      {statusRaw || status || 'Closed'}
    </span>
  );
}

function CategoryBadge({ category }) {
  const label = category || 'Retail';
  const lower = label.toLowerCase();
  const isRetail = lower.includes('retail') && !lower.includes('non');
  return (
    <span
      className={clsx(
        'inline-flex items-center rounded-lg px-2.5 py-1 text-[10px] font-bold border',
        isRetail
          ? 'bg-primary/10 text-primary border-primary/20'
          : 'bg-violet-500/10 text-violet-600 dark:text-violet-400 border-violet-500/20'
      )}
    >
      {label}
    </span>
  );
}

export default function OFSPage() {
  const [activeSection, setActiveSection] = useState('ofs');
  const [catRefreshCount, setCatRefreshCount] = useState(0);
  const [ofsList, setOfsList] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [lastClientSync, setLastClientSync] = useState(null);
  const [snapshotDate, setSnapshotDate] = useState(null);
  const [nowTime, setNowTime] = useState(Date.now());
  const [consecutiveFailures, setConsecutiveFailures] = useState(0);
  const [isStaleData, setIsStaleData] = useState(false);

  const activeSectionMeta = useMemo(
    () => BIDS_SECTIONS.find((s) => s.id === activeSection) || BIDS_SECTIONS[0],
    [activeSection]
  );
  const ActiveSectionIcon = activeSectionMeta.icon;

  // Filters & Sorting
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [sortField, setSortField] = useState('offerDate');
  const [sortDirection, setSortDirection] = useState('desc');

  // Modal State & Race-Condition Guard
  const [selectedOfs, setSelectedOfs] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailRefreshing, setDetailRefreshing] = useState(false);
  const [detailData, setDetailData] = useState(null);
  const [detailError, setDetailError] = useState(null);
  const requestIdRef = useRef(0);

  useEffect(() => {
    const clockInterval = setInterval(() => setNowTime(Date.now()), 1000);
    return () => clearInterval(clockInterval);
  }, []);

  const fetchData = async (isBackground = false, forceManual = false) => {
    if (!isBackground) setLoading(true);
    setError(null);
    try {
      const url = forceManual ? '/api/market/ofs?refresh=true' : '/api/market/ofs';
      const res = await apiClient(url);
      if (res && Array.isArray(res.data)) {
        setOfsList(res.data);
        setLastClientSync(new Date());
        if (res.scrapedAt) setSnapshotDate(new Date(res.scrapedAt));
        setIsStaleData(!!res.stale);
        setConsecutiveFailures(typeof res.consecutiveFailures === 'number' ? res.consecutiveFailures : 0);
      }
    } catch (err) {
      console.error(err);
      if (isBackground) {
        setConsecutiveFailures((prev) => prev + 1);
      } else {
        setError(err.message || 'Failed to load OFS data');
      }
    } finally {
      if (!isBackground) setLoading(false);
    }
  };

  useEffect(() => {
    if (activeSection !== 'ofs') return undefined;
    if (ofsList.length === 0) {
      fetchData();
    }
    const intervalId = setInterval(() => {
      if (isPageVisible() && isIpoBiddingHoursIST()) {
        fetchData(true);
      }
    }, 180000);
    return () => clearInterval(intervalId);
  }, [activeSection]);

  const loadOfsDetail = async (ofs, { forceRefresh = false, silent = false } = {}) => {
    const myRequestId = ++requestIdRef.current;
    if (!silent) {
      if (!forceRefresh) {
        setSelectedOfs(ofs);
        setDetailData(null);
        setDetailLoading(true);
      } else {
        setDetailRefreshing(true);
      }
      setDetailError(null);
    }

    if (!ofs?.slug) {
      if (!silent) {
        setDetailError('Detailed order book is unavailable for this entry.');
        setDetailLoading(false);
        setDetailRefreshing(false);
      }
      return;
    }

    try {
      const params = new URLSearchParams();
      if (forceRefresh) {
        params.set('refresh', 'true');
      } else if (ofs.status === 'OPEN') {
        params.set('live', 'true');
      }
      const qs = params.toString();
      const endpoint = `/api/market/ofs/${ofs.slug}${qs ? `?${qs}` : ''}`;
      const data = await apiClient(endpoint);
      if (requestIdRef.current !== myRequestId) return;
      setDetailData(data);
    } catch (err) {
      if (requestIdRef.current !== myRequestId) return;
      console.error(err);
      if (!silent) {
        setDetailError('Could not load Order Book details. Please check connection.');
      }
    } finally {
      if (requestIdRef.current === myRequestId && !silent) {
        setDetailLoading(false);
        setDetailRefreshing(false);
      }
    }
  };

  const openDetailModal = (ofs) => loadOfsDetail(ofs, { forceRefresh: false, silent: false });

  const closeModal = () => {
    requestIdRef.current += 1;
    setSelectedOfs(null);
    setDetailData(null);
    setDetailError(null);
    setDetailLoading(false);
    setDetailRefreshing(false);
  };

  // Silent 30-second live Order Book auto-refresh ONLY while modal is open on an OPEN OFS
  useEffect(() => {
    if (!selectedOfs || selectedOfs.status !== 'OPEN' || !selectedOfs.slug) {
      return undefined;
    }

    let lastPollAt = Date.now();
    const intervalId = setInterval(() => {
      if (!isPageVisible()) return;
      lastPollAt = Date.now();
      loadOfsDetail(selectedOfs, { forceRefresh: false, silent: true });
    }, 30000);

    const handleVisibilityChange = () => {
      if (isPageVisible() && Date.now() - lastPollAt >= 30000) {
        lastPollAt = Date.now();
        loadOfsDetail(selectedOfs, { forceRefresh: false, silent: true });
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [selectedOfs?.slug, selectedOfs?.status]);

  // Keyboard Escape & body scroll lock while modal open
  useEffect(() => {
    if (!selectedOfs) return undefined;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') closeModal();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [selectedOfs]);

  const handleSortToggle = (field) => {
    if (sortField === field) {
      setSortDirection((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDirection('desc');
    }
  };

  const filteredAndSortedOfs = useMemo(() => {
    const query = searchQuery.toLowerCase();
    const result = ofsList.filter((item) => {
      const scriptName = item.scriptName || '';
      const companyName = item.companyName || '';
      const category = item.category || '';
      const status = item.status || '';

      if (query && !scriptName.toLowerCase().includes(query) && !companyName.toLowerCase().includes(query)) {
        return false;
      }
      if (statusFilter !== 'ALL' && status !== statusFilter) return false;
      if (categoryFilter === 'RETAIL' && !category.toLowerCase().includes('retail')) return false;
      if (categoryFilter === 'HNI' && category.toLowerCase().includes('retail') && !category.toLowerCase().includes('non')) return false;
      return true;
    });

    return [...result].sort((a, b) => {
      let valA = a[sortField];
      let valB = b[sortField];
      if (sortField === 'subscription') {
        valA = parseFloat(a.subscription) || 0;
        valB = parseFloat(b.subscription) || 0;
      } else if (sortField === 'sharesOfferedNum') {
        valA = a.sharesOfferedNum || 0;
        valB = b.sharesOfferedNum || 0;
      } else if (sortField === 'offerDate') {
        valA = new Date(a.offerDate || 0).getTime();
        valB = new Date(b.offerDate || 0).getTime();
      } else {
        valA = String(valA || '').toLowerCase();
        valB = String(valB || '').toLowerCase();
      }
      if (valA < valB) return sortDirection === 'asc' ? -1 : 1;
      if (valA > valB) return sortDirection === 'asc' ? 1 : -1;
      return 0;
    });
  }, [ofsList, searchQuery, statusFilter, categoryFilter, sortField, sortDirection]);

  const openCount = useMemo(() => ofsList.filter((o) => o.status === 'OPEN').length, [ofsList]);
  const upcomingCount = useMemo(() => ofsList.filter((o) => o.status === 'UPCOMING').length, [ofsList]);
  const closedCount = useMemo(() => ofsList.filter((o) => o.status === 'CLOSED').length, [ofsList]);
  const hasOpenIssue = openCount > 0;

  const topSubscribed = useMemo(() => {
    const valid = ofsList.filter((o) => (parseFloat(o.subscription) || 0) > 0);
    if (!valid.length) return null;
    return [...valid].sort((a, b) => (parseFloat(b.subscription) || 0) - (parseFloat(a.subscription) || 0))[0];
  }, [ofsList]);

  const effectiveSyncDate = useMemo(() => {
    if (isStaleData && snapshotDate) return snapshotDate;
    return lastClientSync || snapshotDate;
  }, [isStaleData, snapshotDate, lastClientSync]);

  const clientSecondsAgo = useMemo(() => {
    if (!effectiveSyncDate) return 0;
    return Math.max(0, Math.floor((nowTime - effectiveSyncDate.getTime()) / 1000));
  }, [effectiveSyncDate, nowTime]);

  const formattedSyncTime = formatTimeAgo(clientSecondsAgo);

  const cleanCutoffPriceStr = useMemo(() => {
    if (!selectedOfs && !detailData) return '';
    const raw = detailData?.summary?.cutoffPrice || selectedOfs?.cutoffPrice || '';
    const match = raw.match(/[\d,.]+/);
    return match ? match[0] : '';
  }, [selectedOfs, detailData]);

  // Peak cumulative demand across order book (OFS levels are already cumulative, NEVER summed across rows)
  const maxTotalQtyInBook = useMemo(() => {
    if (!detailData?.bidBook?.length) return 1;
    return Math.max(1, ...detailData.bidBook.map((r) => parseNumber(r.totalQty)));
  }, [detailData]);

  const effectiveSubscription = useMemo(() => {
    if (isPresentValue(detailData?.summary?.subscription)) return detailData.summary.subscription;
    if (isPresentValue(selectedOfs?.subscription)) return selectedOfs.subscription;
    if (selectedOfs && detailData?.bidBook?.length) {
      const offered = selectedOfs.sharesOfferedNum || parseNumber(selectedOfs.sharesOffered) || 0;
      if (offered > 0 && maxTotalQtyInBook > 0) {
        return `${(maxTotalQtyInBook / offered).toFixed(2)}x`;
      }
    }
    return 'N/A';
  }, [detailData, selectedOfs, maxTotalQtyInBook]);

  // Accurate Demand Equilibrium & Pro-Rata Allocation Metrics
  const volumeMatchingData = useMemo(() => {
    if (!selectedOfs || !detailData?.bidBook?.length) return null;

    const offeredNum = selectedOfs.sharesOfferedNum || parseNumber(selectedOfs.sharesOffered) || 0;
    const rows = detailData.bidBook;
    const peakBids = detailData.summary?.totalBids || Math.max(0, ...rows.map((r) => parseNumber(r.totalQty)));
    const bseBids = detailData.summary?.bseBids ?? Math.max(0, ...rows.map((r) => parseNumber(r.bseQty)));
    const nseBids = detailData.summary?.nseBids ?? Math.max(0, ...rows.map((r) => parseNumber(r.nseQty)));

    // Identify the true clearing / Cut-off row:
    // 1) Explicit "✓" / non-market Cut-off row, else 2) highest cumulative PASS row clearing >= offered
    const limitRows = rows.filter((r) => !/^cut-off$/i.test(String(r.price || '').trim()));
    const explicitCutoffRow = limitRows.find((r) =>
      String(r.price || '').includes('✓') ||
      (cleanCutoffPriceStr && String(r.price || '').includes(cleanCutoffPriceStr))
    );
    const passClearingRow = explicitCutoffRow ||
      limitRows.find((r) => String(r.cutoffStatus || '').toUpperCase().startsWith('PASS')) ||
      limitRows[0] ||
      rows[0];

    const subFromSummary = parseFloat(detailData.summary?.subscription) || parseFloat(selectedOfs.subscription) || 0;
    const bookCoverageRatio = offeredNum > 0 && peakBids > 0 ? peakBids / offeredNum : 0;
    const displaySubRatio = subFromSummary > 0 ? subFromSummary : bookCoverageRatio;

    // Extract disclosed pro-rata % from Cut-off row (e.g. "PASS ~52% allotted") if present
    const proRataMatch = String(passClearingRow?.cutoffStatus || '').match(/~?\s*(\d+(?:\.\d+)?)\s*%\s*allot/i);
    let estAllotmentLabel = '100%';
    let allotmentBasis = 'Full allotment expected at cut-off';
    if (proRataMatch) {
      estAllotmentLabel = `~${proRataMatch[1]}%`;
      allotmentBasis = 'Pro-rata at clearing cut-off price';
    } else if (displaySubRatio > 1) {
      estAllotmentLabel = `~${Math.min(100, (100 / displaySubRatio)).toFixed(1)}%`;
      allotmentBasis = 'Estimated proportional allotment';
    } else if (displaySubRatio <= 0) {
      estAllotmentLabel = 'N/A';
      allotmentBasis = 'Awaiting cumulative demand';
    }

    const totalExchangePeak = bseBids + nseBids;
    const bseSharePct = totalExchangePeak > 0 ? Math.round((bseBids / totalExchangePeak) * 100) : 0;
    const nseSharePct = totalExchangePeak > 0 ? 100 - bseSharePct : 0;

    return {
      offeredNum,
      peakBids,
      bseBids,
      nseBids,
      bseSharePct,
      nseSharePct,
      subRatio: displaySubRatio > 0 ? displaySubRatio.toFixed(2) : null,
      estAllotmentLabel,
      allotmentBasis,
      clearingPrice: passClearingRow
        ? String(passClearingRow.price || '').replace(/cut-off|✓/gi, '').trim() || detailData.summary?.cutoffPrice
        : (detailData.summary?.cutoffPrice || selectedOfs.cutoffPrice || 'At Market'),
      clearingQty: passClearingRow?.totalQty || 'N/A',
    };
  }, [selectedOfs, detailData, cleanCutoffPriceStr]);

  // Modal rendered via Portal so PageTransition transforms never trap z-index below top navbar
  const orderBookModal = selectedOfs
    ? createPortal(
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-ofs-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeModal();
          }}
          className="fixed inset-0 z-[100] flex items-center justify-center p-0 sm:p-4 md:p-6 bg-slate-900/55 dark:bg-black/80 backdrop-blur-sm animate-fade-in"
        >
          <div className="w-full h-full sm:h-[88vh] sm:max-h-[820px] max-w-6xl rounded-none sm:rounded-2xl overflow-hidden border border-border bg-surface shadow-2xl flex flex-col">
            {/* Modal Header */}
            <div className="shrink-0 px-4 sm:px-6 py-4 border-b border-border bg-surface">
              <div className="flex items-start sm:items-center justify-between gap-3">
                <div className="min-w-0 flex items-center gap-3.5">
                  <div className="w-11 h-11 shrink-0 rounded-xl bg-primary/10 border border-primary/20 flex items-center justify-center font-bold text-sm text-primary font-display">
                    {(selectedOfs.scriptName || 'OF').slice(0, 2).toUpperCase()}
                  </div>

                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3
                        id="modal-ofs-title"
                        className="text-base sm:text-lg font-bold text-textPrimary font-display truncate"
                      >
                        {selectedOfs.scriptName || 'OFS Issue'}
                      </h3>
                      <CategoryBadge category={selectedOfs.category} />
                      <StatusBadge status={selectedOfs.status} statusRaw={selectedOfs.statusRaw} compact />
                    </div>

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-textMuted mt-1">
                      <span className="truncate max-w-[320px]">
                        {selectedOfs.companyName || selectedOfs.scriptName}
                      </span>
                      <span className="opacity-40">•</span>
                      <span className="font-mono font-medium">
                        {selectedOfs.offerDate || 'Schedule N/A'}
                      </span>
                      {detailData?.summary?.exchangeUpdated && (
                        <>
                          <span className="opacity-40">•</span>
                          <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                            Exchange Updated {detailData.summary.exchangeUpdated}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {selectedOfs.status === 'OPEN' ? (
                    <span className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/25 text-[10px] font-bold text-emerald-600 dark:text-emerald-400">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                      LIVE BOOK
                    </span>
                  ) : (
                    <span className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-background border border-border text-[10px] font-semibold text-textMuted">
                      {detailData?.stale ? 'ARCHIVED SNAPSHOT' : 'FINAL BOOK'}
                    </span>
                  )}

                  {selectedOfs.slug && (
                    <button
                      onClick={() => loadOfsDetail(selectedOfs, { forceRefresh: true, silent: false })}
                      disabled={detailLoading || detailRefreshing}
                      title="Refresh order book from exchange feed"
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-border bg-surface hover:bg-surfaceHover text-xs font-semibold text-textPrimary transition-colors disabled:opacity-50 cursor-pointer"
                    >
                      <RefreshCw className={clsx('w-3.5 h-3.5 text-primary', detailRefreshing && 'animate-spin')} />
                      <span className="hidden sm:inline">Refresh</span>
                    </button>
                  )}

                  <button
                    onClick={closeModal}
                    className="w-9 h-9 flex items-center justify-center rounded-xl border border-border bg-surface hover:bg-surfaceHover text-textMuted hover:text-textPrimary transition-colors cursor-pointer"
                    aria-label="Close dialog"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* 4 Clean Summary Tiles */}
              {!detailLoading && !detailError && detailData && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 mt-4">
                  <div className="rounded-xl border border-border bg-background/60 dark:bg-background px-3.5 py-2.5">
                    <p className="text-[10px] uppercase tracking-wider font-bold text-textMuted">
                      Cut-off Price
                    </p>
                    <p className="text-base font-extrabold font-mono text-emerald-600 dark:text-emerald-400 mt-0.5 truncate tabular-nums">
                      {detailData.summary?.cutoffPrice || selectedOfs.cutoffPrice || 'N/A'}
                    </p>
                  </div>

                  <div className="rounded-xl border border-border bg-background/60 dark:bg-background px-3.5 py-2.5">
                    <p className="text-[10px] uppercase tracking-wider font-bold text-textMuted">
                      Floor Price
                    </p>
                    <p className="text-base font-extrabold font-mono text-textPrimary mt-0.5 truncate tabular-nums">
                      {detailData.summary?.floorPrice || 'N/A'}
                    </p>
                  </div>

                  <div className="rounded-xl border border-border bg-background/60 dark:bg-background px-3.5 py-2.5">
                    <p className="text-[10px] uppercase tracking-wider font-bold text-textMuted">
                      Subscription
                    </p>
                    <p className="text-base font-extrabold font-mono text-primary mt-0.5 truncate tabular-nums">
                      {effectiveSubscription}
                    </p>
                  </div>

                  <div className="rounded-xl border border-border bg-background/60 dark:bg-background px-3.5 py-2.5">
                    <p className="text-[10px] uppercase tracking-wider font-bold text-textMuted">
                      Shares Offered
                    </p>
                    <p className="text-base font-extrabold font-mono text-textPrimary mt-0.5 truncate tabular-nums">
                      {selectedOfs.sharesOffered || 'N/A'}
                    </p>
                  </div>
                </div>
              )}
            </div>

            {/* Modal Main Split Workspace */}
            <div className="flex-1 min-h-0 overflow-y-auto lg:overflow-hidden bg-background/70 dark:bg-background/60 p-3 sm:p-5">
              {detailLoading ? (
                <div className="min-h-[340px] h-full flex items-center justify-center">
                  <div className="text-center max-w-sm px-6">
                    <div className="w-14 h-14 mx-auto rounded-2xl bg-primary/10 border border-primary/20 flex items-center justify-center mb-4">
                      <Spinner size="lg" className="text-primary" />
                    </div>
                    <p className="text-sm font-bold text-textPrimary">Loading order book levels</p>
                    <p className="text-xs text-textMuted mt-1.5 leading-relaxed">
                      Fetching BSE + NSE price levels and cumulative bid depth...
                    </p>
                  </div>
                </div>
              ) : detailError ? (
                <div className="min-h-[280px] h-full flex items-center justify-center">
                  <div className="w-full max-w-md p-5 bg-surface border border-rose-500/25 rounded-2xl text-sm flex items-start gap-3 shadow-sm">
                    <AlertCircle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-bold text-rose-700 dark:text-rose-300">Unable to load order book</p>
                      <p className="mt-1 text-xs text-textMuted">{detailError}</p>
                    </div>
                  </div>
                </div>
              ) : detailData ? (
                <div className="h-full min-h-0 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_310px] gap-4">
                  {/* Left: Cumulative Bid Book Table */}
                  <section className="min-h-0 rounded-2xl border border-border bg-surface overflow-hidden flex flex-col shadow-sm">
                    <div className="shrink-0 px-4 py-3 border-b border-border bg-surface flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-8 h-8 rounded-lg bg-primary/10 text-primary border border-primary/20 flex items-center justify-center shrink-0">
                          <BarChart3 className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <h4 className="text-sm font-bold text-textPrimary truncate">
                            {volumeMatchingData?.nseBids > 0 ? 'Consolidated NSE + BSE Order Book' : 'Exchange Order Book (BSE)'}
                          </h4>
                          <p className="text-[11px] text-textMuted truncate">
                            Cumulative shares bid at or above each price level
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span className="px-2.5 py-1 rounded-lg bg-background border border-border text-[11px] font-mono font-semibold text-textMuted">
                          {detailData.bidBook?.length || 0} levels
                        </span>
                      </div>
                    </div>

                    {detailData.bidBook && detailData.bidBook.length > 0 ? (
                      <div className="flex-1 min-h-0 max-h-[420px] lg:max-h-none overflow-y-auto overflow-x-auto overscroll-contain">
                        <table className="w-full text-left text-xs border-collapse">
                          <thead className="sticky top-0 z-20 bg-background border-b border-border text-[10px] uppercase tracking-wider font-bold text-textMuted">
                            <tr>
                              <th className="px-4 py-3">Bid Price</th>
                              <th className="px-3 py-3 text-right">BSE</th>
                              <th className="px-3 py-3 text-right">NSE</th>
                              <th className="px-3 py-3 text-right">Cumulative</th>
                              <th className="hidden sm:table-cell px-3 py-3 w-24">Depth</th>
                              <th className="px-4 py-3 text-center">Status</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-border font-mono">
                            {detailData.bidBook.map((row, i) => {
                              const rawPrice = String(row.price || '').trim();
                              const isMarketCutoffRow = /^cut-off$/i.test(rawPrice);
                              const totalNum = parseNumber(row.totalQty);
                              const pct = Math.min(100, Math.round((totalNum / maxTotalQtyInBook) * 100));

                              const rawStatus = String(row.cutoffStatus || '').trim();
                              const upperStatus = rawStatus.toUpperCase();
                              const isPass = upperStatus.startsWith('PASS');
                              const isFail = upperStatus.startsWith('FAIL');

                              const isClearingCutoff =
                                !isMarketCutoffRow &&
                                (rawPrice.includes('✓') ||
                                  rawPrice.toLowerCase().includes('cut-off') ||
                                  (cleanCutoffPriceStr && rawPrice.includes(cleanCutoffPriceStr)));

                              const displayPrice = isMarketCutoffRow
                                ? 'At Cut-off'
                                : rawPrice.replace(/cut-off|✓/gi, '').replace(/\s+/g, ' ').trim();

                              return (
                                <tr
                                  key={`${rawPrice}-${i}`}
                                  className={clsx(
                                    'transition-colors',
                                    isClearingCutoff
                                      ? 'bg-emerald-500/[0.08] dark:bg-emerald-500/[0.12]'
                                      : isMarketCutoffRow
                                      ? 'bg-primary/[0.04] dark:bg-primary/[0.07]'
                                      : 'hover:bg-surfaceHover'
                                  )}
                                >
                                  <td className="px-4 py-3">
                                    <div className="flex items-center gap-2 flex-wrap">
                                      <span
                                        className={clsx(
                                          'font-bold text-xs sm:text-sm tabular-nums',
                                          isClearingCutoff
                                            ? 'text-emerald-700 dark:text-emerald-300'
                                            : isMarketCutoffRow
                                            ? 'text-primary'
                                            : 'text-textPrimary'
                                        )}
                                      >
                                        {displayPrice}
                                      </span>

                                      {isMarketCutoffRow && (
                                        <span className="inline-flex items-center px-1.5 py-0.5 rounded-md text-[9px] font-sans font-bold bg-primary/10 text-primary border border-primary/20">
                                          Market Bid
                                        </span>
                                      )}

                                      {isClearingCutoff && (
                                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[9px] font-sans font-bold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
                                          <Check className="w-2.5 h-2.5" />
                                          Cut-off
                                        </span>
                                      )}
                                    </div>
                                  </td>

                                  <td className="px-3 py-3 text-right text-textSecondary tabular-nums">
                                    {row.bseQty || '—'}
                                  </td>

                                  <td className="px-3 py-3 text-right text-textSecondary tabular-nums">
                                    {row.nseQty || '—'}
                                  </td>

                                  <td className="px-3 py-3 text-right font-bold text-textPrimary tabular-nums">
                                    {row.totalQty || '—'}
                                  </td>

                                  <td className="hidden sm:table-cell px-3 py-3">
                                    <div className="w-full h-2 rounded-full bg-background border border-border overflow-hidden">
                                      <div
                                        className={clsx(
                                          'h-full rounded-full transition-all',
                                          isClearingCutoff
                                            ? 'bg-emerald-500'
                                            : isFail
                                            ? 'bg-rose-400/75'
                                            : 'bg-primary'
                                        )}
                                        style={{ width: `${pct}%` }}
                                      />
                                    </div>
                                  </td>

                                  <td className="px-4 py-3 text-center">
                                    {isMarketCutoffRow && !isPass && !isFail ? (
                                      <span className="inline-flex items-center justify-center px-2.5 py-0.5 rounded-full text-[10px] font-sans font-bold bg-primary/10 text-primary border border-primary/20">
                                        Priority
                                      </span>
                                    ) : isPass ? (
                                      <span className="inline-flex items-center justify-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-sans font-bold bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25">
                                        <CheckCircle className="w-3 h-3 shrink-0" />
                                        <span>{rawStatus}</span>
                                      </span>
                                    ) : isFail ? (
                                      <span className="inline-flex items-center justify-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-sans font-bold bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/25">
                                        <ShieldAlert className="w-3 h-3 shrink-0" />
                                        <span>{rawStatus}</span>
                                      </span>
                                    ) : (
                                      <span className="text-xs text-textMuted">{rawStatus || '—'}</span>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <div className="flex-1 flex items-center justify-center p-10 text-center">
                        <div className="max-w-sm">
                          <BarChart3 className="w-9 h-9 mx-auto mb-3 text-textMuted/40" />
                          <p className="text-sm font-semibold text-textPrimary">Order book not available yet</p>
                          <p className="text-xs text-textMuted mt-1">
                            Bidding demand levels will appear here once bids are published by the exchange.
                          </p>
                        </div>
                      </div>
                    )}
                  </section>

                  {/* Right: Demand Equilibrium & Exchange Split */}
                  <aside className="min-h-0 lg:overflow-y-auto scrollbar-hide space-y-3">
                    {volumeMatchingData && (
                      <div className="rounded-2xl border border-border bg-surface p-4 space-y-3.5 shadow-sm">
                        <div className="flex items-start gap-2.5">
                          <div className="w-8 h-8 shrink-0 rounded-xl bg-primary/10 text-primary border border-primary/20 flex items-center justify-center">
                            <Scale className="w-4 h-4" />
                          </div>
                          <div>
                            <h4 className="text-xs font-bold text-textPrimary">Demand Equilibrium</h4>
                            <p className="text-[11px] text-textMuted">Peak cumulative order book demand</p>
                          </div>
                        </div>

                        <div className="rounded-xl border border-border bg-background/70 dark:bg-background p-3.5">
                          <div className="flex items-baseline justify-between gap-2">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-textMuted">
                              Est. Allotment
                            </span>
                            {volumeMatchingData.subRatio && (
                              <span className="text-[11px] font-mono font-bold text-amber-600 dark:text-amber-400">
                                {volumeMatchingData.subRatio}x subscribed
                              </span>
                            )}
                          </div>
                          <p className="text-2xl font-extrabold font-mono text-primary mt-1 tabular-nums">
                            {volumeMatchingData.estAllotmentLabel}
                          </p>
                          <p className="text-[11px] text-textMuted mt-0.5">
                            {volumeMatchingData.allotmentBasis}
                          </p>
                        </div>

                        <div className="grid grid-cols-2 gap-2.5">
                          <div className="rounded-xl border border-border bg-background/70 dark:bg-background p-3">
                            <p className="text-[9px] font-bold uppercase tracking-wider text-textMuted">Clearing Price</p>
                            <p className="text-sm font-bold font-mono text-emerald-600 dark:text-emerald-400 mt-1 truncate tabular-nums">
                              {volumeMatchingData.clearingPrice || 'N/A'}
                            </p>
                            <p className="text-[10px] text-textMuted font-mono mt-0.5 truncate">
                              {volumeMatchingData.clearingQty} bids
                            </p>
                          </div>

                          <div className="rounded-xl border border-border bg-background/70 dark:bg-background p-3">
                            <p className="text-[9px] font-bold uppercase tracking-wider text-textMuted">Peak Demand</p>
                            <p className="text-sm font-bold font-mono text-textPrimary mt-1 truncate tabular-nums">
                              {formatCompactShares(volumeMatchingData.peakBids)}
                            </p>
                            <p className="text-[10px] text-textMuted mt-0.5 truncate">
                              vs {formatCompactShares(volumeMatchingData.offeredNum)} offered
                            </p>
                          </div>
                        </div>

                        {/* Exchange Split */}
                        <div className="pt-1 space-y-2">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="font-semibold text-textMuted">Exchange Split</span>
                            <span className="font-mono font-semibold text-textPrimary">
                              {volumeMatchingData.nseBids > 0
                                ? `BSE ${volumeMatchingData.bseSharePct}% · NSE ${volumeMatchingData.nseSharePct}%`
                                : 'BSE 100% (BSE-Only)'}
                            </span>
                          </div>
                          <div className="w-full h-2.5 rounded-full bg-background border border-border overflow-hidden flex">
                            <div
                              className="h-full bg-primary transition-all"
                              style={{ width: `${volumeMatchingData.bseSharePct || 100}%` }}
                            />
                            {volumeMatchingData.nseSharePct > 0 && (
                              <div
                                className="h-full bg-emerald-500 transition-all"
                                style={{ width: `${volumeMatchingData.nseSharePct}%` }}
                              />
                            )}
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Quick Legend */}
                    <div className="rounded-2xl border border-border bg-surface p-4 shadow-sm">
                      <div className="flex items-center gap-2 mb-3">
                        <Target className="w-4 h-4 text-primary" />
                        <h4 className="text-xs font-bold text-textPrimary">Reading the Order Book</h4>
                      </div>
                      <div className="space-y-2.5 text-[11px] leading-relaxed text-textMuted">
                        <div className="flex items-start gap-2">
                          <span className="w-2 h-2 rounded-full bg-primary mt-1.5 shrink-0" />
                          <p>
                            <span className="text-textPrimary font-semibold">At Cut-off</span> shows retail market bids filled at whatever clearing price is discovered.
                          </p>
                        </div>
                        <div className="flex items-start gap-2">
                          <span className="w-2 h-2 rounded-full bg-emerald-500 mt-1.5 shrink-0" />
                          <p>
                            <span className="text-textPrimary font-semibold">Green Cut-off row</span> is the lowest bid price needed for full/pro-rata allotment.
                          </p>
                        </div>
                        <div className="flex items-start gap-2">
                          <span className="w-2 h-2 rounded-full bg-rose-500 mt-1.5 shrink-0" />
                          <p>
                            <span className="text-textPrimary font-semibold">FAIL</span> bids are priced below the clearing cut-off and remain unallotted.
                          </p>
                        </div>
                      </div>
                    </div>

                    {/* Data Source */}
                    <div className="rounded-2xl border border-border bg-surface p-4 shadow-sm flex items-center justify-between gap-3">
                      <div>
                        <p className="text-[10px] font-bold uppercase tracking-wider text-textMuted">Feed Status</p>
                        <p className="text-xs font-semibold text-textPrimary mt-0.5">
                          {volumeMatchingData?.nseBids > 0 ? 'NSE + BSE Merged Book' : 'BSE Exchange Book'}
                        </p>
                      </div>
                      {selectedOfs.status === 'OPEN' && !detailData.stale ? (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/25 text-[10px] font-bold text-emerald-600 dark:text-emerald-400">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                          LIVE
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-background border border-border text-[10px] font-bold text-textMuted">
                          {detailData.stale ? 'CACHED' : 'CLOSED'}
                        </span>
                      )}
                    </div>
                  </aside>
                </div>
              ) : null}
            </div>

            {/* Modal Footer */}
            <div className="shrink-0 px-4 sm:px-6 py-3 border-t border-border bg-surface flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-[11px] text-textMuted min-w-0">
                <span
                  className={clsx(
                    'w-2 h-2 rounded-full shrink-0',
                    selectedOfs.status === 'OPEN' ? 'bg-emerald-500 animate-pulse' : 'bg-textMuted/40'
                  )}
                />
                <span className="truncate">
                  {selectedOfs.status === 'OPEN' ? 'Live auto-refresh every 30s • ' : ''}
                  {detailData?.scrapedAt
                    ? `Synced ${formatTimeAgo(Math.max(0, Math.floor((nowTime - new Date(detailData.scrapedAt).getTime()) / 1000)))}`
                    : 'Exchange OFS Bid Book'}
                </span>
              </div>
              <button
                onClick={closeModal}
                className="px-4 py-2 rounded-xl border border-border bg-background hover:bg-surfaceHover text-textPrimary text-xs font-bold transition-colors cursor-pointer shrink-0"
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
    <PageTransition className="space-y-5 pb-12">
      {/* Page Hero */}
      <section className="rounded-2xl sm:rounded-3xl border border-border bg-surface shadow-sm p-5 sm:p-6">
        <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-5">
          <div className="min-w-0">
            {activeSection === 'ofs' ? (
              <div className="flex flex-wrap items-center gap-2 mb-3">
                {isStaleData || consecutiveFailures > 0 ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/25 bg-amber-500/10 px-2.5 py-1 text-[11px] font-bold text-amber-600 dark:text-amber-400">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    {consecutiveFailures > 2 ? 'Sync delayed' : 'Exchange Snapshot'}
                  </span>
                ) : hasOpenIssue ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-bold text-emerald-600 dark:text-emerald-400">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                    Live Market Feed
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Market Synchronized
                  </span>
                )}

                <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-background px-2.5 py-1 text-[11px] font-semibold text-textMuted">
                  <Clock className="w-3.5 h-3.5 text-primary" />
                  {isStaleData ? `Snapshot ${formattedSyncTime}` : `Updated ${formattedSyncTime}`}
                </span>

                <span className="hidden sm:inline-flex items-center gap-1.5 rounded-full border border-border bg-background px-2.5 py-1 text-[11px] font-semibold text-textMuted">
                  <Layers className="w-3.5 h-3.5 text-textMuted" />
                  {ofsList.length} tracked
                </span>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2 mb-3">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-bold text-emerald-600 dark:text-emerald-400">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  Live Corporate Feed
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-background px-2.5 py-1 text-[11px] font-semibold text-textMuted">
                  <ActiveSectionIcon className="w-3.5 h-3.5 text-primary" />
                  {activeSectionMeta.title}
                </span>
              </div>
            )}

            <div className="flex items-start gap-3.5">
              <div className="hidden sm:flex w-11 h-11 shrink-0 rounded-xl bg-primary/10 border border-primary/20 items-center justify-center">
                <ActiveSectionIcon className="w-5 h-5 text-primary" />
              </div>
              <div className="min-w-0">
                <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-textPrimary font-display">
                  Bids
                </h1>
                <p className="mt-1 text-xs sm:text-sm text-textMuted max-w-2xl leading-relaxed">
                  {activeSectionMeta.subtitle}
                </p>
              </div>
            </div>
          </div>

          <div className="flex w-full xl:w-auto gap-2">
            <button
              onClick={() => {
                if (activeSection === 'ofs') {
                  fetchData(false, true);
                } else {
                  setCatRefreshCount((c) => c + 1);
                }
              }}
              disabled={activeSection === 'ofs' && loading}
              className="flex-1 xl:flex-none inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-border bg-background hover:bg-surfaceHover text-xs sm:text-sm font-bold text-textPrimary transition-colors active:scale-[0.98] disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={clsx('w-4 h-4 text-primary', activeSection === 'ofs' && loading && 'animate-spin')} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* Corporate Offer & Bids Category Switcher */}
        <div className="mt-5 pt-4 border-t border-border">
          <div
            role="tablist"
            aria-label="Bids categories"
            className="flex items-center gap-2 overflow-x-auto scrollbar-hide pb-0.5"
          >
            {BIDS_SECTIONS.map((sec) => {
              const Icon = sec.icon;
              const isSelected = activeSection === sec.id;
              return (
                <button
                  key={sec.id}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => setActiveSection(sec.id)}
                  className={clsx(
                    'inline-flex items-center gap-2 whitespace-nowrap rounded-xl border px-3.5 py-2 text-xs font-bold transition-all cursor-pointer shrink-0',
                    isSelected
                      ? 'border-primary bg-primary text-white shadow-sm'
                      : 'border-border bg-background text-textMuted hover:bg-surfaceHover hover:text-textPrimary'
                  )}
                >
                  <Icon className={clsx('w-3.5 h-3.5', isSelected ? 'text-white' : 'text-primary')} />
                  <span>{sec.label}</span>
                  {sec.live && (
                    <span
                      className={clsx(
                        'w-1.5 h-1.5 rounded-full',
                        isSelected ? 'bg-white' : 'bg-emerald-500'
                      )}
                    />
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {activeSection !== 'ofs' ? (
        <BidsCategoryView sectionMeta={activeSectionMeta} refreshSignal={catRefreshCount} />
      ) : (
        <>

      {/* 4 Clean KPI Cards */}
      <section className="grid grid-cols-2 xl:grid-cols-4 gap-3">
        <StatCard
          label="Open OFS Today"
          value={openCount}
          sub={openCount > 0 ? 'Bidding is active right now' : 'No active OFS today'}
          icon={Activity}
          valueColor="text-emerald-600 dark:text-emerald-400"
          iconTone="bg-emerald-500/10 border-emerald-500/20 text-emerald-600 dark:text-emerald-400"
          loading={loading && ofsList.length === 0}
        />
        <StatCard
          label="Upcoming Issues"
          value={upcomingCount}
          sub={upcomingCount > 0 ? 'Scheduled market bids' : 'None scheduled'}
          icon={Calendar}
          valueColor="text-amber-600 dark:text-amber-400"
          iconTone="bg-amber-500/10 border-amber-500/20 text-amber-600 dark:text-amber-400"
          loading={loading && ofsList.length === 0}
        />
        <StatCard
          label="Recent & Closed"
          value={closedCount}
          sub={`${ofsList.length} total issues tracked`}
          icon={Layers}
          valueColor="text-textPrimary"
          iconTone="bg-primary/10 border-primary/20 text-primary"
          loading={loading && ofsList.length === 0}
        />
        <StatCard
          label="Top Subscribed"
          value={topSubscribed ? topSubscribed.scriptName : 'N/A'}
          sub={topSubscribed ? `${topSubscribed.subscription} subscription` : 'No subscription data'}
          icon={TrendingUp}
          valueColor="text-primary"
          iconTone="bg-primary/10 border-primary/20 text-primary"
          loading={loading && ofsList.length === 0}
        />
      </section>

      {/* Error Banner */}
      {error && (
        <div className="rounded-2xl border border-rose-500/25 bg-surface px-4 py-3.5 flex items-start gap-3 shadow-sm">
          <div className="w-8 h-8 rounded-xl bg-rose-500/10 flex items-center justify-center shrink-0">
            <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold text-rose-700 dark:text-rose-300">Unable to refresh OFS feed</p>
            <p className="text-xs text-textMuted mt-0.5">{error}</p>
          </div>
        </div>
      )}

      {/* Main OFS Table Workspace */}
      <section className="rounded-2xl sm:rounded-3xl border border-border bg-surface shadow-sm overflow-hidden">
        {/* Toolbar */}
        <div className="p-4 sm:p-5 border-b border-border space-y-4">
          <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-3">
            <div className="relative w-full sm:w-[360px]">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-textMuted pointer-events-none" />
              <input
                type="text"
                placeholder="Search ticker or company..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full h-10 rounded-xl border border-border bg-background pl-10 pr-10 text-sm text-textPrimary placeholder:text-textMuted/60 outline-none transition-all focus:border-primary focus:ring-2 focus:ring-primary/10"
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-lg flex items-center justify-center text-textMuted hover:text-textPrimary hover:bg-surfaceHover transition-colors"
                  aria-label="Clear search"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-2 w-full xl:w-auto">
              <div className="hidden sm:flex w-9 h-10 rounded-xl bg-background border border-border items-center justify-center">
                <ArrowUpDown className="w-3.5 h-3.5 text-textMuted" />
              </div>
              <div className="relative flex-1 xl:flex-none">
                <select
                  value={`${sortField}_${sortDirection}`}
                  onChange={(e) => {
                    const [f, d] = e.target.value.split('_');
                    setSortField(f);
                    setSortDirection(d);
                  }}
                  className="w-full xl:w-[240px] h-10 appearance-none rounded-xl border border-border bg-background px-3.5 pr-9 text-xs font-bold text-textPrimary outline-none focus:border-primary cursor-pointer"
                >
                  <option value="offerDate_desc">Latest offer date</option>
                  <option value="subscription_desc">Highest subscription</option>
                  <option value="sharesOfferedNum_desc">Most offered shares</option>
                  <option value="scriptName_asc">Script A–Z</option>
                </select>
                <ChevronRight className="absolute right-3 top-1/2 -translate-y-1/2 rotate-90 w-3.5 h-3.5 text-textMuted pointer-events-none" />
              </div>
            </div>
          </div>

          <div className="pt-3 border-t border-border flex flex-col lg:flex-row lg:items-center gap-3">
            <div className="flex items-center gap-2 shrink-0">
              <Filter className="w-3.5 h-3.5 text-primary" />
              <span className="text-[10px] uppercase tracking-widest font-bold text-textMuted">Filters</span>
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-hide">
              {[
                { id: 'ALL', label: 'All' },
                { id: 'OPEN', label: 'Open' },
                { id: 'UPCOMING', label: 'Upcoming' },
                { id: 'CLOSED', label: 'Closed' },
              ].map((filter) => (
                <button
                  key={filter.id}
                  onClick={() => setStatusFilter(filter.id)}
                  aria-pressed={statusFilter === filter.id}
                  className={clsx(
                    'inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 py-1.5 text-xs font-bold transition-all cursor-pointer',
                    statusFilter === filter.id
                      ? 'border-primary bg-primary text-white shadow-sm'
                      : 'border-border bg-background text-textMuted hover:bg-surfaceHover hover:text-textPrimary'
                  )}
                >
                  {filter.id === 'OPEN' && (
                    <span className={clsx('w-1.5 h-1.5 rounded-full', statusFilter === filter.id ? 'bg-white' : 'bg-emerald-500')} />
                  )}
                  {filter.label}
                </button>
              ))}
            </div>

            <div className="hidden lg:block w-px h-5 bg-border" />

            <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-hide">
              {[
                { id: 'ALL', label: 'All Categories' },
                { id: 'RETAIL', label: 'Retail' },
                { id: 'HNI', label: 'HNI' },
              ].map((filter) => (
                <button
                  key={filter.id}
                  onClick={() => setCategoryFilter(filter.id)}
                  aria-pressed={categoryFilter === filter.id}
                  className={clsx(
                    'whitespace-nowrap rounded-xl border px-3 py-1.5 text-xs font-semibold transition-all cursor-pointer',
                    categoryFilter === filter.id
                      ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                      : 'border-border bg-background text-textMuted hover:bg-surfaceHover hover:text-textPrimary'
                  )}
                >
                  {filter.label}
                </button>
              ))}
            </div>

            {(searchQuery || statusFilter !== 'ALL' || categoryFilter !== 'ALL') && (
              <button
                onClick={() => {
                  setSearchQuery('');
                  setStatusFilter('ALL');
                  setCategoryFilter('ALL');
                }}
                className="lg:ml-auto inline-flex items-center justify-center gap-1.5 rounded-xl border border-border bg-background px-3 py-1.5 text-xs font-bold text-textMuted hover:text-textPrimary hover:bg-surfaceHover transition-colors cursor-pointer"
              >
                <X className="w-3 h-3" />
                Reset
              </button>
            )}
          </div>
        </div>

        {/* Summary Sub-bar */}
        <div className="px-4 sm:px-5 py-2.5 border-b border-border bg-background/80 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs text-textMuted">
            <span>Showing</span>
            <span className="px-2 py-0.5 rounded-md bg-surface border border-border text-[11px] font-bold text-textPrimary font-mono">
              {filteredAndSortedOfs.length}
            </span>
            <span>of {ofsList.length} issues</span>
          </div>
          <div className="flex items-center gap-1.5 text-[11px] text-textMuted">
            <Sparkles className="w-3.5 h-3.5 text-primary" />
            <span>Select any issue to inspect bid depth &amp; clearing cut-off</span>
          </div>
        </div>

        {/* Content: Loading / Desktop Table / Mobile Cards */}
        {loading && ofsList.length === 0 ? (
          <div className="py-20 flex items-center justify-center">
            <Loader text="Loading live OFS order book..." />
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto scrollbar-hide">
              <table className="w-full text-left border-collapse">
                <thead className="bg-background border-b border-border text-[10px] uppercase tracking-wider font-bold text-textMuted">
                  <tr>
                    <th onClick={() => handleSortToggle('scriptName')} className="px-5 py-3.5 cursor-pointer select-none">
                      <div className="flex items-center gap-1.5 hover:text-textPrimary">
                        Issue
                        <ArrowUpDown className="w-3 h-3 opacity-60" />
                      </div>
                    </th>
                    <th onClick={() => handleSortToggle('offerDate')} className="px-4 py-3.5 cursor-pointer select-none">
                      <div className="flex items-center gap-1.5 hover:text-textPrimary">
                        Offer Date
                        <ArrowUpDown className="w-3 h-3 opacity-60" />
                      </div>
                    </th>
                    <th className="px-4 py-3.5">Category</th>
                    <th onClick={() => handleSortToggle('sharesOfferedNum')} className="px-4 py-3.5 cursor-pointer select-none text-right">
                      <div className="flex items-center justify-end gap-1.5 hover:text-textPrimary">
                        Shares Offered
                        <ArrowUpDown className="w-3 h-3 opacity-60" />
                      </div>
                    </th>
                    <th onClick={() => handleSortToggle('subscription')} className="px-4 py-3.5 cursor-pointer select-none text-right">
                      <div className="flex items-center justify-end gap-1.5 hover:text-textPrimary">
                        Subscription
                        <ArrowUpDown className="w-3 h-3 opacity-60" />
                      </div>
                    </th>
                    <th className="px-4 py-3.5 text-right">Cut-off</th>
                    <th className="px-4 py-3.5 text-center">Status</th>
                    <th className="px-5 py-3.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filteredAndSortedOfs.length === 0 ? (
                    <tr>
                      <td colSpan="8" className="py-16 text-center px-5">
                        <div className="w-12 h-12 mx-auto rounded-xl bg-background border border-border flex items-center justify-center mb-3">
                          <Search className="w-5 h-5 text-textMuted" />
                        </div>
                        <p className="text-sm font-bold text-textPrimary">No OFS issues found</p>
                        <p className="text-xs text-textMuted mt-1">Try clearing or adjusting your active filters.</p>
                      </td>
                    </tr>
                  ) : (
                    filteredAndSortedOfs.map((ofs) => {
                      const scriptName = ofs.scriptName || 'OFS';
                      const companyName = ofs.companyName || scriptName;
                      const isItemLoading = detailLoading && selectedOfs?.slug === ofs.slug;
                      const hasSub = isPresentValue(ofs.subscription);

                      return (
                        <tr key={ofs.id || ofs.slug} className="group hover:bg-surfaceHover transition-colors">
                          <td className="px-5 py-3.5">
                            <div className="flex items-center gap-3 min-w-[210px]">
                              <div className="relative shrink-0">
                                <div className="w-10 h-10 rounded-xl bg-primary/10 border border-primary/20 flex items-center justify-center font-bold text-xs text-primary">
                                  {scriptName.slice(0, 2).toUpperCase()}
                                </div>
                                {ofs.status === 'OPEN' && (
                                  <span className="absolute -right-0.5 -bottom-0.5 w-2.5 h-2.5 rounded-full bg-emerald-500 border-2 border-surface animate-pulse" />
                                )}
                              </div>
                              <div className="min-w-0">
                                <p className="font-bold text-sm text-textPrimary group-hover:text-primary transition-colors truncate">
                                  {scriptName}
                                </p>
                                <p className="text-[11px] text-textMuted truncate max-w-[230px] mt-0.5">
                                  {companyName}
                                </p>
                              </div>
                            </div>
                          </td>

                          <td className="px-4 py-3.5 font-mono text-xs font-medium text-textSecondary">
                            {ofs.offerDate || '-'}
                          </td>

                          <td className="px-4 py-3.5">
                            <CategoryBadge category={ofs.category} />
                          </td>

                          <td className="px-4 py-3.5 text-right font-mono text-xs sm:text-sm font-semibold text-textPrimary tabular-nums">
                            {ofs.sharesOffered || '-'}
                          </td>

                          <td className="px-4 py-3.5 text-right">
                            {hasSub ? (
                              <span className="inline-flex items-center gap-1 rounded-lg border border-primary/20 bg-primary/10 px-2.5 py-1 font-mono text-xs font-bold text-primary">
                                <TrendingUp className="w-3 h-3" />
                                {ofs.subscription}
                              </span>
                            ) : (
                              <span className="text-xs text-textMuted">N/A</span>
                            )}
                          </td>

                          <td className="px-4 py-3.5 text-right font-mono text-sm font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                            {ofs.cutoffPrice || 'N/A'}
                          </td>

                          <td className="px-4 py-3.5 text-center">
                            <StatusBadge status={ofs.status} statusRaw={ofs.statusRaw} />
                          </td>

                          <td className="px-5 py-3.5 text-right">
                            <button
                              onClick={() => openDetailModal(ofs)}
                              disabled={isItemLoading}
                              className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-primary/25 bg-primary/10 hover:bg-primary hover:text-white px-3.5 py-2 text-xs font-bold text-primary transition-colors active:scale-[0.98] disabled:opacity-50 cursor-pointer"
                            >
                              {isItemLoading ? <Spinner size="xs" /> : <Eye className="w-3.5 h-3.5" />}
                              <span>{isItemLoading ? 'Loading' : 'Order Book'}</span>
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Mobile Card Stack */}
            <div className="md:hidden p-3 space-y-2.5">
              {filteredAndSortedOfs.length === 0 ? (
                <div className="py-12 text-center px-5">
                  <Search className="w-6 h-6 mx-auto text-textMuted mb-2" />
                  <p className="text-sm font-bold text-textPrimary">No matching OFS issues</p>
                  <p className="text-xs text-textMuted mt-1">Adjust your filters or search term.</p>
                </div>
              ) : (
                filteredAndSortedOfs.map((ofs) => {
                  const scriptName = ofs.scriptName || 'OFS';
                  const companyName = ofs.companyName || scriptName;
                  const isItemLoading = detailLoading && selectedOfs?.slug === ofs.slug;
                  const hasSub = isPresentValue(ofs.subscription);

                  return (
                    <article
                      key={ofs.id || ofs.slug}
                      className="rounded-2xl border border-border bg-surface overflow-hidden shadow-sm"
                    >
                      <div className="p-4">
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-10 h-10 rounded-xl bg-primary/10 border border-primary/20 flex items-center justify-center text-xs font-bold text-primary shrink-0">
                              {scriptName.slice(0, 2).toUpperCase()}
                            </div>
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <h3 className="text-sm font-bold text-textPrimary truncate">{scriptName}</h3>
                                <CategoryBadge category={ofs.category} />
                              </div>
                              <p className="text-[11px] text-textMuted truncate mt-0.5">{companyName}</p>
                            </div>
                          </div>
                          <StatusBadge status={ofs.status} statusRaw={ofs.statusRaw} compact />
                        </div>

                        <div className="grid grid-cols-2 gap-2 mt-3.5">
                          <div className="rounded-xl bg-background border border-border p-2.5">
                            <p className="text-[9px] uppercase tracking-wider font-bold text-textMuted">Subscription</p>
                            <p className="text-sm font-extrabold font-mono text-primary mt-0.5">
                              {hasSub ? ofs.subscription : 'N/A'}
                            </p>
                          </div>
                          <div className="rounded-xl bg-background border border-border p-2.5">
                            <p className="text-[9px] uppercase tracking-wider font-bold text-textMuted">Cut-off Price</p>
                            <p className="text-sm font-extrabold font-mono text-emerald-600 dark:text-emerald-400 mt-0.5">
                              {ofs.cutoffPrice || 'N/A'}
                            </p>
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-3 mt-3 px-0.5 text-xs">
                          <div>
                            <p className="text-[9px] uppercase tracking-wider font-bold text-textMuted">Offer Date</p>
                            <p className="font-mono font-semibold text-textPrimary mt-0.5">{ofs.offerDate || '-'}</p>
                          </div>
                          <div>
                            <p className="text-[9px] uppercase tracking-wider font-bold text-textMuted">Shares Offered</p>
                            <p className="font-mono font-semibold text-textPrimary mt-0.5">{ofs.sharesOffered || '-'}</p>
                          </div>
                        </div>
                      </div>

                      <div className="px-4 py-3 border-t border-border bg-background/60">
                        <button
                          onClick={() => openDetailModal(ofs)}
                          disabled={isItemLoading}
                          className="w-full h-10 inline-flex items-center justify-center gap-2 rounded-xl bg-primary/10 hover:bg-primary hover:text-white border border-primary/25 text-xs font-bold text-primary transition-colors cursor-pointer disabled:opacity-50"
                        >
                          {isItemLoading ? (
                            <>
                              <Spinner size="xs" />
                              Loading order book...
                            </>
                          ) : (
                            <>
                              <BarChart3 className="w-3.5 h-3.5" />
                              View Order Book
                              <ChevronRight className="w-3.5 h-3.5 ml-auto opacity-70" />
                            </>
                          )}
                        </button>
                      </div>
                    </article>
                  );
                })
              )}
            </div>
          </>
        )}

        {/* Footer Strip */}
        {filteredAndSortedOfs.length > 0 && (
          <div className="px-4 sm:px-5 py-2.5 border-t border-border bg-background/80 flex flex-wrap items-center justify-between gap-2 text-[11px] text-textMuted">
            <div className="flex items-center gap-2">
              <span className={clsx('w-1.5 h-1.5 rounded-full', hasOpenIssue ? 'bg-emerald-500 animate-pulse' : 'bg-primary')} />
              <span>Auto-refreshes every 3 minutes during active bidding hours</span>
            </div>
            <span className="font-mono">
              {isStaleData ? `Snapshot: ${formattedSyncTime}` : `Last sync: ${formattedSyncTime}`}
            </span>
          </div>
        )}
      </section>
      </>
      )}

      {orderBookModal}
    </PageTransition>
  );
}
