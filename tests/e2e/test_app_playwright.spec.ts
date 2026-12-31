import { expect, test } from '../../frontend/node_modules/@playwright/test'

const BASE_URL = process.env.E2E_BASE_URL || 'http://localhost:5173'
const BLOCKED_EXTERNAL_DOMAINS = [
  'generativelanguage.googleapis.com',
  'api.groq.com',
  'openrouter.ai',
  'integrate.api.nvidia.com',
  'api.exa.ai',
  'api.tavily.com',
]

test.describe('E2E — Plain-English Full-Viewport Workbench, Interactive Tutorial & Replay Presets', () => {
  test.beforeEach(async ({ page }) => {
    await page.route('**/*', (route) => {
      const url = route.request().url()
      if (BLOCKED_EXTERNAL_DOMAINS.some((domain) => url.includes(domain))) {
        return route.abort('blockedbyclient')
      }
      return route.continue()
    })
  })

  test('First-visit Welcome modal auto-prompts Start Tutorial vs Skip for Now and persists across reload', async ({
    browser,
  }) => {
    // 1. Fresh context — Skip for Now persists ai_mediator_tutorial_seen = "1"
    const skipContext = await browser.newContext()
    const skipPage = await skipContext.newPage()
    const consoleErrors: string[] = []
    skipPage.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text())
    })
    skipPage.on('pageerror', (err) => consoleErrors.push(err.message))

    await skipPage.goto(BASE_URL, { waitUntil: 'networkidle' })
    const welcomeDialog = skipPage.getByRole('dialog', { name: /Welcome to AI Mediator/i })
    await expect(welcomeDialog).toBeVisible()
    await expect(welcomeDialog.getByRole('button', { name: /Start Tutorial \(30s\)/i })).toBeVisible()
    await expect(welcomeDialog.getByRole('button', { name: /Skip for Now/i })).toBeVisible()
    await expect(welcomeDialog).toContainText(/Tutorial button in the top bar/i)

    await welcomeDialog.getByRole('button', { name: /Skip for Now/i }).click()
    await expect(welcomeDialog).toBeHidden()
    const storedFlag = await skipPage.evaluate(() => localStorage.getItem('ai_mediator_tutorial_seen'))
    expect(storedFlag).toBe('1')

    await skipPage.reload({ waitUntil: 'networkidle' })
    await expect(welcomeDialog).toBeHidden()
    await skipContext.close()

    // 2. Fresh context — Start Tutorial (30s) launches Step 1 of 5
    const tourContext = await browser.newContext()
    const tourPage = await tourContext.newPage()
    tourPage.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text())
    })
    tourPage.on('pageerror', (err) => consoleErrors.push(err.message))

    await tourPage.goto(BASE_URL, { waitUntil: 'networkidle' })
    const tourWelcome = tourPage.getByRole('dialog', { name: /Welcome to AI Mediator/i })
    await expect(tourWelcome).toBeVisible()
    await tourWelcome.getByRole('button', { name: /Start Tutorial \(30s\)/i }).click()
    await expect(tourWelcome).toBeHidden()

    const tourDialog = tourPage.getByRole('dialog', { name: /Interactive tutorial/i })
    await expect(tourDialog).toBeVisible()
    await expect(tourDialog).toContainText('Step 1 of 5')
    await tourDialog.getByRole('button', { name: /^Skip$/i }).click()
    await expect(tourDialog).toBeHidden()
    const tourStoredFlag = await tourPage.evaluate(() =>
      localStorage.getItem('ai_mediator_tutorial_seen'),
    )
    expect(tourStoredFlag).toBe('1')
    await tourContext.close()

    expect(consoleErrors).toEqual([])
  })

  test('Normal Use landing, Offline Demo default OFF, full AI Model list, split-pane geometry, and self-hosted fonts', async ({
    page,
  }) => {
    const consoleErrors: string[] = []
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text())
      }
    })
    page.on('pageerror', (err) => {
      consoleErrors.push(err.message)
    })

    await page.addInitScript(() => {
      localStorage.setItem('ai_mediator_tutorial_seen', '1')
    })
    await page.goto(BASE_URL, { waitUntil: 'networkidle' })
    const viewport = page.viewportSize()!

    // Mode 1 (Single Answer) lands completely empty with plain-English header
    await expect(page.getByText('Ask Anything — Auto-Checked & Fixed')).toBeVisible()
    const mode1Input = page.locator('#mode1-prompt-input')
    await expect(mode1Input).toBeVisible()
    await expect(mode1Input).toHaveValue('')
    await expect(page.getByText('Demo Presets')).toHaveCount(0)

    // Welcome modal should not appear when tutorial is already marked seen
    await expect(page.getByRole('dialog', { name: /Welcome to AI Mediator/i })).toHaveCount(0)

    // Offline Demo defaults to OFF on fresh Normal Use load
    const replayToggle = page.getByRole('switch', { name: /Offline Demo/i })
    await expect(replayToggle).toBeVisible()
    await expect(replayToggle).toHaveAttribute('aria-checked', 'false')

    // Full-viewport edge-to-edge TopBar (within 2px of viewport width)
    const headerBox = await page.locator('header').first().boundingBox()
    expect(headerBox).not.toBeNull()
    expect(Math.abs(headerBox!.width - viewport.width)).toBeLessThanOrEqual(2)
    expect(headerBox!.x).toBeLessThanOrEqual(2)

    // Main split-pane fills full viewport width & remaining height with no outer scrollbar
    const mode1MainBox = await page.locator('main').first().boundingBox()
    expect(mode1MainBox).not.toBeNull()
    expect(Math.abs(mode1MainBox!.width - viewport.width)).toBeLessThanOrEqual(2)
    expect(mode1MainBox!.height).toBeGreaterThanOrEqual(viewport.height - headerBox!.height - 4)

    const outerOverflow1 = await page.evaluate(() => ({
      horizontal: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      vertical: document.documentElement.scrollHeight > document.documentElement.clientHeight + 1,
    }))
    expect(outerOverflow1.horizontal).toBe(false)
    expect(outerOverflow1.vertical).toBe(false)

    // Primary button is completely inside the viewport without scrolling
    const runBtnBox = await page.getByRole('button', { name: /Get Verified Answer/i }).boundingBox()
    expect(runBtnBox).not.toBeNull()
    expect(runBtnBox!.y + runBtnBox!.height).toBeLessThanOrEqual(viewport.height + 1)

    // 4 slim pipeline stages present with plain-English names
    const trace = page.locator('[data-tour="pipeline-trace"]')
    await expect(trace.getByText('Understand Your Goal')).toBeVisible()
    await expect(trace.getByText('Write First Draft')).toBeVisible()
    await expect(trace.getByText('Double-Check & Fix')).toBeVisible()
    await expect(trace.getByText('Save Only Better Edits')).toBeVisible()

    // AI Model selector shows ALL backend models (> 1) with clean human-readable names
    await expect(page.getByText('AI Model', { exact: true })).toBeVisible()
    const modelSelect = page.locator('#executor-model-select')
    await expect(modelSelect).toBeVisible()

    const backendModelsCount = await page.evaluate(async () => {
      const res = await fetch('/api/v1/models?refresh=false')
      const data = (await res.json()) as { models: unknown[] }
      return data.models.length
    })
    expect(backendModelsCount).toBeGreaterThan(1)
    await expect(modelSelect.locator('option')).toHaveCount(backendModelsCount)

    const selectedOptionText = await modelSelect.evaluate((el) => {
      const sel = el as HTMLSelectElement
      return sel.options[sel.selectedIndex]?.text ?? ''
    })
    expect(selectedOptionText).not.toContain('●')
    expect(selectedOptionText).not.toContain('•')
    expect(selectedOptionText).toMatch(/Gemini 3\.5 Flash Lite|Google|Qwen|Nemotron|GPT-OSS/i)

    const textFits = await modelSelect.evaluate((el) => {
      const sel = el as HTMLSelectElement
      const text = sel.options[sel.selectedIndex]?.text ?? ''
      const style = window.getComputedStyle(sel)
      const canvas = document.createElement('canvas')
      const ctx = canvas.getContext('2d')!
      ctx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
      const textWidth = ctx.measureText(text).width
      const padLeft = parseFloat(style.paddingLeft) || 0
      const padRight = parseFloat(style.paddingRight) || 0
      return sel.getBoundingClientRect().width >= textWidth + padLeft + padRight - 2
    })
    expect(textFits).toBe(true)

    // Mode 2 (Multi-Step Plan) also lands completely empty, full-viewport edge-to-edge
    await page.getByRole('tab', { name: /Multi-Step Plan/i }).click()
    await expect(page.getByText('Plan a Multi-Tool Task')).toBeVisible()
    const mode2Input = page.locator('#mode2-goal-input')
    await expect(mode2Input).toBeVisible()
    await expect(mode2Input).toHaveValue('')
    await expect(page.getByRole('button', { name: /Build Step-by-Step Plan/i })).toBeVisible()
    await expect(page.getByRole('button', { name: /Load MVP Stack Preset/i })).toHaveCount(0)

    const mode2MainBox = await page.locator('main').first().boundingBox()
    expect(mode2MainBox).not.toBeNull()
    expect(Math.abs(mode2MainBox!.width - viewport.width)).toBeLessThanOrEqual(2)
    expect(mode2MainBox!.height).toBeGreaterThanOrEqual(viewport.height - headerBox!.height - 4)

    const outerOverflow2 = await page.evaluate(() => ({
      horizontal: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      vertical: document.documentElement.scrollHeight > document.documentElement.clientHeight + 1,
    }))
    expect(outerOverflow2.horizontal).toBe(false)
    expect(outerOverflow2.vertical).toBe(false)

    // Manually leaving Offline Demo ON and submitting a custom prompt shows inline Live AI notice (no stale fixture)
    await replayToggle.click()
    await expect(replayToggle).toHaveAttribute('aria-checked', 'true')
    await mode2Input.fill('Create a Cricket game with youtubers as players and it runs on web')
    await page.getByRole('button', { name: /Build Step-by-Step Plan/i }).click()
    await expect(page.getByRole('button', { name: /Run with Live AI/i })).toBeVisible()
    await expect(page.locator('.react-flow__node')).toHaveCount(0)

    // Verify self-hosted fonts are loaded cleanly with 0 console errors
    const fontStatus = await page.evaluate(async () => {
      await document.fonts.ready
      return [...document.fonts]
        .filter((f) => f.status === 'loaded')
        .map((f) => f.family.replace(/['"]/g, ''))
    })
    expect(fontStatus).toContain('Inter')
    expect(fontStatus).toContain('JetBrains Mono')

    expect(consoleErrors).toEqual([])
  })

  test('Interactive 5-step Tutorial walkthrough, Escape/Skip exit, and 3-tab Guide & Glossary drawer', async ({
    page,
  }) => {
    const consoleErrors: string[] = []
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text())
      }
    })
    page.on('pageerror', (err) => {
      consoleErrors.push(err.message)
    })

    await page.addInitScript(() => {
      localStorage.setItem('ai_mediator_tutorial_seen', '1')
    })
    await page.goto(BASE_URL, { waitUntil: 'networkidle' })

    // Open Tutorial from TopBar
    const tutorialBtn = page.getByRole('button', { name: /^Tutorial$/i })
    await tutorialBtn.click()
    const tourDialog = page.getByRole('dialog', { name: /Interactive tutorial/i })
    await expect(tourDialog).toBeVisible()

    // Step 1 -> Step 5 walkthrough
    await expect(tourDialog).toContainText('Step 1 of 5')
    await expect(tourDialog).toContainText(/Welcome — Why Use This\?/i)

    await tourDialog.getByRole('button', { name: /^Next$/i }).click()
    await expect(tourDialog).toContainText('Step 2 of 5')
    await expect(tourDialog).toContainText(/Pick Your Mode/i)

    await tourDialog.getByRole('button', { name: /^Next$/i }).click()
    await expect(tourDialog).toContainText('Step 3 of 5')
    await expect(tourDialog).toContainText(/Type Your Prompt Here/i)

    await tourDialog.getByRole('button', { name: /^Next$/i }).click()
    await expect(tourDialog).toContainText('Step 4 of 5')
    await expect(tourDialog).toContainText(/Watch the Self-Check/i)

    await tourDialog.getByRole('button', { name: /^Next$/i }).click()
    await expect(tourDialog).toContainText('Step 5 of 5')
    await expect(tourDialog).toContainText(/Try Instant Demos Anytime/i)
    await expect(tourDialog.getByRole('button', { name: /Try a Demo Now/i })).toBeVisible()
    await expect(tourDialog.getByRole('button', { name: /Start Using App/i })).toBeVisible()

    // Open 3-tab Guide & Glossary drawer from inside Tutorial
    await tourDialog.getByRole('button', { name: /Guide & Glossary/i }).click()
    const guideDialog = page.getByRole('dialog', { name: /Guide & Glossary/i })
    await expect(guideDialog).toBeVisible()
    await expect(tourDialog).toBeHidden()

    const howTab = guideDialog.getByRole('tab', { name: 'How It Works' })
    const rulesTab = guideDialog.getByRole('tab', { name: "Do's & Don'ts" })
    const glossaryTab = guideDialog.getByRole('tab', { name: 'Plain-English Glossary' })
    await expect(howTab).toBeVisible()
    await expect(rulesTab).toBeVisible()
    await expect(glossaryTab).toBeVisible()

    await rulesTab.click()
    await expect(rulesTab).toHaveAttribute('aria-selected', 'true')
    await glossaryTab.click()
    await expect(glossaryTab).toHaveAttribute('aria-selected', 'true')
    await expect(guideDialog).toContainText(/IntentSpec/i)
    await expect(guideDialog).toContainText(/guided_handoff/i)

    // Escape closes Guide
    await page.keyboard.press('Escape')
    await expect(guideDialog).toBeHidden()

    // Reopen Tutorial and verify Escape closes it cleanly
    await tutorialBtn.click()
    await expect(tourDialog).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(tourDialog).toBeHidden()

    // Reopen Tutorial and verify Skip closes it cleanly
    await tutorialBtn.click()
    await expect(tourDialog).toBeVisible()
    await tourDialog.getByRole('button', { name: /^Skip$/i }).click()
    await expect(tourDialog).toBeHidden()

    // Judge Demo opens and closes on Escape
    const demoBtn = page.locator('header').getByRole('button', { name: /^Judge Demo$/i })
    await demoBtn.click()
    const demoPopover = page.getByRole('dialog', { name: /Judge demo replay presets/i })
    await expect(demoPopover).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(demoPopover).toBeHidden()

    expect(consoleErrors).toEqual([])
  })

  test('Flow A (Single Answer): Preset 1 Monty Self-Fix renders telemetry strip, single REPLAY badge, See What Was Fixed diff, and Exit Demo reset', async ({
    page,
  }) => {
    const consoleErrors: string[] = []
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text())
      }
    })
    page.on('pageerror', (err) => {
      consoleErrors.push(err.message)
    })

    await page.addInitScript(() => {
      localStorage.setItem('ai_mediator_tutorial_seen', '1')
    })
    await page.goto(BASE_URL, { waitUntil: 'networkidle' })

    // Offline Demo starts OFF; clicking Judge Demo -> Run Demo enables it explicitly
    const replayToggle = page.getByRole('switch', { name: /Offline Demo/i })
    await expect(replayToggle).toHaveAttribute('aria-checked', 'false')

    await page.locator('header').getByRole('button', { name: /^Judge Demo$/i }).click()
    await page.getByRole('button', { name: /Run Demo — Preset 1:\s*Monty Self-Fix/i }).click()
    await expect(replayToggle).toHaveAttribute('aria-checked', 'true')

    // Wait for completion and telemetry strip
    const telemetryStrip = page.getByTestId('telemetry-strip')
    await expect(telemetryStrip).toBeVisible({ timeout: 15000 })
    await expect(telemetryStrip).toContainText(/REPLAY/i)
    await expect(telemetryStrip).toContainText(/ms/i)
    await expect(telemetryStrip).toContainText(/caught/i)

    // Ensure no duplicate REPLAY pill spam in active workspace main area
    const mainReplayBadges = page.locator('main').getByText(/^REPLAY( MODE)?$|^served_from_replay$/i)
    await expect(mainReplayBadges).toHaveCount(1)

    // Ensure See What Was Fixed (Diff View) is visible and shows additions/deletions
    const diffSection = page.getByRole('region', { name: /See What Was Fixed/i })
    await expect(diffSection).toBeVisible({ timeout: 10000 })
    const diffToggle = diffSection.getByRole('button', { name: /See What Was Fixed/i })
    if ((await diffToggle.getAttribute('aria-expanded')) !== 'true') {
      await diffToggle.click()
    }

    await expect(diffSection).toContainText('+ ')
    await expect(diffSection).toContainText('- ')

    // Assert Technical Details tab exists
    await expect(page.getByRole('tab', { name: /Technical Details/i })).toBeVisible()

    // Assert Save as Demo (Record to Replay) button is present
    await expect(page.getByRole('button', { name: /Save as Demo/i })).toBeVisible()

    // Exit Demo / New Prompt returns cleanly to blank Normal Use with Offline Demo OFF
    await page.getByRole('button', { name: /Exit Demo \/ New Prompt/i }).click()
    await expect(page.locator('#mode1-prompt-input')).toHaveValue('')
    await expect(telemetryStrip).toHaveCount(0)
    await expect(replayToggle).toHaveAttribute('aria-checked', 'false')

    expect(consoleErrors).toEqual([])
  })

  test('Flow A2 (Single Answer): Running Preset 2 after Preset 1 transitions cleanly to Cross-Family Rollback', async ({
    page,
  }) => {
    const consoleErrors: string[] = []
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text())
      }
    })
    page.on('pageerror', (err) => {
      consoleErrors.push(err.message)
    })

    await page.addInitScript(() => {
      localStorage.setItem('ai_mediator_tutorial_seen', '1')
    })
    await page.goto(BASE_URL, { waitUntil: 'networkidle' })

    // Run Preset 1 first
    await page.locator('header').getByRole('button', { name: /^Judge Demo$/i }).click()
    await page.getByRole('button', { name: /Run Demo — Preset 1:\s*Monty Self-Fix/i }).click()

    const telemetryStrip = page.getByTestId('telemetry-strip')
    await expect(telemetryStrip).toBeVisible({ timeout: 15000 })
    await expect(telemetryStrip).toContainText(/caught:\s*3/i)

    // Toggle "See What Was Fixed" closed and open again (matches autoplay flow)
    const diffSection = page.getByRole('region', { name: /See What Was Fixed/i })
    await expect(diffSection).toBeVisible({ timeout: 10000 })
    const diffToggle = diffSection.getByRole('button', { name: /See What Was Fixed/i })
    await diffToggle.click()
    await diffToggle.click()

    // Now run Preset 2 from Judge Demo popover without exiting demo first
    await page.locator('header').getByRole('button', { name: /^Judge Demo$/i }).click()
    const popover = page.getByRole('dialog', { name: /Judge demo replay presets/i })
    await expect(popover).toBeVisible()
    await popover.getByRole('button', { name: /Run Demo — Preset 2:\s*Cross-Family Rollback/i }).click()
    await expect(popover).toBeHidden()

    // Verify Preset 2 actually replaced Preset 1
    await expect(page.locator('#mode1-prompt-input')).toHaveValue(
      /strict JSON incident triage summary/i,
    )
    await expect(telemetryStrip).toContainText(/ROLLBACK/i, { timeout: 15000 })
    await expect(telemetryStrip).toContainText(/glm/i)
    await expect(telemetryStrip).toContainText(/caught:\s*1/i)

    // Ensure running Preset 1 again after Preset 2 also works
    await page.locator('header').getByRole('button', { name: /^Judge Demo$/i }).click()
    await page.getByRole('button', { name: /Run Demo — Preset 1:\s*Monty Self-Fix/i }).click()
    await expect(page.locator('#mode1-prompt-input')).toHaveValue(/moving_average/i)
    await expect(telemetryStrip).toContainText(/caught:\s*3/i, { timeout: 15000 })

    expect(consoleErrors).toEqual([])
  })

  test('Flow B (Multi-Step Plan): Preset 3 DAG pauses with Your Turn drawer, reloads from SQLite, unclipped header, custom prompt clears replay, and resumes to COMPLETED', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])

    const consoleErrors: string[] = []
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text())
      }
    })
    page.on('pageerror', (err) => {
      consoleErrors.push(err.message)
    })

    await page.addInitScript(() => {
      localStorage.setItem('ai_mediator_tutorial_seen', '1')
    })
    await page.goto(BASE_URL, { waitUntil: 'networkidle' })

    const replayToggle = page.getByRole('switch', { name: /Offline Demo/i })
    await expect(replayToggle).toHaveAttribute('aria-checked', 'false')

    // Open Judge Demo popover and run Preset 3: $0/mo MVP Stack DAG
    await page.locator('header').getByRole('button', { name: /^Judge Demo$/i }).click()
    await page.getByRole('button', { name: /Run Demo — Preset 3:.*MVP Stack DAG/i }).click()
    await expect(replayToggle).toHaveAttribute('aria-checked', 'true')

    // Assert @xyflow/react renders Runs Automatically / Manual Step nodes with non-zero bounding boxes
    const flowNodes = page.locator('.react-flow__node')
    await expect(flowNodes.first()).toBeVisible({ timeout: 15000 })
    const nodeCount = await flowNodes.count()
    expect(nodeCount).toBeGreaterThanOrEqual(4)
    for (let i = 0; i < nodeCount; i += 1) {
      const box = await flowNodes.nth(i).boundingBox()
      expect(box).not.toBeNull()
      expect(box!.width).toBeGreaterThan(50)
      expect(box!.height).toBeGreaterThan(30)
    }

    // URL has ?run_id= for reload persistence
    expect(new URL(page.url()).searchParams.get('run_id')).toBeTruthy()

    // Check Mode 2 telemetry header is unclipped at both 1440x900 and 1309x818 (110% zoom)
    const strip = page.getByTestId('mode2-telemetry-strip')
    for (const size of [
      { width: 1440, height: 900 },
      { width: 1309, height: 818 },
    ]) {
      await page.setViewportSize(size)
      const overflow = await strip.evaluate((el) => ({
        horizontal: el.scrollWidth > el.clientWidth + 1,
        vertical: el.scrollHeight > el.clientHeight + 1,
      }))
      expect(overflow.horizontal).toBe(false)
      expect(overflow.vertical).toBe(false)
    }
    await page.setViewportSize({ width: 1280, height: 720 })

    // Single REPLAY indicator in Mode 2 workspace chrome
    const mode2ReplayBadges = page.locator('main').getByText(/^REPLAY( MODE)?$|^served_from_replay$/i)
    await expect(mode2ReplayBadges).toHaveCount(1)

    // Execute workflow until paused at Your Turn: External Tool Step drawer
    await page.getByRole('button', { name: /Run Plan/i }).click()
    const drawer = page.getByRole('region', { name: /Your Turn: External Tool Step/i })
    await expect(drawer).toBeVisible({ timeout: 15000 })
    await expect(drawer).toContainText('Your Turn: External Tool Step')

    // Click Copy button
    await drawer.getByRole('button', { name: /Copy/i }).first().click()

    // Reload page and verify paused drawer re-hydrates from SQLite (and no Welcome modal interrupts)
    await page.reload({ waitUntil: 'networkidle' })
    await expect(drawer).toBeVisible({ timeout: 15000 })
    await expect(page.getByRole('dialog', { name: /Welcome to AI Mediator/i })).toHaveCount(0)

    // Complete all paused handoffs until workflow reaches COMPLETED
    for (let step = 0; step < 3; step += 1) {
      const isDrawerVisible = await drawer.isVisible().catch(() => false)
      if (!isDrawerVisible) break

      const textarea = page.locator('#handoff-paste-textarea')
      await textarea.fill(
        'Confirmed 2026 free-tier checklist: AWS Amplify 12-mo free tier with $0.01 budget alert; Vercel Hobby non-commercial + Supabase Free 500 MB Postgres and 7-day idle pause verified.',
      )
      await drawer.getByRole('button', { name: /Check & Continue/i }).click()
      await page.waitForTimeout(800)

      const warningBtn = page.getByRole('button', { name: /Accept As-Is/i })
      if (await warningBtn.isVisible().catch(() => false)) {
        await warningBtn.click()
        await page.waitForTimeout(800)
      }
    }

    await expect(strip).toContainText(/status:\s*COMPLETED/, { timeout: 15000 })

    // Typing a custom prompt after a Judge Demo automatically turns Offline Demo OFF, clears ?run_id=, and clears stale DAG
    await page
      .locator('#mode2-goal-input')
      .fill('Create a Cricket game with youtubers as players and it runs on web')
    await expect(replayToggle).toHaveAttribute('aria-checked', 'false')
    expect(new URL(page.url()).searchParams.get('run_id')).toBeNull()
    await expect(strip).toHaveCount(0)
    await expect(page.locator('.react-flow__node')).toHaveCount(0)

    expect(consoleErrors).toEqual([])
  })

  test('Private API Keys (BYOK) modal: privacy notice, provider list, sessionStorage default, masked display, optgroup, and Clear All Keys', async ({
    page,
  }) => {
    const consoleErrors: string[] = []
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text())
      }
    })
    page.on('pageerror', (err) => {
      consoleErrors.push(err.message)
    })

    await page.addInitScript(() => {
      localStorage.setItem('ai_mediator_tutorial_seen', '1')
    })
    await page.goto(BASE_URL, { waitUntil: 'networkidle' })

    const apiKeysBtn = page.locator('header').getByRole('button', { name: /^API Keys$/i })
    await expect(apiKeysBtn).toBeVisible()
    await apiKeysBtn.click()

    const dialog = page.getByRole('dialog', { name: /Private API Keys/i })
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText(
      /Your keys stay only in your browser and are sent directly per request/i,
    )
    await expect(dialog).toContainText(/Never saved on our server, never logged/i)
    await expect(dialog).toContainText(/ChatGPT Plus, Claude Pro, GitHub Copilot/i)

    // Verify official provider list (no GitHub Models)
    const providerSelect = page.locator('#byok-provider-select')
    const providerText = await providerSelect.innerText()
    expect(providerText).toContain('OpenAI')
    expect(providerText).toContain('Anthropic Claude')
    expect(providerText).toContain('Google Gemini')
    expect(providerText).toContain('OpenRouter')
    expect(providerText).toContain('xAI Grok')
    expect(providerText).toContain('Perplexity')
    expect(providerText).toContain('DeepSeek')
    expect(providerText).toContain('Mistral AI')
    expect(providerText).toContain('Custom Official HTTPS API')
    expect(providerText).not.toMatch(/GitHub Models/i)

    // Add a mock key with default Session only storage (unchecked "Remember on this device only")
    await providerSelect.selectOption('anthropic')
    await page.locator('#byok-model-input').fill('claude-sonnet-5-5')
    await page.locator('#byok-key-input').fill('sk-ant-e2e-mock-secret-4321')
    const rememberCheckbox = page.locator('#byok-remember-checkbox')
    await expect(rememberCheckbox).not.toBeChecked()

    await dialog.getByRole('button', { name: /Save & Use/i }).click()

    // Masked key shown, raw key NOT displayed in saved list
    await expect(dialog).toContainText('••••4321')
    await expect(dialog).not.toContainText('sk-ant-e2e-mock-secret-4321')
    await expect(dialog).toContainText('Session')

    // Stored in sessionStorage ONLY, NOT localStorage
    const storageCheck = await page.evaluate(() => ({
      session: window.sessionStorage.getItem('ai_mediator_byok_session_keys') ?? '',
      local: window.localStorage.getItem('ai_mediator_byok_device_keys') ?? '',
    }))
    expect(storageCheck.session).toContain('sk-ant-e2e-mock-secret-4321')
    expect(storageCheck.local).toBe('')

    // Close modal and confirm TopBar indicator + AI Model optgroup
    await dialog.getByRole('button', { name: /Close API Keys/i }).click()
    await expect(dialog).toBeHidden()
    await expect(
      page.locator('header').getByRole('button', { name: /API Keys · Active/i }),
    ).toBeVisible()

    const modelSelect = page.locator('#executor-model-select')
    await expect(modelSelect.locator('optgroup[label="Your API Keys (Private)"] option')).toHaveCount(
      1,
    )
    await expect(modelSelect).toHaveValue('byok:anthropic:claude-sonnet-5-5')

    // Offline Demo is OFF when a BYOK model is active
    await expect(page.getByRole('switch', { name: /Offline Demo/i })).toHaveAttribute(
      'aria-checked',
      'false',
    )

    // Reopen and Clear All Keys removes completely from storage and dropdown
    await page.locator('header').getByRole('button', { name: /API Keys · Active/i }).click()
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: /Clear All Keys/i }).click()
    await expect(dialog).toContainText(/No private keys added yet/i)
    await dialog.getByRole('button', { name: /Close API Keys/i }).click()

    const clearedStorage = await page.evaluate(() => ({
      session: window.sessionStorage.getItem('ai_mediator_byok_session_keys'),
      local: window.localStorage.getItem('ai_mediator_byok_device_keys'),
    }))
    expect(clearedStorage.session).toBeNull()
    expect(clearedStorage.local).toBeNull()
    await expect(modelSelect.locator('optgroup[label="Your API Keys (Private)"]')).toHaveCount(0)

    expect(consoleErrors).toEqual([])
  })

  test('Theme toggle (icon-only Sun/Moon) switches dark/light, persists across reload, and has zero text label', async ({
    page,
  }) => {
    const consoleErrors: string[] = []
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text())
    })
    page.on('pageerror', (err) => consoleErrors.push(err.message))

    await page.addInitScript(() => {
      localStorage.setItem('ai_mediator_tutorial_seen', '1')
    })
    await page.goto(BASE_URL, { waitUntil: 'networkidle' })

    const toggle = page.getByTestId('theme-toggle')
    await expect(toggle).toBeVisible()

    // Strictly icon-only: zero visible text inside button
    const toggleText = await toggle.evaluate((el) => (el.textContent ?? '').trim())
    expect(toggleText).toBe('')
    await expect(toggle).toHaveAttribute('aria-label', /switch to light theme/i)

    // Defaults to dark theme
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')

    // Click to switch to light theme
    await toggle.click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
    await expect(toggle).toHaveAttribute('aria-label', /switch to dark theme/i)
    const savedLight = await page.evaluate(() => localStorage.getItem('ai_mediator_theme'))
    expect(savedLight).toBe('light')

    // Persists across reload
    await page.reload({ waitUntil: 'networkidle' })
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')

    // Switch back to dark theme
    await toggle.click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    const savedDark = await page.evaluate(() => localStorage.getItem('ai_mediator_theme'))
    expect(savedDark).toBe('dark')

    expect(consoleErrors).toEqual([])
  })

  for (const vp of [
    { label: 'Phone (390x844)', width: 390, height: 844 },
    { label: 'Laptop (1366x768)', width: 1366, height: 768 },
  ]) {
    test(`Responsive audit on ${vp.label}: zero horizontal overflow, visible controls, popovers, modal & HandoffDrawer`, async ({
      page,
    }) => {
      const consoleErrors: string[] = []
      page.on('console', (msg) => {
        if (msg.type() === 'error') consoleErrors.push(msg.text())
      })
      page.on('pageerror', (err) => consoleErrors.push(err.message))

      await page.setViewportSize({ width: vp.width, height: vp.height })
      await page.addInitScript(() => {
        localStorage.setItem('ai_mediator_tutorial_seen', '1')
      })
      await page.goto(BASE_URL, { waitUntil: 'networkidle' })

      const assertNoHorizontalOverflow = async (stage: string) => {
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        )
        expect(overflow, `${stage} horizontal overflow`).toBeLessThanOrEqual(1)
      }

      const assertInHorizontalBounds = async (locator: ReturnType<typeof page.locator>, label: string) => {
        const box = await locator.boundingBox()
        expect(box, `${label} boundingBox`).not.toBeNull()
        expect(box!.x, `${label} left edge`).toBeGreaterThanOrEqual(-1)
        expect(box!.x + box!.width, `${label} right edge`).toBeLessThanOrEqual(vp.width + 1)
      }

      // Mode 1 idle + key controls in viewport
      await assertNoHorizontalOverflow('mode1-idle')
      await assertInHorizontalBounds(page.getByRole('tab', { name: /Single Answer/i }), 'Single Answer tab')
      await assertInHorizontalBounds(page.getByRole('tab', { name: /Multi-Step Plan/i }), 'Multi-Step Plan tab')
      await assertInHorizontalBounds(page.getByTestId('theme-toggle'), 'theme toggle')
      await assertInHorizontalBounds(
        page.getByRole('button', { name: /Get Verified Answer/i }),
        'Get Verified Answer CTA',
      )

      // Toggle Light theme and verify no overflow
      await page.getByTestId('theme-toggle').click()
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
      await assertNoHorizontalOverflow('mode1-light')

      // Judge Demo popover stays within viewport horizontally
      await page.locator('header').getByRole('button', { name: /^Judge Demo$/i }).click()
      const demoPopover = page.getByRole('dialog', { name: /Judge demo replay presets/i })
      await expect(demoPopover).toBeVisible()
      await assertNoHorizontalOverflow('judge-demo')
      await assertInHorizontalBounds(demoPopover, 'Judge Demo popover')
      await page.keyboard.press('Escape')

      // BYOK modal stays within viewport
      await page.locator('header').getByRole('button', { name: /^API Keys$/i }).click()
      const byokDialog = page.getByRole('dialog', { name: /Private API Keys/i })
      await expect(byokDialog).toBeVisible()
      await assertNoHorizontalOverflow('byok-modal')
      await assertInHorizontalBounds(
        byokDialog.getByRole('button', { name: /Close API Keys/i }),
        'Close API Keys button',
      )
      await byokDialog.getByRole('button', { name: /Close API Keys/i }).click()

      // Mode 2 Preset 3 DAG + HandoffDrawer
      await page.locator('header').getByRole('button', { name: /^Judge Demo$/i }).click()
      await page.getByRole('button', { name: /Run Demo — Preset 3:.*MVP Stack DAG/i }).click()
      await expect(page.locator('.react-flow__node').first()).toBeVisible({ timeout: 15000 })
      const rfBox = await page.locator('.react-flow').first().boundingBox()
      expect(rfBox).not.toBeNull()
      expect(rfBox!.height).toBeGreaterThanOrEqual(240)
      await assertNoHorizontalOverflow('mode2-dag')

      await page.getByRole('button', { name: /Run Plan/i }).click()
      const drawer = page.getByRole('region', { name: /Your Turn: External Tool Step/i })
      await expect(drawer).toBeVisible({ timeout: 15000 })
      await assertNoHorizontalOverflow('mode2-handoff')
      await assertInHorizontalBounds(
        drawer.getByRole('button', { name: /Check & Continue/i }),
        'Check & Continue button',
      )

      expect(consoleErrors).toEqual([])
    })
  }
})
