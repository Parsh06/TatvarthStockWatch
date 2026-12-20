import { Search, X } from 'lucide-react'
import clsx from 'clsx'

const EXCHANGES = ['BSE', 'NSE']

const CATEGORIES = [
  { value: 'Board Meeting',      color: 'blue'    },
  { value: 'Financial Results',  color: 'emerald' },
  { value: 'Dividend',           color: 'sky'     },
  { value: 'AGM/EGM',           color: 'violet'  },
  { value: 'Merger/Acquisition', color: 'amber'   },
  { value: 'Bonus/Split',        color: 'pink'    },
  { value: 'Rights Issue',       color: 'orange'  },
  { value: 'Insider Trading',    color: 'red'     },
  { value: 'Company Update',     color: 'indigo'  },
  { value: 'Other',              color: 'slate'   },
]

// base styles per color; data-[active] overrides applied via JS classname swap
const CHIP = {
  blue:    { base: 'bg-blue-50 border-blue-200 text-blue-800 dark:bg-blue-500/15 dark:border-blue-500/40 dark:text-blue-400', active: 'bg-blue-600 border-blue-600 text-white shadow-sm' },
  emerald: { base: 'bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-500/15 dark:border-emerald-500/40 dark:text-emerald-400', active: 'bg-emerald-600 border-emerald-600 text-white shadow-sm' },
  sky:     { base: 'bg-sky-50 border-sky-200 text-sky-800 dark:bg-sky-500/15 dark:border-sky-500/40 dark:text-sky-400', active: 'bg-sky-600 border-sky-600 text-white shadow-sm' },
  violet:  { base: 'bg-violet-50 border-violet-200 text-violet-800 dark:bg-violet-500/15 dark:border-violet-500/40 dark:text-violet-400', active: 'bg-violet-600 border-violet-600 text-white shadow-sm' },
  amber:   { base: 'bg-amber-50 border-amber-300 text-amber-800 dark:bg-amber-500/15 dark:border-amber-500/40 dark:text-amber-400', active: 'bg-amber-500 border-amber-500 text-white shadow-sm' },
  pink:    { base: 'bg-pink-50 border-pink-200 text-pink-800 dark:bg-pink-500/15 dark:border-pink-500/40 dark:text-pink-400', active: 'bg-pink-600 border-pink-600 text-white shadow-sm' },
  orange:  { base: 'bg-orange-50 border-orange-200 text-orange-800 dark:bg-orange-500/15 dark:border-orange-500/40 dark:text-orange-400', active: 'bg-orange-600 border-orange-600 text-white shadow-sm' },
  red:     { base: 'bg-rose-50 border-rose-200 text-rose-800 dark:bg-red-500/15 dark:border-red-500/40 dark:text-red-400', active: 'bg-rose-600 border-rose-600 text-white shadow-sm' },
  indigo:  { base: 'bg-indigo-50 border-indigo-200 text-indigo-800 dark:bg-indigo-500/15 dark:border-indigo-500/40 dark:text-indigo-400', active: 'bg-indigo-600 border-indigo-600 text-white shadow-sm' },
  slate:   { base: 'bg-slate-100 border-slate-200 text-slate-700 dark:bg-slate-500/15 dark:border-slate-500/40 dark:text-slate-400', active: 'bg-slate-700 border-slate-700 text-white shadow-sm' },
}

export default function AnnouncementFilters({ filters, onChange, categoryCounts = {} }) {
  function update(key) {
    return (e) => onChange({ ...filters, [key]: e.target.value })
  }
  function toggleCategory(val) {
    onChange({ ...filters, category: filters.category === val ? '' : val })
  }
  function toggleExchange(val) {
    onChange({ ...filters, exchange: filters.exchange === val ? '' : val })
  }
  function clearAll() {
    onChange({ exchange: '', category: '', fromDate: '', toDate: '', search: '' })
  }

  const hasFilters = filters.exchange || filters.category || filters.search

  return (
    <div className="space-y-3.5">
      {/* Row 1: search + exchange pills + clear */}
      <div className="flex flex-wrap gap-2.5 items-center">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 dark:text-zinc-500" />
          <input
            type="text"
            value={filters.search}
            onChange={update('search')}
            placeholder="Search company, scrip code, or filing subject..."
            className="w-full bg-slate-50 dark:bg-[#09090B] border border-slate-200 dark:border-zinc-800 rounded-xl pl-10 pr-4 py-2 text-slate-900 dark:text-zinc-100 placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-primary/30 text-sm transition"
          />
        </div>

        {/* Exchange toggle pills */}
        <div className="flex items-center bg-slate-100 dark:bg-[#09090B] border border-slate-200 dark:border-zinc-800 rounded-xl p-1 h-[38px] shrink-0">
          {['BSE', 'NSE', ''].map((ex) => {
            const label = ex || 'BOTH'
            const active = filters.exchange === ex
            return (
              <button
                key={label}
                type="button"
                onClick={() => onChange({ ...filters, exchange: ex })}
                className={clsx(
                  'px-3.5 py-1 text-xs font-semibold rounded-lg transition h-full',
                  active
                    ? 'bg-white dark:bg-[#121217] text-primary shadow-sm border border-slate-200/80 dark:border-zinc-700'
                    : 'text-slate-500 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100'
                )}
              >
                {label}
              </button>
            )
          })}
        </div>

        {hasFilters && (
          <button
            type="button"
            onClick={clearAll}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-600 dark:text-zinc-300 hover:text-slate-900 dark:hover:text-white border border-slate-200 dark:border-zinc-800 rounded-xl transition bg-slate-50 hover:bg-slate-100 dark:bg-[#09090B] dark:hover:bg-zinc-800"
          >
            <X className="w-3.5 h-3.5" /> Clear
          </button>
        )}
      </div>

      {/* Row 2: category chips — scrollable horizontally on mobile, wrap on desktop */}
      <div className="flex items-center gap-2 overflow-x-auto sm:flex-wrap scrollbar-hide pb-0.5">
        {CATEGORIES.map(({ value, color }) => {
          const count    = categoryCounts[value] || 0
          const isActive = filters.category === value
          const c        = CHIP[color]
          return (
            <button
              key={value}
              type="button"
              onClick={() => toggleCategory(value)}
              className={clsx(
                'shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border transition',
                isActive ? c.active : c.base,
                count === 0 && !isActive && 'opacity-45 hover:opacity-80'
              )}
            >
              <span>{value}</span>
              {count > 0 && (
                <span className={clsx(
                  'min-w-[18px] px-1.5 py-0.2 rounded-full text-[10px] font-mono font-bold text-center',
                  isActive ? 'bg-white/25 text-white' : 'bg-black/10 dark:bg-white/10'
                )}>
                  {count}
                </span>
              )}
            </button>
          )
        })}
      </div>
    </div>
  )
}
