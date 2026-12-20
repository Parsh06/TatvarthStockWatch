import { useState, useEffect, useMemo } from 'react'
import { RefreshCw, Search, Download, CheckCircle2, XCircle, Calendar, FileText, Bell, BellOff, Clock, Filter } from 'lucide-react'
import clsx from 'clsx'
import { apiClient } from '../../services/apiClient'
import { getAnnouncementsFromDB } from '../../services/announcementService'
import { exportToXLSX } from '../../utils/csvParser'
import PageTransition from '../Common/PageTransition'
import Loader, { Spinner } from '../Common/Loader'

const getISTDate = (d = new Date()) => new Date(d.getTime() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);
const today = () => getISTDate();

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

export default function BoardMeetingsPage() {
  const [fromDate, setFromDate] = useState(today())
  const [toDate, setToDate] = useState(today())
  const [searchQuery, setSearchQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState('ALL') // ALL | YES | POSTPONED | NO
  
  const [meetings, setMeetings]         = useState([])
  const [announcements, setAnnouncements] = useState([])
  const [loading, setLoading]           = useState(false)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [error, setError]               = useState(null)
  const [isSubscribed, setIsSubscribed] = useState(false)
  const [updatingPrefs, setUpdatingPrefs] = useState(false)

  // Fetch Board Meetings & Today's Announcements & Preferences
  const fetchData = async () => {
    if (meetings.length > 0) {
      setIsRefreshing(true)
    } else {
      setLoading(true)
    }
    setError(null)
    try {
      // 0. Fetch user preferences
      apiClient('/api/prefs')
        .then(prefs => setIsSubscribed(!!prefs.boardMeetingUpdatesEnabled))
        .catch(err => console.error('Failed to fetch prefs', err))

      // 1. Format dates from YYYY-MM-DD to DD/MM/YYYY
      const formatApiDate = (d) => {
        const [y, m, day] = d.split('-')
        return `${day}/${m}/${y}`
      }

      // 2. Fetch Board Meetings
      const url = `/api/bse/board-meetings?fromDT=${formatApiDate(fromDate)}&ToDt=${formatApiDate(toDate)}`
      const data = await apiClient(url)
      const fetchedMeetings = (data?.Corp_fetch_BoardMeeting_Table1 || [])
        .filter(m => m.scrip_code && m.scrip_code !== '-')
      setMeetings(fetchedMeetings)

      // 3. Fetch today's announcements from Firestore to check results status
      const cachedAnns = await getAnnouncementsFromDB({ limitCount: 2000 })
      setAnnouncements(cachedAnns)

      // Removed non-existent email logs fetch to prevent 404 console errors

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

  // Map announcements by script code with granular outcome/postponement classification
  const outcomeByScript = useMemo(() => {
    const map = {}
    for (const ann of announcements) {
      const code = String(ann.scriptCode || ann.bseCode || ann.ltdCode || '').trim()
      if (!code) continue

      const cat = (ann.category || '').toLowerCase()
      const subCat = (ann.subCategory || '').toLowerCase()
      const subject = (ann.subject || '').toLowerCase()
      const desc = (ann.description || '').toLowerCase()
      const fullText = `${cat} ${subCat} ${subject} ${desc}`

      // Check for postponement / rescheduling / cancellation
      const isPostponed = Boolean(
        subCat.includes('reschedul') ||
        subCat.includes('postpon') ||
        subject.includes('postpon') ||
        subject.includes('reschedul') ||
        desc.includes('postpon') ||
        desc.includes('reschedul') ||
        fullText.includes('postponement of board meeting') ||
        fullText.includes('board meeting rescheduled') ||
        fullText.includes('deferred') ||
        fullText.includes('cancellation of board meeting')
      )

      // Try to extract new meeting date if postponed (e.g. "scheduled on 19/11/2026")
      let rescheduledDate = null
      if (isPostponed) {
        const dateMatch = (ann.subject || ann.description || '').match(/(?:scheduled on|held on|to be held on|on)\s*([0-9]{1,2}[\/\-][0-9]{1,2}[\/\-][0-9]{4})/i)
        if (dateMatch && dateMatch[1]) {
          rescheduledDate = dateMatch[1]
        }
      }

      // Check for outcome / financial results (only if not an explicit postponement)
      const isOutcome = !isPostponed && Boolean(
        cat.includes('outcome') || 
        cat.includes('result') || 
        subCat.includes('outcome') ||
        subCat.includes('financial result') ||
        subject.includes('outcome of board meeting') ||
        subject.includes('financial results') ||
        subject.includes('unaudited results') ||
        subject.includes('audited results') ||
        desc.includes('outcome of board meeting') ||
        desc.includes('financial results')
      )

      if (isOutcome || isPostponed) {
        const existing = map[code]
        // Prioritize OUTCOME over POSTPONED if both exist
        if (!existing || (!existing.isOutcome && isOutcome)) {
          map[code] = {
            status: isOutcome ? 'OUTCOME' : 'POSTPONED',
            isOutcome,
            isPostponed,
            rescheduledDate,
            pdfUrl: ann.pdfUrl || ann.sourceUrl || null,
            title: ann.subject || ann.description || '',
            datetimeIST: ann.datetimeIST || ann.storedTime || '',
          }
        }
      }
    }
    return map
  }, [announcements])

  // Count metrics for tabs and stat cards
  const { resultsOutCount, postponedCount, pendingCount } = useMemo(() => {
    let out = 0
    let postponed = 0
    let pending = 0
    for (const m of meetings) {
      const match = outcomeByScript[m.scrip_code]
      if (match?.status === 'OUTCOME') out++
      else if (match?.status === 'POSTPONED') postponed++
      else pending++
    }
    return { resultsOutCount: out, postponedCount: postponed, pendingCount: pending }
  }, [meetings, outcomeByScript])

  // Filter and sort meetings locally
  const filteredMeetings = useMemo(() => {
    let result = meetings
    if (searchQuery) {
      const q = searchQuery.toLowerCase()
      result = result.filter(m => 
        (m.Long_Name || '').toLowerCase().includes(q) ||
        (m.scrip_code || '').toLowerCase().includes(q) ||
        (m.PURPOSE_NAME || '').toLowerCase().includes(q)
      )
    }

    if (statusFilter !== 'ALL') {
      result = result.filter(m => {
        const match = outcomeByScript[m.scrip_code]
        if (statusFilter === 'YES') return match?.status === 'OUTCOME'
        if (statusFilter === 'POSTPONED') return match?.status === 'POSTPONED'
        if (statusFilter === 'NO') return !match || match.status === 'PENDING'
        return true
      })
    }

    // Sort alphabetically by Company Name
    return [...result].sort((a, b) => {
      const nameA = (a.Long_Name || '').toLowerCase()
      const nameB = (b.Long_Name || '').toLowerCase()
      return nameA.localeCompare(nameB)
    })
  }, [meetings, searchQuery, statusFilter, outcomeByScript])

  // Export to Excel
  const handleExport = () => {
    if (!filteredMeetings.length) return
    const exportData = filteredMeetings.map(m => {
      const match = outcomeByScript[m.scrip_code]
      let resultStatus = 'Pending (No)'
      if (match?.status === 'OUTCOME') resultStatus = 'Result Out (Yes)'
      else if (match?.status === 'POSTPONED') resultStatus = match.rescheduledDate ? `Postponed to ${match.rescheduledDate}` : 'Postponed'

      return {
        'BSE Code': m.scrip_code,
        'Company Name': m.Long_Name,
        'Purpose': m.PURPOSE_NAME,
        'Meeting Date': m.MEETING_DATE,
        'Industry': m.Industry_name,
        'Result Out / Status': resultStatus,
        'PDF Link': match?.pdfUrl || '',
      }
    })
    exportToXLSX(exportData, `Board_Meetings_${fromDate}_to_${toDate}`)
  }

  const toggleSubscription = async () => {
    try {
      setUpdatingPrefs(true)
      const newVal = !isSubscribed
      await apiClient('/api/prefs', {
        method: 'PATCH',
        body: JSON.stringify({ boardMeetingUpdatesEnabled: newVal })
      })
      setIsSubscribed(newVal)
    } catch (err) {
      console.error(err)
      alert('Failed to update subscription preference.')
    } finally {
      setUpdatingPrefs(false)
    }
  }

  return (
    <PageTransition className="space-y-5 pb-12">
      {/* Executive Header Card */}
      <div className="bg-white dark:bg-[#121217] border border-slate-200 dark:border-zinc-800 rounded-2xl p-5 sm:p-6 shadow-sm flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-blue-500/15 border border-blue-200 dark:border-blue-500/25 flex items-center justify-center shrink-0">
            <Calendar className="w-5 h-5 text-primary" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-display font-bold text-slate-900 dark:text-zinc-100 tracking-tight">
              Board Meeting Updates
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-zinc-400 mt-0.5">
              Track scheduled BSE board meetings, postponements, and published financial outcomes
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
            disabled={!filteredMeetings.length}
            className="flex-1 md:flex-none inline-flex items-center justify-center gap-2 px-4 py-2 bg-slate-50 hover:bg-slate-100 dark:bg-[#09090B] dark:hover:bg-zinc-800 border border-slate-200 dark:border-zinc-800 text-slate-700 dark:text-zinc-200 hover:border-emerald-300 dark:hover:border-emerald-500/40 hover:text-emerald-700 dark:hover:text-emerald-400 rounded-xl text-xs sm:text-sm font-medium transition disabled:opacity-45"
          >
            <Download className="w-4 h-4" />
            <span>Export Excel</span>
          </button>
        </div>
      </div>

      {/* Filters Deck */}
      <div className="bg-white dark:bg-[#121217] border border-slate-200 dark:border-zinc-800 rounded-2xl p-4 sm:p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 shadow-sm">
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
        <div className="space-y-1.5 sm:col-span-2">
          <label className="block text-[11px] font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wider">Search Company or Purpose</label>
          <div className="relative">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 dark:text-zinc-500" />
            <input
              type="text"
              placeholder="Search company name, BSE code, or meeting purpose..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full bg-slate-50 dark:bg-[#09090B] border border-slate-200 dark:border-zinc-800 rounded-xl pl-10 pr-4 py-2 text-sm focus:ring-2 focus:ring-primary/30 outline-none transition placeholder:text-slate-400 dark:placeholder:text-zinc-500 text-slate-900 dark:text-zinc-100"
            />
          </div>
        </div>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatCard label="Total Meetings" value={meetings.length} icon={Calendar} iconColor="bg-blue-50 dark:bg-blue-500/10 text-blue-600 dark:text-blue-400" />
        <StatCard label="Results Out" value={resultsOutCount} color="text-emerald-600 dark:text-emerald-400" icon={CheckCircle2} iconColor="bg-emerald-50 dark:bg-emerald-500/10 text-emerald-600 dark:text-emerald-400" />
        <StatCard label="Postponed" value={postponedCount} color="text-amber-600 dark:text-amber-400" icon={Clock} iconColor="bg-amber-50 dark:bg-amber-500/10 text-amber-600 dark:text-amber-400" />
        <StatCard label="Pending" value={pendingCount} color="text-rose-600 dark:text-rose-400" icon={XCircle} iconColor="bg-rose-50 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400" />
      </div>

      {/* Interactive Status Filter Tabs (Horizontally Scrollable on Mobile) */}
      <div className="flex items-center gap-2 overflow-x-auto scrollbar-hide pb-0.5">
        <button
          onClick={() => setStatusFilter('ALL')}
          className={clsx(
            'shrink-0 px-3.5 py-2 rounded-xl text-xs font-semibold transition border flex items-center gap-1.5',
            statusFilter === 'ALL'
              ? 'bg-primary text-white border-primary shadow-sm'
              : 'bg-white dark:bg-[#121217] hover:border-primary/40 text-slate-600 dark:text-zinc-300 border-slate-200 dark:border-zinc-800'
          )}
        >
          <span>All Meetings</span>
          <span className="font-mono text-[11px] opacity-80">({meetings.length})</span>
        </button>
        <button
          onClick={() => setStatusFilter('YES')}
          className={clsx(
            'shrink-0 px-3.5 py-2 rounded-xl text-xs font-semibold transition border flex items-center gap-1.5',
            statusFilter === 'YES'
              ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
              : 'bg-white dark:bg-[#121217] hover:border-emerald-400 text-emerald-700 dark:text-emerald-400 border-slate-200 dark:border-zinc-800'
          )}
        >
          <CheckCircle2 className="w-3.5 h-3.5" />
          <span>Results Out</span>
          <span className="font-mono text-[11px] opacity-80">({resultsOutCount})</span>
        </button>
        <button
          onClick={() => setStatusFilter('POSTPONED')}
          className={clsx(
            'shrink-0 px-3.5 py-2 rounded-xl text-xs font-semibold transition border flex items-center gap-1.5',
            statusFilter === 'POSTPONED'
              ? 'bg-amber-600 text-white border-amber-600 shadow-sm'
              : 'bg-white dark:bg-[#121217] hover:border-amber-400 text-amber-700 dark:text-amber-400 border-slate-200 dark:border-zinc-800'
          )}
        >
          <Clock className="w-3.5 h-3.5" />
          <span>Postponed</span>
          <span className="font-mono text-[11px] opacity-80">({postponedCount})</span>
        </button>
        <button
          onClick={() => setStatusFilter('NO')}
          className={clsx(
            'shrink-0 px-3.5 py-2 rounded-xl text-xs font-semibold transition border flex items-center gap-1.5',
            statusFilter === 'NO'
              ? 'bg-slate-800 dark:bg-zinc-200 text-white dark:text-zinc-900 border-slate-800 dark:border-zinc-200 shadow-sm'
              : 'bg-white dark:bg-[#121217] hover:border-slate-400 text-slate-600 dark:text-zinc-300 border-slate-200 dark:border-zinc-800'
          )}
        >
          <XCircle className="w-3.5 h-3.5" />
          <span>Pending</span>
          <span className="font-mono text-[11px] opacity-80">({pendingCount})</span>
        </button>
      </div>

      {/* Error state */}
      {error && (
        <div className="bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/25 text-rose-700 dark:text-rose-400 rounded-2xl p-4 text-sm flex items-start gap-3">
          <XCircle className="w-5 h-5 flex-shrink-0" />
          <p>{error}</p>
        </div>
      )}

      {/* Results Container: Mobile Cards (< md) + Bounded Sticky Desktop Table (>= md) */}
      <div className="bg-white dark:bg-[#121217] border border-slate-200 dark:border-zinc-800 rounded-2xl overflow-hidden flex flex-col min-h-[360px] relative shadow-sm">
        {isRefreshing && (
          <div className="absolute top-0 inset-x-0 h-0.5 bg-gradient-to-r from-transparent via-primary to-transparent animate-pulse z-20" />
        )}
        {loading && meetings.length === 0 ? (
          <div className="flex items-center justify-center py-20 flex-1">
            <Loader text="Loading board meetings..." />
          </div>
        ) : filteredMeetings.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 px-4 text-center">
            <Calendar className="w-10 h-10 text-slate-300 dark:text-zinc-600 mb-3" />
            <p className="text-sm font-medium text-slate-600 dark:text-zinc-300">No board meetings found matching current filters.</p>
          </div>
        ) : (
          <>
            {/* Mobile Card Feed (< md) */}
            <div className="md:hidden divide-y divide-slate-100 dark:divide-zinc-800/80">
              {filteredMeetings.map((m, idx) => {
                const match = outcomeByScript[m.scrip_code]
                return (
                  <div key={`${m.scrip_code}-mob-${idx}`} className="p-4 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <a
                          href={m.URL}
                          target="_blank"
                          rel="noreferrer"
                          className="text-sm font-semibold text-slate-900 dark:text-zinc-100 hover:text-primary transition block truncate"
                        >
                          {m.Long_Name}
                        </a>
                        <div className="flex items-center gap-2 mt-1 flex-wrap">
                          <code className="text-[11px] font-mono text-slate-600 dark:text-zinc-300 bg-slate-100 dark:bg-[#09090B] border border-slate-200 dark:border-zinc-800 px-1.5 py-0.5 rounded">
                            {m.scrip_code}
                          </code>
                          {m.Industry_name && (
                            <span className="text-[11px] text-slate-400 dark:text-zinc-500 truncate">{m.Industry_name}</span>
                          )}
                        </div>
                      </div>
                      <span className="shrink-0 text-xs font-mono font-medium text-slate-600 dark:text-zinc-300 bg-slate-50 dark:bg-[#09090B] border border-slate-200 dark:border-zinc-800 px-2 py-0.5 rounded-md">
                        {m.MEETING_DATE}
                      </span>
                    </div>

                    <p className="text-xs text-slate-600 dark:text-zinc-400 leading-relaxed">{m.PURPOSE_NAME}</p>

                    <div className="flex items-center justify-between pt-1">
                      {match?.status === 'OUTCOME' ? (
                        <div className="flex items-center gap-2">
                          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-500/15 px-2.5 py-1 rounded-full border border-emerald-200 dark:border-emerald-500/25">
                            <CheckCircle2 className="w-3.5 h-3.5" /> Results Out
                          </span>
                          {match.pdfUrl && (
                            <a href={match.pdfUrl} target="_blank" rel="noreferrer" className="text-xs text-primary hover:underline inline-flex items-center gap-1 font-medium">
                              <FileText className="w-3.5 h-3.5" /> PDF
                            </a>
                          )}
                        </div>
                      ) : match?.status === 'POSTPONED' ? (
                        <div className="flex items-center gap-2">
                          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-500/15 px-2.5 py-1 rounded-full border border-amber-200 dark:border-amber-500/25">
                            <Clock className="w-3.5 h-3.5" />
                            {match.rescheduledDate ? `Postponed to ${match.rescheduledDate}` : 'Postponed'}
                          </span>
                          {match.pdfUrl && (
                            <a href={match.pdfUrl} target="_blank" rel="noreferrer" className="text-xs text-amber-600 dark:text-amber-400 hover:underline inline-flex items-center gap-1 font-medium">
                              <FileText className="w-3.5 h-3.5" /> Notice
                            </a>
                          )}
                        </div>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-zinc-400 bg-slate-100 dark:bg-[#09090B] px-2.5 py-1 rounded-full border border-slate-200 dark:border-zinc-800">
                          <XCircle className="w-3.5 h-3.5 opacity-60" /> Pending
                        </span>
                      )}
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
                    <th className="px-4 py-3 text-center whitespace-nowrap">Result Out / Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/80">
                  {filteredMeetings.map((m, idx) => {
                    const match = outcomeByScript[m.scrip_code]
                    return (
                      <tr key={`${m.scrip_code}-${idx}`} className="hover:bg-slate-50 dark:hover:bg-zinc-800/40 transition-colors">
                        <td className="px-4 py-3.5 font-mono text-xs font-semibold text-slate-700 dark:text-zinc-300 whitespace-nowrap">
                          {m.scrip_code}
                        </td>
                        <td className="px-4 py-3.5 min-w-[210px]">
                          <a
                            href={m.URL}
                            target="_blank"
                            rel="noreferrer"
                            className="font-semibold text-slate-900 dark:text-zinc-100 hover:text-primary transition-colors inline-flex items-center gap-1.5"
                          >
                            {m.Long_Name}
                          </a>
                          {m.Industry_name && (
                            <div className="text-xs text-slate-400 dark:text-zinc-500 mt-0.5">{m.Industry_name}</div>
                          )}
                        </td>
                        <td className="px-4 py-3.5 text-xs sm:text-sm text-slate-600 dark:text-zinc-400 min-w-[220px]">
                          {m.PURPOSE_NAME}
                        </td>
                        <td className="px-4 py-3.5 font-mono text-xs font-medium text-slate-800 dark:text-zinc-200 whitespace-nowrap">
                          {m.MEETING_DATE}
                        </td>
                        <td className="px-4 py-3.5 text-center whitespace-nowrap">
                          <div className="flex justify-center items-center gap-2">
                            {match?.status === 'OUTCOME' ? (
                              <>
                                <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-500/15 px-2.5 py-1 rounded-full border border-emerald-200 dark:border-emerald-500/25">
                                  <CheckCircle2 className="w-3.5 h-3.5" /> Yes
                                </div>
                                {match.pdfUrl && (
                                  <a
                                    href={match.pdfUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="p-1 text-primary hover:bg-primary/10 rounded-lg transition-colors"
                                    title="View Result PDF"
                                  >
                                    <FileText className="w-4 h-4" />
                                  </a>
                                )}
                              </>
                            ) : match?.status === 'POSTPONED' ? (
                              <>
                                <div
                                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-500/15 px-2.5 py-1 rounded-full border border-amber-200 dark:border-amber-500/25"
                                  title={match.title}
                                >
                                  <Clock className="w-3.5 h-3.5" />
                                  {match.rescheduledDate ? `Postponed to ${match.rescheduledDate}` : 'Postponed'}
                                </div>
                                {match.pdfUrl && (
                                  <a
                                    href={match.pdfUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="p-1 text-amber-600 dark:text-amber-400 hover:bg-amber-500/10 rounded-lg transition-colors"
                                    title="View Postponement Notice PDF"
                                  >
                                    <FileText className="w-4 h-4" />
                                  </a>
                                )}
                              </>
                            ) : (
                              <div className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-zinc-400 bg-slate-100 dark:bg-[#09090B] px-2.5 py-1 rounded-full border border-slate-200 dark:border-zinc-800">
                                <XCircle className="w-3.5 h-3.5 opacity-60" /> Pending
                              </div>
                            )}
                          </div>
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
