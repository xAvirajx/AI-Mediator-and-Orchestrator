import type { ModelInfo } from '../types/contracts'

const KNOWN_MODEL_NAMES: Record<string, string> = {
  'google:gemini-3.5-flash-lite': 'Gemini 3.5 Flash Lite · Google',
  'google:gemini-helium': 'Gemini Helium · Google',
  'google:gemini-4-hydrogen': 'Gemini 4 Hydrogen · Google',
  'google:gemma-4-31b-it': 'Gemma 4 31B IT · Google',
  'nim:qwen/qwen4-35b-a3b': 'Qwen 4 35B A3B · NVIDIA',
  'nim:nvidia/nemotron-3.5-lightning-30b-a3b': 'Nemotron 3.5 Lightning 30B A3B · NVIDIA',
  'nim:nvidia/nemotron-3-ultra-550b-a55b': 'Nemotron 3 Ultra 550B · NVIDIA',
  'groq:openai/gpt-oss-120b': 'GPT-OSS 120B · Groq',
  'groq:openai/gpt-oss-20b': 'GPT-OSS 20B · Groq',
  'openrouter:z-ai/glm-5.3:free': 'GLM 5.3 (Free) · OpenRouter',
  'openrouter:openrouter/free': 'OpenRouter Free',
  'ollama:gemma4:12b': 'Gemma 4 12B · Ollama',
}

const PROVIDER_LABELS: Record<string, string> = {
  google: 'Google',
  nim: 'NVIDIA',
  nvidia: 'NVIDIA',
  groq: 'Groq',
  openrouter: 'OpenRouter',
  ollama: 'Ollama',
  anthropic: 'Anthropic',
  openai: 'OpenAI',
}

const UPPER_TOKENS = new Set(['gpt', 'oss', 'llm', 'api', 'ai', 'vl', 'moe', 'fp8', 'bf16', 'it', 'glm'])

function prettifySlug(raw: string): string {
  const leaf = raw.includes('/') ? raw.split('/').pop() ?? raw : raw
  const isFreeVariant = /:free$/i.test(leaf)
  const withoutFree = isFreeVariant ? leaf.replace(/:free$/i, '') : leaf
  const formatted = withoutFree
    .replace(/([a-z]{4,})(\d)/gi, '$1 $2')
    .replace(/[-_:]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => {
      const lower = part.toLowerCase()
      if (UPPER_TOKENS.has(lower)) return part.toUpperCase()
      if (/^\d+(?:\.\d+)?[bkm]$/i.test(part)) return part.toUpperCase()
      if (/^a\d+b$/i.test(part)) return part.toUpperCase()
      if (/^v\d/i.test(part)) return part.toUpperCase()
      return part.charAt(0).toUpperCase() + part.slice(1)
    })
    .join(' ')
  return isFreeVariant ? `${formatted} (Free)` : formatted
}

/**
 * Formats a backend model identifier (e.g. `google:gemini-3.5-flash-lite`)
 * into a clean human-readable display string while leaving the API value intact.
 */
export function formatModelDisplayName(modelId: string, provider?: string): string {
  const known = KNOWN_MODEL_NAMES[modelId]
  if (known) return known

  const colonIdx = modelId.indexOf(':')
  const rawProvider = provider || (colonIdx > 0 ? modelId.slice(0, colonIdx) : '')
  const rawSlug = colonIdx > 0 ? modelId.slice(colonIdx + 1) : modelId
  const providerLabel = PROVIDER_LABELS[rawProvider.toLowerCase()] ?? (rawProvider ? prettifySlug(rawProvider) : '')
  const nameLabel = prettifySlug(rawSlug)

  return providerLabel ? `${nameLabel} · ${providerLabel}` : nameLabel
}

export function formatModelOptionLabel(model: ModelInfo | undefined, fallbackId: string): string {
  if (!model) return formatModelDisplayName(fallbackId)
  const label = formatModelDisplayName(model.id, model.provider)
  return model.active ? label : `${label} (needs API key)`
}

export function formatFamilyLabel(family: string): string {
  const key = family.toLowerCase()
  if (key === 'google' || key === 'gemini') return 'Google Gemini'
  if (key === 'qwen') return 'Qwen'
  if (key === 'nemotron' || key === 'nvidia') return 'NVIDIA Nemotron'
  if (key === 'openai' || key === 'gpt-oss') return 'OpenAI OSS'
  if (key === 'groq') return 'Groq'
  return family.charAt(0).toUpperCase() + family.slice(1)
}
