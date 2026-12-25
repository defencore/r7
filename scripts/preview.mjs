import { chromium } from 'playwright-core'
import { strToU8, zipSync } from 'fflate'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--enable-unsafe-swiftshader'],
})
const page = await browser.newPage({ viewport: { width: 1360, height: 850 } })
page.setDefaultTimeout(10000)
const failures = []
page.on('pageerror', (e) => {
  failures.push(e)
  console.error(e)
})
page.on('console', (msg) => {
  if (['warning', 'error'].includes(msg.type())) console.log(msg.text().slice(0, 400))
})
const base = process.env.R7_URL || 'http://127.0.0.1:5174/'
const checkDownload = async (name) => {
  const href = await page.locator(`a[download][href$="/${name}"]`).evaluate((link) => link.href)
  assert.equal(href, new URL('examples/' + name, page.url()).href)
  const response = await page.request.get(href)
  assert.equal(response.status(), 200, href)
  assert.deepEqual(await response.body(), readFileSync('public/examples/' + name), href)
}
const shot = async (name) => page.screenshot({ path: join(tmpdir(), 'r7-' + name + '.png') })
const btn = (name) => page.getByRole('button', { name, exact: true })
const label = (name) => page.getByLabel(name, { exact: true })
const press = (key) => page.keyboard.press(key)
const select = (name, value) => label(name).selectOption(value)
const readAttitude = async () =>
  page.locator('.attitudeCue svg g[transform]').first().getAttribute('transform')
const telemetry = page.getByRole('group', { name: 'Flight telemetry' })
const globe = telemetry.getByRole('img', { name: /Rocket attitude/ })
const timeline = page.locator('.transport .timebar')
const peaks = () => telemetry.locator('.statPeak .peakLabel + span').allTextContents()
const apexTime = telemetry.locator('.statPeak').last()
const darkSwitch = page.getByRole('switch', { name: 'Dark theme', exact: true })
const checkDefaultAids = async () => {
  assert.equal(await btn('Field map').getAttribute('aria-pressed'), 'false')
  assert.equal(await btn('Show first-person view').getAttribute('aria-expanded'), 'false')
  await btn('Settings').click()
  const dialog = page.getByRole('dialog')
  for (const name of [
    'Launch direction guide',
    'Flight path',
    'First-person window',
    'Rocket forecast',
    'Balloon paths',
    'Lead points',
    'Windsock on the field',
  ]) {
    assert.equal(await dialog.getByRole('switch', { name, exact: true }).isChecked(), false, name)
  }
  await btn('Close').click()
}
const checkTheme = async (dark, ...surfaces) => {
  assert.equal(
    await page.evaluate(() => document.documentElement.dataset.theme),
    dark ? 'dark' : 'light',
  )
  for (const selector of surfaces) {
    const [background, text] = await page.locator(selector).evaluate((el) => {
      const style = getComputedStyle(el)
      return [style.backgroundColor, style.color]
    })
    const rgb = (color) =>
      color
        .match(/[\d.]+/g)
        .slice(0, 3)
        .map(Number)
    const [light, shade] = dark ? [text, background] : [background, text]
    assert.ok(
      rgb(light).every((channel) => channel > 155) && rgb(shade).every((channel) => channel < 115),
      selector + ' has unexpected theme colors: ' + text + ' on ' + background,
    )
  }
}
const compass = page.getByRole('img', { name: /^Camera heading/ })
const bearing = () => compass.locator('.compassBearing').innerText()
const checkCompassLayout = async () => {
  const box = await compass.boundingBox()
  const scene = await page.locator('.viewport').boundingBox()
  const tools = await page.locator('.viewTools').boundingBox()
  const status = await page.locator('.overlayTop .state').boundingBox()
  assert.ok(Math.abs(box.x + box.width / 2 - scene.x - scene.width / 2) < 1)
  assert.ok(
    box.width > 90 && box.x + box.width <= tools.x && status.x + status.width <= box.x,
    'Compass must fit between controls at width ' + scene.width,
  )
}
const checkTelemetryLayout = async () => {
  await checkCompassLayout()
  const fits = await telemetry.locator('.metric').evaluateAll((metrics) =>
    metrics.every((el) => {
      const { left, right, top, bottom } = el.getBoundingClientRect()
      const readings = [...el.querySelectorAll('.statName, .statValue, .statPeak')].map((row) =>
        row.getBoundingClientRect(),
      )
      return readings.every(
        (r, i) =>
          r.width > 0 &&
          r.left >= left &&
          r.right <= right &&
          r.bottom <= bottom &&
          r.top >= (i ? readings[i - 1].bottom : top),
      )
    }),
  )
  assert.ok(fits, 'Telemetry readings should fit without overlapping at ' + page.viewportSize().width)
  const globeBox = await globe.boundingBox()
  const hud = await telemetry.boundingBox()
  const canvas = await page.locator('.surface canvas').first().boundingBox()
  assert.ok(globeBox.width >= 46 && globeBox.x + globeBox.width <= hud.x + hud.width + 1)
  assert.ok(
    Math.abs(canvas.y + canvas.height - hud.y - hud.height) <= 1,
    'Scene should continue behind HUD',
  )
  assert.equal(await timeline.locator('polyline').count(), 3)
  assert.ok((await timeline.locator('.tracePlot').boundingBox()).height > 16)
}
const check = async (text) => page.getByText(text, { exact: true }).first().waitFor()
try {
  await page.goto(base)
  await check('Ready')
  assert.equal(
    await page.locator('link[rel="canonical"]').getAttribute('href'),
    'https://r7.defencore.com/',
  )
  assert.match(await globe.getAttribute('aria-label'), /pitch 82°, heading 90°, roll 0°/)
  assert.deepEqual(await peaks(), ['0.2 m', '0.0 m/s', '1.00 g', '0.0 m'])
  assert.equal(await apexTime.innerText(), 'Pending')
  const motorDetails = page.locator('.motorDetails')
  await motorDetails.locator('summary').click()
  assert.match(await motorDetails.innerText(), /29.7275 N·s/)
  assert.match(await motorDetails.innerText(), /32 N at 0.08 s/)
  await motorDetails.locator('summary').click()
  assert.equal(await btn('2D').count(), 0)
  assert.equal(await btn('3D').count(), 0)
  await page.waitForTimeout(350)
  await btn('Switch to dark theme').waitFor()
  await checkTheme(false, 'header', '.sidebar', '.transport')
  await page.locator('.launchPoint .placeName').waitFor()
  await shot('initial')
  console.log('Simulator ready', tmpdir())
  await checkCompassLayout()
  assert.equal(await bearing(), '018°')
  const fpv = page.locator('.firstPerson canvas')
  await checkDefaultAids()
  await btn('Show first-person view').click()
  await fpv.waitFor()
  const fpvWidth = async () => (await fpv.boundingBox()).width
  const initialFpvWidth = await fpvWidth()
  await btn('Enlarge first-person view').click()
  assert.ok((await fpvWidth()) > initialFpvWidth)
  await btn('Reduce first-person view').click()
  assert.equal(await fpvWidth(), initialFpvWidth)
  await btn('Collapse first-person view').click()
  await fpv.waitFor({ state: 'hidden' })
  await btn('Show first-person view').click()
  await fpv.waitFor()
  assert.equal(await fpvWidth(), initialFpvWidth)
  assert.equal(await label('Camera').inputValue(), 'Follow')
  const launchPoint = page.getByRole('button', { name: /^Launch point / })
  assert.match(await launchPoint.innerText(), /12\.043180° S · 77\.028240° W/)
  await launchPoint.click()
  await check('Launch coordinates')
  const siteField = (name) => page.getByRole('dialog').getByLabel(name, { exact: true })
  const latitude = siteField('Latitude')
  const longitude = siteField('Longitude')
  const checkDefaultPoint = async () => {
    assert.equal(Number(await latitude.inputValue()), -12.04318)
    assert.equal(Number(await longitude.inputValue()), -77.02824)
  }
  await checkDefaultPoint()
  const initialPlace = await launchPoint.locator('.placeName').innerText()
  assert.ok(initialPlace.length > 0)
  await latitude.fill('-91')
  assert.equal(await page.locator('.pickMap .placeName').count(), 0)
  assert.ok(await btn('Apply settings').isDisabled())
  await latitude.fill('−12,040100')
  await longitude.fill('181')
  assert.ok(await btn('Apply settings').isDisabled())
  await longitude.fill('-77.029300')
  await btn('Apply settings').click()
  assert.match(await launchPoint.innerText(), /12\.040100° S · 77\.029300° W/)
  await page.reload()
  assert.match(await launchPoint.innerText(), /12\.040100° S · 77\.029300° W/)
  await page.getByRole('button', { name: /Field & wind/ }).click()
  await btn('Set launch point').click()
  assert.equal(await latitude.inputValue(), '-12.040100')
  assert.equal(await longitude.inputValue(), '-77.029300')
  await page.locator('.pickMap').click({ position: { x: 215, y: 148 } })
  assert.notEqual(await longitude.inputValue(), '-77.029300')
  await page.getByRole('dialog').getByLabel('Speed', { exact: true }).fill('3.5')
  await press('Enter')
  await page.getByRole('dialog').getByLabel('Direction', { exact: true }).fill('135')
  await press('Enter')
  await siteField('Speed at 1 km').fill('8.5')
  await press('Enter')
  await siteField('Gust strength').fill('1.5')
  await press('Enter')
  await shot('site')
  await btn('Apply settings').click()
  await check('3.5 m/s SE')
  await page.reload()
  await check('3.5 m/s SE')
  assert.equal(await label('Wind direction').inputValue(), '135')
  assert.equal(Number(await label('Speed at 1 km').inputValue()), 8.5)
  assert.equal(Number(await label('Gust strength').inputValue()), 1.5)
  await btn('Restore steady wind').click()
  assert.equal(Number(await label('Speed at 1 km').inputValue()), 3.5)
  assert.equal(Number(await label('Gust strength').inputValue()), 0)
  assert.ok(await btn('Restore steady wind').isDisabled())
  await btn('Field map').click()
  await btn('Expand field map').click()
  await btn('Zoom in on map').click()
  await btn('Fit map to flight').click()
  await shot('map')
  await btn('Collapse field map').click()
  await btn('Switch to dark theme').click()
  await launchPoint.click()
  await latitude.evaluate((el) => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', '50.450100, 30.523400')
    el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, clipboardData }))
  })
  assert.equal(await longitude.inputValue(), '30.523400')
  assert.equal(await page.locator('.sitePin').evaluate((el) => el.style.left), '50%')
  await check('Kyiv · UA')
  await siteField('Field elevation').fill('128')
  await press('Enter')
  const fieldPressure = await page
    .locator('.siteFields .siteHint b')
    .filter({ hasText: 'hPa' })
    .innerText()
  assert.ok(parseFloat(fieldPressure) < 1013.25 && parseFloat(fieldPressure) > 990)
  await shot('dark-site')
  await btn('Apply settings').click()
  assert.equal(await launchPoint.locator('.placeName').innerText(), 'Kyiv')
  await page.reload()
  await launchPoint.click()
  await check('Kyiv · UA')
  assert.equal(await siteField('Field elevation').inputValue(), '128')
  await latitude.fill('0')
  await longitude.fill('0')
  assert.equal(await page.locator('.pickMap .placeName').count(), 0)
  assert.equal(await btn('Apply settings').isDisabled(), false)
  await btn('Default').click()
  assert.ok((await page.locator('.pickMap .placeName').innerText()).startsWith(initialPlace))
  await page.setViewportSize({ width: 360, height: 780 })
  await shot('dark-site-mobile')
  assert.ok(
    await page.locator('dialog .dialogContent').evaluate((el) => el.scrollWidth <= el.clientWidth),
  )
  await page.setViewportSize({ width: 1360, height: 850 })
  await checkDefaultPoint()
  await btn('Apply settings').click()
  await check('3.5 m/s SE')
  await btn('Switch to light theme').click()
  await btn('Settings').click()
  await btn('Restore defaults').click()
  await checkDefaultAids()
  await page.getByRole('button', { name: /Field & wind/ }).click()
  const setNumber = async (name, value) => {
    await label(name).fill(String(value))
    await press('Enter')
  }
  const positions = page.getByRole('button', { name: /Fin positions/ })
  await positions.click()
  const tailShift = 'Fin shift · Tail fins'
  const trimShift = 'Fin shift · Trim fins'
  const tailProfile = page.locator('.finProfile polygon').first()
  const originalOutline = await tailProfile.getAttribute('points')
  await setNumber(tailShift, -100)
  assert.equal(await label(tailShift + ' slider').inputValue(), '-100')
  assert.notEqual(await tailProfile.getAttribute('points'), originalOutline)
  await btn('Move forward 1 mm · Tail fins').click()
  await btn('Move back 1 mm · Trim fins').click()
  await check('564 mm from nose')
  await shot('fin-positions')
  await page.reload()
  assert.equal(await label(tailShift).inputValue(), '-101')
  assert.equal(await label(trimShift).inputValue(), '1')
  await btn('Reset position · Tail fins').click()
  assert.equal(await tailProfile.getAttribute('points'), originalOutline)
  assert.equal(await label(trimShift).inputValue(), '1')
  await btn('Reset all positions').click()
  assert.equal(await label(trimShift).inputValue(), '0')
  await positions.click()
  console.log('Independent fin shifts, side view, reload and reset OK')
  const ground = page.getByRole('switch', { name: 'Ground surface' })
  await page.mouse.click(680, 345)
  await press('ArrowUp')
  assert.equal(await label('Launch angle').inputValue(), '83')
  await btn('Lower elevation').click()
  await btn('Turn right').click()
  await press('Shift+ArrowRight')
  assert.equal(await label('Azimuth').inputValue(), '96')
  await setNumber('Azimuth', 360)
  await page.waitForTimeout(250)
  assert.equal(await bearing(), '018°')
  await press('ArrowRight')
  assert.equal(await label('Azimuth').inputValue(), '1')
  await setNumber('Azimuth', 90)
  await setNumber('Launch angle', 90)
  await press('ArrowUp')
  assert.equal(await label('Launch angle').inputValue(), '90')
  await setNumber('Launch angle', 45)
  await btn('Recenter view').click()
  // View the rail side-on, then along the rocket axis from the nose.
  await page.mouse.move(760, 340)
  await page.mouse.down()
  await page.mouse.move(720, 365, { steps: 4 })
  await page.mouse.up()
  await page.waitForTimeout(220)
  assert.equal(await bearing(), '000°')
  await shot('rail-45-side')
  await page.mouse.down()
  await page.mouse.move(524, 496, { steps: 6 })
  await page.mouse.up()
  await page.waitForTimeout(220)
  assert.equal(await bearing(), '270°')
  await shot('rail-45-end')
  await btn('Recenter view').click()
  await setNumber('Launch angle', 0)
  await press('ArrowDown')
  assert.equal(await label('Launch angle').inputValue(), '0')
  await page.waitForTimeout(220)
  await shot('horizontal')
  await select('Launch type', 'tube')
  await page.waitForTimeout(220)
  await shot('tube-horizontal')
  await setNumber('Launch angle', 64)
  await page.waitForTimeout(220)
  await shot('tube')
  await select('Launch type', 'free')
  await page.waitForTimeout(220)
  await shot('free')
  await select('Launch type', 'air')
  await setNumber('Start altitude', 13)
  await setNumber('Launch angle', 0)
  await setNumber('Initial speed', 32.5)
  assert.deepEqual((await peaks()).slice(0, 3), ['13.0 m', '32.5 m/s', '0.00 g'])
  await ground.click()
  await page.waitForTimeout(220)
  await shot('air')
  await select('Playback speed', '10')
  await btn('Launch').click()
  await page.waitForTimeout(650)
  await btn('Pause simulation').click()
  assert.ok(await label('Launch angle').isDisabled())
  assert.equal(await btn('Lower elevation').count(), 0)
  assert.ok(parseFloat(await telemetry.locator('.statValue').first().textContent()) < 0)
  await shot('below-zero')
  await page.reload()
  await check('Paused')
  assert.ok(!(await ground.isChecked()))
  assert.equal(await label('Initial speed').inputValue(), '32.5')
  await btn('Reset flight').click()
  await ground.click()
  await btn('Launch').click()
  await check('Touchdown')
  // The nose reaches the field before the tail in this shallow descent.
  assert.equal(await telemetry.locator('.statValue').first().textContent(), '0.1 m')
  assert.match(await page.locator('.attitudeCue').getAttribute('aria-label'), /vertical speed -[1-9]/)
  const contactClock = await page.locator('.touchdown span').first().innerText()
  assert.ok((await page.locator('.transport time').innerText()).endsWith(contactClock))
  await btn('Flight log').click()
  const stampedEvents = page.locator('.events button')
  assert.match(await stampedEvents.nth(0).innerText(), /00:00\.00\s*Ignition/)
  assert.match(await stampedEvents.nth(1).innerText(), /00:00\.00\s*Air release/)
  const contactEvent = stampedEvents.filter({ hasText: 'Touchdown' })
  assert.equal(await contactEvent.locator('time').innerText(), contactClock)
  await stampedEvents.first().click()
  await contactEvent.click()
  assert.match(await page.locator('.logCursor b').innerText(), /Landed/)
  await btn('Close').click()
  await btn('Settings').click()
  await btn('Restore defaults').click()
  console.log('Launch controls, air release speed, ground surface and negative altitude OK')
  const beforeOrbit = await bearing()
  await page.mouse.move(720, 410)
  await page.mouse.down()
  await page.mouse.move(816, 450, { steps: 4 })
  await page.mouse.up()
  await shot('3d')
  assert.notEqual(await bearing(), beforeOrbit)
  await btn('Recenter view').click()
  await label('Launch angle').fill('56')
  await press('Enter')
  await label('Azimuth').fill('2')
  await press('Enter')
  await select('Camera', 'Close-up')
  await check('PITCH +56°')
  assert.match(await globe.getAttribute('aria-label'), /pitch 56°, heading 2°, roll 0°/)
  await page.waitForTimeout(250)
  await shot('launch-close')
  await select('Camera', 'Chase')
  await check('Chase')
  await page.waitForTimeout(250)
  await page.locator('.attitudeCue').waitFor()
  const initialAttitude = await readAttitude()
  assert.ok(Math.abs(Number(initialAttitude.slice(7, -1))) < 1e-6)
  await checkCompassLayout()
  assert.equal(await bearing(), '002°')
  await shot('chase')
  await press('c')
  await check('Nose')
  await page.waitForTimeout(250)
  await shot('nose')
  await page.setViewportSize({ width: 360, height: 780 })
  await checkCompassLayout()
  await shot('nose-mobile')
  await page.setViewportSize({ width: 1360, height: 850 })
  await page.waitForTimeout(250)
  const dragView = async () => {
    await page.mouse.move(760, 410)
    await page.mouse.down()
    await page.mouse.move(888, 488, { steps: 5 })
    await page.mouse.up()
  }
  const front = async () => page.screenshot({ clip: { x: 689, y: 288, width: 240, height: 190 } })
  const original = await front()
  await dragView()
  assert.deepEqual(await front(), original)
  assert.equal(await bearing(), '002°')
  await btn('Unlock camera').click()
  await dragView()
  await check('Lock to align')
  assert.notDeepEqual(await front(), original)
  assert.notEqual(await bearing(), '002°')
  assert.equal(await readAttitude(), initialAttitude)
  await shot('nose-look')
  await page.getByRole('button', { name: /Guidance/ }).click()
  await select('Control', 'manual')
  await page.keyboard.down('w')
  assert.equal(await btn('Pitch up').getAttribute('aria-pressed'), 'true')
  await page.keyboard.up('w')
  await page.keyboard.down('d')
  assert.equal(await btn('Yaw right').getAttribute('aria-pressed'), 'true')
  await page.keyboard.up('d')
  await select('Playback speed', '0.05')
  await btn('Launch').click()
  await check('Powered')
  await check('ROL 0°')
  await btn('Unlock camera').waitFor()
  assert.equal(await readAttitude(), initialAttitude)
  await shot('nose-liftoff')
  await btn('Reset flight').click()
  await page.getByRole('button', { name: /Guidance/ }).click()
  await btn('Settings').click()
  await btn('Restore defaults').click()
  await page.getByRole('button', { name: /Guidance/ }).click()
  await select('Control', 'manual')
  assert.equal(await label('Servo model').inputValue(), 'rate')
  assert.equal(await label('Servo speed').inputValue(), '180')
  assert.equal(await label('Stall torque').inputValue(), '1.000')
  await setNumber('Stall torque', 0.8)
  assert.equal(await label('Command delay').count(), 0)
  await select('Servo model', 'instant')
  assert.equal(await label('Stall torque').count(), 0)
  assert.equal(await label('Servo speed').count(), 0)
  assert.equal(await label('Command delay').count(), 0)
  const liveLoads = btn('Live fin loads')
  const liveAxes = liveLoads.locator('.finAxis')
  for (const [axis, pair] of ['ws', 'ad', 'qe'].entries()) {
    for (const [direction, key] of [...pair].entries()) {
      await page.keyboard.down(key)
      const values = ['0%', '0%', '0%']
      values[axis] = direction ? '+100%' : '-100%'
      assert.deepEqual(await liveAxes.locator('b').allTextContents(), values, key)
      await page.keyboard.up(key)
      assert.deepEqual(await liveAxes.locator('b').allTextContents(), ['0%', '0%', '0%'])
    }
  }
  await btn('Split controls').click()
  assert.equal(await label('Routing · Tail fins').inputValue(), 'pairs')
  const yawPair = 'Pair 1 + 3 · Tail fins'
  assert.equal(await label(yawPair).inputValue(), 'yaw')
  assert.equal(await label('Pair 2 + 4 · Tail fins').inputValue(), 'pitch')
  assert.equal(await btn('Pitch · Trim fins').getAttribute('aria-pressed'), 'false')
  assert.equal(await btn('Yaw · Trim fins').getAttribute('aria-pressed'), 'false')
  assert.equal(await btn('Roll · Trim fins').getAttribute('aria-pressed'), 'true')
  await liveLoads.click()
  const previewAngles = (set) =>
    page.locator(`.finDetails td[title^="${set} · "] > small:first-child`).allTextContents()
  await press('5')
  await page.keyboard.down('d')
  await page.keyboard.down('e')
  assert.deepEqual(await liveAxes.locator('b').allTextContents(), ['0%', '+50%', '+50%'])
  assert.deepEqual(await previewAngles('Tail fins'), ['+10.0°', '0.0°', '-10.0°', '0.0°'])
  assert.deepEqual(await previewAngles('Trim fins'), Array(4).fill('+10.0°'))
  await page.locator('.finPresets').evaluate((el) => el.scrollIntoView({ block: 'start' }))
  await shot('split-controls')
  await page.keyboard.up('d')
  await page.keyboard.up('e')
  await page.keyboard.down('s')
  assert.deepEqual(await previewAngles('Tail fins'), ['0.0°', '+10.0°', '0.0°', '-10.0°'])
  assert.deepEqual(await previewAngles('Trim fins'), Array(4).fill('0.0°'))
  await page.keyboard.up('s')
  await select(yawPair, '-yaw')
  await page.keyboard.down('d')
  assert.deepEqual(await previewAngles('Tail fins'), ['-10.0°', '0.0°', '+10.0°', '0.0°'])
  await page.keyboard.up('d')
  await select(yawPair, 'off')
  await btn('Yaw · Trim fins').click()
  await btn('Roll · Trim fins').click()
  await page.keyboard.down('d')
  assert.deepEqual(await previewAngles('Tail fins'), Array(4).fill('0.0°'))
  assert.deepEqual(
    (await previewAngles('Trim fins')).map((s) => Math.abs(parseFloat(s))),
    [10, 0, 10, 0],
  )
  await page.keyboard.up('d')
  await page.keyboard.down('e')
  assert.deepEqual(await previewAngles('Trim fins'), Array(4).fill('0.0°'))
  await page.keyboard.up('e')
  await liveLoads.click()
  await btn('Reset controls').click()
  assert.equal(await label('Routing · Tail fins').inputValue(), 'auto')
  assert.equal(await btn('Yaw · Trim fins').getAttribute('aria-pressed'), 'true')
  await press('0')
  await select('Control', 'waypoints')
  await select('Servo model', 'delay')
  await label('Servo speed').fill('240')
  await press('Enter')
  await label('Command delay').fill('30')
  await press('Enter')
  const checkServoSettings = async () => {
    assert.equal(await label('Servo model').inputValue(), 'delay')
    assert.equal(await label('Servo speed').inputValue(), '240')
    assert.equal(await label('Stall torque').inputValue(), '0.800')
    assert.equal(await label('Command delay').inputValue(), '30')
  }
  await select('Control', 'manual')
  await checkServoSettings()
  await label('Fin limit (±)').fill('20')
  await press('Enter')
  const servoSettings = page.locator('.servoSettings')
  assert.deepEqual(await servoSettings.locator('.servoTiming b').allTextContents(), [
    '30 ms',
    '≈ 167 ms',
  ])
  await servoSettings.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await shot('servo-settings')
  const tailHinge = 'Hinge position · Tail fins'
  const trimHinge = 'Hinge position · Trim fins'
  assert.equal(await label(tailHinge).inputValue(), '47')
  await setNumber(tailHinge, 0)
  await setNumber(trimHinge, 100)
  assert.equal(await label(tailHinge + ' slider').inputValue(), '0')
  assert.equal(await label(trimHinge + ' slider').inputValue(), '100')
  await label(tailHinge).evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await label(tailHinge + ' slider').click()
  const pivot = await label(tailHinge).inputValue()
  assert.ok(Number(pivot) > 0 && Number(pivot) < 100)
  await press('ArrowLeft')
  assert.equal(await label('Azimuth').inputValue(), '89')
  assert.equal(await label(tailHinge).inputValue(), pivot)
  await press('ArrowRight')
  const manualSteering = label('Manual steering')
  const manualMode = () => manualSteering.evaluate((el) => el.selectedOptions[0].textContent)
  await press('5')
  assert.equal(await manualMode(), 'Fins ±10°')
  await page.keyboard.down('d')
  assert.equal(await btn('Yaw right').getAttribute('aria-pressed'), 'true')
  assert.equal(await liveLoads.getAttribute('aria-expanded'), 'false')
  await liveAxes.nth(1).getByText('+50%', { exact: true }).waitFor()
  assert.deepEqual(await liveAxes.locator('b').allTextContents(), ['0%', '+50%', '0%'])
  assert.match(await liveAxes.nth(1).getAttribute('title'), /Applied \+50% · Target \+50%/)
  await shot('manual')
  await press('ArrowDown')
  assert.equal(await label('Launch angle').inputValue(), '81')
  await press('ArrowUp')
  assert.equal(await label('Launch angle').inputValue(), '82')
  await setNumber(tailHinge, 22)
  assert.equal(await btn('Yaw right').getAttribute('aria-pressed'), 'true')
  assert.equal(await liveAxes.nth(1).locator('b').innerText(), '+50%')
  await shot('hinges')
  await page.keyboard.up('d')
  await liveAxes.nth(1).getByText('0%', { exact: true }).waitFor()
  await select('Playback speed', '0.5')
  await btn('Launch').click()
  await page.waitForTimeout(650)
  await page.keyboard.down('e')
  await page.waitForTimeout(620)
  assert.match(await page.locator('.rollRate').innerText(), /^Rate \+\d+(?:\.\d)?°\/s$/)
  await page.keyboard.up('e')
  assert.ok(await label(tailHinge).isDisabled())
  assert.ok(await label('Routing · Tail fins').isDisabled())
  await page.keyboard.down('ArrowUp')
  assert.equal(await btn('Pitch up').getAttribute('aria-pressed'), 'true')
  await page.waitForTimeout(180)
  await page.keyboard.up('ArrowUp')
  await page.keyboard.down('ArrowLeft')
  assert.equal(await btn('Yaw left').getAttribute('aria-pressed'), 'true')
  await page.waitForTimeout(180)
  await page.keyboard.up('ArrowLeft')
  assert.equal(await label('Launch angle').inputValue(), '82')
  assert.equal(await label('Azimuth').inputValue(), '90')
  await press('0')
  assert.equal(await manualMode(), 'Fins ±20°')
  await btn('Pause simulation').click()
  const bank = await page.locator('.bank').innerText()
  console.log('Manual controls', bank)
  assert.ok(bank !== 'Roll 0°')
  assert.doesNotMatch(await globe.getAttribute('aria-label'), /roll 0°/)
  assert.notEqual(await readAttitude(), initialAttitude)
  await shot('flying')
  const paused = await label('Flight timeline').inputValue()
  const pausedPeaks = await peaks()
  await btn('Switch to dark theme').click()
  await btn('Switch to light theme').waitFor()
  await checkTheme(true, 'header', '.sidebar', '.transport')
  await check('Paused')
  assert.equal(await label('Flight timeline').inputValue(), paused)
  assert.equal(await page.locator('.bank').innerText(), bank)
  assert.deepEqual(await peaks(), pausedPeaks)
  await page.waitForTimeout(180)
  await shot('dark-main')
  await page.reload()
  await check('Paused')
  await btn('Switch to light theme').waitFor()
  await checkTheme(true, 'header', '.sidebar', '.transport')
  assert.equal(await label('Flight timeline').inputValue(), paused)
  assert.equal(await page.locator('.bank').innerText(), bank)
  assert.equal(await label('Control').inputValue(), 'manual')
  await checkServoSettings()
  assert.equal(await manualMode(), 'Fins ±20°')
  await btn('Settings').click()
  assert.equal(await darkSwitch.isChecked(), true)
  await checkTheme(true, 'dialog')
  await shot('dark-settings')
  await btn('Close').click()
  await btn('Library').click()
  await check('Rocket library')
  await checkTheme(true, 'dialog')
  await shot('dark-library')
  await btn('Close').click()
  await btn('Flight log').click()
  await label('Combined chart time').waitFor()
  await checkTheme(true, 'dialog')
  await shot('dark-overview')
  await btn('Flight data').click()
  const dynamics = page.getByRole('table', { name: 'Rotational dynamics' })
  assert.deepEqual(await dynamics.getByRole('columnheader').allTextContents(), [
    'Body axes',
    'Pitch',
    'Yaw',
    'Roll',
  ])
  const bodyValues = (await dynamics.locator('tbody:first-of-type td').allTextContents()).map(Number)
  assert.equal(bodyValues.length, 9)
  assert.ok(bodyValues.every(Number.isFinite))
  const tensor = dynamics.locator('tbody').filter({ hasText: 'Inertia tensor' })
  const inertia = (await tensor.locator('td').allTextContents()).map(Number)
  assert.equal(inertia.length, 9)
  assert.ok(inertia.every(Number.isFinite))
  assert.ok(inertia[0] > 0 && inertia[4] > 0 && inertia[8] > 0)
  assert.deepEqual([inertia[1], inertia[2], inertia[5]], [inertia[3], inertia[6], inertia[7]])
  const flightConditions = page.getByRole('table', { name: 'Motor and flight conditions' })
  assert.match(await flightConditions.innerText(), /Physics v19/)
  assert.match(await flightConditions.innerText(), /Center of mass altitude/)
  const heights = await flightConditions.getByRole('row', { name: /Altitude at/ }).innerText()
  assert.match(heights, /-?\d+\.\d{2} m relative to field · -?\d+\.\d{2} m ASL/)
  const recordedServo = page.getByRole('group', { name: 'Recorded servo settings' })
  assert.deepEqual(await recordedServo.locator('b').allTextContents(), [
    'Rate + delay',
    '240 °/s',
    '0.8 N·m',
    '30 ms',
  ])
  const servoResponse = page.getByRole('table', { name: 'Servo response' })
  assert.deepEqual(await servoResponse.getByRole('columnheader').allTextContents(), [
    'Control',
    'Requested',
    'Applied',
  ])
  assert.deepEqual(await servoResponse.locator('tbody td:first-child').allTextContents(), [
    'Pitch',
    'Yaw',
    'Roll',
  ])
  const readings = await servoResponse.locator('tbody td:not(:first-child)').allTextContents()
  assert.equal(readings.length, 6)
  for (const value of readings) assert.match(value, /^-?\d+\.\d{2} %$/)
  const sampleValue = (name) =>
    page
      .locator('.sampleReadings dl > div')
      .filter({ has: page.getByText(name, { exact: true }) })
      .locator('dd')
      .innerText()
  assert.match(await sampleValue('Local wind'), /m\/s$/)
  assert.ok(Number.isFinite(Number(await sampleValue('Rotation substeps'))))
  assert.match(await flightConditions.innerText(), /Reference Cd/)
  const graphValue = page.locator('.flight-chart-readout strong')
  await btn('Pressure').click()
  assert.equal(await btn('Pressure').getAttribute('aria-pressed'), 'true')
  assert.equal(await graphValue.innerText(), await sampleValue('Static pressure'))
  assert.match(await graphValue.innerText(), /^\d+\.\d{2} hPa$/)
  await page.waitForTimeout(180)
  await shot('pressure')
  await btn('Rotation').click()
  await btn('Jump to peak').click()
  assert.ok(parseFloat(await graphValue.innerText()) > 0)
  assert.equal(await graphValue.innerText(), await sampleValue('Angular speed'))
  await btn('Roll rate').click()
  await btn('Jump to peak').click()
  assert.equal(await graphValue.innerText(), await sampleValue('Roll rate'))
  await page.locator('.flight-chart-plot').press('Home')
  for (const name of ['Angular speed', 'Roll rate', 'Roll acceleration']) {
    assert.equal(await sampleValue(name), '—')
  }
  await page.locator('.flight-chart-plot').press('ArrowRight')
  assert.equal(await sampleValue('Roll acceleration'), '—')
  await page.locator('.flight-chart-plot').press('ArrowRight')
  assert.match(await sampleValue('Roll acceleration'), /°\/s²$/)
  await page.setViewportSize({ width: 360, height: 780 })
  await btn('Pressure').click()
  await page.waitForTimeout(180)
  await shot('pressure-mobile')
  assert.ok(
    await page.locator('dialog .dialogContent').evaluate((el) => el.scrollWidth <= el.clientWidth),
  )
  await btn('Flex').click()
  const flex = page.getByRole('region', { name: 'Flex and flutter' })
  const replay = flex.getByRole('slider', { name: 'Flex replay sample' })
  await btn('Rewind flex replay').click()
  assert.equal(await replay.inputValue(), '0')
  await btn('Play flex replay').click()
  await page.waitForFunction(() => Number(document.querySelector('.flexScrub input')?.value) >= 2)
  await btn('Pause flex replay').click()
  await replay.press('End')
  assert.equal(await replay.inputValue(), await replay.getAttribute('max'))
  await flex.scrollIntoViewIfNeeded()
  assert.ok((await flex.locator('svg.flexOutline').boundingBox()).height > 95)
  await shot('flex-mobile')
  assert.ok(
    await page.locator('dialog .dialogContent').evaluate((el) => el.scrollWidth <= el.clientWidth),
  )
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await btn('Flow').click()
  await page.getByRole('region', { name: 'Recorded fin wake' }).waitFor()
  const channel = page.getByRole('region', { name: '2D flow demonstration' })
  const field = channel.locator('canvas')
  const flowButton = (name) => channel.getByRole('button', { name, exact: true })
  const painted = () => field.evaluate((el) => el.toDataURL())
  const waitForPaint = async (prior) => {
    await page.waitForFunction((image) => {
      const canvas = document.querySelector('.flowDemo canvas')
      return canvas?.getAttribute('aria-busy') === 'false' && canvas.toDataURL() !== image
    }, prior)
  }
  await channel.locator('canvas[aria-busy="false"]').waitFor()
  assert.ok(await btn('Play flow').isVisible())
  assert.equal(await flowButton('Flight angle').getAttribute('aria-pressed'), 'true')
  assert.match(await field.getAttribute('aria-label'), /Astra X1/)
  const firstStep = Number(await field.getAttribute('data-ticks'))
  const speedFrame = await painted()
  await flowButton('Pressure').click()
  await waitForPaint(speedFrame)
  const pressureFrame = await painted()
  await flowButton('Vorticity').click()
  await waitForPaint(pressureFrame)
  assert.equal(Number(await field.getAttribute('data-ticks')), firstStep)
  const initialFlow = await painted()
  await btn('Step flow').click()
  await waitForPaint(initialFlow)
  assert.equal(Number(await field.getAttribute('data-ticks')), firstStep + 1)
  const stepped = await painted()
  await btn('Reset flow').click()
  await waitForPaint(stepped)
  assert.equal(await painted(), initialFlow)
  await flowButton('Cylinder').click()
  await waitForPaint(initialFlow)
  const cylinder = await painted()
  assert.match(await field.getAttribute('aria-label'), /fixed cylinder/)
  await flowButton('Axial').click()
  await waitForPaint(cylinder)
  assert.match(await field.getAttribute('aria-label'), /Astra X1/)
  await flowButton('Flight angle').click()
  await page.locator('.flight-chart-plot').press('Home')
  await channel.getByText(/Axial reference/).waitFor()
  await page.locator('.flight-chart-plot').press('End')
  await channel.locator('canvas[aria-busy="false"]').waitFor()
  assert.equal(await painted(), initialFlow)
  await btn('Play flow').click()
  await channel.scrollIntoViewIfNeeded()
  await waitForPaint(initialFlow)
  await page.waitForTimeout(500)
  await shot('flow-mobile')
  assert.ok(
    await page.locator('dialog .dialogContent').evaluate((el) => el.scrollWidth <= el.clientWidth),
  )
  await btn('Component loads').click()
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await check('Local g')
  await check('Tail fins')
  const partPeak = page.locator('.componentPeak').first()
  await partPeak.click()
  assert.equal(await partPeak.getAttribute('aria-current'), 'time')
  assert.equal(
    await partPeak.locator('span').innerText(),
    await page
      .locator('.componentTable tr:has([aria-current="time"]) td:nth-child(3)')
      .first()
      .innerText(),
  )
  await shot('component-mobile')
  assert.ok(
    await page.locator('dialog .dialogContent').evaluate((el) => el.scrollWidth <= el.clientWidth),
  )
  await page.setViewportSize({ width: 1360, height: 850 })
  await shot('loads')
  await btn('Fin loads').click()
  const dialog = page.getByRole('dialog')
  await btn('Jump to peak').click()
  const finValue = () => dialog.locator('.flight-chart-readout strong').innerText()
  const maxFin = parseFloat(await finValue())
  assert.ok(maxFin > 0)
  const finTime = await dialog.getByRole('slider').getAttribute('aria-valuenow')
  const highFin = dialog.locator('.finTable .mostLoaded td:nth-child(3)').first()
  assert.equal(Math.abs(parseFloat(await highFin.innerText())), maxFin)
  const hingeRow = dialog.locator('.finTable .mostLoaded').first()
  const hingeText = await hingeRow.locator('.hingeMoment').innerText()
  const loadText = await hingeRow.locator('.servoLoad').innerText()
  assert.ok(Math.abs(parseFloat(hingeText)) > 0 && hingeText.endsWith(' N·m'))
  assert.ok(loadText.endsWith('%'))
  await shot('fin-loads')
  await dialog.locator('.finPeak').first().click()
  await btn('Lateral g').click()
  await btn('Jump to peak').click()
  assert.ok(parseFloat(await finValue()) > 0)
  await btn('Max fin').click()
  await btn('Jump to peak').click()
  await page.setViewportSize({ width: 360, height: 780 })
  await page.waitForTimeout(220)
  await highFin.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await shot('fin-mobile')
  assert.ok(await dialog.locator('.dialogContent').evaluate((el) => el.scrollWidth <= el.clientWidth))
  await page.setViewportSize({ width: 1360, height: 850 })
  const saved = page.waitForEvent('download')
  await btn('Export CSV').click()
  const result = await saved
  const csv = await (await import('node:fs/promises')).readFile(await result.path(), 'utf8')
  const [header, firstSample] = csv.split(/\r?\n/, 2)
  for (const field of [
    'servo_model',
    'servo_speed_deg_s',
    'command_delay_ms',
    'pitch_requested',
    'yaw_requested',
    'roll_requested',
    'static_pressure_Pa',
    'rotation_speed_deg_s',
    'roll_rate_deg_s',
    'roll_accel_deg_s2',
    'physics_version',
    'simulate_fin_loss',
    'contact_time_s',
    'crossflow_x_N',
    'crossflow_y_N',
    'crossflow_z_N',
    'center_of_mass_altitude_m',
    'Tail fins 1 root moment [N·m]',
    'Tail fins 1 root limit [N·m]',
    'servo_stall_torque_N_m',
    'Tail fins 1 hinge position [%]',
    'Tail fins 1 hinge moment [N·m]',
    'Tail fins 1 servo demand [%]',
    'Tail fins 1 wake pressure ratio',
    'Tail fins 1 wake angle [deg]',
  ]) {
    assert.ok(header.includes('"' + field + '"'), 'Missing CSV field ' + field)
  }
  assert.match(firstSample, /,"delay",240,30,/)
  assert.ok(csv.includes('site_latitude_deg') && csv.includes('site_longitude_deg'))
  assert.ok(csv.includes('bank_deg') && csv.includes('Tail fins 1 [deg]'))
  assert.ok(csv.includes('lateral_g') && csv.includes('Tail fins 1 normal [N]'))
  assert.ok(
    csv.includes('curve_thrust_N') && csv.includes('impulse_N_s') && csv.includes('load_mass_kg'),
  )
  await btn('View in simulator').click()
  assert.equal(await label('Flight timeline').inputValue(), finTime)
  await btn('Live fin loads').click()
  assert.ok((await btn('Live fin loads').innerText()).includes(maxFin.toFixed(3)))
  assert.equal(await liveLoads.getAttribute('aria-expanded'), 'true')
  const finPeaks = liveLoads.locator('.statPeak .peakLabel + span')
  assert.equal(await finPeaks.count(), 2)
  assert.equal(parseFloat(await finPeaks.first().textContent()), maxFin)
  await page.locator('.finDetails .mostLoaded').first().waitFor()
  assert.ok(
    (await page.locator('.finDetails .hingeMoment').allTextContents()).includes(
      hingeText.replace(' N·m', ''),
    ),
  )
  assert.ok((await page.locator('.finDetails .servoLoad').allTextContents()).includes(loadText))
  await shot('live-loads')
  await btn('Full view').click()
  await btn('Exit full view').waitFor()
  await checkTheme(true, '.transport')
  await shot('dark-live-full')
  await btn('Exit full view').click()
  await btn('Field map').click()
  for (const [width, height] of [
    [1526, 1344],
    [1280, 720],
    [1024, 768],
    [851, 640],
    [360, 780],
    [375, 667],
  ]) {
    await page.setViewportSize({ width, height })
    await page.waitForTimeout(180)
    await checkTelemetryLayout()
    await shot('live-' + width)
    assert.ok(
      await page.locator('.finDetails').evaluate((el) => el.scrollWidth <= el.clientWidth),
      'Hinge readings overflow at ' + width,
    )
    const controls = await page.locator('.finConsole').boundingBox()
    const dial = await page.locator('.attitudeCue').boundingBox()
    const deploy = (await page.locator('.deploy').isVisible())
      ? await page.locator('.deploy').boundingBox()
      : null
    if (deploy)
      assert.ok(deploy.y + deploy.height <= dial.y, `Deploy overlaps attitude at ${width}×${height}`)
    assert.ok(
      await liveLoads.evaluate((el) => el.scrollWidth <= el.clientWidth),
      `Fin readouts overflow at ${width}×${height}`,
    )
    const checkMap = async (state) => {
      const map = await page.locator('.fieldMap').boundingBox()
      assert.ok(
        map.x >= controls.x + controls.width || map.y + map.height <= controls.y,
        `The load panel overlaps the ${state} field map at ${width}×${height}`,
      )
    }
    assert.ok(dial.y + dial.height <= controls.y, `Load panel overlaps dial at ${width}×${height}`)
    const verticalSpeed = await page.locator('.attitudeCue div').last().boundingBox()
    assert.ok(
      verticalSpeed.y + verticalSpeed.height <= controls.y,
      `Hidden vertical speed at ${width}×${height}`,
    )
    await checkMap('small')
    await btn('Expand field map').click()
    await shot('live-map-' + width)
    await checkMap('expanded')
    await btn('Collapse field map').click()
    if (width === 360) {
      assert.equal(await btn('Switch to light theme').isVisible(), false)
      await checkTheme(true, 'header', '.transport')
      await btn('Settings').click()
      assert.equal(await darkSwitch.isChecked(), true)
      await shot('dark-settings-mobile')
      await darkSwitch.click()
      assert.equal(await darkSwitch.isChecked(), false)
      await checkTheme(false, 'dialog')
      await btn('Close').click()
      await checkTheme(false, 'header', '.transport')
      assert.equal(await label('Flight timeline').inputValue(), finTime)
    }
  }
  await btn('Live fin loads').click()
  await page.setViewportSize({ width: 1360, height: 850 })
  await btn('Switch to dark theme').waitFor()
  console.log('Desktop and mobile themes, persistence and paused flight state OK')
  console.log('Launch coordinates, fin loads, peak navigation and replay OK')
  await btn('Reset flight').click()
  await select('Manual steering', 'angle')
  const stepSize = label('Angle step')
  const angleRow = (i) => page.locator('.angleReadings .finAxis').nth(i).locator('b').allTextContents()
  assert.equal(await stepSize.inputValue(), '60')
  await press('w')
  assert.deepEqual(await angleRow(0), ['+82°00′', '+83°00′'])
  await select('Angle step', '1')
  await page.keyboard.down('s')
  await page.keyboard.down('s')
  await page.keyboard.up('s')
  assert.deepEqual(await angleRow(0), ['+82°00′', '+82°59′'])
  await btn('Roll clockwise').click()
  assert.deepEqual(await angleRow(2), ['0°00′', '+0°01′'])
  await btn('Hold here').click()
  assert.deepEqual(await angleRow(0), ['+82°00′', '+82°00′'])
  await press('7')
  assert.equal(await stepSize.inputValue(), '60')
  await btn('Pitch up').click()
  await btn('Launch').click()
  await check('Powered')
  await page.waitForTimeout(550)
  await btn('Pause simulation').click()
  assert.equal((await angleRow(0))[1], '+83°00′')
  const heldTime = await label('Flight timeline').inputValue()
  await page.reload()
  await check('Paused')
  assert.equal(await manualMode(), 'Angle hold')
  assert.equal((await angleRow(0))[1], '+83°00′')
  await shot('angle-hold')
  const pathsButton = btn('Predicted paths')
  const rocketPath = page.getByRole('switch', { name: 'Rocket forecast', exact: true })
  const balloonPath = page.getByRole('switch', { name: 'Balloon paths', exact: true })
  const seenPaths = (selector) =>
    page.locator(selector).evaluate((canvas) => {
      const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
      let cyan = 0,
        gold = 0,
        x = 0
      const marks = [0, 0, 0]
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i] === 83 && pixels[i + 1] === 232 && pixels[i + 2] === 255) {
          cyan++
          x += (i / 4) % canvas.width
        }
        if (pixels[i] === 255 && pixels[i + 1] === 210 && pixels[i + 2] === 100) gold++
        const rgb = (pixels[i] << 16) | (pixels[i + 1] << 8) | pixels[i + 2]
        if (rgb === 0xff5353) marks[0]++
        if (rgb === 0xffd43b) marks[1]++
        if (rgb === 0x42e58e) marks[2]++
      }
      return { cyan, gold, x, marks }
    })
  const overlay = '.surface canvas:last-child'
  await select('Camera', 'Trajectory')
  await pathsButton.click()
  assert.equal(await rocketPath.isChecked(), false)
  assert.equal(await balloonPath.isChecked(), false)
  await rocketPath.click()
  await page.waitForTimeout(390)
  const singleLayer = await seenPaths(overlay)
  assert.ok(singleLayer.cyan > 10 && !singleLayer.gold)
  assert.ok(singleLayer.marks.every(Boolean), JSON.stringify(singleLayer))
  await balloonPath.click()
  await page.waitForTimeout(230)
  await shot('paths-menu')
  await press('Escape')
  assert.equal(await pathsButton.getAttribute('aria-expanded'), 'false')
  const combined = await seenPaths(overlay)
  assert.ok(combined.cyan > 10 && combined.gold > 3, JSON.stringify(combined))
  await press('d')
  await page.waitForTimeout(480)
  assert.notEqual((await seenPaths(overlay)).x, combined.x)
  assert.equal(await label('Flight timeline').inputValue(), heldTime)
  await shot('paths-turn')
  await btn('Expand field map').click()
  await page.waitForTimeout(180)
  await shot('paths-map')
  const projected = await seenPaths('.fieldMap canvas')
  assert.ok(projected.cyan && projected.gold, JSON.stringify(projected))
  assert.ok(projected.marks.every(Boolean), JSON.stringify(projected))
  await btn('Collapse field map').click()
  await page.reload()
  await check('Paused')
  await btn('Settings').click()
  assert.ok((await rocketPath.isChecked()) && (await balloonPath.isChecked()))
  await rocketPath.click()
  await btn('Close').click()
  await page.waitForTimeout(220)
  const onlyBalloons = await seenPaths(overlay)
  assert.ok(!onlyBalloons.cyan && onlyBalloons.gold)
  assert.ok(onlyBalloons.marks.every(Boolean), JSON.stringify(onlyBalloons))
  await page.setViewportSize({ width: 375, height: 667 })
  await pathsButton.click()
  await shot('paths-phone')
  await balloonPath.click()
  await press('Escape')
  await page.setViewportSize({ width: 1360, height: 850 })
  await select('Camera', 'Follow')
  await page.waitForTimeout(180)
  assert.deepEqual(await seenPaths(overlay), { cyan: 0, gold: 0, x: 0, marks: [0, 0, 0] })
  console.log('Forecast layers, steering redraw, map, reload and compact toggles OK')
  await btn('Flight log').click()
  await btn('Flight data').click()
  assert.ok(
    (await dialog.getByRole('table', { name: 'Manual angle control' }).innerText()).includes('+83°00′'),
  )
  await btn('Close').click()
  await liveLoads.click()
  for (const [width, height] of [
    [851, 640],
    [360, 780],
    [375, 667],
  ]) {
    await page.setViewportSize({ width, height })
    await page.waitForTimeout(150)
    await shot('angle-' + width)
    assert.ok(await page.locator('.finConsole').evaluate((el) => el.scrollWidth <= el.clientWidth))
    assert.ok(
      await page
        .locator('.angleReadings .finAxis')
        .evaluateAll(
          (rows) => rows.length === 3 && rows.every((r) => r.scrollWidth <= r.clientWidth + 1),
        ),
    )
  }
  await page.setViewportSize({ width: 1360, height: 850 })
  await liveLoads.click()
  await select('Manual steering', 'fins')
  assert.equal(await label('Flight timeline').inputValue(), heldTime)
  assert.equal(await stepSize.count(), 0)
  await btn('Reset flight').click()
  console.log('Manual angle steps, hold, mobile layout, reload and mode switching OK')
  await select('Control', 'off')
  await select('Playback speed', '25')
  await btn('Launch').click()
  await check('Landed')
  const endTime = await label('Flight timeline').inputValue()
  const finalPeaks = await peaks()
  assert.equal(finalPeaks[0], await telemetry.locator('.statValue').last().textContent())
  assert.ok(
    parseFloat(finalPeaks[1]) > parseFloat(await telemetry.locator('.statValue').nth(1).innerText()),
  )
  assert.match(await apexTime.innerText(), /^T\+\d+\.\d\d s$/)
  assert.ok(Number(endTime) > 10)
  await page.reload()
  await check('Landed')
  await checkTheme(false, 'header', '.sidebar', '.transport')
  await check('Touchdown')
  assert.deepEqual(await peaks(), finalPeaks)
  await btn('Jump to start').click()
  assert.deepEqual(await peaks(), ['0.2 m', '0.0 m/s', '1.00 g', '0.0 m'])
  assert.equal(await apexTime.innerText(), 'Pending')
  await btn('Jump to latest frame').click()
  assert.deepEqual(await peaks(), finalPeaks)
  await btn('Show Speed curve').click()
  assert.equal(await timeline.locator('polyline').count(), 2)
  await btn('Show Speed curve').click()
  assert.equal(await timeline.locator('polyline').count(), 3)
  await label('Flight timeline').hover()
  const preview = timeline.locator('.tracePreview')
  assert.equal(await preview.locator('b').count(), 3)
  assert.equal(await label('Flight timeline').inputValue(), endTime)
  await page.mouse.move(300, 300)
  await shot('landed')
  assert.equal(await label('Flight timeline').inputValue(), endTime)
  assert.equal(await label('Playback speed').inputValue(), '25')
  console.log('Settings and last landing restored')
  await select('Camera', 'Trajectory')
  await page.waitForTimeout(200)
  await shot('trajectory')
  await btn('Flight log').click()
  assert.equal(await btn('Overview').getAttribute('aria-pressed'), 'true')
  assert.equal(await dialog.locator('polyline').count(), 3)
  await label('Combined chart time').fill('1.21')
  assert.match(
    await label('Combined chart time').getAttribute('aria-valuetext'),
    /^1\.21 s, Altitude .*Speed .*G-load /,
  )
  assert.equal(await dialog.locator('.traceLegend strong').count(), 3)
  await shot('overview')
  await page.setViewportSize({ width: 360, height: 780 })
  await page.waitForTimeout(120)
  await shot('overview-phone')
  assert.ok(await dialog.locator('.dialogContent').evaluate((el) => el.scrollWidth <= el.clientWidth))
  await page.setViewportSize({ width: 1360, height: 850 })
  await btn('View in simulator').click()
  assert.equal(await label('Flight timeline').inputValue(), '1.21')
  await btn('Flight log').click()
  await btn('Impulse').click()
  await btn('Jump to peak').click()
  assert.equal(await finValue(), '29.73 N·s')
  assert.equal(await dialog.getByRole('slider').getAttribute('aria-valuenow'), '2')
  await check('29.73 / 29.73 N·s')
  await btn('Thrust').click()
  await btn('Jump to peak').click()
  assert.equal(await dialog.getByRole('slider').getAttribute('aria-valuenow'), '0.09')
  await check('32.00 N at 0.08 s')
  await btn('Airspeed').click()
  await btn('Jump to peak').click()
  assert.ok(parseFloat(await finValue()) > 0)
  await btn('G-load').click()
  await btn('Jump to peak').click()
  assert.equal(await finValue(), finalPeaks[2])
  assert.equal(await dialog.locator('.loadSummary b').last().innerText(), await finValue())
  await shot('motor-log')
  await btn('Events').click()
  await page.getByRole('button', { name: /Main deployed/ }).click()
  await btn('View in simulator').click()
  await label('Flight timeline').fill('10')
  await select('Camera', 'Close-up')
  await page.waitForTimeout(200)
  await shot('chute')
  await select('Camera', 'Trajectory')
  await label('Flight timeline').fill('1.2')
  await page.waitForTimeout(150)
  const replayBearing = await bearing()
  const replayAttitude = await readAttitude()
  const replayGlobe = await globe.innerHTML()
  const scrubTime = await label('Flight timeline').inputValue()
  await page.mouse.move(670, 400)
  await page.mouse.down()
  await page.mouse.move(840, 545, { steps: 5 })
  await page.mouse.up()
  assert.equal(await label('Flight timeline').inputValue(), scrubTime)
  await page.waitForTimeout(250)
  assert.notEqual(await bearing(), replayBearing)
  assert.equal(await readAttitude(), replayAttitude)
  assert.equal(await globe.innerHTML(), replayGlobe)
  await shot('orbit-replay')
  console.log('Rocket attitude stable through orbit and free look')
  await btn('Play simulation').click()
  await page.mouse.move(840, 545)
  await page.mouse.down()
  await page.mouse.move(655, 465, { steps: 5 })
  await page.mouse.up()
  await btn('Pause simulation').click()
  assert.ok(Number(await label('Flight timeline').inputValue()) > Number(scrubTime))
  console.log('Flight, timeline and CSV OK')
  await btn('Reset flight').click()
  await select('Camera', 'Follow')
  await btn('Import files').click()
  const libraryItems = page.locator('.libraryItem')
  const imports = page.locator('.libraryImports .libraryItem')
  const modelName = page.locator('.modelCard b')
  await btn('Rockets (3)').waitFor()
  const bundledRockets = await libraryItems.allInnerTexts()
  for (const file of ['astra-x1.ork', 'kestrel.ork', 'nimbus-xl.ork']) await checkDownload(file)
  await page.getByRole('button', { name: /^Motors \(/ }).click()
  const bundledMotors = await libraryItems.allInnerTexts()
  await checkDownload('motors.eng')
  console.log('Example downloads OK')
  await label('Rocket and motor files').setInputFiles([
    'public/examples/kestrel.ork',
    'public/examples/motors.eng',
  ])
  await check('Rockets (4)')
  await shot('import')
  await imports.locator('button:first-child').click()
  assert.equal(await modelName.innerText(), 'Kestrel')
  await btn('Import files').click()
  await label('Rocket and motor files').setInputFiles({
    name: 'bad.ork',
    mimeType: 'text/plain',
    buffer: Buffer.from('invalid'),
  })
  await page.getByRole('alert').waitFor()
  // The newer copy has the same name as both the selected rocket and a bundled example.
  await label('Rocket and motor files').setInputFiles([
    'public/examples/kestrel.ork',
    'public/examples/nimbus-xl.ork',
  ])
  await check('Rockets (6)')
  const copies = imports.filter({ hasText: 'Kestrel' })
  const removeNewest = copies.first().getByRole('button', { name: /^Remove / })
  assert.deepEqual(await copies.locator('.librarySource').allTextContents(), [
    'Import 2 · kestrel.ork',
    'Import 1 · kestrel.ork',
  ])
  await page.setViewportSize({ width: 360, height: 780 })
  await shot('library-mobile')
  assert.ok(await dialog.locator('.dialogContent').evaluate((el) => el.scrollWidth <= el.clientWidth))
  assert.ok(await removeNewest.isVisible())
  await removeNewest.click()
  await shot('library-confirm')
  await btn('Cancel').click()
  assert.equal(await copies.count(), 2)
  await page.setViewportSize({ width: 1360, height: 850 })
  await removeNewest.click()
  await btn('Remove').click()
  await check('Rockets (5)')
  assert.equal(await copies.count(), 1)
  await btn('Close').click()
  await page.reload()
  assert.equal(await modelName.innerText(), 'Kestrel')
  await btn('Library').click()
  await btn('Rockets (5)').waitFor()
  assert.equal(await copies.count(), 1)
  await btn('Motors (6)').click()
  assert.equal(await imports.getByRole('button', { name: /^Remove / }).count(), 3)
  await btn('Clear imported motors').click()
  await btn('Clear all').click()
  await check('Motors (3)')
  assert.deepEqual(await libraryItems.allInnerTexts(), bundledMotors)
  await btn('Rockets (5)').click()
  assert.equal(await copies.count(), 1)
  assert.equal(await modelName.innerText(), 'Kestrel')
  await btn('Clear imported rockets').click()
  await btn('Clear all').click()
  await check('Rockets (3)')
  assert.deepEqual(await libraryItems.allInnerTexts(), bundledRockets)
  await btn('Close').click()
  assert.equal(await modelName.innerText(), 'Astra X1')
  await page.reload()
  assert.equal(await modelName.innerText(), 'Astra X1')
  await btn('Library').click()
  for (const [tab, bundled] of [
    ['Rockets', bundledRockets],
    ['Motors', bundledMotors],
  ]) {
    await btn(tab + ' (3)').click()
    assert.deepEqual(await libraryItems.allInnerTexts(), bundled)
    assert.equal(await libraryItems.getByRole('button', { name: /^Remove / }).count(), 0)
    assert.equal(await btn('Clear imported ' + tab.toLowerCase()).count(), 0)
  }
  await btn('Close').click()
  console.log('Import, duplicate removal, per-tab clearing and setup fallback OK')
  // Remove both parts while viewing a flight. Its original setup must survive
  // reload for replay without becoming selectable again in the library.
  await btn('Import files').click()
  await label('Rocket and motor files').setInputFiles([
    'public/examples/kestrel.ork',
    'public/examples/motors.eng',
  ])
  await imports.locator('.librarySelect').click()
  const recordedMotor = await label('Motor').inputValue()
  await select('Playback speed', '0.5')
  await btn('Launch').click()
  await check('Powered')
  await btn('Pause simulation').click()
  const recordedTime = await label('Flight timeline').inputValue()
  await btn('Library').click()
  await btn('Clear imported rockets').click()
  await btn('Clear all').click()
  await btn('Motors (6)').click()
  await btn('Clear imported motors').click()
  await btn('Clear all').click()
  await btn('Close').click()
  await page.reload()
  await check('Paused')
  assert.equal(await modelName.innerText(), 'Kestrel')
  assert.equal(await label('Motor').inputValue(), recordedMotor)
  assert.equal(await label('Flight timeline').inputValue(), recordedTime)
  await btn('Reset flight').click()
  assert.equal(await modelName.innerText(), 'Astra X1')
  await page.reload()
  await btn('Flight log').click()
  assert.match(await label('Recorded flight').locator('option:checked').innerText(), /Kestrel/)
  await btn('View in simulator').click()
  assert.equal(await label('Motor').inputValue(), recordedMotor)
  await btn('Library').click()
  await btn('Rockets (3)').waitFor()
  await btn('Motors (3)').waitFor()
  await btn('Close').click()
  console.log('Replay after removing an active rocket and motor OK')
  await btn('Settings').click()
  await btn('Restore defaults').click()
  // Align a distant balloon with a close-up airframe. Removing the balloon
  // must change the surrounding sky but leave the opaque rocket center intact.
  await select('Launch type', 'air')
  await label('Start altitude').fill('150')
  await press('Enter')
  await select('Camera', 'Close-up')
  await page.getByRole('button', { name: /Sky targets/ }).click()
  assert.equal(await label('Speed').getAttribute('max'), '5000')
  await setNumber('Speed', 4999.9)
  assert.equal(await label('Speed').inputValue(), '4999.9')
  await setNumber('Speed', 5000.1)
  assert.equal(await label('Speed').inputValue(), '5000.0')
  await setNumber('Speed', 3)
  await setNumber('Altitude', 450)
  await setNumber('Target azimuth', 90)
  await setNumber('Direct distance', 500)
  assert.equal(await label('Radius').inputValue(), '400.0')
  await btn('East / North').click()
  assert.equal(await label('East').inputValue(), '400.0')
  assert.equal(await label('North').inputValue(), '0.0')
  await setNumber('East', -300)
  await setNumber('North', 400)
  await btn('Radius & angle').click()
  assert.equal(await label('Radius').inputValue(), '500.0')
  assert.equal(await label('Target azimuth').inputValue(), '323.1')
  assert.equal(await label('Travel bearing').inputValue(), '270')
  await btn('East / North').click()
  for (const [field, value] of [
    ['Altitude', '184'],
    ['East', '70'],
    ['North', '211'],
  ]) {
    await label(field).fill(value)
    await press('Enter')
  }
  await page.waitForTimeout(300)
  await shot('depth')
  const scene = await page.locator('.surface').boundingBox()
  async function center(width) {
    return page.screenshot({
      clip: {
        x: Math.floor(scene.x + (scene.width - width) / 2),
        y: Math.floor(scene.y + (scene.height - width) / 2),
        width,
        height: width,
      },
    })
  }
  const foreground = await center(8),
    surroundings = await center(90)
  await btn('Remove balloon 1').click()
  await page.waitForTimeout(300)
  assert.deepEqual(await center(8), foreground)
  assert.notDeepEqual(await center(90), surroundings)
  console.log('Distant balloon occluded by the rocket in WebGL')
  await btn('Settings').click()
  await btn('Restore defaults').click()
  await label('Launch angle').fill('90')
  await press('Enter')
  await btn('East / North').click()
  for (const [field, value] of [
    ['Altitude', '25'],
    ['Speed', '0'],
    ['East', '0'],
    ['North', '0'],
  ]) {
    await label(field).fill(value)
    await press('Enter')
  }
  await select('Playback speed', '1')
  await btn('Launch').click()
  await check('Balloon 1 popped')
  await btn('Pause simulation').click()
  await shot('popped')
  await btn('Flight log').click()
  await page.getByRole('button', { name: /Balloon 1 popped/ }).click()
  await btn('View in simulator').click()
  const contactTime = await label('Flight timeline').inputValue()
  await check('Balloon 1 popped')
  await label('Flight timeline').fill('0.1')
  assert.equal(await page.getByText('Balloon 1 popped', { exact: true }).count(), 0)
  await label('Flight timeline').fill(contactTime)
  await check('Balloon 1 popped')
  await page.reload()
  await check('Balloon 1 popped')
  await select('Camera', 'Chase')
  await page.waitForTimeout(300)
  const behind = await front()
  await dragView()
  assert.deepEqual(await front(), behind)
  await btn('Unlock camera').click()
  await dragView()
  assert.notDeepEqual(await front(), behind)
  await btn('Lock camera').click()
  await page.waitForTimeout(200)
  assert.deepEqual(await front(), behind)
  console.log('Balloon contact, replay, reload, and camera locks OK')
  await btn('Settings').click()
  await btn('Restore defaults').click()
  await page.getByRole('button', { name: /Sky targets/ }).click()
  for (const [width, height] of [
    [1280, 720],
    [390, 844],
    [360, 780],
  ]) {
    await page.setViewportSize({ width, height })
    await page.waitForTimeout(300)
    await shot(width)
    assert.equal(await page.evaluate(() => document.body.scrollWidth), width)
  }
  await btn('Setup').click()
  await select('Launch type', 'air')
  await label('Start altitude').fill('150')
  await press('Enter')
  await page.getByRole('button', { name: /Recovery/ }).click()
  await select('Parachutes', 'dual')
  await btn('Close setup').click()
  await btn('Launch').click()
  await check('Powered')
  await btn('Drogue').click()
  await page.locator('.state').getByText('Drogue', { exact: true }).waitFor()
  await btn('Deploy main').click()
  await check('Main')
  await shot('mobile-chute')

  // A bundled motor shares this designation. The archive's distinct curve must win.
  await page.setViewportSize({ width: 1360, height: 850 })
  await btn('Settings').click()
  await btn('Restore defaults').click()
  const demoFinSet = (chord, offset, count = 4) => `<freeformfinset>
    <name>Demo fins</name><fincount>${count}</fincount>
    <axialoffset method="bottom">${offset}</axialoffset>
    <finpoints>
      <point x="0" y="0"/><point x="0" y="0.04"/>
      <point x="${chord}" y="0.04"/><point x="${chord}" y="0"/>
    </finpoints>
  </freeformfinset>`
  const embedded = zipSync({
    'rocket.ork': strToU8(`<openrocket><rocket><name>Embedded demo</name>
      <subcomponents><stage><subcomponents><bodytube>
        <length>0.5</length><radius>0.02</radius><overridemass>0.1</overridemass>
        <motormount><motor>
          <manufacturer>R7</manufacturer><designation>C6</designation><digest>abc123</digest>
          <diameter>0.018</diameter><length>0.07</length>
        </motor></motormount>
        <subcomponents>${demoFinSet(0.1, -0.025)}${demoFinSet(0.025, 0)}</subcomponents>
      </bodytube></subcomponents></stage></subcomponents>
    </rocket></openrocket>`),
    'thrustcurves/abc123.rse': strToU8(`<engine-database><engine-list>
      <engine mfg="R7" code="C6" dia="18" len="70" initWt="24" propWt="12"
              auto-calc-mass="0" auto-calc-cg="false">
        <data><eng-data t="0" f="9" m="24" cg="35"/><eng-data t="1" f="0" m="12" cg="30"/></data>
      </engine>
    </engine-list></engine-database>`),
  })
  await btn('Import files').click()
  await label('Rocket and motor files').setInputFiles({
    name: 'embedded-demo.ork',
    mimeType: 'application/zip',
    buffer: Buffer.from(embedded),
  })
  await imports.locator('.librarySelect').filter({ hasText: 'Embedded demo' }).click()
  const selectedMotor = label('Motor').locator('option:checked')
  assert.equal(await selectedMotor.innerText(), 'R7 C6 · From .ork')
  assert.deepEqual(await motorDetails.locator('summary b').allTextContents(), ['4.5 N·s', '9 N'])
  const guidance = page.getByRole('button', { name: /Guidance/ })
  if ((await guidance.getAttribute('aria-expanded')) === 'false') await guidance.click()
  await select('Control', 'off')
  const finLoss = page.getByRole('switch', { name: 'Simulate fin loss', exact: true })
  assert.equal(await finLoss.isChecked(), true)
  await finLoss.click()
  await select('Control', 'manual')
  assert.equal(await finLoss.isChecked(), false)
  const frontSet = page.getByRole('checkbox', { name: /Demo fins \(1\)/ })
  const trailingSet = page.getByRole('checkbox', { name: /Demo fins \(2\)/ })
  const trailingNote = page.locator('.sidebar').getByText(/sits along the trailing edge/i)
  const linked = page.getByRole('switch', { name: 'Model as trailing edge', exact: true })
  assert.equal(await linked.count(), 0)
  assert.equal(await frontSet.isChecked(), true)
  assert.equal(await trailingSet.isChecked(), true)
  const frontHinge = 'Hinge position · Demo fins (1)'
  const rearHinge = 'Hinge position · Demo fins (2)'
  await setNumber(frontHinge, 0)
  await setNumber(rearHinge, 84)
  await frontSet.uncheck()
  assert.equal(await label(frontHinge).count(), 0)
  assert.equal(await label(rearHinge).inputValue(), '84')
  assert.equal(await trailingSet.isChecked(), true)
  await trailingNote.waitFor()
  assert.equal(await linked.isChecked(), true)
  await positions.click()
  await setNumber('Fin shift · Demo fins (1)', -25)
  assert.equal(await linked.count(), 0)
  assert.equal(await label('Fin shift · Demo fins (2)').inputValue(), '0')
  assert.equal(await label(rearHinge).inputValue(), '84')
  assert.equal(await selectedMotor.innerText(), 'R7 C6 · From .ork')
  await btn('Reset position · Demo fins (1)').click()
  await positions.click()
  await trailingNote.waitFor()
  await linked.click()
  assert.match(await trailingNote.innerText(), /independently/)
  await page.reload()
  assert.equal(await modelName.innerText(), 'Embedded demo')
  assert.equal(await selectedMotor.innerText(), 'R7 C6 · From .ork')
  assert.equal(await finLoss.isChecked(), false)
  assert.equal(await frontSet.isChecked(), false)
  assert.equal(await trailingSet.isChecked(), true)
  assert.equal(await label(rearHinge).inputValue(), '84')
  await frontSet.check()
  assert.equal(await label(frontHinge).inputValue(), '0')
  await frontSet.uncheck()
  await trailingNote.waitFor()
  assert.equal(await linked.isChecked(), false)
  console.log('Embedded motor, fin loss setting and trailing edge selection persisted OK')

  // A fixed set sharing the two control sets' name must have its own
  // label, even though only the freeform sets appear in the checklist.
  const mixed = zipSync({
    'rocket.ork': strToU8(`<openrocket><rocket><name>Mixed panels</name>
      <subcomponents><stage><subcomponents><bodytube>
        <length>0.5</length><radius>0.02</radius><overridemass>0.1</overridemass>
        <subcomponents>
          ${demoFinSet(0.05, -0.3)}
          <trapezoidfinset>
            <name>Demo fins</name><fincount>4</fincount>
            <axialoffset method="bottom">-0.025</axialoffset>
            <rootchord>0.1</rootchord><tipchord>0.1</tipchord><height>0.04</height>
          </trapezoidfinset>
          ${demoFinSet(0.025, 0)}
        </subcomponents>
      </bodytube></subcomponents></stage></subcomponents>
    </rocket></openrocket>`),
  })
  await btn('Import files').click()
  await label('Rocket and motor files').setInputFiles({
    name: 'mixed.ork',
    mimeType: 'application/zip',
    buffer: Buffer.from(mixed),
  })
  await imports.locator('.librarySelect').filter({ hasText: 'Mixed panels' }).click()
  await select('Control', 'manual')
  assert.equal(await label(frontHinge).inputValue(), '47')
  assert.equal(await label(rearHinge).inputValue(), '47')
  assert.equal(await frontSet.isChecked(), true)
  assert.equal(await trailingSet.isChecked(), true)
  assert.match(
    await trailingNote.innerText(),
    /Demo fins \(2\) sits along the trailing edge of Demo fins \(3\)/,
  )
  console.log('Mixed fixed and moving panels with duplicate names OK')

  // A single pair has no hinge projection on one transverse axis. The
  // same live/log readout applies after two opposite blades separate.
  const pair = zipSync({
    'rocket.ork': strToU8(`<openrocket><rocket><name>Pair demo</name>
      <subcomponents><stage><subcomponents><bodytube>
        <length>0.5</length><radius>0.02</radius><overridemass>0.1</overridemass>
        <subcomponents>${demoFinSet(0.05, 0, 2)}</subcomponents>
      </bodytube></subcomponents></stage></subcomponents>
    </rocket></openrocket>`),
  })
  await btn('Import files').click()
  await label('Rocket and motor files').setInputFiles({
    name: 'pair.ork',
    mimeType: 'application/zip',
    buffer: Buffer.from(pair),
  })
  await imports.locator('.librarySelect').filter({ hasText: 'Pair demo' }).click()
  await select('Control', 'manual')
  assert.equal(await liveAxes.first().locator('b').innerText(), 'N/A')
  assert.equal(await liveAxes.first().locator('.finTrack i').count(), 0)
  assert.equal(await liveAxes.nth(1).locator('b').innerText(), '0%')
  await select('Playback speed', '0.1')
  await btn('Launch').click()
  await btn('Flight log').click()
  await btn('Flight data').click()
  const pitchRow = servoResponse.locator('tbody tr').first()
  assert.deepEqual(await pitchRow.locator('td').allTextContents(), ['Pitch', '0.00 %', 'N/A'])
  assert.match(await pitchRow.locator('td').last().getAttribute('title'), /No attached fin/)
  console.log('Unavailable axis in live telemetry and log OK')
  assert.deepEqual(failures, [])
  console.log('All browser checks passed')
} catch (e) {
  await shot('failure')
  console.log((await page.locator('body').innerText()).slice(0, 1500))
  throw e
} finally {
  await browser.close()
}
