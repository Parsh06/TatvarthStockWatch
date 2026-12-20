import { useState, useEffect, useMemo } from 'react'
import { RefreshCw, Search, Download, Calendar, Users, Briefcase, Star, ExternalLink } from 'lucide-react'
import clsx from 'clsx'
import { apiClient } from '../../services/apiClient'
import { exportToXLSX } from '../../utils/csvParser'
import PageTransition from '../Common/PageTransition'
import Loader from '../Common/Loader'
import { useWatchlist } from '../../contexts/WatchlistContext'

const getISTDate = (d = new Date()) => new Date(d.getTime() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);
const today = () => getISTDate();
const nextMonth = () => {
  const d = new Date();
  d.setMonth(d.getMonth() + 1);
  return getISTDate(d);
};

function StatCard({ label, value, sub, color = 'text-slate-900 dark:text-zinc-100', icon: Icon, iconColor }) {
  return (
    <div className="bg-white dark:bg-[#121217] border border-slate-200 dark:border-zinc-800 rounded-2xl p-4 sm:p-5 flex items-center gap-3.5 shadow-sm transition-colors hover:border-slate-300 dark:hover:border-zinc-700">
      {Icon && (
        <div className={clsx('w-11 h-11 rounded-xl flex items-center justify-center flex-shrink-0 border border-slate-200/70 dark:border-zinc-800', iconColor || 'bg-primary/10 text-primary')}>
          <Icon className="w-5 h-5" />
        </div>
      )}
      <div className="min-w-0">
        <p className="text-[11px] font-semibold tracking-wider text-slate-500 dark:text-zinc-400 mb-0.5 uppercase truncate">{label}</p>
        <p className={clsx('text-xl sm:text-2xl font-bold font-mono tabular-nums tracking-tight', color)}>{value}</p>
        {sub && <p className="text-xs text-slate-400 dark:text-zinc-500 mt-0.5 truncate">{sub}</p>}
      </div>
    </div>
  )
}

export default function AGMUpdatesPage() {
  const [fromDate, setFromDate] = useState(today())
  const [toDate, setToDate] = useState(today())
  const [searchQuery, setSearchQuery] = useState('')
  const [showWatchlistOnly, setShowWatchlistOnly] = useState(false)

  const { watchlist: watchlistScripts } = useWatchlist()

  const [agms, setAgms]                 = useState([])
  const [loading, setLoading]           = useState(false)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [error, setError]               = useState(null)

  // Fetch AGM Updates
  const fetchData = async () => {
    if (agms.length > 0) {
      setIsRefreshing(true)
    } else {
      setLoading(true)
    }
    setError(null)
    try {
      // 1. Format dates from YYYY-MM-DD to YYYYMMDD
      const formatApiDate = (d) => {
        if (!d) return ''
        return d.replace(/-/g, '')
      }

      // 2. Fetch Board Meetings / AGM
      const url = `/api/bse/agm-updates?fromDT=${formatApiDate(fromDate)}&ToDt=${formatApiDate(toDate)}`
      const data = await apiClient(url)
      const rawList = data?.Table || data?.Corp_fetch_BoardMeeting_Table1 || (Array.isArray(data) ? data : [])
      const fetchedAgms = rawList
        .filter(m => (m.scrip_code || m.ScripCode) && (m.scrip_code || m.ScripCode) !== '-')
      setAgms(fetchedAgms)
    } catch (err) {
      console.error(err)
      setError(err.message)
    } finally {
      setLoading(false)
      setIsRefreshing(false)
    }
  }

  // Fetch on mount and when dates change
  useEffect(() => {
    fetchData()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fromDate, toDate])

  const watchlistCodes = useMemo(() => {
    const codes = new Set()
    for (const s of (watchlistScripts || [])) {
      if (s.bseCode) codes.add(String(s.bseCode).trim())
      if (s.ltdCode) codes.add(String(s.ltdCode).trim())
    }
    return codes
  }, [watchlistScripts])

  const watchlistAgmCount = useMemo(
    () => agms.filter((m) => watchlistCodes.has(String(m.scrip_code).trim())).length,
    [agms, watchlistCodes]
  )

  // Filter AGMs locally
  const filteredAgms = useMemo(() => {
    let result = agms

    if (showWatchlistOnly) {
      result = result.filter(m => watchlistCodes.has(String(m.scrip_code)))
    }

    if (searchQuery) {
      const q = searchQuery.toLowerCase()
      result = result.filter(m => 
        (m.Long_Name || '').toLowerCase().includes(q) ||
        (m.scrip_code || '').toLowerCase().includes(q) ||
        (m.PURPOSE_NAME || '').toLowerCase().includes(q) ||
        (m.Industry_name || '').toLowerCase().includes(q)
      )
    }
    // Sort alphabetically by Company Name
    return [...result].sort((a, b) => {
      const nameA = (a.Long_Name || '').toLowerCase()
      const nameB = (b.Long_Name || '').toLowerCase()
      return nameA.localeCompare(nameB)
    })
  }, [agms, searchQuery, showWatchlistOnly, watchlistCodes])

  // Export to Excel
  const handleExport = () => {
    if (!filteredAgms.length) return
    const exportData = filteredAgms.map(m => ({
      'BSE Code': m.scrip_code,
      'Company Name': m.Long_Name,
      'Purpose': m.PURPOSE_NAME,
      'Meeting Date': m.MEETING_DATE,
      'Industry': m.Industry_name,
      'Announced On': m.DT_TM
    }))
    exportToXLSX(exportData, `AGM_Updates_${fromDate}_to_${toDate}`)
  }

  return (
    <PageTransition className="space-y-5 pb-12">
      {/* Executive Header Card */}
      <div className="bg-white dark:bg-[#121217] border border-slate-200 dark:border-zinc-800 rounded-2xl p-5 sm:p-6 shadow-sm flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-violet-50 dark:bg-violet-500/15 border border-violet-200 dark:border-violet-500/25 flex items-center justify-center shrink-0">
            <Users className="w-5 h-5 text-violet-600 dark:text-violet-400" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-display font-bold text-slate-900 dark:text-zinc-100 tracking-tight">
              AGM &amp; EGM Updates
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-zinc-400 mt-0.5">
              Track scheduled Annual &amp; Extraordinary General Meetings and shareholder resolutions across BSE
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 w-full md:w-auto">
          <button
            onClick={fetchData}
            disabled={loading || isRefreshing}
            className="flex-1 md:flex-none inline-flex items-center justify-center gap-2 px-4 py-2 bg-primary hover:bg-primary/90 disabled:opacity-60 text-white rounded-xl text-xs sm:text-sm font-semibold transition shadow-sm"
          >
            <RefreshCw className={clsx('w-4 h-4', (loading || isRefreshing) && 'animate-spin')} />
            <span>{loading ? 'Loading...' : isRefreshing ? 'Syncing...' : 'Refresh'}</span>
          </button>
          <button
            onClick={handleExport}
            disabled={!filteredAgms.length}
            className="flex-1 md:flex-none inline-flex items-center justify-center gap-2 px-4 py-2 bg-slate-50 hover:bg-slate-100 dark:bg-[#09090B] dark:hover:bg-zinc-800 border border-slate-200 dark:border-zinc-800 text-slate-700 dark:text-zinc-200 hover:border-emerald-300 dark:hover:border-emerald-500/40 hover:text-emerald-700 dark:hover:text-emerald-400 rounded-xl text-xs sm:text-sm font-medium transition disabled:opacity-45"
          >
            <Download className="w-4 h-4" />
            <span>Export Excel</span>
          </button>
        </div>
      </div>

      {/* Filters Deck */}
      <div className="bg-white dark:bg-[#121217] border border-slate-200 dark:border-zinc-800 rounded-2xl p-4 sm:p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 items-end shadow-sm">
        <div className="space-y-1.5">
          <label className="block text-[11px] font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wider">From Date</label>
          <input
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            className="w-full bg-slate-50 dark:bg-[#09090B] border border-slate-200 dark:border-zinc-800 rounded-xl px-3.5 py-2 text-sm font-mono focus:ring-2 focus:ring-primary/30 outline-none transition cursor-pointer text-slate-900 dark:text-zinc-100 dark:[color-scheme:dark]"
          />
        </div>
        <div className="space-y-1.5">
          <label className="block text-[11px] font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wider">To Date</label>
          <input
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            className="w-full bg-slate-50 dark:bg-[#09090B] border border-slate-200 dark:border-zinc-800 rounded-xl px-3.5 py-2 text-sm font-mono focus:ring-2 focus:ring-primary/30 outline-none transition cursor-pointer text-slate-900 dark:text-zinc-100 dark:[color-scheme:dark]"
          />
        </div>
        <div className="space-y-1.5">
          <label className="block text-[11px] font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wider">Search</label>
          <div className="relative">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 dark:text-zinc-500" />
            <input
              type="text"
              placeholder="Company, BSE code, agenda..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full bg-slate-50 dark:bg-[#09090B] border border-slate-200 dark:border-zinc-800 rounded-xl pl-10 pr-4 py-2 text-sm focus:ring-2 focus:ring-primary/30 outline-none transition placeholder:text-slate-400 dark:placeholder:text-zinc-500 text-slate-900 dark:text-zinc-100"
            />
          </div>
        </div>
        <div className="space-y-1.5">
          <label className="block text-[11px] font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wider">Scope</label>
          <button
            onClick={() => setShowWatchlistOnly(!showWatchlistOnly)}
            className={clsx(
              'w-full flex items-center justify-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold transition border',
              showWatchlistOnly
                ? 'bg-amber-50 dark:bg-amber-500/15 border-amber-300 dark:border-amber-500/40 text-amber-700 dark:text-amber-300'
                : 'bg-slate-50 dark:bg-[#09090B] border-slate-200 dark:border-zinc-800 text-slate-600 dark:text-zinc-300 hover:border-primary/40'
            )}
          >
            {showWatchlistOnly ? <Star className="w-4 h-4 fill-amber-500 text-amber-500" /> : <Briefcase className="w-4 h-4 text-primary" />}
            <span>{showWatchlistOnly ? 'My Watchlist Only' : 'All Listed AGMs'}</span>
          </button>
        </div>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatCard label="Total AGMs" value={agms.length} icon={Calendar} iconColor="bg-blue-50 dark:bg-blue-500/10 text-blue-600 dark:text-blue-400" />
        <StatCard label="Filtered View" value={filteredAgms.length} color="text-primary" icon={Users} iconColor="bg-violet-50 dark:bg-violet-500/10 text-violet-600 dark:text-violet-400" />
        <StatCard label="In Watchlist" value={watchlistAgmCount} color="text-amber-600 dark:text-amber-400" icon={Star} iconColor="bg-amber-50 dark:bg-amber-500/10 text-amber-500" />
        <StatCard label="From → To" value={fromDate === toDate ? '1 Day' : `${fromDate.slice(5)}..${toDate.slice(5)}`} icon={Briefcase} iconColor="bg-emerald-50 dark:bg-emerald-500/10 text-emerald-600 dark:text-emerald-400" />
      </div>

      {/* Error state */}
      {error && (
        <div className="bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/25 text-rose-700 dark:text-rose-400 rounded-2xl p-4 text-sm">
          <p>{error}</p>
        </div>
      )}

      {/* Results Container: Mobile Cards (< md) + Bounded Sticky Desktop Table (>= md) */}
      <div className="bg-white dark:bg-[#121217] border border-slate-200 dark:border-zinc-800 rounded-2xl overflow-hidden flex flex-col min-h-[360px] relative shadow-sm">
        {isRefreshing && (
          <div className="absolute top-0 inset-x-0 h-0.5 bg-gradient-to-r from-transparent via-primary to-transparent animate-pulse z-20" />
        )}
        {loading && agms.length === 0 ? (
          <div className="flex items-center justify-center py-20 flex-1">
            <Loader text="Loading AGM updates..." />
          </div>
        ) : filteredAgms.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 px-4 text-center">
            <Calendar className="w-10 h-10 text-slate-300 dark:text-zinc-600 mb-3" />
            <p className="text-sm font-medium text-slate-600 dark:text-zinc-300">No AGM updates found for this date range.</p>
          </div>
        ) : (
          <>
            {/* Mobile Card Feed (< md) */}
            <div className="md:hidden divide-y divide-slate-100 dark:divide-zinc-800/80">
              {filteredAgms.map((m, idx) => {
                const inWatchlist = watchlistCodes.has(String(m.scrip_code).trim())
                const bseUrl = m.URL || `https://www.bseindia.com/stock-share-price/${m.Short_name || 'unknown'}/${m.Short_name || 'unknown'}/${m.scrip_code}/`
                return (
                  <div key={`${m.scrip_code}-mob-${idx}`} className="p-4 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <a
                          href={bseUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="text-sm font-semibold text-slate-900 dark:text-zinc-100 hover:text-primary transition inline-flex items-center gap-1.5"
                        >
                          <span className="truncate">{m.Long_Name}</span>
                          <ExternalLink className="w-3 h-3 shrink-0 opacity-60" />
                        </a>
                        <div className="flex items-center gap-2 mt-1 flex-wrap">
                          <code className="text-[11px] font-mono text-slate-600 dark:text-zinc-300 bg-slate-100 dark:bg-[#09090B] border border-slate-200 dark:border-zinc-800 px-1.5 py-0.5 rounded">
                            {m.scrip_code}
                          </code>
                          {inWatchlist && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/15 border border-amber-200 dark:border-amber-500/30 px-2 py-0.5 rounded-full">
                              <Star className="w-2.5 h-2.5 fill-amber-500" /> Watchlist
                            </span>
                          )}
                        </div>
                      </div>
                      <span className="shrink-0 text-xs font-mono font-semibold text-slate-700 dark:text-zinc-200 bg-slate-50 dark:bg-[#09090B] border border-slate-200 dark:border-zinc-800 px-2 py-0.5 rounded-md">
                        {m.MEETING_DATE}
                      </span>
                    </div>

                    <p className="text-xs text-slate-600 dark:text-zinc-400 leading-relaxed">{m.PURPOSE_NAME}</p>

                    <div className="flex items-center justify-between text-[11px] text-slate-400 dark:text-zinc-500 font-mono">
                      <span>{m.Industry_name || 'Equity'}</span>
                      <span>Announced: {m.DT_TM}</span>
                    </div>
                  </div>
                )
              })}
            </div>

            {/* Desktop Bounded Sticky Table (>= md) */}
            <div className="hidden md:block overflow-auto max-h-[68vh] overscroll-contain flex-1">
              <table className="w-full text-left text-sm border-collapse">
                <thead className="bg-slate-100 dark:bg-[#16161D] border-b border-slate-200 dark:border-zinc-800 text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-zinc-400 sticky top-0 z-10">
                  <tr>
                    <th className="px-4 py-3 whitespace-nowrap">BSE Code</th>
                    <th className="px-4 py-3 whitespace-nowrap">Company Name</th>
                    <th className="px-4 py-3">Purpose</th>
                    <th className="px-4 py-3 whitespace-nowrap">Meeting Date</th>
                    <th className="px-4 py-3 whitespace-nowrap">Announced On</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/80">
                  {filteredAgms.map((m, idx) => {
                    const inWatchlist = watchlistCodes.has(String(m.scrip_code).trim())
                    return (
                      <tr key={`${m.scrip_code}-${idx}`} className="hover:bg-slate-50 dark:hover:bg-zinc-800/40 transition-colors">
                        <td className="px-4 py-3.5 font-mono text-xs font-semibold text-slate-700 dark:text-zinc-300 whitespace-nowrap">
                          {m.scrip_code}
                        </td>
                        <td className="px-4 py-3.5 min-w-[210px]">
                          <div className="flex items-center gap-2 flex-wrap">
                            <a
                              href={m.URL || `https://www.bseindia.com/stock-share-price/${m.Short_name || 'unknown'}/${m.Short_name || 'unknown'}/${m.scrip_code}/`}
                              target="_blank"
                              rel="noreferrer"
                              className="font-semibold text-slate-900 dark:text-zinc-100 hover:text-primary transition-colors inline-flex items-center gap-1.5"
                            >
                              {m.Long_Name}
                            </a>
                            {inWatchlist && (
                              <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-500 shrink-0" />
                            )}
                          </div>
                          {m.Industry_name && (
                            <div className="text-xs text-slate-400 dark:text-zinc-500 mt-0.5">{m.Industry_name}</div>
                          )}
                        </td>
                        <td className="px-4 py-3.5 text-xs sm:text-sm text-slate-600 dark:text-zinc-400 min-w-[220px]">
                          {m.PURPOSE_NAME}
                        </td>
                        <td className="px-4 py-3.5 font-mono text-xs font-semibold text-slate-900 dark:text-zinc-100 whitespace-nowrap">
                          {m.MEETING_DATE}
                        </td>
                        <td className="px-4 py-3.5 font-mono text-xs text-slate-500 dark:text-zinc-400 whitespace-nowrap">
                          {m.DT_TM}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </PageTransition>
  )
}
