import { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import { createPortal } from 'react-dom'
import { useSearchParams } from 'react-router-dom'
import { motion, AnimatePresence } from 'framer-motion'
import { 
  ShieldCheck, RefreshCw, Search, Plus, Trash2, X, ChevronDown, 
  Users, CheckCircle2, XCircle, Clock, 
  FileCheck2, Check, Copy, Sparkles, Building2, UserCheck, CreditCard,
  Download, PauseCircle, PlayCircle, StopCircle, Filter, FileSpreadsheet,
  AlertTriangle, Crown, History, Eye, ArrowUpRight, Zap
} from 'lucide-react'
import * as XLSX from 'xlsx'
import clsx from 'clsx'
import { useAuth } from '../../contexts/AuthContext'
import { apiClient } from '../../services/apiClient'
import toast from 'react-hot-toast'
import Loader, { Spinner } from '../Common/Loader'
import UpgradePromptModal from '../Plans/UpgradePromptModal'

// ── PAN Validation Regex ──────────────────────────────────────────────────────
const PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]$/

export default function IpoVerificationPage() {
  const [searchParams] = useSearchParams()
  const querySymbol = searchParams.get('symbol')
  const queryRegistrar = searchParams.get('registrar')
  const queryAuto = searchParams.get('auto') === '1' || searchParams.get('autoCheck') === '1'
  const autoCheckedRef = useRef(false)

  // ── State ───────────────────────────────────────────────────────────────────
  const [symbols, setSymbols] = useState([])
  const [symbolsLoading, setSymbolsLoading] = useState(false)
  const [selectedSymbol, setSelectedSymbol] = useState(null) // holds { clientId, symbol, registrar, isLatest }
  const [symbolSearch, setSymbolSearch] = useState('')
  const [symbolDropdownOpen, setSymbolDropdownOpen] = useState(false)

  const [identifier, setIdentifier] = useState('')

  const [verifying, setVerifying] = useState(false)
  const [verifyResult, setVerifyResult] = useState(null)

  const [applicants, setApplicants] = useState([])
  const [applicantsLoading, setApplicantsLoading] = useState(false)
  const [showAddForm, setShowAddForm] = useState(false)
  const [newName, setNewName] = useState('')
  const [newPan, setNewPan] = useState('')
  const [addingApplicant, setAddingApplicant] = useState(false)
  const [deleteConfirm, setDeleteConfirm] = useState(null)

  const { plan, isPro, isPremium, planLimits } = useAuth()
  const [upgradeModal, setUpgradeModal] = useState({ open: false, title: '', message: '', targetTier: 'pro' })
  const maxPans = planLimits?.maxFamilyPans ?? 1
  const isPansFull = maxPans !== Infinity && applicants.length >= maxPans

  // ── 500+ Streaming State ───────────────────────────────────────────────────
  const [bulkVerifying, setBulkVerifying] = useState(false)
  const [bulkResult, setBulkResult] = useState(null)
  const [copiedField, setCopiedField] = useState(null)

  const [streamProgress, setStreamProgress] = useState({
    current: 0,
    total: 0,
    percentage: 0,
    startTime: null,
    etaSeconds: null,
  })
  const [streamFilter, setStreamFilter] = useState('all') // 'all' | 'allotted' | 'not_allotted' | 'did_not_apply' | 'error'
  const [streamSearch, setStreamSearch] = useState('')
  const abortControllerRef = useRef(null)

  // ── Today's Check History State ─────────────────────────────────────────────
  const [checkHistory, setCheckHistory] = useState([])
  const [historyLoading, setHistoryLoading] = useState(false)
  const [selectedHistoryCheck, setSelectedHistoryCheck] = useState(null)
  const [showHistoryModal, setShowHistoryModal] = useState(false)
  const [modalSearch, setModalSearch] = useState('')
  const [modalFilter, setModalFilter] = useState('all') // 'all' | 'allotted' | 'not_allotted' | 'not_applied'

  const fetchHistory = useCallback(async () => {
    setHistoryLoading(true)
    try {
      const data = await apiClient('/api/ipo/history')
      setCheckHistory(Array.isArray(data.history) ? data.history : [])
    } catch (err) {
      console.warn('Failed to load check history:', err.message)
    } finally {
      setHistoryLoading(false)
    }
  }, [])

  useEffect(() => {
    fetchHistory()
  }, [fetchHistory])

  async function handleClearHistory() {
    if (checkHistory.length === 0) return
    if (!window.confirm("Clear today's check history? Live and automated checks will still run normally.")) return
    try {
      await apiClient('/api/ipo/history', { method: 'DELETE' })
      setCheckHistory([])
      toast.success("Today's check history cleared")
    } catch (err) {
      toast.error('Failed to clear check history')
    }
  }

  function formatCheckedTime(isoStr) {
    if (!isoStr) return 'Today'
    try {
      const d = new Date(isoStr)
      return d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true })
    } catch {
      return 'Today'
    }
  }

  function handleLoadHistoryIntoWorkspace(item) {
    if (!item) return

    const matchSym = symbols.find(s => 
      String(s.symbol || '').toUpperCase() === String(item.symbol || '').toUpperCase() ||
      String(s.clientId || '').toUpperCase() === String(item.symbol || '').toUpperCase()
    )
    if (matchSym) {
      setSelectedSymbol(matchSym)
    } else {
      setSelectedSymbol({
        symbol: item.symbol,
        name: item.ipoName || item.symbol,
        registrar: item.registrar || 'KFINTECH',
      })
    }

    const formattedResults = (item.results || []).map(r => {
      const sharesAllotted = Number(r.sharesAllotted || 0)
      const appliedShares = Number(r.appliedShares || 0)
      const isAllotted = sharesAllotted > 0 || r.status === 'allotted'
      const isFound = isAllotted || r.status === 'not_allotted' || (r.records && r.records.length > 0)

      const records = (r.records && r.records.length > 0) ? r.records : [
        {
          allottedShares: sharesAllotted,
          appliedShares: appliedShares,
          dpClientId: r.dpId || 'N/A',
          applicationNumber: r.appNo || 'N/A',
          category: r.category || 'Regular',
          applicantName: r.name,
        }
      ]

      return {
        applicantId: r.id || r.applicantId,
        name: r.name,
        maskedPan: r.maskedPan,
        status: isFound ? 'found' : (r.status === 'error' ? 'error' : 'not_found'),
        records,
        error: r.error || null,
      }
    })

    setBulkResult({
      symbol: item.symbol,
      ipoName: item.ipoName || item.symbol,
      provider: item.registrar,
      type: item.type,
      checkedAt: item.checkedAt,
      fromHistory: true,
      results: formattedResults,
      verifiedAt: item.checkedAt,
    })

    setShowHistoryModal(false)
    toast.success(`Loaded ${item.ipoName || item.symbol} into workspace`)
  }

  function handleOpenHistoryDetail(item) {
    setSelectedHistoryCheck(item)
    setModalSearch('')
    setModalFilter('all')
    setShowHistoryModal(true)
  }

  const modalFilteredResults = useMemo(() => {
    if (!selectedHistoryCheck?.results) return []
    return selectedHistoryCheck.results.filter(r => {
      const isAllotted = Number(r.sharesAllotted || 0) > 0 || r.status === 'allotted'
      const isNotAllotted = r.status === 'not_allotted'
      const isNotFound = r.status === 'not_found'

      if (modalFilter === 'allotted' && !isAllotted) return false
      if (modalFilter === 'not_allotted' && !isNotAllotted) return false
      if (modalFilter === 'not_applied' && !isNotFound) return false

      if (modalSearch.trim()) {
        const q = modalSearch.trim().toLowerCase()
        const matchName = (r.name || '').toLowerCase().includes(q)
        const matchPan = (r.maskedPan || '').toLowerCase().includes(q)
        if (!matchName && !matchPan) return false
      }
      return true
    })
  }, [selectedHistoryCheck, modalFilter, modalSearch])

  // ── Live Registrar Health State ─────────────────────────────────────────────
  const [registrarHealth, setRegistrarHealth] = useState(null)

  useEffect(() => {
    let isMounted = true
    apiClient('/api/ipo/registrars-health')
      .then(res => {
        if (isMounted && res?.registrars) {
          setRegistrarHealth(res.registrars)
        }
      })
      .catch(() => {})
    return () => { isMounted = false }
  }, [])


  // ── Fetch Master Unified IPO Symbols ────────────────────────────────────────
  const fetchSymbols = useCallback(async () => {
    setSymbolsLoading(true)
    try {
      const data = await apiClient('/api/ipo/symbols?registrar=ALL')
      const fetched = (data.symbols || []).map(s => ({
        ...s,
        registrar: s.registrar || s.source || 'KFINTECH',
      }))
      setSymbols(fetched)
      if (fetched.length > 0) {
        let matched = null
        if (querySymbol) {
          const cleanQ = querySymbol.trim().toUpperCase()
          matched = fetched.find(s => 
            String(s.clientId || '').toUpperCase() === cleanQ ||
            String(s.symbol || '').toUpperCase() === cleanQ ||
            String(s.name || '').toUpperCase() === cleanQ
          )
        }
        setSelectedSymbol(matched || fetched[0])
      } else {
        setSelectedSymbol(null)
      }
    } catch (err) {
      toast.error('Failed to load active IPO offerings')
      console.error(err)
      setSymbols([])
      setSelectedSymbol(null)
    } finally {
      setSymbolsLoading(false)
    }
  }, [querySymbol])

  useEffect(() => { 
    fetchSymbols() 
  }, [fetchSymbols])

  // ── Fetch Family Applicants ─────────────────────────────────────────────────
  const fetchApplicants = useCallback(async () => {
    setApplicantsLoading(true)
    try {
      const data = await apiClient('/api/ipo/applicants')
      setApplicants(data.applicants || [])
    } catch (err) {
      console.error(err)
    } finally {
      setApplicantsLoading(false)
    }
  }, [])

  useEffect(() => { fetchApplicants() }, [fetchApplicants])

  // ── Add Applicant ───────────────────────────────────────────────────────────
  async function handleAddApplicant(e) {
    e.preventDefault()
    if (!newName.trim() || !newPan.trim()) return

    if (isPansFull) {
      setUpgradeModal({
        open: true,
        title: 'Family PAN Limit Reached',
        message: `You have reached your limit of ${maxPans} family PAN(s) on the ${plan?.toUpperCase() || 'BASIC'} plan. Upgrade to Pro to track up to 10 family accounts with automated allotment alerts, or Premium for unlimited family portfolios.`,
        targetTier: 'pro',
      })
      return
    }

    const cleanPan = newPan.trim().toUpperCase()
    if (!PAN_REGEX.test(cleanPan)) {
      toast.error('Invalid PAN format (e.g., ABCDE1234F)')
      return
    }
    setAddingApplicant(true)
    try {
      await apiClient('/api/ipo/applicants', {
        method: 'POST',
        body: JSON.stringify({ name: newName.trim(), pan: cleanPan }),
      })
      toast.success(`${newName.trim()} saved to portfolio`)
      setNewName('')
      setNewPan('')
      setShowAddForm(false)
      fetchApplicants()
    } catch (err) {
      if (err.message?.includes('PAN limit reached') || err.message?.includes('PLAN_LIMIT_REACHED')) {
        setUpgradeModal({
          open: true,
          title: 'Family PAN Limit Reached',
          message: err.message,
          targetTier: 'pro',
        })
        return
      }
      toast.error(err.message?.includes('already saved') ? 'This PAN is already in your portfolio' : 'Failed to save applicant')
    } finally {
      setAddingApplicant(false)
    }
  }

  // ── Delete Applicant ────────────────────────────────────────────────────────
  async function handleDeleteApplicant(id) {
    try {
      await apiClient(`/api/ipo/applicants/${id}`, { method: 'DELETE' })
      toast.success('Applicant removed')
      setDeleteConfirm(null)
      fetchApplicants()
    } catch {
      toast.error('Failed to remove applicant')
    }
  }

  // ── Single Verification ─────────────────────────────────────────────────────
  async function handleVerify(e) {
    e.preventDefault()
    if (!selectedSymbol || !identifier.trim()) return
    const cleanId = identifier.trim().toUpperCase()
    if (!PAN_REGEX.test(cleanId)) {
      toast.error('Please enter a valid 10-character PAN number')
      return
    }
    setVerifying(true)
    setVerifyResult(null)
    setBulkResult(null)
    try {
      const data = await apiClient('/api/ipo/verify', {
        method: 'POST',
        body: JSON.stringify({
          symbol: selectedSymbol.clientId || selectedSymbol.symbol,
          verificationType: 'pan',
          identifier: cleanId,
          registrar: selectedSymbol.registrar || selectedSymbol.source || 'KFINTECH',
        }),
      })
      setVerifyResult(data)
    } catch (err) {
      const msg = err.message || 'Verification failed'
      if (msg.includes('429')) toast.error('Rate limit reached. Please wait a moment.')
      else toast.error(err.error || msg.replace(/^API.*?failed \(\d+\): /i, '') || 'Verification query failed. Please try again.')
    } finally {
      setVerifying(false)
    }
  }

  // ── Dynamic Live ETA Countdown Timer ────────────────────────────────────────
  useEffect(() => {
    if (!bulkVerifying) return
    const interval = setInterval(() => {
      setStreamProgress(prev => {
        if (!prev || prev.etaSeconds <= 0) return prev
        return {
          ...prev,
          etaSeconds: Math.max(0, prev.etaSeconds - 1),
        }
      })
    }, 1000)
    return () => clearInterval(interval)
  }, [bulkVerifying])

  // ── 500+ Streaming Chunk Verification Pipeline ──────────────────────────────
  const CHUNK_SIZE = 5
  const CONCURRENT_CHUNKS = 2

  async function handleBulkVerify() {
    if (!selectedSymbol || applicants.length === 0) return

    setBulkVerifying(true)
    setVerifyResult(null)
    setStreamFilter('all')
    setStreamSearch('')

    const totalApplicants = applicants.length
    const startTime = Date.now()

    // Initialize clean streaming state with realistic ETA baseline
    setStreamProgress({
      current: 0,
      total: totalApplicants,
      percentage: 0,
      startTime,
      etaSeconds: Math.max(4, Math.ceil(totalApplicants * 1.5)),
    })

    const initialResult = {
      symbol: selectedSymbol.symbol,
      provider: selectedSymbol.registrar || 'UNIFIED',
      results: [],
      verifiedAt: new Date().toISOString(),
    }
    setBulkResult(initialResult)

    // Setup abort controller
    const controller = new AbortController()
    abortControllerRef.current = controller
    const allChunkResults = []

    try {
      // 1. Slice applicants into batches of 5
      const chunks = []
      for (let i = 0; i < applicants.length; i += CHUNK_SIZE) {
        chunks.push(applicants.slice(i, i + CHUNK_SIZE))
      }

      let completedCount = 0
      let chunkIdx = 0

      // Worker pipeline for concurrent chunk dispatch with per-chunk timeout & auto-retry
      async function chunkWorker() {
        while (chunkIdx < chunks.length) {
          if (controller.signal.aborted) break

          const currentChunk = chunks[chunkIdx++]
          if (!currentChunk) break

          let chunkSuccess = false
          let lastChunkErr = null

          // Try up to 2 times for each chunk
          for (let attempt = 0; attempt < 2; attempt++) {
            if (controller.signal.aborted) break

            const chunkController = new AbortController()
            const timeoutId = setTimeout(() => chunkController.abort('Chunk timeout (35s)'), 35000)
            const onParentAbort = () => chunkController.abort('Cancelled')
            controller.signal.addEventListener('abort', onParentAbort)

            try {
              const data = await apiClient('/api/ipo/verify-bulk', {
                method: 'POST',
                body: JSON.stringify({
                  symbol: selectedSymbol.clientId || selectedSymbol.symbol,
                  ipoName: selectedSymbol.name || selectedSymbol.symbol,
                  applicantIds: currentChunk.map(a => a.id),
                  registrar: selectedSymbol.registrar || selectedSymbol.source || 'KFINTECH',
                }),
                signal: chunkController.signal,
              })

              clearTimeout(timeoutId)
              controller.signal.removeEventListener('abort', onParentAbort)

              const chunkResults = Array.isArray(data.results) ? data.results : []
              allChunkResults.push(...chunkResults)
              completedCount += currentChunk.length

              // Incrementally stream results into state
              setBulkResult(prev => {
                const prevResults = prev?.results || []
                const updated = [...prevResults, ...chunkResults]
                return {
                  ...(prev || initialResult),
                  results: updated,
                  summary: {
                    total: updated.length,
                    found: updated.filter(r => r.status === 'found').length,
                    notFound: updated.filter(r => r.status === 'not_found').length,
                    errors: updated.filter(r => r.status === 'error').length,
                  },
                }
              })

              // Update live progress & ETA based on real velocity
              const elapsedMs = Date.now() - startTime
              const pct = Math.min(100, Math.round((completedCount / totalApplicants) * 100))
              const ratePerMs = completedCount / Math.max(elapsedMs, 100)
              const remainingCount = totalApplicants - completedCount
              const etaSec = ratePerMs > 0 ? Math.ceil((remainingCount / ratePerMs) / 1000) : 0

              setStreamProgress({
                current: Math.min(completedCount, totalApplicants),
                total: totalApplicants,
                percentage: pct,
                startTime,
                etaSeconds: etaSec,
              })

              chunkSuccess = true
              break
            } catch (err) {
              clearTimeout(timeoutId)
              controller.signal.removeEventListener('abort', onParentAbort)
              lastChunkErr = err
              if (controller.signal.aborted) break
              // Small backoff before chunk retry
              await new Promise(r => setTimeout(r, 600))
            }
          }

          // If chunk failed after retries
          if (!chunkSuccess && !controller.signal.aborted) {
            console.error('[Bulk Chunk Failed After Retries]', lastChunkErr)
            const fallbackErrors = currentChunk.map(app => ({
              applicantId: app.id,
              name: app.name,
              maskedPan: app.maskedPan || app.panLast4 || 'XXXX',
              status: 'error',
              error: lastChunkErr?.message || 'Server timeout. Click Retry.',
              records: [],
            }))

            allChunkResults.push(...fallbackErrors)
            completedCount += currentChunk.length
            setBulkResult(prev => {
              const prevResults = prev?.results || []
              const updated = [...prevResults, ...fallbackErrors]
              return {
                ...(prev || initialResult),
                results: updated,
                summary: {
                  total: updated.length,
                  found: updated.filter(r => r.status === 'found').length,
                  notFound: updated.filter(r => r.status === 'not_found').length,
                  errors: updated.filter(r => r.status === 'error').length,
                },
              }
            })
          }
        }
      }

      // Launch 2 parallel chunk workers
      const workers = []
      for (let w = 0; w < Math.min(CONCURRENT_CHUNKS, chunks.length); w++) {
        workers.push(chunkWorker())
      }
      await Promise.all(workers)

      if (controller.signal.aborted) {
        toast('Verification cancelled', { icon: '⏸️' })
      } else {
        toast.success(`Verification complete across ${totalApplicants} applicants!`)
        // Explicitly sync the complete unified run across all applicants
        if (allChunkResults.length > 0) {
          try {
            await apiClient('/api/ipo/history', {
              method: 'POST',
              body: JSON.stringify({
                symbol: selectedSymbol.clientId || selectedSymbol.symbol,
                ipoName: selectedSymbol.name || selectedSymbol.symbol,
                registrar: selectedSymbol.registrar || selectedSymbol.source || 'KFINTECH',
                type: 'MANUAL',
                results: allChunkResults,
              }),
            })
          } catch {}
        }
        fetchHistory()
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        toast.error('Bulk verification query encountered an issue. Please try again.')
      }
    } finally {
      setBulkVerifying(false)
      abortControllerRef.current = null
    }
  }

  // ── Automated Follow-up Trigger (via notification deep-link ?auto=1) ─────────
  useEffect(() => {
    if (queryAuto && selectedSymbol && applicants.length > 0 && !autoCheckedRef.current && !bulkVerifying) {
      autoCheckedRef.current = true
      toast('Auto-checking allotment status for saved family PANs...', { icon: '🔍' })
      handleBulkVerify()
    }
  }, [queryAuto, selectedSymbol, applicants, bulkVerifying])

  // ── Stop / Cancel Verification ──────────────────────────────────────────────
  function handleStopVerification() {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort()
      setBulkVerifying(false)
    }
  }

  // ── Retry Single Applicant ──────────────────────────────────────────────────
  async function handleRetrySingleApplicant(applicantId) {
    if (!selectedSymbol || !bulkResult || !applicantId) return

    setBulkVerifying(true)
    try {
      const data = await apiClient('/api/ipo/verify-bulk', {
        method: 'POST',
        body: JSON.stringify({
          symbol: selectedSymbol.clientId || selectedSymbol.symbol,
          applicantIds: [applicantId],
          registrar: selectedSymbol.registrar || selectedSymbol.source || 'KFINTECH',
        }),
      })

      const retriedResults = Array.isArray(data.results) ? data.results : []
      if (retriedResults.length > 0) {
        const retried = retriedResults[0]
        setBulkResult(prev => {
          if (!prev) return prev
          const updated = (prev.results || []).map(r => r.applicantId === applicantId ? retried : r)
          return {
            ...prev,
            results: updated,
            summary: {
              total: updated.length,
              found: updated.filter(r => r.status === 'found').length,
              notFound: updated.filter(r => r.status === 'not_found').length,
              errors: updated.filter(r => r.status === 'error').length,
            },
          }
        })
        if (retried.status !== 'error') {
          toast.success(`Updated ${retried.name}!`)
        } else {
          toast.error(retried.error || 'Retry did not succeed. Please try again.')
        }
      }
    } catch (err) {
      toast.error('Retry query failed: ' + err.message)
    } finally {
      setBulkVerifying(false)
    }
  }

  // ── Retry Failed Applicants ─────────────────────────────────────────────────
  async function handleRetryFailedApplicants() {
    if (!selectedSymbol || !bulkResult) return
    const failedApplicantIds = (bulkResult.results || [])
      .filter(r => r.status === 'error')
      .map(r => r.applicantId)

    if (failedApplicantIds.length === 0) return

    setBulkVerifying(true)
    try {
      const data = await apiClient('/api/ipo/verify-bulk', {
        method: 'POST',
        body: JSON.stringify({
          symbol: selectedSymbol.clientId || selectedSymbol.symbol,
          applicantIds: failedApplicantIds,
          registrar: selectedSymbol.registrar || selectedSymbol.source || 'KFINTECH',
        }),
      })

      const retriedResults = Array.isArray(data.results) ? data.results : []
      setBulkResult(prev => {
        if (!prev) return prev
        const retriedMap = new Map(retriedResults.map(r => [r.applicantId, r]))
        const updated = (prev.results || []).map(r => retriedMap.get(r.applicantId) || r)
        return {
          ...prev,
          results: updated,
          summary: {
            total: updated.length,
            found: updated.filter(r => r.status === 'found').length,
            notFound: updated.filter(r => r.status === 'not_found').length,
            errors: updated.filter(r => r.status === 'error').length,
          },
        }
      })
      toast.success('Retried failed applicants successfully')
    } catch (err) {
      toast.error('Retry query encountered an issue. Please check connection.')
    } finally {
      setBulkVerifying(false)
    }
  }

  // ── Export Results to Excel (.xlsx) ─────────────────────────────────────────
  function handleExportExcel() {
    if (!planLimits?.canExportCsv) {
      setUpgradeModal({
        open: true,
        title: 'Institutional Excel Export',
        message: 'Bulk IPO Allotment Excel export is reserved for Pro and Premium members. Export full family audit books with S.No, applied shares, and allotment status with 1 click.',
        targetTier: 'pro',
      })
      return
    }

    if (!bulkResult?.results || bulkResult.results.length === 0) {
      toast.error('No verification results to export')
      return
    }

    try {
      const rows = bulkResult.results.map((r, index) => {
        const record = r.records?.[0] || {}
        const isAllotted = r.records?.some(rec => rec.allottedShares > 0)
        const isApplied = r.status === 'found'
        
        let statusLabel = 'NOT APPLIED'
        if (isAllotted) statusLabel = 'ALLOTTED'
        else if (isApplied) statusLabel = 'APPLIED (NOT ALLOTTED)'
        else if (r.status === 'error') statusLabel = 'ERROR / RETRY NEEDED'

        return {
          'S.No': index + 1,
          'IPO Symbol': selectedSymbol?.symbol || '—',
          'Applicant Name': r.name || '—',
          'Masked PAN': r.maskedPan || '—',
          'Allotment Status': statusLabel,
          'Applied Shares': record.appliedShares != null ? record.appliedShares : (isApplied ? 'Applied' : 0),
          'Allotted Shares': record.allottedShares != null ? record.allottedShares : (isAllotted ? 'Allotted' : 0),
          'Application Number': record.applicationNumber || '—',
          'DP / Client ID': record.dpClientId || '—',
          'Registrar': selectedSymbol?.registrar || '—',
          'Verification Date': new Date().toLocaleString(),
        }
      })

      const worksheet = XLSX.utils.json_to_sheet(rows)
      const workbook = XLSX.utils.book_new()
      XLSX.utils.book_append_sheet(workbook, worksheet, 'Allotment Results')

      // Auto-size columns
      const maxColWidths = rows.reduce((acc, row) => {
        Object.keys(row).forEach((key, colIdx) => {
          const valLen = String(row[key] || '').length
          acc[colIdx] = Math.max(acc[colIdx] || key.length, valLen)
        })
        return acc
      }, [])
      worksheet['!cols'] = maxColWidths.map(w => ({ wch: Math.min(w + 3, 40) }))

      const safeSym = (selectedSymbol?.symbol || 'IPO').replace(/[^a-zA-Z0-9]/g, '_')
      XLSX.writeFile(workbook, `${safeSym}_Allotment_Report.xlsx`)
      toast.success('Excel report downloaded successfully!')
    } catch (err) {
      console.error('[Excel Export Error]', err)
      toast.error('Failed to export Excel report')
    }
  }

  // ── Helper to Copy Text ─────────────────────────────────────────────────────
  function copyToClipboard(text, fieldName) {
    if (!text || text === '—') return
    navigator.clipboard.writeText(text)
    setCopiedField(fieldName)
    toast.success(`Copied ${fieldName}!`)
    setTimeout(() => setCopiedField(null), 2000)
  }

  // ── Derived Streaming Telemetry & Filtered Results ─────────────────────────
  const rawResults = bulkResult?.results || []
  const totalChecked = rawResults.length
  const allottedCount = rawResults.filter(r => r.records?.some(rec => rec.allottedShares > 0)).length
  const appliedCount = rawResults.filter(r => r.status === 'found').length
  const appliedNotAllottedCount = Math.max(0, appliedCount - allottedCount)
  const didNotApplyCount = rawResults.filter(r => r.status === 'not_found').length
  const errorCount = rawResults.filter(r => r.status === 'error').length

  const filteredResults = useMemo(() => {
    return rawResults.filter(r => {
      // 1. Status Filter Tab
      if (streamFilter === 'allotted') {
        if (!r.records?.some(rec => rec.allottedShares > 0)) return false
      } else if (streamFilter === 'not_allotted') {
        if (r.status !== 'found' || r.records?.some(rec => rec.allottedShares > 0)) return false
      } else if (streamFilter === 'did_not_apply') {
        if (r.status !== 'not_found') return false
      } else if (streamFilter === 'error') {
        if (r.status !== 'error') return false
      }

      // 2. Search Query (Name or Masked PAN)
      if (streamSearch.trim()) {
        const q = streamSearch.trim().toLowerCase()
        const nameMatch = (r.name || '').toLowerCase().includes(q)
        const panMatch = (r.maskedPan || '').toLowerCase().includes(q)
        if (!nameMatch && !panMatch) return false
      }

      return true
    })
  }, [rawResults, streamFilter, streamSearch])

  const isNameValid = newName.trim().length >= 2
  const isPanValid = PAN_REGEX.test(newPan.trim().toUpperCase())

  const filteredSymbols = useMemo(() => {
    if (!symbolSearch.trim()) return symbols
    const q = symbolSearch.trim().toLowerCase()
    return symbols.filter(s => (s.symbol || '').toLowerCase().includes(q) || (s.name || '').toLowerCase().includes(q))
  }, [symbols, symbolSearch])

  return (
    <div className="space-y-6 pb-12">
      {/* ── EXECUTIVE HEADER & REGISTRAR HEALTH ────────────────────────────────── */}
      <div className="bg-white dark:bg-[#121217] border border-slate-200 dark:border-zinc-800 rounded-2xl p-5 sm:p-6 shadow-sm flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-primary/10 border border-primary/25 flex items-center justify-center text-primary shrink-0">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-display font-bold text-slate-900 dark:text-zinc-100 tracking-tight">
              IPO Allotment Verification
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-zinc-400 mt-0.5">
              Verify allotment status across BSE, NSE, KFintech, Link Intime &amp; BigShare for 500+ family PANs
            </p>
          </div>
        </div>

        {/* Live Registrar Server Health Monitor */}
        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-50 dark:bg-[#09090B] border border-slate-200 dark:border-zinc-800 text-xs">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            <span className="text-slate-500 dark:text-zinc-400 font-medium">Link Intime:</span>
            <span className="font-mono text-emerald-600 dark:text-emerald-400 font-semibold">
              {registrarHealth?.linkIntime?.latencyMs ? `${registrarHealth.linkIntime.latencyMs}ms` : 'Healthy'}
            </span>
          </div>
          <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-50 dark:bg-[#09090B] border border-slate-200 dark:border-zinc-800 text-xs">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            <span className="text-slate-500 dark:text-zinc-400 font-medium">KFintech:</span>
            <span className="font-mono text-emerald-600 dark:text-emerald-400 font-semibold">
              {registrarHealth?.kfintech?.latencyMs ? `${registrarHealth.kfintech.latencyMs}ms` : 'Healthy'}
            </span>
          </div>
          <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-50 dark:bg-[#09090B] border border-slate-200 dark:border-zinc-800 text-xs" title="Auto-routing via multi-server round-robin pool">
            <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
            <span className="text-slate-500 dark:text-zinc-400 font-medium">BigShare:</span>
            <span className="font-mono text-amber-600 dark:text-amber-400 font-semibold">
              Pool Active
            </span>
          </div>
        </div>
      </div>

      {/* ── TODAY'S PREVIOUS ALLOTMENT CHECKS (ZERO SERVER LOAD) ──────────────── */}
      <div className="bg-white dark:bg-[#121217] rounded-2xl p-5 sm:p-6 border border-slate-200 dark:border-zinc-800 shadow-sm space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-zinc-800/80">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-primary/10 border border-primary/25 flex items-center justify-center text-primary shrink-0">
              <History className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base sm:text-lg font-display font-bold text-slate-900 dark:text-zinc-100 tracking-tight">
                  Today&apos;s Allotment Checks
                </h2>
                <span className="px-2.5 py-0.5 rounded-full bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-500/25 text-[11px] font-mono font-bold">
                  {checkHistory.length} {checkHistory.length === 1 ? 'Check' : 'Checks'}
                </span>
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-500/20 text-[11px] font-semibold">
                  <Zap className="w-3 h-3" /> Zero Server Load
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                Instant cached records for today&apos;s manual and automated allotment runs • Wiped daily at 12:00 AM IST
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 self-start sm:self-center">
            <button
              type="button"
              onClick={fetchHistory}
              disabled={historyLoading}
              className="px-3 py-1.5 rounded-xl bg-slate-50 hover:bg-slate-100 dark:bg-[#09090B] dark:hover:bg-zinc-800 border border-slate-200 dark:border-zinc-800 text-xs font-semibold text-slate-700 dark:text-zinc-300 transition flex items-center gap-1.5"
              title="Refresh check history"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${historyLoading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>

            {checkHistory.length > 0 && (
              <button
                type="button"
                onClick={handleClearHistory}
                className="px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 dark:bg-rose-500/10 dark:hover:bg-rose-500/20 border border-rose-200 dark:border-rose-500/25 text-xs font-semibold text-rose-700 dark:text-rose-400 transition flex items-center gap-1.5"
                title="Clear today's check history"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clear Today</span>
              </button>
            )}
          </div>
        </div>

        {historyLoading && checkHistory.length === 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {[1, 2, 3].map(i => (
              <div key={i} className="p-5 rounded-2xl bg-slate-50 dark:bg-[#09090B] border border-slate-200 dark:border-zinc-800 animate-pulse space-y-3">
                <div className="h-4 bg-slate-200 dark:bg-zinc-800 rounded w-1/3" />
                <div className="h-5 bg-slate-200 dark:bg-zinc-800 rounded w-3/4" />
                <div className="h-4 bg-slate-200 dark:bg-zinc-800 rounded w-1/2" />
              </div>
            ))}
          </div>
        ) : checkHistory.length === 0 ? (
          <div className="p-5 rounded-2xl bg-slate-50 dark:bg-[#09090B] border border-slate-200 dark:border-zinc-800 flex flex-col sm:flex-row items-center gap-4 text-center sm:text-left">
            <div className="w-11 h-11 rounded-xl bg-primary/10 border border-primary/25 flex items-center justify-center text-primary shrink-0">
              <Sparkles className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <h3 className="text-sm font-bold text-slate-900 dark:text-zinc-100">No Allotment Checks Recorded Yet Today</h3>
              <p className="text-xs text-slate-500 dark:text-zinc-400 max-w-2xl">
                Whenever you check family allotment bids or when StockWatch&apos;s background engine auto-checks newly released IPO allotments, the complete applicant breakdown appears here for instant review.
              </p>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {checkHistory.map(item => {
              const summary = item.summary || { total: 0, allotted: 0, notAllotted: 0, notFound: 0 }
              const isAuto = item.type === 'AUTO'
              const reg = String(item.registrar || 'KFINTECH').toUpperCase()

              const regBadgeColor =
                reg.includes('MUFG') || reg.includes('LINK')
                  ? 'bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-200 dark:border-amber-500/25'
                  : reg.includes('BIG')
                  ? 'bg-sky-50 dark:bg-sky-500/10 text-sky-700 dark:text-sky-400 border-sky-200 dark:border-sky-500/25'
                  : 'bg-purple-50 dark:bg-purple-500/10 text-purple-700 dark:text-purple-400 border-purple-200 dark:border-purple-500/25'

              const regDisplay =
                reg.includes('MUFG') || reg.includes('LINK') ? 'Link Intime' :
                reg.includes('BIG') ? 'Bigshare' : 'KFintech'

              return (
                <div
                  key={item.id || item.symbol}
                  className="group relative p-4 sm:p-5 rounded-2xl bg-slate-50 dark:bg-[#09090B] hover:bg-white dark:hover:bg-[#16161D] border border-slate-200 dark:border-zinc-800 hover:border-primary/40 transition-all flex flex-col justify-between space-y-4"
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {isAuto ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-cyan-50 dark:bg-cyan-500/10 text-cyan-700 dark:text-cyan-400 border border-cyan-200 dark:border-cyan-500/25 text-[10px] font-bold">
                            <Zap className="w-3 h-3" /> Auto Drop
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-white dark:bg-[#121217] text-slate-600 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 text-[10px] font-semibold">
                            <UserCheck className="w-3 h-3" /> Manual
                          </span>
                        )}

                        <span className={`px-2.5 py-0.5 rounded-full border text-[10px] font-semibold ${regBadgeColor}`}>
                          {regDisplay}
                        </span>
                      </div>

                      <span className="text-[11px] font-mono text-slate-500 dark:text-zinc-400 flex items-center gap-1 shrink-0">
                        <Clock className="w-3 h-3" />
                        {formatCheckedTime(item.checkedAt)}
                      </span>
                    </div>

                    <div className="pt-1">
                      <h3 className="text-sm font-bold text-slate-900 dark:text-zinc-100 group-hover:text-primary transition-colors truncate" title={item.ipoName || item.symbol}>
                        {item.ipoName || item.symbol}
                      </h3>
                      <p className="text-xs font-mono text-slate-500 dark:text-zinc-400 mt-0.5 truncate">
                        {item.symbol}
                      </p>
                    </div>
                  </div>

                  <div className="space-y-3">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {summary.allotted > 0 ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-500/30 text-xs font-bold">
                          🎉 {summary.allotted} Allotted
                        </span>
                      ) : null}

                      {summary.notAllotted > 0 ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-sky-50 dark:bg-sky-500/10 text-sky-700 dark:text-sky-400 border border-sky-200 dark:border-sky-500/20 text-xs font-semibold">
                          {summary.notAllotted} Not Allotted
                        </span>
                      ) : null}

                      {summary.notFound > 0 ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-white dark:bg-[#121217] text-slate-500 dark:text-zinc-400 border border-slate-200 dark:border-zinc-800 text-xs font-medium">
                          {summary.notFound} Not Applied
                        </span>
                      ) : null}

                      <span className="text-[11px] font-mono text-slate-500 dark:text-zinc-400 ml-auto">
                        {summary.total} {summary.total === 1 ? 'PAN' : 'PANs'}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 pt-2.5 border-t border-slate-200 dark:border-zinc-800">
                      <button
                        type="button"
                        onClick={() => handleOpenHistoryDetail(item)}
                        className="flex-1 py-2 px-3 rounded-xl bg-primary/10 hover:bg-primary text-primary hover:text-white border border-primary/25 text-xs font-semibold transition flex items-center justify-center gap-1.5"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        View Breakdown
                      </button>

                      <button
                        type="button"
                        onClick={() => handleLoadHistoryIntoWorkspace(item)}
                        className="p-2 rounded-xl bg-white dark:bg-[#121217] hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-600 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 transition"
                        title="Load into main results table & export"
                      >
                        <ArrowUpRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">

        {/* LEFT PANEL: Family PAN Manager (4 Cols, sticky on lg+) */}
        <div className="lg:col-span-4 lg:sticky lg:top-24 space-y-4">
          <div className="bg-white dark:bg-[#121217] rounded-2xl p-5 sm:p-6 border border-slate-200 dark:border-zinc-800 shadow-sm space-y-5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Users className="w-4 h-4 text-primary shrink-0" />
                <h2 className="text-sm font-display font-bold text-slate-900 dark:text-zinc-100 uppercase tracking-wider truncate">
                  Family Portfolio
                </h2>
                <span className={clsx(
                  'text-[11px] font-mono font-bold px-2 py-0.5 rounded-full border shrink-0',
                  isPansFull
                    ? 'bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-500/30'
                    : 'bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-500/25'
                )}>
                  {applicants.length} / {maxPans === Infinity ? '∞' : maxPans}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (!showAddForm && isPansFull) {
                    setUpgradeModal({
                      open: true,
                      title: 'Family PAN Limit Reached',
                      message: `You've registered ${maxPans} PAN(s) on your ${plan?.toUpperCase() || 'BASIC'} plan. Upgrade to Pro for 10 PANs or Premium for unlimited family accounts with automated verification.`,
                      targetTier: 'pro'
                    })
                    return
                  }
                  setShowAddForm(!showAddForm)
                }}
                className="shrink-0 text-xs text-primary hover:underline flex items-center gap-1 font-semibold transition"
              >
                {showAddForm ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                <span>{showAddForm ? 'Cancel' : 'Add Member'}</span>
              </button>
            </div>

            {/* Add Applicant Drawer Form */}
            <AnimatePresence>
              {showAddForm && (
                <motion.form
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  onSubmit={handleAddApplicant}
                  className="overflow-hidden"
                >
                  <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#09090B] border border-slate-200 dark:border-zinc-800 space-y-3">
                    <input
                      type="text"
                      placeholder="Applicant Name (e.g., Jane Doe)"
                      value={newName}
                      onChange={e => setNewName(e.target.value)}
                      className="w-full px-3 py-2 bg-white dark:bg-[#121217] border border-slate-200 dark:border-zinc-800 rounded-xl text-xs text-slate-900 dark:text-zinc-100 placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-primary/30"
                    />

                    <input
                      type="text"
                      placeholder="PAN Number (e.g., ABCDE1234F)"
                      value={newPan}
                      onChange={e => setNewPan(e.target.value.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 10))}
                      className="w-full px-3 py-2 bg-white dark:bg-[#121217] border border-slate-200 dark:border-zinc-800 rounded-xl text-xs font-mono text-slate-900 dark:text-zinc-100 placeholder:font-sans placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-primary/30 uppercase"
                    />

                    <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-zinc-400">
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                      <span>AES-256 GCM encrypted before storage</span>
                    </div>

                    <button
                      type="submit"
                      disabled={addingApplicant || !isNameValid || !isPanValid}
                      className="w-full py-2.5 rounded-xl text-xs sm:text-sm font-semibold bg-primary text-white hover:bg-primary/90 disabled:opacity-35 disabled:cursor-not-allowed transition"
                    >
                      {addingApplicant ? <Spinner size="sm" className="mx-auto" /> : 'Save to Portfolio'}
                    </button>
                  </div>
                </motion.form>
              )}
            </AnimatePresence>

            {/* Applicant List */}
            {applicantsLoading ? (
              <div className="flex items-center justify-center py-10">
                <Spinner size="md" />
              </div>
            ) : applicants.length === 0 ? (
              <div className="text-center py-8 px-4 border border-dashed border-slate-200 dark:border-zinc-800 rounded-2xl bg-slate-50 dark:bg-[#09090B]">
                <UserCheck className="w-9 h-9 text-slate-400 dark:text-zinc-500 mx-auto mb-2" />
                <p className="text-sm font-semibold text-slate-900 dark:text-zinc-100">No applicants saved yet</p>
                <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1 max-w-[220px] mx-auto">
                  Add your PAN and family members to verify all bids in bulk across active IPOs.
                </p>
              </div>
            ) : (
              <div className="space-y-2 max-h-[380px] overflow-y-auto overscroll-contain pr-1">
                {applicants.map(app => (
                  <div
                    key={app.id}
                    className="flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-[#09090B] border border-slate-200 dark:border-zinc-800 group"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-xl bg-primary/10 border border-primary/25 flex items-center justify-center text-primary font-bold text-sm shrink-0">
                        {app.name.charAt(0).toUpperCase()}
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900 dark:text-zinc-100 truncate">{app.name}</p>
                        <p className="text-xs text-slate-500 dark:text-zinc-400 font-mono tracking-wide">{app.maskedPan}</p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => setDeleteConfirm(app)}
                      className="w-8 h-8 rounded-xl text-slate-400 dark:text-zinc-500 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 flex items-center justify-center sm:opacity-0 sm:group-hover:opacity-100 transition-all shrink-0"
                      title="Remove applicant"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {/* Bulk Verification Trigger */}
            {applicants.length > 0 && selectedSymbol && (
              <div className="pt-4 border-t border-slate-200 dark:border-zinc-800 space-y-2">
                <button
                  onClick={handleBulkVerify}
                  disabled={bulkVerifying}
                  className="w-full py-3 px-4 rounded-xl font-semibold text-sm bg-primary text-white hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed transition flex items-center justify-center gap-2 shadow-sm"
                >
                  {bulkVerifying ? (
                    <>
                      <Spinner size="sm" className="scale-75" />
                      Checking {streamProgress.current} / {applicants.length}...
                    </>
                  ) : (
                    <>
                      <FileCheck2 className="w-4 h-4" />
                      Check All Family Bids ({applicants.length})
                    </>
                  )}
                </button>

                {bulkVerifying && (
                  <button
                    type="button"
                    onClick={handleStopVerification}
                    className="w-full py-2.5 px-3 rounded-xl text-xs font-semibold text-rose-700 dark:text-rose-400 bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/25 hover:bg-rose-100 dark:hover:bg-rose-500/20 transition flex items-center justify-center gap-1.5"
                  >
                    <StopCircle className="w-3.5 h-3.5" />
                    Stop / Cancel Stream
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {/* RIGHT PANEL: Search & Verification Output (8 Cols) */}
        <div className="lg:col-span-8 space-y-5">

          {/* IPO Query Form */}
          <form onSubmit={handleVerify} className="bg-white dark:bg-[#121217] rounded-2xl p-5 sm:p-6 border border-slate-200 dark:border-zinc-800 shadow-sm space-y-5">

            {/* IPO Dropdown Selector */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wider flex items-center gap-1.5">
                  <Building2 className="w-3.5 h-3.5 text-primary" />
                  Select IPO Offer
                </label>
                <button
                  type="button"
                  onClick={fetchSymbols}
                  disabled={symbolsLoading}
                  className="text-xs text-primary hover:underline flex items-center gap-1 font-semibold transition"
                >
                  <RefreshCw className={`w-3 h-3 ${symbolsLoading ? 'animate-spin' : ''}`} />
                  Refresh List
                </button>
              </div>

              <div className="relative">
                <button
                  type="button"
                  onClick={() => setSymbolDropdownOpen(!symbolDropdownOpen)}
                  className={clsx(
                    'w-full flex items-center justify-between px-4 py-3 rounded-xl border text-sm font-semibold transition',
                    selectedSymbol
                      ? 'border-primary/40 bg-blue-50/50 dark:bg-blue-500/10 text-slate-900 dark:text-zinc-100'
                      : 'border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#09090B] text-slate-500 dark:text-zinc-400',
                    'hover:border-primary/50'
                  )}
                >
                  <div className="flex items-center gap-2 truncate">
                    <span className="truncate">{selectedSymbol ? selectedSymbol.symbol : 'Select an active IPO offer...'}</span>
                    {selectedSymbol?.isLatest && (
                      <span className="px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-500/25 text-[10px] font-bold uppercase tracking-wide shrink-0">
                        Latest
                      </span>
                    )}
                  </div>
                  <ChevronDown className={`w-4 h-4 shrink-0 transition-transform ${symbolDropdownOpen ? 'rotate-180' : ''}`} />
                </button>

                <AnimatePresence>
                  {symbolDropdownOpen && (
                    <motion.div
                      initial={{ opacity: 0, y: -6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -6 }}
                      className="absolute z-30 top-full left-0 right-0 mt-2 bg-white dark:bg-[#121217] border border-slate-200 dark:border-zinc-800 rounded-2xl shadow-2xl overflow-hidden"
                    >
                      <div className="p-3 border-b border-slate-200 dark:border-zinc-800">
                        <div className="relative">
                          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 dark:text-zinc-500" />
                          <input
                            type="text"
                            value={symbolSearch}
                            onChange={e => setSymbolSearch(e.target.value)}
                            placeholder="Search active IPO name..."
                            className="w-full pl-10 pr-4 py-2 bg-slate-50 dark:bg-[#09090B] border border-slate-200 dark:border-zinc-800 rounded-xl text-sm text-slate-900 dark:text-zinc-100 placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-primary/30"
                            autoFocus
                          />
                        </div>
                      </div>

                      <div className="max-h-64 overflow-y-auto overscroll-contain divide-y divide-slate-100 dark:divide-zinc-800">
                        {symbolsLoading ? (
                          <div className="flex items-center justify-center py-8 text-slate-500 dark:text-zinc-400 gap-2 text-sm">
                            <Spinner size="sm" />
                            Loading active offerings...
                          </div>
                        ) : filteredSymbols.length === 0 ? (
                          <div className="text-center py-6 text-sm text-slate-500 dark:text-zinc-400">No matching active offers found</div>
                        ) : (
                          filteredSymbols.map((s, idx) => (
                            <button
                              key={`${s.clientId}_${s.registrar}_${idx}`}
                              type="button"
                              onClick={() => {
                                setSelectedSymbol(s)
                                setSymbolDropdownOpen(false)
                                setSymbolSearch('')
                                setVerifyResult(null)
                                setBulkResult(null)
                              }}
                              className={clsx(
                                'w-full text-left px-4 py-3 text-sm transition flex items-center justify-between gap-2',
                                selectedSymbol?.clientId === s.clientId && selectedSymbol?.registrar === s.registrar
                                  ? 'bg-primary/10 text-primary font-semibold'
                                  : 'text-slate-800 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800/60'
                              )}
                            >
                              <div className="flex items-center gap-2 truncate">
                                <span className="truncate">{s.symbol}</span>
                                {s.isLatest && (
                                  <span className="px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-500/25 text-[10px] font-bold uppercase tracking-wide shrink-0">
                                    Latest Allotment
                                  </span>
                                )}
                              </div>
                              {selectedSymbol?.clientId === s.clientId && selectedSymbol?.registrar === s.registrar && (
                                <Check className="w-4 h-4 shrink-0" />
                              )}
                            </button>
                          ))
                        )}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </div>

            {/* Input Method & PAN Field */}
            <div className="space-y-2">
              <label className="text-[11px] font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wider flex items-center gap-1.5">
                <CreditCard className="w-3.5 h-3.5 text-primary" />
                PAN Number (Single Check) *
              </label>
              <div className="relative">
                <input
                  type="text"
                  value={identifier}
                  onChange={e => {
                    const val = e.target.value.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 10)
                    setIdentifier(val)
                  }}
                  placeholder="Enter 10-digit PAN (e.g., ABCDE1234F)"
                  className="w-full pl-4 pr-10 py-3 bg-slate-50 dark:bg-[#09090B] border border-slate-200 dark:border-zinc-800 rounded-xl text-sm font-mono text-slate-900 dark:text-zinc-100 tracking-widest placeholder:tracking-normal placeholder:font-sans placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-primary/30 transition"
                />
                {PAN_REGEX.test(identifier.trim().toUpperCase()) && (
                  <div className="absolute right-3.5 top-1/2 -translate-y-1/2 w-5 h-5 rounded-full bg-emerald-500/15 flex items-center justify-center">
                    <Check className="w-3.5 h-3.5 text-emerald-500" />
                  </div>
                )}
              </div>
            </div>

            {/* Action Button */}
            <button
              type="submit"
              disabled={verifying || !selectedSymbol || !PAN_REGEX.test(identifier.trim().toUpperCase())}
              className="w-full py-3.5 rounded-xl font-semibold text-sm bg-primary text-white hover:bg-primary/90 disabled:opacity-40 disabled:cursor-not-allowed transition flex items-center justify-center gap-2 shadow-sm"
            >
              {verifying ? (
                <>
                  <Spinner size="sm" className="scale-75" />
                  Querying Allotment Status...
                </>
              ) : (
                <>
                  <ShieldCheck className="w-5 h-5" />
                  Check Individual PAN Allotment
                </>
              )}
            </button>
          </form>

          {/* ── SINGLE LOADER VIEW ────────────────────────────────────────────── */}
          <AnimatePresence mode="wait">
            {verifying && (
              <motion.div
                key="loading"
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                className="bg-white dark:bg-[#121217] rounded-2xl border border-slate-200 dark:border-zinc-800 shadow-sm min-h-[260px] flex items-center justify-center"
              >
                <Loader />
              </motion.div>
            )}
          </AnimatePresence>

          {/* ── 500+ LIVE STREAMING PROGRESS HUD ──────────────────────────────── */}
          <AnimatePresence>
            {bulkVerifying && (
              <motion.div
                initial={{ opacity: 0, y: -10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                className="bg-white dark:bg-[#121217] rounded-2xl p-5 sm:p-6 border border-primary/35 shadow-sm space-y-4 relative overflow-hidden"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h3 className="text-base font-display font-bold text-slate-900 dark:text-zinc-100 flex items-center gap-2">
                      <span className="relative flex h-3 w-3">
                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-primary opacity-75" />
                        <span className="relative inline-flex rounded-full h-3 w-3 bg-primary" />
                      </span>
                      Streaming Bulk Allotment Check
                    </h3>
                    <p className="text-xs font-mono text-slate-500 dark:text-zinc-400 mt-0.5">
                      {streamProgress.current} / {streamProgress.total} applicants verified ({streamProgress.percentage}%) • {selectedSymbol?.symbol}
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    {streamProgress.etaSeconds != null && (
                      <span className="px-3 py-1.5 rounded-xl bg-slate-50 dark:bg-[#09090B] border border-slate-200 dark:border-zinc-800 text-xs font-mono font-bold text-slate-900 dark:text-zinc-100">
                        ETA: ~{streamProgress.etaSeconds}s
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={handleStopVerification}
                      className="px-3 py-1.5 rounded-xl bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-400 border border-rose-200 dark:border-rose-500/25 text-xs font-semibold hover:bg-rose-100 dark:hover:bg-rose-500/20 transition flex items-center gap-1"
                    >
                      <StopCircle className="w-3.5 h-3.5" />
                      Stop Stream
                    </button>
                  </div>
                </div>

                {/* Animated Progress Bar */}
                <div className="w-full bg-slate-100 dark:bg-[#09090B] rounded-full h-3 overflow-hidden border border-slate-200 dark:border-zinc-800 p-0.5">
                  <motion.div
                    className="h-full rounded-full bg-gradient-to-r from-primary via-emerald-400 to-teal-300"
                    initial={{ width: 0 }}
                    animate={{ width: `${streamProgress.percentage}%` }}
                    transition={{ ease: 'easeOut', duration: 0.3 }}
                  />
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* ── SINGLE VERIFICATION RESULT VIEW ───────────────────────────────── */}
          <AnimatePresence mode="wait">
            {verifyResult && !verifying && !bulkVerifying && (
              <motion.div
                key="single-result"
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                className="space-y-5"
              >
                {/* Result Status Header */}
                <div className={clsx(
                  'bg-white dark:bg-[#121217] rounded-2xl p-5 sm:p-6 border shadow-sm',
                  verifyResult.records?.length > 0
                    ? verifyResult.records.some(r => r.allottedShares > 0)
                      ? 'border-emerald-300 dark:border-emerald-500/40'
                      : 'border-blue-300 dark:border-blue-500/35'
                    : 'border-rose-300 dark:border-rose-500/35'
                )}>
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="flex items-center gap-4">
                      {verifyResult.records?.length > 0 ? (
                        verifyResult.records.some(r => r.allottedShares > 0) ? (
                          <div className="w-12 h-12 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200 dark:border-emerald-500/30 flex items-center justify-center text-emerald-600 dark:text-emerald-400 shrink-0">
                            <CheckCircle2 className="w-6 h-6" />
                          </div>
                        ) : (
                          <div className="w-12 h-12 rounded-xl bg-blue-50 dark:bg-blue-500/15 border border-blue-200 dark:border-blue-500/30 flex items-center justify-center text-primary shrink-0">
                            <Clock className="w-6 h-6" />
                          </div>
                        )
                      ) : (
                        <div className="w-12 h-12 rounded-xl bg-rose-50 dark:bg-rose-500/15 border border-rose-200 dark:border-rose-500/30 flex items-center justify-center text-rose-600 dark:text-rose-400 shrink-0">
                          <XCircle className="w-6 h-6" />
                        </div>
                      )}

                      <div>
                        <h3 className="text-lg sm:text-xl font-display font-bold text-slate-900 dark:text-zinc-100">
                          {verifyResult.records?.length > 0
                            ? verifyResult.records.some(r => r.allottedShares > 0)
                              ? 'Congratulations! Shares Allotted'
                              : 'Application Found (Not Allotted)'
                            : 'IPO NOT APPLIED'}
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-zinc-400 font-medium mt-0.5">
                          {selectedSymbol?.symbol} • PAN: <span className="font-mono text-slate-900 dark:text-zinc-100">{verifyResult.verification?.maskedIdentifier}</span>
                        </p>
                      </div>
                    </div>
                  </div>

                  {verifyResult.records?.length === 0 && (
                    <div className="mt-4 p-4 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/25 text-xs text-rose-700 dark:text-rose-400 space-y-1">
                      <p className="font-bold">No active allotment bid record exists for this PAN.</p>
                      <p className="opacity-90">
                        This indicates that the applicant did not submit an application for this IPO offer under {selectedSymbol?.symbol}, or the bid was not submitted through an eligible intermediary.
                      </p>
                    </div>
                  )}
                </div>

                {/* Allotment Details Cards */}
                {verifyResult.records?.map((record, index) => (
                  <div
                    key={index}
                    className="bg-white dark:bg-[#121217] rounded-2xl p-5 sm:p-6 border border-slate-200 dark:border-zinc-800 shadow-sm space-y-5"
                  >
                    <div className="flex items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-zinc-800/80">
                      <div>
                        <p className="text-[11px] font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wider">Applicant Name</p>
                        <p className="text-base sm:text-lg font-bold text-slate-900 dark:text-zinc-100">{record.applicantName || '—'}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        {record.allottedShares > 0 ? (
                          <div className="px-3 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-400 dark:border-emerald-500/25 text-xs font-bold tracking-wide">
                            ALLOTTED
                          </div>
                        ) : (
                          <div className="px-3 py-1 rounded-full bg-sky-50 text-sky-700 border border-sky-200 dark:bg-sky-500/15 dark:text-sky-400 dark:border-sky-500/25 text-xs font-bold tracking-wide">
                            NOT ALLOTTED
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Stats Grid */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#09090B] border border-slate-200 dark:border-zinc-800">
                        <p className="text-[10px] font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wider">Applied Qty</p>
                        <p className="text-base sm:text-lg font-mono font-bold text-slate-900 dark:text-zinc-100 mt-1">
                          {record.appliedShares != null ? `${record.appliedShares.toLocaleString()} Shs` : '—'}
                        </p>
                      </div>

                      <div className={clsx(
                        'p-3.5 rounded-xl border',
                        record.allottedShares > 0
                          ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/25'
                          : 'bg-slate-50 dark:bg-[#09090B] border-slate-200 dark:border-zinc-800'
                      )}>
                        <p className="text-[10px] font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wider">Allotted Qty</p>
                        <p className={clsx('text-base sm:text-lg font-mono font-bold mt-1', record.allottedShares > 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-900 dark:text-zinc-100')}>
                          {record.allottedShares != null ? `${record.allottedShares.toLocaleString()} Shs` : '—'}
                        </p>
                      </div>

                      <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#09090B] border border-slate-200 dark:border-zinc-800">
                        <p className="text-[10px] font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wider">Application No</p>
                        <div className="flex items-center justify-between mt-1">
                          <p className="text-xs sm:text-sm font-bold font-mono text-slate-900 dark:text-zinc-100 truncate">{record.applicationNumber || '—'}</p>
                          {record.applicationNumber && (
                            <button
                              type="button"
                              onClick={() => copyToClipboard(record.applicationNumber, 'Application No')}
                              className="text-slate-400 hover:text-primary transition ml-1 shrink-0"
                            >
                              {copiedField === 'Application No' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#09090B] border border-slate-200 dark:border-zinc-800">
                        <p className="text-[10px] font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wider">Demat Client ID</p>
                        <div className="flex items-center justify-between mt-1">
                          <p className="text-xs sm:text-sm font-bold font-mono text-slate-900 dark:text-zinc-100 truncate">
                            {record.dpClientId ? (record.dpClientId.length > 4 ? `************${record.dpClientId.slice(-4)}` : record.dpClientId) : '—'}
                          </p>
                          {record.dpClientId && (
                            <button
                              type="button"
                              onClick={() => copyToClipboard(record.dpClientId, 'Demat Client ID')}
                              className="text-slate-400 hover:text-primary transition ml-1 shrink-0"
                            >
                              {copiedField === 'Demat Client ID' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </motion.div>
            )}
          </AnimatePresence>

          {/* ── BULK FAMILY VERIFICATION RESULT STREAM (500+ HIGH CAPACITY) ─────── */}
          <AnimatePresence mode="wait">
            {bulkResult && rawResults.length > 0 && !verifying && (
              <motion.div
                key="bulk-result"
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                className="space-y-5"
              >
                {/* Summary Header Card */}
                <div className="bg-white dark:bg-[#121217] rounded-2xl p-5 sm:p-6 border border-slate-200 dark:border-zinc-800 shadow-sm space-y-5">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <h3 className="text-base sm:text-lg font-display font-bold text-slate-900 dark:text-zinc-100">
                        {selectedSymbol?.symbol} — Family Allotment Summary
                      </h3>
                      <p className="text-xs font-mono text-slate-500 dark:text-zinc-400 mt-0.5">
                        {totalChecked} applicant bids verified across portfolio
                      </p>
                    </div>

                    <div className="flex items-center gap-2 flex-wrap self-start sm:self-center">
                      {errorCount > 0 && (
                        <button
                          type="button"
                          onClick={handleRetryFailedApplicants}
                          disabled={bulkVerifying}
                          className="px-3.5 py-2 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 dark:bg-amber-500/10 dark:text-amber-400 dark:border-amber-500/25 dark:hover:bg-amber-500/20 disabled:opacity-50 text-xs font-bold transition flex items-center gap-1.5 shrink-0"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${bulkVerifying ? 'animate-spin' : ''}`} />
                          Retry Failed ({errorCount})
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={handleExportExcel}
                        className="px-3.5 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-400 dark:border-emerald-500/25 dark:hover:bg-emerald-500/20 text-xs font-bold transition flex items-center gap-1.5 shrink-0"
                      >
                        <FileSpreadsheet className="w-3.5 h-3.5" />
                        Export Excel (.xlsx)
                      </button>
                    </div>
                  </div>

                  {/* Metric Cards */}
                  <div className={`grid grid-cols-2 ${errorCount > 0 ? 'sm:grid-cols-5' : 'sm:grid-cols-4'} gap-3`}>
                    <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#09090B] border border-slate-200 dark:border-zinc-800 text-center">
                      <p className="text-xl sm:text-2xl font-mono font-bold text-slate-900 dark:text-zinc-100 tabular-nums">{totalChecked}</p>
                      <p className="text-[10px] font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wider mt-1">Total Checked</p>
                    </div>

                    <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/25 text-center">
                      <p className="text-xl sm:text-2xl font-mono font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">{allottedCount}</p>
                      <p className="text-[10px] font-semibold text-emerald-800 dark:text-emerald-400 uppercase tracking-wider mt-1">Allotted 🎉</p>
                    </div>

                    <div className="p-3.5 rounded-xl bg-sky-50 dark:bg-sky-500/10 border border-sky-200 dark:border-sky-500/25 text-center">
                      <p className="text-xl sm:text-2xl font-mono font-bold text-sky-700 dark:text-sky-400 tabular-nums">{appliedNotAllottedCount}</p>
                      <p className="text-[10px] font-semibold text-sky-800 dark:text-sky-400 uppercase tracking-wider mt-1">Not Allotted</p>
                    </div>

                    <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/25 text-center">
                      <p className="text-xl sm:text-2xl font-mono font-bold text-rose-700 dark:text-rose-400 tabular-nums">{didNotApplyCount}</p>
                      <p className="text-[10px] font-semibold text-rose-800 dark:text-rose-400 uppercase tracking-wider mt-1">Did Not Apply</p>
                    </div>

                    {errorCount > 0 && (
                      <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/25 text-center col-span-2 sm:col-span-1">
                        <p className="text-xl sm:text-2xl font-mono font-bold text-amber-700 dark:text-amber-400 tabular-nums">{errorCount}</p>
                        <p className="text-[10px] font-semibold text-amber-800 dark:text-amber-400 uppercase tracking-wider mt-1">Retry Needed</p>
                      </div>
                    )}
                  </div>

                  {/* Search & Filter Toolbar */}
                  <div className="pt-3 border-t border-slate-100 dark:border-zinc-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">

                    {/* Status Filter Tabs */}
                    <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0 scrollbar-hide text-xs font-semibold">
                      <button
                        type="button"
                        onClick={() => setStreamFilter('all')}
                        className={clsx(
                          'shrink-0 px-3 py-1.5 rounded-xl transition border',
                          streamFilter === 'all'
                            ? 'bg-primary text-white border-primary'
                            : 'bg-slate-50 dark:bg-[#09090B] text-slate-600 dark:text-zinc-300 border-slate-200 dark:border-zinc-800 hover:border-primary/40'
                        )}
                      >
                        All ({totalChecked})
                      </button>

                      <button
                        type="button"
                        onClick={() => setStreamFilter('allotted')}
                        className={clsx(
                          'shrink-0 px-3 py-1.5 rounded-xl transition border',
                          streamFilter === 'allotted'
                            ? 'bg-emerald-600 text-white border-emerald-600'
                            : 'bg-slate-50 dark:bg-[#09090B] text-slate-600 dark:text-zinc-300 border-slate-200 dark:border-zinc-800 hover:border-emerald-400'
                        )}
                      >
                        Allotted ({allottedCount})
                      </button>

                      <button
                        type="button"
                        onClick={() => setStreamFilter('not_allotted')}
                        className={clsx(
                          'shrink-0 px-3 py-1.5 rounded-xl transition border',
                          streamFilter === 'not_allotted'
                            ? 'bg-primary text-white border-primary'
                            : 'bg-slate-50 dark:bg-[#09090B] text-slate-600 dark:text-zinc-300 border-slate-200 dark:border-zinc-800 hover:border-primary/40'
                        )}
                      >
                        Not Allotted ({appliedNotAllottedCount})
                      </button>

                      <button
                        type="button"
                        onClick={() => setStreamFilter('did_not_apply')}
                        className={clsx(
                          'shrink-0 px-3 py-1.5 rounded-xl transition border',
                          streamFilter === 'did_not_apply'
                            ? 'bg-rose-600 text-white border-rose-600'
                            : 'bg-slate-50 dark:bg-[#09090B] text-slate-600 dark:text-zinc-300 border-slate-200 dark:border-zinc-800 hover:border-rose-400'
                        )}
                      >
                        Not Applied ({didNotApplyCount})
                      </button>

                      {errorCount > 0 && (
                        <button
                          type="button"
                          onClick={() => setStreamFilter('error')}
                          className={clsx(
                            'shrink-0 px-3 py-1.5 rounded-xl transition border',
                            streamFilter === 'error'
                              ? 'bg-amber-600 text-white border-amber-600'
                              : 'bg-slate-50 dark:bg-[#09090B] text-slate-600 dark:text-zinc-300 border-slate-200 dark:border-zinc-800 hover:border-amber-400'
                          )}
                        >
                          Errors ({errorCount})
                        </button>
                      )}
                    </div>

                    {/* Search Field */}
                    <div className="relative min-w-[200px]">
                      <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 dark:text-zinc-500" />
                      <input
                        type="text"
                        value={streamSearch}
                        onChange={e => setStreamSearch(e.target.value)}
                        placeholder="Search Name / PAN..."
                        className="w-full pl-8 pr-8 py-1.5 bg-slate-50 dark:bg-[#09090B] border border-slate-200 dark:border-zinc-800 rounded-xl text-xs text-slate-900 dark:text-zinc-100 placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-primary/30"
                      />
                      {streamSearch && (
                        <button
                          type="button"
                          onClick={() => setStreamSearch('')}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-zinc-200"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* Streamed Results Cards List */}
                {filteredResults.length === 0 ? (
                  <div className="text-center py-10 bg-white dark:bg-[#121217] rounded-2xl border border-dashed border-slate-200 dark:border-zinc-800 p-6 text-sm text-slate-500 dark:text-zinc-400">
                    No results match your active filter / search query.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {filteredResults.map(result => (
                      <div
                        key={result.applicantId}
                        className={clsx(
                          'bg-white dark:bg-[#121217] rounded-2xl p-4 sm:p-5 border shadow-sm transition',
                          result.status === 'found'
                            ? result.records?.some(r => r.allottedShares > 0)
                              ? 'border-emerald-300 dark:border-emerald-500/40'
                              : 'border-slate-200 dark:border-zinc-800'
                            : result.status === 'error'
                              ? 'border-amber-300 dark:border-amber-500/35'
                              : 'border-slate-200 dark:border-zinc-800'
                        )}
                      >
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <div className={clsx(
                              'w-10 h-10 rounded-xl flex items-center justify-center font-bold text-sm shrink-0 border',
                              result.status === 'found'
                                ? result.records?.some(r => r.allottedShares > 0)
                                  ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-200 dark:border-emerald-500/25'
                                  : 'bg-blue-50 dark:bg-blue-500/15 text-primary border-blue-200 dark:border-blue-500/25'
                                : result.status === 'error'
                                  ? 'bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-400 border-amber-200 dark:border-amber-500/25'
                                  : 'bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-400 border-rose-200 dark:border-rose-500/25'
                            )}>
                              {result.name.charAt(0).toUpperCase()}
                            </div>
                            <div className="min-w-0">
                              <p className="text-sm font-bold text-slate-900 dark:text-zinc-100 truncate">{result.name}</p>
                              <p className="text-xs text-slate-500 dark:text-zinc-400 font-mono tracking-wider">{result.maskedPan}</p>
                            </div>
                          </div>

                          {/* Status Tag */}
                          <div className="flex-shrink-0 self-start sm:self-center w-full sm:w-auto">
                            {result.status === 'found' ? (
                              result.records?.some(r => r.allottedShares > 0) ? (
                                <div className="px-3 py-1 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-400 dark:border-emerald-500/25 text-xs font-bold tracking-wide text-center">
                                  ALLOTTED 🎉
                                </div>
                              ) : (
                                <div className="px-3 py-1 rounded-xl bg-sky-50 text-sky-700 border border-sky-200 dark:bg-sky-500/15 dark:text-sky-400 dark:border-sky-500/25 text-xs font-bold tracking-wide text-center">
                                  APPLIED (NOT ALLOTTED)
                                </div>
                              )
                            ) : result.status === 'error' ? (
                              <div className="px-3 py-1 rounded-xl bg-amber-50 text-amber-700 border border-amber-200 dark:bg-amber-500/15 dark:text-amber-400 dark:border-amber-500/25 text-xs font-bold tracking-wide text-center">
                                RETRY NEEDED
                              </div>
                            ) : (
                              <div className="px-3 py-1 rounded-xl bg-rose-50 text-rose-700 border border-rose-200 dark:bg-rose-500/15 dark:text-rose-400 dark:border-rose-500/25 text-xs font-bold tracking-wide text-center">
                                IPO NOT APPLIED
                              </div>
                            )}
                          </div>
                        </div>

                        {result.status === 'error' && (
                          <div className="mt-3 pt-2.5 border-t border-slate-100 dark:border-zinc-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <div className="text-xs text-amber-600 dark:text-amber-400 flex items-center gap-1.5 min-w-0">
                              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                              <span className="truncate">{result.error || 'Verification query timed out. Please retry.'}</span>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleRetrySingleApplicant(result.applicantId)}
                              disabled={bulkVerifying}
                              className="px-3 py-1 rounded-xl bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-400 hover:bg-amber-100 dark:hover:bg-amber-500/25 border border-amber-200 dark:border-amber-500/30 text-xs font-bold transition shrink-0 flex items-center gap-1.5 self-start sm:self-center"
                            >
                              <RefreshCw className={`w-3 h-3 ${bulkVerifying ? 'animate-spin' : ''}`} />
                              Retry Applicant
                            </button>
                          </div>
                        )}

                        {/* Detail Breakdown for Found Bids */}
                        {result.status === 'found' && result.records?.length > 0 && (
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 mt-3.5 pt-3.5 border-t border-slate-100 dark:border-zinc-800">
                            {result.records.map((rec, i) => (
                              <div key={i} className="contents">
                                <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-[#09090B] border border-slate-200 dark:border-zinc-800">
                                  <p className="text-[10px] uppercase font-semibold text-slate-500 dark:text-zinc-400">Applied</p>
                                  <p className="text-xs font-mono font-bold text-slate-900 dark:text-zinc-100 mt-0.5">{rec.appliedShares != null ? `${rec.appliedShares.toLocaleString()} Shs` : '—'}</p>
                                </div>

                                <div className={clsx('p-2.5 rounded-xl border', rec.allottedShares > 0 ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/25' : 'bg-slate-50 dark:bg-[#09090B] border-slate-200 dark:border-zinc-800')}>
                                  <p className="text-[10px] uppercase font-semibold text-slate-500 dark:text-zinc-400">Allotted</p>
                                  <p className={clsx('text-xs font-mono font-bold mt-0.5', rec.allottedShares > 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-900 dark:text-zinc-100')}>
                                    {rec.allottedShares != null ? `${rec.allottedShares.toLocaleString()} Shs` : '—'}
                                  </p>
                                </div>

                                <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-[#09090B] border border-slate-200 dark:border-zinc-800">
                                  <p className="text-[10px] uppercase font-semibold text-slate-500 dark:text-zinc-400">App No</p>
                                  <p className="text-xs font-bold font-mono text-slate-900 dark:text-zinc-100 mt-0.5 truncate">{rec.applicationNumber || '—'}</p>
                                </div>

                                <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-[#09090B] border border-slate-200 dark:border-zinc-800">
                                  <p className="text-[10px] uppercase font-semibold text-slate-500 dark:text-zinc-400">Demat ID</p>
                                  <p className="text-xs font-bold font-mono text-slate-900 dark:text-zinc-100 mt-0.5 truncate">
                                    {rec.dpClientId ? (rec.dpClientId.length > 4 ? `************${rec.dpClientId.slice(-4)}` : rec.dpClientId) : '—'}
                                  </p>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}

                        {result.status === 'not_found' && (
                          <p className="text-xs text-slate-500 dark:text-zinc-400 mt-3 pt-2.5 border-t border-slate-100 dark:border-zinc-800">
                            No active application bid was recorded for this applicant under {selectedSymbol?.symbol}.
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      {/* ── PORTALED DELETE CONFIRMATION MODAL ───────────────────────────────── */}
      {typeof document !== 'undefined' && createPortal(
        <AnimatePresence>
          {deleteConfirm && (
            <div className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/65 backdrop-blur-sm">
              <motion.div
                initial={{ scale: 0.96, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: 0.96, opacity: 0 }}
                className="bg-white dark:bg-[#121217] rounded-2xl p-6 border border-slate-200 dark:border-zinc-800 shadow-2xl max-w-sm w-full space-y-4"
              >
                <h3 className="text-lg font-display font-bold text-slate-900 dark:text-zinc-100">Remove Family Member</h3>
                <p className="text-sm text-slate-600 dark:text-zinc-400">
                  Are you sure you want to remove <span className="font-semibold text-slate-900 dark:text-zinc-100">{deleteConfirm.name}</span> (<span className="font-mono">{deleteConfirm.maskedPan}</span>) from your portfolio?
                </p>
                <div className="flex items-center gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => setDeleteConfirm(null)}
                    className="flex-1 py-2.5 rounded-xl border border-slate-200 dark:border-zinc-800 text-sm font-semibold text-slate-700 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-800 transition"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteApplicant(deleteConfirm.id)}
                    className="flex-1 py-2.5 rounded-xl bg-rose-600 text-white text-sm font-semibold hover:bg-rose-700 transition"
                  >
                    Remove
                  </button>
                </div>
              </motion.div>
            </div>
          )}
        </AnimatePresence>,
        document.body
      )}

      {/* ── PORTALED HISTORICAL CHECK BREAKDOWN MODAL ────────────────────────── */}
      {typeof document !== 'undefined' && createPortal(
        <AnimatePresence>
          {showHistoryModal && selectedHistoryCheck && (
            <div className="fixed inset-0 z-[70] flex items-center justify-center p-3 sm:p-5 bg-black/65 backdrop-blur-md">
              <motion.div
                initial={{ scale: 0.96, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: 0.96, opacity: 0 }}
                className="bg-white dark:bg-[#121217] rounded-2xl p-5 sm:p-6 border border-slate-200 dark:border-zinc-800 shadow-2xl max-w-4xl w-full max-h-[90dvh] flex flex-col gap-4 overflow-hidden"
              >
                {/* Modal Header */}
                <div className="flex items-start justify-between gap-4 pb-4 border-b border-slate-200 dark:border-zinc-800 shrink-0">
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="px-2.5 py-0.5 rounded-full bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-500/25 text-[10px] font-bold uppercase tracking-wide">
                        {selectedHistoryCheck.registrar || 'KFINTECH'}
                      </span>
                      {selectedHistoryCheck.type === 'AUTO' ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-cyan-50 dark:bg-cyan-500/10 text-cyan-700 dark:text-cyan-400 border border-cyan-200 dark:border-cyan-500/25 text-[10px] font-bold">
                          <Zap className="w-3 h-3" /> Automated Drop Check
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-slate-100 dark:bg-[#09090B] text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800 text-[10px] font-semibold">
                          <UserCheck className="w-3 h-3" /> Manual Portfolio Check
                        </span>
                      )}
                      <span className="text-xs font-mono text-slate-500 dark:text-zinc-400 flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        Checked at {formatCheckedTime(selectedHistoryCheck.checkedAt)}
                      </span>
                    </div>
                    <h2 className="text-lg sm:text-xl font-display font-bold text-slate-900 dark:text-zinc-100 tracking-tight truncate">
                      {selectedHistoryCheck.ipoName || selectedHistoryCheck.symbol}
                    </h2>
                    <p className="text-xs font-mono text-slate-500 dark:text-zinc-400">
                      Symbol: {selectedHistoryCheck.symbol}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => setShowHistoryModal(false)}
                    className="w-9 h-9 rounded-xl text-slate-500 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-zinc-800 flex items-center justify-center transition shrink-0"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                {/* Counters */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 shrink-0">
                  <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#09090B] border border-slate-200 dark:border-zinc-800 text-center">
                    <p className="text-lg sm:text-xl font-mono font-bold text-slate-900 dark:text-zinc-100 tabular-nums">
                      {selectedHistoryCheck.summary?.total ?? selectedHistoryCheck.results?.length ?? 0}
                    </p>
                    <p className="text-[10px] font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wider mt-0.5">Total Checked</p>
                  </div>

                  <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/25 text-center">
                    <p className="text-lg sm:text-xl font-mono font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                      {selectedHistoryCheck.summary?.allotted ?? 0}
                    </p>
                    <p className="text-[10px] font-semibold text-emerald-800 dark:text-emerald-400 uppercase tracking-wider mt-0.5">Allotted 🎉</p>
                  </div>

                  <div className="p-3 rounded-xl bg-sky-50 dark:bg-sky-500/10 border border-sky-200 dark:border-sky-500/25 text-center">
                    <p className="text-lg sm:text-xl font-mono font-bold text-sky-700 dark:text-sky-400 tabular-nums">
                      {selectedHistoryCheck.summary?.notAllotted ?? 0}
                    </p>
                    <p className="text-[10px] font-semibold text-sky-800 dark:text-sky-400 uppercase tracking-wider mt-0.5">Not Allotted</p>
                  </div>

                  <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/25 text-center">
                    <p className="text-lg sm:text-xl font-mono font-bold text-rose-700 dark:text-rose-400 tabular-nums">
                      {selectedHistoryCheck.summary?.notFound ?? 0}
                    </p>
                    <p className="text-[10px] font-semibold text-rose-800 dark:text-rose-400 uppercase tracking-wider mt-0.5">Did Not Apply</p>
                  </div>
                </div>

                {/* Modal Search & Filter Toolbar */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 shrink-0">
                  <div className="relative flex-1">
                    <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 dark:text-zinc-500" />
                    <input
                      type="text"
                      value={modalSearch}
                      onChange={e => setModalSearch(e.target.value)}
                      placeholder="Search applicant name or PAN..."
                      className="w-full pl-10 pr-8 py-2 bg-slate-50 dark:bg-[#09090B] border border-slate-200 dark:border-zinc-800 rounded-xl text-xs text-slate-900 dark:text-zinc-100 placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-primary/30"
                    />
                    {modalSearch && (
                      <button
                        type="button"
                        onClick={() => setModalSearch('')}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-zinc-200"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 overflow-x-auto text-xs font-semibold scrollbar-hide pb-0.5">
                    <button
                      type="button"
                      onClick={() => setModalFilter('all')}
                      className={clsx(
                        'shrink-0 px-3 py-1.5 rounded-xl border transition',
                        modalFilter === 'all'
                          ? 'bg-primary text-white border-primary'
                          : 'bg-slate-50 dark:bg-[#09090B] text-slate-600 dark:text-zinc-300 border-slate-200 dark:border-zinc-800'
                      )}
                    >
                      All ({selectedHistoryCheck.results?.length ?? 0})
                    </button>
                    <button
                      type="button"
                      onClick={() => setModalFilter('allotted')}
                      className={clsx(
                        'shrink-0 px-3 py-1.5 rounded-xl border transition',
                        modalFilter === 'allotted'
                          ? 'bg-emerald-600 text-white border-emerald-600'
                          : 'bg-slate-50 dark:bg-[#09090B] text-slate-600 dark:text-zinc-300 border-slate-200 dark:border-zinc-800'
                      )}
                    >
                      Allotted ({selectedHistoryCheck.summary?.allotted ?? 0})
                    </button>
                    <button
                      type="button"
                      onClick={() => setModalFilter('not_allotted')}
                      className={clsx(
                        'shrink-0 px-3 py-1.5 rounded-xl border transition',
                        modalFilter === 'not_allotted'
                          ? 'bg-primary text-white border-primary'
                          : 'bg-slate-50 dark:bg-[#09090B] text-slate-600 dark:text-zinc-300 border-slate-200 dark:border-zinc-800'
                      )}
                    >
                      Not Allotted ({selectedHistoryCheck.summary?.notAllotted ?? 0})
                    </button>
                    <button
                      type="button"
                      onClick={() => setModalFilter('not_applied')}
                      className={clsx(
                        'shrink-0 px-3 py-1.5 rounded-xl border transition',
                        modalFilter === 'not_applied'
                          ? 'bg-rose-600 text-white border-rose-600'
                          : 'bg-slate-50 dark:bg-[#09090B] text-slate-600 dark:text-zinc-300 border-slate-200 dark:border-zinc-800'
                      )}
                    >
                      Not Applied ({selectedHistoryCheck.summary?.notFound ?? 0})
                    </button>
                  </div>
                </div>

                {/* Scrollable Applicant Results Table */}
                <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#09090B] divide-y divide-slate-200 dark:divide-zinc-800">
                  {modalFilteredResults.length === 0 ? (
                    <div className="p-8 text-center text-sm text-slate-500 dark:text-zinc-400">
                      {modalSearch ? 'No applicants match your search query.' : 'No applicant bid records found.'}
                    </div>
                  ) : (
                    modalFilteredResults.map((r, i) => {
                      const isAllotted = Number(r.sharesAllotted || 0) > 0 || r.status === 'allotted'
                      const isNotAllotted = r.status === 'not_allotted'

                      return (
                        <div key={r.id || r.applicantId || i} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-white dark:hover:bg-[#121217] transition">
                          <div className="space-y-1 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="w-6 h-6 rounded-lg bg-white dark:bg-[#121217] border border-slate-200 dark:border-zinc-800 text-[10px] font-mono font-bold text-slate-500 dark:text-zinc-400 flex items-center justify-center shrink-0">
                                #{i + 1}
                              </span>
                              <span className="text-sm font-bold text-slate-900 dark:text-zinc-100">{r.name || 'Family Member'}</span>
                              <span className="text-xs font-mono px-2 py-0.5 rounded-md bg-white dark:bg-[#121217] border border-slate-200 dark:border-zinc-800 text-slate-500 dark:text-zinc-400">
                                {r.maskedPan || 'XXXX'}
                              </span>
                            </div>

                            <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-zinc-400 flex-wrap pt-0.5">
                              {r.dpId && r.dpId !== 'N/A' && (
                                <span className="flex items-center gap-1 font-mono">
                                  DP/Client: <strong className="text-slate-900 dark:text-zinc-100">{r.dpId}</strong>
                                </span>
                              )}
                              {r.appNo && r.appNo !== 'N/A' && (
                                <span className="flex items-center gap-1 font-mono">
                                  App No: <strong className="text-slate-900 dark:text-zinc-100">{r.appNo}</strong>
                                </span>
                              )}
                              {r.category && (
                                <span className="px-2 py-0.5 rounded bg-white dark:bg-[#121217] border border-slate-200 dark:border-zinc-800 text-[10px] font-medium">
                                  {r.category}
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-3 self-start sm:self-center shrink-0">
                            <div className="text-left sm:text-right">
                              {isAllotted ? (
                                <div>
                                  <span className="text-sm font-mono font-bold text-emerald-700 dark:text-emerald-400">
                                    {r.sharesAllotted} Shs Allotted
                                  </span>
                                  {r.appliedShares > 0 && (
                                    <p className="text-[10px] font-mono text-slate-500 dark:text-zinc-400">Applied: {r.appliedShares} Shs</p>
                                  )}
                                </div>
                              ) : isNotAllotted ? (
                                <div>
                                  <span className="text-xs font-mono font-bold text-sky-700 dark:text-sky-400">
                                    0 Shs Allotted
                                  </span>
                                  {r.appliedShares > 0 && (
                                    <p className="text-[10px] font-mono text-slate-500 dark:text-zinc-400">Applied: {r.appliedShares} Shs</p>
                                  )}
                                </div>
                              ) : (
                                <span className="text-xs font-medium text-slate-500 dark:text-zinc-400">
                                  No Bid Found
                                </span>
                              )}
                            </div>

                            <div>
                              {isAllotted ? (
                                <span className="px-3 py-1 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-500/25 text-xs font-bold tracking-wide">
                                  ALLOTTED
                                </span>
                              ) : isNotAllotted ? (
                                <span className="px-3 py-1 rounded-xl bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-400 border border-sky-200 dark:border-sky-500/25 text-xs font-bold tracking-wide">
                                  NOT ALLOTTED
                                </span>
                              ) : (
                                <span className="px-3 py-1 rounded-xl bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-400 border border-rose-200 dark:border-rose-500/25 text-xs font-semibold">
                                  NOT APPLIED
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      )
                    })
                  )}
                </div>

                {/* Modal Footer */}
                <div className="flex items-center justify-between gap-3 pt-3 border-t border-slate-200 dark:border-zinc-800 shrink-0">
                  <button
                    type="button"
                    onClick={() => setShowHistoryModal(false)}
                    className="px-4 py-2 rounded-xl border border-slate-200 dark:border-zinc-800 text-xs font-semibold text-slate-700 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-800 transition"
                  >
                    Close
                  </button>

                  <button
                    type="button"
                    onClick={() => handleLoadHistoryIntoWorkspace(selectedHistoryCheck)}
                    className="px-4 sm:px-5 py-2 rounded-xl bg-primary text-white hover:bg-primary/90 text-xs font-bold transition flex items-center gap-2 shadow-sm"
                  >
                    <ArrowUpRight className="w-4 h-4" />
                    <span>Load into Workspace Table</span>
                  </button>
                </div>
              </motion.div>
            </div>
          )}
        </AnimatePresence>,
        document.body
      )}

      <UpgradePromptModal
        isOpen={upgradeModal.open}
        onClose={() => setUpgradeModal(prev => ({ ...prev, open: false }))}
        title={upgradeModal.title}
        message={upgradeModal.message}
        targetTier={upgradeModal.targetTier}
      />
    </div>
  )
}
