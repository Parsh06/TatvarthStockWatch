import { useState, useEffect, useCallback } from 'react'
import {
  SlidersHorizontal, Play, RefreshCw, Trash2, Layers, CheckCircle2,
  Crown, ShieldAlert, Loader2, ExternalLink, Sparkles, Clock
} from 'lucide-react'
import clsx from 'clsx'
import toast from 'react-hot-toast'
import { apiClient } from '../../services/apiClient'

const CADENCE_WINDOW_DEFS = [
  { key: 'CORE_TRADING_HOURS', label: 'Core Trading (08:30-16:00)' },
  { key: 'PRE_MARKET_HOURS', label: 'Pre-Market (07:30-08:30)' },
  { key: 'EVENING_RESULTS_HOURS', label: 'Evening Results (16:00-23:45)' },
  { key: 'SATURDAY_BOARD_MEETINGS', label: 'Saturday Filings' },
  { key: 'SUNDAY_OFF_MARKET', label: 'Sunday Off-Market' },
  { key: 'MARKET_HOLIDAY', label: 'Trading Holiday' },
  { key: 'DEEP_NIGHT', label: 'Deep Night (23:46-07:29)' },
]

const PLAN_FIELD_DEFS = [
  { key: 'priceMonthly', label: 'Monthly Price (₹)' },
  { key: 'priceAnnual', label: 'Annual Price (₹)' },
  { key: 'maxWatchlist', label: 'Max Watchlist (-1=∞)' },
  { key: 'maxDailyAi', label: 'Daily AI Quota (-1=∞)' },
  { key: 'maxFamilyPans', label: 'Family PANs (-1=∞)' },
  { key: 'maxBaskets', label: 'Max Baskets (-1=∞)' },
]

export default function MissionSuperControls({ canWrite, onAuditChange }) {
  // ── 1. Platform Config & Plan Overrides ───────────────────────────────────
  const [configLoading, setConfigLoading] = useState(true)
  const [savingConfig, setSavingConfig] = useState(false)
  const [featureFlags, setFeatureFlags] = useState({
    maintenanceMode: false,
    maintenanceMessage: '',
    registrationsOpen: true,
    ipoAiEnabled: true,
    announcementAiEnabled: true,
  })
  const [tierDrafts, setTierDrafts] = useState({
    basic: {},
    pro: {},
    premium: {},
  })
  const [cadenceConfig, setCadenceConfig] = useState({
    mode: 'AUTO',
    windowMinutes: {
      CORE_TRADING_HOURS: 0,
      PRE_MARKET_HOURS: 2,
      EVENING_RESULTS_HOURS: 2,
      SATURDAY_BOARD_MEETINGS: 5,
      SUNDAY_OFF_MARKET: 30,
      MARKET_HOLIDAY: 30,
      DEEP_NIGHT: 30,
    },
  })

  // ── 2. IPO Auto-Allotment Manual Trigger ──────────────────────────────────
  const [ipoSymbol, setIpoSymbol] = useState('')
  const [ipoName, setIpoName] = useState('')
  const [ipoRegistrar, setIpoRegistrar] = useState('KFINTECH')
  const [runFullPipeline, setRunFullPipeline] = useState(false)
  const [forceCheck, setForceCheck] = useState(false)
  const [runningIpoCheck, setRunningIpoCheck] = useState(false)
  const [ipoResult, setIpoResult] = useState(null)

  // ── 3. Public Baskets Moderation ──────────────────────────────────────────
  const [baskets, setBaskets] = useState([])
  const [loadingBaskets, setLoadingBaskets] = useState(true)
  const [deletingSlug, setDeletingSlug] = useState(null)

  const loadConfig = useCallback(async () => {
    setConfigLoading(true)
    try {
      const res = await apiClient('/api/admin/system/config')
      if (res?.config?.featureFlags) {
        setFeatureFlags(prev => ({ ...prev, ...res.config.featureFlags }))
      }
      if (res?.config?.cadenceConfig) {
        setCadenceConfig(prev => ({
          mode: res.config.cadenceConfig.mode || 'AUTO',
          windowMinutes: { ...prev.windowMinutes, ...(res.config.cadenceConfig.windowMinutes || {}) },
        }))
      }
      if (res?.effectivePlanLimits) {
        setTierDrafts({
          basic: { ...res.effectivePlanLimits.basic },
          pro: { ...res.effectivePlanLimits.pro },
          premium: { ...res.effectivePlanLimits.premium },
        })
      }
    } catch (err) {
      console.error('Failed to load platform config:', err)
    } finally {
      setConfigLoading(false)
    }
  }, [])

  const loadBaskets = useCallback(async () => {
    setLoadingBaskets(true)
    try {
      const res = await apiClient('/api/admin/baskets')
      if (res?.baskets) setBaskets(res.baskets)
    } catch (err) {
      console.error('Failed to load baskets:', err)
    } finally {
      setLoadingBaskets(false)
    }
  }, [])

  useEffect(() => {
    loadConfig()
    loadBaskets()
  }, [loadConfig, loadBaskets])

  const handleSaveConfig = async (resetPlanOverrides = false, resetCadenceConfig = false) => {
    if (!canWrite) return toast.error('Write entitlement required')
    setSavingConfig(true)
    try {
      const payload = {
        featureFlags,
        ...(resetPlanOverrides ? { resetPlanOverrides: true } : { planOverrides: tierDrafts }),
        ...(resetCadenceConfig ? { resetCadenceConfig: true } : { cadenceConfig }),
      }

      const res = await apiClient('/api/admin/system/config', {
        method: 'PATCH',
        body: JSON.stringify(payload),
      })

      if (res?.config?.featureFlags) setFeatureFlags(res.config.featureFlags)
      if (res?.config?.cadenceConfig) setCadenceConfig(res.config.cadenceConfig)
      if (res?.effectivePlanLimits) setTierDrafts(res.effectivePlanLimits)

      toast.success(
        resetPlanOverrides || resetCadenceConfig
          ? 'Overrides reset to factory defaults'
          : 'Platform settings, cadence & plan limits saved'
      )
      onAuditChange?.()
    } catch (err) {
      toast.error(err.message || 'Failed to save platform config')
    } finally {
      setSavingConfig(false)
    }
  }

  const handleTierChange = (tier, key, rawVal) => {
    const parsed = rawVal === '' ? '' : Number(rawVal)
    setTierDrafts(prev => ({
      ...prev,
      [tier]: {
        ...prev[tier],
        [key]: Number.isNaN(parsed) ? prev[tier]?.[key] : parsed,
      },
    }))
  }

  const handleTriggerIpoCheck = async (e) => {
    e.preventDefault()
    if (!canWrite) return toast.error('Write entitlement required')
    if (!ipoSymbol.trim()) return toast.error('Registrar IPO symbol/code is required')

    setRunningIpoCheck(true)
    setIpoResult(null)
    try {
      const res = await apiClient('/api/admin/ipo/trigger-auto-check', {
        method: 'POST',
        body: JSON.stringify({
          symbol: ipoSymbol.trim(),
          ipoName: ipoName.trim() || ipoSymbol.trim(),
          registrar: ipoRegistrar,
          runFullPipeline,
          force: forceCheck,
        }),
      })
      setIpoResult(res?.result || res)
      toast.success('IPO auto-allotment pipeline finished')
      onAuditChange?.()
    } catch (err) {
      toast.error(err.message || 'IPO auto-check trigger failed')
    } finally {
      setRunningIpoCheck(false)
    }
  }

  const handleDeleteBasket = async (basket) => {
    if (!canWrite) return toast.error('Write entitlement required')
    if (!window.confirm(`Permanently delete public basket "${basket.title}" (/${basket.slug})?`)) return
    setDeletingSlug(basket.slug)
    try {
      await apiClient(`/api/admin/baskets/${encodeURIComponent(basket.slug)}`, { method: 'DELETE' })
      setBaskets(prev => prev.filter(b => b.slug !== basket.slug))
      toast.success(`Basket "${basket.title}" deleted`)
      onAuditChange?.()
    } catch (err) {
      toast.error(err.message || 'Failed to delete basket')
    } finally {
      setDeletingSlug(null)
    }
  }

  return (
    <div className="space-y-6">
      {/* ── 1. IPO Auto-Allotment Check Dispatcher ───────────────────────────── */}
      <div className="glass-panel p-6 rounded-3xl border border-border space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-border/30 pb-3">
          <div>
            <h3 className="text-base font-bold font-display text-textPrimary flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-primary" />
              IPO Auto-Allotment Verification Trigger
            </h3>
            <p className="text-xs text-textMuted mt-0.5">
              Manually dispatch multi-registrar allotment verification & Family PAN alerts for an announced IPO
            </p>
          </div>
        </div>

        <form onSubmit={handleTriggerIpoCheck} className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
          <div>
            <label className="text-[11px] font-semibold text-textMuted uppercase block mb-1">
              Registrar Code / Symbol *
            </label>
            <input
              type="text"
              placeholder="e.g. VMM or 12345"
              value={ipoSymbol}
              onChange={e => setIpoSymbol(e.target.value)}
              disabled={!canWrite}
              className="w-full px-3 py-2 text-xs font-mono bg-surface border border-border rounded-xl text-textPrimary focus:outline-none focus:border-primary/50"
            />
          </div>

          <div>
            <label className="text-[11px] font-semibold text-textMuted uppercase block mb-1">
              Company Display Name
            </label>
            <input
              type="text"
              placeholder="e.g. Vishal Mega Mart"
              value={ipoName}
              onChange={e => setIpoName(e.target.value)}
              disabled={!canWrite}
              className="w-full px-3 py-2 text-xs bg-surface border border-border rounded-xl text-textPrimary focus:outline-none focus:border-primary/50"
            />
          </div>

          <div>
            <label className="text-[11px] font-semibold text-textMuted uppercase block mb-1">
              Registrar Portal
            </label>
            <select
              value={ipoRegistrar}
              onChange={e => setIpoRegistrar(e.target.value)}
              disabled={!canWrite}
              className="w-full px-3 py-2 text-xs bg-surface border border-border rounded-xl text-textPrimary focus:outline-none focus:border-primary/50"
            >
              <option value="KFINTECH">KFintech</option>
              <option value="MUFG">MUFG / Link Intime</option>
              <option value="BIGSHARE">BigShare Services</option>
            </select>
          </div>

          <button
            type="submit"
            disabled={!canWrite || runningIpoCheck || !ipoSymbol.trim()}
            className="px-4 py-2 rounded-xl bg-primary hover:bg-blue-600 text-white text-xs font-bold transition flex items-center justify-center gap-1.5 disabled:opacity-50"
          >
            {runningIpoCheck ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
            <span>{runningIpoCheck ? 'Running Check...' : 'Trigger Auto-Check'}</span>
          </button>

          <div className="md:col-span-4 flex flex-wrap items-center gap-5 pt-1 text-xs text-textMuted">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={runFullPipeline}
                onChange={e => setRunFullPipeline(e.target.checked)}
                disabled={!canWrite}
              />
              <span>Full Notification Pipeline (incl. IPO Out Alerts)</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={forceCheck}
                onChange={e => setForceCheck(e.target.checked)}
                disabled={!canWrite}
              />
              <span>Force Re-check (Bypass Dedup Locks)</span>
            </label>
          </div>
        </form>

        {ipoResult && (
          <pre className="p-3 rounded-xl bg-surface border border-border text-[11px] font-mono text-textSecondary overflow-x-auto max-h-40">
            {JSON.stringify(ipoResult, null, 2)}
          </pre>
        )}
      </div>

      {/* ── 2. Dynamic Feature Flags & Plan Quotas / Pricing Editor ─────────── */}
      <div className="glass-panel p-6 rounded-3xl border border-border space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-border/30 pb-3">
          <div>
            <h3 className="text-base font-bold font-display text-textPrimary flex items-center gap-2">
              <SlidersHorizontal className="w-4 h-4 text-accent-teal" />
              Platform Feature Flags & Dynamic Plan Limits
            </h3>
            <p className="text-xs text-textMuted mt-0.5">
              Zero-deploy runtime switches & live membership tier pricing/quotas (use <span className="font-mono">-1</span> for Unlimited)
            </p>
          </div>
          {canWrite && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => handleSaveConfig(true)}
                disabled={savingConfig || configLoading}
                className="px-3 py-1.5 rounded-xl border border-border bg-surface hover:bg-surfaceHover text-xs font-semibold text-textMuted hover:text-textPrimary transition disabled:opacity-50"
              >
                Reset Limits
              </button>
              <button
                type="button"
                onClick={() => handleSaveConfig(false)}
                disabled={savingConfig || configLoading}
                className="px-4 py-1.5 rounded-xl bg-primary hover:bg-blue-600 text-white text-xs font-bold transition flex items-center gap-1.5 disabled:opacity-50"
              >
                {savingConfig ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                <span>Save Config</span>
              </button>
            </div>
          )}
        </div>

        {configLoading ? (
          <div className="flex justify-center py-6"><Loader2 className="w-5 h-5 animate-spin text-primary" /></div>
        ) : (
          <>
            {/* Feature Flags Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {[
                { key: 'registrationsOpen', label: 'Public Signups Open', desc: 'Allow new users to request onboarding' },
                { key: 'ipoAiEnabled', label: 'IPO AI Analyst', desc: 'Enable Institutional IPO AI dossier' },
                { key: 'announcementAiEnabled', label: 'Filing AI Summary', desc: 'Enable PDF announcement AI generation' },
                { key: 'maintenanceMode', label: 'Maintenance Mode', desc: 'Show platform-wide maintenance notice', danger: true },
              ].map(({ key, label, desc, danger }) => (
                <label
                  key={key}
                  className={clsx(
                    'p-3.5 rounded-2xl border flex items-start justify-between gap-2 cursor-pointer transition',
                    danger && featureFlags[key]
                      ? 'bg-danger/10 border-danger/40'
                      : 'bg-surface border-border hover:border-primary/40'
                  )}
                >
                  <div>
                    <p className={clsx('text-xs font-bold', danger && featureFlags[key] ? 'text-danger' : 'text-textPrimary')}>
                      {label}
                    </p>
                    <p className="text-[11px] text-textMuted mt-0.5">{desc}</p>
                  </div>
                  <input
                    type="checkbox"
                    checked={Boolean(featureFlags[key])}
                    onChange={e => setFeatureFlags(prev => ({ ...prev, [key]: e.target.checked }))}
                    disabled={!canWrite}
                    className="mt-1"
                  />
                </label>
              ))}
            </div>

            {featureFlags.maintenanceMode && (
              <div>
                <label className="text-[11px] font-semibold text-danger uppercase block mb-1 flex items-center gap-1">
                  <ShieldAlert className="w-3.5 h-3.5" />
                  Maintenance Notice Message
                </label>
                <input
                  type="text"
                  value={featureFlags.maintenanceMessage || ''}
                  onChange={e => setFeatureFlags(prev => ({ ...prev, maintenanceMessage: e.target.value }))}
                  disabled={!canWrite}
                  className="w-full px-3 py-2 text-xs bg-surface border border-danger/30 rounded-xl text-textPrimary focus:outline-none focus:border-danger"
                />
              </div>
            )}

            {/* Plan Pricing & Quotas Table */}
            <div className="overflow-x-auto border border-border rounded-2xl">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-slate-100 dark:bg-[#16161D] text-[11px] uppercase tracking-wider text-slate-600 dark:text-zinc-400 border-b border-slate-200 dark:border-zinc-800">
                  <tr>
                    <th className="px-4 py-2.5">Metric / Quota</th>
                    <th className="px-4 py-2.5">Basic (Free)</th>
                    <th className="px-4 py-2.5 text-primary">Pro Trader</th>
                    <th className="px-4 py-2.5 text-amber-400">Premium HNI</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/30">
                  {PLAN_FIELD_DEFS.map(({ key, label }) => (
                    <tr key={key} className="hover:bg-slate-50 dark:hover:bg-[#18181F] transition-colors">
                      <td className="px-4 py-2 font-semibold text-textPrimary">{label}</td>
                      {['basic', 'pro', 'premium'].map(tier => (
                        <td key={tier} className="px-4 py-1.5">
                          <input
                            type="number"
                            value={tierDrafts?.[tier]?.[key] ?? ''}
                            onChange={e => handleTierChange(tier, key, e.target.value)}
                            disabled={!canWrite}
                            className="w-28 px-2.5 py-1 text-xs font-mono bg-background border border-border rounded-lg text-textPrimary focus:outline-none focus:border-primary/50"
                          />
                        </td>
                      ))}
                    </tr>
                  ))}
                  {['canExport', 'canUseRadar', 'priorityPush'].map(boolKey => (
                    <tr key={boolKey} className="hover:bg-slate-50 dark:hover:bg-[#18181F] transition-colors">
                      <td className="px-4 py-2 font-semibold text-textPrimary capitalize">{boolKey}</td>
                      {['basic', 'pro', 'premium'].map(tier => (
                        <td key={tier} className="px-4 py-2">
                          <input
                            type="checkbox"
                            checked={Boolean(tierDrafts?.[tier]?.[boolKey])}
                            onChange={e => setTierDrafts(prev => ({
                              ...prev,
                              [tier]: { ...prev[tier], [boolKey]: e.target.checked }
                            }))}
                            disabled={!canWrite}
                          />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Scraper Cadence Overrides */}
            <div className="p-4 rounded-2xl bg-surface border border-border space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-bold text-textPrimary flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-amber-400" />
                    Scraper Cadence Override Policy
                  </p>
                  <p className="text-[11px] text-textMuted mt-0.5">
                    Dynamically adjust heavy BSE/NSE polling intervals across Render worker time windows without redeploying
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {canWrite && (
                    <button
                      type="button"
                      onClick={() => handleSaveConfig(false, true)}
                      disabled={savingConfig}
                      className="px-2.5 py-1 rounded-lg border border-border bg-background hover:bg-surfaceHover text-[11px] font-semibold text-textMuted hover:text-textPrimary transition"
                    >
                      Reset Auto
                    </button>
                  )}
                  <select
                    value={cadenceConfig.mode || 'AUTO'}
                    onChange={e => setCadenceConfig(prev => ({ ...prev, mode: e.target.value }))}
                    disabled={!canWrite}
                    className="px-3 py-1.5 text-xs font-semibold bg-background border border-border rounded-xl text-textPrimary focus:outline-none focus:border-primary/50"
                  >
                    <option value="AUTO">AUTO (IST Schedule)</option>
                    <option value="UNRESTRICTED">UNRESTRICTED (0m Full Speed)</option>
                    <option value="ECO">ECO (Off-Core 60m Bandwidth Saver)</option>
                    <option value="CUSTOM">CUSTOM (Per-Window Minutes)</option>
                  </select>
                </div>
              </div>

              {cadenceConfig.mode === 'CUSTOM' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 pt-2 border-t border-border/30">
                  {CADENCE_WINDOW_DEFS.map(({ key, label }) => (
                    <div key={key} className="flex flex-col gap-1">
                      <label className="text-[10px] font-semibold text-textMuted uppercase truncate">{label}</label>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          min={0}
                          max={180}
                          value={cadenceConfig.windowMinutes?.[key] ?? 0}
                          onChange={e => {
                            const val = Math.max(0, Math.min(180, Number(e.target.value || 0)))
                            setCadenceConfig(prev => ({
                              ...prev,
                              windowMinutes: { ...(prev.windowMinutes || {}), [key]: val },
                            }))
                          }}
                          disabled={!canWrite}
                          className="w-20 px-2 py-1 text-xs font-mono bg-background border border-border rounded-lg text-textPrimary"
                        />
                        <span className="text-[10px] text-textMuted">min</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </div>

      {/* ── 3. Public Curated Baskets Moderation ────────────────────────────── */}
      <div className="glass-panel p-6 rounded-3xl border border-border space-y-4">
        <div className="flex items-center justify-between gap-2 border-b border-border/30 pb-3">
          <div>
            <h3 className="text-base font-bold font-display text-textPrimary flex items-center gap-2">
              <Layers className="w-4 h-4 text-warning" />
              Public Shared Baskets Moderation ({baskets.length})
            </h3>
            <p className="text-xs text-textMuted mt-0.5">
              Inspect community curated baskets across all users and delete inappropriate or spam baskets
            </p>
          </div>
          <button
            type="button"
            onClick={loadBaskets}
            className="px-2.5 py-1 rounded-lg border border-border bg-surface hover:bg-surfaceHover text-xs text-textMuted hover:text-textPrimary flex items-center gap-1 transition"
          >
            <RefreshCw className={clsx('w-3 h-3', loadingBaskets && 'animate-spin')} />
            <span>Refresh</span>
          </button>
        </div>

        {loadingBaskets ? (
          <div className="flex justify-center py-6"><Loader2 className="w-5 h-5 animate-spin text-primary" /></div>
        ) : baskets.length === 0 ? (
          <p className="text-xs text-textMuted text-center py-6">No public baskets created yet</p>
        ) : (
          <div className="overflow-x-auto max-h-72 border border-border rounded-2xl">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-slate-100 dark:bg-[#16161D] text-[11px] uppercase tracking-wider text-slate-600 dark:text-zinc-400 border-b border-slate-200 dark:border-zinc-800 sticky top-0 z-10">
                <tr>
                  <th className="px-4 py-2.5">Title & Slug</th>
                  <th className="px-4 py-2.5">Creator</th>
                  <th className="px-4 py-2.5">Scripts</th>
                  <th className="px-4 py-2.5">Imports / Views</th>
                  <th className="px-4 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/20">
                {baskets.map(b => (
                  <tr key={b.slug} className="hover:bg-slate-50 dark:hover:bg-[#18181F] transition-colors">
                    <td className="px-4 py-2.5">
                      <p className="font-semibold text-textPrimary">{b.title}</p>
                      <a
                        href={`/baskets/${b.slug}`}
                        target="_blank"
                        rel="noreferrer"
                        className="text-[11px] font-mono text-primary hover:underline inline-flex items-center gap-1"
                      >
                        /baskets/{b.slug}
                        <ExternalLink className="w-2.5 h-2.5" />
                      </a>
                    </td>
                    <td className="px-4 py-2.5 text-textMuted">{b.creatorName}</td>
                    <td className="px-4 py-2.5 font-mono">{b.scriptsCount}</td>
                    <td className="px-4 py-2.5 font-mono text-textMuted">{b.importsCount} / {b.viewsCount}</td>
                    <td className="px-4 py-2.5 text-right">
                      {canWrite && (
                        <button
                          onClick={() => handleDeleteBasket(b)}
                          disabled={deletingSlug === b.slug}
                          className="p-1.5 rounded-lg text-textMuted hover:text-danger hover:bg-danger/10 transition disabled:opacity-50"
                          title="Delete basket"
                        >
                          {deletingSlug === b.slug
                            ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            : <Trash2 className="w-3.5 h-3.5" />}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
