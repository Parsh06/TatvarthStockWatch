import { useState, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import { X, ExternalLink, FileText, Bell, BarChart2 } from 'lucide-react'
import clsx from 'clsx'
import { getExchangeColor, formatRelativeDate, getCategoryColor } from '../../utils/formatters'
import { updateScript } from '../../services/watchlistService'
import { FIREBASE_ENABLED } from '../../services/firebase'
import { fetchBSEAnnouncements } from '../../services/announcementService'
import { useAuth } from '../../contexts/AuthContext'
import { SkeletonAnnouncementCard } from '../Common/Loader'
import toast from 'react-hot-toast'
import { apiClient } from '../../services/apiClient'

async function loadAnnouncementsForScript(ltdCode, symbol) {
  if (!ltdCode && !symbol) return []
  if (!FIREBASE_ENABLED) {
    const fetches = []
    if (ltdCode) fetches.push(apiClient(`/api/announcements?scriptCode=${encodeURIComponent(ltdCode)}`).then(j => j.data || []))
    if (symbol && symbol !== ltdCode) fetches.push(apiClient(`/api/announcements?scriptCode=${encodeURIComponent(symbol)}`).then(j => j.data || []))
    const results = await Promise.all(fetches)
    const seen = new Set(); const merged = []
    for (const ann of results.flat()) {
      if (!seen.has(ann.id)) { seen.add(ann.id); merged.push(ann) }
    }
    return merged.sort((a, b) => (b.announcementDate || '').localeCompare(a.announcementDate || '')).slice(0, 20)
  }
  return fetchBSEAnnouncements(ltdCode).then(d => (Array.isArray(d) ? d : []).slice(0, 20))
}

export default function ScriptDrawer({ script, onClose }) {
  const navigate = useNavigate()
  const { currentUser } = useAuth()
  const [announcements, setAnnouncements] = useState([])
  const [annLoading, setAnnLoading]       = useState(false)
  const [notes, setNotes]                 = useState(script?.notes || '')
  const [savingNotes, setSavingNotes]     = useState(false)

  const isOpen = !!script
  const code   = script?.ltdCode || script?.bseCode || ''
  const symbol = script?.symbol  || ''

  // Escape to close
  useEffect(() => {
    function handleKey(e) { if (e.key === 'Escape') onClose() }
    if (isOpen) document.addEventListener('keydown', handleKey)
    return () => document.removeEventListener('keydown', handleKey)
  }, [isOpen, onClose])

  // Lock body scroll while open
  useEffect(() => {
    if (!isOpen) return
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = prevOverflow }
  }, [isOpen])

  // Fetch announcements
  useEffect(() => {
    if (!script) return
    setNotes(script.notes || '')
    setAnnouncements([])

    setAnnLoading(true)
    loadAnnouncementsForScript(code, symbol)
      .then(setAnnouncements).catch(() => setAnnouncements([]))
      .finally(() => setAnnLoading(false))
  }, [script?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  async function handleNotesSave() {
    if (!currentUser || !script) return
    setSavingNotes(true)
    try {
      await updateScript(currentUser.uid, script.id, { notes })
      toast.success('Notes saved')
    } catch { toast.error('Failed to save notes') }
    finally { setSavingNotes(false) }
  }

  if (!isOpen) return null

  return createPortal(
    <div
      className="fixed inset-0 z-[60] flex flex-col justify-end sm:flex-row sm:justify-end"
      role="dialog"
      aria-modal="true"
    >
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-black/65 backdrop-blur-sm"
        onClick={onClose}
      />

      {/* Responsive Slide-Over Drawer (Mobile bottom sheet / Desktop 540px right panel) */}
      <div
        className="relative z-10 w-full sm:w-[540px] max-w-full h-[92dvh] sm:h-[100dvh] bg-white dark:bg-[#121217] border-t sm:border-t-0 sm:border-l border-slate-200 dark:border-zinc-800 rounded-t-3xl sm:rounded-t-none sm:rounded-l-3xl shadow-2xl flex flex-col overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        {/* Mobile grab bar */}
        <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0">
          <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-zinc-700" />
        </div>

        {/* Sticky Header */}
        <div className="flex items-start justify-between px-5 py-4 border-b border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-[#16161D] shrink-0">
          <div className="min-w-0 flex-1 pr-3">
            <h2 className="font-bold font-display text-textPrimary leading-snug truncate text-base sm:text-lg">
              {script?.scriptName}
            </h2>
            <div className="flex items-center gap-2 mt-1.5 flex-wrap">
              {code   && <code className="text-xs font-mono text-blue-700 bg-blue-50 border border-blue-200 dark:text-blue-400 dark:bg-blue-500/15 dark:border-blue-500/30 px-2 py-0.5 rounded">{code}</code>}
              {symbol && <code className="text-xs font-mono text-amber-700 bg-amber-50 border border-amber-200 dark:text-amber-400 dark:bg-amber-500/15 dark:border-amber-500/30 px-2 py-0.5 rounded">{symbol}</code>}
              <span className={clsx('text-[11px] font-bold px-2 py-0.5 rounded-full border uppercase', getExchangeColor(script?.exchange))}>
                {script?.exchange || 'BSE'}
              </span>
              {script?.group && (
                <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-[#18181F] border border-slate-200 dark:border-zinc-700 text-textMuted">
                  {script.group}
                </span>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close drawer"
            className="min-w-[40px] min-h-[40px] rounded-xl text-textMuted hover:bg-slate-200/70 dark:hover:bg-white/10 hover:text-textPrimary transition-colors flex items-center justify-center shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Single Clean Scrollable Body */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-5 space-y-6">
          {/* Quick Action CTA */}
          <div className="flex gap-3">
            <button
              type="button"
              onClick={() => {
                onClose()
                navigate('/company-data', { state: { script: { bseCode: code, scripName: script?.scriptName, symbol } } })
              }}
              className="w-full flex items-center justify-center gap-2 py-2.5 bg-primary hover:bg-primaryHover text-white rounded-xl text-xs font-semibold transition shadow-sm"
            >
              <BarChart2 className="w-4 h-4" /> Open Full Company Financials &amp; Shareholding
            </button>
          </div>

          {/* Notes */}
          <div>
            <label className="block text-[11px] font-bold text-textMuted uppercase tracking-wider mb-2">My Thesis &amp; Notes</label>
            <textarea
              value={notes}
              onChange={e => setNotes(e.target.value)}
              onBlur={handleNotesSave}
              placeholder="Add personal notes, target levels, or trigger reminders…"
              rows={3}
              className="w-full bg-slate-50 dark:bg-[#09090B] border border-slate-200 dark:border-zinc-800 rounded-xl px-3.5 py-3 text-textPrimary placeholder:text-textMuted/60 focus:outline-none focus:border-primary text-sm resize-none transition"
            />
            {savingNotes && <p className="text-xs text-primary mt-1.5 animate-pulse">Saving changes…</p>}
          </div>

          {/* Recent Announcements */}
          <div>
            <div className="flex items-center gap-2 mb-3">
              <h3 className="text-[11px] font-bold text-textMuted uppercase tracking-wider">Recent Corporate Filings</h3>
              {!annLoading && announcements.length > 0 && (
                <span className="px-2 py-0.5 bg-amber-50 text-amber-800 border border-amber-200 dark:bg-amber-500/15 dark:text-amber-400 dark:border-amber-500/30 text-[10px] font-mono font-bold rounded-full">
                  {announcements.length}
                </span>
              )}
            </div>

            {annLoading ? (
              <div className="space-y-2.5">
                {[1, 2, 3].map(i => <SkeletonAnnouncementCard key={i} />)}
              </div>
            ) : announcements.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-8 px-4 bg-slate-50 dark:bg-[#09090B] border border-dashed border-slate-200 dark:border-zinc-800 rounded-2xl text-center">
                <Bell className="w-6 h-6 text-textMuted/40 mb-2" />
                <p className="text-sm font-semibold text-textPrimary mb-0.5">No announcements found</p>
                <p className="text-xs text-textMuted">Use <strong>Fetch Latest</strong> on the watchlist to sync today&apos;s filings</p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {announcements.map(a => (
                  <div
                    key={a.id}
                    className="bg-slate-50 dark:bg-[#18181F] border border-slate-200 dark:border-zinc-800 rounded-xl p-3.5 hover:border-primary/40 transition-colors"
                  >
                    <div className="flex items-start gap-3">
                      <div className={clsx('w-1 rounded-full self-stretch shrink-0', a.exchange === 'NSE' ? 'bg-amber-500' : 'bg-primary')} style={{ minHeight: 32 }} />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap mb-1.5">
                          <span className={clsx(
                            'text-[10px] font-bold px-1.5 py-0.5 rounded uppercase tracking-wider',
                            a.exchange === 'NSE'
                              ? 'bg-amber-50 text-amber-800 dark:bg-amber-500/15 dark:text-amber-400'
                              : 'bg-blue-50 text-blue-700 dark:bg-blue-500/15 dark:text-blue-400'
                          )}>
                            {a.exchange || 'BSE'}
                          </span>
                          {a.category && (
                            <span className={clsx('text-[10px] font-semibold px-1.5 py-0.5 rounded border', getCategoryColor(a.category))}>
                              {a.category}
                            </span>
                          )}
                        </div>
                        <p className="text-sm text-textPrimary line-clamp-2 leading-relaxed">
                          {a.subject || a.headline || a.description}
                        </p>
                        <p className="text-xs font-mono text-textMuted mt-1.5">
                          {a.datetimeIST || formatRelativeDate(a.announcementDate || a.date)}
                        </p>
                      </div>
                      <div className="flex flex-col gap-1.5 shrink-0">
                        {a.pdfUrl && (
                          <a href={a.pdfUrl} target="_blank" rel="noopener noreferrer"
                             className="p-2 text-textMuted hover:text-primary hover:bg-primary/10 transition-colors rounded-lg" title="View PDF">
                            <FileText className="w-4 h-4" />
                          </a>
                        )}
                        {a.sourceUrl && (
                          <a href={a.sourceUrl} target="_blank" rel="noopener noreferrer"
                             className="p-2 text-textMuted hover:text-primary hover:bg-slate-200/70 dark:hover:bg-white/10 transition-colors rounded-lg" title="View on Exchange">
                            <ExternalLink className="w-4 h-4" />
                          </a>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body
  )
}
