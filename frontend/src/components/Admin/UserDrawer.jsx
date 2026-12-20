import { useState, useEffect, useCallback, useRef } from 'react'
import { createPortal } from 'react-dom'
import { motion } from 'framer-motion'
import {
  X, Star, Bell, Smartphone, Tag, Loader2, Trash2, RefreshCw,
  CheckCircle2, UserCheck, ShieldAlert, Crown, Sparkles, Send,
  SlidersHorizontal, Users, AlertTriangle, Receipt, Calendar, ShieldCheck,
  Edit3
} from 'lucide-react'
import { apiClient } from '../../services/apiClient'
import { useAdminAuth } from '../../hooks/useAdminAuth'
import RejectUserModal from './RejectUserModal'
import PlanEditModal from './PlanEditModal'
import RoleEditModal from './RoleEditModal'
import clsx from 'clsx'
import toast from 'react-hot-toast'

/** Watchlist sub-panel */
function WatchlistSubPanel({ uid, canWrite, onDelete }) {
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let mounted = true
    setLoading(true)
    apiClient(`/api/admin/users/${uid}/watchlist`)
      .then(d => { if (mounted) setItems(d.watchlist || []) })
      .catch(() => {})
      .finally(() => { if (mounted) setLoading(false) })
    return () => { mounted = false }
  }, [uid])

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center py-10 text-textMuted gap-2">
        <Loader2 className="w-5 h-5 animate-spin text-primary" />
        <span className="text-xs">Loading watchlist scripts…</span>
      </div>
    )
  }

  if (!items.length) {
    return (
      <div className="rounded-xl border border-dashed border-slate-200 dark:border-zinc-800 p-8 text-center">
        <Star className="w-6 h-6 text-textMuted/40 mx-auto mb-2" />
        <p className="text-sm font-medium text-textPrimary">No watchlist scripts</p>
        <p className="text-xs text-textMuted mt-0.5">This user hasn&apos;t added any BSE/NSE stocks yet.</p>
      </div>
    )
  }

  return (
    <div className="space-y-2.5">
      {items.map(item => {
        const exchange = item.exchange || 'BOTH'
        const code = item.ltdCode || item.bseCode || item.nseSymbol || '—'
        return (
          <div
            key={item.id}
            className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-slate-50 dark:bg-[#18181F] border border-slate-200 dark:border-zinc-800 hover:border-slate-300 dark:hover:border-zinc-700 transition-colors group"
          >
            <div className="flex items-center gap-3 min-w-0">
              <span className={clsx(
                'px-2 py-0.5 rounded-md font-mono text-[10px] font-bold border shrink-0 uppercase',
                exchange === 'NSE'
                  ? 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-primary/15 dark:text-blue-400 dark:border-primary/30'
                  : exchange === 'BSE'
                  ? 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-500/15 dark:text-amber-400 dark:border-amber-500/30'
                  : 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-400 dark:border-emerald-500/30'
              )}>
                {exchange}
              </span>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-textPrimary truncate">{item.scriptName || 'Unknown'}</p>
                <p className="text-xs font-mono text-textMuted truncate">{code}</p>
              </div>
            </div>
            {canWrite && (
              <button
                type="button"
                onClick={() => {
                  if (window.confirm(`Remove "${item.scriptName}" from this user's watchlist?`)) {
                    apiClient(`/api/admin/users/${uid}/watchlist/${item.id}`, { method: 'DELETE' })
                      .then(() => {
                        setItems(prev => prev.filter(i => i.id !== item.id))
                        toast.success('Watchlist entry removed')
                        onDelete?.()
                      })
                      .catch(e => toast.error(e.message || 'Failed to delete'))
                  }
                }}
                className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-textMuted sm:opacity-60 sm:group-hover:opacity-100 hover:text-danger hover:bg-danger/10 transition-all shrink-0"
                title="Remove entry"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
          </div>
        )
      })}
    </div>
  )
}

/** Push devices sub-panel */
function DevicesSubPanel({ uid, canWrite }) {
  const [devices, setDevices] = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let mounted = true
    setLoading(true)
    apiClient(`/api/admin/users/${uid}/devices`)
      .then(d => { if (mounted) setDevices(d.devices || []) })
      .catch(() => {})
      .finally(() => { if (mounted) setLoading(false) })
    return () => { mounted = false }
  }, [uid])

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center py-10 text-textMuted gap-2">
        <Loader2 className="w-5 h-5 animate-spin text-primary" />
        <span className="text-xs">Loading push endpoints…</span>
      </div>
    )
  }

  if (!devices.length) {
    return (
      <div className="rounded-xl border border-dashed border-slate-200 dark:border-zinc-800 p-8 text-center">
        <Smartphone className="w-6 h-6 text-textMuted/40 mx-auto mb-2" />
        <p className="text-sm font-medium text-textPrimary">No registered push devices</p>
        <p className="text-xs text-textMuted mt-0.5">This user has not subscribed to Web Push alerts yet.</p>
      </div>
    )
  }

  return (
    <div className="space-y-2.5">
      {devices.map(d => {
        const addedDate = d.createdAt
          ? new Date(d.createdAt?.seconds ? d.createdAt.seconds * 1000 : d.createdAt).toLocaleDateString('en-IN')
          : '—'
        const lastSeenDate = d.lastSeenAt
          ? new Date(d.lastSeenAt?.seconds ? d.lastSeenAt.seconds * 1000 : d.lastSeenAt).toLocaleDateString('en-IN')
          : null
        return (
          <div
            key={d.id}
            className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-slate-50 dark:bg-[#18181F] border border-slate-200 dark:border-zinc-800 hover:border-slate-300 dark:hover:border-zinc-700 transition-colors group"
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-lg bg-primary/10 border border-primary/20 flex items-center justify-center shrink-0">
                <Smartphone className="w-4 h-4 text-primary" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-textPrimary truncate font-mono">{d.deviceId || d.id}</p>
                <p className="text-xs text-textMuted truncate">
                  {d.platform || 'Web'} · Added {addedDate}{lastSeenDate ? ` · Active ${lastSeenDate}` : ''}
                </p>
              </div>
            </div>
            {canWrite && (
              <button
                type="button"
                onClick={() => {
                  if (window.confirm('Remove this push device?')) {
                    apiClient(`/api/admin/users/${uid}/devices/${d.id}`, { method: 'DELETE' })
                      .then(() => {
                        setDevices(prev => prev.filter(x => x.id !== d.id))
                        toast.success('Device removed')
                      })
                      .catch(e => toast.error(e.message || 'Failed to delete'))
                  }
                }}
                className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-textMuted sm:opacity-60 sm:group-hover:opacity-100 hover:text-danger hover:bg-danger/10 transition-all shrink-0"
                title="Remove device"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
          </div>
        )
      })}
    </div>
  )
}

/** Recent alerts sub-panel */
function AlertsSubPanel({ uid }) {
  const [alerts, setAlerts] = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let mounted = true
    setLoading(true)
    apiClient(`/api/admin/users/${uid}/alerts?limit=25`)
      .then(d => { if (mounted) setAlerts(d.alerts || []) })
      .catch(() => {})
      .finally(() => { if (mounted) setLoading(false) })
    return () => { mounted = false }
  }, [uid])

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center py-10 text-textMuted gap-2">
        <Loader2 className="w-5 h-5 animate-spin text-primary" />
        <span className="text-xs">Loading alert history…</span>
      </div>
    )
  }

  if (!alerts.length) {
    return (
      <div className="rounded-xl border border-dashed border-slate-200 dark:border-zinc-800 p-8 text-center">
        <Bell className="w-6 h-6 text-textMuted/40 mx-auto mb-2" />
        <p className="text-sm font-medium text-textPrimary">No recent alerts</p>
        <p className="text-xs text-textMuted mt-0.5">Triggered announcement and IPO alerts appear here.</p>
      </div>
    )
  }

  return (
    <div className="space-y-2.5">
      {alerts.map(a => {
        const ts = a.timestamp?.seconds
          ? new Date(a.timestamp.seconds * 1000).toLocaleString('en-IN')
          : a.timestamp
            ? new Date(a.timestamp).toLocaleString('en-IN')
            : '—'
        return (
          <div key={a.id} className="px-4 py-3 rounded-xl bg-slate-50 dark:bg-[#18181F] border border-slate-200 dark:border-zinc-800 space-y-1">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-bold text-textPrimary truncate">{a.scriptName || a.companyName || 'Market Alert'}</p>
              <span className="text-[10px] font-mono text-textMuted shrink-0">{ts}</span>
            </div>
            <p className="text-xs text-textSecondary line-clamp-2">{a.subject || a.category || '—'}</p>
          </div>
        )
      })}
    </div>
  )
}

/** Family PANs sub-panel */
function FamilyPansSubPanel({ uid, canWrite, onCountChange }) {
  const [applicants, setApplicants] = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let mounted = true
    setLoading(true)
    apiClient(`/api/admin/users/${uid}/applicants`)
      .then(d => {
        if (mounted) {
          const list = d.applicants || []
          setApplicants(list)
          onCountChange?.(list.length)
        }
      })
      .catch(() => {})
      .finally(() => { if (mounted) setLoading(false) })
    return () => { mounted = false }
  }, [uid, onCountChange])

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center py-10 text-textMuted gap-2">
        <Loader2 className="w-5 h-5 animate-spin text-primary" />
        <span className="text-xs">Loading encrypted Family PAN slots…</span>
      </div>
    )
  }

  if (!applicants.length) {
    return (
      <div className="rounded-xl border border-dashed border-slate-200 dark:border-zinc-800 p-8 text-center">
        <Users className="w-6 h-6 text-textMuted/40 mx-auto mb-2" />
        <p className="text-sm font-medium text-textPrimary">No saved Family PAN applicants</p>
        <p className="text-xs text-textMuted mt-0.5">Saved masked PANs for IPO auto-verification appear here.</p>
      </div>
    )
  }

  return (
    <div className="space-y-2.5">
      {applicants.map(app => (
        <div
          key={app.id}
          className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-slate-50 dark:bg-[#18181F] border border-slate-200 dark:border-zinc-800 hover:border-slate-300 dark:hover:border-zinc-700 transition-colors group"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-primary/10 border border-primary/20 flex items-center justify-center shrink-0">
              <Users className="w-4 h-4 text-primary" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-textPrimary truncate">{app.name || 'Unnamed Applicant'}</p>
              <p className="text-xs font-mono text-textMuted tracking-wider">{app.maskedPan}</p>
            </div>
          </div>
          {canWrite && (
            <button
              type="button"
              onClick={() => {
                if (window.confirm(`Remove Family PAN "${app.name}" (${app.maskedPan})?`)) {
                  apiClient(`/api/admin/users/${uid}/applicants/${app.id}`, { method: 'DELETE' })
                    .then(() => {
                      setApplicants(prev => {
                        const next = prev.filter(x => x.id !== app.id)
                        onCountChange?.(next.length)
                        return next
                      })
                      toast.success('Family PAN removed')
                    })
                    .catch(e => toast.error(e.message || 'Failed to remove PAN'))
                }
              }}
              className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-textMuted sm:opacity-60 sm:group-hover:opacity-100 hover:text-danger hover:bg-danger/10 transition-all shrink-0"
              title="Remove Family PAN"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
        </div>
      ))}
    </div>
  )
}

/** Super-Controls sub-panel: AI Quota, Notification Prefs, Direct Message, Permanent Delete */
function ControlsSubPanel({ userDetail, canWrite, onRefreshDetail, onDeleted }) {
  const uid = userDetail.uid
  const [resettingAi, setResettingAi] = useState(false)
  const [savingPrefs, setSavingPrefs] = useState(false)
  const [sendingMsg, setSendingMsg] = useState(false)
  const [deletingUser, setDeletingUser] = useState(false)
  const [confirmDeleteEmail, setConfirmDeleteEmail] = useState('')

  const [prefsForm, setPrefsForm] = useState({
    notifyWatchlist: userDetail.prefs?.notifyWatchlist !== false,
    notifyAllAnnouncements: userDetail.prefs?.notifyAllAnnouncements === true,
    notifyIpoAllotment: userDetail.prefs?.notifyIpoAllotment !== false,
    notifyIpoClosing: userDetail.prefs?.notifyIpoClosing !== false,
    telegramEnabled: userDetail.prefs?.telegramEnabled !== false,
    telegramChatId: userDetail.prefs?.telegramChatId || '',
  })

  useEffect(() => {
    setPrefsForm({
      notifyWatchlist: userDetail.prefs?.notifyWatchlist !== false,
      notifyAllAnnouncements: userDetail.prefs?.notifyAllAnnouncements === true,
      notifyIpoAllotment: userDetail.prefs?.notifyIpoAllotment !== false,
      notifyIpoClosing: userDetail.prefs?.notifyIpoClosing !== false,
      telegramEnabled: userDetail.prefs?.telegramEnabled !== false,
      telegramChatId: userDetail.prefs?.telegramChatId || '',
    })
  }, [userDetail.uid, userDetail.prefs])

  const [msgTitle, setMsgTitle] = useState('StockWatch Support Notice')
  const [msgBody, setMsgBody] = useState('')
  const [usePush, setUsePush] = useState(true)
  const [useTelegram, setUseTelegram] = useState(true)

  const handleResetAi = async () => {
    setResettingAi(true)
    try {
      await apiClient(`/api/admin/users/${uid}/reset-ai-quota`, { method: 'POST' })
      toast.success('Today AI quota reset to 0')
      onRefreshDetail?.()
    } catch (e) {
      toast.error(e.message || 'Failed to reset AI quota')
    } finally {
      setResettingAi(false)
    }
  }

  const handleSavePrefs = async (e) => {
    e.preventDefault()
    setSavingPrefs(true)
    try {
      await apiClient(`/api/admin/users/${uid}/prefs`, {
        method: 'PATCH',
        body: JSON.stringify(prefsForm),
      })
      toast.success('User notification preferences updated')
      onRefreshDetail?.()
    } catch (err) {
      toast.error(err.message || 'Failed to save preferences')
    } finally {
      setSavingPrefs(false)
    }
  }

  const handleSendDirect = async (e) => {
    e.preventDefault()
    if (!msgBody.trim()) return toast.error('Enter a message body')
    const channels = []
    if (usePush) channels.push('push')
    if (useTelegram) channels.push('telegram')
    if (!channels.length) return toast.error('Select at least one channel')

    setSendingMsg(true)
    try {
      const res = await apiClient(`/api/admin/users/${uid}/notify`, {
        method: 'POST',
        body: JSON.stringify({ title: msgTitle, body: msgBody, channels }),
      })
      const pushSent = res?.result?.push?.sent ?? 0
      const tgSent = res?.result?.telegram?.sent
      toast.success(`Dispatched (Push: ${pushSent}, Telegram: ${tgSent ? 'Sent' : 'Skipped'})`)
      setMsgBody('')
    } catch (err) {
      toast.error(err.message || 'Failed to send notification')
    } finally {
      setSendingMsg(false)
    }
  }

  const handlePermanentDelete = async () => {
    if (confirmDeleteEmail.trim().toLowerCase() !== String(userDetail.email || '').toLowerCase()) {
      return toast.error('Type user email exactly to confirm permanent deletion')
    }
    setDeletingUser(true)
    try {
      await apiClient(`/api/admin/users/${uid}`, { method: 'DELETE' })
      toast.success('User permanently deleted across Auth, Firestore & MongoDB')
      onDeleted?.()
    } catch (err) {
      toast.error(err.message || 'Permanent deletion failed')
    } finally {
      setDeletingUser(false)
    }
  }

  const aiCount = userDetail.dailyAiUsage?.count ?? 0
  const aiDate = userDetail.dailyAiUsage?.date || 'Today'

  return (
    <div className="space-y-4">
      {/* AI Quota Counter */}
      <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#18181F] border border-slate-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-bold text-textPrimary flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-primary" />
            Daily AI Usage ({aiDate})
          </p>
          <p className="text-xs text-textMuted mt-0.5">
            Used <span className="font-mono font-semibold text-textPrimary">{aiCount}</span> analyses today
          </p>
        </div>
        {canWrite && (
          <button
            type="button"
            onClick={handleResetAi}
            disabled={resettingAi}
            className="px-3.5 py-2 rounded-lg bg-primary/10 hover:bg-primary/20 text-primary border border-primary/30 text-xs font-semibold transition flex items-center gap-1.5 disabled:opacity-50"
          >
            {resettingAi ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
            <span>Reset Quota</span>
          </button>
        )}
      </div>

      {/* Notification Preferences Editor */}
      <form onSubmit={handleSavePrefs} className="p-4 rounded-xl bg-slate-50 dark:bg-[#18181F] border border-slate-200 dark:border-zinc-800 space-y-3">
        <p className="text-xs font-bold text-textPrimary flex items-center gap-1.5">
          <SlidersHorizontal className="w-3.5 h-3.5 text-emerald-500" />
          Edit Notification Preferences
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
          {[
            ['notifyWatchlist', 'Watchlist Alerts'],
            ['notifyAllAnnouncements', 'All Market Filings'],
            ['notifyIpoAllotment', 'IPO Allotment'],
            ['notifyIpoClosing', 'IPO Closing'],
            ['telegramEnabled', 'Telegram Bot'],
          ].map(([k, label]) => (
            <label key={k} className="flex items-center gap-2.5 p-2 rounded-lg bg-white dark:bg-[#121217] border border-slate-200 dark:border-zinc-800 cursor-pointer text-textSecondary">
              <input
                type="checkbox"
                checked={prefsForm[k]}
                onChange={e => setPrefsForm(prev => ({ ...prev, [k]: e.target.checked }))}
                disabled={!canWrite}
                className="rounded border-slate-300 dark:border-zinc-700 text-primary w-4 h-4"
              />
              <span className="text-xs font-medium text-textPrimary">{label}</span>
            </label>
          ))}
        </div>

        <div>
          <label className="text-[11px] font-semibold text-textMuted uppercase tracking-wider block mb-1.5">Telegram Chat ID</label>
          <input
            type="text"
            placeholder="e.g. 123456789"
            value={prefsForm.telegramChatId}
            onChange={e => setPrefsForm(prev => ({ ...prev, telegramChatId: e.target.value }))}
            disabled={!canWrite}
            className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-[#09090B] border border-slate-200 dark:border-zinc-800 rounded-lg text-textPrimary focus:outline-none focus:border-primary"
          />
        </div>

        {canWrite && (
          <button
            type="submit"
            disabled={savingPrefs}
            className="w-full py-2 rounded-lg bg-white dark:bg-[#121217] hover:bg-primary hover:text-white border border-slate-200 dark:border-zinc-700 text-xs font-semibold text-textPrimary transition disabled:opacity-50"
          >
            {savingPrefs ? 'Saving Preferences…' : 'Save User Preferences'}
          </button>
        )}
      </form>

      {/* Direct Support Notification */}
      {canWrite && (
        <form onSubmit={handleSendDirect} className="p-4 rounded-xl bg-slate-50 dark:bg-[#18181F] border border-slate-200 dark:border-zinc-800 space-y-3">
          <p className="text-xs font-bold text-textPrimary flex items-center gap-1.5">
            <Send className="w-3.5 h-3.5 text-sky-500" />
            Direct Support Notification
          </p>
          <input
            type="text"
            placeholder="Notification Title"
            value={msgTitle}
            onChange={e => setMsgTitle(e.target.value)}
            className="w-full px-3 py-2 text-xs bg-white dark:bg-[#09090B] border border-slate-200 dark:border-zinc-800 rounded-lg text-textPrimary focus:outline-none focus:border-primary"
          />
          <textarea
            rows={2}
            placeholder="Direct message for this user (e.g. Plan activated, please reconnect Web Push)..."
            value={msgBody}
            onChange={e => setMsgBody(e.target.value)}
            className="w-full px-3 py-2 text-xs bg-white dark:bg-[#09090B] border border-slate-200 dark:border-zinc-800 rounded-lg text-textPrimary focus:outline-none focus:border-primary resize-none"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-4 text-xs text-textMuted">
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={usePush} onChange={e => setUsePush(e.target.checked)} className="rounded" />
                <span>Web Push</span>
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={useTelegram} onChange={e => setUseTelegram(e.target.checked)} className="rounded" />
                <span>Telegram</span>
              </label>
            </div>
            <button
              type="submit"
              disabled={sendingMsg || !msgBody.trim()}
              className="px-4 py-2 rounded-lg bg-primary hover:bg-primaryHover text-white text-xs font-semibold transition disabled:opacity-50"
            >
              {sendingMsg ? 'Sending…' : 'Send Notice'}
            </button>
          </div>
        </form>
      )}

      {/* Permanent User Deletion Danger Zone */}
      {canWrite && userDetail.role !== 'admin' && (
        <div className="p-4 rounded-xl bg-rose-50/70 dark:bg-danger/10 border border-rose-200 dark:border-danger/30 space-y-2.5">
          <p className="text-xs font-bold text-danger flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4" />
            Permanent Account Deletion
          </p>
          <p className="text-xs text-textMuted leading-relaxed">
            Permanently erases Firebase Auth, Firestore profile/PANs/alerts, approved email record, and MongoDB watchlists.
          </p>
          <input
            type="text"
            placeholder={`Type ${userDetail.email} to confirm`}
            value={confirmDeleteEmail}
            onChange={e => setConfirmDeleteEmail(e.target.value)}
            className="w-full px-3 py-2 text-xs bg-white dark:bg-[#09090B] border border-rose-200 dark:border-danger/40 rounded-lg text-textPrimary focus:outline-none focus:border-danger"
          />
          <button
            type="button"
            onClick={handlePermanentDelete}
            disabled={deletingUser || confirmDeleteEmail.trim().toLowerCase() !== String(userDetail.email || '').toLowerCase()}
            className="w-full py-2 rounded-lg bg-danger hover:bg-red-700 text-white text-xs font-bold transition disabled:opacity-40"
          >
            {deletingUser ? 'Deleting Account…' : 'Permanently Delete User'}
          </button>
        </div>
      )}
    </div>
  )
}

/**
 * UserDrawer
 *
 * Responsive Stitch-designed viewport-portaled User Inspector Drawer:
 * - Portaled to document.body (never clipped by AppLayout motion containers)
 * - Spacious 640px right panel on desktop; 92dvh slide-up sheet on mobile
 * - Single clean scrollable workspace with zero double scrollbars or horizontal clipping
 * - Horizontally scrollable pill tabs (Watchlist, Devices, PANs, Alerts, Controls)
 */
export default function UserDrawer({ user, onClose, onUpdate, onDeleteWatchlist }) {
  const { canWrite } = useAdminAuth()
  const [activeTab, setActiveTab] = useState('watchlist')
  const [showRejectModal, setShowRejectModal] = useState(false)
  const [showPlanModal, setShowPlanModal] = useState(false)
  const [showRoleModal, setShowRoleModal] = useState(false)
  const [fullUser, setFullUser] = useState(user)
  const [panCount, setPanCount] = useState(user?.familyPanCount)
  const scrollBodyRef = useRef(null)

  const refreshDetail = useCallback(() => {
    if (!user?.uid) return
    apiClient(`/api/admin/users/${user.uid}`)
      .then(d => {
        if (d?.user) {
          setFullUser(d.user)
          if (d.user.familyPanCount !== undefined) setPanCount(d.user.familyPanCount)
        }
      })
      .catch(() => {})
  }, [user?.uid])

  useEffect(() => {
    setFullUser(user)
    setPanCount(user?.familyPanCount)
    setActiveTab('watchlist')
    if (user?.uid) refreshDetail()
  }, [user, refreshDetail])

  // Escape key & body scroll lock while open
  useEffect(() => {
    if (!user) return undefined
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const handleKey = (e) => {
      if (e.key === 'Escape' && !showRejectModal && !showPlanModal && !showRoleModal) {
        onClose?.()
      }
    }
    window.addEventListener('keydown', handleKey)
    return () => {
      document.body.style.overflow = prevOverflow
      window.removeEventListener('keydown', handleKey)
    }
  }, [user, onClose, showRejectModal, showPlanModal, showRoleModal])

  if (!user) return null
  const displayUser = fullUser || user

  const tabs = [
    { id: 'watchlist', label: 'Watchlist', icon: Star, count: displayUser.watchlistCount },
    { id: 'devices', label: 'Devices', icon: Smartphone },
    { id: 'pans', label: 'PANs', icon: Users, count: panCount },
    { id: 'alerts', label: 'Alerts', icon: Bell },
    { id: 'controls', label: 'Controls', icon: SlidersHorizontal },
  ]

  const scopeLabel = displayUser.prefs?.notificationScope || 'WATCHLIST_ONLY'
  const blockedCount = (displayUser.prefs?.blockedCategories || []).length
  const pendingReq = displayUser.pendingPlanRequest

  const jumpToControls = () => {
    setActiveTab('controls')
    requestAnimationFrame(() => {
      scrollBodyRef.current?.scrollTo({ top: scrollBodyRef.current.scrollHeight, behavior: 'smooth' })
    })
  }

  return createPortal(
    <>
      <div className="fixed inset-0 z-[60] flex flex-col justify-end sm:flex-row sm:justify-end">
        {/* Full-viewport Backdrop */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 bg-black/60 backdrop-blur-sm"
          onClick={onClose}
        />

        {/* Responsive Sheet (Mobile bottom sheet / Desktop 640px right drawer) */}
        <motion.aside
          role="dialog"
          aria-modal="true"
          aria-label="User Inspector Drawer"
          initial={{ x: typeof window !== 'undefined' && window.innerWidth >= 640 ? '100%' : 0, y: typeof window !== 'undefined' && window.innerWidth < 640 ? '100%' : 0 }}
          animate={{ x: 0, y: 0 }}
          exit={{ x: typeof window !== 'undefined' && window.innerWidth >= 640 ? '100%' : 0, y: typeof window !== 'undefined' && window.innerWidth < 640 ? '100%' : 0 }}
          transition={{ type: 'spring', damping: 30, stiffness: 280 }}
          className="relative z-10 w-full sm:w-[560px] lg:w-[640px] max-w-full h-[92dvh] sm:h-[100dvh] bg-white dark:bg-[#121217] border-t sm:border-t-0 sm:border-l border-slate-200 dark:border-zinc-800 rounded-t-3xl sm:rounded-t-none sm:rounded-l-3xl shadow-2xl flex flex-col overflow-hidden"
          onClick={e => e.stopPropagation()}
        >
          {/* Mobile drag bar indicator */}
          <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0">
            <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-zinc-700" />
          </div>

          {/* ── Sticky Identity Header ── */}
          <div className="px-4 sm:px-6 pt-3 sm:pt-5 pb-4 border-b border-slate-200 dark:border-zinc-800 shrink-0 bg-white dark:bg-[#121217]">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3.5 min-w-0">
                <div className={clsx(
                  'w-12 h-12 rounded-2xl flex items-center justify-center text-white text-lg font-bold shrink-0 shadow-md',
                  displayUser.approvalStatus === 'pending' && displayUser.role !== 'admin'
                    ? 'bg-gradient-to-tr from-amber-500 to-amber-600'
                    : displayUser.disabled
                    ? 'bg-gradient-to-tr from-rose-500 to-red-600'
                    : 'bg-gradient-to-tr from-primary to-blue-400'
                )}>
                  {(displayUser.displayName || displayUser.email || 'U')[0].toUpperCase()}
                </div>

                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-base sm:text-lg font-bold text-textPrimary font-display truncate">
                      {displayUser.displayName || 'Unnamed Account'}
                    </h2>
                  </div>
                  <p className="text-xs sm:text-sm text-textMuted truncate mt-0.5">{displayUser.email}</p>

                  {/* Status Pills Row */}
                  <div className="flex items-center gap-1.5 mt-2 flex-wrap">
                    <span className={clsx(
                      'inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full border uppercase tracking-wider',
                      displayUser.role === 'admin'
                        ? 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-400 dark:border-amber-500/30'
                        : 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-[#18181F] dark:text-zinc-300 dark:border-zinc-700'
                    )}>
                      {displayUser.role === 'admin' && <ShieldCheck className="w-2.5 h-2.5" />}
                      {displayUser.role || 'user'}
                    </span>

                    {displayUser.role !== 'admin' && (
                      <span className={clsx(
                        'inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full border uppercase tracking-wider',
                        displayUser.approvalStatus === 'pending'
                          ? 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-400 dark:border-amber-500/30'
                          : displayUser.approvalStatus === 'rejected'
                          ? 'bg-rose-50 text-rose-800 border-rose-200 dark:bg-danger/15 dark:text-danger dark:border-danger/30'
                          : 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-400 dark:border-emerald-500/30'
                      )}>
                        {displayUser.approvalStatus === 'pending' ? 'Pending' : displayUser.approvalStatus === 'rejected' ? 'Rejected' : 'Approved'}
                      </span>
                    )}

                    <span className={clsx(
                      'inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full border uppercase tracking-wider',
                      displayUser.disabled
                        ? 'bg-rose-50 text-rose-800 border-rose-200 dark:bg-danger/15 dark:text-danger dark:border-danger/30'
                        : 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-400 dark:border-emerald-500/30'
                    )}>
                      {displayUser.disabled ? 'Disabled' : 'Active'}
                    </span>

                    <span className="text-[10px] font-mono text-textMuted border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#18181F] rounded-full px-2 py-0.5">
                      {scopeLabel.replace('_', ' ')}
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                {canWrite && (
                  <button
                    type="button"
                    onClick={() => setShowRoleModal(true)}
                    className="min-w-[38px] min-h-[38px] rounded-xl text-textMuted hover:text-amber-500 hover:bg-amber-500/10 transition flex items-center justify-center"
                    title="Edit role & entitlements"
                  >
                    <Edit3 className="w-4 h-4" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close User Inspector"
                  className="min-w-[40px] min-h-[40px] rounded-xl text-textMuted hover:text-textPrimary hover:bg-slate-100 dark:hover:bg-white/10 transition flex items-center justify-center"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* ── Horizontally Scrollable Tab Bar (never overflows drawer!) ── */}
            <div className="mt-4 -mx-1 px-1 overflow-x-auto scrollbar-hide">
              <div className="flex items-center gap-2 min-w-max">
                {tabs.map(({ id, label, icon: Icon, count }) => {
                  const isActive = activeTab === id
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setActiveTab(id)}
                      className={clsx(
                        'flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition-all whitespace-nowrap',
                        isActive
                          ? 'bg-primary text-white shadow-sm'
                          : 'bg-slate-100 dark:bg-[#18181F] text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-800'
                      )}
                    >
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                      <span>{label}</span>
                      {count !== undefined && (
                        <span className={clsx(
                          'text-[10px] font-mono font-bold px-1.5 py-0.2 rounded-full',
                          isActive
                            ? 'bg-white/20 text-white'
                            : 'bg-white dark:bg-[#121217] text-textMuted border border-slate-200 dark:border-zinc-700'
                        )}>
                          {count}
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>
            </div>
          </div>

          {/* ── Unified Scrollable Body (Profile Summary + Active Tab) ── */}
          <div
            ref={scrollBodyRef}
            className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 sm:px-6 py-5 space-y-5 bg-white dark:bg-[#121217]"
          >
            {/* Pending UPI Verification Alert Card */}
            {pendingReq && (
              <div className="p-3.5 rounded-2xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  <Receipt className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-amber-900 dark:text-amber-300">
                      Pending UPI Upgrade: <span className="uppercase">{pendingReq.planId || 'PRO'}</span>
                      {pendingReq.billingCycle ? ` (${pendingReq.billingCycle})` : ''}
                    </p>
                    <p className="text-xs font-mono text-amber-800 dark:text-amber-400/90 mt-0.5 break-all">
                      UTR: {pendingReq.paymentRef || '—'}
                    </p>
                  </div>
                </div>
                {canWrite && (
                  <button
                    type="button"
                    onClick={() => setShowPlanModal(true)}
                    className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold transition shrink-0"
                  >
                    Verify &amp; Allot
                  </button>
                )}
              </div>
            )}

            {/* Disabled / Rejected reasons */}
            {displayUser.disabled && displayUser.disabledReason && (
              <div className="px-3.5 py-2.5 rounded-xl bg-rose-50 dark:bg-danger/10 border border-rose-200 dark:border-danger/30 text-xs text-rose-800 dark:text-danger">
                <span className="font-bold">Disabled Reason:</span> {displayUser.disabledReason}
              </div>
            )}
            {displayUser.approvalStatus === 'rejected' && displayUser.rejectedReason && (
              <div className="px-3.5 py-2.5 rounded-xl bg-rose-50 dark:bg-danger/10 border border-rose-200 dark:border-danger/30 text-xs text-rose-800 dark:text-danger">
                <span className="font-bold">Rejection Reason:</span> {displayUser.rejectedReason}
              </div>
            )}

            {/* Membership Plan Card */}
            <div className="p-4 rounded-2xl bg-slate-50 dark:bg-[#18181F] border border-slate-200 dark:border-zinc-800 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className={clsx(
                  'w-10 h-10 rounded-xl flex items-center justify-center border shrink-0',
                  displayUser.plan === 'premium'
                    ? 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-500/15 dark:text-amber-400 dark:border-amber-500/30'
                    : displayUser.plan === 'pro'
                    ? 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-primary/15 dark:text-primary dark:border-primary/30'
                    : 'bg-white text-slate-600 border-slate-200 dark:bg-[#121217] dark:text-zinc-400 dark:border-zinc-700'
                )}>
                  <Crown className="w-4.5 h-4.5" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs font-bold text-textPrimary uppercase tracking-wider">
                      {displayUser.plan || 'BASIC'} PLAN
                    </span>
                    <span className={clsx(
                      'text-[10px] font-bold px-2 py-0.5 rounded-full border uppercase',
                      displayUser.planStatus === 'expired'
                        ? 'bg-rose-50 text-rose-800 border-rose-200 dark:bg-danger/15 dark:text-danger dark:border-danger/30'
                        : 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-400 dark:border-emerald-500/30'
                    )}>
                      {displayUser.planStatus || 'ACTIVE'}
                    </span>
                  </div>
                  <p className="text-xs text-textMuted mt-0.5 truncate">
                    {displayUser.planExpiresAt
                      ? `Valid until ${new Date(displayUser.planExpiresAt).toLocaleDateString('en-IN')}`
                      : 'Lifetime Access (No Expiry)'}
                  </p>
                </div>
              </div>

              {canWrite && (
                <button
                  type="button"
                  onClick={() => setShowPlanModal(true)}
                  className="px-3.5 py-2 rounded-xl border border-primary/30 bg-primary/10 hover:bg-primary hover:text-white text-primary font-bold text-xs transition shrink-0"
                >
                  Manage
                </button>
              )}
            </div>

            {/* Access Gate Quick Bar (non-admin) */}
            {canWrite && displayUser.role !== 'admin' && (
              <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-[#18181F] border border-slate-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2.5">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-textPrimary">Access Gate Authorization</p>
                  <p className="text-[11px] text-textMuted">
                    Current Gate: <span className="font-semibold capitalize text-textPrimary">{displayUser.approvalStatus || 'approved'}</span>
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  {displayUser.approvalStatus === 'pending' && (
                    <>
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await apiClient(`/api/admin/users/${displayUser.uid}/approve`, { method: 'PATCH' })
                            toast.success('Access approved for user')
                            refreshDetail()
                            onUpdate?.()
                          } catch (e) {
                            toast.error(e.message || 'Failed to approve')
                          }
                        }}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs transition flex items-center gap-1.5"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Approve</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowRejectModal(true)}
                        className="px-3 py-1.5 rounded-lg border border-rose-200 dark:border-danger/30 bg-rose-50 dark:bg-danger/10 hover:bg-danger hover:text-white text-rose-700 dark:text-danger font-semibold text-xs transition"
                      >
                        Reject
                      </button>
                    </>
                  )}

                  {displayUser.approvalStatus === 'rejected' && (
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await apiClient(`/api/admin/users/${displayUser.uid}/re-allow`, { method: 'PATCH' })
                          toast.success('Account re-allowed and approved')
                          refreshDetail()
                          onUpdate?.()
                        } catch (e) {
                          toast.error(e.message || 'Failed to re-allow')
                        }
                      }}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs transition flex items-center gap-1.5"
                    >
                      <UserCheck className="w-3.5 h-3.5" />
                      <span>Re-Allow Access</span>
                    </button>
                  )}

                  {(displayUser.approvalStatus === 'approved' || !displayUser.approvalStatus) && (
                    <button
                      type="button"
                      onClick={() => setShowRejectModal(true)}
                      className="px-3 py-1.5 rounded-lg border border-rose-200 dark:border-danger/30 bg-rose-50 dark:bg-danger/10 hover:bg-danger hover:text-white text-rose-700 dark:text-danger font-semibold text-xs transition flex items-center gap-1"
                    >
                      <ShieldAlert className="w-3.5 h-3.5" />
                      <span>Revoke Access</span>
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* 4-Tile KPI Metrics Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {[
                { label: 'Watchlist', value: displayUser.watchlistCount ?? 0 },
                { label: 'Family PANs', value: panCount ?? '—' },
                { label: 'Blocked Cats', value: blockedCount },
                {
                  label: 'Joined',
                  value: displayUser.createdAt
                    ? new Date(displayUser.createdAt).toLocaleDateString('en-IN', { month: 'short', year: '2-digit' })
                    : '—',
                },
              ].map(({ label, value }) => (
                <div
                  key={label}
                  className="bg-slate-50 dark:bg-[#09090B] border border-slate-200 dark:border-zinc-800 rounded-xl p-3"
                >
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-textMuted">{label}</p>
                  <p className="text-lg font-bold font-mono text-textPrimary mt-1 tabular-nums">{value}</p>
                </div>
              ))}
            </div>

            {/* Active Tab Workspace */}
            <div className="pt-1">
              {activeTab === 'watchlist' && (
                <WatchlistSubPanel
                  uid={displayUser.uid}
                  canWrite={canWrite}
                  onDelete={() => {
                    setFullUser(prev => prev ? { ...prev, watchlistCount: Math.max(0, (prev.watchlistCount || 0) - 1) } : prev)
                    onDeleteWatchlist?.()
                    onUpdate?.()
                  }}
                />
              )}
              {activeTab === 'devices' && <DevicesSubPanel uid={displayUser.uid} canWrite={canWrite} />}
              {activeTab === 'pans' && <FamilyPansSubPanel uid={displayUser.uid} canWrite={canWrite} onCountChange={setPanCount} />}
              {activeTab === 'alerts' && <AlertsSubPanel uid={displayUser.uid} />}
              {activeTab === 'controls' && (
                <ControlsSubPanel
                  userDetail={displayUser}
                  canWrite={canWrite}
                  onRefreshDetail={() => {
                    refreshDetail()
                    onUpdate?.()
                  }}
                  onDeleted={() => {
                    onUpdate?.()
                    onClose?.()
                  }}
                />
              )}
            </div>
          </div>

          {/* ── Pinned Notification Preferences Strip ── */}
          {displayUser.prefs && (
            <div className="px-4 sm:px-6 py-3.5 border-t border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#16161D] shrink-0">
              <div className="flex items-center justify-between gap-2 mb-2">
                <span className="text-[10px] font-bold uppercase tracking-wider text-textMuted">
                  Notification Preferences
                </span>
                {canWrite && activeTab !== 'controls' && (
                  <button
                    type="button"
                    onClick={jumpToControls}
                    className="text-[11px] font-semibold text-primary hover:underline"
                  >
                    Edit in Controls →
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {[
                  { key: 'telegramEnabled', label: 'Telegram' },
                  { key: 'notifyWatchlist', label: 'Watchlist' },
                  { key: 'notifyAllAnnouncements', label: 'All Filings' },
                  { key: 'notifyIpoAllotment', label: 'IPO Allotment' },
                  { key: 'notifyIpoClosing', label: 'IPO Closing' },
                ].map(({ key, label }) => {
                  const enabled = key === 'notifyAllAnnouncements'
                    ? displayUser.prefs[key] === true
                    : displayUser.prefs[key] !== false
                  return (
                    <span
                      key={key}
                      className={clsx(
                        'text-[10px] px-2.5 py-1 rounded-full border font-semibold',
                        enabled
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-400 dark:border-emerald-500/30'
                          : 'bg-white text-slate-500 border-slate-200 dark:bg-[#121217] dark:text-zinc-400 dark:border-zinc-700'
                      )}
                    >
                      {enabled ? '✓' : '✗'} {label}
                    </span>
                  )
                })}
              </div>
              {blockedCount > 0 && (
                <div className="mt-2 flex items-center gap-1.5">
                  <Tag className="w-3 h-3 text-amber-500" />
                  <p className="text-[11px] text-textMuted">
                    {blockedCount} blocked categor{blockedCount > 1 ? 'ies' : 'y'}
                  </p>
                </div>
              )}
            </div>
          )}
        </motion.aside>
      </div>

      {showRejectModal && (
        <RejectUserModal
          user={displayUser}
          onClose={() => setShowRejectModal(false)}
          onSuccess={() => {
            refreshDetail()
            onUpdate?.()
          }}
        />
      )}

      {showPlanModal && (
        <PlanEditModal
          user={displayUser}
          onClose={() => setShowPlanModal(false)}
          onSuccess={(membership) => {
            setFullUser(prev => prev ? {
              ...prev,
              plan: membership.plan,
              planStatus: membership.planStatus,
              planExpiresAt: membership.planExpiresAt,
              pendingPlanRequest: null,
            } : prev)
            refreshDetail()
            onUpdate?.()
          }}
        />
      )}

      {showRoleModal && (
        <RoleEditModal
          user={displayUser}
          onClose={() => setShowRoleModal(false)}
          onSuccess={() => {
            refreshDetail()
            onUpdate?.()
          }}
        />
      )}
    </>,
    document.body
  )
}
