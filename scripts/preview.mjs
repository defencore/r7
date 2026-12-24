import { chromium } from 'playwright-core'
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
  await shot('site')
  await btn('Apply settings').click()
  await check('3.5 m/s SE')
  await page.reload()
  await check('3.5 m/s SE')
  assert.equal(await label('Wind direction').inputValue(), '135')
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
  assert.equal(await telemetry.locator('.statValue').first().textContent(), '0.0 m')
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
  assert.equal(await label('Command delay').count(), 0)
  await select('Servo model', 'instant')
  assert.equal(await label('Servo speed').count(), 0)
  assert.equal(await label('Command delay').count(), 0)
  await select('Control', 'waypoints')
  await select('Servo model', 'delay')
  await label('Servo speed').fill('240')
  await press('Enter')
  await label('Command delay').fill('30')
  await press('Enter')
  const checkServoSettings = async () => {
    assert.equal(await label('Servo model').inputValue(), 'delay')
    assert.equal(await label('Servo speed').inputValue(), '240')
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
  const manualSteering = label('Manual steering')
  const manualMode = () => manualSteering.evaluate((el) => el.selectedOptions[0].textContent)
  await press('5')
  assert.equal(await manualMode(), 'Fins ±10°')
  await page.keyboard.down('d')
  assert.equal(await btn('Yaw right').getAttribute('aria-pressed'), 'true')
  const liveLoads = btn('Live fin loads')
  const liveAxes = liveLoads.locator('.finAxis')
  assert.equal(await liveLoads.getAttribute('aria-expanded'), 'false')
  assert.deepEqual(await liveAxes.locator('b').allTextContents(), ['0%', '0%', '0%'])
  assert.match(await liveAxes.nth(1).getAttribute('title'), /Applied 0% · Target \+50%/)
  await shot('manual')
  await page.keyboard.up('d')
  await select('Playback speed', '0.5')
  await btn('Launch').click()
  await page.waitForTimeout(650)
  await page.keyboard.down('e')
  await page.waitForTimeout(620)
  await page.keyboard.up('e')
  await page.keyboard.down('w')
  await page.waitForTimeout(180)
  await page.keyboard.up('w')
  await page.keyboard.down('a')
  await page.waitForTimeout(180)
  await page.keyboard.up('a')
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
  const heights = await flightConditions.getByRole('row', { name: /Altitude at/ }).innerText()
  assert.match(heights, /-?\d+\.\d{2} m relative to field · -?\d+\.\d{2} m ASL/)
  const recordedServo = page.getByRole('group', { name: 'Recorded servo settings' })
  assert.deepEqual(await recordedServo.locator('b').allTextContents(), [
    'Rate + delay',
    '240 °/s',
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
  await btn('Component loads').click()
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
  await shot('fin-loads')
  await dialog.locator('.finPeak').first().click()
  await btn('Lateral g').click()
  await btn('Jump to peak').click()
  assert.ok(parseFloat(await finValue()) > 0)
  await btn('Max fin').click()
  await btn('Jump to peak').click()
  await page.setViewportSize({ width: 360, height: 780 })
  await page.waitForTimeout(220)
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
  for (const file of ['astra-x1.ork', 'kestrel.ork', 'nimbus-xl.ork']) await checkDownload(file)
  await page.getByRole('button', { name: /^Motors \(/ }).click()
  await checkDownload('motors.eng')
  console.log('Example downloads OK')
  await label('Rocket and motor files').setInputFiles([
    'public/examples/kestrel.ork',
    'public/examples/motors.eng',
  ])
  await check('Rockets (4)')
  await shot('import')
  await page.locator('.libraryItem button').last().click()
  assert.ok((await page.locator('.modelCard').innerText()).includes('Kestrel'))
  await btn('Import files').click()
  await label('Rocket and motor files').setInputFiles({
    name: 'bad.ork',
    mimeType: 'text/plain',
    buffer: Buffer.from('invalid'),
  })
  await page.getByRole('alert').waitFor()
  await btn('Close').click()
  console.log('Import OK')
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
  assert.deepEqual(failures, [])
  console.log('All browser checks passed')
} catch (e) {
  await shot('failure')
  console.log((await page.locator('body').innerText()).slice(0, 1500))
  throw e
} finally {
  await browser.close()
}
