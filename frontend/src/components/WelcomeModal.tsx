import { useEffect } from 'react'
import { BrandLogo } from './BrandLogo'

interface WelcomeModalProps {
  open: boolean
  onStartTutorial: () => void
  onSkip: () => void
}

export function WelcomeModal({ open, onStartTutorial, onSkip }: WelcomeModalProps) {
  useEffect(() => {
    if (!open) return
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onSkip()
      }
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [open, onSkip])

  if (!open) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4"
      style={{ backgroundColor: 'var(--overlay-scrim)' }}
      onClick={onSkip}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="welcome-modal-title"
        onClick={(e) => e.stopPropagation()}
        className="shadow-workbench-modal max-h-[90dvh] w-full max-w-[min(28rem,calc(100vw-1.5rem))] overflow-y-auto rounded-[6px] border border-hairline-strong bg-elevated text-ink"
      >
        <div className="flex items-center justify-between gap-2 border-b border-hairline bg-panel px-5 py-3">
          <div className="flex items-center gap-2">
            <BrandLogo size={18} className="shrink-0" />
            <span className="font-mono text-[11px] font-medium text-ink-secondary">
              First-Time Setup
            </span>
          </div>
          <span className="rounded-[4px] border border-hairline bg-canvas px-1.5 py-0.5 font-mono text-[10px] text-ink-secondary">
            Esc
          </span>
        </div>

        <div className="space-y-2.5 px-5 py-5">
          <h2
            id="welcome-modal-title"
            className="text-[18px] font-semibold tracking-tight text-ink"
          >
            Welcome to AI Mediator
          </h2>
          <p className="text-[13px] leading-relaxed text-ink-secondary">
            AI Mediator double-checks single answers using real code tests and a second AI model,
            and builds clear multi-step plans across multiple tools so you get verified results
            instead of guesswork.
          </p>
        </div>

        <div className="space-y-3 border-t border-hairline bg-panel px-5 py-4">
          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={onSkip}
              className="rounded-[5px] border border-hairline bg-canvas px-3.5 py-1.5 text-[12px] font-medium text-ink-secondary transition-colors duration-150 hover:border-hairline-strong hover:bg-surface-hover hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink/50"
            >
              Skip for Now
            </button>
            <button
              type="button"
              onClick={onStartTutorial}
              autoFocus
              className="rounded-[5px] bg-cta px-3.5 py-1.5 text-[12px] font-semibold text-cta-ink transition-colors duration-150 hover:bg-cta-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/50"
            >
              Start Tutorial (30s)
            </button>
          </div>
          <p className="text-center text-[11px] text-ink-disabled">
            You can reopen this anytime from the Tutorial button in the top bar.
          </p>
        </div>
      </div>
    </div>
  )
}
