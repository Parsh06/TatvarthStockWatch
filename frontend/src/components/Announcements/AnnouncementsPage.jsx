import { useState, useMemo, useCallback } from 'react'
import { useSearchParams } from 'react-router-dom'
import { RefreshCw, Download, Bell, Zap, FileSpreadsheet, CheckCheck } from 'lucide-react'
import clsx from 'clsx'
import { useGlobalAnnouncements } from '../../contexts/AnnouncementsContext'
import { useWatchlist } from '../../contexts/WatchlistContext'
import AnnouncementCard from './AnnouncementCard'
import AnnouncementFilters from './AnnouncementFilters'
import EmptyState from '../Common/EmptyState'
import Loader from '../Common/Loader'
import { exportToXLSX } from '../../utils/csvParser'
import { formatRelativeDate } from '../../utils/formatters'
import PageTransition from '../Common/PageTransition'

const PAGE_SIZE    = 20
const ANN_READ_KEY = 'ann_read_v1'

function loadReadSet() {
  try { return new Set(JSON.parse(localStorage.getItem(ANN_READ_KEY) || '[]')) }
  catch { return new Set() }
}
function saveReadSet(s) {
  try { localStorage.setItem(ANN_READ_KEY, JSON.stringify([...s])) } catch {}
}

export default function AnnouncementsPage() {
  const [searchParams] = useSearchParams()
  const globalAnnouncements = useGlobalAnnouncements() || {}
  const announcements = globalAnnouncements.announcements || []
  const watchlistedAnnouncements = globalAnnouncements.watchlistedAnnouncements || []
  const loading = globalAnnouncements.loading || false
  const isRefreshing = globalAnnouncements.isRefreshing || false
  const isInitialLoading = globalAnnouncements.isInitialLoading || (loading && announcements.length === 0)
  const lastFetched = globalAnnouncements.lastFetched || null
  const fetch = globalAnnouncements.fetch || (() => {})
  const readIds = globalAnnouncements.readIds || new Set()
  const unreadCount = globalAnnouncements.unreadCount || 0
  const markRead = globalAnnouncements.markRead || (() => {})
  const markAllRead = globalAnnouncements.markAllRead || (() => {})
  
  const [page, setPage]       = useState(1)
  const [filters, setFilters] = useState({
    exchange: searchParams.get('exchange') || '',
    category: '',
    fromDate: '',
    toDate:   '',
    search:   searchParams.get('script')   || '',
  })

  // Only show watchlist-matched announcements
  const watchlistOnly = useMemo(() => {
    return (announcements || []).filter((a) => a && a.isWatchlisted)
  }, [announcements])

  const filtered = useMemo(() => {
    let list = watchlistOnly || []
    if (filters.search) {
      const s = filters.search.toLowerCase()
      list = list.filter((a) =>
        a && (
          (a.scriptName || a.companyName || '').toLowerCase().includes(s) ||
          (a.scriptCode || a.scripCode   || '').toLowerCase().includes(s) ||
          (a.subject    || a.headline    || '').toLowerCase().includes(s)
        )
      )
    }
    if (filters.exchange === 'BSE') list = list.filter(a => a && (a.bseCode || a.source === 'BSE' || !a.nseSymbol))
    if (filters.exchange === 'NSE') list = list.filter(a => a && (a.nseSymbol || a.source === 'NSE'))
    if (filters.category) list = list.filter((a) => {
      if (!a) return false
      const cat = (a.category || '').toLowerCase()
      const target = filters.category.toLowerCase()
      return cat === target || cat.includes(target) || target.includes(cat)
    })
    if (filters.fromDate) list = list.filter((a) => a && (a.announcementDate || '') >= filters.fromDate)
    if (filters.toDate)   list = list.filter((a) => a && (a.announcementDate || '') <= filters.toDate + 'T23:59:59')
    return list
  }, [watchlistOnly, filters])

  // Category counts from ALL watchlist announcements (before filtering by category)
  const categoryCounts = useMemo(() => {
    const counts = {}
    let base = watchlistOnly || []
    if (filters.search) {
      const s = filters.search.toLowerCase()
      base = base.filter((a) =>
        a && (
          (a.scriptName || a.companyName || '').toLowerCase().includes(s) ||
          (a.scriptCode || a.scripCode   || '').toLowerCase().includes(s) ||
          (a.subject    || a.headline    || '').toLowerCase().includes(s)
        )
      )
    }
    if (filters.exchange === 'BSE') base = base.filter(a => a && (a.bseCode || a.source === 'BSE' || !a.nseSymbol))
    if (filters.exchange === 'NSE') base = base.filter(a => a && (a.nseSymbol || a.source === 'NSE'))
    for (const a of base) {
      if (!a) continue
      const cat = (a.category || 'Other').trim()
      counts[cat] = (counts[cat] || 0) + 1
    }
    return counts
  }, [watchlistOnly, filters.search, filters.exchange])

  const paginated = (filtered || []).slice(0, page * PAGE_SIZE)
  const hasMore   = paginated.length < (filtered || []).length

  function handleFilterChange(f) { setFilters(f); setPage(1) }

  function handleMarkAllRead() {
    markAllRead((filtered || []).map(a => a.id).filter(Boolean))
  }

  const getISTDate = (d = new Date()) => new Date(d.getTime() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const today = getISTDate();

  function handleExport() {
    exportToXLSX(filtered, `announcements_${today}.xlsx`)
  }

  const criticalWatchlistCount = useMemo(
    () => (watchlistOnly || []).filter((a) => a && a.critical).length,
    [watchlistOnly]
  )

  return (
    <PageTransition className="space-y-5">
      {/* Executive Header Card */}
      <div className="bg-white dark:bg-[#121217] border border-slate-200 dark:border-zinc-800 rounded-2xl p-5 sm:p-6 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-primary/10 border border-primary/25 flex items-center justify-center shrink-0">
              <Bell className="w-5 h-5 text-primary" />
            </div>
            <div>
              <div className="flex items-center gap-2.5 flex-wrap">
                <h1 className="text-xl sm:text-2xl font-display font-bold text-slate-900 dark:text-zinc-100 tracking-tight">
                  My Announcements
                </h1>
                {filtered.length > 0 && (
                  <span className="px-2.5 py-0.5 bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-500/30 text-xs font-mono font-semibold rounded-full">
                    {filtered.length}
                  </span>
                )}
                {unreadCount > 0 && (
                  <span className="px-2.5 py-0.5 bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-400 border border-rose-200 dark:border-rose-500/25 text-xs font-mono font-semibold rounded-full">
                    {unreadCount} unread
                  </span>
                )}
              </div>
              <div className="flex items-center gap-3 mt-1 flex-wrap text-xs text-slate-500 dark:text-zinc-400">
                <span>Corporate filings filtered exclusively to your monitored watchlist stocks</span>
                {lastFetched && (
                  <span className="font-mono text-[11px] px-2 py-0.5 rounded-md bg-slate-100 dark:bg-[#09090B] border border-slate-200 dark:border-zinc-800 text-slate-600 dark:text-zinc-300">
                    Updated {formatRelativeDate(lastFetched)}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {unreadCount > 0 && (
              <button
                onClick={handleMarkAllRead}
                className="inline-flex items-center gap-1.5 px-3 py-2 border border-slate-200 dark:border-zinc-800 rounded-xl text-xs sm:text-sm font-medium text-slate-700 dark:text-zinc-200 hover:border-primary/40 transition bg-slate-50 hover:bg-slate-100 dark:bg-[#09090B] dark:hover:bg-zinc-800"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                <span>Mark all read</span>
              </button>
            )}
            {isRefreshing && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-blue-50 dark:bg-blue-500/15 border border-blue-200 dark:border-blue-500/25 text-blue-700 dark:text-blue-300 text-xs font-medium rounded-xl">
                <RefreshCw className="w-3 h-3 animate-spin" /> Syncing…
              </span>
            )}
            <button
              onClick={() => fetch({ ...filters, refresh: true })}
              disabled={loading || isRefreshing}
              className="inline-flex items-center gap-2 px-4 py-2 bg-primary hover:bg-primary/90 disabled:opacity-60 text-white rounded-xl text-xs sm:text-sm font-semibold transition shadow-sm"
            >
              <RefreshCw className={clsx('w-4 h-4', (loading || isRefreshing) && 'animate-spin')} />
              <span>Refresh</span>
            </button>
            <button
              onClick={handleExport}
              disabled={!filtered.length}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-slate-200 dark:border-zinc-800 text-slate-700 dark:text-zinc-200 hover:text-emerald-700 dark:hover:text-emerald-400 hover:border-emerald-300 dark:hover:border-emerald-500/40 disabled:opacity-45 rounded-xl text-xs sm:text-sm font-medium transition bg-slate-50 hover:bg-slate-100 dark:bg-[#09090B] dark:hover:bg-zinc-800"
              title="Download as Excel (.xlsx)"
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span className="hidden sm:inline">Export Excel</span>
              <span className="sm:hidden">Export</span>
            </button>
          </div>
        </div>

        {/* 4-Card KPI Summary Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mt-5 pt-4 border-t border-slate-100 dark:border-zinc-800/80">
          <div className="bg-slate-50 dark:bg-[#09090B] border border-slate-200/80 dark:border-zinc-800 rounded-xl px-3.5 py-2.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400">Watchlist Filings</p>
            <p className="text-lg font-mono font-bold text-slate-900 dark:text-zinc-100 mt-0.5 tabular-nums">{watchlistOnly.length}</p>
          </div>
          <div className="bg-slate-50 dark:bg-[#09090B] border border-slate-200/80 dark:border-zinc-800 rounded-xl px-3.5 py-2.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400">Unread</p>
            <p className="text-lg font-mono font-bold text-rose-600 dark:text-rose-400 mt-0.5 tabular-nums">{unreadCount}</p>
          </div>
          <div className="bg-slate-50 dark:bg-[#09090B] border border-slate-200/80 dark:border-zinc-800 rounded-xl px-3.5 py-2.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400">Critical Alerts</p>
            <p className="text-lg font-mono font-bold text-amber-600 dark:text-amber-400 mt-0.5 tabular-nums">{criticalWatchlistCount}</p>
          </div>
          <div className="bg-slate-50 dark:bg-[#09090B] border border-slate-200/80 dark:border-zinc-800 rounded-xl px-3.5 py-2.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400">Showing Now</p>
            <p className="text-lg font-mono font-bold text-primary mt-0.5 tabular-nums">{filtered.length}</p>
          </div>
        </div>
      </div>

      {/* Top subtle syncing shimmer indicator */}
      {isRefreshing && (
        <div className="h-0.5 w-full bg-gradient-to-r from-transparent via-primary to-transparent animate-pulse rounded-full" />
      )}

      {/* Hint before first trigger */}
      {!loading && announcements.length === 0 && (
        <div className="flex items-center gap-3 px-4 py-3 bg-blue-50 dark:bg-blue-500/10 border border-blue-200 dark:border-blue-500/25 rounded-2xl text-xs sm:text-sm text-blue-800 dark:text-blue-300">
          <Zap className="w-4 h-4 flex-shrink-0 text-blue-600 dark:text-blue-400" />
          <span>
            No market announcements recorded for today yet. Click <strong>Refresh</strong> above to poll latest announcements or check <strong>All Announcements</strong>.
          </span>
        </div>
      )}

      {/* Filters */}
      <div className="bg-white dark:bg-[#121217] border border-slate-200 dark:border-zinc-800 rounded-2xl p-4 sm:p-5 shadow-sm">
        <AnnouncementFilters
          filters={filters}
          onChange={handleFilterChange}
          categoryCounts={categoryCounts}
        />
      </div>

      {/* Count summary */}
      {!isInitialLoading && announcements.length > 0 && (
        <div className="flex items-center justify-between gap-3 px-1">
          <p className="text-xs sm:text-sm text-slate-500 dark:text-zinc-400">
            Showing <span className="font-mono text-slate-900 dark:text-zinc-100 font-semibold">{filtered.length}</span> announcement{filtered.length !== 1 ? 's' : ''}
            {filters.category && <> in <span className="text-primary font-semibold">{filters.category}</span></>}
            {filters.exchange  && <> on <span className="text-primary font-semibold">{filters.exchange}</span></>}
          </p>
        </div>
      )}

      {/* List */}
      {isInitialLoading ? (
        <Loader />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={Bell}
          title={announcements.length === 0 ? 'No announcements recorded today' : 'No announcements for your watchlist'}
          subtitle={
            announcements.length === 0
              ? 'No market announcements have been captured for today yet. Use the Refresh button above to poll the latest updates.'
              : 'None of your watchlisted scripts have announcements matching the selected filters today. Check All Announcements to see all market updates.'
          }
        />
      ) : (
        <div className="space-y-3">
          {paginated.map((a) => (
            <AnnouncementCard
              key={a.id}
              announcement={a}
              read={readIds.has(a.id)}
              onRead={markRead}
            />
          ))}
          {hasMore && (
            <div className="text-center pt-4">
              <button
                onClick={() => setPage((p) => p + 1)}
                className="px-6 py-2.5 border border-slate-200 dark:border-zinc-800 text-slate-700 dark:text-zinc-200 hover:border-primary/50 bg-white hover:bg-slate-50 dark:bg-[#121217] dark:hover:bg-zinc-800 rounded-xl text-sm font-medium transition shadow-sm"
              >
                Load more ({filtered.length - paginated.length} remaining)
              </button>
            </div>
          )}
        </div>
      )}
    </PageTransition>
  )
}
