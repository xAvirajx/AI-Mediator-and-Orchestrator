import { useId } from 'react'

interface BrandLogoProps {
  size?: number
  className?: string
  title?: string
}

/**
 * AI Mediator interwoven M / infinity ribbon mark with integrated verification checkmark.
 * Transparent background, uniquely namespaced SVG gradient/filter IDs per instance.
 */
export function BrandLogo({ size = 24, className = '', title }: BrandLogoProps) {
  const rawId = useId()
  const uid = rawId.replace(/[^a-zA-Z0-9_-]/g, '')
  const indigoId = `brand-logo-grad-indigo-${uid}`
  const coralId = `brand-logo-grad-coral-${uid}`
  const cyanId = `brand-logo-grad-cyan-${uid}`
  const shadowId = `brand-logo-shadow-${uid}`

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 64 64"
      width={size}
      height={size}
      fill="none"
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      className={className}
    >
      {title && <title>{title}</title>}
      <defs>
        <linearGradient
          id={indigoId}
          x1="8"
          y1="50"
          x2="34"
          y2="14"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#6366F1" />
          <stop offset="100%" stopColor="#7C3AED" />
        </linearGradient>
        <linearGradient
          id={coralId}
          x1="30"
          y1="48"
          x2="56"
          y2="18"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#FB7185" />
          <stop offset="100%" stopColor="#FB923C" />
        </linearGradient>
        <linearGradient
          id={cyanId}
          x1="18"
          y1="44"
          x2="51"
          y2="15"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#06B6D4" />
          <stop offset="100%" stopColor="#22D3EE" />
        </linearGradient>
        <filter id={shadowId} x="-25%" y="-25%" width="150%" height="150%">
          <feDropShadow
            dx="0"
            dy="1.4"
            stdDeviation="1.6"
            floodColor="#020617"
            floodOpacity="0.38"
          />
        </filter>
      </defs>

      {/* Back weave: right coral-orange infinity loop */}
      <path
        d="M34.2 31.6 L43.4 18.2 C47.6 12.1 55 15.1 55 22.5 V41.5 C55 48.9 47.2 51.9 42.4 46.2 L35.2 37.6"
        stroke={`url(#${coralId})`}
        strokeWidth="7.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Mid weave: left electric indigo-violet M pillar */}
      <path
        d="M18.6 48.2 C13.2 51.1 9 47.8 9 41.5 V22.5 C9 15.1 16.4 12.1 20.6 18.2 L30.4 39.2"
        stroke={`url(#${indigoId})`}
        strokeWidth="7.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Front weave: sharp cyan-teal verification checkmark */}
      <g filter={`url(#${shadowId})`}>
        <path
          d="M19.8 34.2 L29.8 44.2 L48.2 17.8"
          stroke={`url(#${cyanId})`}
          strokeWidth="7.0"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </g>
      <path
        d="M29.8 44.2 L48.2 17.8"
        stroke="#ECFEFF"
        strokeOpacity="0.22"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
    </svg>
  )
}
