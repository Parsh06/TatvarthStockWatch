import { useState, useMemo } from 'react'
import { motion } from 'framer-motion'
import {
  History, User, Shield, Trash2, UserCheck, UserX,
  Filter, RefreshCw, Loader2, Calendar, Search, Download,
  Crown, Bell, Cpu, SlidersHorizontal, ShieldAlert
} from 'lucide-react'
import clsx from 'clsx'
import { exportToCSV } from '../../utils/csvParser'
import toast from 'react-hot-toast'

const ACTION_CONFIG = {
  APPROVE_USER: {
    label: 'Approved Access',
    color: 'text-emerald-800 bg-emerald-50 border-emerald-200 dark:text-emerald-400 dark:bg-emerald-500/15 dark:border-emerald-500/30',
    icon: UserCheck,
  },
  REJECT_USER: {
    label: 'Rejected Access',
    color: 'text-rose-700 bg-rose-50 border-rose-200 dark:text-danger dark:bg-danger/15 dark:border-danger/30',
    icon: ShieldAlert,
  },
  USER_ACCESS_REALLOWED: {
    label: 'Re-Allowed Access',
    color: 'text-emerald-800 bg-emerald-50 border-emerald-200 dark:text-emerald-400 dark:bg-emerald-500/15 dark:border-emerald-500/30',
    icon: UserCheck,
  },
  DISABLE_USER: {
    label: 'Disabled User',
    color: 'text-rose-700 bg-rose-50 border-rose-200 dark:text-danger dark:bg-danger/15 dark:border-danger/30',
    icon: UserX,
  },
  ENABLE_USER: {
    label: 'Enabled User',
    color: 'text-emerald-800 bg-emerald-50 border-emerald-200 dark:text-emerald-400 dark:bg-emerald-500/15 dark:border-emerald-500/30',
    icon: UserCheck,
  },
  DELETE_USER_PERMANENT: {
    label: 'Permanent Delete',
    color: 'text-rose-700 bg-rose-50 border-rose-200 dark:text-danger dark:bg-danger/15 dark:border-danger/30',
    icon: Trash2,
  },
  SET_ROLE: {
    label: 'Changed Role',
    color: 'text-amber-800 bg-amber-50 border-amber-200 dark:text-amber-400 dark:bg-amber-500/15 dark:border-amber-500/30',
    icon: Shield,
  },
  UPGRADE_USER_PLAN: {
    label: 'Upgraded Plan',
    color: 'text-blue-700 bg-blue-50 border-blue-200 dark:text-blue-400 dark:bg-primary/15 dark:border-primary/30',
    icon: Crown,
  },
  DOWNGRADE_USER_PLAN: {
    label: 'Downgraded Plan',
    color: 'text-amber-800 bg-amber-50 border-amber-200 dark:text-amber-400 dark:bg-amber-500/15 dark:border-amber-500/30',
    icon: Crown,
  },
  REVOKE_USER_PLAN: {
    label: 'Revoked Plan',
    color: 'text-rose-700 bg-rose-50 border-rose-200 dark:text-danger dark:bg-danger/15 dark:border-danger/30',
    icon: Crown,
  },
  DELETE_WATCHLIST_ENTRY: {
    label: 'Deleted Watchlist',
    color: 'text-blue-700 bg-blue-50 border-blue-200 dark:text-blue-400 dark:bg-blue-500/15 dark:border-blue-500/30',
    icon: Trash2,
  },
  DELETE_PUSH_DEVICE: {
    label: 'Removed Push Device',
    color: 'text-purple-700 bg-purple-50 border-purple-200 dark:text-purple-400 dark:bg-purple-500/15 dark:border-purple-500/30',
    icon: Trash2,
  },
  SEND_DIRECT_USER_NOTICE: {
    label: 'Direct Notice',
    color: 'text-sky-700 bg-sky-50 border-sky-200 dark:text-sky-400 dark:bg-sky-500/15 dark:border-sky-500/30',
    icon: Bell,
  },
  UPDATE_PLATFORM_CONFIG: {
    label: 'Platform Config',
    color: 'text-amber-800 bg-amber-50 border-amber-200 dark:text-amber-400 dark:bg-amber-500/15 dark:border-amber-500/30',
    icon: SlidersHorizontal,
  },
  TRIGGER_CRON_PIPELINE: {
    label: 'Cron Pipeline',
    color: 'text-blue-700 bg-blue-50 border-blue-200 dark:text-blue-400 dark:bg-primary/15 dark:border-primary/30',
    icon: Cpu,
  },
  FLUSH_SYSTEM_CACHE: {
    label: 'Flushed Cache',
    color: 'text-teal-700 bg-teal-50 border-teal-200 dark:text-teal-400 dark:bg-teal-500/15 dark:border-teal-500/30',
    icon: Cpu,
  },
  RESET_REDIS_CIRCUIT_BREAKER: {
    label: 'Reset Redis Circuit',
    color: 'text-teal-700 bg-teal-50 border-teal-200 dark:text-teal-400 dark:bg-teal-500/15 dark:border-teal-500/30',
    icon: Cpu,
  },
  ADMIN_DIRECT_NOTIFY: {
    label: 'Direct Notice',
    color: 'text-sky-700 bg-sky-50 border-sky-200 dark:text-sky-400 dark:bg-sky-500/15 dark:border-sky-500/30',
    icon: Bell,
  },
  DELETE_USER_FAMILY_PAN: {
    label: 'Removed Family PAN',
    color: 'text-amber-800 bg-amber-50 border-amber-200 dark:text-amber-400 dark:bg-amber-500/15 dark:border-amber-500/30',
    icon: Trash2,
  },
  UPDATE_USER_PREFS: {
    label: 'Updated User Prefs',
    color: 'text-blue-700 bg-blue-50 border-blue-200 dark:text-blue-400 dark:bg-primary/15 dark:border-primary/30',
    icon: SlidersHorizontal,
  },
  RESET_USER_AI_QUOTA: {
    label: 'Reset AI Quota',
    color: 'text-amber-800 bg-amber-50 border-amber-200 dark:text-amber-400 dark:bg-amber-500/15 dark:border-amber-500/30',
    icon: Cpu,
  },
  PERMANENT_DELETE_USER: {
    label: 'Permanent Delete',
    color: 'text-rose-700 bg-rose-50 border-rose-200 dark:text-danger dark:bg-danger/15 dark:border-danger/30',
    icon: Trash2,
  },
  BASKET_MODERATED_DELETE: {
    label: 'Moderated Basket',
    color: 'text-rose-700 bg-rose-50 border-rose-200 dark:text-danger dark:bg-danger/15 dark:border-danger/30',
    icon: Trash2,
  },
}

/**
 * AdminAuditTable
 *
 * Stitch-redesigned Audit Trail table:
 * - Dark obsidian (#16161D) & porcelain light (#F1F5F9) column headers
 * - Resolves actorUid & targetUid against loaded user emails cleanly
 * - Responsive mobile cards (< md) + desktop audit table (md+)
 */
export default function AdminAuditTable({ logs = [], users = [], loading = false, onRefresh }) {
  const [actionFilter, setActionFilter] = useState('ALL')
  const [searchTerm, setSearchTerm] = useState('')

  const emailByUid = useMemo(() => {
    const map = {}
    users.forEach((u) => {
      if (u?.uid) map[u.uid] = u.email || u.displayName || u.uid
    })
    return map
  }, [users])

  const resolveActor = (log) =>
    log.actorEmail || (log.actorUid && emailByUid[log.actorUid]) || log.actorUid || 'System'

  const filteredLogs = useMemo(() => {
    return logs.filter((log) => {
      if (actionFilter !== 'ALL' && log.action !== actionFilter) return false
      if (!searchTerm.trim()) return true
      const q = searchTerm.toLowerCase()
      const actorResolved = (log.actorEmail || (log.actorUid && emailByUid[log.actorUid]) || '').toLowerCase()
      const targetResolved = (log.targetUid && emailByUid[log.targetUid] || '').toLowerCase()
      return (
        actorResolved.includes(q) ||
        targetResolved.includes(q) ||
        (log.targetUid || '').toLowerCase().includes(q) ||
        (log.actorUid || '').toLowerCase().includes(q) ||
        (log.action || '').toLowerCase().includes(q) ||
        JSON.stringify(log.payload || {}).toLowerCase().includes(q)
      )
    })
  }, [logs, emailByUid, actionFilter, searchTerm])

  const handleExportCsv = () => {
    if (!filteredLogs.length) {
      toast.error('No audit records to export')
      return
    }
    const exportData = filteredLogs.map((log) => ({
      ID: log.id,
      Timestamp: log.timestamp || '',
      ActorEmail: log.actorEmail || '',
      ActorUID: log.actorUid || '',
      Action: log.action || '',
      TargetUID: log.targetUid || '',
      Payload: JSON.stringify(log.payload || {}),
    }))
    exportToCSV(exportData, `audit_trail_${new Date().toISOString().split('T')[0]}.csv`)
    toast.success(`Exported ${exportData.length} audit records to CSV`)
  }

  return (
    <div className="space-y-4">
      {/* Filters & search */}
      <div className="flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 flex-1">
          <div className="relative flex-1 sm:max-w-xs">
            <Search className="w-4 h-4 text-textMuted absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Filter by admin, target UID, payload..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-10 pr-3 py-2 text-xs bg-white dark:bg-[#121217] border border-slate-200 dark:border-zinc-800 rounded-xl text-textPrimary placeholder:text-textMuted/60 focus:outline-none focus:border-primary transition"
            />
          </div>

          <div className="flex items-center gap-2 bg-white dark:bg-[#121217] border border-slate-200 dark:border-zinc-800 rounded-xl px-3 py-2 text-xs">
            <Filter className="w-3.5 h-3.5 text-textMuted shrink-0" />
            <select
              value={actionFilter}
              onChange={(e) => setActionFilter(e.target.value)}
              className="w-full bg-transparent text-xs text-textPrimary focus:outline-none cursor-pointer dark:[color-scheme:dark]"
            >
              <option value="ALL">All Actions</option>
              <option value="APPROVE_USER">Approved Access</option>
              <option value="REJECT_USER">Rejected Access</option>
              <option value="UPGRADE_USER_PLAN">Plan Upgraded</option>
              <option value="REVOKE_USER_PLAN">Plan Revoked</option>
              <option value="SET_ROLE">Role / Entitlement Updated</option>
              <option value="DISABLE_USER">Account Disabled</option>
              <option value="ENABLE_USER">Account Enabled</option>
              <option value="DELETE_USER_PERMANENT">Permanent User Delete</option>
              <option value="UPDATE_PLATFORM_CONFIG">Platform Config Updated</option>
              <option value="PUBLISH_SYSTEM_BROADCAST">System Broadcast Published</option>
              <option value="TRIGGER_CRON_PIPELINE">Cron Pipeline Executed</option>
              <option value="FLUSH_SYSTEM_CACHE">System Cache Flushed</option>
              <option value="MANUAL_MIDNIGHT_WIPE">Manual Midnight Wipe</option>
            </select>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleExportCsv}
            className="flex-1 sm:flex-none flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-textPrimary bg-white dark:bg-[#121217] border border-slate-200 dark:border-zinc-800 hover:bg-slate-100 dark:hover:bg-[#18181F] transition shadow-sm"
            title="Export audit log as CSV"
          >
            <Download className="w-3.5 h-3.5 text-primary" />
            <span>Export CSV</span>
          </button>

          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="flex-1 sm:flex-none flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-textMuted hover:text-textPrimary bg-white dark:bg-[#121217] border border-slate-200 dark:border-zinc-800 hover:bg-slate-100 dark:hover:bg-[#18181F] transition disabled:opacity-50"
          >
            <RefreshCw className={clsx('w-3.5 h-3.5', loading && 'animate-spin')} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Table & Cards container */}
      <div className="bg-white dark:bg-[#121217] overflow-hidden rounded-2xl border border-slate-200 dark:border-zinc-800 shadow-sm">
        {/* Desktop Table (md+) */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="bg-slate-100 dark:bg-[#16161D] border-b border-slate-200 dark:border-zinc-800 text-slate-600 dark:text-zinc-400 text-[11px] font-semibold uppercase tracking-wider">
              <tr>
                <th className="px-4 py-3 whitespace-nowrap">Timestamp</th>
                <th className="px-4 py-3 whitespace-nowrap">Admin (Actor)</th>
                <th className="px-4 py-3 whitespace-nowrap">Action</th>
                <th className="px-4 py-3 whitespace-nowrap">Target UID</th>
                <th className="px-4 py-3 whitespace-nowrap">Details / Payload</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/70 dark:divide-zinc-800/80">
              {loading && !logs.length ? (
                <tr>
                  <td colSpan={5} className="py-12 text-center text-textMuted">
                    <Loader2 className="w-6 h-6 animate-spin mx-auto text-primary mb-2" />
                    Loading audit trail...
                  </td>
                </tr>
              ) : filteredLogs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-12 text-center text-textMuted">
                    <History className="w-8 h-8 mx-auto text-textMuted/40 mb-2" />
                    No audit log records found
                  </td>
                </tr>
              ) : (
                filteredLogs.map((log) => {
                  const conf = ACTION_CONFIG[log.action] || {
                    label: log.action || 'Unknown',
                    color: 'text-textMuted bg-slate-100 dark:bg-[#18181F] border-slate-200 dark:border-zinc-700',
                    icon: History,
                  }
                  const ActionIcon = conf.icon

                  return (
                    <motion.tr
                      key={log.id}
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      className="hover:bg-slate-50 dark:hover:bg-[#18181F] transition-colors"
                    >
                      <td className="px-4 py-3 whitespace-nowrap text-textMuted font-mono text-[11px]">
                        <div className="flex items-center gap-1.5">
                          <Calendar className="w-3.5 h-3.5 text-textMuted/60 shrink-0" />
                          <span>
                            {log.timestamp
                              ? new Date(log.timestamp).toLocaleString('en-IN', {
                                  dateStyle: 'medium',
                                  timeStyle: 'short',
                                })
                              : '—'}
                          </span>
                        </div>
                      </td>

                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <User className="w-3.5 h-3.5 text-textMuted/60 shrink-0" />
                          <span className="font-medium text-textPrimary truncate max-w-[200px]" title={log.actorUid || ''}>
                            {resolveActor(log)}
                          </span>
                        </div>
                      </td>

                      <td className="px-4 py-3 whitespace-nowrap">
                        <span
                          className={clsx(
                            'inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border',
                            conf.color
                          )}
                        >
                          <ActionIcon className="w-3 h-3" />
                          {conf.label}
                        </span>
                      </td>

                      <td className="px-4 py-3 whitespace-nowrap font-mono text-[11px] text-textMuted">
                        {log.targetUid ? (
                          <span title={log.targetUid} className="truncate max-w-[160px] inline-block">
                            {emailByUid[log.targetUid] || (log.targetUid.length > 14 ? `${log.targetUid.slice(0, 12)}…` : log.targetUid)}
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>

                      <td className="px-4 py-3 text-textMuted">
                        <pre className="text-[11px] font-mono bg-slate-100 dark:bg-[#09090B] border border-slate-200 dark:border-zinc-800 text-slate-800 dark:text-zinc-300 px-2.5 py-1 rounded-lg max-w-xs truncate overflow-hidden">
                          {JSON.stringify(log.payload || {})}
                        </pre>
                      </td>
                    </motion.tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Mobile Cards (< md) */}
        <div className="md:hidden divide-y divide-slate-200 dark:divide-zinc-800">
          {loading && !logs.length ? (
            <div className="py-12 text-center text-textMuted text-xs">
              <Loader2 className="w-5 h-5 animate-spin mx-auto text-primary mb-2" />
              Loading audit trail…
            </div>
          ) : filteredLogs.length === 0 ? (
            <div className="py-10 text-center text-textMuted text-xs">
              No audit log records found
            </div>
          ) : (
            filteredLogs.map((log) => {
              const conf = ACTION_CONFIG[log.action] || {
                label: log.action || 'Unknown',
                color: 'text-textMuted bg-slate-100 dark:bg-[#18181F] border-slate-200 dark:border-zinc-700',
                icon: History,
              }
              const ActionIcon = conf.icon
              return (
                <div key={log.id} className="p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className={clsx('inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-semibold border', conf.color)}>
                      <ActionIcon className="w-3 h-3" />
                      {conf.label}
                    </span>
                    <span className="text-[10px] font-mono text-textMuted">
                      {log.timestamp ? new Date(log.timestamp).toLocaleDateString('en-IN') : '—'}
                    </span>
                  </div>
                  <p className="text-xs font-medium text-textPrimary truncate">
                    Actor: {resolveActor(log)}
                  </p>
                  <pre className="text-[10px] font-mono bg-slate-100 dark:bg-[#09090B] border border-slate-200 dark:border-zinc-800 text-slate-700 dark:text-zinc-300 px-2.5 py-1.5 rounded-lg overflow-x-auto">
                    {JSON.stringify(log.payload || {})}
                  </pre>
                </div>
              )
            })
          )}
        </div>

        {filteredLogs.length > 0 && (
          <div className="px-4 py-2.5 border-t border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#16161D] text-[11px] text-textMuted flex items-center justify-between">
            <span>Showing {filteredLogs.length} audit records</span>
            <span>Immutable Firestore log</span>
          </div>
        )}
      </div>
    </div>
  )
}
