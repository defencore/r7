// Exercise a continuous camera drag in the running simulator.
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--enable-unsafe-swiftshader'],
})
try {
  const page = await browser.newPage({ viewport: { width: 1526, height: 1344 }, deviceScaleFactor: 2 })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(process.env.R7_URL || 'http://127.0.0.1:5174/')
  const el = page.getByLabel('Launch angle', { exact: true })
  const az = page.getByLabel('Azimuth', { exact: true })
  await el.fill('30')
  await el.press('Enter')
  await az.fill('19')
  await az.press('Enter')
  const controls = page.getByRole('group', { name: 'Launch direction' })
  await controls.getByText('AZ').waitFor()
  const bearing = () => page.locator('.compassBearing').innerText()
  const shot = async (name) =>
    page.screenshot({ path: join(tmpdir(), 'r7-orbit-' + name + '.png'), scale: 'css' })
  await page.waitForTimeout(600)
  await shot('start')
  const original = await bearing()
  const labels = page.locator('.aimReadout')
  const anchors = () =>
    page
      .locator('.aimLeader circle')
      .evaluateAll((circles) => circles.map((dot) => [dot.cx.baseVal.value, dot.cy.baseVal.value]))
  const startAnchors = await anchors()
  assert.equal(startAnchors.length, 2)
  await page.mouse.move(950, 390)
  await page.mouse.down()
  const stats = await page.evaluate(async () => {
    const canvas = document.querySelector('.surface canvas')
    const surface = canvas.parentElement
    const gl = canvas.getContext('webgl2')
    const info = gl.getExtension('WEBGL_debug_renderer_info')
    const renderer = info && gl.getParameter(info.UNMASKED_RENDERER_WEBGL)
    const clear = gl.clear
    const frames = []
    gl.clear = function (mask) {
      frames.push(performance.now())
      clear.call(this, mask)
    }
    const t0 = performance.now()
    let steps = 0
    while (performance.now() - t0 < 3500 && steps < 120) {
      await new Promise((resolve) => requestAnimationFrame(resolve))
      steps++
      surface.dispatchEvent(
        new PointerEvent('pointermove', {
          pointerId: 1,
          isPrimary: true,
          bubbles: true,
          buttons: 1,
          clientX: 950 - steps * 4,
          clientY: 390 + steps * 1.5,
        }),
      )
    }
    const duration = Math.round(performance.now() - t0)
    gl.clear = clear
    const intervals = frames
      .slice(1)
      .map((t, i) => t - frames[i])
      .sort((a, b) => a - b)
    return {
      renderer,
      buffer: [canvas.width, canvas.height],
      steps,
      renders: frames.length,
      duration,
      medianMs: Math.round(intervals[Math.floor(intervals.length / 2)]),
      fps: Math.round(((frames.length * 1000) / duration) * 10) / 10,
    }
  })
  console.log('Orbit', stats)
  assert.ok(stats.renders >= stats.steps * 0.8, 'Orbit should keep up with animation frames')
  await shot('moving')
  assert.equal(await labels.count(), 0)
  await page.mouse.up()
  await page.waitForTimeout(500)
  assert.notEqual(await bearing(), original)
  assert.equal(await el.inputValue(), '30')
  assert.equal(await az.inputValue(), '19')
  assert.notDeepEqual(await anchors(), startAnchors)
  assert.deepEqual(await labels.allTextContents(), ['EL30°', 'AZ019°'])
  await shot('end')
  await page.getByLabel('Camera', { exact: true }).selectOption('Close-up')
  await page.getByRole('button', { name: 'Recenter view', exact: true }).click()
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Zoom in', exact: true }).click()
  await page.waitForTimeout(350)
  await shot('zoom')
  assert.equal((await anchors()).length, 2)
  await page.getByRole('button', { name: 'Raise elevation', exact: true }).click()
  await page.getByRole('button', { name: 'Turn right', exact: true }).click()
  assert.equal(await el.inputValue(), '31')
  assert.equal(await az.inputValue(), '20')
  assert.deepEqual(await labels.allTextContents(), ['EL31°', 'AZ020°'])
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
