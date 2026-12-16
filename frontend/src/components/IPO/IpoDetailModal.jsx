import { useEffect, useState, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { 
  X, 
  Clock, 
  Calendar, 
  Copy, 
  Check, 
  TrendingUp, 
  TrendingDown, 
  ShieldCheck, 
  Users,
  Layers,
  Calculator,
  ChevronRight,
  Plus,
  Minus,
  Sparkles,
  ArrowRight,
  Activity,
  Target,
  PieChart,
  Info,
  Award,
  Zap,
  CheckCircle2,
  AlertCircle,
  BarChart3,
  Building2,
  ExternalLink,
  Briefcase,
  Scale,
  AlertTriangle,
  FileText
} from 'lucide-react';
import clsx from 'clsx';
import toast from 'react-hot-toast';
import { Link } from 'react-router-dom';
import { apiClient } from '../../services/apiClient';
import { computeLotApplications, computeAllotmentOdds, isValidListingDate } from '../../utils/ipoAllotmentMath';
import IpoAiAnalysisPanel from './IpoAiAnalysisPanel';

export default function IpoDetailModal({ ipo, onClose }) {
  const [copied, setCopied] = useState(false);
  const [selectedLots, setSelectedLots] = useState(1);
  const [activeTool, setActiveTool] = useState('calc'); // 'calc' | 'odds'
  const [familyPans, setFamilyPans] = useState(1); // 1 to 25
  const [activeTab, setActiveTab] = useState('overview'); // 'overview' | 'fundamentals' | 'peers' | 'ai'
  const [fundamentals, setFundamentals] = useState(null);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [aiReportsCache, setAiReportsCache] = useState({});

  // Lazy-fetch Chittorgarh fundamental details whenever modal opens for an IPO
  useEffect(() => {
    if (!ipo?.company_name) {
      setFundamentals(null);
      return;
    }

    setActiveTab('overview');
    setFundamentals(null);
    setDetailsLoading(true);
    const controller = new AbortController();

    (async () => {
      try {
        const res = await apiClient(
          `/api/market/ipo-details?name=${encodeURIComponent(ipo.company_name)}&status=${encodeURIComponent(ipo.tab_status || '')}`,
          { signal: controller.signal }
        );
        if (!controller.signal.aborted && res?.success && res.fundamentals) {
          setFundamentals(res.fundamentals);
        }
      } catch (err) {
        if (err.name !== 'AbortError') {
          console.warn('[IpoDetailModal] Fundamentals fetch note:', err.message);
        }
      } finally {
        if (!controller.signal.aborted) {
          setDetailsLoading(false);
        }
      }
    })();

    return () => controller.abort();
  }, [ipo?.company_name, ipo?.tab_status]);

  // Lock body scroll while modal is open
  useEffect(() => {
    if (!ipo) return;
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = originalOverflow;
    };
  }, [ipo]);

  // Handle ESC key to dismiss
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const issuePrice = parseFloat(ipo?.issue_price) || 0;
  const gmp = parseFloat(ipo?.gmp) || 0;
  const estPrice = issuePrice + gmp;
  const estGain = issuePrice > 0 ? (gmp / issuePrice) * 100 : 0;
  
  const lotSizeNum = parseInt(String(ipo?.lot_size || '0').replace(/,/g, ''), 10) || 0;
  const minInvestment = ipo?.min_investment || (lotSizeNum > 0 && issuePrice > 0 ? Math.round(lotSizeNum * issuePrice) : null);

  const status = String(ipo?.tab_status || '').toUpperCase();
  const isCT = status === 'CT';
  const isOpen = status === 'OPEN';
  const isUpcoming = ['UPCOMING', 'SOON'].includes(status);

  const sub = ipo?.subscriptions || {
    total: ipo?.subscription || '-',
    retail: '-',
    shni: '-',
    bhni: '-',
    nii: '-',
    qib: '-',
    updatedAt: null
  };

  // Compute exact SEBI application lots breakdown
  const lotApplications = useMemo(() => {
    return computeLotApplications(ipo?.lot_size, ipo?.issue_price);
  }, [ipo?.lot_size, ipo?.issue_price]);

  // Compute real-time SEBI allotment probability and mathematical odds
  const allotmentOdds = useMemo(() => {
    return computeAllotmentOdds(sub, ipo?.segment, familyPans, minInvestment || 15000, ipo?.lot_size, ipo?.issue_price);
  }, [sub, ipo?.segment, familyPans, minInvestment, ipo?.lot_size, ipo?.issue_price]);

  // Reset or initialize calculator lots
  useEffect(() => {
    setSelectedLots(1);
  }, [ipo?.id]);

  // Interactive Calculator computations
  const effectiveLots = Math.max(1, parseInt(selectedLots, 10) || 1);
  const calcShares = effectiveLots * (lotSizeNum > 0 ? lotSizeNum : 1);
  const calcInvestment = Math.round(calcShares * issuePrice);
  const calcProfit = Math.round(calcShares * gmp);
  const calcListingValue = calcInvestment + calcProfit;
  const calcGainPercent = calcInvestment > 0 ? (calcProfit / calcInvestment) * 100 : 0;

  if (!ipo) return null;

  const handleCopySummary = () => {
    const lines = [
      `📊 ${ipo.company_name} — IPO Details`,
      `━━━━━━━━━━━━━━━━━━━━━━━━━━━`,
      `🏷️ Category: ${ipo.listing_exch || 'Mainboard'} (${ipo.segment || 'Mainboard'})`,
      `💰 Issue Price: ₹${ipo.issue_price || 'NA'}`,
      `📦 Lot Size: ${ipo.lot_size || 'NA'} shares (Min: ₹${minInvestment ? minInvestment.toLocaleString('en-IN') : 'NA'})`,
      `📈 Live GMP: ${gmp > 0 ? `+₹${gmp}` : `₹${gmp}`} (${estGain > 0 ? `+${estGain.toFixed(2)}%` : `${estGain.toFixed(2)}%`})`,
      ipo.gmp_range ? `🔄 GMP Range: ${ipo.gmp_range}` : null,
      `🎯 Est. Listing Price: ₹${estPrice > 0 ? estPrice.toFixed(2) : 'NA'}`,
    ].filter(Boolean);

    if (lotApplications && lotApplications.length > 0) {
      lines.push(
        `━━━━━━━━━━━━━━━━━━━━━━━━━━━`,
        `📋 IPO Lot Size & Bidding Applications:`,
        ` • Min ${ipo.lot_size} shares and multiples thereof.`,
        ...lotApplications.map(
          (a) => ` • ${a.category}: ${a.lots} Lot${a.lots > 1 ? 's' : ''} (${a.shares.toLocaleString('en-IN')} sh) = ₹${a.amount.toLocaleString('en-IN')}`
        )
      );
    }

    lines.push(
      `━━━━━━━━━━━━━━━━━━━━━━━━━━━`,
      `👥 Subscriptions:`,
      ` • Total: ${sub.total || '-'}`,
      ` • Retail (RII): ${sub.retail || '-'}`,
      ` • Small HNI (sHNI): ${sub.shni || '-'}`,
      ` • Big HNI (bHNI): ${sub.bhni || '-'}`,
      ` • Total NII: ${sub.nii || '-'}`,
      ` • QIB: ${sub.qib || '-'}`,
      ...(allotmentOdds && allotmentOdds.hasLiveBids ? [
        `━━━━━━━━━━━━━━━━━━━━━━━━━━━`,
        `🎯 SEBI Allotment Odds (Draw of Lots):`,
        ` • Retail (RII): ${allotmentOdds.retail.oddsRatioText} (${allotmentOdds.retail.probabilitySingle.toFixed(2)}% single PAN)`,
        ` • Small HNI: ${allotmentOdds.shni.oddsRatioText} (${allotmentOdds.shni.probabilitySingle.toFixed(2)}% single PAN)`,
        ` • Big HNI: ${allotmentOdds.bhni.oddsRatioText} (${allotmentOdds.bhni.probabilitySingle.toFixed(2)}% single PAN)`,
        ...(familyPans > 1 ? [
          ` • With ${familyPans} Family PANs: ~${allotmentOdds.retail.probabilityFamily.toFixed(1)}% Combined Retail Chance (+${allotmentOdds.retail.oddsBoost}x Boost!)`
        ] : [])
      ] : []),
      ...(fundamentals ? [
        `━━━━━━━━━━━━━━━━━━━━━━━━━━━`,
        `🏛️ Fundamental Snapshot:`,
        fundamentals.issueDetails?.marketCapUpper ? ` • Market Cap (Upper): ${fundamentals.issueDetails.marketCapUpper}` : null,
        typeof fundamentals.structure?.freshPct === 'number'
          ? ` • Issue Split: ${fundamentals.structure.freshPct.toFixed(0)}% Fresh / ${(fundamentals.structure.ofsPct ?? Math.max(0, 100 - fundamentals.structure.freshPct)).toFixed(0)}% OFS`
          : null,
        fundamentals.kpis?.highlights?.roe != null ? ` • ROE: ${fundamentals.kpis.highlights.roe}% | Debt/Eq: ${fundamentals.kpis.highlights.debtToEquity ?? '-'}` : null,
        fundamentals.verdict?.label ? ` • Health: ${fundamentals.verdict.label}` : null,
      ].filter(Boolean) : []),
      `━━━━━━━━━━━━━━━━━━━━━━━━━━━`,
      `📅 6-Stage Timeline:`,
      ` • 1. Issue Opens: ${ipo.open_date || '-'}`,
      ` • 2. Issue Closes: ${ipo.close_date || '-'}`,
      ` • 3. Allotment (BoA): ${ipo.boa_date || '-'}`,
      ` • 4. Initiation of Refunds: ${ipo.refund_date || '-'}`,
      ` • 5. Credit of Shares to Demat: ${ipo.demat_date || '-'}`,
      ` • 6. Listing Date: ${isValidListingDate(ipo.listing_date, ipo.close_date) ? ipo.listing_date : 'To be announced'}`,
      `\n🔗 Track live on Tatvarth StockWatch: https://tatvarthstockwatch.web.app/ipo-gmp`
    );

    navigator.clipboard.writeText(lines.join('\n'));
    setCopied(true);
    toast.success('IPO details copied to clipboard!');
    setTimeout(() => setCopied(false), 2500);
  };

  const modalElement = (
    <AnimatePresence>
      <div className="fixed inset-0 z-[99999] flex items-center justify-center p-3 sm:p-5 select-none">
        {/* Backdrop (Dark blur overlay centered on viewport) */}
        <motion.div 
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          className="fixed inset-0 bg-black/75 backdrop-blur-md" 
          onClick={onClose} 
          aria-hidden="true" 
        />

        {/* Modal Window Container */}
        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: 15 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 15 }}
          transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
          className="relative w-full max-w-2xl bg-surface border border-border/80 shadow-2xl rounded-3xl overflow-hidden z-10 flex flex-col max-h-[92vh] sm:max-h-[88vh] select-text"
          onClick={e => e.stopPropagation()}
        >
          {/* Top Accent Gradient Bar */}
          <div className={clsx(
            "h-1.5 w-full flex-shrink-0",
            isCT ? "bg-gradient-to-r from-red-500 via-amber-500 to-rose-500" :
            isOpen ? "bg-gradient-to-r from-emerald-500 via-teal-500 to-cyan-500" :
            "bg-gradient-to-r from-primary via-indigo-500 to-purple-500"
          )} />

          {/* Sticky Header */}
          <div className="p-5 sm:p-6 pb-4 flex items-start justify-between gap-4 border-b border-border/60 bg-surface/95 backdrop-blur-md flex-shrink-0">
            <div className="flex items-start gap-3.5 min-w-0">
              {ipo.company_logo ? (
                <img 
                  src={ipo.company_logo} 
                  alt={ipo.logo_txt || 'IPO'} 
                  className="w-12 h-12 rounded-2xl object-cover bg-white/10 p-0.5 border border-border flex-shrink-0 shadow-sm" 
                />
              ) : (
                <div className={clsx(
                  "w-12 h-12 rounded-2xl flex items-center justify-center text-sm font-bold border flex-shrink-0 font-display shadow-sm",
                  isCT ? "bg-red-500/10 text-red-500 border-red-500/20" :
                  isOpen ? "bg-emerald-500/10 text-emerald-500 border-emerald-500/20" :
                  "bg-primary/10 text-primary border-primary/20"
                )}>
                  {ipo.logo_txt || 'IPO'}
                </div>
              )}

              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-base sm:text-lg font-bold text-textPrimary tracking-tight truncate max-w-[280px] sm:max-w-[400px]">
                    {ipo.company_name}
                  </h2>
                  
                  <span className={clsx(
                    "text-[10px] px-2.5 py-0.5 rounded-full uppercase tracking-wider font-extrabold border inline-flex items-center gap-1 shadow-xs",
                    isCT ? 'bg-red-500/15 text-red-500 border-red-500/30' : 
                    isOpen ? 'bg-emerald-500/15 text-emerald-500 border-emerald-500/25' : 
                    isUpcoming ? 'bg-amber-500/15 text-amber-500 border-amber-500/25' : 
                    'bg-slate-100 dark:bg-white/5 text-textMuted border-border/60'
                  )}>
                    {isCT && <Clock className="w-2.5 h-2.5 animate-spin" />}
                    {isCT ? 'Closing Today' : ipo.tab_status || 'Active'}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2 mt-1 text-xs text-textMuted">
                  <span className="font-semibold text-textPrimary bg-slate-100 dark:bg-white/5 px-2 py-0.5 rounded-md border border-border/60">
                    {ipo.listing_exch || 'Mainboard'}
                  </span>
                  
                  {ipo.ipo_size && ipo.ipo_size !== '-' && (
                    <span>Issue: <strong className="text-textPrimary font-semibold">{ipo.ipo_size}</strong></span>
                  )}

                  {(fundamentals?.structure?.freshPct != null || typeof ipo.fresh_pct === 'number') && (
                    <span className={clsx(
                      "text-[10px] font-bold px-2 py-0.5 rounded-md border",
                      (fundamentals?.structure?.freshPct ?? ipo.fresh_pct) >= 95
                        ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/25"
                        : "bg-slate-100 dark:bg-white/5 text-textPrimary border-border/60"
                    )}>
                      {(fundamentals?.structure?.freshPct ?? ipo.fresh_pct) >= 95
                        ? '100% Fresh Issue'
                        : `${(fundamentals?.structure?.freshPct ?? ipo.fresh_pct).toFixed(0)}% Fresh`}
                    </span>
                  )}

                  {ipo.fire_rating > 0 && (
                    <span className="flex items-center gap-0.5 text-amber-400">
                      {Array(ipo.fire_rating).fill('🔥').map((emoji, fIdx) => (
                        <span key={fIdx} className="text-xs">{emoji}</span>
                      ))}
                    </span>
                  )}
                </div>
              </div>
            </div>

            <button
              onClick={onClose}
              className="p-2 rounded-xl text-textMuted hover:text-textPrimary hover:bg-slate-100 dark:hover:bg-white/10 transition-colors flex-shrink-0"
              aria-label="Close modal"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Sticky Modal Navigation Tabs */}
          <div className="px-5 sm:px-6 py-2.5 bg-slate-50/90 dark:bg-black/25 border-b border-border/60 flex items-center gap-1.5 overflow-x-auto scrollbar-hide flex-shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab('overview')}
              className={clsx(
                "px-3.5 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition-all flex items-center gap-1.5",
                activeTab === 'overview'
                  ? "bg-primary text-white shadow-sm"
                  : "text-textMuted hover:text-textPrimary hover:bg-slate-200/60 dark:hover:bg-white/5"
              )}
            >
              <Activity className="w-3.5 h-3.5" />
              <span>Overview & Bidding</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('fundamentals')}
              className={clsx(
                "px-3.5 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition-all flex items-center gap-1.5",
                activeTab === 'fundamentals'
                  ? "bg-primary text-white shadow-sm"
                  : "text-textMuted hover:text-textPrimary hover:bg-slate-200/60 dark:hover:bg-white/5"
              )}
            >
              <BarChart3 className="w-3.5 h-3.5" />
              <span>Fundamentals & Financials</span>
              {detailsLoading && !fundamentals && (
                <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" />
              )}
              {fundamentals?.verdict?.tone === 'positive' && (
                <span className={clsx(
                  "text-[9px] px-1.5 py-0.2 rounded-full font-extrabold",
                  activeTab === 'fundamentals' ? "bg-white/20 text-white" : "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                )}>
                  Strong
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('peers')}
              className={clsx(
                "px-3.5 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition-all flex items-center gap-1.5",
                activeTab === 'peers'
                  ? "bg-primary text-white shadow-sm"
                  : "text-textMuted hover:text-textPrimary hover:bg-slate-200/60 dark:hover:bg-white/5"
              )}
            >
              <Building2 className="w-3.5 h-3.5" />
              <span>Peers & Quota</span>
              {fundamentals?.peers?.length > 0 && (
                <span className={clsx(
                  "text-[10px] px-1.5 py-0.2 rounded-full font-mono",
                  activeTab === 'peers' ? "bg-white/20 text-white" : "bg-slate-200/80 dark:bg-white/10 text-textMuted"
                )}>
                  {fundamentals.peers.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('ai')}
              className={clsx(
                "px-3.5 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition-all flex items-center gap-1.5",
                activeTab === 'ai'
                  ? "bg-primary text-white shadow-sm"
                  : "text-textMuted hover:text-textPrimary hover:bg-slate-200/60 dark:hover:bg-white/5"
              )}
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>AI Verdict</span>
              <span className={clsx(
                "text-[9px] px-1.5 py-0.2 rounded-full font-extrabold",
                activeTab === 'ai' ? "bg-white/20 text-white" : "bg-primary/15 text-primary"
              )}>
                Pro
              </span>
            </button>
          </div>

          {/* Smooth Scrollable Body */}
          <div className="p-5 sm:p-6 space-y-5 overflow-y-auto scrollbar-thin">
            {activeTab === 'overview' && (
              <>
            {/* Key Pricing & Valuation 4-Card Hero Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {/* Issue Price */}
              <div className="bg-slate-50 dark:bg-white/[0.03] border border-border/80 rounded-2xl p-3">
                <span className="text-[10px] font-semibold text-textMuted uppercase tracking-wider block mb-1">Issue Price</span>
                <p className="text-base sm:text-lg font-bold text-textPrimary tabular-nums font-mono">
                  {issuePrice > 0 ? `₹${ipo.issue_price}` : 'NA'}
                </p>
                <span className="text-[11px] text-textMuted block mt-0.5 truncate" title={fundamentals?.issueDetails?.priceBand || 'Price Band'}>
                  {fundamentals?.issueDetails?.priceBand && fundamentals.issueDetails.priceBand !== 'To be declared'
                    ? fundamentals.issueDetails.priceBand
                    : 'Price Band'}
                </span>
              </div>

              {/* Lot Size & Min Capital */}
              <div className="bg-slate-50 dark:bg-white/[0.03] border border-border/80 rounded-2xl p-3">
                <span className="text-[10px] font-semibold text-textMuted uppercase tracking-wider block mb-1">Lot Size</span>
                <p className="text-base sm:text-lg font-bold text-textPrimary tabular-nums font-mono">
                  {ipo.lot_size || '-'} <span className="text-xs font-normal text-textMuted font-sans">shares</span>
                </p>
                <span className="text-[11px] text-textMuted block mt-0.5">
                  {minInvestment ? `Min: ₹${minInvestment.toLocaleString('en-IN')}` : '1 Lot Application'}
                </span>
              </div>

              {/* Live GMP & Range */}
              <div className="bg-slate-50 dark:bg-white/[0.03] border border-border/80 rounded-2xl p-3">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-semibold text-textMuted uppercase tracking-wider block">Live GMP</span>
                  {ipo.gmp_range && (
                    <span className="text-[9px] font-mono text-primary font-bold bg-primary/10 px-1 py-0.2 rounded">
                      {ipo.gmp_range}
                    </span>
                  )}
                </div>
                <p className={clsx(
                  "text-base sm:text-lg font-bold tabular-nums font-mono mt-1",
                  gmp > 0 ? "text-emerald-500 dark:text-emerald-400" : gmp < 0 ? "text-red-500" : "text-textMuted"
                )}>
                  {gmp > 0 ? '+' : ''}{ipo.gmp !== 'NA' && ipo.gmp != null ? `₹${ipo.gmp}` : '₹0'}
                </p>
                <span className="text-[11px] text-textMuted block mt-0.5">
                  {ipo.gmp_updated_on ? ipo.gmp_updated_on : 'Grey Market'}
                </span>
              </div>

              {/* Estimated Listing & Gain */}
              <div className={clsx(
                "rounded-2xl p-3 border",
                estGain > 0 ? "bg-emerald-500/10 border-emerald-500/20" :
                estGain < 0 ? "bg-red-500/10 border-red-500/20" :
                "bg-slate-50 dark:bg-white/[0.03] border-border/80"
              )}>
                <span className="text-[10px] font-semibold text-textMuted uppercase tracking-wider block mb-1">Est. Listing</span>
                <p className="text-base sm:text-lg font-bold text-textPrimary tabular-nums font-mono">
                  {estPrice > 0 ? `₹${estPrice.toFixed(2)}` : 'NA'}
                </p>
                <span className={clsx(
                  "text-[11px] font-semibold inline-flex items-center gap-0.5 mt-0.5",
                  estGain > 0 ? "text-emerald-500 dark:text-emerald-400" : estGain < 0 ? "text-red-500" : "text-textMuted"
                )}>
                  {estGain > 0 ? <TrendingUp className="w-3 h-3" /> : estGain < 0 ? <TrendingDown className="w-3 h-3" /> : null}
                  {estGain !== 0 ? `${estGain > 0 ? '+' : ''}${estGain.toFixed(2)}%` : 'At Par (0%)'}
                </span>
              </div>
            </div>

            {/* ── Interactive Tool Switcher: Profit Calculator vs Allotment Odds Analyzer ── */}
            <div className="flex items-center gap-1.5 p-1 bg-slate-100/90 dark:bg-black/30 border border-border/80 rounded-2xl shadow-xs">
              <button
                type="button"
                onClick={() => setActiveTool('calc')}
                className={clsx(
                  "flex-1 flex items-center justify-center gap-2 py-2 rounded-xl text-xs font-bold transition-all",
                  activeTool === 'calc'
                    ? "bg-surface text-textPrimary shadow-sm border border-border/80"
                    : "text-textMuted hover:text-textPrimary"
                )}
              >
                <Calculator className={clsx("w-3.5 h-3.5", activeTool === 'calc' ? "text-primary" : "")} />
                <span>Listing Profit Calculator</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTool('odds')}
                className={clsx(
                  "flex-1 flex items-center justify-center gap-2 py-2 rounded-xl text-xs font-bold transition-all relative",
                  activeTool === 'odds'
                    ? "bg-surface text-textPrimary shadow-sm border border-border/80"
                    : "text-textMuted hover:text-textPrimary"
                )}
              >
                <Target className={clsx("w-3.5 h-3.5", activeTool === 'odds' ? "text-emerald-500" : "")} />
                <span>Allotment Odds Analyzer</span>
                <span className="text-[9px] font-extrabold uppercase px-1.5 py-0.2 rounded-full bg-emerald-500/15 text-emerald-500 border border-emerald-500/25">
                  Live Odds
                </span>
              </button>
            </div>

            {/* ── TOOL VIEW 1: Interactive Expected Listing Profit & ROI Calculator ── */}
            {activeTool === 'calc' && (
              <div className="bg-gradient-to-br from-primary/5 via-slate-50 to-primary/10 dark:from-primary/10 dark:via-black/20 dark:to-primary/5 border border-primary/25 rounded-2xl p-4 sm:p-5 relative overflow-hidden">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3.5 pb-2.5 border-b border-primary/20">
                  <div className="flex items-center gap-2">
                    <Calculator className="w-4 h-4 text-primary" />
                    <h3 className="text-xs font-bold uppercase tracking-wider text-textPrimary flex items-center gap-1.5">
                      Listing Profit Calculator
                      <span className="text-[9px] bg-primary/20 text-primary px-1.5 py-0.5 rounded-full font-semibold">Live ROI</span>
                    </h3>
                  </div>
                  <span className="text-[11px] text-textMuted">
                    Based on live GMP of <strong className="text-primary font-mono">{gmp > 0 ? `+₹${gmp}` : `₹${gmp}`}</strong> / share
                  </span>
                </div>

                {/* Quick Preset Chips & Controls */}
                <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0 scrollbar-hide text-xs">
                    <button
                      type="button"
                      onClick={() => setSelectedLots(1)}
                      className={clsx(
                        "px-2.5 py-1 rounded-lg border text-xs font-semibold transition-all",
                        selectedLots === 1 
                          ? "bg-primary text-white border-primary shadow-xs" 
                          : "bg-surface border-border/80 hover:bg-slate-100 dark:hover:bg-white/5 text-textMuted"
                      )}
                    >
                      1 Lot (Retail Min)
                    </button>

                    {lotApplications && lotApplications[1] && (
                      <button
                        type="button"
                        onClick={() => setSelectedLots(lotApplications[1].lots)}
                        className={clsx(
                          "px-2.5 py-1 rounded-lg border text-xs font-semibold transition-all",
                          selectedLots === lotApplications[1].lots 
                            ? "bg-primary text-white border-primary shadow-xs" 
                            : "bg-surface border-border/80 hover:bg-slate-100 dark:hover:bg-white/5 text-textMuted"
                        )}
                      >
                        {lotApplications[1].lots} Lots (Max Retail)
                      </button>
                    )}

                    {lotApplications && lotApplications[2] && (
                      <button
                        type="button"
                        onClick={() => setSelectedLots(lotApplications[2].lots)}
                        className={clsx(
                          "px-2.5 py-1 rounded-lg border text-xs font-semibold transition-all",
                          selectedLots === lotApplications[2].lots 
                            ? "bg-primary text-white border-primary shadow-xs" 
                            : "bg-surface border-border/80 hover:bg-slate-100 dark:hover:bg-white/5 text-textMuted"
                        )}
                      >
                        {lotApplications[2].lots} Lots (sHNI Min)
                      </button>
                    )}
                  </div>

                  {/* Plus / Minus Lot Stepper */}
                  <div className="flex items-center gap-1.5 bg-surface border border-border/80 rounded-xl p-1">
                    <button
                      type="button"
                      onClick={() => setSelectedLots(p => Math.max(1, p - 1))}
                      disabled={selectedLots <= 1}
                      className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-white/10 disabled:opacity-30 text-textMuted transition-colors"
                      aria-label="Decrease lots"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <span className="font-mono text-xs font-bold text-textPrimary px-2 min-w-[3.5rem] text-center">
                      {selectedLots} {selectedLots === 1 ? 'Lot' : 'Lots'}
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedLots(p => p + 1)}
                      className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-white/10 text-textMuted transition-colors"
                      aria-label="Increase lots"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Reactive Profit Projection 3-Card Deck */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-center">
                  {/* 1. Required Capital */}
                  <div className="bg-surface/90 border border-border/80 rounded-xl p-3">
                    <span className="text-[10px] uppercase tracking-wider text-textMuted font-semibold block mb-0.5">Required Capital</span>
                    <p className="text-base font-extrabold text-textPrimary font-mono">
                      ₹{calcInvestment.toLocaleString('en-IN')}
                    </p>
                    <span className="text-[10px] text-textMuted">
                      {calcShares.toLocaleString('en-IN')} total shares @ ₹{issuePrice}
                    </span>
                  </div>

                  {/* 2. Expected Net Profit */}
                  <div className={clsx(
                    "border rounded-xl p-3",
                    calcProfit > 0 ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-500" :
                    calcProfit < 0 ? "bg-red-500/10 border-red-500/30 text-red-500" :
                    "bg-surface/90 border-border/80 text-textMuted"
                  )}>
                    <span className="text-[10px] uppercase tracking-wider font-semibold block mb-0.5">Expected Net Profit</span>
                    <p className="text-base font-extrabold font-mono">
                      {calcProfit > 0 ? '+' : ''}₹{calcProfit.toLocaleString('en-IN')}
                    </p>
                    <span className="text-[10px] font-bold inline-flex items-center gap-0.5">
                      {calcProfit > 0 ? <TrendingUp className="w-3 h-3" /> : calcProfit < 0 ? <TrendingDown className="w-3 h-3" /> : null}
                      {calcGainPercent !== 0 ? `${calcGainPercent > 0 ? '+' : ''}${calcGainPercent.toFixed(2)}% gain` : '0% listing return'}
                    </span>
                  </div>

                  {/* 3. Est. Total Listing Value */}
                  <div className="bg-surface/90 border border-border/80 rounded-xl p-3">
                    <span className="text-[10px] uppercase tracking-wider text-textMuted font-semibold block mb-0.5">Est. Value on Listing</span>
                    <p className="text-base font-extrabold text-textPrimary font-mono">
                      ₹{calcListingValue.toLocaleString('en-IN')}
                    </p>
                    <span className="text-[10px] text-textMuted">
                      @ est. ₹{estPrice.toFixed(2)} / share
                    </span>
                  </div>
                </div>
              </div>
            )}

            {/* ── TOOL VIEW 2: SEBI Allotment Probability & Mathematical Odds Analyzer ── */}
            {activeTool === 'odds' && (
              <div className="bg-gradient-to-br from-emerald-500/5 via-slate-50 to-emerald-500/10 dark:from-emerald-500/10 dark:via-black/20 dark:to-emerald-500/5 border border-emerald-500/25 rounded-2xl p-4 sm:p-5 relative overflow-hidden space-y-4">
                {/* Header */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2.5 border-b border-emerald-500/20">
                  <div className="flex items-center gap-2">
                    <Target className="w-4 h-4 text-emerald-500" />
                    <h3 className="text-xs font-bold uppercase tracking-wider text-textPrimary flex items-center gap-1.5">
                      SEBI Allotment Odds & Probability
                      <span className="text-[9px] bg-emerald-500/20 text-emerald-500 px-1.5 py-0.5 rounded-full font-semibold">
                        Real Data
                      </span>
                    </h3>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-textMuted">
                    <span className="inline-flex items-center gap-1 font-semibold text-primary bg-primary/10 px-2 py-0.5 rounded-md border border-primary/20 text-[10px]">
                      Form-Basis Odds (Twitter / Analyst Standard)
                    </span>
                    <span>Computed on distinct PAN applications via SEBI Draw of Lots</span>
                  </div>
                </div>

                {/* 3 Category Probability Cards (Retail, Small HNI, Big HNI) */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {/* 1. Retail (RII) */}
                  <div className="bg-surface/90 border border-border/80 rounded-2xl p-3.5 space-y-2 relative overflow-hidden shadow-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-bold text-textMuted uppercase tracking-wider">
                        Retail (RII)
                      </span>
                      <span className={clsx("text-[9px] px-1.5 py-0.5 rounded-md font-bold border", allotmentOdds.retail.badgeClass)}>
                        {allotmentOdds.retail.badge}
                      </span>
                    </div>
                    
                    <div>
                      <div className="flex items-baseline justify-between">
                        <span className="text-2xl font-extrabold font-display tabular-nums text-emerald-500">
                          {allotmentOdds.retail.probabilitySingle.toFixed(2)}%
                        </span>
                        <span className="text-xs font-bold font-mono text-textPrimary">
                          {allotmentOdds.retail.oddsRatioText}
                        </span>
                      </div>
                      <span className="text-[10px] text-textMuted block mt-0.5">
                        1 Single PAN Win Probability
                      </span>
                    </div>

                    <div className="pt-2 border-t border-border/50 text-[10px] space-y-1 text-textMuted font-sans">
                      <div className="flex justify-between">
                        <span>Share Demand:</span>
                        <strong className="text-textPrimary font-mono">{sub.retail || '-'}</strong>
                      </div>
                      {allotmentOdds.retail.formMultiplier > 0 && (
                        <div className="flex justify-between">
                          <span>Form Demand:</span>
                          <span className="text-emerald-500 font-mono font-semibold">~{allotmentOdds.retail.formMultiplier}x forms</span>
                        </div>
                      )}
                      <div className="flex justify-between">
                        <span>Quota & Cap:</span>
                        <span className="text-textPrimary font-medium">≤ ₹2 Lakhs (35%)</span>
                      </div>
                      <div className="text-[9px] text-textMuted/90 pt-0.5">
                        Rule: <strong>SEBI Draw of Lots</strong> (1 Lot / lucky PAN)
                      </div>
                    </div>
                  </div>

                  {/* 2. Small HNI (sHNI) */}
                  <div className="bg-surface/90 border border-border/80 rounded-2xl p-3.5 space-y-2 relative overflow-hidden shadow-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-bold text-textMuted uppercase tracking-wider">
                        Small HNI (sHNI)
                      </span>
                      <span className={clsx("text-[9px] px-1.5 py-0.5 rounded-md font-bold border", allotmentOdds.shni.badgeClass)}>
                        {allotmentOdds.shni.badge}
                      </span>
                    </div>

                    <div>
                      <div className="flex items-baseline justify-between">
                        <span className="text-2xl font-extrabold font-display tabular-nums text-amber-500">
                          {allotmentOdds.shni.probabilitySingle.toFixed(2)}%
                        </span>
                        <span className="text-xs font-bold font-mono text-textPrimary">
                          {allotmentOdds.shni.oddsRatioText}
                        </span>
                      </div>
                      <span className="text-[10px] text-textMuted block mt-0.5">
                        1 Single PAN Win Probability
                      </span>
                    </div>

                    <div className="pt-2 border-t border-border/50 text-[10px] space-y-1 text-textMuted font-sans">
                      <div className="flex justify-between">
                        <span>Share Demand:</span>
                        <strong className="text-textPrimary font-mono">{sub.shni || '-'}</strong>
                      </div>
                      {allotmentOdds.shni.formMultiplier > 0 && (
                        <div className="flex justify-between">
                          <span>Form Demand:</span>
                          <span className="text-amber-500 font-mono font-semibold">~{allotmentOdds.shni.formMultiplier}x forms</span>
                        </div>
                      )}
                      <div className="flex justify-between">
                        <span>Quota & Cap:</span>
                        <span className="text-textPrimary font-medium">₹2L – ₹10L (5%)</span>
                      </div>
                      <div className="text-[9px] text-textMuted/90 pt-0.5">
                        Rule: <strong>April 2022 Lottery</strong> (Min sHNI lot only)
                      </div>
                    </div>
                  </div>

                  {/* 3. Big HNI (bHNI) */}
                  <div className="bg-surface/90 border border-border/80 rounded-2xl p-3.5 space-y-2 relative overflow-hidden shadow-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-bold text-textMuted uppercase tracking-wider">
                        Big HNI (bHNI)
                      </span>
                      <span className={clsx("text-[9px] px-1.5 py-0.5 rounded-md font-bold border", allotmentOdds.bhni.badgeClass)}>
                        {allotmentOdds.bhni.badge}
                      </span>
                    </div>

                    <div>
                      <div className="flex items-baseline justify-between">
                        <span className="text-2xl font-extrabold font-display tabular-nums text-blue-500">
                          {allotmentOdds.bhni.probabilitySingle.toFixed(2)}%
                        </span>
                        <span className="text-xs font-bold font-mono text-textPrimary">
                          {allotmentOdds.bhni.oddsRatioText}
                        </span>
                      </div>
                      <span className="text-[10px] text-textMuted block mt-0.5">
                        1 Single PAN Win Probability
                      </span>
                    </div>

                    <div className="pt-2 border-t border-border/50 text-[10px] space-y-1 text-textMuted font-sans">
                      <div className="flex justify-between">
                        <span>Share Demand:</span>
                        <strong className="text-textPrimary font-mono">{sub.bhni || '-'}</strong>
                      </div>
                      {allotmentOdds.bhni.formMultiplier > 0 && (
                        <div className="flex justify-between">
                          <span>Form Demand:</span>
                          <span className="text-blue-500 font-mono font-semibold">~{allotmentOdds.bhni.formMultiplier}x forms</span>
                        </div>
                      )}
                      <div className="flex justify-between">
                        <span>Quota Leverage:</span>
                        <span className="text-primary font-mono font-semibold">+{allotmentOdds.bhni.leverage ? allotmentOdds.bhni.leverage.toFixed(1) : '5.0'}x boost</span>
                      </div>
                      <div className="text-[9px] text-textMuted/90 pt-0.5">
                        Rule: <strong>Min sHNI Lot Lottery</strong> (~₹2L allotment)
                      </div>
                    </div>
                  </div>
                </div>

                {/* Interactive Family PAN Multiplier Simulator */}
                <div className="bg-surface/90 border border-border/80 rounded-2xl p-4 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-border/50">
                    <div className="flex items-center gap-2">
                      <Users className="w-4 h-4 text-primary" />
                      <h4 className="text-xs font-bold uppercase tracking-wider text-textPrimary flex items-center gap-1.5">
                        Family PAN Multiplier Simulator
                        <span className="text-[9px] bg-primary/10 text-primary px-1.5 py-0.2 rounded font-semibold">
                          SEBI Math Booster
                        </span>
                      </h4>
                    </div>
                    <span className="text-[11px] text-textMuted">
                      How many unique family PANs will you bid with?
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    {/* Quick PAN Chips */}
                    <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0 scrollbar-hide text-xs">
                      {[1, 2, 3, 5, 10, 13].map((num) => (
                        <button
                          key={num}
                          type="button"
                          onClick={() => setFamilyPans(num)}
                          className={clsx(
                            "px-2.5 py-1 rounded-lg border text-xs font-semibold transition-all",
                            familyPans === num
                              ? "bg-primary text-white border-primary shadow-xs"
                              : "bg-surface border-border/80 hover:bg-slate-100 dark:hover:bg-white/5 text-textMuted"
                          )}
                        >
                          {num} {num === 1 ? 'PAN' : 'PANs'}
                        </button>
                      ))}
                    </div>

                    {/* Plus / Minus Stepper */}
                    <div className="flex items-center gap-1.5 bg-surface border border-border/80 rounded-xl p-1">
                      <button
                        type="button"
                        onClick={() => setFamilyPans(p => Math.max(1, p - 1))}
                        disabled={familyPans <= 1}
                        className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-white/10 disabled:opacity-30 text-textMuted transition-colors"
                        aria-label="Decrease PANs"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <span className="font-mono text-xs font-bold text-textPrimary px-2 min-w-[3.5rem] text-center">
                        {familyPans} {familyPans === 1 ? 'PAN' : 'PANs'}
                      </span>
                      <button
                        type="button"
                        onClick={() => setFamilyPans(p => Math.min(25, p + 1))}
                        className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-white/10 text-textMuted transition-colors"
                        aria-label="Increase PANs"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Probability Boost Output Card */}
                  <div className="bg-gradient-to-r from-emerald-500/10 via-teal-500/5 to-primary/10 border border-emerald-500/30 rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <span className="text-[10px] font-bold text-emerald-500 uppercase tracking-wider block mb-0.5">
                        Combined Retail Winning Chance ({familyPans} Distinct {familyPans === 1 ? 'PAN' : 'PANs'} @ 1 Lot Each)
                      </span>
                      <div className="flex items-baseline gap-2">
                        <span className="text-2xl font-black font-display text-emerald-500 tabular-nums">
                          ~{allotmentOdds.retail.probabilityFamily.toFixed(1)}%
                        </span>
                        <span className="text-xs font-semibold text-textMuted">
                          (Surges from {allotmentOdds.retail.probabilitySingle.toFixed(2)}% single PAN odds)
                        </span>
                      </div>
                      <p className="text-[11px] text-textMuted mt-1">
                        Total Capital: <strong className="text-textPrimary font-mono">₹{((minInvestment || 15000) * familyPans).toLocaleString('en-IN')}</strong> across {familyPans} applications
                      </p>
                    </div>

                    <div className="flex sm:flex-col items-center sm:items-end justify-between sm:justify-center border-t sm:border-t-0 pt-2 sm:pt-0 border-emerald-500/20">
                      <span className="text-[10px] uppercase tracking-wider font-bold text-textMuted">Odds Multiplier</span>
                      <span className="text-base font-extrabold font-mono text-primary bg-primary/10 px-2 py-0.5 rounded-lg border border-primary/20">
                        +{allotmentOdds.retail.oddsBoost}x Boost
                      </span>
                    </div>
                  </div>
                </div>

                {/* Strategic Capital Efficiency Advisor */}
                <div className="bg-amber-500/10 border border-amber-500/25 rounded-2xl p-4 text-xs space-y-1.5">
                  <div className="flex items-center gap-2 text-amber-500 font-bold">
                    <Sparkles className="w-4 h-4 flex-shrink-0" />
                    <span>{allotmentOdds.advisorTitle}</span>
                  </div>
                  <p className="text-textPrimary text-xs leading-relaxed">
                    {allotmentOdds.advisorMessage}
                  </p>
                </div>

                {/* Golden SEBI Bidding Rules Checklist */}
                <div className="bg-slate-50/70 dark:bg-white/[0.02] border border-border/70 rounded-xl p-3 text-[11px] space-y-1 text-textMuted">
                  <span className="font-bold text-textPrimary uppercase tracking-wider text-[10px] flex items-center gap-1 mb-1">
                    <ShieldCheck className="w-3.5 h-3.5 text-primary" /> Golden SEBI Bidding Rules Checklist:
                  </span>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 font-sans">
                    <div>• <strong>Cut-Off Price:</strong> Always tick 'Cut-Off' in Retail to avoid disqualification.</div>
                    <div>• <strong>Unique PANs Only:</strong> Never submit 2 bids on same PAN (leads to rejection).</div>
                    <div>• <strong>ASBA Matching:</strong> Bank account name must match Demat account holder PAN.</div>
                    <div>• <strong>1 Lot per Lucky PAN:</strong> In oversubscribed retail, max lots provide zero extra odds.</div>
                  </div>
                </div>
              </div>
            )}

            {/* Section: IPO Lot Size & Bidding Applications Table */}
            {lotApplications && lotApplications.length > 0 && (
              <div className="bg-slate-50/70 dark:bg-white/[0.02] border border-border/80 rounded-2xl p-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 mb-3 pb-2.5 border-b border-border/50">
                  <div className="flex items-center gap-2">
                    <Layers className="w-4 h-4 text-primary" />
                    <h3 className="text-xs font-bold uppercase tracking-wider text-textPrimary">
                      IPO Lot Size & Bidding Limits
                    </h3>
                  </div>
                  <span className="text-[11px] text-textMuted font-sans">
                    Min <strong className="text-textPrimary font-semibold">{ipo.lot_size} shares</strong> & multiples thereof
                  </span>
                </div>

                <div className="overflow-x-auto -mx-1 sm:mx-0">
                  <table className="w-full text-left text-xs whitespace-nowrap">
                    <thead>
                      <tr className="border-b border-border/60 text-[10px] uppercase tracking-wider text-textMuted font-semibold">
                        <th className="pb-2 pl-2">Application</th>
                        <th className="pb-2 text-center">Lots</th>
                        <th className="pb-2 text-right">Shares</th>
                        <th className="pb-2 pr-2 text-right">Amount (₹)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/40 font-mono">
                      {lotApplications.map((row, rIdx) => (
                        <tr 
                          key={rIdx} 
                          onClick={() => setSelectedLots(row.lots)}
                          className="hover:bg-primary/[0.06] transition-colors cursor-pointer"
                          title="Click to calculate profit for this tier"
                        >
                          <td className="py-2 pl-2 font-sans font-medium text-textPrimary flex items-center gap-2">
                            <span className="font-semibold">{row.category}</span>
                            <span className={clsx("text-[9px] px-1.5 py-0.5 rounded-md font-semibold border hidden sm:inline-block", row.badgeClass)}>
                              {row.tag}
                            </span>
                          </td>
                          <td className="py-2 text-center font-bold text-textPrimary">
                            {row.lots}
                          </td>
                          <td className="py-2 text-right font-medium text-textMuted">
                            {row.shares.toLocaleString('en-IN')}
                          </td>
                          <td className="py-2 pr-2 text-right font-bold text-textPrimary">
                            ₹{row.amount.toLocaleString('en-IN')}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Section: Live Subscriptions Breakdown (with Total NII) */}
            <div className="bg-slate-50/70 dark:bg-white/[0.02] border border-border/80 rounded-2xl p-4">
              <div className="flex items-center justify-between mb-3 pb-2 border-b border-border/50">
                <div className="flex items-center gap-2">
                  <Users className="w-4 h-4 text-primary" />
                  <h3 className="text-xs font-bold uppercase tracking-wider text-textPrimary">
                    Subscription Status
                  </h3>
                </div>
                {sub.updatedAt && (
                  <span className="text-[10px] text-textMuted">
                    Updated: {sub.updatedAt}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 text-center">
                {/* Retail */}
                <div className="bg-surface border border-border/60 rounded-xl p-2.5 shadow-xs">
                  <span className="text-[10px] font-semibold text-textMuted block mb-0.5">Retail (RII)</span>
                  <p className={clsx(
                    "text-base font-bold tabular-nums font-mono",
                    sub.retail !== '-' ? "text-emerald-500 dark:text-emerald-400" : "text-textMuted"
                  )}>
                    {sub.retail || '-'}
                  </p>
                  <span className="text-[9px] text-textMuted block">≤ ₹2 Lakhs</span>
                  {allotmentOdds.retail.roundOdds > 0 && (
                    <span className="text-[9px] font-mono font-bold text-emerald-500 dark:text-emerald-400 block mt-0.5" title="Allotment Probability (1 in X applicants)">
                      🎯 1 in {allotmentOdds.retail.roundOdds}
                    </span>
                  )}
                </div>

                {/* Small HNI */}
                <div className="bg-surface border border-border/60 rounded-xl p-2.5 shadow-xs">
                  <span className="text-[10px] font-semibold text-textMuted block mb-0.5">Small HNI</span>
                  <p className={clsx(
                    "text-base font-bold tabular-nums font-mono",
                    sub.shni !== '-' ? "text-amber-500 dark:text-amber-400" : "text-textMuted"
                  )}>
                    {sub.shni || '-'}
                  </p>
                  <span className="text-[9px] text-textMuted block">₹2L – ₹10L</span>
                  {allotmentOdds.shni.roundOdds > 0 && (
                    <span className="text-[9px] font-mono font-bold text-amber-500 dark:text-amber-400 block mt-0.5" title="Allotment Probability (1 in X applicants)">
                      🎯 1 in {allotmentOdds.shni.roundOdds}
                    </span>
                  )}
                </div>

                {/* Big HNI */}
                <div className="bg-surface border border-border/60 rounded-xl p-2.5 shadow-xs">
                  <span className="text-[10px] font-semibold text-textMuted block mb-0.5">Big HNI</span>
                  <p className={clsx(
                    "text-base font-bold tabular-nums font-mono",
                    sub.bhni !== '-' ? "text-blue-500 dark:text-blue-400" : "text-textMuted"
                  )}>
                    {sub.bhni || '-'}
                  </p>
                  <span className="text-[9px] text-textMuted block">&gt; ₹10 Lakhs</span>
                  {allotmentOdds.bhni.roundOdds > 0 && (
                    <span className="text-[9px] font-mono font-bold text-blue-500 dark:text-blue-400 block mt-0.5" title="Allotment Probability (1 in X applicants)">
                      🎯 1 in {allotmentOdds.bhni.roundOdds}
                    </span>
                  )}
                </div>

                {/* Total NII (Combined HNI) */}
                <div className="bg-surface border border-border/60 rounded-xl p-2.5 shadow-xs">
                  <span className="text-[10px] font-semibold text-textMuted block mb-0.5">Total NII</span>
                  <p className={clsx(
                    "text-base font-bold tabular-nums font-mono",
                    sub.nii !== '-' ? "text-indigo-500 dark:text-indigo-400" : "text-textMuted"
                  )}>
                    {sub.nii || '-'}
                  </p>
                  <span className="text-[9px] text-textMuted">Combined HNI</span>
                </div>

                {/* QIB */}
                <div className="bg-surface border border-border/60 rounded-xl p-2.5 shadow-xs">
                  <span className="text-[10px] font-semibold text-textMuted block mb-0.5">QIB</span>
                  <p className="text-base font-bold text-textPrimary tabular-nums font-mono">
                    {sub.qib || '-'}
                  </p>
                  <span className="text-[9px] text-textMuted">Institutional</span>
                </div>

                {/* Total Overall */}
                <div className="col-span-2 sm:col-span-1 bg-primary/10 border border-primary/25 rounded-xl p-2.5 shadow-xs">
                  <span className="text-[10px] font-bold text-primary uppercase block mb-0.5">Total Sub.</span>
                  <p className="text-base font-extrabold text-primary tabular-nums font-mono">
                    {sub.total || '-'}
                  </p>
                  <span className="text-[9px] text-primary/80 font-medium">All Categories</span>
                </div>
              </div>

              {/* Quick Jump to Simulator CTA */}
              <div className="mt-3 pt-2.5 border-t border-border/40 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 text-xs">
                <span className="text-textMuted text-[11px] flex items-center gap-1.5">
                  <Zap className="w-3.5 h-3.5 text-emerald-500 flex-shrink-0" />
                  Simulate your allotment win rate across Family PANs:
                </span>
                <button
                  type="button"
                  onClick={() => setActiveTool('odds')}
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-500 text-xs font-bold transition-all border border-emerald-500/20 shadow-xs"
                >
                  <Target className="w-3.5 h-3.5" />
                  <span>Analyze Allotment Chances →</span>
                </button>
              </div>
            </div>

            {/* Section: Complete SEBI 6-Milestone Issue Timeline */}
            <div className="bg-slate-50/70 dark:bg-white/[0.02] border border-border/80 rounded-2xl p-4">
              <div className="flex items-center gap-2 mb-3 pb-2 border-b border-border/50">
                <Calendar className="w-4 h-4 text-primary" />
                <h3 className="text-xs font-bold uppercase tracking-wider text-textPrimary">
                  SEBI Issue Milestones & Dates
                </h3>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
                {/* 1. Open */}
                <div className="bg-surface border border-border/50 rounded-xl p-2.5 space-y-0.5">
                  <span className="text-textMuted text-[10px] block">1. Issue Opens</span>
                  <span className="font-semibold text-textPrimary text-sm block">
                    {ipo.open_date || '-'}
                  </span>
                </div>

                {/* 2. Close */}
                <div className="bg-surface border border-border/50 rounded-xl p-2.5 space-y-0.5">
                  <span className="text-textMuted text-[10px] block">2. Issue Closes</span>
                  <span className={clsx(
                    "font-semibold text-sm block",
                    isCT ? "text-red-500 font-bold" : "text-textPrimary"
                  )}>
                    {ipo.close_date || '-'} {isCT && '(Today)'}
                  </span>
                </div>

                {/* 3. Allotment */}
                <div className="bg-surface border border-border/50 rounded-xl p-2.5 space-y-0.5">
                  <span className="text-textMuted text-[10px] block">3. Allotment (BoA)</span>
                  <span className="font-semibold text-textPrimary text-sm block">
                    {ipo.boa_date || '-'}
                  </span>
                </div>

                {/* 4. Refunds */}
                <div className="bg-surface border border-border/50 rounded-xl p-2.5 space-y-0.5">
                  <span className="text-textMuted text-[10px] block">4. Initiation of Refunds</span>
                  <span className="font-semibold text-textPrimary text-sm block">
                    {ipo.refund_date || '-'}
                  </span>
                </div>

                {/* 5. Demat Credit */}
                <div className="bg-surface border border-border/50 rounded-xl p-2.5 space-y-0.5">
                  <span className="text-textMuted text-[10px] block">5. Demat Credit</span>
                  <span className="font-semibold text-textPrimary text-sm block">
                    {ipo.demat_date || '-'}
                  </span>
                </div>

                {/* 6. Listing Date */}
                <div className="bg-surface border border-border/50 rounded-xl p-2.5 space-y-0.5">
                  <span className="text-textMuted text-[10px] block">6. Listing on Exchange</span>
                  <span className={clsx(
                    "font-semibold text-sm block",
                    isValidListingDate(ipo.listing_date, ipo.close_date) ? "text-emerald-500 font-bold font-mono" : "text-textMuted italic text-xs font-sans"
                  )}>
                    {isValidListingDate(ipo.listing_date, ipo.close_date) ? ipo.listing_date : 'To be announced'}
                  </span>
                </div>
              </div>
            </div>

            {/* Section: Extra Metadata & Valuation */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
              <div className="bg-surface border border-border/70 rounded-xl p-2.5 space-y-0.5">
                <span className="text-textMuted text-[10px] block">P/E Ratio</span>
                <p className="font-bold text-textPrimary text-sm font-mono">
                  {fundamentals?.valuation?.postIpo?.pe && fundamentals.valuation.postIpo.pe !== '-'
                    ? `${fundamentals.valuation.postIpo.pe}x`
                    : (ipo.pe_ratio || '-')}
                </p>
              </div>

              <div className="bg-surface border border-border/70 rounded-xl p-2.5 space-y-0.5">
                <span className="text-textMuted text-[10px] block">Market Cap (Upper)</span>
                <p className="font-bold text-textPrimary text-sm font-mono">
                  {fundamentals?.issueDetails?.marketCapUpper && fundamentals.issueDetails.marketCapUpper !== 'To be declared'
                    ? fundamentals.issueDetails.marketCapUpper
                    : (ipo.ipo_size || '-')}
                </p>
              </div>

              <div className="bg-surface border border-border/70 rounded-xl p-2.5 space-y-0.5">
                <span className="text-textMuted text-[10px] block">Anchor Quota</span>
                <p className="font-bold text-textPrimary text-sm">{ipo.anchor || '-'}</p>
              </div>

              <div className="bg-surface border border-border/70 rounded-xl p-2.5 space-y-0.5">
                <span className="text-textMuted text-[10px] block">
                  {fundamentals?.registrar?.name ? 'Registrar' : 'Listing Exchange'}
                </span>
                {fundamentals?.registrar?.website ? (
                  <a
                    href={fundamentals.registrar.website}
                    target="_blank"
                    rel="noreferrer"
                    className="font-bold text-primary hover:underline text-xs inline-flex items-center gap-1 truncate max-w-full"
                    title={fundamentals.registrar.name}
                  >
                    <span className="truncate">{fundamentals.registrar.name}</span>
                    <ExternalLink className="w-3 h-3 flex-shrink-0" />
                  </a>
                ) : (
                  <p className="font-bold text-textPrimary text-sm">{ipo.listing_exch || '-'}</p>
                )}
              </div>
            </div>

            {/* Quick CTA to Fundamental Analysis Tab */}
            {fundamentals && (
              <div className="bg-primary/5 border border-primary/20 rounded-2xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 text-textPrimary">
                  <BarChart3 className="w-4 h-4 text-primary flex-shrink-0" />
                  <span>
                    <strong>{fundamentals.verdict?.label}</strong>
                    {fundamentals.kpis?.highlights?.roe != null && ` • ROE ${fundamentals.kpis.highlights.roe}%`}
                    {fundamentals.financials?.fullYearGrowth?.[0]?.patGrowthPct != null &&
                      ` • PAT ${fundamentals.financials.fullYearGrowth[0].patGrowthPct >= 0 ? '+' : ''}${fundamentals.financials.fullYearGrowth[0].patGrowthPct.toFixed(0)}% YoY`}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab('fundamentals')}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-primary text-white text-xs font-semibold hover:bg-primary/90 transition-colors self-start sm:self-auto"
                >
                  View Financials & Valuation <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
              </>
            )}

            {/* ── TAB 2: FUNDAMENTALS & FINANCIALS ── */}
            {activeTab === 'fundamentals' && (
              <div className="space-y-5">
                {detailsLoading && !fundamentals ? (
                  <div className="space-y-4 animate-pulse">
                    <div className="h-24 bg-slate-200 dark:bg-white/5 rounded-2xl" />
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                      {[1, 2, 3, 4].map(i => (
                        <div key={i} className="h-16 bg-slate-200 dark:bg-white/5 rounded-xl" />
                      ))}
                    </div>
                    <div className="h-44 bg-slate-200 dark:bg-white/5 rounded-2xl" />
                  </div>
                ) : !fundamentals ? (
                  <div className="bg-slate-50 dark:bg-white/[0.02] border border-border rounded-2xl p-8 text-center">
                    <FileText className="w-8 h-8 text-textMuted mx-auto mb-2 opacity-50" />
                    <p className="text-sm font-semibold text-textPrimary">Detailed Fundamentals Not Yet Published</p>
                    <p className="text-xs text-textMuted mt-1">
                      RHP financials, peer valuations, and objects of issue will appear automatically once filed with exchanges.
                    </p>
                  </div>
                ) : (
                  <>
                    {/* 1. Automated Fundamental Health Verdict */}
                    {fundamentals.verdict && (
                      <div className={clsx(
                        "rounded-2xl p-4 border space-y-3",
                        fundamentals.verdict.tone === 'positive'
                          ? "bg-emerald-500/10 border-emerald-500/25"
                          : fundamentals.verdict.tone === 'caution'
                            ? "bg-red-500/10 border-red-500/25"
                            : "bg-slate-50 dark:bg-white/[0.03] border-border/80"
                      )}>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <Sparkles className={clsx(
                              "w-4 h-4",
                              fundamentals.verdict.tone === 'positive' ? "text-emerald-500" :
                              fundamentals.verdict.tone === 'caution' ? "text-red-500" : "text-primary"
                            )} />
                            <h3 className="text-sm font-bold text-textPrimary">{fundamentals.verdict.label}</h3>
                          </div>
                          {fundamentals.sourceUrl && (
                            <a
                              href={fundamentals.sourceUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="text-[11px] font-semibold text-primary hover:underline inline-flex items-center gap-1"
                            >
                              DRHP / Source <ExternalLink className="w-3 h-3" />
                            </a>
                          )}
                        </div>

                        {fundamentals.verdict.greenFlags?.length > 0 && (
                          <div className="space-y-1">
                            {fundamentals.verdict.greenFlags.map((flag, idx) => (
                              <div key={idx} className="flex items-start gap-2 text-xs text-textPrimary">
                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 mt-0.5 flex-shrink-0" />
                                <span>{flag}</span>
                              </div>
                            ))}
                          </div>
                        )}

                        {fundamentals.verdict.watchFlags?.length > 0 && (
                          <div className="space-y-1 pt-1 border-t border-border/40">
                            {fundamentals.verdict.watchFlags.map((flag, idx) => (
                              <div key={idx} className="flex items-start gap-2 text-xs text-textPrimary">
                                <AlertTriangle className="w-3.5 h-3.5 text-amber-500 mt-0.5 flex-shrink-0" />
                                <span>{flag}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {/* 2. Key Valuation & Efficiency Metrics (Pre vs Post + KPIs) */}
                    <div className="bg-slate-50/70 dark:bg-white/[0.02] border border-border/80 rounded-2xl p-4 space-y-3">
                      <div className="flex items-center justify-between pb-2 border-b border-border/50">
                        <div className="flex items-center gap-2">
                          <Scale className="w-4 h-4 text-primary" />
                          <h3 className="text-xs font-bold uppercase tracking-wider text-textPrimary">
                            Valuation & Key Efficiency Ratios
                          </h3>
                        </div>
                        {fundamentals.issueDetails?.faceValue && (
                          <span className="text-[11px] text-textMuted">FV: <strong className="text-textPrimary">{fundamentals.issueDetails.faceValue}</strong></span>
                        )}
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                        <div className="bg-surface border border-border/60 rounded-xl p-2.5">
                          <span className="text-[10px] text-textMuted block">P/E (Pre → Post)</span>
                          <p className="font-bold font-mono text-textPrimary text-sm mt-0.5">
                            {fundamentals.valuation?.preIpo?.pe || '-'} → {fundamentals.valuation?.postIpo?.pe || '-'}x
                          </p>
                        </div>
                        <div className="bg-surface border border-border/60 rounded-xl p-2.5">
                          <span className="text-[10px] text-textMuted block">EPS (Pre → Post)</span>
                          <p className="font-bold font-mono text-textPrimary text-sm mt-0.5">
                            ₹{fundamentals.valuation?.preIpo?.eps || '-'} → ₹{fundamentals.valuation?.postIpo?.eps || '-'}
                          </p>
                        </div>
                        <div className="bg-surface border border-border/60 rounded-xl p-2.5">
                          <span className="text-[10px] text-textMuted block">ROE / RoNW</span>
                          <p className={clsx(
                            "font-bold font-mono text-sm mt-0.5",
                            (fundamentals.kpis?.highlights?.roe ?? 0) >= 15 ? "text-emerald-600 dark:text-emerald-400" : "text-textPrimary"
                          )}>
                            {fundamentals.kpis?.highlights?.roe != null ? `${fundamentals.kpis.highlights.roe}%` : '-'}
                          </p>
                        </div>
                        <div className="bg-surface border border-border/60 rounded-xl p-2.5">
                          <span className="text-[10px] text-textMuted block">Debt / Equity</span>
                          <p className={clsx(
                            "font-bold font-mono text-sm mt-0.5",
                            (fundamentals.kpis?.highlights?.debtToEquity ?? 0) > 1.2 ? "text-amber-500" : "text-emerald-600 dark:text-emerald-400"
                          )}>
                            {fundamentals.kpis?.highlights?.debtToEquity != null ? `${fundamentals.kpis.highlights.debtToEquity}x` : '-'}
                          </p>
                        </div>
                        <div className="bg-surface border border-border/60 rounded-xl p-2.5">
                          <span className="text-[10px] text-textMuted block">EBITDA Margin</span>
                          <p className="font-bold font-mono text-textPrimary text-sm mt-0.5">
                            {fundamentals.kpis?.highlights?.ebitdaMargin != null ? `${fundamentals.kpis.highlights.ebitdaMargin}%` : '-'}
                          </p>
                        </div>
                        <div className="bg-surface border border-border/60 rounded-xl p-2.5">
                          <span className="text-[10px] text-textMuted block">PAT Margin</span>
                          <p className="font-bold font-mono text-textPrimary text-sm mt-0.5">
                            {fundamentals.kpis?.highlights?.patMargin != null ? `${fundamentals.kpis.highlights.patMargin}%` : '-'}
                          </p>
                        </div>
                        <div className="bg-surface border border-border/60 rounded-xl p-2.5">
                          <span className="text-[10px] text-textMuted block">NAV / P/B</span>
                          <p className="font-bold font-mono text-textPrimary text-sm mt-0.5">
                            {fundamentals.kpis?.highlights?.nav != null ? `₹${fundamentals.kpis.highlights.nav}` : '-'}
                            {fundamentals.kpis?.highlights?.pb != null ? ` (${fundamentals.kpis.highlights.pb}x)` : ''}
                          </p>
                        </div>
                        <div className="bg-surface border border-border/60 rounded-xl p-2.5">
                          <span className="text-[10px] text-textMuted block">Market Cap</span>
                          <p className="font-bold font-mono text-textPrimary text-sm mt-0.5 truncate" title={fundamentals.issueDetails?.marketCapUpper}>
                            {fundamentals.issueDetails?.marketCapUpper || '-'}
                          </p>
                        </div>
                      </div>
                    </div>

                    {/* 3. Issue Structure (Fresh vs OFS) & Shareholding */}
                    {(typeof fundamentals.structure?.freshPct === 'number' || fundamentals.shareholding) && (
                      <div className="bg-slate-50/70 dark:bg-white/[0.02] border border-border/80 rounded-2xl p-4 space-y-3">
                        <div className="flex items-center justify-between pb-2 border-b border-border/50">
                          <div className="flex items-center gap-2">
                            <Briefcase className="w-4 h-4 text-primary" />
                            <h3 className="text-xs font-bold uppercase tracking-wider text-textPrimary">
                              Issue Structure & Promoter Skin-in-the-Game
                            </h3>
                          </div>
                          {fundamentals.issueDetails?.saleType && (
                            <span className="text-[11px] font-semibold text-textMuted">{fundamentals.issueDetails.saleType}</span>
                          )}
                        </div>

                        {typeof fundamentals.structure?.freshPct === 'number' && (
                          <div className="space-y-1.5">
                            <div className="flex justify-between text-xs font-semibold">
                              <span className="text-emerald-600 dark:text-emerald-400">
                                Fresh Issue: {fundamentals.structure.freshPct.toFixed(1)}%
                                {fundamentals.structure.freshCr ? ` (₹${fundamentals.structure.freshCr} Cr)` : ''}
                              </span>
                              <span className="text-amber-600 dark:text-amber-400">
                                OFS: {(fundamentals.structure.ofsPct ?? Math.max(0, 100 - fundamentals.structure.freshPct)).toFixed(1)}%
                                {fundamentals.structure.ofsCr ? ` (₹${fundamentals.structure.ofsCr} Cr)` : ''}
                              </span>
                            </div>
                            <div className="h-2.5 w-full rounded-full overflow-hidden bg-amber-500/30 flex">
                              <div
                                className="bg-emerald-500 h-full transition-all"
                                style={{ width: `${Math.min(100, Math.max(0, fundamentals.structure.freshPct))}%` }}
                              />
                            </div>
                          </div>
                        )}

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs pt-1">
                          {fundamentals.shareholding && (
                            <div className="bg-surface border border-border/60 rounded-xl p-2.5">
                              <span className="text-[10px] text-textMuted block">Promoter Holding (Pre → Post IPO)</span>
                              <p className="font-bold font-mono text-textPrimary text-sm mt-0.5">
                                {fundamentals.shareholding.promoterPre} → {fundamentals.shareholding.promoterPost}
                              </p>
                            </div>
                          )}
                          {fundamentals.about?.promoters && (
                            <div className="bg-surface border border-border/60 rounded-xl p-2.5">
                              <span className="text-[10px] text-textMuted block">Promoters</span>
                              <p className="font-medium text-textPrimary text-xs mt-0.5 line-clamp-2" title={fundamentals.about.promoters}>
                                {fundamentals.about.promoters}
                              </p>
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {/* 4. Company Financials (Restated, ₹ Cr) */}
                    {fundamentals.financials?.rows?.length > 0 && (
                      <div className="bg-slate-50/70 dark:bg-white/[0.02] border border-border/80 rounded-2xl p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-border/50">
                          <div className="flex items-center gap-2">
                            <BarChart3 className="w-4 h-4 text-primary" />
                            <h3 className="text-xs font-bold uppercase tracking-wider text-textPrimary">
                              Restated Financials (₹ Crore)
                            </h3>
                          </div>
                          {fundamentals.financials.fullYearGrowth?.[0] && (
                            <div className="flex items-center gap-2 text-[11px] font-semibold">
                              {fundamentals.financials.fullYearGrowth[0].revenueGrowthPct != null && (
                                <span className={clsx(
                                  "px-2 py-0.5 rounded-full border",
                                  fundamentals.financials.fullYearGrowth[0].revenueGrowthPct >= 0
                                    ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20"
                                    : "bg-red-500/10 text-red-500 border-red-500/20"
                                )}>
                                  Rev {fundamentals.financials.fullYearGrowth[0].revenueGrowthPct >= 0 ? '+' : ''}
                                  {fundamentals.financials.fullYearGrowth[0].revenueGrowthPct.toFixed(1)}% YoY
                                </span>
                              )}
                              {fundamentals.financials.fullYearGrowth[0].patGrowthPct != null && (
                                <span className={clsx(
                                  "px-2 py-0.5 rounded-full border",
                                  fundamentals.financials.fullYearGrowth[0].patGrowthPct >= 0
                                    ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20"
                                    : "bg-red-500/10 text-red-500 border-red-500/20"
                                )}>
                                  PAT {fundamentals.financials.fullYearGrowth[0].patGrowthPct >= 0 ? '+' : ''}
                                  {fundamentals.financials.fullYearGrowth[0].patGrowthPct.toFixed(1)}% YoY
                                </span>
                              )}
                            </div>
                          )}
                        </div>

                        <div className="overflow-x-auto -mx-1 sm:mx-0">
                          <table className="w-full text-left text-xs whitespace-nowrap">
                            <thead>
                              <tr className="border-b border-border/60 text-[10px] uppercase tracking-wider text-textMuted font-semibold">
                                <th className="pb-2 pl-2">Metric (₹ Cr)</th>
                                {fundamentals.financials.periods.map((p, idx) => (
                                  <th key={idx} className="pb-2 px-2 text-right">{p}</th>
                                ))}
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-border/40 font-mono">
                              {fundamentals.financials.rows.map((row, rIdx) => (
                                <tr key={rIdx} className="hover:bg-slate-100/60 dark:hover:bg-white/[0.02]">
                                  <td className="py-2 pl-2 font-sans font-semibold text-textPrimary">{row.metric}</td>
                                  {row.values.map((val, cIdx) => (
                                    <td key={cIdx} className="py-2 px-2 text-right text-textSecondary font-medium">
                                      {val || '-'}
                                    </td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}

                    {/* 5. Objects of the Issue */}
                    {fundamentals.objectsOfIssue?.length > 0 && (
                      <div className="bg-slate-50/70 dark:bg-white/[0.02] border border-border/80 rounded-2xl p-4 space-y-3">
                        <div className="flex items-center gap-2 pb-2 border-b border-border/50">
                          <Target className="w-4 h-4 text-primary" />
                          <h3 className="text-xs font-bold uppercase tracking-wider text-textPrimary">
                            Where Will the IPO Money Go? (Objects of Issue)
                          </h3>
                        </div>
                        <div className="space-y-2.5">
                          {fundamentals.objectsOfIssue.map((obj, oIdx) => (
                            <div key={oIdx} className="space-y-1 text-xs">
                              <div className="flex items-start justify-between gap-2">
                                <span className="text-textPrimary font-medium">{obj.object}</span>
                                <span className="font-mono font-bold text-textPrimary flex-shrink-0">
                                  {obj.amountCr != null ? `₹${obj.amountCr} Cr` : 'Allocated'}
                                  {obj.sharePct != null ? ` (${obj.sharePct}%)` : ''}
                                </span>
                              </div>
                              {obj.sharePct != null && (
                                <div className="h-1.5 w-full bg-slate-200 dark:bg-white/10 rounded-full overflow-hidden">
                                  <div
                                    className={clsx(
                                      "h-full rounded-full",
                                      /repay|prepay|loan|debt|borrowing/i.test(obj.object) ? "bg-amber-500" : "bg-primary"
                                    )}
                                    style={{ width: `${Math.min(100, obj.sharePct)}%` }}
                                  />
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* 6. Broker Recommendations & Business Snapshot */}
                    {(fundamentals.about?.summary?.length > 0 || fundamentals.about?.strengths?.length > 0 || fundamentals.recommendations) && (
                      <div className="bg-slate-50/70 dark:bg-white/[0.02] border border-border/80 rounded-2xl p-4 space-y-3 text-xs">
                        <div className="flex items-center gap-2 pb-2 border-b border-border/50">
                          <Info className="w-4 h-4 text-primary" />
                          <h3 className="text-xs font-bold uppercase tracking-wider text-textPrimary">
                            Business Snapshot & Competitive Strengths
                          </h3>
                        </div>

                        {fundamentals.about?.summary?.map((p, idx) => (
                          <p key={idx} className="text-textSecondary leading-relaxed">{p}</p>
                        ))}

                        {fundamentals.about?.strengths?.length > 0 && (
                          <div className="pt-1">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-textMuted block mb-1.5">
                              Core Strengths
                            </span>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                              {fundamentals.about.strengths.map((s, idx) => (
                                <div key={idx} className="flex items-start gap-1.5 text-textPrimary bg-surface border border-border/50 rounded-lg px-2.5 py-1.5">
                                  <Check className="w-3.5 h-3.5 text-emerald-500 mt-0.5 flex-shrink-0" />
                                  <span>{s}</span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {fundamentals.recommendations?.brokers && (
                          <div className="pt-2 border-t border-border/50">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-textMuted block mb-1.5">
                              Broker / Analyst Review Tally
                            </span>
                            <div className="grid grid-cols-4 gap-2 text-center font-mono">
                              <div className="bg-emerald-500/10 border border-emerald-500/20 rounded-xl p-2">
                                <span className="text-[10px] text-emerald-600 dark:text-emerald-400 font-sans block">Subscribe</span>
                                <span className="text-sm font-bold text-textPrimary">{fundamentals.recommendations.brokers.subscribe}</span>
                              </div>
                              <div className="bg-blue-500/10 border border-blue-500/20 rounded-xl p-2">
                                <span className="text-[10px] text-blue-600 dark:text-blue-400 font-sans block">May Apply</span>
                                <span className="text-sm font-bold text-textPrimary">{fundamentals.recommendations.brokers.mayApply}</span>
                              </div>
                              <div className="bg-slate-500/10 border border-border rounded-xl p-2">
                                <span className="text-[10px] text-textMuted font-sans block">Neutral</span>
                                <span className="text-sm font-bold text-textPrimary">{fundamentals.recommendations.brokers.neutral}</span>
                              </div>
                              <div className="bg-red-500/10 border border-red-500/20 rounded-xl p-2">
                                <span className="text-[10px] text-red-500 font-sans block">Avoid</span>
                                <span className="text-sm font-bold text-textPrimary">{fundamentals.recommendations.brokers.avoid}</span>
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            {/* ── TAB 3: PEERS, QUOTA RESERVATIONS & REGISTRAR ── */}
            {activeTab === 'peers' && (
              <div className="space-y-5">
                {detailsLoading && !fundamentals ? (
                  <div className="space-y-4 animate-pulse">
                    <div className="h-36 bg-slate-200 dark:bg-white/5 rounded-2xl" />
                    <div className="h-44 bg-slate-200 dark:bg-white/5 rounded-2xl" />
                  </div>
                ) : !fundamentals ? (
                  <div className="bg-slate-50 dark:bg-white/[0.02] border border-border rounded-2xl p-8 text-center">
                    <Building2 className="w-8 h-8 text-textMuted mx-auto mb-2 opacity-50" />
                    <p className="text-sm font-semibold text-textPrimary">Peer & Quota Data Unavailable</p>
                  </div>
                ) : (
                  <>
                    {/* 1. Recently Listed Sector Peers */}
                    {fundamentals.peers?.length > 0 && (
                      <div className="bg-slate-50/70 dark:bg-white/[0.02] border border-border/80 rounded-2xl p-4 space-y-3">
                        <div className="flex items-center gap-2 pb-2 border-b border-border/50">
                          <Award className="w-4 h-4 text-primary" />
                          <h3 className="text-xs font-bold uppercase tracking-wider text-textPrimary">
                            Recently Listed Sector Peers (Listing Track Record)
                          </h3>
                        </div>
                        <div className="overflow-x-auto -mx-1 sm:mx-0">
                          <table className="w-full text-left text-xs whitespace-nowrap">
                            <thead>
                              <tr className="border-b border-border/60 text-[10px] uppercase tracking-wider text-textMuted font-semibold">
                                <th className="pb-2 pl-2">Company</th>
                                <th className="pb-2 text-right">Size</th>
                                <th className="pb-2 text-right">Price</th>
                                <th className="pb-2 text-right">P/E</th>
                                <th className="pb-2 text-right">Listing Gain</th>
                                <th className="pb-2 pr-2 text-right">Current LTP</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-border/40 font-mono">
                              {fundamentals.peers.map((peer, pIdx) => {
                                const isPos = String(peer.listingGainPct || '').includes('+') || parseFloat(peer.listingGainPct) > 0;
                                return (
                                  <tr key={pIdx} className="hover:bg-slate-100/60 dark:hover:bg-white/[0.02]">
                                    <td className="py-2 pl-2 font-sans font-semibold text-textPrimary max-w-[180px] truncate" title={peer.company}>
                                      {peer.company}
                                    </td>
                                    <td className="py-2 text-right text-textMuted">{peer.issueSize}</td>
                                    <td className="py-2 text-right text-textPrimary">{peer.issuePrice}</td>
                                    <td className="py-2 text-right text-textMuted">{peer.peRatio}</td>
                                    <td className={clsx(
                                      "py-2 text-right font-bold",
                                      isPos ? "text-emerald-600 dark:text-emerald-400" : "text-red-500"
                                    )}>
                                      {peer.listingGainPct}
                                    </td>
                                    <td className="py-2 pr-2 text-right font-bold text-textPrimary">{peer.ltp}</td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}

                    {/* 2. Investor Category Reservations */}
                    {fundamentals.reservations?.length > 0 && (
                      <div className="bg-slate-50/70 dark:bg-white/[0.02] border border-border/80 rounded-2xl p-4 space-y-3">
                        <div className="flex items-center justify-between pb-2 border-b border-border/50">
                          <div className="flex items-center gap-2">
                            <PieChart className="w-4 h-4 text-primary" />
                            <h3 className="text-xs font-bold uppercase tracking-wider text-textPrimary">
                              Issue Quota Reservation Breakdown
                            </h3>
                          </div>
                          {fundamentals.totalApplications && (
                            <span className="text-[11px] font-mono font-bold text-primary">
                              {fundamentals.totalApplications} Live Apps
                            </span>
                          )}
                        </div>
                        <div className="overflow-x-auto -mx-1 sm:mx-0">
                          <table className="w-full text-left text-xs whitespace-nowrap">
                            <thead>
                              <tr className="border-b border-border/60 text-[10px] uppercase tracking-wider text-textMuted font-semibold">
                                <th className="pb-2 pl-2">Investor Category</th>
                                <th className="pb-2 text-right">Shares Offered</th>
                                <th className="pb-2 text-right">% Net Issue</th>
                                <th className="pb-2 pr-2 text-right">% Total</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-border/40 font-mono">
                              {fundamentals.reservations.map((resRow, rIdx) => (
                                <tr key={rIdx} className="hover:bg-slate-100/60 dark:hover:bg-white/[0.02]">
                                  <td className="py-2 pl-2 font-sans font-semibold text-textPrimary">{resRow.category}</td>
                                  <td className="py-2 text-right text-textSecondary">{resRow.shares}</td>
                                  <td className="py-2 text-right text-textMuted">{resRow.netIssuePct}</td>
                                  <td className="py-2 pr-2 text-right font-semibold text-textPrimary">{resRow.totalIssuePct}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}

                    {/* 3. Registrar, Market Maker & Lead Manager */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                      {fundamentals.registrar && (
                        <div className="bg-slate-50/70 dark:bg-white/[0.02] border border-border/80 rounded-2xl p-4 space-y-2">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-textMuted block">
                            Official IPO Registrar
                          </span>
                          <p className="font-bold text-sm text-textPrimary">{fundamentals.registrar.name || 'Assigned Registrar'}</p>
                          {fundamentals.registrar.email && (
                            <p className="text-textMuted font-mono text-[11px]">{fundamentals.registrar.email}</p>
                          )}
                          {fundamentals.registrar.website && (
                            <a
                              href={fundamentals.registrar.website}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-primary/10 text-primary font-semibold hover:bg-primary/20 transition-colors"
                            >
                              Open Registrar Allotment Portal <ExternalLink className="w-3.5 h-3.5" />
                            </a>
                          )}
                        </div>
                      )}

                      {(fundamentals.leadManagers?.length > 0 || fundamentals.issueDetails?.marketMaker) && (
                        <div className="bg-slate-50/70 dark:bg-white/[0.02] border border-border/80 rounded-2xl p-4 space-y-2">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-textMuted block">
                            Book Running Lead Manager(s) & Market Maker
                          </span>
                          {fundamentals.leadManagers?.length > 0 && (
                            <div>
                              <span className="text-[10px] text-textMuted block">Lead Manager(s)</span>
                              <p className="font-bold text-textPrimary">{fundamentals.leadManagers.join(', ')}</p>
                            </div>
                          )}
                          {fundamentals.issueDetails?.marketMaker && (
                            <div>
                              <span className="text-[10px] text-textMuted block">Market Maker</span>
                              <p className="font-medium text-textPrimary">{fundamentals.issueDetails.marketMaker}</p>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </>
                )}
              </div>
            )}

            {activeTab === 'ai' && (
              <IpoAiAnalysisPanel
                ipo={{
                  ...ipo,
                  chittorgarh_id: fundamentals?.chittorgarhId || ipo?.chittorgarh_id,
                }}
                cachedReport={aiReportsCache[`${ipo?.company_name}:balanced`] || null}
                onReportCached={(obj, data) => {
                  setAiReportsCache(prev => ({ ...prev, [`${ipo?.company_name}:${obj}`]: data }));
                }}
              />
            )}
          </div>

          {/* Sticky Action Footer */}
          <div className="p-4 sm:p-5 bg-slate-50 dark:bg-black/30 border-t border-border flex flex-col sm:flex-row items-center justify-between gap-3 flex-shrink-0">
            <button
              onClick={handleCopySummary}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-border hover:bg-slate-100 dark:hover:bg-white/10 text-xs font-semibold text-textPrimary transition-colors shadow-sm"
            >
              {copied ? <Check className="w-4 h-4 text-emerald-500" /> : <Copy className="w-4 h-4" />}
              {copied ? 'Copied Details' : 'Copy Summary'}
            </button>

            <div className="flex items-center gap-2.5 w-full sm:w-auto">
              {activeTab !== 'ai' && (
                <button
                  type="button"
                  onClick={() => setActiveTab('ai')}
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 text-amber-700 dark:text-amber-300 border border-amber-500/30 text-xs font-bold transition-all"
                >
                  <Sparkles className="w-4 h-4" />
                  AI Verdict
                </button>
              )}

              <Link
                to={`/ipo-check?search=${encodeURIComponent(ipo.company_name)}`}
                onClick={onClose}
                className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-primary hover:bg-primary/90 text-white text-xs font-semibold shadow-md shadow-primary/20 transition-all"
              >
                <ShieldCheck className="w-4 h-4" />
                Check Allotment
              </Link>

              <button
                onClick={onClose}
                className="px-4 py-2.5 rounded-xl border border-border/80 hover:bg-slate-200/50 dark:hover:bg-white/5 text-xs font-medium text-textMuted transition-colors"
              >
                Close
              </button>
            </div>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );

  if (typeof document === 'undefined') return null;
  return createPortal(modalElement, document.body);
}
