import { expect, test } from '../../frontend/node_modules/@playwright/test'

const BASE_URL = process.env.E2E_BASE_URL || 'http://127.0.0.1:5173'
const BLOCKED_EXTERNAL_DOMAINS = [
  'generativelanguage.googleapis.com',
  'api.groq.com',
  'openrouter.ai',
  'integrate.api.nvidia.com',
  'api.exa.ai',
  'api.tavily.com',
]

test.describe('Slice 5 E2E — Replay Mode Golden Presets', () => {
  test.beforeEach(async ({ page }) => {
    await page.route('**/*', (route) => {
      const url = route.request().url()
      if (BLOCKED_EXTERNAL_DOMAINS.some((domain) => url.includes(domain))) {
        return route.abort('blockedbyclient')
      }
      return route.continue()
    })
  })

  test('Flow A (Mode 1): Preset 1 Monty Self-Fix renders telemetry strip and DiffInspector', async ({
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

    await page.goto(BASE_URL, { waitUntil: 'networkidle' })

    // Ensure Replay Mode is enabled
    const replayToggle = page.getByRole('switch', { name: /replay/i })
    const isChecked = await replayToggle.getAttribute('aria-checked')
    if (isChecked !== 'true') {
      await replayToggle.click()
    }

    // Click Preset 1: Monty Self-Fix
    await page.getByRole('button', { name: /Preset 1:\s*Monty Self-Fix/i }).click()

    // Wait for completion and telemetry strip
    const telemetryStrip = page.getByTestId('telemetry-strip')
    await expect(telemetryStrip).toBeVisible({ timeout: 15000 })
    await expect(telemetryStrip).toContainText(/REPLAY/i)
    await expect(telemetryStrip).toContainText(/ms/i)
    await expect(telemetryStrip).toContainText(/caught/i)

    // Ensure DiffInspector is expanded and shows additions/deletions
    const diffSection = page.getByRole('region', { name: /diff inspector/i }).or(
      page.locator('section').filter({ hasText: 'Diff Inspector' }),
    )
    await expect(diffSection.first()).toBeVisible({ timeout: 10000 })
    const diffToggle = page.getByRole('button', { name: /diff inspector/i })
    if ((await diffToggle.getAttribute('aria-expanded')) !== 'true') {
      await diffToggle.click()
    }

    // Assert highlighted additions (+) and deletions (-) rendered
    await expect(diffSection.first()).toContainText('+ ')
    await expect(diffSection.first()).toContainText('- ')

    // Assert zero broken / zero-size layouts
    const mainBox = await page.locator('main').first().boundingBox()
    expect(mainBox).not.toBeNull()
    expect(mainBox!.width).toBeGreaterThan(200)
    expect(mainBox!.height).toBeGreaterThan(200)

    // Assert Record to Replay button is present
    await expect(page.getByRole('button', { name: /Record to Replay/i })).toBeVisible()

    expect(consoleErrors).toEqual([])
  })

  test('Flow B (Mode 2): Preset 3 DAG pauses, reloads from SQLite, and resumes to COMPLETED', async ({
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

    await page.goto(BASE_URL, { waitUntil: 'networkidle' })

    // Ensure Replay Mode is enabled
    const replayToggle = page.getByRole('switch', { name: /replay/i })
    const isChecked = await replayToggle.getAttribute('aria-checked')
    if (isChecked !== 'true') {
      await replayToggle.click()
    }

    // Click Preset 3: $0/mo MVP Stack DAG
    await page.getByRole('button', { name: /Preset 3:.*MVP Stack DAG/i }).click()

    // Assert @xyflow/react renders auto_exec and guided_handoff nodes with non-zero bounding boxes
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

    // Execute workflow until paused at HandoffDrawer
    await page.getByRole('button', { name: /Execute Workflow/i }).click()
    const drawer = page.getByRole('region', { name: /guided handoff drawer/i })
    await expect(drawer).toBeVisible({ timeout: 15000 })

    // Click Copy Verified Prompt
    await drawer.getByRole('button', { name: /Copy Verified Prompt/i }).click()

    // Reload page and verify paused HandoffDrawer re-hydrates from SQLite
    await page.reload({ waitUntil: 'networkidle' })
    await expect(drawer).toBeVisible({ timeout: 15000 })

    // Complete all paused handoffs until workflow reaches COMPLETED
    for (let step = 0; step < 3; step += 1) {
      const isDrawerVisible = await drawer.isVisible().catch(() => false)
      if (!isDrawerVisible) break

      const textarea = page.locator('#handoff-paste-textarea')
      await textarea.fill(
        'Confirmed 2026 free-tier checklist: AWS Amplify 12-mo free tier with $0.01 budget alert; Vercel Hobby non-commercial + Supabase Free 500 MB Postgres and 7-day idle pause verified.',
      )
      await drawer.getByRole('button', { name: /Verify & Resume/i }).click()
      await page.waitForTimeout(800)

      const warningBtn = page.getByRole('button', { name: /Accept As-Is/i })
      if (await warningBtn.isVisible().catch(() => false)) {
        await warningBtn.click()
        await page.waitForTimeout(800)
      }
    }

    await expect(page.getByTestId('mode2-telemetry-strip')).toContainText(/status:\s*COMPLETED/, {
      timeout: 15000,
    })
    expect(consoleErrors).toEqual([])
  })
})
