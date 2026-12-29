import { useEffect, useMemo, useRef, useState } from 'react'
import { testByokKey } from '../api/sseClient'
import type { ByokProviderInfo, ByokStoredEntry } from '../types/contracts'
import { makeByokEntryId, maskApiKey } from '../utils/byokStore'

interface ApiKeysModalProps {
  open: boolean
  providers: ByokProviderInfo[]
  entries: ByokStoredEntry[]
  selectedModel: string
  onClose: () => void
  onSaveEntry: (entry: ByokStoredEntry) => void
  onRemoveEntry: (id: string) => void
  onClearAll: () => void
}

export function ApiKeysModal({
  open,
  providers,
  entries,
  selectedModel,
  onClose,
  onSaveEntry,
  onRemoveEntry,
  onClearAll,
}: ApiKeysModalProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null)
  const [providerId, setProviderId] = useState<string>(providers[0]?.id ?? 'openai')
  const [modelId, setModelId] = useState<string>(providers[0]?.example_models[0] ?? 'gpt-5.4')
  const [baseUrl, setBaseUrl] = useState<string>('')
  const [apiKey, setApiKey] = useState<string>('')
  const [showKey, setShowKey] = useState<boolean>(false)
  const [rememberOnDevice, setRememberOnDevice] = useState<boolean>(false)
  const [testing, setTesting] = useState<boolean>(false)
  const [statusMsg, setStatusMsg] = useState<{ ok: boolean; text: string } | null>(null)

  const activeProvider = useMemo(
    () => providers.find((p) => p.id === providerId) ?? providers[0] ?? null,
    [providers, providerId],
  )

  useEffect(() => {
    if (providers.length > 0 && !providers.some((p) => p.id === providerId)) {
      setProviderId(providers[0].id)
      setModelId(providers[0].example_models[0] ?? '')
    }
  }, [providers, providerId])

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return

    if (open) {
      if (!dialog.open) {
        dialog.showModal()
      }
      const prevOverflow = document.body.style.overflow
      document.body.style.overflow = 'hidden'
      return () => {
        document.body.style.overflow = prevOverflow
      }
    }

    if (dialog.open) {
      dialog.close()
    }
    return undefined
  }, [open])

  const handleProviderChange = (nextId: string) => {
    setProviderId(nextId)
    setStatusMsg(null)
    const found = providers.find((p) => p.id === nextId)
    if (found && found.example_models.length > 0) {
      setModelId(found.example_models[0])
    } else {
      setModelId('')
    }
    if (!found?.requires_base_url) {
      setBaseUrl('')
    }
  }

  const validateLocalForm = (): string | null => {
    if (!activeProvider) return 'Select a provider.'
    if (!modelId.trim()) return 'Enter a model ID.'
    if (!apiKey.trim()) return 'Paste your official developer API key.'
    if (activeProvider.requires_base_url) {
      const trimmedUrl = baseUrl.trim()
      if (!trimmedUrl) return 'Enter a custom https:// base URL.'
      if (!trimmedUrl.toLowerCase().startsWith('https://')) {
        return 'Custom base URL must start with https://.'
      }
    }
    return null
  }

  const handleTest = async () => {
    const err = validateLocalForm()
    if (err) {
      setStatusMsg({ ok: false, text: err })
      return
    }
    setTesting(true)
    setStatusMsg(null)
    try {
      const res = await testByokKey({
        provider: providerId,
        apiKey: apiKey.trim(),
        modelId: modelId.trim(),
        baseUrl: activeProvider?.requires_base_url ? baseUrl.trim() : undefined,
      })
      setStatusMsg({ ok: res.ok, text: res.message })
    } catch (e) {
      setStatusMsg({
        ok: false,
        text: e instanceof Error ? e.message : 'Key validation failed.',
      })
    } finally {
      setTesting(false)
    }
  }

  const handleSave = () => {
    const err = validateLocalForm()
    if (err) {
      setStatusMsg({ ok: false, text: err })
      return
    }
    const trimmedModel = modelId.trim()
    const trimmedKey = apiKey.trim()
    const id = makeByokEntryId(providerId, trimmedModel)
    onSaveEntry({
      id,
      provider: providerId,
      modelId: trimmedModel,
      apiKey: trimmedKey,
      baseUrl: activeProvider?.requires_base_url ? baseUrl.trim() : undefined,
      persist: rememberOnDevice,
    })
    setApiKey('')
    setShowKey(false)
    setStatusMsg({
      ok: true,
      text: `Saved ${trimmedModel} (${rememberOnDevice ? 'this device' : 'session only'}) and selected it in AI Model.`,
    })
  }

  return (
    <dialog
      ref={dialogRef}
      aria-label="Private API Keys"
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) {
          onClose()
        }
      }}
      className="guide-dialog fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none border-0 bg-transparent p-0 text-ink"
    >
      <div className="pointer-events-none flex h-full w-full items-center justify-center p-3 sm:p-4">
        <div className="shadow-workbench-modal pointer-events-auto flex max-h-[90dvh] w-full max-w-[min(36rem,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-[6px] border border-hairline bg-panel">
          {/* Header */}
          <div className="flex min-h-12 shrink-0 items-start justify-between gap-2 border-b border-hairline px-4 py-2.5 sm:items-center">
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              <h2 className="text-[13px] font-semibold tracking-tight text-ink">
                API Keys (Private BYOK)
              </h2>
              <span className="shrink-0 whitespace-nowrap rounded-[4px] border border-accent/40 bg-accent/10 px-1.5 py-0.5 font-mono text-[10px] text-accent">
                Zero Server Storage
              </span>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close API Keys"
              className="shrink-0 rounded-[5px] border border-hairline bg-canvas px-2.5 py-1 font-mono text-[11px] text-ink-secondary transition-colors duration-150 hover:border-hairline-strong hover:bg-surface-hover hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink/40"
            >
              Close
            </button>
          </div>

          {/* Scrollable Body */}
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-4 text-xs">
            {/* Plain-English Privacy Banner */}
            <div className="rounded-[5px] border border-accent/40 bg-accent/10 px-3.5 py-2.5 text-[12px] leading-relaxed text-ink">
              Your keys stay only in your browser and are sent directly per request. Never saved on
              our server, never logged, and never shared with anyone.
            </div>

            {/* Consumer Subscription Note */}
            <p className="rounded-[5px] border border-hairline bg-canvas px-3 py-2 text-[11px] leading-relaxed text-ink-secondary">
              Note: Web subscriptions (ChatGPT Plus, Claude Pro, GitHub Copilot) don&apos;t include
              API keys. Use an official developer API key from your provider&apos;s console (or
              OpenRouter for 100+ models with one key).
            </p>

            {/* Add / Manage Provider Key Form */}
            <div className="space-y-3 rounded-[5px] border border-hairline bg-canvas/60 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="byok-provider-select"
                  className="text-[11px] font-medium text-ink"
                >
                  Provider
                </label>
                {activeProvider && (
                  <a
                    href={activeProvider.console_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-mono text-[10px] text-accent hover:underline"
                  >
                    Get official key ↗
                  </a>
                )}
              </div>

              <select
                id="byok-provider-select"
                value={providerId}
                onChange={(e) => handleProviderChange(e.target.value)}
                className="w-full rounded-[5px] border border-hairline bg-elevated px-2.5 py-2 text-[12px] text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink/40"
              >
                {providers.map((p) => (
                  <option key={p.id} value={p.id} className="bg-elevated text-ink">
                    {p.requires_base_url
                      ? `${p.display_name} (Azure AI Foundry / OpenAI-Compatible)`
                      : p.display_name}
                  </option>
                ))}
              </select>

              {/* Model ID */}
              <div className="space-y-1.5">
                <label htmlFor="byok-model-input" className="block text-[11px] font-medium text-ink">
                  Model ID
                </label>
                <input
                  id="byok-model-input"
                  type="text"
                  value={modelId}
                  onChange={(e) => {
                    setModelId(e.target.value)
                    setStatusMsg(null)
                  }}
                  placeholder="Enter any valid model ID for this provider"
                  autoComplete="off"
                  spellCheck={false}
                  className="w-full rounded-[5px] border border-hairline bg-elevated px-2.5 py-2 font-mono text-[12px] text-ink placeholder:text-ink-disabled focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink/40"
                />
                {activeProvider && activeProvider.example_models.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {activeProvider.example_models.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => {
                          setModelId(preset)
                          setStatusMsg(null)
                        }}
                        className={`rounded-[4px] border px-1.5 py-0.5 font-mono text-[10px] transition-colors duration-150 ${
                          modelId === preset
                            ? 'border-accent/60 bg-accent/12 text-accent'
                            : 'border-hairline bg-canvas text-ink-secondary hover:border-hairline-strong hover:text-ink'
                        }`}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Optional Custom Base URL (only for custom_openai_compatible) */}
              {activeProvider?.requires_base_url && (
                <div className="space-y-1">
                  <label
                    htmlFor="byok-base-url-input"
                    className="block text-[11px] font-medium text-ink"
                  >
                    Official Base URL (HTTPS only)
                  </label>
                  <input
                    id="byok-base-url-input"
                    type="url"
                    value={baseUrl}
                    onChange={(e) => {
                      setBaseUrl(e.target.value)
                      setStatusMsg(null)
                    }}
                    placeholder="https://api.cohere.ai/compatibility/v1"
                    autoComplete="off"
                    spellCheck={false}
                    className="w-full rounded-[5px] border border-hairline bg-elevated px-2.5 py-2 font-mono text-[12px] text-ink placeholder:text-ink-disabled focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink/40"
                  />
                  <p className="text-[10px] text-ink-disabled">
                    Public https:// endpoints only. Localhost, private IPs, and metadata addresses
                    are blocked.
                  </p>
                </div>
              )}

              {/* Masked API Key Input */}
              <div className="space-y-1">
                <label htmlFor="byok-key-input" className="block text-[11px] font-medium text-ink">
                  API Key
                </label>
                <div className="flex items-center gap-2">
                  <input
                    id="byok-key-input"
                    type={showKey ? 'text' : 'password'}
                    value={apiKey}
                    onChange={(e) => {
                      setApiKey(e.target.value)
                      setStatusMsg(null)
                    }}
                    placeholder="sk-..."
                    autoComplete="off"
                    spellCheck={false}
                    className="min-w-0 flex-1 rounded-[5px] border border-hairline bg-elevated px-2.5 py-2 font-mono text-[12px] text-ink placeholder:text-ink-disabled focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink/40"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((prev) => !prev)}
                    className="shrink-0 rounded-[5px] border border-hairline bg-canvas px-2.5 py-2 font-mono text-[10px] text-ink-secondary transition-colors duration-150 hover:border-hairline-strong hover:text-ink"
                  >
                    {showKey ? 'Hide' : 'Show'}
                  </button>
                </div>
              </div>

              {/* Storage Control (Safe default: sessionStorage only) */}
              <div className="space-y-1 pt-0.5">
                <div className="text-[11px] text-ink-secondary">
                  Default: <span className="font-medium text-ink">Session only</span> (erased when
                  this tab closes).
                </div>
                <label className="flex cursor-pointer items-start gap-2 text-[11px] text-ink-secondary">
                  <input
                    id="byok-remember-checkbox"
                    type="checkbox"
                    checked={rememberOnDevice}
                    onChange={(e) => setRememberOnDevice(e.target.checked)}
                    className="mt-0.5 h-3.5 w-3.5 rounded-[3px] border border-hairline-strong bg-canvas accent-accent"
                  />
                  <span>
                    <span className="font-medium text-ink">Remember on this device only</span>{' '}
                    <span className="text-ink-disabled">
                      (Do not enable on shared/public computers)
                    </span>
                  </span>
                </label>
              </div>

              {/* Inline Status */}
              {statusMsg && (
                <div
                  role="status"
                  className={`rounded-[4px] border px-2.5 py-1.5 text-[11px] ${
                    statusMsg.ok
                      ? 'border-accent/45 bg-accent/10 text-accent'
                      : 'border-danger/45 bg-danger/10 text-danger'
                  }`}
                >
                  {statusMsg.text}
                </div>
              )}

              {/* Form Actions */}
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => void handleTest()}
                  disabled={testing}
                  className="rounded-[5px] border border-hairline bg-canvas px-3 py-1.5 text-[11px] font-medium text-ink-secondary transition-colors duration-150 hover:border-hairline-strong hover:bg-surface-hover hover:text-ink disabled:opacity-50"
                >
                  {testing ? 'Testing...' : 'Test Key'}
                </button>
                <button
                  type="button"
                  onClick={handleSave}
                  className="rounded-[5px] bg-cta px-3.5 py-1.5 text-[11px] font-semibold text-cta-ink transition-colors duration-150 hover:bg-cta-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/50"
                >
                  Save &amp; Use
                </button>
              </div>
            </div>

            {/* Saved Keys List */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-[11px] font-semibold text-ink">
                  Saved Keys ({entries.length})
                </h3>
                {entries.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      onClearAll()
                      setStatusMsg(null)
                    }}
                    className="rounded-[4px] border border-danger/45 bg-danger/10 px-2 py-0.5 text-[10px] font-medium text-danger transition-colors duration-150 hover:border-danger hover:bg-danger/15"
                  >
                    Clear All Keys
                  </button>
                )}
              </div>

              {entries.length === 0 ? (
                <div className="rounded-[5px] border border-hairline bg-canvas px-3 py-2.5 text-[11px] text-ink-disabled">
                  No private keys added yet. You can still use built-in free models or Offline Demo.
                </div>
              ) : (
                <ul className="divide-y divide-hairline rounded-[5px] border border-hairline bg-canvas">
                  {entries.map((entry) => {
                    const provName =
                      providers.find((p) => p.id === entry.provider)?.display_name ?? entry.provider
                    const isActive = selectedModel === entry.id
                    return (
                      <li
                        key={entry.id}
                        className="flex items-center justify-between gap-3 px-3 py-2"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                                isActive ? 'bg-accent' : 'bg-ink-disabled'
                              }`}
                            />
                            <span className="truncate text-[12px] font-medium text-ink">
                              {entry.modelId}
                            </span>
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-[10px] text-ink-secondary">
                            <span>{provName}</span>
                            <span>{maskApiKey(entry.apiKey)}</span>
                            <span className="rounded-[3px] border border-hairline bg-panel px-1 py-0 text-ink-disabled">
                              {entry.persist ? 'This device' : 'Session'}
                            </span>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => onRemoveEntry(entry.id)}
                          className="shrink-0 rounded-[4px] border border-hairline bg-panel px-2 py-1 text-[10px] font-medium text-ink-secondary transition-colors duration-150 hover:border-danger/50 hover:text-danger"
                        >
                          Remove
                        </button>
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>
          </div>
        </div>
      </div>
    </dialog>
  )
}
