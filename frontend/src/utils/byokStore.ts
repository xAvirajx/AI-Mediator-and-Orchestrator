import type { ByokProviderInfo, ByokStoredEntry } from '../types/contracts'
import { formatModelDisplayName } from './modelLabels'

export const BYOK_SESSION_STORAGE_KEY = 'ai_mediator_byok_session_keys'
export const BYOK_DEVICE_STORAGE_KEY = 'ai_mediator_byok_device_keys'

function readList(storage: Storage | null, key: string): ByokStoredEntry[] {
  if (!storage) return []
  try {
    const raw = storage.getItem(key)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (item): item is ByokStoredEntry =>
        typeof item === 'object' &&
        item !== null &&
        typeof (item as ByokStoredEntry).id === 'string' &&
        typeof (item as ByokStoredEntry).provider === 'string' &&
        typeof (item as ByokStoredEntry).modelId === 'string' &&
        typeof (item as ByokStoredEntry).apiKey === 'string' &&
        (item as ByokStoredEntry).apiKey.length > 0,
    )
  } catch {
    return []
  }
}

function writeList(storage: Storage | null, key: string, entries: ByokStoredEntry[]): void {
  if (!storage) return
  try {
    if (entries.length === 0) {
      storage.removeItem(key)
    } else {
      storage.setItem(key, JSON.stringify(entries))
    }
  } catch {
    // Ignore storage quota or restriction errors.
  }
}

function getSessionStorage(): Storage | null {
  try {
    return window.sessionStorage
  } catch {
    return null
  }
}

function getLocalStorage(): Storage | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

export function makeByokEntryId(provider: string, modelId: string): string {
  return `byok:${provider.trim().toLowerCase()}:${modelId.trim()}`
}

export function isByokModelId(modelId: string): boolean {
  return modelId.startsWith('byok:')
}

export function maskApiKey(apiKey: string): string {
  const trimmed = apiKey.trim()
  if (trimmed.length <= 4) return '••••'
  return `••••${trimmed.slice(-4)}`
}

export function loadByokEntries(): ByokStoredEntry[] {
  const deviceEntries = readList(getLocalStorage(), BYOK_DEVICE_STORAGE_KEY).map((e) => ({
    ...e,
    persist: true,
  }))
  const sessionEntries = readList(getSessionStorage(), BYOK_SESSION_STORAGE_KEY).map((e) => ({
    ...e,
    persist: false,
  }))
  const map = new Map<string, ByokStoredEntry>()
  for (const entry of deviceEntries) {
    map.set(entry.id, entry)
  }
  for (const entry of sessionEntries) {
    map.set(entry.id, entry)
  }
  return Array.from(map.values())
}

export function saveByokEntry(entry: ByokStoredEntry): ByokStoredEntry[] {
  const sessionStore = getSessionStorage()
  const localStore = getLocalStorage()
  const nextSession = readList(sessionStore, BYOK_SESSION_STORAGE_KEY).filter(
    (e) => e.id !== entry.id,
  )
  const nextDevice = readList(localStore, BYOK_DEVICE_STORAGE_KEY).filter(
    (e) => e.id !== entry.id,
  )

  if (entry.persist) {
    nextDevice.push({ ...entry, persist: true })
  } else {
    nextSession.push({ ...entry, persist: false })
  }

  writeList(sessionStore, BYOK_SESSION_STORAGE_KEY, nextSession)
  writeList(localStore, BYOK_DEVICE_STORAGE_KEY, nextDevice)
  return loadByokEntries()
}

export function removeByokEntry(id: string): ByokStoredEntry[] {
  const sessionStore = getSessionStorage()
  const localStore = getLocalStorage()
  writeList(
    sessionStore,
    BYOK_SESSION_STORAGE_KEY,
    readList(sessionStore, BYOK_SESSION_STORAGE_KEY).filter((e) => e.id !== id),
  )
  writeList(
    localStore,
    BYOK_DEVICE_STORAGE_KEY,
    readList(localStore, BYOK_DEVICE_STORAGE_KEY).filter((e) => e.id !== id),
  )
  return loadByokEntries()
}

export function clearAllByokEntries(): void {
  const sessionStore = getSessionStorage()
  const localStore = getLocalStorage()
  try {
    sessionStore?.removeItem(BYOK_SESSION_STORAGE_KEY)
  } catch {
    // Ignore storage errors.
  }
  try {
    localStore?.removeItem(BYOK_DEVICE_STORAGE_KEY)
  } catch {
    // Ignore storage errors.
  }
}

export function toByokHeaders(
  entry: ByokStoredEntry | null | undefined,
): Record<string, string> {
  if (!entry || !entry.apiKey.trim()) return {}
  const headers: Record<string, string> = {
    'X-User-API-Key': entry.apiKey.trim(),
    'X-User-Provider': entry.provider.trim().toLowerCase(),
  }
  if (entry.provider === 'custom_openai_compatible' && entry.baseUrl?.trim()) {
    headers['X-User-Base-URL'] = entry.baseUrl.trim()
  }
  return headers
}

export function formatByokOptionLabel(
  entry: ByokStoredEntry,
  providers: ByokProviderInfo[],
): string {
  const providerInfo = providers.find((p) => p.id === entry.provider)
  const providerName = providerInfo?.display_name ?? entry.provider
  const modelDisplay = formatModelDisplayName(`${entry.provider}:${entry.modelId}`, entry.provider)
  const baseName = modelDisplay.includes(' · ') ? modelDisplay.split(' · ')[0] : entry.modelId
  return `${baseName} · ${providerName} (Your Key)`
}
