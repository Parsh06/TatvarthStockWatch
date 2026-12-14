import { useState, useMemo } from 'react'
import { TrendingUp, TrendingDown, BarChart2, Layers, ChevronDown, ChevronUp } from 'lucide-react'
import clsx from 'clsx'

function inferExchange(index) {
  if (index?.exchange) return index.exchange
  const n = (index?.name || '').toUpperCase()
  return (n.includes('NIFTY') || n.includes('VIX')) ? 'NSE' : 'BSE'
}

function inferCategory(index) {
  if (index?.category) return index.category
  const n = (index?.name || '').toUpperCase()
  if (n.includes('SENSEX') || n.includes('MIDCAP') || n.includes('SMALLCAP') || n.includes('BSE 100') || n.includes('BSE 200') || n.includes('BSE 500') || n.includes('BSE 1000') || n.includes('NIFTY 50') || n.includes('NIFTY NEXT') || n.includes('VIX') || n.includes('BHARAT 22') || n.includes('INDIA 150') || n.includes('TOTAL MARKET') || n.includes('LARGEMIDCAP')) {
    return 'broad'
  }
  return 'sector'
}

function IndexCard({ index, primary = false }) {
  const isUp = index.changePercent >= 0
  const exch = inferExchange(index)

  return (
    <div className={clsx(
      'glass-panel rounded-2xl p-5 transition-all hover:-translate-y-0.5 hover:shadow-lg',
      primary && 'border-primary/20'
    )}>
      <div className="flex items-center justify-between gap-2 mb-3">
        <p className="text-xs font-semibold text-textMuted uppercase tracking-wider truncate" title={index.name}>
          {index.name}
        </p>
        <span className={clsx(
          'text-[10px] font-bold px-1.5 py-0.5 rounded border flex-shrink-0',
          exch === 'NSE'
            ? 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/20'
            : 'bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/20'
        )}>
          {exch}
        </span>
      </div>
      <p className="text-xl font-bold font-display text-textPrimary tabular-nums">
        {index.value.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
      </p>
      <div className={clsx(
        'flex items-center gap-1 mt-2 text-sm font-semibold',
        isUp ? 'text-emerald-600 dark:text-emerald-400' : 'text-danger'
      )}>
        {isUp ? <TrendingUp className="w-3.5 h-3.5 flex-shrink-0" /> : <TrendingDown className="w-3.5 h-3.5 flex-shrink-0" />}
        <span className="tabular-nums">
          {isUp ? '+' : ''}{index.change.toFixed(2)}
        </span>
        <span className="text-xs font-medium opacity-80">
          ({isUp ? '+' : ''}{index.changePercent.toFixed(2)}%)
        </span>
      </div>
    </div>
  )
}

function CompactSectorTile({ index }) {
  const isUp = index.changePercent >= 0
  const exch = inferExchange(index)

  return (
    <div className="bg-surface/60 dark:bg-white/[0.03] border border-border rounded-xl px-3 py-2.5 hover:bg-surfaceHover transition-colors">
      <div className="flex items-center justify-between gap-1.5 mb-1">
        <p className="text-[11px] font-semibold text-textPrimary truncate" title={index.name}>
          {index.name}
        </p>
        <span className="text-[9px] font-bold text-textMuted uppercase flex-shrink-0">
          {exch}
        </span>
      </div>
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-sm font-bold text-textPrimary tabular-nums">
          {index.value.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
        </span>
        <span className={clsx(
          'text-[11px] font-semibold tabular-nums flex-shrink-0',
          isUp ? 'text-emerald-600 dark:text-emerald-400' : 'text-danger'
        )}>
          {isUp ? '+' : ''}{index.changePercent.toFixed(2)}%
        </span>
      </div>
    </div>
  )
}

function IndexSkeleton() {
  return (
    <div className="glass-panel rounded-2xl p-5 space-y-3">
      <div className="h-3 w-24 skeleton rounded" />
      <div className="h-6 w-32 skeleton rounded" />
      <div className="h-4 w-20 skeleton rounded" />
    </div>
  )
}

export default function PrimaryIndicesWidget({ data, loading, error }) {
  const [sectorTab, setSectorTab] = useState('bse_sector') // 'bse_sector' | 'bse_broad' | 'nse' | 'all'
  const [expanded, setExpanded] = useState(false)

  const primaryBenchmarks = useMemo(() => (Array.isArray(data) ? data.slice(0, 4) : []), [data])
  const extraIndices = useMemo(() => (Array.isArray(data) ? data.slice(4) : []), [data])

  const counts = useMemo(() => {
    const bseSector = extraIndices.filter(i => inferExchange(i) === 'BSE' && inferCategory(i) === 'sector')
    const bseBroad  = extraIndices.filter(i => inferExchange(i) === 'BSE' && inferCategory(i) === 'broad')
    const nse       = extraIndices.filter(i => inferExchange(i) === 'NSE')
    return { bseSector, bseBroad, nse, all: extraIndices }
  }, [extraIndices])

  // Auto-select available tab if bse_sector is empty
  const effectiveTab = useMemo(() => {
    if (sectorTab === 'bse_sector' && counts.bseSector.length > 0) return 'bse_sector'
    if (sectorTab === 'bse_broad' && counts.bseBroad.length > 0) return 'bse_broad'
    if (sectorTab === 'nse' && counts.nse.length > 0) return 'nse'
    if (sectorTab === 'all') return 'all'
    if (counts.bseSector.length > 0) return 'bse_sector'
    if (counts.bseBroad.length > 0) return 'bse_broad'
    if (counts.nse.length > 0) return 'nse'
    return 'all'
  }, [sectorTab, counts])

  const activeList = useMemo(() => {
    if (effectiveTab === 'bse_sector') return counts.bseSector
    if (effectiveTab === 'bse_broad') return counts.bseBroad
    if (effectiveTab === 'nse') return counts.nse
    return counts.all
  }, [effectiveTab, counts])

  if (loading) {
    return (
      <div className="grid grid-cols-2 md:grid-cols-2 xl:grid-cols-4 gap-4">
        {[1,2,3,4].map(i => <IndexSkeleton key={i} />)}
      </div>
    )
  }

  if (error || !data || data.length === 0) {
    return (
      <div className="glass-panel rounded-2xl p-5 text-center text-textMuted text-sm">
        <BarChart2 className="w-6 h-6 mx-auto mb-2 opacity-30" />
        Unable to load market indices
      </div>
    )
  }

  const visibleExtras = expanded ? activeList : activeList.slice(0, 6)

  return (
    <div className="space-y-4">
      {/* Top 4 Benchmark Indices */}
      <div className="grid grid-cols-2 md:grid-cols-2 xl:grid-cols-4 gap-4">
        {primaryBenchmarks.map((idx, i) => (
          <IndexCard key={idx.name || i} index={idx} primary={i < 2} />
        ))}
      </div>

      {/* BSE & NSE Sectoral + Broad Market Strip */}
      {extraIndices.length > 0 && (
        <div className="glass-panel rounded-2xl p-4 sm:p-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-3.5">
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-primary flex-shrink-0" />
              <h3 className="text-xs font-bold uppercase tracking-wider text-textPrimary">
                BSE & NSE Sectoral / Broad Indices
              </h3>
              <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-white/5 text-textMuted border border-border tabular-nums">
                {activeList.length}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {[
                { key: 'bse_sector', label: 'BSE Sectors', count: counts.bseSector.length },
                { key: 'bse_broad',  label: 'BSE Broad',   count: counts.bseBroad.length },
                { key: 'nse',        label: 'NSE Sectors', count: counts.nse.length },
                { key: 'all',        label: 'All',         count: counts.all.length },
              ].filter(t => t.count > 0).map(tab => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => { setSectorTab(tab.key); setExpanded(false) }}
                  className={clsx(
                    'px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-all border',
                    effectiveTab === tab.key
                      ? 'bg-primary text-white border-primary shadow-sm'
                      : 'bg-surface/70 dark:bg-white/5 text-textMuted border-border hover:text-textPrimary'
                  )}
                >
                  {tab.label} ({tab.count})
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
            {visibleExtras.map((idx, i) => (
              <CompactSectorTile key={idx.name || i} index={idx} />
            ))}
          </div>

          {activeList.length > 6 && (
            <div className="mt-3 flex justify-center">
              <button
                type="button"
                onClick={() => setExpanded(prev => !prev)}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-semibold text-primary hover:bg-primary/10 transition-colors"
              >
                {expanded ? (
                  <>
                    Show fewer sectors <ChevronUp className="w-3.5 h-3.5" />
                  </>
                ) : (
                  <>
                    Show all {activeList.length} indices <ChevronDown className="w-3.5 h-3.5" />
                  </>
                )}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
