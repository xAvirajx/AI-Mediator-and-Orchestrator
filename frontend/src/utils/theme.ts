export type Theme = 'dark' | 'light'

export const THEME_STORAGE_KEY = 'ai_mediator_theme'

export function getStoredTheme(): Theme {
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY)
    return raw === 'light' ? 'light' : 'dark'
  } catch {
    return 'dark'
  }
}

export function getCurrentTheme(): Theme {
  if (typeof document === 'undefined') return 'dark'
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'
}

export function applyTheme(theme: Theme): void {
  const root = document.documentElement
  root.dataset.theme = theme
  root.classList.toggle('dark', theme === 'dark')
  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]')
  if (meta) {
    meta.content = theme === 'light' ? 'light' : 'dark'
  }
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme)
  } catch {
    // Ignore storage restrictions (private browsing / blocked storage).
  }
}

type ViewTransitionDoc = Document & {
  startViewTransition?: (update: () => void) => {
    ready: Promise<void>
    finished: Promise<void>
  }
}

let fallbackTimer: number | null = null

export function toggleThemeWithReveal(
  nextTheme: Theme,
  originEl: HTMLElement | null,
  syncState: (theme: Theme) => void,
): void {
  const prefersReduced =
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches

  const doc = document as ViewTransitionDoc
  const canViewTransition =
    !prefersReduced && typeof doc.startViewTransition === 'function'

  if (!canViewTransition) {
    if (!prefersReduced) {
      document.documentElement.classList.add('theme-transitioning')
      if (fallbackTimer !== null) window.clearTimeout(fallbackTimer)
      fallbackTimer = window.setTimeout(() => {
        document.documentElement.classList.remove('theme-transitioning')
        fallbackTimer = null
      }, 240)
    }
    applyTheme(nextTheme)
    syncState(nextTheme)
    return
  }

  let x = window.innerWidth / 2
  let y = 24
  if (originEl) {
    const rect = originEl.getBoundingClientRect()
    x = rect.left + rect.width / 2
    y = rect.top + rect.height / 2
  }
  const maxRadius = Math.hypot(
    Math.max(x, window.innerWidth - x),
    Math.max(y, window.innerHeight - y),
  )

  const transition = doc.startViewTransition!(() => {
    applyTheme(nextTheme)
    syncState(nextTheme)
  })

  transition.ready
    .then(() => {
      document.documentElement.animate(
        {
          clipPath: [
            `circle(0px at ${x}px ${y}px)`,
            `circle(${maxRadius}px at ${x}px ${y}px)`,
          ],
        },
        {
          duration: 450,
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
          pseudoElement: '::view-transition-new(root)',
        },
      )
    })
    .catch(() => {
      // View transition aborted or unavailable; state is already updated.
    })
}
