import { motion } from 'framer-motion'
import clsx from 'clsx'

/**
 * AdminStatCard
 * Stitch-styled institutional KPI card supporting light porcelain & dark obsidian surfaces.
 */
export default function AdminStatCard({ label, value, sub, icon: Icon, color = 'text-primary', trend, loading = false }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25, ease: 'easeOut' }}
      className="bg-white dark:bg-[#121217] border border-slate-200 dark:border-zinc-800 hover:border-slate-300 dark:hover:border-zinc-700 rounded-2xl p-4 sm:p-5 flex flex-col gap-2.5 shadow-sm transition-colors"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold text-textMuted uppercase tracking-wider truncate">{label}</span>
        {Icon && (
          <div className="w-8 h-8 rounded-xl bg-slate-100 dark:bg-[#18181F] border border-slate-200 dark:border-zinc-800 flex items-center justify-center shrink-0">
            <Icon className={clsx('w-4 h-4', color)} />
          </div>
        )}
      </div>

      {loading ? (
        <div className="skeleton h-8 w-24 rounded-lg" />
      ) : (
        <span className="text-2xl sm:text-3xl font-bold font-mono text-textPrimary tabular-nums">
          {value ?? '—'}
        </span>
      )}

      {sub && (
        <span className="text-xs text-textMuted truncate">{sub}</span>
      )}

      {trend !== undefined && !loading && (
        <div className={clsx(
          'inline-flex items-center gap-1 text-xs font-mono font-semibold px-2 py-0.5 rounded-full w-fit border',
          trend > 0
            ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-400 dark:border-emerald-500/30'
            : trend < 0
            ? 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-danger/15 dark:text-danger dark:border-danger/30'
            : 'bg-slate-100 text-textMuted border-slate-200 dark:bg-[#18181F] dark:border-zinc-800'
        )}>
          {trend > 0 ? '↑' : trend < 0 ? '↓' : '—'} {Math.abs(trend)}%
        </div>
      )}
    </motion.div>
  )
}
