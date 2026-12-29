import { useCallback, useEffect, useLayoutEffect, useState } from 'react'

export interface TutorialStep {
  id: string
  title: string
  body: string
  hint: string
  selectors: string[]
  placement: 'center' | 'bottom' | 'right' | 'left'
}

const TOUR_STEPS: readonly TutorialStep[] = [
  {
    id: 'welcome',
    title: 'Welcome — Why Use This?',
    body: 'Normal AI tools sound confident even when wrong. AI Mediator double-checks answers and helps plan multi-tool tasks.',
    hint: 'Takes under 30 seconds · Press Esc anytime to exit',
    selectors: ['[data-tour="welcome"]'],
    placement: 'bottom',
  },
  {
    id: 'mode',
    title: 'Pick Your Mode',
    body: 'Use Single Answer for one prompt, code, or document. Use Multi-Step Plan when a goal needs multiple tools.',
    hint: 'Switch modes anytime from the top bar',
    selectors: ['[data-tour="mode-switcher"]'],
    placement: 'bottom',
  },
  {
    id: 'composer',
    title: 'Type Your Prompt Here',
    body: 'Type just like ChatGPT or Claude. Press Ctrl/⌘ + Enter or click Get Verified Answer.',
    hint: 'Starts blank in normal use — ready for your real work',
    selectors: ['[data-tour="prompt-composer"]'],
    placement: 'right',
  },
  {
    id: 'verify',
    title: 'Watch the Self-Check',
    body: "Every answer is checked by real tests and a second AI model. Click 'See What Was Fixed' to compare before and after.",
    hint: 'Checks run automatically · Regressions roll back safely',
    selectors: ['[data-tour="pipeline-trace"]', '[data-tour="right-pane"]'],
    placement: 'center',
  },
  {
    id: 'demos',
    title: 'Try Instant Demos Anytime',
    body: 'Want to see it in action right now? Click Judge Demo to run 3 real examples with zero setup.',
    hint: 'Offline Demo needs no API keys or internet connection',
    selectors: ['[data-tour="demo-controls"]'],
    placement: 'bottom',
  },
]

interface SpotlightRect {
  left: number
  top: number
  width: number
  height: number
}

interface TutorialOverlayProps {
  open: boolean
  onClose: (markSeen: boolean) => void
  onTryDemo: () => void
  onOpenGuide: () => void
}

const PAD = 6
const CARD_WIDTH = 380

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

export function TutorialOverlay({
  open,
  onClose,
  onTryDemo,
  onOpenGuide,
}: TutorialOverlayProps) {
  const [stepIndex, setStepIndex] = useState(0)
  const [rects, setRects] = useState<SpotlightRect[]>([])
  const [viewport, setViewport] = useState({ width: 1280, height: 800 })

  const step = TOUR_STEPS[stepIndex]
  const isFirst = stepIndex === 0
  const isLast = stepIndex === TOUR_STEPS.length - 1

  useEffect(() => {
    if (open) {
      setStepIndex(0)
    }
  }, [open])

  const measureTargets = useCallback(() => {
    const vw = window.innerWidth
    const vh = window.innerHeight
    setViewport({ width: vw, height: vh })

    const measured: SpotlightRect[] = []
    for (const selector of step.selectors) {
      const el = document.querySelector(selector)
      if (!el) continue
      const r = el.getBoundingClientRect()
      if (r.width === 0 || r.height === 0) continue
      const left = clamp(r.left - PAD, 4, vw - 8)
      const top = clamp(r.top - PAD, 4, vh - 8)
      const right = clamp(r.right + PAD, left + 16, vw - 4)
      const bottom = clamp(r.bottom + PAD, top + 16, vh - 4)
      measured.push({
        left,
        top,
        width: right - left,
        height: bottom - top,
      })
    }
    setRects(measured)
  }, [step.selectors])

  useLayoutEffect(() => {
    if (!open) return
    measureTargets()
    const raf = window.requestAnimationFrame(measureTargets)
    window.addEventListener('resize', measureTargets)
    window.addEventListener('scroll', measureTargets, true)
    return () => {
      window.cancelAnimationFrame(raf)
      window.removeEventListener('resize', measureTargets)
      window.removeEventListener('scroll', measureTargets, true)
    }
  }, [open, measureTargets])

  useEffect(() => {
    if (!open) return
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose(true)
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        if (stepIndex < TOUR_STEPS.length - 1) {
          setStepIndex((i) => i + 1)
        }
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        if (stepIndex > 0) {
          setStepIndex((i) => i - 1)
        }
      }
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [open, onClose, stepIndex])

  if (!open) return null

  const cardWidth = Math.min(CARD_WIDTH, Math.max(260, viewport.width - 24))
  const estimatedHeight = 250
  let cardLeft = (viewport.width - cardWidth) / 2
  let cardTop = Math.max(12, (viewport.height - estimatedHeight) / 2)

  const primary = rects[0]
  if (primary && step.placement !== 'center') {
    if (step.placement === 'bottom') {
      cardLeft = clamp(
        primary.left + primary.width / 2 - cardWidth / 2,
        12,
        viewport.width - cardWidth - 12,
      )
      cardTop = clamp(
        primary.top + primary.height + 16,
        12,
        viewport.height - estimatedHeight - 12,
      )
    } else if (step.placement === 'right') {
      const fitsRight = primary.left + primary.width + 20 + cardWidth <= viewport.width - 12
      if (fitsRight) {
        cardLeft = primary.left + primary.width + 20
        cardTop = clamp(
          primary.top + 48,
          12,
          viewport.height - estimatedHeight - 12,
        )
      } else {
        cardLeft = clamp(
          viewport.width / 2 - cardWidth / 2,
          12,
          viewport.width - cardWidth - 12,
        )
        cardTop = clamp(
          viewport.height - estimatedHeight - 16,
          12,
          viewport.height - estimatedHeight - 12,
        )
      }
    }
  } else if (step.id === 'welcome' && primary) {
    cardLeft = clamp(viewport.width / 2 - cardWidth / 2, 12, viewport.width - cardWidth - 12)
    cardTop = clamp(primary.top + primary.height + 24, 12, viewport.height - estimatedHeight - 16)
  }

  return (
    <div
      className="fixed inset-0 z-50"
      aria-hidden={false}
    >
      {/* Dimmed Scrim with Crisp Spotlight Cutouts */}
      <svg
        aria-hidden="true"
        className="pointer-events-auto fixed inset-0 h-full w-full"
        onClick={() => onClose(true)}
      >
        <defs>
          <mask id="tutorial-spotlight-mask">
            <rect x="0" y="0" width="100%" height="100%" fill="white" />
            {rects.map((r, i) => (
              <rect
                key={i}
                x={r.left}
                y={r.top}
                width={r.width}
                height={r.height}
                rx={6}
                ry={6}
                fill="black"
              />
            ))}
          </mask>
        </defs>
        <rect
          x="0"
          y="0"
          width="100%"
          height="100%"
          style={{ fill: 'var(--overlay-scrim)' }}
          mask="url(#tutorial-spotlight-mask)"
        />
      </svg>

      {/* Crisp #10B981 + #FAFAFA Focus Rings */}
      {rects.map((r, i) => (
        <div
          key={i}
          aria-hidden="true"
          style={{
            left: `${r.left}px`,
            top: `${r.top}px`,
            width: `${r.width}px`,
            height: `${r.height}px`,
          }}
          className="pointer-events-none fixed rounded-[6px] border border-accent ring-1 ring-ink/70"
        />
      ))}

      {/* Anchored Tutorial Card */}
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Interactive tutorial"
        style={{
          left: `${cardLeft}px`,
          top: `${cardTop}px`,
          width: `${cardWidth}px`,
        }}
        className="shadow-workbench-modal fixed z-10 max-h-[calc(100dvh-24px)] overflow-y-auto rounded-[6px] border border-hairline-strong bg-elevated text-ink"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-2 border-b border-hairline bg-panel px-4 py-2.5">
          <div className="flex items-center gap-2">
            <span className="h-2 w-2 rounded-full bg-accent" aria-hidden="true" />
            <span className="font-mono text-[11px] font-medium tabular-nums text-ink-secondary">
              Step {stepIndex + 1} of {TOUR_STEPS.length}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onOpenGuide}
              className="rounded-[4px] border border-hairline bg-canvas px-2 py-0.5 font-mono text-[10px] text-ink-secondary transition-colors duration-150 hover:border-hairline-strong hover:bg-surface-hover hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink/50"
            >
              Guide &amp; Glossary
            </button>
            <button
              type="button"
              onClick={() => onClose(true)}
              className="rounded-[4px] border border-hairline bg-transparent px-2 py-0.5 font-mono text-[10px] text-ink-secondary transition-colors duration-150 hover:border-hairline-strong hover:bg-surface-hover hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink/50"
            >
              Skip
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="space-y-2 px-4 py-3.5">
          <h2 className="text-[15px] font-semibold tracking-tight text-ink">
            {step.title}
          </h2>
          <p className="text-[13px] leading-relaxed text-ink-secondary">
            {step.body}
          </p>
          <p className="font-mono text-[10px] text-ink-disabled">
            {step.hint}
          </p>
        </div>

        {/* Progress dots + Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-hairline bg-panel px-4 py-2.5">
          <div className="flex items-center gap-1.5" aria-hidden="true">
            {TOUR_STEPS.map((s, idx) => (
              <span
                key={s.id}
                className={`h-1.5 rounded-full transition-all duration-150 ${
                  idx === stepIndex
                    ? 'w-4 bg-accent'
                    : idx < stepIndex
                      ? 'w-1.5 bg-ink/70'
                      : 'w-1.5 bg-hairline-strong'
                }`}
              />
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2">
            {!isFirst && (
              <button
                type="button"
                onClick={() => setStepIndex((i) => Math.max(0, i - 1))}
                className="rounded-[5px] border border-hairline bg-canvas px-2.5 py-1 text-[12px] font-medium text-ink-secondary transition-colors duration-150 hover:border-hairline-strong hover:bg-surface-hover hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink/50"
              >
                Back
              </button>
            )}

            {isLast ? (
              <>
                <button
                  type="button"
                  onClick={onTryDemo}
                  className="rounded-[5px] border border-warn/60 bg-warn/12 px-2.5 py-1 text-[12px] font-medium text-warn transition-colors duration-150 hover:border-warn hover:bg-warn/20 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-warn"
                >
                  Try a Demo Now
                </button>
                <button
                  type="button"
                  onClick={() => onClose(true)}
                  className="rounded-[5px] bg-cta px-3 py-1 text-[12px] font-semibold text-cta-ink transition-colors duration-150 hover:bg-cta-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/50"
                >
                  Start Using App
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setStepIndex((i) => Math.min(TOUR_STEPS.length - 1, i + 1))}
                autoFocus
                className="inline-flex items-center gap-1 rounded-[5px] bg-cta px-3 py-1 text-[12px] font-semibold text-cta-ink transition-colors duration-150 hover:bg-cta-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/50"
              >
                <span>Next</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
