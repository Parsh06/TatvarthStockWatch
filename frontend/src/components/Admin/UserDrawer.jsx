import { useState, useEffect, useCallback } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import {
  X, Star, Bell, Smartphone, Tag, Loader2, Trash2, RefreshCw,
  CheckCircle2, UserCheck, ShieldAlert, Crown, Sparkles, Send,
  SlidersHorizontal, Users, AlertTriangle
} from 'lucide-react'
import { apiClient } from '../../services/apiClient'
import { useAdminAuth } from '../../hooks/useAdminAuth'
import RejectUserModal from './RejectUserModal'
import PlanEditModal from './PlanEditModal'
import clsx from 'clsx'
import toast from 'react-hot-toast'

/** Watchlist sub-panel */
function WatchlistSubPanel({ uid, canWrite, onDelete }) {
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let mounted = true
    apiClient(`/api/admin/users/${uid}/watchlist`)
      .then(d => { if (mounted) setItems(d.watchlist || []) })
      .catch(() => {})
      .finally(() => { if (mounted) setLoading(false) })
    return () => { mounted = false }
  }, [uid])

  if (loading) return <div className="flex justify-center py-6"><Loader2 className="w-5 h-5 animate-spin text-primary" /></div>
  if (!items.length) return <p className="text-sm text-textMuted text-center py-6">No watchlist entries</p>

  return (
    <div className="space-y-2 max-h-72 overflow-y-auto scrollbar-hide">
      {items.map(item => (
        <div key={item.id} className="flex items-center gap-3 px-3 py-2.5 rounded-xl bg-surface border border-border group">
          <Star className="w-3.5 h-3.5 text-warning flex-shrink-0" />
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold text-textPrimary truncate">{item.scriptName || 'Unknown'}</p>
            <p className="text-xs text-textMuted">{item.ltdCode || item.bseCode || item.nseSymbol || '—'} · {item.exchange || '—'}</p>
          </div>
          {canWrite && (
            <button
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
              className="opacity-0 group-hover:opacity-100 p-1.5 rounded-lg text-textMuted hover:text-danger hover:bg-danger/10 transition-all"
              title="Remove entry"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      ))}
    </div>
  )
}

/** Push devices sub-panel */
function DevicesSubPanel({ uid, canWrite }) {
  const [devices, setDevices] = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let mounted = true
    apiClient(`/api/admin/users/${uid}/devices`)
      .then(d => { if (mounted) setDevices(d.devices || []) })
      .catch(() => {})
      .finally(() => { if (mounted) setLoading(false) })
    return () => { mounted = false }
  }, [uid])

  if (loading) return <div className="flex justify-center py-6"><Loader2 className="w-5 h-5 animate-spin text-primary" /></div>
  if (!devices.length) return <p className="text-sm text-textMuted text-center py-6">No registered push devices</p>

  return (
    <div className="space-y-2 max-h-60 overflow-y-auto scrollbar-hide">
      {devices.map(d => (
        <div key={d.id} className="flex items-center gap-3 px-3 py-2.5 rounded-xl bg-surface border border-border group">
          <Smartphone className="w-3.5 h-3.5 text-primary flex-shrink-0" />
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold text-textPrimary truncate">{d.deviceId || d.id}</p>
            <p className="text-xs text-textMuted">{d.platform || 'Web'} · Added {d.createdAt ? new Date(d.createdAt?.seconds ? d.createdAt.seconds * 1000 : d.createdAt).toLocaleDateString() : '—'}</p>
          </div>
          {canWrite && (
            <button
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
              className="opacity-0 group-hover:opacity-100 p-1.5 rounded-lg text-textMuted hover:text-danger hover:bg-danger/10 transition-all"
              title="Remove device"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      ))}
    </div>
  )
}

/** Recent alerts sub-panel */
function AlertsSubPanel({ uid }) {
  const [alerts, setAlerts] = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let mounted = true
    apiClient(`/api/admin/users/${uid}/alerts?limit=20`)
      .then(d => { if (mounted) setAlerts(d.alerts || []) })
      .catch(() => {})
      .finally(() => { if (mounted) setLoading(false) })
    return () => { mounted = false }
  }, [uid])

  if (loading) return <div className="flex justify-center py-6"><Loader2 className="w-5 h-5 animate-spin text-primary" /></div>
  if (!alerts.length) return <p className="text-sm text-textMuted text-center py-6">No recent alerts</p>

  return (
    <div className="space-y-2 max-h-60 overflow-y-auto scrollbar-hide">
      {alerts.map(a => (
        <div key={a.id} className="px-3 py-2.5 rounded-xl bg-surface border border-border">
          <p className="text-xs font-semibold text-textPrimary truncate">{a.scriptName || a.companyName || '—'}</p>
          <p className="text-xs text-textMuted mt-0.5 line-clamp-1">{a.subject || a.category || '—'}</p>
          <p className="text-[10px] text-textMuted/70 mt-1">{a.timestamp?.seconds ? new Date(a.timestamp.seconds * 1000).toLocaleString() : '—'}</p>
        </div>
      ))}
    </div>
  )
}

/** Family PANs sub-panel */
function FamilyPansSubPanel({ uid, canWrite, onCountChange }) {
  const [applicants, setApplicants] = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let mounted = true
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

  if (loading) return <div className="flex justify-center py-6"><Loader2 className="w-5 h-5 animate-spin text-primary" /></div>
  if (!applicants.length) return <p className="text-sm text-textMuted text-center py-6">No saved Family PAN applicants</p>

  return (
    <div className="space-y-2 max-h-64 overflow-y-auto scrollbar-hide">
      {applicants.map(app => (
        <div key={app.id} className="flex items-center gap-3 px-3 py-2.5 rounded-xl bg-surface border border-border group">
          <Users className="w-3.5 h-3.5 text-primary flex-shrink-0" />
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold text-textPrimary truncate">{app.name || 'Unnamed'}</p>
            <p className="text-xs font-mono text-textMuted">{app.maskedPan}</p>
          </div>
          {canWrite && (
            <button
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
              className="opacity-0 group-hover:opacity-100 p-1.5 rounded-lg text-textMuted hover:text-danger hover:bg-danger/10 transition-all"
              title="Remove Family PAN"
            >
              <Trash2 className="w-3.5 h-3.5" />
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
      <div className="p-3.5 rounded-2xl bg-surface border border-border flex items-center justify-between gap-3">
        <div>
          <p className="text-xs font-bold text-textPrimary flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-primary" />
            Daily AI Usage ({aiDate})
          </p>
          <p className="text-[11px] text-textMuted mt-0.5">
            Used <span className="font-mono font-semibold text-textPrimary">{aiCount}</span> analyses today
          </p>
        </div>
        {canWrite && (
          <button
            onClick={handleResetAi}
            disabled={resettingAi}
            className="px-3 py-1.5 rounded-xl bg-primary/10 hover:bg-primary/20 text-primary border border-primary/30 text-xs font-semibold transition flex items-center gap-1 disabled:opacity-50"
          >
            {resettingAi ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />}
            <span>Reset Quota</span>
          </button>
        )}
      </div>

      {/* Notification Preferences Editor */}
      <form onSubmit={handleSavePrefs} className="p-3.5 rounded-2xl bg-surface border border-border space-y-3">
        <p className="text-xs font-bold text-textPrimary flex items-center gap-1.5">
          <SlidersHorizontal className="w-3.5 h-3.5 text-accent-teal" />
          Edit Notification Preferences
        </p>

        <div className="grid grid-cols-2 gap-2 text-xs">
          {[
            ['notifyWatchlist', 'Watchlist Alerts'],
            ['notifyAllAnnouncements', 'All Market Filings'],
            ['notifyIpoAllotment', 'IPO Allotment'],
            ['notifyIpoClosing', 'IPO Closing'],
            ['telegramEnabled', 'Telegram Bot'],
          ].map(([k, label]) => (
            <label key={k} className="flex items-center gap-2 cursor-pointer text-textSecondary">
              <input
                type="checkbox"
                checked={prefsForm[k]}
                onChange={e => setPrefsForm(prev => ({ ...prev, [k]: e.target.checked }))}
                disabled={!canWrite}
                className="rounded border-border text-primary"
              />
              <span className="text-[11px]">{label}</span>
            </label>
          ))}
        </div>

        <div>
          <label className="text-[10px] font-semibold text-textMuted uppercase block mb-1">Telegram Chat ID</label>
          <input
            type="text"
            placeholder="e.g. 123456789"
            value={prefsForm.telegramChatId}
            onChange={e => setPrefsForm(prev => ({ ...prev, telegramChatId: e.target.value }))}
            disabled={!canWrite}
            className="w-full px-2.5 py-1.5 text-xs font-mono bg-background border border-border rounded-lg text-textPrimary focus:outline-none focus:border-primary/50"
          />
        </div>

        {canWrite && (
          <button
            type="submit"
            disabled={savingPrefs}
            className="w-full py-1.5 rounded-xl bg-surfaceHover hover:bg-primary hover:text-white border border-border text-xs font-semibold text-textPrimary transition disabled:opacity-50"
          >
            {savingPrefs ? 'Saving...' : 'Save User Preferences'}
          </button>
        )}
      </form>

      {/* Direct Support Notification */}
      {canWrite && (
        <form onSubmit={handleSendDirect} className="p-3.5 rounded-2xl bg-surface border border-border space-y-2.5">
          <p className="text-xs font-bold text-textPrimary flex items-center gap-1.5">
            <Send className="w-3.5 h-3.5 text-sky-400" />
            Direct Support Notification
          </p>
          <input
            type="text"
            placeholder="Notification Title"
            value={msgTitle}
            onChange={e => setMsgTitle(e.target.value)}
            className="w-full px-2.5 py-1.5 text-xs bg-background border border-border rounded-lg text-textPrimary focus:outline-none focus:border-primary/50"
          />
          <textarea
            rows={2}
            placeholder="Direct message for this user (e.g. Plan activated, please reconnect Web Push)..."
            value={msgBody}
            onChange={e => setMsgBody(e.target.value)}
            className="w-full px-2.5 py-1.5 text-xs bg-background border border-border rounded-lg text-textPrimary focus:outline-none focus:border-primary/50 resize-none"
          />
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-3 text-[11px] text-textMuted">
              <label className="flex items-center gap-1 cursor-pointer">
                <input type="checkbox" checked={usePush} onChange={e => setUsePush(e.target.checked)} />
                Web Push
              </label>
              <label className="flex items-center gap-1 cursor-pointer">
                <input type="checkbox" checked={useTelegram} onChange={e => setUseTelegram(e.target.checked)} />
                Telegram
              </label>
            </div>
            <button
              type="submit"
              disabled={sendingMsg || !msgBody.trim()}
              className="px-3 py-1.5 rounded-xl bg-primary hover:bg-blue-600 text-white text-xs font-semibold transition disabled:opacity-50"
            >
              {sendingMsg ? 'Sending...' : 'Send Notice'}
            </button>
          </div>
        </form>
      )}

      {/* Permanent User Deletion Danger Zone */}
      {canWrite && userDetail.role !== 'admin' && (
        <div className="p-3.5 rounded-2xl bg-danger/5 border border-danger/25 space-y-2.5">
          <p className="text-xs font-bold text-danger flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5" />
            Permanent Account Deletion
          </p>
          <p className="text-[11px] text-textMuted leading-relaxed">
            Permanently erases Firebase Auth, Firestore profile/PANs/alerts, approved email record, and MongoDB watchlists.
          </p>
          <input
            type="text"
            placeholder={`Type ${userDetail.email} to confirm`}
            value={confirmDeleteEmail}
            onChange={e => setConfirmDeleteEmail(e.target.value)}
            className="w-full px-2.5 py-1.5 text-xs bg-background border border-danger/30 rounded-lg text-textPrimary focus:outline-none focus:border-danger"
          />
          <button
            type="button"
            onClick={handlePermanentDelete}
            disabled={deletingUser || confirmDeleteEmail.trim().toLowerCase() !== String(userDetail.email || '').toLowerCase()}
            className="w-full py-1.5 rounded-xl bg-danger hover:bg-red-600 text-white text-xs font-bold transition disabled:opacity-40"
          >
            {deletingUser ? 'Deleting Account...' : 'Permanently Delete User'}
          </button>
        </div>
      )}
    </div>
  )
}

/**
 * UserDrawer
 *
 * Slide-in right panel with complete user profile drill-down:
 * - Profile header with status badge
 * - Watchlist, Devices, Alerts, Family PANs & Super-Controls tabs
 *
 * Props:
 *   user     — enriched user object
 *   onClose  — callback to close
 *   onUpdate — callback when data changes (refresh parent)
 */
export default function UserDrawer({ user, onClose, onUpdate }) {
  const { canWrite } = useAdminAuth()
  const [activeTab, setActiveTab] = useState('watchlist')
  const [showRejectModal, setShowRejectModal] = useState(false)
  const [showPlanModal, setShowPlanModal] = useState(false)
  const [fullUser, setFullUser] = useState(user)
  const [panCount, setPanCount] = useState(user?.familyPanCount)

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
    if (user?.uid) refreshDetail()
  }, [user, refreshDetail])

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

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-40 flex justify-end">
        {/* Backdrop */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="absolute inset-0 bg-black/50 backdrop-blur-sm"
          onClick={onClose}
        />

        {/* Drawer */}
        <motion.div
          initial={{ x: '100%' }}
          animate={{ x: 0 }}
          exit={{ x: '100%' }}
          transition={{ type: 'spring', damping: 28, stiffness: 260 }}
          className="relative w-full max-w-md h-full glass-panel rounded-none sm:rounded-l-3xl overflow-y-auto scrollbar-hide flex flex-col z-50"
        >
          {/* Header */}
          <div className="p-6 border-b border-border/50 flex-shrink-0">
            <div className="flex items-start gap-4">
              {/* Avatar */}
              <div className="w-14 h-14 rounded-2xl bg-gradient-to-tr from-primary to-blue-400 flex items-center justify-center text-white text-xl font-bold flex-shrink-0 shadow-lg">
                {(user.displayName || user.email || 'U')[0].toUpperCase()}
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-base font-bold text-textPrimary font-display truncate">{user.displayName || 'No Name'}</p>
                <p className="text-sm text-textMuted truncate">{user.email}</p>
                <div className="flex items-center gap-2 mt-2 flex-wrap">
                  {/* Role badge */}
                  <span className={clsx(
                    'inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full border uppercase tracking-wider',
                    user.role === 'admin'
                      ? 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-400 dark:border-amber-500/30'
                      : 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-surface dark:text-textMuted dark:border-border'
                  )}>
                    {user.role || 'user'}
                  </span>
                  {/* Approval status badge */}
                  {user.role !== 'admin' && (
                    <span className={clsx(
                      'inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full border uppercase tracking-wider',
                      user.approvalStatus === 'pending'
                        ? 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-400 dark:border-amber-500/30'
                        : user.approvalStatus === 'rejected'
                          ? 'bg-rose-50 text-rose-800 border-rose-200 dark:bg-danger/15 dark:text-danger dark:border-danger/30'
                          : 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-success/15 dark:text-success dark:border-success/30'
                    )}>
                      {user.approvalStatus === 'pending' ? '⏳ Pending' : user.approvalStatus === 'rejected' ? '⛔ Declined' : '✓ Approved'}
                    </span>
                  )}
                  {/* Account status */}
                  <span className={clsx(
                    'inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full border uppercase tracking-wider',
                    user.disabled
                      ? 'bg-rose-50 text-rose-800 border-rose-200 dark:bg-danger/15 dark:text-danger dark:border-danger/30'
                      : 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-success/15 dark:text-success dark:border-success/30'
                  )}>
                    {user.disabled ? 'Disabled' : 'Active'}
                  </span>
                  {/* Notification scope */}
                  <span className="text-[10px] text-textMuted border border-border rounded-full px-2 py-0.5">
                    {scopeLabel.replace('_', ' ')}
                  </span>
                </div>
              </div>
              <button onClick={onClose} className="p-2 rounded-xl text-textMuted hover:text-textPrimary hover:bg-slate-100 dark:hover:bg-white/5 transition flex-shrink-0">
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Approval Quick Action Bar */}
            {canWrite && user.role !== 'admin' && (
              <div className="mt-4 p-3 rounded-2xl bg-slate-50 dark:bg-surface/80 border border-slate-200 dark:border-border flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-textPrimary">Access Gate Authorization</p>
                  <p className="text-[11px] text-textMuted truncate">
                    Status: <span className="font-semibold">{user.approvalStatus || 'approved'}</span>
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  {user.approvalStatus === 'pending' && (
                    <>
                      <button
                        onClick={async () => {
                          try {
                            await apiClient(`/api/admin/users/${user.uid}/approve`, { method: 'PATCH' })
                            toast.success('Access approved for user')
                            onUpdate?.()
                          } catch (e) {
                            toast.error(e.message || 'Failed to approve')
                          }
                        }}
                        className="px-3 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white font-bold text-xs transition flex items-center gap-1.5 shadow-sm"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Approve</span>
                      </button>
                      <button
                        onClick={() => setShowRejectModal(true)}
                        className="px-2.5 py-1.5 rounded-xl border border-rose-200 dark:border-danger/30 bg-rose-50 dark:bg-danger/10 hover:bg-rose-100 dark:hover:bg-danger/20 text-rose-700 dark:text-danger font-semibold text-xs transition"
                      >
                        Reject
                      </button>
                    </>
                  )}

                  {user.approvalStatus === 'rejected' && (
                    <button
                      onClick={async () => {
                        try {
                          await apiClient(`/api/admin/users/${user.uid}/re-allow`, { method: 'PATCH' })
                          toast.success('Account re-allowed and approved')
                          onUpdate?.()
                        } catch (e) {
                          toast.error(e.message || 'Failed to re-allow')
                        }
                      }}
                      className="px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-500/20 dark:hover:bg-emerald-500 text-emerald-800 dark:text-emerald-400 dark:hover:text-white border border-emerald-200 dark:border-emerald-500/40 font-bold text-xs transition flex items-center gap-1.5"
                    >
                      <UserCheck className="w-3.5 h-3.5" />
                      <span>Re-Allow Access</span>
                    </button>
                  )}

                  {(user.approvalStatus === 'approved' || !user.approvalStatus) && (
                    <button
                      onClick={() => setShowRejectModal(true)}
                      className="px-2.5 py-1.5 rounded-xl border border-rose-200 dark:border-danger/30 bg-rose-50 dark:bg-danger/10 hover:bg-rose-100 dark:hover:bg-danger/20 text-rose-700 dark:text-danger font-semibold text-xs transition flex items-center gap-1"
                    >
                      <ShieldAlert className="w-3.5 h-3.5" />
                      <span>Revoke Access</span>
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Rejection reason banner */}
            {user.approvalStatus === 'rejected' && user.rejectedReason && (
              <div className="mt-3 px-3 py-2 rounded-xl bg-rose-50 dark:bg-danger/10 border border-rose-200 dark:border-danger/20 text-xs text-rose-700 dark:text-danger">
                <span className="font-semibold">Rejection Reason:</span> {user.rejectedReason}
              </div>
            )}

            {/* Membership Tier & Entitlements Section */}
            <div className="mt-4 p-3.5 rounded-2xl bg-slate-50 dark:bg-gradient-to-r dark:from-surface dark:to-surfaceHover border border-slate-200 dark:border-border flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className={clsx(
                  "w-8 h-8 rounded-xl flex items-center justify-center font-bold text-xs border",
                  user.plan === 'premium' ? "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/20 dark:text-amber-300 dark:border-amber-500/30" : user.plan === 'pro' ? "bg-blue-50 text-blue-700 border-blue-200 dark:bg-primary/20 dark:text-primary dark:border-primary/30" : "bg-slate-100 text-slate-700 border-slate-200 dark:bg-white/5 dark:text-textMuted dark:border-white/10"
                )}>
                  <Crown className="w-4 h-4" />
                </div>
                <div>
                  <div className="flex items-center gap-1.5">
                    <p className="text-xs font-bold text-textPrimary uppercase tracking-wider">{user.plan || 'BASIC'} PLAN</p>
                    <span className={clsx(
                      "text-[9px] font-bold px-1.5 py-0.2 rounded uppercase",
                      user.planStatus === 'expired' ? "bg-rose-50 text-rose-800 border border-rose-200 dark:bg-danger/20 dark:text-danger" : "bg-emerald-50 text-emerald-800 border border-emerald-200 dark:bg-success/20 dark:text-success"
                    )}>
                      {user.planStatus || 'ACTIVE'}
                    </span>
                  </div>
                  <p className="text-[11px] text-textMuted mt-0.5">
                    {user.planExpiresAt
                      ? `Valid until ${new Date(user.planExpiresAt).toLocaleDateString('en-IN')}`
                      : 'Lifetime Access (No Expiry)'}
                  </p>
                </div>
              </div>

              {canWrite && (
                <button
                  onClick={() => setShowPlanModal(true)}
                  className="px-2.5 py-1.5 rounded-xl border border-primary/30 bg-primary/10 hover:bg-primary/20 text-primary font-bold text-xs transition"
                >
                  Manage
                </button>
              )}
            </div>

            {/* Meta grid */}
            <div className="grid grid-cols-3 gap-3 mt-4">
              {[
                { label: 'Watchlist', value: user.watchlistCount ?? 0 },
                { label: 'Blocked Cats', value: blockedCount },
                { label: 'Joined', value: user.createdAt ? new Date(user.createdAt).toLocaleDateString('en-IN', { month: 'short', year: '2-digit' }) : '—' },
              ].map(({ label, value }) => (
                <div key={label} className="bg-surface border border-border rounded-xl p-3 text-center">
                  <p className="text-lg font-bold text-textPrimary">{value}</p>
                  <p className="text-[10px] text-textMuted mt-0.5">{label}</p>
                </div>
              ))}
            </div>

            {/* Disabled reason */}
            {user.disabled && user.disabledReason && (
              <div className="mt-3 px-3 py-2 rounded-xl bg-danger/10 border border-danger/20">
                <p className="text-xs text-danger"><span className="font-semibold">Reason:</span> {user.disabledReason}</p>
              </div>
            )}
          </div>

          {/* Tabs */}
          <div className="flex items-center gap-1 px-4 py-3 border-b border-border/50 flex-shrink-0">
            {tabs.map(({ id, label, icon: Icon, count }) => (
              <button
                key={id}
                onClick={() => setActiveTab(id)}
                className={clsx(
                  'flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold transition-all',
                  activeTab === id
                    ? 'bg-primary/15 text-primary'
                    : 'text-textMuted hover:text-textPrimary hover:bg-white/5'
                )}
              >
                <Icon className="w-3.5 h-3.5" />
                {label}
                {count !== undefined && (
                  <span className={clsx(
                    'text-[10px] font-bold px-1.5 py-0.5 rounded-full',
                    activeTab === id ? 'bg-primary/20 text-primary' : 'bg-surface text-textMuted border border-border'
                  )}>
                    {count}
                  </span>
                )}
              </button>
            ))}
          </div>

          {/* Tab content */}
          <div className="flex-1 p-4 overflow-y-auto scrollbar-hide">
            {activeTab === 'watchlist' && (
              <WatchlistSubPanel uid={displayUser.uid} canWrite={canWrite} onDelete={() => onUpdate?.({ ...displayUser, watchlistCount: Math.max(0, (displayUser.watchlistCount || 0) - 1) })} />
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

          {/* Footer: Prefs quick view */}
          {displayUser.prefs && (
            <div className="p-4 border-t border-border/50 flex-shrink-0">
              <p className="text-xs font-semibold text-textMuted uppercase tracking-wider mb-2">Notification Preferences</p>
              <div className="flex flex-wrap gap-2">
                {[
                  { key: 'telegramEnabled', label: 'Telegram' },
                  { key: 'notifyWatchlist', label: 'Watchlist Notifs' },
                  { key: 'notifyAllAnnouncements', label: 'All Announcements' },
                  { key: 'notifyIpoAllotment', label: 'IPO Allotment' },
                  { key: 'notifyIpoClosing', label: 'IPO Closing' },
                ].map(({ key, label }) => (
                  <span
                    key={key}
                    className={clsx(
                      'text-[10px] px-2 py-1 rounded-full border font-semibold',
                      displayUser.prefs[key] !== false
                        ? 'bg-success/10 text-success border-success/20'
                        : 'bg-surface text-textMuted border-border'
                    )}
                  >
                    {displayUser.prefs[key] !== false ? '✓' : '✗'} {label}
                  </span>
                ))}
              </div>
              {blockedCount > 0 && (
                <div className="mt-2 flex items-center gap-1.5">
                  <Tag className="w-3 h-3 text-warning" />
                  <p className="text-xs text-textMuted">{blockedCount} blocked categor{blockedCount > 1 ? 'ies' : 'y'}</p>
                </div>
              )}
            </div>
          )}
        </motion.div>
      </div>

      {showRejectModal && (
        <RejectUserModal
          user={user}
          onClose={() => setShowRejectModal(false)}
          onSuccess={() => {
            onUpdate?.()
          }}
        />
      )}

      {showPlanModal && (
        <PlanEditModal
          user={user}
          onClose={() => setShowPlanModal(false)}
          onSuccess={(membership) => {
            if (user) {
              user.plan = membership.plan
              user.planStatus = membership.planStatus
              user.planExpiresAt = membership.planExpiresAt
            }
            onUpdate?.()
          }}
        />
      )}
    </AnimatePresence>
  )
}
