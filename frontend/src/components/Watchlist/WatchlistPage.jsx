import { useState, useMemo, useEffect, useRef, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { Plus, Upload, Search, Trash2, Star, Zap, X, ExternalLink, FileText, Mail, RefreshCw, TrendingUp, Clock, Download, Share2, Crown, LayoutGrid, List, Layers, Bell } from 'lucide-react'
import clsx from 'clsx'
import { useAuth } from '../../contexts/AuthContext'
import { useWatchlist } from '../../hooks/useWatchlist'
import { useAnnouncements } from '../../hooks/useAnnouncements'
import { useCronStatus } from '../../hooks/useCronStatus'
import { apiClient } from '../../services/apiClient'
import { getCategoryColor } from '../../utils/formatters'
import ScriptCard from './ScriptCard'
import AddScriptModal from './AddScriptModal'
import BulkUploadModal from './BulkUploadModal'
import ShareBasketModal from './ShareBasketModal'
import ScriptDrawer from './ScriptDrawer'
import EmptyState from '../Common/EmptyState'
import { SkeletonCard } from '../Common/Loader'
import PageTransition from '../Common/PageTransition'
import ConfirmDialog from '../Common/ConfirmDialog'
import UpgradePromptModal from '../Plans/UpgradePromptModal'
import toast from 'react-hot-toast'

const SORT_OPTIONS = [
  { value: 'recent',   label: 'Recently Added' },
  { value: 'name',     label: 'Name A–Z' },
  { value: 'nameDesc', label: 'Name Z–A' },
  { value: 'mostNews', label: 'Most Announcements' },
  { value: 'topGain',  label: 'Top Gainers' },
  { value: 'topLoss',  label: 'Top Losers' },
]

function AnnouncementRow({ ann }) {
  const navigate = useNavigate()
  const code = ann.scriptCode || ann.scripCode || ''
  const name = ann.scriptName || ann.companyName || code

  function goToCompany(e) {
    e.stopPropagation()
    if (code) navigate('/company-data', { state: { script: { bseCode: code, scripName: name, symbol: ann.nseSymbol || '' } } })
  }

  return (
    <div className="flex flex-col sm:flex-row sm:items-start gap-3 px-4 py-3 border-b border-border last:border-0 hover:bg-white/[0.02] transition">
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <button onClick={goToCompany}
            className="font-semibold text-textPrimary text-sm hover:text-primary transition text-left"
            title="View company data">
            {name}
          </button>
          {code && <span className="font-mono text-xs text-textMuted bg-white/5 px-1.5 py-0.5 rounded">{code}</span>}
          <span className={clsx('text-xs px-2 py-0.5 rounded-full border', getCategoryColor(ann.category))}>
            {ann.category || 'General'}
          </span>
          {ann.critical && (
            <span className="text-xs px-2 py-0.5 rounded-full bg-red-500/15 text-red-400 border border-red-500/25 font-semibold">CRITICAL</span>
          )}
        </div>
        <p className="text-sm text-textMuted mt-1 line-clamp-2">{ann.subject || ann.description}</p>
        <p className="text-xs text-textMuted/60 mt-1">{ann.datetimeIST || ann.date}</p>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        {ann.pdfUrl && (
          <a href={ann.pdfUrl} target="_blank" rel="noopener noreferrer"
             className="flex items-center gap-1 px-2.5 py-1.5 bg-primary/10 hover:bg-primary/20 text-primary border border-primary/20 rounded-lg text-xs font-medium transition">
            <FileText className="w-3.5 h-3.5" /> PDF
          </a>
        )}
        {ann.sourceUrl && (
          <a href={ann.sourceUrl} target="_blank" rel="noopener noreferrer"
             className="flex items-center gap-1 px-2.5 py-1.5 bg-white/5 hover:bg-white/10 text-textMuted border border-border rounded-lg text-xs transition">
            <ExternalLink className="w-3.5 h-3.5" /> BSE
          </a>
        )}
      </div>
    </div>
  )
}

export default function WatchlistPage() {
  const [search, setSearch]           = useState('')
  const [exchange, setExchange]       = useState('')
  const [sort, setSort]               = useState('recent')
  const [viewMode, setViewMode]       = useState('grid') // 'grid' | 'table'
  const [addOpen, setAddOpen]         = useState(false)
  const [bulkOpen, setBulkOpen]       = useState(false)
  const [shareBasketOpen, setShareBasketOpen] = useState(false)
  const [drawerScript, setDrawerScript]   = useState(null)
  const [bulkMode, setBulkMode]       = useState(false)
  const [selected, setSelected]       = useState(new Set())
  const [triggering, setTriggering]   = useState(false)
  const [clearConfirm, setClearConfirm]           = useState(false)
  const [bulkRemoveConfirm, setBulkRemoveConfirm] = useState(false)
  const [activeGroup, setActiveGroup]             = useState('')
  const cronStatus = useCronStatus()
  const { plan, isPro, isPremium, planLimits } = useAuth()
  const [upgradeModal, setUpgradeModal] = useState({ open: false, title: '', message: '', targetTier: 'pro' })

  const maxWL = planLimits?.maxWatchlist ?? 5
  const isWatchlistFull = maxWL !== Infinity && watchlist?.length >= maxWL

  function handleOpenAdd() {
    if (isWatchlistFull) {
      setUpgradeModal({
        open: true,
        title: 'Watchlist Limit Reached',
        message: `You have reached your limit of ${maxWL} scripts on the ${plan?.toUpperCase() || 'BASIC'} plan. Upgrade to Pro to track up to 50 companies with instant push notifications, or Premium for unlimited monitoring.`,
        targetTier: 'pro',
      })
      return
    }
    setAddOpen(true)
  }

  function handleOpenBulk() {
    if (isWatchlistFull) {
      setUpgradeModal({
        open: true,
        title: 'Watchlist Limit Reached',
        message: `You have reached your limit of ${maxWL} scripts on the ${plan?.toUpperCase() || 'BASIC'} plan. Upgrade to Pro to upload bulk CSV watchlists and track up to 50 scripts.`,
        targetTier: 'pro',
      })
      return
    }
    setBulkOpen(true)
  }

  function handleShareBasket() {
    if (watchlist.length === 0) {
      toast.error('Your watchlist is empty. Add at least 1 stock before sharing!')
      return
    }
    setShareBasketOpen(true)
  }

  function handleExportCsv(e) {
    if (!planLimits?.canExportCsv) {
      e.preventDefault()
      setUpgradeModal({
        open: true,
        title: 'CSV / Excel Export',
        message: 'Institutional spreadsheet exports are reserved for Pro and Premium members. Export complete watchlist holdings, LTD codes, and company notes with 1 click.',
        targetTier: 'pro',
      })
    }
  }

  const { watchlist, loading, removeScript, clearWatchlist, filtered } = useWatchlist({ search, exchange })

  const { announcements: storedAnnouncements, lastFetched } = useAnnouncements({ watchlist, autoFetch: true })

  // Build a map of code → { idSet: Set<string>, lastDate, lastSubject }
  // We track IDs so we can deduplicate when a card has both a BSE code and NSE symbol
  // (same announcement gets bumped under both keys)
  const announcementsByCode = useMemo(() => {
    const map = {}
    function bump(key, ann) {
      if (!key) return
      const id = String(ann.id || ann.newsId || '')
      if (!map[key]) map[key] = { idSet: new Set(), lastDate: null, lastSubject: null }
      if (id) map[key].idSet.add(id)
      if (!map[key].lastDate || ann.announcementDate > map[key].lastDate) {
        map[key].lastDate    = ann.announcementDate
        map[key].lastSubject = ann.subject || ann.headline || null
      }
    }
    for (const ann of storedAnnouncements) {
      bump(ann.scriptCode || ann.scripCode || '', ann)
      if (ann.nseSymbol) bump(ann.nseSymbol, ann)
    }
    return map
  }, [storedAnnouncements])

  const groups = useMemo(() => {
    const map = {}
    for (const s of watchlist) {
      const g = s.group || ''
      map[g] = (map[g] || 0) + 1
    }
    return map
  }, [watchlist])
  const groupNames = Object.keys(groups).filter(Boolean).sort()

  const groupFiltered = activeGroup
    ? filtered.filter((s) => (s.group || '') === activeGroup)
    : filtered

  const sorted = [...groupFiltered].sort((a, b) => {
    const codeA = a.ltdCode || a.bseCode || ''
    const codeB = b.ltdCode || b.bseCode || ''
    if (sort === 'name')     return (a.scriptName || '').localeCompare(b.scriptName || '')
    if (sort === 'nameDesc') return (b.scriptName || '').localeCompare(a.scriptName || '')
    if (sort === 'mostNews') {
      const symA = a.symbol || '', symB = b.symbol || ''
      const countA = new Set([...(announcementsByCode[codeA]?.idSet || []), ...(announcementsByCode[symA]?.idSet || [])]).size
      const countB = new Set([...(announcementsByCode[codeB]?.idSet || []), ...(announcementsByCode[symB]?.idSet || [])]).size
      return countB - countA
    }
    return new Date(b.addedAt || 0) - new Date(a.addedAt || 0)
  })

  function toggleSelect(id) {
    setSelected((prev) => {
      const next = new Set(prev)
      next.has(id) ? next.delete(id) : next.add(id)
      return next
    })
  }

  async function handleBulkRemove() {
    for (const id of selected) await removeScript(id)
    toast.success(`${selected.size} scripts removed`)
    setSelected(new Set())
    setBulkMode(false)
    setBulkRemoveConfirm(false)
  }

  async function handleClearAll() {
    try {
      await clearWatchlist()
      toast.success('Watchlist cleared')
    } catch {
      toast.error('Failed to clear watchlist')
    } finally {
      setClearConfirm(false)
    }
  }

  async function handleTrigger(silent = false) {
    if (watchlist.length === 0) { 
      if (!silent) toast.error('Add scripts to your watchlist first'); 
      return 
    }
    setTriggering(true)
    const triggerTime = new Date().toISOString()
    try {
      const data = await apiClient(`/api/trigger${silent === true ? '?silent=1' : ''}`, { method: 'POST' })


      window.dispatchEvent(new CustomEvent('announcements-fetched'))
      
      if (!silent) {
        if (data.total === 0) {
          toast.success('No new announcements found today')
        } else {
          const parts  = []
          if (data.bseMatched > 0) parts.push(`${data.bseMatched} BSE`)
          if (data.nseMatched > 0) parts.push(`${data.nseMatched} NSE`)
          const label  = parts.length ? `(${parts.join(' + ')})` : ''
          const notifs = [data.emailSent && 'email', data.telegramSent && 'Telegram'].filter(Boolean)
          const suffix = notifs.length ? ` — ${notifs.join(' + ')} sent!` : ''
          toast.success(`${data.total} announcement${data.total !== 1 ? 's' : ''} found ${label}${suffix}`, { duration: 5000 })
        }
      }
    } catch (e) {
      if (!silent) toast.error(`Failed to fetch: ${e.message}`)
    } finally {
      setTriggering(false)
    }
  }

  const autoTriggeredRef = useRef(false)
  useEffect(() => {
    if (!loading && watchlist.length > 0 && !autoTriggeredRef.current) {
      autoTriggeredRef.current = true
      handleTrigger(true)
    }
  }, [loading, watchlist.length]) // eslint-disable-line react-hooks/exhaustive-deps

  function fmtTime(iso) {
    if (!iso) return null
    try {
      const d = new Date(iso)
      const now = new Date()
      const isToday = d.toDateString() === now.toDateString()
      const time = d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
      if (isToday) return `Today ${time}`
      const date = d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })
      return `${date} ${time}`
    } catch { return null }
  }

  return (
    <PageTransition className="space-y-5">
      {/* ── Institutional Watchlist Hero Card ── */}
      <div className="bg-white dark:bg-[#121217] border border-slate-200 dark:border-zinc-800 rounded-2xl p-5 sm:p-6 shadow-sm">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          <div className="space-y-2">
            <div className="flex items-center gap-2.5 flex-wrap">
              <div className="w-9 h-9 rounded-xl bg-amber-500/10 border border-amber-500/25 flex items-center justify-center shrink-0">
                <Star className="w-4 h-4 text-amber-500" />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h1 className="text-xl sm:text-2xl font-display font-bold text-slate-900 dark:text-zinc-100 tracking-tight">
                    My Watchlist
                  </h1>
                  <span className={clsx(
                    'px-2.5 py-0.5 text-xs font-mono font-semibold rounded-full border inline-flex items-center gap-1.5',
                    isWatchlistFull
                      ? 'bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-500/30'
                      : 'bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-500/30'
                  )}>
                    <span>{watchlist.length} / {maxWL === Infinity ? '∞' : maxWL} scrips</span>
                    {isWatchlistFull && (
                      <span className="text-[10px] font-sans font-bold uppercase bg-amber-500/20 px-1.5 py-0.2 rounded">
                        Full
                      </span>
                    )}
                  </span>
                  {isWatchlistFull && (
                    <button
                      onClick={() => setUpgradeModal({
                        open: true,
                        title: 'Expand Watchlist Capacity',
                        message: `You've filled all ${maxWL} watchlist slots on your ${plan?.toUpperCase()} plan. Upgrade to Pro for 50 scrips or Premium for unlimited monitoring.`,
                        targetTier: 'pro'
                      })}
                      className="inline-flex items-center gap-1 px-2.5 py-0.5 text-xs font-semibold bg-amber-50 hover:bg-amber-100 dark:bg-amber-500/15 dark:hover:bg-amber-500/25 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-500/30 rounded-full transition"
                    >
                      <Crown className="w-3 h-3" />
                      <span>Upgrade</span>
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-3 mt-1 flex-wrap text-xs text-slate-500 dark:text-zinc-400">
                  <span>Real-time BSE &amp; NSE equity tracking across corporate filings</span>
                  {(cronStatus?.lastRun || lastFetched) && (
                    <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-500/20 font-mono text-[11px]">
                      <Clock className="w-3 h-3 shrink-0" />
                      Synced {fmtTime(cronStatus?.lastRun || lastFetched)}
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Action Toolbar */}
          <div className="flex items-center gap-2 flex-wrap">
            <button
              onClick={() => handleTrigger(false)}
              disabled={triggering}
              className={clsx(
                'inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold border transition',
                triggering
                  ? 'bg-amber-50 dark:bg-amber-500/10 border-amber-200 dark:border-amber-500/30 text-amber-700 dark:text-amber-400 cursor-wait'
                  : 'bg-amber-50 hover:bg-amber-100 dark:bg-amber-500/15 dark:hover:bg-amber-500/25 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-500/30'
              )}
            >
              {triggering
                ? <div className="w-3.5 h-3.5 border-2 border-amber-500 border-t-transparent rounded-full animate-spin" />
                : <Zap className="w-3.5 h-3.5" />
              }
              <span>{triggering ? 'Fetching...' : 'Fetch Latest'}</span>
            </button>

            <button
              onClick={handleOpenAdd}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-primary hover:bg-primary/90 text-white rounded-xl text-xs sm:text-sm font-semibold transition shadow-sm"
            >
              <Plus className="w-4 h-4" />
              <span>Add Script</span>
            </button>

            <button
              onClick={handleOpenBulk}
              className="inline-flex items-center gap-1.5 px-3 py-2 bg-slate-50 hover:bg-slate-100 dark:bg-[#09090B] dark:hover:bg-zinc-800/80 text-slate-700 dark:text-zinc-200 border border-slate-200 dark:border-zinc-800 rounded-xl text-xs sm:text-sm font-medium transition"
            >
              <Upload className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
              <span className="hidden sm:inline">Bulk Import</span>
            </button>

            <button
              onClick={handleShareBasket}
              disabled={watchlist.length === 0}
              title="Share your watchlist via public link"
              className="inline-flex items-center gap-1.5 px-3 py-2 bg-slate-50 hover:bg-slate-100 dark:bg-[#09090B] dark:hover:bg-zinc-800/80 text-slate-700 dark:text-zinc-200 border border-slate-200 dark:border-zinc-800 rounded-xl text-xs sm:text-sm font-medium transition disabled:opacity-45"
            >
              <Share2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              <span className="hidden sm:inline">Share</span>
            </button>

            <button
              onClick={() => { setBulkMode(!bulkMode); setSelected(new Set()) }}
              className={clsx(
                'px-3 py-2 text-xs sm:text-sm font-medium rounded-xl border transition',
                bulkMode
                  ? 'bg-primary/15 border-primary/40 text-primary'
                  : 'bg-slate-50 hover:bg-slate-100 dark:bg-[#09090B] dark:hover:bg-zinc-800/80 border-slate-200 dark:border-zinc-800 text-slate-700 dark:text-zinc-300'
              )}
            >
              {bulkMode ? 'Cancel' : 'Select'}
            </button>

            <a
              href="/api/watchlist/export"
              download
              onClick={handleExportCsv}
              className={clsx(
                'inline-flex items-center gap-1.5 px-3 py-2 border rounded-xl text-xs sm:text-sm font-medium transition',
                planLimits?.canExportCsv
                  ? 'bg-slate-50 hover:bg-slate-100 dark:bg-[#09090B] dark:hover:bg-zinc-800/80 border-slate-200 dark:border-zinc-800 text-slate-700 dark:text-zinc-300'
                  : 'border-amber-200 dark:border-amber-500/30 text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-500/10 hover:bg-amber-100 dark:hover:bg-amber-500/15'
              )}
              title={planLimits?.canExportCsv ? 'Export watchlist to CSV' : 'Pro Feature: Export to CSV'}
            >
              <Download className="w-3.5 h-3.5" />
              {!planLimits?.canExportCsv && <span className="text-[10px] font-bold uppercase">PRO</span>}
            </a>

            <a
              href="/api/email-preview"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center p-2 border border-slate-200 dark:border-zinc-800 bg-slate-50 hover:bg-slate-100 dark:bg-[#09090B] dark:hover:bg-zinc-800/80 text-slate-600 dark:text-zinc-300 rounded-xl transition"
              title="Email Digest Preview"
            >
              <Mail className="w-4 h-4" />
            </a>

            <button
              onClick={() => setClearConfirm(true)}
              disabled={watchlist.length === 0}
              title="Clear entire watchlist"
              className="inline-flex items-center gap-1.5 px-3 py-2 bg-rose-50 hover:bg-rose-100 dark:bg-rose-500/10 dark:hover:bg-rose-500/20 text-rose-700 dark:text-rose-400 border border-rose-200 dark:border-rose-500/25 rounded-xl text-xs sm:text-sm font-medium transition disabled:opacity-45"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">Clear</span>
            </button>
          </div>
        </div>

        {/* 4-Card KPI Summary Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mt-5 pt-4 border-t border-slate-100 dark:border-zinc-800/80">
          <div className="bg-slate-50 dark:bg-[#09090B] border border-slate-200/80 dark:border-zinc-800 rounded-xl px-3.5 py-2.5 flex items-center justify-between">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400">Monitored Scrips</p>
              <p className="text-lg font-mono font-bold text-slate-900 dark:text-zinc-100 mt-0.5 tabular-nums">{watchlist.length}</p>
            </div>
            <Star className="w-4 h-4 text-amber-500 shrink-0" />
          </div>
          <div className="bg-slate-50 dark:bg-[#09090B] border border-slate-200/80 dark:border-zinc-800 rounded-xl px-3.5 py-2.5 flex items-center justify-between">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400">Today&apos;s Filings</p>
              <p className="text-lg font-mono font-bold text-emerald-600 dark:text-emerald-400 mt-0.5 tabular-nums">{storedAnnouncements.length}</p>
            </div>
            <Bell className="w-4 h-4 text-emerald-500 shrink-0" />
          </div>
          <div className="bg-slate-50 dark:bg-[#09090B] border border-slate-200/80 dark:border-zinc-800 rounded-xl px-3.5 py-2.5 flex items-center justify-between">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400">Active View</p>
              <p className="text-lg font-mono font-bold text-slate-900 dark:text-zinc-100 mt-0.5 tabular-nums">{sorted.length}</p>
            </div>
            <LayoutGrid className="w-4 h-4 text-primary shrink-0" />
          </div>
          <div className="bg-slate-50 dark:bg-[#09090B] border border-slate-200/80 dark:border-zinc-800 rounded-xl px-3.5 py-2.5 flex items-center justify-between">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400">Custom Groups</p>
              <p className="text-lg font-mono font-bold text-slate-900 dark:text-zinc-100 mt-0.5 tabular-nums">{groupNames.length}</p>
            </div>
            <Layers className="w-4 h-4 text-violet-500 shrink-0" />
          </div>
        </div>
      </div>

      {/* ── Bulk action bar ── */}
      {bulkMode && selected.size > 0 && (
        <div className="flex items-center gap-3 px-4 py-3 bg-primary/10 border border-primary/30 rounded-xl shadow-sm">
          <span className="text-sm text-primary font-medium">{selected.size} selected</span>
          <button onClick={() => setBulkRemoveConfirm(true)}
            className="flex items-center gap-2 px-3 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 dark:bg-red-500/10 dark:hover:bg-red-500/20 dark:text-red-400 dark:border-red-500/25 rounded-lg text-xs font-medium transition shadow-sm">
            <Trash2 className="w-3.5 h-3.5" /> Remove Selected
          </button>
        </div>
      )}

      {/* ── Filters & View Switcher ── */}
      <div className="bg-white dark:bg-[#121217] border border-slate-200 dark:border-zinc-800 rounded-2xl p-3 flex flex-col md:flex-row items-stretch md:items-center gap-2.5 shadow-sm">
        <div className="relative flex-1">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 dark:text-zinc-500" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by script name, BSE code, or NSE symbol..."
            className="w-full bg-slate-50 dark:bg-[#09090B] border border-slate-200 dark:border-zinc-800 rounded-xl pl-10 pr-4 py-2 text-slate-900 dark:text-zinc-100 placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-primary/30 text-sm transition"
          />
        </div>
        <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
          <select
            value={exchange}
            onChange={(e) => setExchange(e.target.value)}
            className="flex-1 sm:flex-none bg-slate-50 dark:bg-[#09090B] border border-slate-200 dark:border-zinc-800 rounded-xl px-3 py-2 text-slate-800 dark:text-zinc-200 focus:outline-none focus:ring-2 focus:ring-primary/30 text-sm cursor-pointer transition"
          >
            <option value="">All Exchanges</option>
            <option value="BSE">BSE</option>
            <option value="NSE">NSE</option>
            <option value="BOTH">BOTH</option>
          </select>
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value)}
            className="flex-1 sm:flex-none bg-slate-50 dark:bg-[#09090B] border border-slate-200 dark:border-zinc-800 rounded-xl px-3 py-2 text-slate-800 dark:text-zinc-200 focus:outline-none focus:ring-2 focus:ring-primary/30 text-sm cursor-pointer transition"
          >
            {SORT_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
          <div className="flex items-center bg-slate-50 dark:bg-[#09090B] border border-slate-200 dark:border-zinc-800 rounded-xl p-1 shrink-0">
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              title="Grid View"
              className={clsx(
                'p-1.5 rounded-lg transition',
                viewMode === 'grid'
                  ? 'bg-primary text-white shadow-sm'
                  : 'text-slate-500 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100'
              )}
            >
              <LayoutGrid className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setViewMode('table')}
              title="Table View"
              className={clsx(
                'p-1.5 rounded-lg transition',
                viewMode === 'table'
                  ? 'bg-primary text-white shadow-sm'
                  : 'text-slate-500 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100'
              )}
            >
              <List className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* ── Group Tabs (Horizontally Scrollable) ── */}
      {groupNames.length > 0 && (
        <div className="flex items-center gap-2 overflow-x-auto scrollbar-hide pb-1">
          <button
            onClick={() => setActiveGroup('')}
            className={clsx(
              'shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs sm:text-sm font-medium border transition',
              activeGroup === ''
                ? 'bg-primary text-white border-primary shadow-sm'
                : 'bg-white dark:bg-[#121217] border-slate-200 dark:border-zinc-800 text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100 hover:border-primary/40'
            )}
          >
            <span>All</span>
            <span className={clsx('text-[11px] font-mono px-1.5 py-0.2 rounded-full', activeGroup === '' ? 'bg-white/20 text-white' : 'bg-slate-100 dark:bg-zinc-800 text-slate-500 dark:text-zinc-400')}>
              {watchlist.length}
            </span>
          </button>
          {groupNames.map((g) => {
            const annCount = watchlist
              .filter((s) => s.group === g)
              .reduce((sum, s) => {
                const c   = s.ltdCode || s.bseCode || ''
                const sym = s.symbol || ''
                const ids = new Set([...(announcementsByCode[c]?.idSet || []), ...(announcementsByCode[sym]?.idSet || [])])
                return sum + ids.size
              }, 0)
            return (
              <button
                key={g}
                onClick={() => setActiveGroup(activeGroup === g ? '' : g)}
                className={clsx(
                  'shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs sm:text-sm font-medium border transition',
                  activeGroup === g
                    ? 'bg-primary text-white border-primary shadow-sm'
                    : 'bg-white dark:bg-[#121217] border-slate-200 dark:border-zinc-800 text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100 hover:border-primary/40'
                )}
              >
                <span>{g}</span>
                <span className={clsx('text-[11px] font-mono', activeGroup === g ? 'text-white/80' : 'text-slate-400 dark:text-zinc-500')}>
                  {groups[g]}
                </span>
                {annCount > 0 && (
                  <span className="min-w-[18px] px-1.5 py-0.5 rounded-full text-[10px] font-mono font-bold bg-amber-100 dark:bg-amber-500/20 text-amber-700 dark:text-amber-300">
                    {annCount}
                  </span>
                )}
              </button>
            )
          })}
        </div>
      )}

      {/* ── Script Grid or Institutional Table ── */}
      {loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {[1,2,3,4,5,6,7,8].map((i) => <SkeletonCard key={i} />)}
        </div>
      ) : sorted.length === 0 ? (
        <EmptyState
          icon={Star}
          title={search || exchange || activeGroup ? 'No matching scripts' : 'Your watchlist is empty'}
          subtitle={search || exchange || activeGroup ? 'Try adjusting your filters' : 'Add your first script to start tracking announcements'}
          action={!search && !exchange && !activeGroup ? { label: 'Add Script', onClick: () => setAddOpen(true) } : undefined}
        />
      ) : viewMode === 'table' ? (
        <div className="bg-white dark:bg-[#121217] border border-slate-200 dark:border-zinc-800 rounded-2xl overflow-hidden shadow-sm">
          <div className="px-4 py-2.5 border-b border-slate-200 dark:border-zinc-800 flex items-center justify-between text-xs text-slate-500 dark:text-zinc-400">
            <span className="font-mono">{sorted.length} script{sorted.length !== 1 ? 's' : ''} displayed</span>
            <span>Click any row to inspect filings &amp; edit notes</span>
          </div>
          <div className="overflow-auto max-h-[68vh] overscroll-contain">
            <table className="w-full text-left border-collapse min-w-[680px]">
              <thead className="sticky top-0 z-10 bg-slate-100 dark:bg-[#16161D] border-b border-slate-200 dark:border-zinc-800 text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-zinc-400">
                <tr>
                  {bulkMode && <th className="w-10 px-4 py-3 text-center">Sel</th>}
                  <th className="px-4 py-3">Company / Script</th>
                  <th className="px-4 py-3">Identifiers</th>
                  <th className="px-4 py-3">Exchange</th>
                  <th className="px-4 py-3">Group</th>
                  <th className="px-4 py-3 text-right">Today&apos;s Filings</th>
                  <th className="px-4 py-3">Latest Headline</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/80 text-sm">
                {sorted.map((script) => {
                  const code = script.ltdCode || script.bseCode || ''
                  const sym  = script.symbol  || ''
                  const bseSt = announcementsByCode[code] || {}
                  const nseSt = announcementsByCode[sym]  || {}
                  const mergedIds = new Set([...(bseSt.idSet || []), ...(nseSt.idSet || [])])
                  const count = mergedIds.size
                  const lastDate  = (bseSt.lastDate || '') > (nseSt.lastDate || '') ? bseSt.lastDate : (nseSt.lastDate || bseSt.lastDate)
                  const lastSubject = (bseSt.lastDate || '') > (nseSt.lastDate || '') ? bseSt.lastSubject : (nseSt.lastSubject || bseSt.lastSubject)
                  const isSel = selected.has(script.id)
                  return (
                    <tr
                      key={script.id}
                      onClick={() => bulkMode ? toggleSelect(script.id) : setDrawerScript(script)}
                      className={clsx(
                        'cursor-pointer transition-colors hover:bg-slate-50 dark:hover:bg-zinc-800/40',
                        isSel && 'bg-primary/5 dark:bg-primary/10'
                      )}
                    >
                      {bulkMode && (
                        <td className="px-4 py-3 text-center">
                          <input
                            type="checkbox"
                            checked={isSel}
                            onChange={() => toggleSelect(script.id)}
                            onClick={(e) => e.stopPropagation()}
                            className="rounded border-slate-300 dark:border-zinc-700 text-primary focus:ring-primary/40"
                          />
                        </td>
                      )}
                      <td className="px-4 py-3 font-semibold text-slate-900 dark:text-zinc-100 max-w-[240px]">
                        <div className="truncate">{script.scriptName || sym || code}</div>
                        {script.notes && <div className="text-[11px] font-normal text-slate-400 dark:text-zinc-500 truncate mt-0.5">{script.notes}</div>}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-600 dark:text-zinc-300 whitespace-nowrap">
                        {[sym, code].filter(Boolean).join(' · ') || '—'}
                      </td>
                      <td className="px-4 py-3">
                        <span className="px-2 py-0.5 text-[11px] font-mono font-semibold rounded-md bg-slate-100 dark:bg-[#09090B] border border-slate-200 dark:border-zinc-800 text-slate-700 dark:text-zinc-300">
                          {script.exchange || 'BSE'}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-500 dark:text-zinc-400">
                        {script.group || <span className="opacity-40">—</span>}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {count > 0 ? (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-mono font-bold bg-amber-100 dark:bg-amber-500/20 text-amber-700 dark:text-amber-300">
                            {count}
                          </span>
                        ) : (
                          <span className="text-xs font-mono text-slate-400 dark:text-zinc-600">0</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600 dark:text-zinc-400 max-w-[280px]">
                        {lastSubject ? (
                          <div>
                            <p className="truncate text-slate-800 dark:text-zinc-200">{lastSubject}</p>
                            {lastDate && <p className="text-[10px] font-mono text-slate-400 dark:text-zinc-500 mt-0.5">{fmtTime(lastDate)}</p>}
                          </div>
                        ) : (
                          <span className="text-slate-400 dark:text-zinc-600">No filings today</span>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <>
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-zinc-400 px-0.5">
            <span className="font-mono">{sorted.length} script{sorted.length !== 1 ? 's' : ''} shown</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {sorted.map((script) => {
              const code = script.ltdCode || script.bseCode || ''
              const sym  = script.symbol  || ''
              const bseSt = announcementsByCode[code] || {}
              const nseSt = announcementsByCode[sym]  || {}
              const mergedIds = new Set([...(bseSt.idSet || []), ...(nseSt.idSet || [])])
              const lastDate  = (bseSt.lastDate || '') > (nseSt.lastDate || '') ? bseSt.lastDate : (nseSt.lastDate || bseSt.lastDate)
              const annStats = {
                count:       mergedIds.size,
                lastDate,
                lastSubject: (bseSt.lastDate || '') > (nseSt.lastDate || '') ? bseSt.lastSubject : (nseSt.lastSubject || bseSt.lastSubject),
              }
              return (
                <ScriptCard
                  key={script.id}
                  script={script}
                  annStats={annStats}
                  onOpenDrawer={setDrawerScript}
                  bulkMode={bulkMode}
                  isSelected={selected.has(script.id)}
                  onSelect={toggleSelect}
                />
              )
            })}
          </div>
        </>
      )}

      <AddScriptModal isOpen={addOpen} onClose={() => setAddOpen(false)} />
      <BulkUploadModal isOpen={bulkOpen} onClose={() => setBulkOpen(false)} />
      <ShareBasketModal isOpen={shareBasketOpen} onClose={() => setShareBasketOpen(false)} watchlist={watchlist} />
      <ScriptDrawer script={drawerScript} onClose={() => setDrawerScript(null)} />

      <ConfirmDialog isOpen={bulkRemoveConfirm} title="Remove Scripts"
        message={`Remove ${selected.size} selected scripts from your watchlist?`}
        confirmLabel="Remove" onConfirm={handleBulkRemove} onCancel={() => setBulkRemoveConfirm(false)} danger />
      <ConfirmDialog isOpen={clearConfirm} title="Clear Watchlist"
        message="This will permanently remove all scripts from your watchlist."
        confirmLabel="Clear All" onConfirm={handleClearAll} onCancel={() => setClearConfirm(false)} danger />

      <UpgradePromptModal
        isOpen={upgradeModal.open}
        onClose={() => setUpgradeModal(prev => ({ ...prev, open: false }))}
        title={upgradeModal.title}
        message={upgradeModal.message}
        targetTier={upgradeModal.targetTier}
      />
    </PageTransition>
  )
}
