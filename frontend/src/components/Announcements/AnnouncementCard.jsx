import { useState } from 'react'
import { ExternalLink, FileText, Star } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import clsx from 'clsx'
import { getCategoryColor, getExchangeColor, formatRelativeDate } from '../../utils/formatters'
import AiSummaryCard from './AiSummaryCard'
import AiAnalyzeButton from '../Common/AiAnalyzeButton'
import AiAnalysisPanel from '../Common/AiAnalysisPanel'

export default function AnnouncementCard({ announcement: a, read = false, onRead }) {
  const navigate = useNavigate()
  const [aiAnalysis, setAiAnalysis] = useState(null)
  const [aiMeta, setAiMeta]         = useState(null)

  // Normalise field names
  const code       = a.scriptCode  || a.scripCode  || a.ltdCode  || ''
  const name       = a.scriptName  || a.companyName || code
  const subject    = a.subject     || a.headline    || a.description || ''
  const dateStr    = a.datetimeIST || a.announcementDate || a.date || ''
  const pdfUrl     = a.pdfUrl
  const sourceLink = a.sourceUrl   || a.url         || a.link    || null
  const exchange   = a.exchange    || 'BSE'
  const isUnread   = !read

  const accentColor = exchange === 'NSE' ? 'bg-orange-400' : 'bg-blue-400'

  // Seed from DB if aiAnalysis already stored on the announcement
  const initialAnalysis = a.aiAnalysis?.generated ? a.aiAnalysis : null

  function handleCardClick() {
    if (onRead) onRead(a.id)
  }

  function handleCompanyClick(e) {
    e.stopPropagation()
    if (onRead) onRead(a.id)
    if (code) {
      navigate('/company-data', {
        state: { script: { bseCode: code, scripName: name, symbol: a.nseSymbol || '' } }
      })
    }
  }

  function handleAnalysisResult(result, meta) {
    setAiAnalysis(result)
    setAiMeta(meta || null)
  }

  return (
    <div
      onClick={handleCardClick}
      className={clsx(
        'bg-white dark:bg-[#121217] border rounded-2xl p-4 sm:p-5 flex gap-3.5 hover:border-primary/40 transition-all group cursor-pointer shadow-sm',
        isUnread
          ? 'border-primary/35 dark:border-primary/40 ring-1 ring-primary/15'
          : 'border-slate-200 dark:border-zinc-800'
      )}
    >
      {/* Color accent bar */}
      <div className={clsx('w-1 rounded-full flex-shrink-0', accentColor)} style={{ minHeight: 60 }} />

      <div className="flex-1 min-w-0">
        {/* Top row */}
        <div className="flex items-center flex-wrap gap-1.5 sm:gap-2 mb-2">
          {isUnread && (
            <span className="px-2 py-0.5 bg-primary/10 text-primary border border-primary/25 text-[11px] font-mono font-bold rounded-md">
              NEW
            </span>
          )}
          <span className={clsx('text-[11px] font-mono font-semibold px-2 py-0.5 rounded-full', getExchangeColor(exchange))}>
            {exchange}
          </span>
          {a.category && (
            <span className={clsx('text-[11px] font-medium px-2.5 py-0.5 rounded-full', getCategoryColor(a.category))}>
              {a.category}
            </span>
          )}
          {a.critical && (
            <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 dark:bg-rose-500/15 dark:text-rose-400 dark:border-rose-500/25 font-semibold">
              CRITICAL
            </span>
          )}
          {a.isWatchlisted && (
            <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-500 flex-shrink-0" />
          )}
        </div>

        {/* Company name + code */}
        <div className="flex items-center gap-2 flex-wrap mb-1.5">
          <button
            onClick={handleCompanyClick}
            className="text-sm sm:text-[15px] font-semibold text-slate-900 dark:text-zinc-100 hover:text-primary transition text-left"
            title={`View ${name} company data`}
          >
            {name}
          </button>
          {code && (
            <code className="text-[11px] font-mono text-slate-600 dark:text-zinc-300 bg-slate-100 dark:bg-[#09090B] border border-slate-200 dark:border-zinc-800 px-1.5 py-0.5 rounded-md">
              {code}
            </code>
          )}
        </div>

        {/* Subject */}
        <p className="text-xs sm:text-sm text-slate-600 dark:text-zinc-400 leading-relaxed line-clamp-2 mb-2.5">{subject}</p>

        {/* Legacy auto-generated AI summary (backward compat — fades out naturally) */}
        {a.aiSummary && !aiAnalysis && <AiSummaryCard summary={a.aiSummary} />}

        {/* New on-demand AI Analysis Panel */}
        {aiAnalysis && (
          <AiAnalysisPanel
            analysis={aiAnalysis}
            generatedAt={aiMeta?.generatedAt}
            cached={aiMeta?.cached}
            announcement={a}
          />
        )}
        {/* Show cached panel from DB if present and button not yet clicked */}
        {!aiAnalysis && initialAnalysis?.analysis && (
          <AiAnalysisPanel
            analysis={initialAnalysis.analysis}
            generatedAt={initialAnalysis.generatedAt}
            cached={true}
            announcement={a}
          />
        )}

        {/* Footer */}
        <div className="flex items-center justify-between gap-2 flex-wrap mt-3 pt-2.5 border-t border-slate-100 dark:border-zinc-800/80">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs font-mono text-slate-500 dark:text-zinc-400">{formatRelativeDate(dateStr)}</span>
            {(a.storedTime || a.storedAtIST || a.savedAtIST) && (
              <span 
                className="inline-flex items-center gap-1.5 text-[11px] font-mono text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-md border border-emerald-200 dark:text-emerald-400 dark:bg-emerald-500/10 dark:border-emerald-500/20"
                title={`Captured & stored in database at: ${a.storedAtIST || a.savedAtIST}`}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                Stored: {a.storedTime || (a.storedAtIST ? a.storedAtIST.split(' ')[3] : '')}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            {/* AI Analyze button */}
            <AiAnalyzeButton
              announcementId={String(a.id || a._id || '')}
              pdfUrl={pdfUrl}
              initialAnalysis={initialAnalysis}
              announcement={a}
              onResult={(analysis, meta) => handleAnalysisResult(analysis, meta)}
            />
            {pdfUrl && (
              <a
                href={pdfUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={e => e.stopPropagation()}
                className="p-1.5 text-slate-500 dark:text-zinc-400 hover:text-primary hover:bg-slate-100 dark:hover:bg-zinc-800 transition rounded-lg"
                title="View PDF"
              >
                <FileText className="w-3.5 h-3.5" />
              </a>
            )}
            {sourceLink && (
              <a
                href={sourceLink}
                target="_blank"
                rel="noopener noreferrer"
                onClick={e => e.stopPropagation()}
                className="p-1.5 text-slate-500 dark:text-zinc-400 hover:text-primary hover:bg-slate-100 dark:hover:bg-zinc-800 transition rounded-lg"
                title="View Exchange Filing"
              >
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}



