import { useState, useMemo, useEffect, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { RefreshCw, Search, Download, Bell, AlertCircle, FileText, ExternalLink, Star, Filter, X, ChevronDown, Info } from 'lucide-react'
import clsx from 'clsx'
import { apiClient } from '../../services/apiClient'
import { exportToXLSX } from '../../utils/csvParser'
import { getCategoryColor } from '../../utils/formatters'
import { useWatchlist } from '../../contexts/WatchlistContext'
import { getAnnouncementsFromDB } from '../../services/announcementService'
import AiAnalyzeButton from '../Common/AiAnalyzeButton'
import AiAnalysisPanel from '../Common/AiAnalysisPanel'
import ScriptSearchInput from '../Common/ScriptSearchInput'
import PageTransition from '../Common/PageTransition'
import Loader from '../Common/Loader'

const getISTDate = (d = new Date()) => new Date(d.getTime() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10)
const today = () => getISTDate()
const toYYYYMMDD  = (d) => d.replace(/-/g, '')
const PAGE_SIZE   = 50

function dateNDaysAgo(n) {
  const d = new Date(); d.setDate(d.getDate() - n); return getISTDate(d)
}

const QUICK_RANGES = [
  { label: 'Today',    from: today,               to: today },
  { label: '3 Days',   from: () => dateNDaysAgo(2), to: today },
  { label: '1 Week',   from: () => dateNDaysAgo(6), to: today },
  { label: '2 Weeks',  from: () => dateNDaysAgo(13), to: today },
]

// Known BSE announcement categories (shown before results load)
const KNOWN_CATEGORIES = [
  'Board Meeting',
  'Result',
  'AGM/EGM',
  'Insider Trading',
  'Corp. Action',
  'New Listing',
  'Company Update',
  'Analysts/Institutional Investor Meet',
  'Outcome of Board Meeting',
  'Rights Issue',
  'Buyback',
  'Open Offer',
  'Delisting',
  'Dividend',
  'Bonus',
  'Stock Split',
  'Credit Rating',
  'Press Release',
  'Newspaper Publication',
  'Agreements/MOU',
  'Acquisition',
  'Scheme of Arrangement',
  'Change in Management',
  'Change in Director',
  'Financial Results',
  'Others',
]


function StatCard({ label, value, sub, color = 'text-slate-900 dark:text-zinc-100', icon: Icon, iconColor }) {
  return (
    <div className="bg-white dark:bg-[#121217] border border-slate-200 dark:border-zinc-800 rounded-2xl p-4 sm:p-5 shadow-sm flex items-center gap-3.5 transition-colors hover:border-slate-300 dark:hover:border-zinc-700">
      {Icon && (
        <div className={clsx('w-11 h-11 rounded-xl flex items-center justify-center flex-shrink-0 border border-slate-200/70 dark:border-zinc-800', iconColor || 'bg-primary/10 text-primary')}>
          <Icon className="w-5 h-5" />
        </div>
      )}
      <div className="min-w-0">
        <p className="text-[11px] font-semibold tracking-wider text-slate-500 dark:text-zinc-400 uppercase mb-0.5 truncate">{label}</p>
        <p className={clsx('text-xl sm:text-2xl font-bold font-mono tabular-nums tracking-tight', color)}>{value}</p>
        {sub && <p className="text-[11px] font-medium text-slate-400 dark:text-zinc-500 mt-0.5 truncate">{sub}</p>}
      </div>
    </div>
  )
}

export default function AllAnnouncementsPage() {
  const navigate = useNavigate()
  const { watchlist } = useWatchlist()
  const [fromDate,   setFromDate]   = useState(today())
  const [toDate,     setToDate]     = useState(today())
  const [catFilter,  setCatFilter]  = useState('')
  const [codeFilter, setCodeFilter] = useState('')
  const [codeLabel,  setCodeLabel]  = useState('')
  const [search,     setSearch]     = useState('')
  const [exchange,   setExchange]   = useState('BOTH') // 'BSE', 'NSE', 'BOTH'
  const [loading,      setLoading]      = useState(false)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [error,        setError]        = useState(null)
  const [result,       setResult]       = useState(null)
  const [page,         setPage]         = useState(1)
  const [onlyWatchlist, setOnlyWatchlist] = useState(false)
  const [showAllCategories, setShowAllCategories] = useState(false)
  // Per-card AI analysis results: Map<announcementId, { analysis, generatedAt, cached }>
  const [aiAnalysisMap, setAiAnalysisMap] = useState(new Map())

  const setCardAnalysis = useCallback((id, data) => {
    setAiAnalysisMap(prev => new Map(prev).set(String(id), data))
  }, [])

  const watchlistCodes = useMemo(() => {
    const set = new Set()
    watchlist.forEach((s) => {
      const bse = (s.bseCode || s.ltdCode || s.scripCode || s.scriptCode || s.code || '').toString().trim()
      if (bse) set.add(bse)
      const nse = (s.nseSymbol || s.symbol || s.shortName || '').toString().trim().toUpperCase()
      if (nse) set.add(nse)
    })
    return set
  }, [watchlist])

  const isItemInWatchlist = useCallback((a) => {
    if (!a) return false
    const bse = a.bseCode ? String(a.bseCode).trim() : ''
    const scriptCode = a.scriptCode ? String(a.scriptCode).trim() : ''
    const nse = a.nseSymbol ? String(a.nseSymbol).trim().toUpperCase() : ''
    return (
      (bse && watchlistCodes.has(bse)) ||
      (scriptCode && (watchlistCodes.has(scriptCode) || watchlistCodes.has(scriptCode.toUpperCase()))) ||
      (nse && watchlistCodes.has(nse))
    )
  }, [watchlistCodes])

  function applyQuickRange(r) {
    setFromDate(r.from()); setToDate(r.to()); setResult(null); setError(null)
  }

  async function fetchAnnouncements(isManualRefresh = false) {
    if (!fromDate || !toDate) { setError('Select valid From and To dates.'); return }
    if (fromDate > toDate)    { setError('From date must not be after To date.'); return }

    if (result && result.announcements && result.announcements.length > 0) {
      setIsRefreshing(true)
    } else {
      setLoading(true)
    }
    setError(null)
    if (!isManualRefresh) {
      setPage(1)
    }

    try {
      if (fromDate === today() && toDate === today()) {
        // Read directly from MongoDB Atlas cache for sub-200ms load
        const data = await getAnnouncementsFromDB({ limitCount: 5000, refresh: isManualRefresh })
        setResult({
          from: fromDate,
          to: toDate,
          total: data.length,
          rawTotal: data.length,
          announcements: data
        })
      } else {
        // Query BSE date range archive
        const params = new URLSearchParams({ from: toYYYYMMDD(fromDate), to: toYYYYMMDD(toDate) })
        const data = await apiClient(`/api/bse/announcements?${params}`)
        setResult(data)
      }
    } catch (e) { 
      setError(e.message) 
    } finally { 
      setLoading(false)
      setIsRefreshing(false)
    }
  }

  // Fetch automatically on mount
  useEffect(() => {
    fetchAnnouncements(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const rawList = result?.announcements ?? []

  const allItems = useMemo(() => {
    return rawList.map((a) => {
      const isNseDoc = a.exchange === 'NSE' || a.source === 'NSE' || Boolean(a.nseSymbol && !a.bseCode && !/^\d{5,6}$/.test(String(a.scriptCode || '')))
      const isBseDoc = a.exchange === 'BSE' || a.source === 'BSE' || Boolean(a.bseCode) || /^\d{5,6}$/.test(String(a.scriptCode || ''))
      
      const bse = a.bseCode || (isBseDoc ? String(a.scriptCode || '').trim() : '')
      const nse = a.nseSymbol || (isNseDoc ? String(a.scriptCode || '').trim().toUpperCase() : '')
      const code = a.scriptCode || bse || nse || ''
      const exchangeType = isNseDoc ? 'NSE' : (isBseDoc ? 'BSE' : (a.exchange || 'BSE'))

      return {
        ...a,
        exchange: exchangeType,
        bseCode: bse,
        nseSymbol: nse,
        scriptCode: code,
      }
    })
  }, [rawList])

  // Unique categories — scoped to current company if one is selected
  const categoryOptions = useMemo(() => {
    const source = codeFilter
      ? allItems.filter((a) => a.bseCode === codeFilter || a.scriptCode === codeFilter || a.nseSymbol === codeFilter)
      : allItems
    const counts = {}
    for (const a of source) {
      const raw = (a.category || 'Other').trim()
      const base = raw.includes(' / ') ? raw.split(' / ')[0].trim() : raw
      counts[base] = (counts[base] || 0) + 1
    }
    return Object.entries(counts).sort((a, b) => b[1] - a[1])
  }, [allItems, codeFilter])

  const filtered = useMemo(() => {
    let list = allItems
    
    // Date filtering (calibrated to exact Indian Standard Time day boundaries)
    if (fromDate && toDate) {
      const fromTs = new Date(`${fromDate}T00:00:00+05:30`).getTime()
      const toTs   = new Date(`${toDate}T23:59:59.999+05:30`).getTime()
      list = list.filter((a) => {
        if (!a.announcementDate) return true;
        const d = new Date(a.announcementDate).getTime();
        return !isNaN(d) ? (d >= fromTs && d <= toTs) : true;
      })
    }

    // codeFilter: Server cannot filter by company server-side, must do it here
    if (codeFilter)    list = list.filter((a) => a.bseCode === codeFilter || a.scriptCode === codeFilter || a.nseSymbol === codeFilter)
    if (onlyWatchlist) list = list.filter(isItemInWatchlist)
    if (catFilter) {
      const target = catFilter.toLowerCase().trim()
      list = list.filter((a) => {
        const rawCat = (a.category || '').toLowerCase().trim()
        const baseCat = rawCat.includes(' / ') ? rawCat.split(' / ')[0].trim() : rawCat
        const sub = (a.subCategory || '').toLowerCase().trim()

        if (target === 'result' || target === 'financial results' || target === 'results') {
          return baseCat === 'result' || baseCat === 'financial results' || rawCat.includes('result') || sub.includes('result')
        }
        if (target === 'board meeting' || target === 'board meetings') {
          return baseCat === 'board meeting' || rawCat.includes('board meeting')
        }
        if (target === 'insider trading') {
          return baseCat === 'insider trading' || rawCat.includes('insider trading')
        }
        if (target === 'dividend') {
          return baseCat === 'dividend' || rawCat.includes('dividend') || sub.includes('dividend')
        }
        return baseCat === target || rawCat === target || rawCat.includes(target) || sub.includes(target)
      })
    }
    
    // Exchange filtering
    if (exchange === 'BSE') {
      list = list.filter(a => a.exchange === 'BSE' || a.bseCode || a.source === 'BSE' || (!a.nseSymbol && /^\d+$/.test(String(a.scriptCode || ''))))
    } else if (exchange === 'NSE') {
      list = list.filter(a => a.exchange === 'NSE' || a.source === 'NSE' || (a.nseSymbol && a.exchange !== 'BSE'))
    }
    
    if (search) {
      const q = search.toLowerCase().trim()
      list = list.filter((a) =>
        a.scriptName?.toLowerCase().includes(q) ||
        (a.bseCode && a.bseCode.toLowerCase().includes(q)) ||
        (a.scriptCode && a.scriptCode.toLowerCase().includes(q)) ||
        (a.nseSymbol && a.nseSymbol.toLowerCase().includes(q)) ||
        a.subject?.toLowerCase().includes(q) ||
        a.description?.toLowerCase().includes(q) ||
        a.category?.toLowerCase().includes(q) ||
        a.subCategory?.toLowerCase().includes(q)
      )
    }
    return list
  }, [allItems, codeFilter, catFilter, search, onlyWatchlist, isItemInWatchlist, exchange])

  // Stats scoped to codeFilter context: if a company is selected, scope watchlist/critical to that
  const baseList         = codeFilter ? allItems.filter((a) => a.bseCode === codeFilter || a.scriptCode === codeFilter || a.nseSymbol === codeFilter) : allItems
  const paginated        = filtered.slice(0, page * PAGE_SIZE)
  const hasMore          = paginated.length < filtered.length
  const watchlistMatched = baseList.filter(isItemInWatchlist).length
  const criticalCount    = baseList.filter((a) => a.critical).length
  const activeFilters    = [catFilter, codeFilter, search, onlyWatchlist].filter(Boolean).length
  const companyFiltered  = codeFilter && result  // true when showing a specific company's data

  return (
    <PageTransition className="space-y-5 pb-12">
      {/* ── Executive Header Card ── */}
      <div className="bg-white dark:bg-[#121217] border border-slate-200 dark:border-zinc-800 rounded-2xl p-5 sm:p-6 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-primary/10 border border-primary/25 flex items-center justify-center shrink-0">
            <Bell className="w-5 h-5 text-primary" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-display font-bold text-slate-900 dark:text-zinc-100 tracking-tight">
              All Market Announcements
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-zinc-400 mt-0.5">
              Browse live &amp; historical corporate filings across every listed company on BSE &amp; NSE
            </p>
          </div>
        </div>
        {result && (
          <button
            onClick={() => exportToXLSX(filtered, `bse_announcements_${toYYYYMMDD(fromDate)}_${toYYYYMMDD(toDate)}.xlsx`)}
            disabled={!filtered.length}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 border border-slate-200 dark:border-zinc-800 bg-slate-50 hover:bg-slate-100 dark:bg-[#09090B] dark:hover:bg-zinc-800 text-xs sm:text-sm font-medium text-slate-700 dark:text-zinc-200 hover:text-emerald-700 dark:hover:text-emerald-400 hover:border-emerald-300 dark:hover:border-emerald-500/40 disabled:opacity-45 rounded-xl transition shrink-0"
          >
            <Download className="w-4 h-4" />
            <span>Export Excel</span>
          </button>
        )}
      </div>

      {/* ── Filters Card ── */}
      <div className="bg-white dark:bg-[#121217] border border-slate-200 dark:border-zinc-800 rounded-2xl p-4 sm:p-5 space-y-4 shadow-sm">
        {/* Quick range pills — scrollable on mobile */}
        <div className="flex items-center gap-2 overflow-x-auto scrollbar-hide pb-0.5">
          {QUICK_RANGES.map((r) => {
            const active = fromDate === r.from() && toDate === r.to()
            return (
              <button
                key={r.label}
                type="button"
                onClick={() => applyQuickRange(r)}
                className={clsx(
                  'shrink-0 text-xs px-3.5 py-1.5 rounded-xl font-semibold transition border',
                  active
                    ? 'bg-primary text-white border-primary shadow-sm'
                    : 'bg-slate-50 dark:bg-[#09090B] border-slate-200 dark:border-zinc-800 text-slate-600 dark:text-zinc-400 hover:border-primary/40 hover:text-slate-900 dark:hover:text-zinc-100'
                )}
              >
                {r.label}
              </button>
            )
          })}
        </div>

        {/* Main filter row */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="block text-[11px] font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wider mb-1.5">From Date</label>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="w-full bg-slate-50 dark:bg-[#09090B] border border-slate-200 dark:border-zinc-800 rounded-xl px-3 py-2 text-sm font-mono text-slate-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-primary/30 cursor-pointer dark:[color-scheme:dark]"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wider mb-1.5">To Date</label>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="w-full bg-slate-50 dark:bg-[#09090B] border border-slate-200 dark:border-zinc-800 rounded-xl px-3 py-2 text-sm font-mono text-slate-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-primary/30 cursor-pointer dark:[color-scheme:dark]"
            />
          </div>
          <div className="col-span-2 sm:col-span-1">
            <label className="block text-[11px] font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wider mb-1.5">Filter by Script</label>
            <ScriptSearchInput
              placeholder="Search company…"
              onSelect={(item) => { setCodeFilter(item ? item.bseCode : ''); setCodeLabel(item ? item.scripName : ''); setResult(null) }}
              onClear={() => { setCodeFilter(''); setCodeLabel(''); setResult(null) }}
            />
          </div>
          <div className="col-span-2 sm:col-span-1">
            <label className="block text-[11px] font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wider mb-1.5">Category</label>
            <div className="relative">
              <select
                value={catFilter}
                onChange={(e) => { setCatFilter(e.target.value); setPage(1) }}
                className="w-full bg-slate-50 dark:bg-[#09090B] border border-slate-200 dark:border-zinc-800 rounded-xl px-3 py-2 text-sm text-slate-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-primary/30 appearance-none pr-8 cursor-pointer"
              >
                <option value="">All Categories</option>
                {result && categoryOptions.length > 0
                  ? categoryOptions.map(([cat, cnt]) => (
                      <option key={cat} value={cat}>{cat} ({cnt.toLocaleString()})</option>
                    ))
                  : KNOWN_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>{cat}</option>
                    ))
                }
              </select>
              <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 dark:text-zinc-500 pointer-events-none" />
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3 flex-wrap justify-between pt-1">
          <div className="flex items-center gap-3 flex-wrap w-full lg:w-auto">
            <button
              onClick={() => fetchAnnouncements(true)}
              disabled={loading || isRefreshing}
              className="flex items-center justify-center gap-2 px-5 py-2.5 bg-primary hover:bg-primary/90 disabled:opacity-60 text-white rounded-xl text-sm font-semibold shadow-sm transition w-full sm:w-auto"
            >
              <RefreshCw className={clsx('w-4 h-4', (loading || isRefreshing) && 'animate-spin')} />
              <span>{loading ? 'Fetching…' : isRefreshing ? 'Syncing…' : 'Fetch Announcements'}</span>
            </button>

            {/* Exchange Switch */}
            <div className="flex items-center bg-slate-100 dark:bg-[#09090B] border border-slate-200 dark:border-zinc-800 rounded-xl p-1 h-[40px] w-full sm:w-auto">
              {['BSE', 'NSE', 'BOTH'].map((ex) => (
                <button
                  key={ex}
                  type="button"
                  onClick={() => setExchange(ex)}
                  className={clsx(
                    'flex-1 sm:flex-none px-4 text-xs sm:text-sm font-semibold rounded-lg transition h-full',
                    exchange === ex
                      ? 'bg-white dark:bg-[#121217] text-primary shadow-sm border border-slate-200/80 dark:border-zinc-700'
                      : 'text-slate-500 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100'
                  )}
                >
                  {ex}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {watchlist.length > 0 && result && (
              <button
                onClick={() => { setOnlyWatchlist((v) => !v); setPage(1) }}
                className={clsx(
                  'inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold border transition',
                  onlyWatchlist
                    ? 'bg-amber-50 dark:bg-amber-500/15 border-amber-300 dark:border-amber-500/40 text-amber-700 dark:text-amber-300'
                    : 'bg-slate-50 dark:bg-[#09090B] border-slate-200 dark:border-zinc-800 text-slate-600 dark:text-zinc-300 hover:border-primary/40'
                )}
              >
                <Star className={clsx('w-3.5 h-3.5', onlyWatchlist ? 'fill-amber-500 text-amber-500' : 'text-amber-500')} />
                <span>Watchlist only {onlyWatchlist && `(${watchlistMatched})`}</span>
              </button>
            )}
            {activeFilters > 0 && (
              <button
                onClick={() => { setCatFilter(''); setCodeFilter(''); setCodeLabel(''); setSearch(''); setOnlyWatchlist(false); setPage(1); setResult(null) }}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-600 dark:text-zinc-300 hover:text-rose-600 dark:hover:text-rose-400 border border-slate-200 dark:border-zinc-800 hover:border-rose-300 dark:hover:border-rose-500/40 bg-slate-50 dark:bg-[#09090B] rounded-xl transition"
              >
                <X className="w-3.5 h-3.5" /> Clear ({activeFilters})
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Top subtle syncing shimmer indicator */}
      {isRefreshing && (
        <div className="h-0.5 w-full bg-gradient-to-r from-transparent via-primary to-transparent animate-pulse rounded-full" />
      )}

      {/* ── Error ── */}
      {error && (
        <div className="flex items-center gap-3 px-4 py-3 bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 rounded-2xl text-sm text-rose-700 dark:text-rose-400">
          <AlertCircle className="w-4 h-4 flex-shrink-0" /> {error}
        </div>
      )}

      {/* ── Initial Loading state ── */}
      {loading && !result && <Loader />}

      {/* ── Results ── */}
      {result && (
        <div className="space-y-4">
          {/* Company scope banner — shown when a specific script is selected */}
          {companyFiltered && (
            <div className="flex items-start gap-3 px-4 py-3 bg-blue-50 dark:bg-blue-500/10 border border-blue-200 dark:border-blue-500/25 rounded-2xl text-sm">
              <Info className="w-4 h-4 text-primary flex-shrink-0 mt-0.5" />
              <div>
                <span className="font-semibold text-slate-900 dark:text-zinc-100">{codeLabel}</span>
                <span className="text-slate-600 dark:text-zinc-400 ml-1.5">
                  — {baseList.length > 0
                    ? <><strong className="font-mono text-slate-900 dark:text-zinc-100">{baseList.length}</strong> announcement{baseList.length !== 1 ? 's' : ''} found in the selected period</>
                    : <span className="text-amber-700 dark:text-amber-400 font-medium">No announcements found for this company in the selected period</span>
                  }
                </span>
                <span className="text-slate-400 dark:text-zinc-500 ml-1.5 text-xs">
                  (Fetched across {result.rawTotal?.toLocaleString()} filings)
                </span>
              </div>
            </div>
          )}

          {/* Stats */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <StatCard
              label={companyFiltered ? 'This Company' : 'Total Fetched'}
              value={companyFiltered ? baseList.length.toLocaleString() : (result.rawTotal?.toLocaleString() ?? 0)}
              icon={Bell}
              iconColor="bg-blue-50 dark:bg-blue-500/10 text-blue-600 dark:text-blue-400"
              sub={companyFiltered ? `${result.rawTotal?.toLocaleString()} total fetched` : undefined}
            />
            <StatCard
              label="After Filter"
              value={filtered.length.toLocaleString()}
              icon={Filter}
              iconColor="bg-indigo-50 dark:bg-indigo-500/10 text-indigo-600 dark:text-indigo-400"
              color="text-primary"
            />
            <StatCard
              label="In Watchlist"
              value={watchlistMatched.toLocaleString()}
              icon={Star}
              iconColor="bg-amber-50 dark:bg-amber-500/10 text-amber-500"
              color="text-amber-600 dark:text-amber-400"
            />
            <StatCard
              label="Critical"
              value={criticalCount.toLocaleString()}
              icon={AlertCircle}
              iconColor="bg-rose-50 dark:bg-rose-500/10 text-rose-500"
              color={criticalCount > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-slate-500 dark:text-zinc-400'}
            />
          </div>

          {/* Category chips — scrollable horizontally on mobile */}
          {categoryOptions.length > 0 && baseList.length > 0 && (
            <div className="bg-white dark:bg-[#121217] border border-slate-200 dark:border-zinc-800 rounded-2xl p-3 shadow-sm">
              <div className="flex items-center gap-2 overflow-x-auto sm:flex-wrap scrollbar-hide pb-0.5">
                <button
                  onClick={() => { setCatFilter(''); setPage(1) }}
                  className={clsx(
                    'shrink-0 inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-full border transition font-medium',
                    !catFilter
                      ? 'bg-primary text-white border-primary shadow-sm'
                      : 'bg-slate-50 dark:bg-[#09090B] border-slate-200 dark:border-zinc-800 text-slate-600 dark:text-zinc-400 hover:border-primary/40 hover:text-slate-900 dark:hover:text-zinc-100'
                  )}
                >
                  <span>All</span>
                  <span className={clsx('font-mono text-[10px]', !catFilter ? 'text-white/80' : 'text-slate-400 dark:text-zinc-500')}>
                    {(companyFiltered ? baseList : allItems).length.toLocaleString()}
                  </span>
                </button>
                {(showAllCategories ? categoryOptions : categoryOptions.slice(0, 16)).map(([cat, cnt]) => {
                  const isActive = catFilter === cat || (catFilter.toLowerCase() === 'result' && cat.toLowerCase().includes('result'))
                  return (
                    <button
                      key={cat}
                      onClick={() => { setCatFilter(c => c === cat ? '' : cat); setPage(1) }}
                      className={clsx(
                        'shrink-0 inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-full border transition font-medium',
                        isActive
                          ? 'bg-primary text-white border-primary shadow-sm'
                          : 'bg-slate-50 dark:bg-[#09090B] border-slate-200 dark:border-zinc-800 text-slate-600 dark:text-zinc-400 hover:border-primary/40 hover:text-slate-900 dark:hover:text-zinc-100'
                      )}
                    >
                      <span>{cat}</span>
                      <span className={clsx('font-mono text-[10px]', isActive ? 'text-white/80' : 'text-slate-400 dark:text-zinc-500')}>
                        {cnt.toLocaleString()}
                      </span>
                    </button>
                  )
                })}
                {categoryOptions.length > 16 && (
                  <button
                    onClick={() => setShowAllCategories(v => !v)}
                    className="shrink-0 inline-flex items-center gap-1 text-xs px-3 py-1.5 rounded-full border border-dashed border-primary/40 text-primary hover:bg-primary/10 transition font-semibold"
                  >
                    {showAllCategories ? 'Show Less' : `+${categoryOptions.length - 16} More`}
                  </button>
                )}
              </div>
            </div>
          )}

          {/* In-results search */}
          {(companyFiltered ? baseList.length > 0 : true) && (
            <div className="relative">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 dark:text-zinc-500 pointer-events-none" />
              <input
                value={search}
                onChange={(e) => { setSearch(e.target.value); setPage(1) }}
                placeholder={companyFiltered ? `Search within ${codeLabel} announcements…` : 'Search within fetched filings — company name, BSE code, subject…'}
                className="w-full pl-10 pr-9 py-2.5 bg-white dark:bg-[#121217] border border-slate-200 dark:border-zinc-800 rounded-xl text-sm text-slate-900 dark:text-zinc-100 placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-primary/30 shadow-sm"
              />
              {search && (
                <button
                  onClick={() => { setSearch(''); setPage(1) }}
                  className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 dark:hover:text-zinc-200 transition"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          )}

          {/* Active filter summary line */}
          {activeFilters > 0 && filtered.length > 0 && (
            <p className="text-xs text-slate-500 dark:text-zinc-400 px-1">
              Showing <strong className="font-mono text-slate-900 dark:text-zinc-100">{filtered.length.toLocaleString()}</strong>
              {!companyFiltered && <span> of <strong className="font-mono text-slate-900 dark:text-zinc-100">{allItems.length.toLocaleString()}</strong></span>} announcements
              {catFilter && <span className="ml-1.5">· Category: <span className="text-primary font-medium">{catFilter}</span></span>}
              {onlyWatchlist && <span className="ml-1.5">· <span className="text-amber-600 dark:text-amber-400 font-medium">Watchlist only</span></span>}
            </p>
          )}

          {/* Cards */}
          {filtered.length === 0 ? (
            <div className="bg-white dark:bg-[#121217] border border-slate-200 dark:border-zinc-800 rounded-2xl flex flex-col items-center justify-center py-16 px-4 text-center">
              <Bell className="w-10 h-10 text-slate-300 dark:text-zinc-600 mb-3" />
              {companyFiltered && baseList.length === 0 ? (
                <>
                  <p className="text-slate-900 dark:text-zinc-100 text-sm font-semibold mb-1">
                    No announcements for {codeLabel}
                  </p>
                  <p className="text-slate-500 dark:text-zinc-400 text-xs max-w-xs">
                    <strong>{codeLabel}</strong> (BSE: {codeFilter}) did not file any announcements on BSE
                    during {fromDate} to {toDate}.
                  </p>
                  <p className="text-slate-400 dark:text-zinc-500 text-xs mt-2">
                    Try a wider date range or check the exchange website directly.
                  </p>
                </>
              ) : (
                <>
                  <p className="text-slate-600 dark:text-zinc-300 text-sm font-medium">No announcements match your current filters</p>
                  <button
                    onClick={() => { setCatFilter(''); setSearch(''); setOnlyWatchlist(false); setExchange('BOTH'); setCodeFilter(''); setCodeLabel('') }}
                    className="mt-3 text-xs font-semibold text-primary hover:underline"
                  >
                    Clear all filters
                  </button>
                </>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              {paginated.map((a) => {
                const inWatchlist = isItemInWatchlist(a)
                const displayCode = a.bseCode || (a.exchange === 'BSE' ? a.scriptCode : (/^\d+$/.test(a.scriptCode) ? a.scriptCode : ''))
                return (
                  <div
                    key={a.id || `${a.bseCode || a.scriptCode || a.nseSymbol}-${a.announcementDate}`}
                    className={clsx(
                      'group bg-white dark:bg-[#121217] border rounded-2xl p-4 sm:p-5 flex gap-3.5 hover:border-primary/40 transition-all shadow-sm',
                      a.critical
                        ? 'border-rose-300 dark:border-rose-500/35 ring-1 ring-rose-500/10'
                        : inWatchlist
                        ? 'border-amber-300 dark:border-amber-500/35 ring-1 ring-amber-500/10'
                        : 'border-slate-200 dark:border-zinc-800'
                    )}
                  >
                    {/* Color bar */}
                    <div
                      className={clsx(
                        'w-1 rounded-full flex-shrink-0',
                        a.critical ? 'bg-rose-500' : inWatchlist ? 'bg-amber-500' : 'bg-blue-500/60'
                      )}
                      style={{ minHeight: 52 }}
                    />
                    <div className="flex-1 min-w-0">
                      {/* Badges row */}
                      <div className="flex items-center flex-wrap gap-1.5 mb-2">
                        {a.category && (
                          <span className={clsx('text-[11px] font-medium px-2.5 py-0.5 rounded-full border', getCategoryColor(a.category))}>
                            {a.category.split(' / ')[0]}
                          </span>
                        )}
                        {a.critical && (
                          <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 dark:bg-rose-500/15 dark:text-rose-400 dark:border-rose-500/30 font-semibold tracking-wide">
                            CRITICAL
                          </span>
                        )}
                        {inWatchlist && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 dark:bg-amber-500/15 border border-amber-200 dark:border-amber-500/30 text-[11px] text-amber-700 dark:text-amber-300 font-semibold">
                            <Star className="w-3 h-3 fill-amber-500 text-amber-500" /> Watchlist
                          </span>
                        )}
                      </div>
                      {/* Company + code — clickable to Company Data */}
                      <div className="flex items-center gap-2 mb-1.5 flex-wrap">
                        <button
                          onClick={() => {
                            const code = displayCode || a.bseCode || a.scriptCode
                            if (code) {
                              navigate('/company-data', { state: { script: { bseCode: code, scripName: a.scriptName, symbol: a.nseSymbol || '' } } })
                            }
                          }}
                          className="text-sm sm:text-[15px] font-semibold text-slate-900 dark:text-zinc-100 hover:text-primary transition text-left"
                          title="View company data"
                        >
                          {a.scriptName}
                        </button>
                        {displayCode && (
                          <code className="text-[11px] font-mono text-slate-600 dark:text-zinc-300 bg-slate-100 dark:bg-[#09090B] px-1.5 py-0.5 rounded-md border border-slate-200 dark:border-zinc-800">
                            {displayCode}
                          </code>
                        )}
                        {a.nseSymbol && (
                          <code className="text-[11px] font-mono text-slate-500 dark:text-zinc-400">{a.nseSymbol}</code>
                        )}
                      </div>
                      {/* Subject */}
                      <p className="text-xs sm:text-sm text-slate-600 dark:text-zinc-400 leading-relaxed line-clamp-2 mb-2.5">{a.subject}</p>
                      {/* Footer + AI Analyze button */}
                      <div className="flex items-center justify-between gap-2 flex-wrap pt-2.5 border-t border-slate-100 dark:border-zinc-800/80">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-mono text-slate-500 dark:text-zinc-400 tabular-nums" title={`Filed at exchange: ${a.datetimeIST || a.announcementDate}`}>
                            {a.datetimeIST || a.announcementDate}
                          </span>
                          {(a.storedTime || a.storedAtIST || a.savedAtIST) && (
                            <span
                              className="inline-flex items-center gap-1.5 text-[11px] font-mono text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-md border border-emerald-200 dark:text-emerald-400 dark:bg-emerald-500/10 dark:border-emerald-500/20"
                              title={`Captured & stored in database at: ${a.storedAtIST || a.savedAtIST}`}
                            >
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                              Stored: {a.storedTime || (a.storedAtIST ? a.storedAtIST.split(' ')[3] : '')}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5">
                          <AiAnalyzeButton
                            announcementId={String(a.id || a._id || a.bseCode || '')}
                            pdfUrl={a.pdfUrl}
                            initialAnalysis={a.aiAnalysis?.generated ? a.aiAnalysis : null}
                            announcement={a}
                            onResult={(analysis, meta) => setCardAnalysis(a.id || a._id, { analysis, generatedAt: meta?.generatedAt, cached: meta?.cached })}
                          />
                          {a.pdfUrl && (
                            <a
                              href={a.pdfUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="p-1.5 text-slate-500 dark:text-zinc-400 hover:text-primary transition rounded-lg hover:bg-slate-100 dark:hover:bg-zinc-800"
                              title="View PDF"
                            >
                              <FileText className="w-3.5 h-3.5" />
                            </a>
                          )}
                          {a.sourceUrl && (
                            <a
                              href={a.sourceUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="p-1.5 text-slate-500 dark:text-zinc-400 hover:text-primary transition rounded-lg hover:bg-slate-100 dark:hover:bg-zinc-800"
                              title="View Exchange Filing"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </a>
                          )}
                        </div>
                      </div>
                      {/* AI Analysis Panel — expands inline */}
                      {(() => {
                        const cardAi = aiAnalysisMap.get(String(a.id || a._id))
                        const dbAi   = a.aiAnalysis?.generated ? a.aiAnalysis : null
                        if (cardAi) {
                          return <AiAnalysisPanel analysis={cardAi.analysis} generatedAt={cardAi.generatedAt} cached={cardAi.cached} announcement={a} />
                        }
                        if (dbAi?.analysis) {
                          return <AiAnalysisPanel analysis={dbAi.analysis} generatedAt={dbAi.generatedAt} cached={true} announcement={a} />
                        }
                        return null
                      })()}
                    </div>
                  </div>
                )
              })}

              {hasMore && (
                <div className="text-center pt-3">
                  <button
                    onClick={() => setPage((p) => p + 1)}
                    className="px-8 py-2.5 border border-slate-200 dark:border-zinc-800 bg-white hover:bg-slate-50 dark:bg-[#121217] dark:hover:bg-zinc-800 text-sm font-medium text-slate-700 dark:text-zinc-200 hover:border-primary/40 rounded-xl transition shadow-sm"
                  >
                    Load {Math.min(PAGE_SIZE, filtered.length - paginated.length)} more
                    <span className="ml-1.5 font-mono text-xs text-slate-400 dark:text-zinc-500">({(filtered.length - paginated.length).toLocaleString()} remaining)</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ── Empty initial state ── */}
      {!result && !loading && (
        <div className="bg-white dark:bg-[#121217] border border-slate-200 dark:border-zinc-800 rounded-2xl flex flex-col items-center justify-center py-20 px-4 text-center shadow-sm">
          <div className="w-16 h-16 bg-slate-50 dark:bg-[#09090B] border border-slate-200 dark:border-zinc-800 rounded-2xl flex items-center justify-center mb-5">
            <Bell className="w-8 h-8 text-primary" />
          </div>
          <p className="text-slate-900 dark:text-zinc-100 font-display font-bold mb-1.5 text-lg sm:text-xl tracking-tight">
            Ready to browse market announcements
          </p>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-zinc-400 max-w-sm">
            Pick a date range above and click <strong className="text-slate-800 dark:text-zinc-200">Fetch Announcements</strong>.
            Large ranges (7+ days) may take 30–60 seconds.
          </p>
          <div className="flex flex-wrap justify-center gap-2 mt-6">
            {QUICK_RANGES.map((r) => (
              <button
                key={r.label}
                onClick={() => applyQuickRange(r)}
                className="text-xs px-4 py-2 border border-slate-200 dark:border-zinc-800 text-slate-600 dark:text-zinc-300 hover:border-primary/40 hover:text-primary rounded-xl transition bg-slate-50 hover:bg-slate-100 dark:bg-[#09090B] dark:hover:bg-zinc-800 font-semibold"
              >
                {r.label}
              </button>
            ))}
          </div>
        </div>
      )}
    </PageTransition>
  )
}
