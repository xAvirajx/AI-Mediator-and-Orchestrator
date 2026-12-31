import { useMemo, useState } from 'react'
import { discoverMcpTools } from '../api/sseClient'
import type {
  ConnectorType,
  HandoffPacket,
  McpToolInfo,
} from '../types/contracts'

const CONNECTOR_SESSION_TOKENS_KEY = 'ai_mediator_connector_session_tokens'

const CONNECTOR_META: Record<
  ConnectorType,
  { label: string; endpoint: string; tokenLabel: string; tokenOptional?: boolean; actions: string[] }
> = {
  github_api: {
    label: 'GitHub Official API',
    endpoint: 'https://api.github.com',
    tokenLabel: 'GitHub PAT (optional for public read)',
    tokenOptional: true,
    actions: ['get_repo', 'get_readme', 'create_issue'],
  },
  notion_api: {
    label: 'Notion Official API',
    endpoint: 'https://api.notion.com/v1',
    tokenLabel: 'Notion Integration Token',
    tokenOptional: false,
    actions: ['search', 'get_page', 'get_block_children'],
  },
  custom_mcp: {
    label: 'Custom Remote MCP (Streamable HTTP)',
    endpoint: '',
    tokenLabel: 'Bearer Token (optional)',
    tokenOptional: true,
    actions: ['tools/call'],
  },
}

function readSessionTokens(): Partial<Record<ConnectorType, string>> {
  try {
    const raw = window.sessionStorage.getItem(CONNECTOR_SESSION_TOKENS_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    if (typeof parsed !== 'object' || parsed === null) return {}
    return parsed as Partial<Record<ConnectorType, string>>
  } catch {
    return {}
  }
}

function writeSessionToken(connectorType: ConnectorType, token: string): void {
  try {
    const current = readSessionTokens()
    if (token.trim()) {
      current[connectorType] = token.trim()
    } else {
      delete current[connectorType]
    }
    if (Object.keys(current).length === 0) {
      window.sessionStorage.removeItem(CONNECTOR_SESSION_TOKENS_KEY)
    } else {
      window.sessionStorage.setItem(CONNECTOR_SESSION_TOKENS_KEY, JSON.stringify(current))
    }
  } catch {
    // Ignore restricted sessionStorage contexts.
  }
}

function inferDefaultConnector(handoff: HandoffPacket): ConnectorType {
  const endpoint = (handoff.detected_endpoint ?? '').toLowerCase()
  if (endpoint.startsWith('https://api.github.com')) return 'github_api'
  if (endpoint.startsWith('https://api.notion.com')) return 'notion_api'
  if (handoff.mcp_detected && endpoint.startsWith('https://')) return 'custom_mcp'
  const hint = `${handoff.tool_name} ${handoff.external_url ?? ''}`.toLowerCase()
  if (hint.includes('github')) return 'github_api'
  if (hint.includes('notion')) return 'notion_api'
  return 'custom_mcp'
}

export interface ApproveConnectorSubmission {
  connectorType: ConnectorType
  action: string
  payload: Record<string, unknown>
  token?: string
  url?: string
  forceAccept?: boolean
}

interface HandoffDrawerProps {
  handoff: HandoffPacket
  validating: boolean
  warningMessage: string | null
  replayMode?: boolean
  onClose?: () => void
  onClearWarning?: () => void
  onResume: (content: string, forceAccept: boolean) => Promise<void>
  onApproveConnector?: (params: ApproveConnectorSubmission) => Promise<void>
}

export function HandoffDrawer({
  handoff,
  validating,
  warningMessage,
  replayMode = false,
  onClose,
  onClearWarning,
  onResume,
  onApproveConnector,
}: HandoffDrawerProps) {
  const defaultConnector = useMemo(() => inferDefaultConnector(handoff), [handoff])
  const mcpDetected = Boolean(handoff.mcp_detected)
  const detectedEndpoint = handoff.detected_endpoint?.trim() || ''
  const detectionSummary =
    handoff.detection_summary?.trim() ||
    (mcpDetected
      ? 'Official Remote MCP or API endpoint detected automatically.'
      : 'Checked automatically — no official Remote MCP or API endpoint detected for this site.')
  const [activeOption, setActiveOption] = useState<'manual' | 'official'>(() =>
    mcpDetected ? 'official' : 'manual',
  )
  const [pasteContent, setPasteContent] = useState('')
  const [copied, setCopied] = useState(false)

  // Option A: Official Connector state (token kept in browser tab sessionStorage only)
  const [connectorType, setConnectorType] = useState<ConnectorType>(defaultConnector)
  const [action, setAction] = useState<string>(() => CONNECTOR_META[defaultConnector].actions[0])
  const [connectorTokens, setConnectorTokens] = useState<Partial<Record<ConnectorType, string>>>(
    () => readSessionTokens(),
  )
  const [mcpUrl, setMcpUrl] = useState(() =>
    defaultConnector === 'custom_mcp' && detectedEndpoint ? detectedEndpoint : '',
  )
  const [mcpTools, setMcpTools] = useState<McpToolInfo[]>([])
  const [mcpProtocol, setMcpProtocol] = useState<string | null>(null)
  const [mcpDiscovering, setMcpDiscovering] = useState(false)
  const [connectorError, setConnectorError] = useState<string | null>(null)

  // Scoped payload inputs
  const [ghOwner, setGhOwner] = useState('')
  const [ghRepo, setGhRepo] = useState('')
  const [ghIssueTitle, setGhIssueTitle] = useState('')
  const [ghIssueBody, setGhIssueBody] = useState('')
  const [notionQuery, setNotionQuery] = useState('')
  const [notionId, setNotionId] = useState('')
  const [mcpToolName, setMcpToolName] = useState('')
  const [mcpArgsText, setMcpArgsText] = useState('{}')

  const hasPasteContent = pasteContent.trim().length > 0
  const hasCopyPayload = handoff.copy_ready_verified_prompt.trim().length > 0
  const copyPayloadLabel = handoff.copy_payload_label?.trim() || 'Copy-Ready Instructions'
  const pasteBoxLabel = handoff.what_to_paste_back?.trim() || `Paste Result From ${handoff.tool_name}`
  const pasteBoxPlaceholder =
    handoff.what_to_paste_back?.trim() ||
    'Paste the response, URL, checklist, or JSON you got back...'
  const renderedSteps =
    handoff.action_steps && handoff.action_steps.length > 0
      ? handoff.action_steps
      : handoff.step_instructions
  const currentToken = connectorTokens[connectorType] ?? ''
  const meta = CONNECTOR_META[connectorType]
  const displayEndpoint =
    connectorType === 'custom_mcp' ? mcpUrl.trim() || 'https://your-mcp-server/mcp' : meta.endpoint

  const handleConnectorTypeChange = (nextType: ConnectorType) => {
    setConnectorType(nextType)
    setAction(CONNECTOR_META[nextType].actions[0])
    setConnectorError(null)
    setMcpTools([])
    setMcpProtocol(null)
  }

  const handleTokenChange = (nextValue: string) => {
    setConnectorTokens((prev) => ({ ...prev, [connectorType]: nextValue }))
    writeSessionToken(connectorType, nextValue)
    setConnectorError(null)
  }

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(handoff.copy_ready_verified_prompt)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      setCopied(false)
    }
  }

  const builtPayload = useMemo((): {
    payload: Record<string, unknown> | null
    error: string | null
  } => {
    if (connectorType === 'github_api') {
      const base: Record<string, unknown> = {
        owner: ghOwner.trim(),
        repo: ghRepo.trim(),
      }
      if (action === 'create_issue') {
        base.title = ghIssueTitle.trim()
        if (ghIssueBody.trim()) base.body = ghIssueBody.trim()
      }
      return { payload: base, error: null }
    }
    if (connectorType === 'notion_api') {
      if (action === 'search') {
        return { payload: { query: notionQuery.trim(), page_size: 10 }, error: null }
      }
      if (action === 'get_page') {
        return { payload: { page_id: notionId.trim() }, error: null }
      }
      return { payload: { block_id: notionId.trim() }, error: null }
    }
    try {
      const parsed = JSON.parse(mcpArgsText || '{}') as unknown
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        return { payload: null, error: 'MCP arguments must be a JSON object.' }
      }
      return {
        payload: {
          tool_name: mcpToolName.trim(),
          arguments: parsed as Record<string, unknown>,
        },
        error: null,
      }
    } catch {
      return { payload: null, error: 'Invalid JSON in MCP arguments.' }
    }
  }, [
    action,
    connectorType,
    ghIssueBody,
    ghIssueTitle,
    ghOwner,
    ghRepo,
    mcpArgsText,
    mcpToolName,
    notionId,
    notionQuery,
  ])

  const canSubmitConnector = useMemo(() => {
    if (replayMode || validating || !onApproveConnector || builtPayload.payload === null) {
      return false
    }
    if (connectorType === 'github_api') {
      if (!ghOwner.trim() || !ghRepo.trim()) return false
      if (action === 'create_issue' && (!ghIssueTitle.trim() || !currentToken.trim())) return false
      return true
    }
    if (connectorType === 'notion_api') {
      if (!currentToken.trim()) return false
      if ((action === 'get_page' || action === 'get_block_children') && !notionId.trim()) {
        return false
      }
      return true
    }
    return Boolean(mcpUrl.trim().toLowerCase().startsWith('https://') && mcpToolName.trim())
  }, [
    action,
    builtPayload.payload,
    connectorType,
    currentToken,
    ghIssueTitle,
    ghOwner,
    ghRepo,
    mcpToolName,
    mcpUrl,
    notionId,
    onApproveConnector,
    replayMode,
    validating,
  ])

  const handleDiscoverMcp = async () => {
    if (!mcpUrl.trim()) {
      setConnectorError('Enter an https:// Remote MCP server URL first.')
      return
    }
    setMcpDiscovering(true)
    setConnectorError(null)
    try {
      const res = await discoverMcpTools({
        url: mcpUrl.trim(),
        token: currentToken.trim() || undefined,
      })
      setMcpTools(res.tools)
      setMcpProtocol(res.protocol_version)
      if (res.tools.length > 0 && !mcpToolName.trim()) {
        setMcpToolName(res.tools[0].name)
      }
    } catch (err) {
      setConnectorError(err instanceof Error ? err.message : 'Failed to list MCP tools.')
    } finally {
      setMcpDiscovering(false)
    }
  }

  const handleApproveRun = async () => {
    if (!onApproveConnector || !canSubmitConnector || builtPayload.payload === null) return
    setConnectorError(null)
    await onApproveConnector({
      connectorType,
      action,
      payload: builtPayload.payload,
      token: currentToken.trim() || undefined,
      url: connectorType === 'custom_mcp' ? mcpUrl.trim() : undefined,
      forceAccept: false,
    })
  }

  const handleSwitchOption = (next: 'manual' | 'official') => {
    if (next !== activeOption) {
      setConnectorError(null)
      onClearWarning?.()
      setActiveOption(next)
    }
  }

  return (
    <section
      aria-label="Your Turn: External Tool Step"
      className="flex min-h-0 flex-1 flex-col bg-elevated"
    >
      {/* Compact Sticky Header */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-hairline px-4 py-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="rounded-[4px] border border-warn/55 bg-warn/12 px-1.5 py-0.5 text-[10px] font-semibold text-warn">
            Your Turn: External Tool Step
          </span>
          <span className="truncate font-mono text-[10px] tabular-nums text-ink-secondary">
            {handoff.tool_name} · {handoff.node_id} · guided_handoff
          </span>
          <span className="rounded-[4px] border border-accent/35 bg-accent/10 px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-accent">
            ready score: {Math.round(handoff.prompt_verification_score * 100)}%
          </span>
        </div>

        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 rounded-[4px] border border-hairline bg-canvas px-2 py-0.5 text-[10px] text-ink-secondary transition-colors duration-150 hover:border-hairline-strong hover:bg-surface-hover hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink/40"
          >
            Hide
          </button>
        )}
      </div>

      {/* Two-Option Execution Mode Toggle */}
      <div
        role="tablist"
        aria-label="External step execution options"
        className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-hairline bg-panel px-4 py-1.5"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeOption === 'official'}
          onClick={() => handleSwitchOption('official')}
          className={`inline-flex items-center gap-1.5 rounded-[4px] border px-2.5 py-1 text-[11px] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent/60 ${
            activeOption === 'official'
              ? 'border-accent/55 bg-accent/12 text-accent'
              : 'border-hairline bg-canvas text-ink-secondary hover:border-hairline-strong hover:text-ink'
          }`}
        >
          <span>Option A: Official MCP / API</span>
          {mcpDetected && (
            <span className="h-1.5 w-1.5 rounded-full bg-accent" aria-hidden="true" />
          )}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeOption === 'manual'}
          onClick={() => handleSwitchOption('manual')}
          className={`rounded-[4px] border px-2.5 py-1 text-[11px] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-warn/60 ${
            activeOption === 'manual'
              ? 'border-warn/55 bg-warn/12 text-warn'
              : 'border-hairline bg-canvas text-ink-secondary hover:border-hairline-strong hover:text-ink'
          }`}
        >
          Option B: Guided Manual Steps
        </button>
      </div>

      {activeOption === 'official' ? (
        <>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3">
            {mcpDetected ? (
              <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 rounded-[5px] border border-accent/45 bg-accent/10 px-3 py-1.5 text-[11px] text-ink">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="rounded-[4px] border border-accent/55 bg-accent/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-accent">
                    Official MCP / API Detected
                  </span>
                  <span className="text-ink-secondary">{detectionSummary}</span>
                </span>
                {detectedEndpoint && (
                  <span className="font-mono text-[10px] text-accent">{detectedEndpoint}</span>
                )}
              </div>
            ) : (
              <div className="mb-2.5 rounded-[5px] border border-warn/45 bg-warn/10 px-3 py-1.5 text-[11px] text-ink-secondary">
                <strong className="text-warn">Manual Steps Recommended:</strong> {detectionSummary}{' '}
                You can still connect manually below if you have a custom Remote MCP or API URL.
              </div>
            )}

            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 rounded-[5px] border border-accent/35 bg-accent/8 px-3 py-1.5 text-[11px] text-ink">
              <span>
                <strong className="text-accent">Privacy Guarantee:</strong> Token stays in your
                browser tab only; never saved on server, never logged, never stored in SQLite.
              </span>
              {replayMode && (
                <span className="rounded-[4px] border border-warn/55 bg-warn/12 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-warn">
                  OFFLINE DEMO — Switch to Live AI
                </span>
              )}
            </div>

            <div className="grid gap-3 md:grid-cols-2">
              <div className="space-y-2">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="connector-type-select"
                      className="mb-1 block text-[10px] font-medium text-ink-secondary"
                    >
                      Official Service
                    </label>
                    <select
                      id="connector-type-select"
                      value={connectorType}
                      onChange={(e) => handleConnectorTypeChange(e.target.value as ConnectorType)}
                      className="w-full rounded-[5px] border border-hairline bg-canvas px-2 py-1.5 text-xs text-ink focus:border-accent/60 focus-visible:outline-none"
                    >
                      <option value="github_api">GitHub API</option>
                      <option value="notion_api">Notion API</option>
                      <option value="custom_mcp">Custom Remote MCP</option>
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="connector-action-select"
                      className="mb-1 block text-[10px] font-medium text-ink-secondary"
                    >
                      Approved Action
                    </label>
                    <select
                      id="connector-action-select"
                      value={action}
                      onChange={(e) => setAction(e.target.value)}
                      className="w-full rounded-[5px] border border-hairline bg-canvas px-2 py-1.5 font-mono text-xs text-ink focus:border-accent/60 focus-visible:outline-none"
                    >
                      {meta.actions.map((act) => (
                        <option key={act} value={act}>
                          {act}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {connectorType === 'custom_mcp' && (
                  <div>
                    <label
                      htmlFor="connector-mcp-url"
                      className="mb-1 block text-[10px] font-medium text-ink-secondary"
                    >
                      Remote MCP Endpoint (HTTPS only · Streamable HTTP)
                    </label>
                    <div className="flex gap-1.5">
                      <input
                        id="connector-mcp-url"
                        type="url"
                        value={mcpUrl}
                        onChange={(e) => {
                          setMcpUrl(e.target.value)
                          setConnectorError(null)
                        }}
                        placeholder="https://mcp.example.com/mcp"
                        className="min-w-0 flex-1 rounded-[5px] border border-hairline bg-canvas px-2.5 py-1.5 font-mono text-xs text-ink placeholder:text-ink-disabled focus:border-accent/60 focus-visible:outline-none"
                      />
                      <button
                        type="button"
                        disabled={replayMode || mcpDiscovering || !mcpUrl.trim()}
                        onClick={() => void handleDiscoverMcp()}
                        className="shrink-0 rounded-[5px] border border-hairline-strong bg-canvas px-2.5 py-1.5 text-[11px] font-medium text-ink transition-colors duration-150 hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        {mcpDiscovering ? 'Listing...' : 'List MCP Tools'}
                      </button>
                    </div>
                  </div>
                )}

                <div>
                  <label
                    htmlFor="connector-token-input"
                    className="mb-1 flex items-center justify-between text-[10px] font-medium text-ink-secondary"
                  >
                    <span>{meta.tokenLabel}</span>
                    {currentToken && (
                      <button
                        type="button"
                        onClick={() => handleTokenChange('')}
                        className="text-[10px] text-ink-disabled hover:text-ink"
                      >
                        Clear token
                      </button>
                    )}
                  </label>
                  <input
                    id="connector-token-input"
                    type="password"
                    autoComplete="off"
                    value={currentToken}
                    onChange={(e) => handleTokenChange(e.target.value)}
                    placeholder="Stored in sessionStorage for this tab only"
                    className="w-full rounded-[5px] border border-hairline bg-canvas px-2.5 py-1.5 font-mono text-xs text-ink placeholder:text-ink-disabled focus:border-accent/60 focus-visible:outline-none"
                  />
                </div>

                {connectorType === 'github_api' && (
                  <div className="space-y-1.5">
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <input
                        type="text"
                        value={ghOwner}
                        onChange={(e) => setGhOwner(e.target.value)}
                        placeholder="owner (e.g. pydantic)"
                        aria-label="GitHub owner"
                        className="rounded-[5px] border border-hairline bg-canvas px-2 py-1 font-mono text-xs text-ink placeholder:text-ink-disabled focus:border-accent/60 focus-visible:outline-none"
                      />
                      <input
                        type="text"
                        value={ghRepo}
                        onChange={(e) => setGhRepo(e.target.value)}
                        placeholder="repo (e.g. pydantic-ai)"
                        aria-label="GitHub repository"
                        className="rounded-[5px] border border-hairline bg-canvas px-2 py-1 font-mono text-xs text-ink placeholder:text-ink-disabled focus:border-accent/60 focus-visible:outline-none"
                      />
                    </div>
                    {action === 'create_issue' && (
                      <>
                        <input
                          type="text"
                          value={ghIssueTitle}
                          onChange={(e) => setGhIssueTitle(e.target.value)}
                          placeholder="Issue title"
                          aria-label="GitHub issue title"
                          className="w-full rounded-[5px] border border-hairline bg-canvas px-2 py-1 text-xs text-ink placeholder:text-ink-disabled focus:border-accent/60 focus-visible:outline-none"
                        />
                        <textarea
                          rows={2}
                          value={ghIssueBody}
                          onChange={(e) => setGhIssueBody(e.target.value)}
                          placeholder="Optional issue body"
                          aria-label="GitHub issue body"
                          className="w-full resize-none rounded-[5px] border border-hairline bg-canvas px-2 py-1 text-xs text-ink placeholder:text-ink-disabled focus:border-accent/60 focus-visible:outline-none"
                        />
                      </>
                    )}
                  </div>
                )}

                {connectorType === 'notion_api' && (
                  <div>
                    {action === 'search' ? (
                      <input
                        type="text"
                        value={notionQuery}
                        onChange={(e) => setNotionQuery(e.target.value)}
                        placeholder="Search query (optional)"
                        aria-label="Notion search query"
                        className="w-full rounded-[5px] border border-hairline bg-canvas px-2.5 py-1.5 text-xs text-ink placeholder:text-ink-disabled focus:border-accent/60 focus-visible:outline-none"
                      />
                    ) : (
                      <input
                        type="text"
                        value={notionId}
                        onChange={(e) => setNotionId(e.target.value)}
                        placeholder={action === 'get_page' ? 'Notion page_id' : 'Notion block_id'}
                        aria-label="Notion target ID"
                        className="w-full rounded-[5px] border border-hairline bg-canvas px-2.5 py-1.5 font-mono text-xs text-ink placeholder:text-ink-disabled focus:border-accent/60 focus-visible:outline-none"
                      />
                    )}
                  </div>
                )}

                {connectorType === 'custom_mcp' && (
                  <div className="space-y-1.5">
                    <input
                      type="text"
                      value={mcpToolName}
                      onChange={(e) => setMcpToolName(e.target.value)}
                      placeholder="Tool name (click a discovered tool or type)"
                      aria-label="MCP tool name"
                      className="w-full rounded-[5px] border border-hairline bg-canvas px-2.5 py-1.5 font-mono text-xs text-ink placeholder:text-ink-disabled focus:border-accent/60 focus-visible:outline-none"
                    />
                    <textarea
                      rows={2}
                      value={mcpArgsText}
                      onChange={(e) => setMcpArgsText(e.target.value)}
                      placeholder='{"query": "example"}'
                      aria-label="MCP tool arguments JSON"
                      className="w-full resize-y rounded-[5px] border border-hairline bg-canvas px-2.5 py-1 font-mono text-[11px] text-ink placeholder:text-ink-disabled focus:border-accent/60 focus-visible:outline-none"
                    />
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <div className="rounded-[5px] border border-hairline bg-canvas p-2.5">
                  <div className="mb-1 flex items-center justify-between text-[10px] font-medium text-ink-secondary">
                    <span>Exact Request Preview (Review Before Approving)</span>
                    <span className="font-mono text-accent">HTTPS · 20s max</span>
                  </div>
                  <div className="truncate font-mono text-[10px] text-ink">
                    {displayEndpoint} · {action}
                  </div>
                  <pre className="mt-1.5 max-h-24 overflow-auto whitespace-pre-wrap break-words rounded-[4px] border border-hairline bg-panel p-2 font-mono text-[10px] text-ink-secondary">
                    {builtPayload.payload
                      ? JSON.stringify(builtPayload.payload, null, 2)
                      : builtPayload.error}
                  </pre>
                </div>

                {connectorType === 'custom_mcp' && mcpTools.length > 0 && (
                  <div className="rounded-[5px] border border-hairline bg-canvas p-2">
                    <div className="mb-1 flex items-center justify-between font-mono text-[10px] text-ink-secondary">
                      <span>Discovered MCP Tools ({mcpTools.length})</span>
                      <span>
                        {mcpProtocol ?? 'MCP'} · include_instructions=false
                      </span>
                    </div>
                    <div className="max-h-24 space-y-1 overflow-y-auto">
                      {mcpTools.map((tool) => (
                        <button
                          key={tool.name}
                          type="button"
                          onClick={() => {
                            setMcpToolName(tool.name)
                            const props = (tool.input_schema as { properties?: Record<string, unknown> })
                              .properties
                            if (props && typeof props === 'object') {
                              const starter: Record<string, string> = {}
                              for (const key of Object.keys(props).slice(0, 5)) {
                                starter[key] = ''
                              }
                              setMcpArgsText(JSON.stringify(starter, null, 2))
                            }
                          }}
                          className="w-full rounded-[4px] border border-hairline bg-panel px-2 py-1 text-left transition-colors duration-150 hover:border-accent/55 hover:bg-surface-hover"
                        >
                          <div className="font-mono text-[10px] font-semibold text-accent">
                            {tool.name}
                          </div>
                          {tool.description && (
                            <div className="line-clamp-1 text-[10px] text-ink-secondary">
                              {tool.description}
                            </div>
                          )}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {(connectorError || builtPayload.error || warningMessage) && (
                  <div
                    role="alert"
                    className="rounded-[5px] border border-warn/55 bg-warn/10 p-2 text-[11px] text-ink"
                  >
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-warn">
                      Check Needed
                    </div>
                    <p className="mt-0.5 leading-snug">
                      {connectorError ?? builtPayload.error ?? warningMessage}
                    </p>
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-hairline bg-panel px-4 py-2">
            <button
              type="button"
              onClick={() => handleSwitchOption('manual')}
              className="rounded-[5px] border border-hairline-strong bg-canvas px-3 py-1.5 text-xs font-medium text-ink-secondary transition-colors duration-150 hover:bg-surface-hover hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink/40"
            >
              Cancel / Switch to Manual
            </button>
            <button
              type="button"
              disabled={!canSubmitConnector}
              onClick={() => void handleApproveRun()}
              className="inline-flex items-center gap-1.5 rounded-[5px] bg-accent px-3.5 py-1.5 text-xs font-semibold text-cta-ink transition-colors duration-150 hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <span>{validating ? 'Running & Verifying...' : 'Approve & Run Officially'}</span>
            </button>
          </div>
        </>
      ) : (
        <>
          {/* Scrollable 2-Column Body with AI-written tool-specific steps */}
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3">
            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-2.5">
                {handoff.external_url && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-[5px] border border-hairline bg-canvas px-2.5 py-1.5 text-[11px]">
                    <span className="font-medium text-ink">Open {handoff.tool_name}</span>
                    <a
                      href={handoff.external_url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex min-w-0 items-center gap-1 break-all font-mono text-[11px] text-accent hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent/60"
                    >
                      <span className="truncate">{handoff.external_url}</span>
                      <span aria-hidden="true">↗</span>
                    </a>
                  </div>
                )}

                <ol className="space-y-1.5 text-[11px] leading-snug text-ink-secondary">
                  {renderedSteps.map((stepText, idx) => (
                    <li key={`${idx}-${stepText.slice(0, 16)}`} className="flex items-start gap-2">
                      <span className="mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-warn/45 bg-warn/12 font-mono text-[9px] font-semibold text-warn">
                        {idx + 1}
                      </span>
                      <span className="min-w-0 text-ink">{stepText}</span>
                    </li>
                  ))}
                </ol>

                {hasCopyPayload && (
                  <div>
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <span className="text-[11px] font-medium text-ink">
                        {copyPayloadLabel}
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleCopy()}
                        className="rounded-[4px] border border-hairline-strong bg-canvas px-2 py-0.5 text-[10px] font-medium text-ink transition-colors duration-150 hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink/40"
                      >
                        {copied ? 'Copied!' : 'Copy'}
                      </button>
                    </div>
                    <pre className="max-h-24 overflow-auto whitespace-pre-wrap break-words rounded-[5px] border border-hairline bg-canvas p-2 font-mono text-[11px] leading-relaxed text-ink">
                      {handoff.copy_ready_verified_prompt}
                    </pre>
                  </div>
                )}
              </div>

              <div className="flex flex-col gap-2">
                <div className="flex flex-1 flex-col">
                  <label
                    htmlFor="handoff-paste-textarea"
                    className="mb-1 flex items-center justify-between gap-2 text-[11px] font-medium text-ink"
                  >
                    <span className="min-w-0 truncate">{pasteBoxLabel}</span>
                    <span className="shrink-0 font-mono text-[10px] font-normal text-ink-disabled">
                      {handoff.expected_return_format}
                    </span>
                  </label>
                  <textarea
                    id="handoff-paste-textarea"
                    value={pasteContent}
                    onChange={(e) => setPasteContent(e.target.value)}
                    rows={5}
                    placeholder={pasteBoxPlaceholder}
                    className="min-h-[116px] w-full flex-1 resize-y rounded-[5px] border border-hairline bg-canvas p-2.5 font-mono text-xs leading-relaxed text-ink placeholder:text-ink-disabled transition-colors duration-150 focus:border-ink/50 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink/30"
                  />
                </div>

                {warningMessage && (
                  <div
                    role="alert"
                    className="rounded-[5px] border border-warn/55 bg-warn/10 p-2 text-xs text-ink"
                  >
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-warn">
                      Heads Up — Check Needed
                    </div>
                    <p className="mt-0.5 leading-snug">{warningMessage}</p>
                    {hasPasteContent && (
                      <button
                        type="button"
                        disabled={validating}
                        onClick={() => void onResume(pasteContent, true)}
                        className="mt-1.5 rounded-[4px] border border-warn/65 bg-warn/15 px-2.5 py-1 text-[11px] font-medium text-warn transition-colors duration-150 hover:bg-warn/25 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-warn/60 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        Accept As-Is &amp; Continue
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Pinned Action Footer */}
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-hairline bg-panel px-4 py-2">
            <span className="min-w-0 truncate font-mono text-[10px] tabular-nums text-ink-disabled">
              saved safely · ?run_id= · {handoff.interrupt_id}
            </span>
            <button
              type="button"
              disabled={validating}
              onClick={() => void onResume(pasteContent, false)}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-[5px] bg-cta px-3.5 py-1.5 text-xs font-semibold text-cta-ink transition-colors duration-150 hover:bg-cta-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/50 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <span>{validating ? 'Checking...' : 'Check & Continue'}</span>
              <svg
                aria-hidden="true"
                viewBox="0 0 16 16"
                fill="currentColor"
                className="h-3 w-3 translate-x-[1px]"
              >
                <path d="M4 2.75a.75.75 0 0 1 1.14-.64l8 5.25a.75.75 0 0 1 0 1.28l-8 5.25A.75.75 0 0 1 4 13.25V2.75Z" />
              </svg>
            </button>
          </div>
        </>
      )}
    </section>
  )
}
