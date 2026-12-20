import { useState, useMemo } from 'react'
import { motion } from 'framer-motion'
import {
  Search, ShieldCheck, ShieldX, UserX, UserCheck, Edit3,
  ExternalLink, ChevronUp, ChevronDown, Loader2, RefreshCw, Download,
  CheckCircle2, XCircle, ShieldAlert, Crown, Receipt
} from 'lucide-react'
import clsx from 'clsx'
import { exportToCSV } from '../../utils/csvParser'
import RejectUserModal from './RejectUserModal'
import toast from 'react-hot-toast'

/**
 * UserTable
 *
 * Stitch-redesigned institutional User Directory:
 * - High-contrast dark obsidian (#16161D) & porcelain light (#F1F5F9) column headers
 * - Clickable rows with selected highlight opening UserDrawer
 * - Pending UPI UTR verification filter & inline UTR badges
 * - Dedicated responsive mobile card layout (< md) & sortable desktop table (md+)
 */
export default function UserTable({
  users,
  loading,
  canWrite,
  selectedUid,
  onViewUser,
  onEditRole,
  onEditPlan,
  onDisable,
  onEnable,
  onApprove,
  onReject,
  onReAllow,
  onRefresh,
  hasMoreUsers,
  loadingMore,
  onLoadMore,
}) {
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('all') // 'all' | 'pending' | 'upi' | 'approved' | 'rejected'
  const [sortKey, setSortKey] = useState('createdAt')
  const [sortDir, setSortDir] = useState('desc')
  const [enablingUid, setEnablingUid] = useState(null)
  const [approvingUid, setApprovingUid] = useState(null)
  const [reAllowingUid, setReAllowingUid] = useState(null)
  const [rejectingUser, setRejectingUser] = useState(null)

  const counts = useMemo(() => {
    let pending = 0
    let upiPending = 0
    let approved = 0
    let rejected = 0
    users.forEach(u => {
      const status = u.approvalStatus || 'approved'
      if (u.pendingPlanRequest?.paymentRef) upiPending++
      if (status === 'pending' && u.role !== 'admin') pending++
      else if (status === 'rejected' && u.role !== 'admin') rejected++
      else approved++
    })
    return { all: users.length, pending, upiPending, approved, rejected }
  }, [users])

  const filtered = useMemo(() => {
    let list = users.filter(u => {
      const status = u.approvalStatus || 'approved'
      if (statusFilter === 'pending') return status === 'pending' && u.role !== 'admin'
      if (statusFilter === 'upi') return Boolean(u.pendingPlanRequest?.paymentRef)
      if (statusFilter === 'approved') return status === 'approved' || u.role === 'admin'
      if (statusFilter === 'rejected') return status === 'rejected' && u.role !== 'admin'
      return true
    })

    const q = search.trim().toLowerCase()
    if (q) {
      list = list.filter(u =>
        (u.email || '').toLowerCase().includes(q) ||
        (u.displayName || '').toLowerCase().includes(q) ||
        (u.pendingPlanRequest?.paymentRef || '').toLowerCase().includes(q) ||
        u.uid.toLowerCase().includes(q)
      )
    }

    return [...list].sort((a, b) => {
      let va = a[sortKey] ?? ''
      let vb = b[sortKey] ?? ''
      if (sortKey === 'createdAt' || sortKey === 'lastSignInAt') {
        va = va ? new Date(va).getTime() : 0
        vb = vb ? new Date(vb).getTime() : 0
      }
      if (sortKey === 'watchlistCount') {
        va = va || 0
        vb = vb || 0
      }
      if (va < vb) return sortDir === 'asc' ? -1 : 1
      if (va > vb) return sortDir === 'asc' ? 1 : -1
      return 0
    })
  }, [users, statusFilter, search, sortKey, sortDir])

  function toggleSort(key) {
    if (sortKey === key) setSortDir(d => d === 'asc' ? 'desc' : 'asc')
    else {
      setSortKey(key)
      setSortDir('desc')
    }
  }

  function SortIcon({ col }) {
    if (sortKey !== col) return <ChevronUp className="w-3 h-3 opacity-25" />
    return sortDir === 'asc'
      ? <ChevronUp className="w-3 h-3 text-primary" />
      : <ChevronDown className="w-3 h-3 text-primary" />
  }

  async function handleApprove(user) {
    if (!canWrite) {
      toast.error('Write entitlement required to approve access')
      return
    }
    setApprovingUid(user.uid)
    try {
      await apiClient(`/api/admin/users/${user.uid}/approve`, { method: 'PATCH' })
      toast.success(`Access approved for ${user.displayName || user.email}`)
      onApprove?.(user)
      onRefresh?.()
    } catch (e) {
      toast.error(e.message || 'Failed to approve account')
    } finally {
      setApprovingUid(null)
    }
  }

  async function handleReAllow(user) {
    if (!canWrite) {
      toast.error('Write entitlement required to re-allow access')
      return
    }
    setReAllowingUid(user.uid)
    try {
      await apiClient(`/api/admin/users/${user.uid}/re-allow`, { method: 'PATCH' })
      toast.success(`Account re-allowed and approved for ${user.displayName || user.email}`)
      onReAllow?.(user)
      onRefresh?.()
    } catch (e) {
      toast.error(e.message || 'Failed to re-allow account')
    } finally {
      setReAllowingUid(null)
    }
  }

  async function handleEnable(user) {
    setEnablingUid(user.uid)
    try {
      await apiClient(`/api/admin/users/${user.uid}/enable`, { method: 'PATCH' })
      toast.success('Account re-enabled')
      onEnable?.(user)
      onRefresh?.()
    } catch (e) {
      toast.error(e.message || 'Failed to enable')
    } finally {
      setEnablingUid(null)
    }
  }

  function handleExportCsv() {
    if (!filtered.length) {
      toast.error('No users to export')
      return
    }
    const exportData = filtered.map(u => ({
      UID: u.uid,
      Email: u.email || '',
      DisplayName: u.displayName || '',
      Role: u.role || 'user',
      Plan: u.plan || 'basic',
      PendingUtr: u.pendingPlanRequest?.paymentRef || '',
      ApprovalStatus: u.approvalStatus || 'approved',
      ReadEntitlement: u.entitlements?.read ? 'Yes' : 'No',
      WriteEntitlement: u.entitlements?.write ? 'Yes' : 'No',
      Disabled: u.disabled ? 'Yes' : 'No',
      WatchlistCount: u.watchlistCount || 0,
      CreatedAt: u.createdAt || '',
      LastSignInAt: u.lastSignInAt || '',
    }))
    exportToCSV(exportData, `users_directory_${statusFilter}_${new Date().toISOString().split('T')[0]}.csv`)
    toast.success(`Exported ${exportData.length} users to CSV`)
  }

  const filterPills = [
    { id: 'all', label: 'All Accounts', count: counts.all },
    { id: 'pending', label: 'Pending Review', count: counts.pending, alert: counts.pending > 0 },
    { id: 'upi', label: 'Pending UPI', count: counts.upiPending, alert: counts.upiPending > 0 },
    { id: 'approved', label: 'Approved Access', count: counts.approved },
    { id: 'rejected', label: 'Declined / Rejected', count: counts.rejected },
  ]

  return (
    <div className="space-y-4">
      {/* ── Approval & UPI Filter Pills (scrollable on mobile) ── */}
      <div className="overflow-x-auto scrollbar-hide pb-1 border-b border-slate-200 dark:border-zinc-800/80">
        <div className="flex items-center gap-2 min-w-max pb-2">
          {filterPills.map(tab => {
            const isActive = statusFilter === tab.id
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={clsx(
                  'flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition relative whitespace-nowrap',
                  isActive
                    ? 'bg-primary text-white shadow-sm'
                    : 'bg-slate-100 dark:bg-[#121217] hover:bg-slate-200 dark:hover:bg-[#18181F] text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800'
                )}
              >
                <span>{tab.label}</span>
                <span className={clsx(
                  'px-1.5 py-0.2 rounded-full text-[10px] font-mono font-bold',
                  isActive
                    ? 'bg-white/20 text-white'
                    : tab.alert
                      ? 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-400 border border-amber-200 dark:border-amber-500/30'
                      : 'bg-white dark:bg-[#18181F] text-slate-700 dark:text-zinc-400 border border-slate-200 dark:border-zinc-700'
                )}>
                  {tab.count}
                </span>
                {tab.alert && !isActive && (
                  <span className="w-2 h-2 rounded-full bg-amber-400 animate-ping absolute -top-0.5 -right-0.5" />
                )}
              </button>
            )
          })}
        </div>
      </div>

      {/* ── Search & Export Bar ── */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 justify-between">
        <div className="relative flex-1">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-textMuted" />
          <input
            type="text"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search by name, email, UTR, or UID…"
            className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-white dark:bg-[#121217] border border-slate-200 dark:border-zinc-800 text-sm text-textPrimary placeholder:text-textMuted/70 focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/15 transition"
          />
        </div>

        <button
          type="button"
          onClick={handleExportCsv}
          className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-white dark:bg-[#121217] border border-slate-200 dark:border-zinc-800 hover:bg-slate-100 dark:hover:bg-[#18181F] text-xs font-semibold text-textPrimary transition shadow-sm whitespace-nowrap"
          title="Export user directory as CSV"
        >
          <Download className="w-3.5 h-3.5 text-primary" />
          <span>Export CSV</span>
        </button>
      </div>

      {/* ── Directory Container ── */}
      <div className="bg-white dark:bg-[#121217] border border-slate-200 dark:border-zinc-800 rounded-2xl overflow-hidden shadow-sm">
        {/* Desktop Table (md+) */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full border-collapse">
            <thead>
              <tr className="bg-slate-100 dark:bg-[#16161D] border-b border-slate-200 dark:border-zinc-800 text-[11px] font-semibold text-slate-600 dark:text-zinc-400 uppercase tracking-wider">
                <th className="text-left px-4 py-3 whitespace-nowrap">User</th>
                <th
                  className="text-left px-3 py-3 cursor-pointer hover:text-textPrimary transition whitespace-nowrap"
                  onClick={() => toggleSort('role')}
                >
                  <div className="flex items-center gap-1">Role <SortIcon col="role" /></div>
                </th>
                <th
                  className="text-left px-3 py-3 cursor-pointer hover:text-textPrimary transition whitespace-nowrap"
                  onClick={() => toggleSort('plan')}
                >
                  <div className="flex items-center gap-1">Plan / UPI <SortIcon col="plan" /></div>
                </th>
                <th
                  className="text-right px-3 py-3 cursor-pointer hover:text-textPrimary transition whitespace-nowrap"
                  onClick={() => toggleSort('watchlistCount')}
                >
                  <div className="flex items-center justify-end gap-1">Watchlist <SortIcon col="watchlistCount" /></div>
                </th>
                <th className="text-left px-3 py-3 whitespace-nowrap">Access Status</th>
                <th className="text-left px-3 py-3 whitespace-nowrap">Account State</th>
                <th
                  className="text-left px-3 py-3 cursor-pointer hover:text-textPrimary transition whitespace-nowrap"
                  onClick={() => toggleSort('lastSignInAt')}
                >
                  <div className="flex items-center gap-1">Last Sign-In <SortIcon col="lastSignInAt" /></div>
                </th>
                <th className="text-right px-4 py-3 whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/70 dark:divide-zinc-800/80">
              {loading ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <tr key={i}>
                    <td className="px-4 py-4" colSpan={8}>
                      <div className="skeleton h-8 rounded-lg" />
                    </td>
                  </tr>
                ))
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-12 text-center text-textMuted text-sm">
                    {statusFilter === 'pending'
                      ? 'No pending access requests waiting for review'
                      : statusFilter === 'upi'
                      ? 'No pending UPI UTR verification requests'
                      : 'No users found matching current filters'}
                  </td>
                </tr>
              ) : (
                filtered.map((user, idx) => {
                  const status = user.approvalStatus || 'approved'
                  const isPending = status === 'pending' && user.role !== 'admin'
                  const isRejected = status === 'rejected' && user.role !== 'admin'
                  const isApproved = status === 'approved' || user.role === 'admin'
                  const isSelected = selectedUid === user.uid
                  const pendingUtr = user.pendingPlanRequest?.paymentRef

                  return (
                    <motion.tr
                      key={user.uid}
                      initial={{ opacity: 0, y: 4 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ delay: Math.min(idx * 0.015, 0.2), duration: 0.18 }}
                      onClick={() => onViewUser?.(user)}
                      className={clsx(
                        'transition-colors group cursor-pointer',
                        isSelected
                          ? 'bg-blue-50/70 dark:bg-primary/10 border-l-2 border-l-primary'
                          : isPending
                          ? 'bg-amber-500/[0.04] hover:bg-amber-500/[0.08]'
                          : 'hover:bg-slate-50 dark:hover:bg-[#18181F]'
                      )}
                    >
                      {/* User */}
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          <div className={clsx(
                            'w-9 h-9 rounded-full flex items-center justify-center text-white text-xs font-bold shrink-0 shadow-sm',
                            isPending
                              ? 'bg-gradient-to-tr from-amber-500 to-amber-600'
                              : isRejected
                                ? 'bg-gradient-to-tr from-rose-500 to-danger'
                                : 'bg-gradient-to-tr from-primary to-blue-400'
                          )}>
                            {(user.displayName || user.email || 'U')[0].toUpperCase()}
                          </div>
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-textPrimary truncate max-w-[170px]">
                              {user.displayName || '—'}
                            </p>
                            <p className="text-xs text-textMuted truncate max-w-[170px]">{user.email}</p>
                          </div>
                        </div>
                      </td>

                      {/* Role + Entitlements */}
                      <td className="px-3 py-3 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span className={clsx(
                            'inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full border uppercase',
                            user.role === 'admin'
                              ? 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-400 dark:border-amber-500/30'
                              : 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-[#18181F] dark:text-zinc-300 dark:border-zinc-700'
                          )}>
                            {user.role === 'admin' ? <ShieldCheck className="w-2.5 h-2.5" /> : <ShieldX className="w-2.5 h-2.5" />}
                            {user.role || 'user'}
                          </span>
                          {user.role === 'admin' && (
                            <span className="text-[10px] text-textMuted font-mono">
                              {user.entitlements?.write ? 'R+W' : user.entitlements?.read ? 'R' : '—'}
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Membership Plan & Pending UTR */}
                      <td className="px-3 py-3 whitespace-nowrap">
                        <div className="flex flex-col items-start gap-1">
                          <span className={clsx(
                            'inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full border uppercase tracking-wider',
                            user.plan === 'premium'
                              ? 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-400 dark:border-amber-500/30'
                              : user.plan === 'pro'
                              ? 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-primary/15 dark:text-primary dark:border-primary/30'
                              : 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-[#18181F] dark:text-zinc-300 dark:border-zinc-700'
                          )}>
                            <Crown className="w-2.5 h-2.5" />
                            {user.plan || 'basic'}
                          </span>
                          {pendingUtr ? (
                            <span className="inline-flex items-center gap-1 text-[10px] font-mono px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30" title={`Pending ${user.pendingPlanRequest?.planId} UTR`}>
                              <Receipt className="w-2.5 h-2.5" />
                              UTR {pendingUtr}
                            </span>
                          ) : user.planExpiresAt && (
                            <span className={clsx(
                              'text-[10px] font-mono',
                              user.planStatus === 'expired' ? 'text-danger' : 'text-textMuted'
                            )}>
                              {user.planStatus === 'expired' ? 'Expired' : `Exp ${new Date(user.planExpiresAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })}`}
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Watchlist count */}
                      <td className="px-3 py-3 text-right whitespace-nowrap">
                        <span className="text-sm font-bold font-mono text-textPrimary tabular-nums">{user.watchlistCount ?? 0}</span>
                      </td>

                      {/* Access Status */}
                      <td className="px-3 py-3 whitespace-nowrap">
                        {isPending ? (
                          <span className="inline-flex items-center gap-1.5 text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 dark:bg-amber-500/15 dark:text-amber-400 dark:border-amber-500/30">
                            <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-ping" />
                            Pending Review
                          </span>
                        ) : isRejected ? (
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-50 text-rose-800 border border-rose-200 dark:bg-danger/15 dark:text-danger dark:border-danger/30" title={user.rejectedReason || 'Declined'}>
                            <XCircle className="w-3 h-3" />
                            Rejected
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-400 dark:border-emerald-500/30">
                            <CheckCircle2 className="w-3 h-3" />
                            Approved
                          </span>
                        )}
                      </td>

                      {/* Account State */}
                      <td className="px-3 py-3 whitespace-nowrap">
                        <span className={clsx(
                          'inline-flex items-center text-[10px] font-bold px-2 py-0.5 rounded-full border',
                          user.disabled
                            ? 'bg-rose-50 text-rose-800 border-rose-200 dark:bg-danger/15 dark:text-danger dark:border-danger/30'
                            : 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-400 dark:border-emerald-500/30'
                        )}>
                          {user.disabled ? '● Disabled' : '● Active'}
                        </span>
                      </td>

                      {/* Last Sign-In */}
                      <td className="px-3 py-3 whitespace-nowrap">
                        <span className="text-xs font-mono text-textMuted tabular-nums">
                          {user.lastSignInAt
                            ? new Date(user.lastSignInAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: '2-digit' })
                            : '—'}
                        </span>
                      </td>

                      {/* Actions */}
                      <td className="px-4 py-3 whitespace-nowrap" onClick={e => e.stopPropagation()}>
                        <div className="flex items-center justify-end gap-1">
                          {canWrite && isPending && (
                            <div className="flex items-center gap-1 mr-1">
                              <button
                                type="button"
                                onClick={() => handleApprove(user)}
                                disabled={approvingUid === user.uid}
                                className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[11px] transition flex items-center gap-1 shadow-sm disabled:opacity-50"
                                title="Approve and grant access"
                              >
                                {approvingUid === user.uid ? <Loader2 className="w-3 h-3 animate-spin" /> : <CheckCircle2 className="w-3 h-3" />}
                                <span>Approve</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setRejectingUser(user)}
                                className="px-2 py-1 rounded-lg border border-danger/30 bg-danger/10 hover:bg-danger/20 text-danger font-semibold text-[11px] transition flex items-center gap-1"
                                title="Decline access request"
                              >
                                <XCircle className="w-3 h-3" />
                                <span>Reject</span>
                              </button>
                            </div>
                          )}

                          {canWrite && isRejected && (
                            <button
                              type="button"
                              onClick={() => handleReAllow(user)}
                              disabled={reAllowingUid === user.uid}
                              className="px-2.5 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500 text-emerald-500 hover:text-white border border-emerald-500/40 font-bold text-[11px] transition flex items-center gap-1 disabled:opacity-50 mr-1"
                              title="Re-allow and approve this account"
                            >
                              {reAllowingUid === user.uid ? <Loader2 className="w-3 h-3 animate-spin" /> : <UserCheck className="w-3 h-3" />}
                              <span>Re-Allow</span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => onViewUser?.(user)}
                            className="p-1.5 rounded-lg text-textMuted hover:text-primary hover:bg-primary/10 transition"
                            title="Inspect user drawer"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </button>

                          {canWrite && (
                            <>
                              <button
                                type="button"
                                onClick={() => onEditRole?.(user)}
                                className="p-1.5 rounded-lg text-textMuted hover:text-amber-500 hover:bg-amber-500/10 transition"
                                title="Edit role & permissions"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>

                              <button
                                type="button"
                                onClick={() => onEditPlan?.(user)}
                                className="p-1.5 rounded-lg text-textMuted hover:text-primary hover:bg-primary/10 transition"
                                title="Manage membership plan tier & validity"
                              >
                                <Crown className="w-3.5 h-3.5" />
                              </button>

                              {isApproved && user.role !== 'admin' && (
                                <button
                                  type="button"
                                  onClick={() => setRejectingUser(user)}
                                  className="p-1.5 rounded-lg text-textMuted hover:text-danger hover:bg-danger/10 transition"
                                  title="Revoke access"
                                >
                                  <ShieldAlert className="w-3.5 h-3.5" />
                                </button>
                              )}

                              {user.disabled ? (
                                <button
                                  type="button"
                                  onClick={() => handleEnable(user)}
                                  disabled={enablingUid === user.uid}
                                  className="p-1.5 rounded-lg text-textMuted hover:text-emerald-500 hover:bg-emerald-500/10 transition disabled:opacity-50"
                                  title="Enable account"
                                >
                                  {enablingUid === user.uid
                                    ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                    : <UserCheck className="w-3.5 h-3.5" />}
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => onDisable?.(user)}
                                  className="p-1.5 rounded-lg text-textMuted hover:text-danger hover:bg-danger/10 transition"
                                  title="Disable account"
                                >
                                  <UserX className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </td>
                    </motion.tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Mobile Card Directory (< md) */}
        <div className="md:hidden divide-y divide-slate-200 dark:divide-zinc-800">
          {loading ? (
            <div className="p-4 space-y-3">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="skeleton h-20 rounded-xl" />
              ))}
            </div>
          ) : filtered.length === 0 ? (
            <div className="p-8 text-center text-textMuted text-sm">
              {statusFilter === 'pending'
                ? 'No pending access requests waiting for review'
                : 'No users found matching current filters'}
            </div>
          ) : (
            filtered.map((user) => {
              const status = user.approvalStatus || 'approved'
              const isPending = status === 'pending' && user.role !== 'admin'
              const isRejected = status === 'rejected' && user.role !== 'admin'
              const pendingUtr = user.pendingPlanRequest?.paymentRef

              return (
                <div
                  key={user.uid}
                  onClick={() => onViewUser?.(user)}
                  className={clsx(
                    'p-4 space-y-3 active:bg-slate-100 dark:active:bg-[#18181F] transition-colors cursor-pointer',
                    selectedUid === user.uid && 'bg-blue-50/70 dark:bg-primary/10'
                  )}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className={clsx(
                        'w-10 h-10 rounded-full flex items-center justify-center text-white text-sm font-bold shrink-0',
                        isPending
                          ? 'bg-gradient-to-tr from-amber-500 to-amber-600'
                          : isRejected
                            ? 'bg-gradient-to-tr from-rose-500 to-danger'
                            : 'bg-gradient-to-tr from-primary to-blue-400'
                      )}>
                        {(user.displayName || user.email || 'U')[0].toUpperCase()}
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-textPrimary truncate">{user.displayName || 'Unnamed'}</p>
                        <p className="text-xs text-textMuted truncate">{user.email}</p>
                      </div>
                    </div>

                    <span className="text-xs font-mono font-bold text-textPrimary bg-slate-100 dark:bg-[#18181F] border border-slate-200 dark:border-zinc-700 px-2 py-1 rounded-lg shrink-0">
                      {user.watchlistCount ?? 0} scrips
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className={clsx(
                      'text-[10px] font-bold px-2 py-0.5 rounded-full border uppercase',
                      user.role === 'admin'
                        ? 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-400 dark:border-amber-500/30'
                        : 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-[#18181F] dark:text-zinc-300 dark:border-zinc-700'
                    )}>
                      {user.role || 'user'}
                    </span>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full border uppercase bg-blue-50 text-blue-700 border-blue-200 dark:bg-primary/15 dark:text-primary dark:border-primary/30">
                      {user.plan || 'basic'}
                    </span>
                    <span className={clsx(
                      'text-[10px] font-bold px-2 py-0.5 rounded-full border',
                      isPending
                        ? 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-400 dark:border-amber-500/30'
                        : isRejected
                        ? 'bg-rose-50 text-rose-800 border-rose-200 dark:bg-danger/15 dark:text-danger dark:border-danger/30'
                        : 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-400 dark:border-emerald-500/30'
                    )}>
                      {isPending ? 'Pending' : isRejected ? 'Rejected' : user.disabled ? 'Disabled' : 'Approved'}
                    </span>
                    {pendingUtr && (
                      <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30">
                        UTR {pendingUtr}
                      </span>
                    )}
                  </div>

                  {canWrite && (
                    <div className="flex items-center justify-end gap-2 pt-1" onClick={e => e.stopPropagation()}>
                      {isPending && (
                        <button
                          type="button"
                          onClick={() => handleApprove(user)}
                          disabled={approvingUid === user.uid}
                          className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold"
                        >
                          Approve
                        </button>
                      )}
                      {isRejected && (
                        <button
                          type="button"
                          onClick={() => handleReAllow(user)}
                          disabled={reAllowingUid === user.uid}
                          className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold"
                        >
                          Re-Allow
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onEditPlan?.(user)}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 text-xs font-semibold text-textPrimary"
                      >
                        Plan
                      </button>
                      <button
                        type="button"
                        onClick={() => onViewUser?.(user)}
                        className="px-3 py-1.5 rounded-lg bg-primary text-white text-xs font-semibold"
                      >
                        Inspect
                      </button>
                    </div>
                  )}
                </div>
              )
            })
          )}
        </div>

        {/* Footer */}
        {!loading && filtered.length > 0 && (
          <div className="px-4 py-3 border-t border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#16161D] flex items-center justify-between flex-wrap gap-2">
            <p className="text-xs text-textMuted">
              Showing {filtered.length} of {users.length} loaded accounts
              {statusFilter !== 'all' && ` (${statusFilter})`}
              {search && ` matching "${search}"`}
            </p>
            <div className="flex items-center gap-3">
              {hasMoreUsers && (
                <button
                  type="button"
                  onClick={onLoadMore}
                  disabled={loadingMore}
                  className="px-3 py-1 rounded-lg bg-primary/15 hover:bg-primary/25 text-primary text-xs font-semibold transition flex items-center gap-1.5 disabled:opacity-50"
                >
                  {loadingMore && <Loader2 className="w-3 h-3 animate-spin" />}
                  <span>{loadingMore ? 'Loading…' : 'Load More Users'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={onRefresh}
                className="flex items-center gap-1.5 text-xs text-textMuted hover:text-textPrimary transition"
              >
                <RefreshCw className="w-3 h-3" /> Refresh
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Reject User Modal */}
      {rejectingUser && (
        <RejectUserModal
          user={rejectingUser}
          onClose={() => setRejectingUser(null)}
          onSuccess={() => {
            onReject?.(rejectingUser)
            onRefresh?.()
          }}
        />
      )}
    </div>
  )
}
