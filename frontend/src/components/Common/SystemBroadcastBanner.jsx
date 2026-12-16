import { useState, useEffect } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { AlertCircle, AlertTriangle, Info, CheckCircle2, X } from 'lucide-react'
import clsx from 'clsx'
import { apiClient } from '../../services/apiClient'

const SEVERITY_CONFIG = {
  info: {
    bg: 'bg-primary/10 border-primary/30 text-primary',
    icon: Info,
  },
  warning: {
    bg: 'bg-amber-500/10 border-amber-500/30 text-amber-400',
    icon: AlertTriangle,
  },
  urgent: {
    bg: 'bg-danger/10 border-danger/30 text-danger',
    icon: AlertCircle,
  },
  success: {
    bg: 'bg-success/10 border-success/30 text-success',
    icon: CheckCircle2,
  },
}

export default function SystemBroadcastBanner() {
  const [broadcast, setBroadcast] = useState(null)
  const [maintenance, setMaintenance] = useState(null)
  const [dismissed, setDismissed] = useState(false)

  useEffect(() => {
    let mounted = true
    Promise.allSettled([
      apiClient('/api/health/broadcast'),
      apiClient('/api/system/platform-config'),
    ]).then(([bRes, cRes]) => {
      if (!mounted) return
      const res = bRes.status === 'fulfilled' ? bRes.value : null
      if (res?.broadcast?.active && res?.broadcast?.message) {
        const key = `sw_broadcast_dismissed_${res.broadcast.updatedAt || 'active'}`
        if (sessionStorage.getItem(key)) {
          setDismissed(true)
        }
        setBroadcast(res.broadcast)
      }
      const cfg = cRes.status === 'fulfilled' ? cRes.value : null
      if (cfg?.featureFlags?.maintenanceMode) {
        setMaintenance({
          active: true,
          title: 'MAINTENANCE MODE',
          severity: 'urgent',
          dismissible: false,
          message: cfg.featureFlags.maintenanceMessage || 'Scheduled maintenance in progress.',
        })
      }
    })

    return () => {
      mounted = false
    }
  }, [])

  const activeBanner = maintenance || (!dismissed && broadcast?.active ? broadcast : null)
  if (!activeBanner) return null

  const config = SEVERITY_CONFIG[activeBanner.severity] || SEVERITY_CONFIG.info
  const Icon = config.icon

  const handleDismiss = () => {
    const key = `sw_broadcast_dismissed_${activeBanner.updatedAt || 'active'}`
    sessionStorage.setItem(key, '1')
    setDismissed(true)
  }

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0, y: -20 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -20 }}
        className="w-full z-30 px-4 py-2"
      >
        <div
          className={clsx(
            'max-w-7xl mx-auto px-4 py-2.5 rounded-2xl border backdrop-blur-xl flex items-center justify-between gap-3 shadow-sm',
            config.bg
          )}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <Icon className="w-4 h-4 flex-shrink-0" />
            <div className="flex items-center gap-2 flex-wrap text-xs font-medium">
              {activeBanner.title && (
                <strong className="font-bold uppercase tracking-wider">{activeBanner.title}:</strong>
              )}
              <span className="text-textPrimary">{activeBanner.message}</span>
            </div>
          </div>

          {activeBanner.dismissible !== false && (
            <button
              onClick={handleDismiss}
              className="p-1 rounded-lg text-textMuted hover:text-textPrimary hover:bg-white/10 transition flex-shrink-0"
              title="Dismiss banner"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </motion.div>
    </AnimatePresence>
  )
}
