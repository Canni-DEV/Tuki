import { createServer } from 'node:http'
import { createReadStream } from 'node:fs'
import { readFile, writeFile, stat, mkdir, readdir } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { chromium } from '@playwright/test'

const root = process.cwd()
const benchmarkStartedAt = Date.now()
const args = new Map()
for (let i = 2; i < process.argv.length; i++) {
  const [key, value] = process.argv[i].split('=', 2)
  if (!key.startsWith('--')) throw new Error(`Opción inválida: ${process.argv[i]}`)
  args.set(key.slice(2), value ?? true)
}

const dist = path.resolve(root, String(args.get('dist') ?? 'dist'))
const output = args.get('output') ? path.resolve(root, String(args.get('output'))) : undefined
const calibrationOutput = args.get('calibration-output')
  ? path.resolve(root, String(args.get('calibration-output'))) : undefined
const mode = String(args.get('mode') ?? 'both')
const repetitions = Number(args.get('runs') ?? 3)
const calibrate = args.has('calibrate')
const catalogSweep = args.has('catalog-sweep')
const approvalPath = args.get('approval') ? path.resolve(root, String(args.get('approval'))) : undefined
const revision = String(args.get('revision') ?? execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim())
const cameraTargets = {
  vuelta: { azimut: 24 * Math.PI / 180, elevacion: 35 * Math.PI / 180 },
  mate: { azimut: 5 * Math.PI / 180, elevacion: 53 * Math.PI / 180 },
}
if (!['both', 'default', 'calidad'].includes(mode)) throw new Error('--mode debe ser both, default o calidad')
if (!Number.isInteger(repetitions) || repetitions < 0 || (repetitions === 0 && !catalogSweep))
  throw new Error('--runs debe ser positivo, o cero con --catalog-sweep para medir solo el Taller')
if (!(await stat(dist)).isDirectory()) throw new Error(`No existe el build ${dist}`)

async function fingerprint(directory) {
  const files = []
  async function visit(current, relative = '') {
    for (const item of await readdir(current, { withFileTypes: true })) {
      const childRelative = relative ? `${relative}/${item.name}` : item.name
      const childPath = path.join(current, item.name)
      if (item.isDirectory()) await visit(childPath, childRelative)
      else if (item.isFile()) files.push({ path: childRelative.replaceAll('\\', '/'), bytes: await readFile(childPath) })
    }
  }
  await visit(directory)
  files.sort((a, b) => a.path.localeCompare(b.path))
  const hash = createHash('sha256')
  let totalBytes = 0
  for (const file of files) {
    hash.update(file.path).update('\0').update(String(file.bytes.length)).update('\0').update(file.bytes)
    totalBytes += file.bytes.length
  }
  return { algorithm: 'sha256(path\0size\0content...)', value: hash.digest('hex'), fileCount: files.length, totalBytes }
}
const distFingerprint = await fingerprint(dist)

const mime = new Map([
  ['.css', 'text/css'], ['.glb', 'model/gltf-binary'], ['.hdr', 'application/octet-stream'],
  ['.html', 'text/html'], ['.js', 'text/javascript'], ['.json', 'application/json'],
  ['.mp3', 'audio/mpeg'], ['.svg', 'image/svg+xml'], ['.wasm', 'application/wasm'], ['.webp', 'image/webp'],
  ['.woff2', 'font/woff2'],
])
const server = createServer(async (request, response) => {
  const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname)
  if (!pathname.startsWith('/Tuki/')) { response.writeHead(404).end(); return }
  const relative = pathname.slice('/Tuki/'.length) || 'index.html'
  const file = path.resolve(dist, relative)
  if (file !== dist && !file.startsWith(dist + path.sep)) { response.writeHead(404).end(); return }
  try {
    const info = await stat(file)
    if (!info.isFile()) throw new Error('Not a file')
    response.writeHead(200, {
      'Content-Type': mime.get(path.extname(file)) ?? 'application/octet-stream',
      'Content-Length': info.size,
      'Cache-Control': file.endsWith('index.html') ? 'no-cache' : 'public, max-age=31536000, immutable',
    })
    createReadStream(file).pipe(response)
  } catch { response.writeHead(404).end() }
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const address = server.address()
const baseURL = `http://127.0.0.1:${address.port}/Tuki/`
const executablePath = process.env.TUKI_CHROME ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const browser = await chromium.launch({ executablePath, headless: true, args: ['--enable-unsafe-swiftshader'] })

const preferences = (visual) => `
  const completed = ['recta','curva','libro','taza','taza-llave','vuelta','bajada','subibaja','salto','recepcion','puerta','disparo','puente','espera','saltos','contrapeso','mate','curva-laberinto'];
  for (const id of completed) localStorage.setItem('tuki.v1.campana.' + id, 'true');
  localStorage.setItem('tuki.v1.preferencias.audio', 'false');
  localStorage.setItem('tuki.v1.preferencias.movimiento', '"completo"');
  localStorage.setItem('tuki.v1.preferencias.visuales', JSON.stringify(${JSON.stringify(visual)}));
  localStorage.setItem('tuki.v1.preferencias.calidadFotorealista', '"alta"');
`

async function nuevoContexto(visual, approval) {
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, reducedMotion: 'no-preference' })
  const check = approval ? `localStorage.setItem('tuki.render.comprobacion', ${JSON.stringify(JSON.stringify(approval))});` : ''
  await context.addInitScript({ content: preferences(visual) + check })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(`pageerror: ${error.message}`))
  page.on('console', message => { if (message.type() === 'error') errors.push(`console: ${message.text()}`) })
  const cdp = await context.newCDPSession(page)
  await cdp.send('Network.enable')
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: false })
  const network = new Map()
  cdp.on('Network.requestWillBeSent', event => {
    network.set(event.requestId, { url: event.request.url, started: Date.now(), type: event.type })
  })
  cdp.on('Network.responseReceived', event => {
    const item = network.get(event.requestId)
    if (item) item.cache = {
      disk: event.response.fromDiskCache,
      serviceWorker: event.response.fromServiceWorker,
      prefetch: event.response.fromPrefetchCache,
      status: event.response.status,
      size: event.response.encodedDataLength,
    }
  })
  cdp.on('Network.loadingFinished', event => {
    const item = network.get(event.requestId)
    if (item) item.finished = Date.now()
  })
  cdp.on('Network.loadingFailed', event => {
    const item = network.get(event.requestId)
    if (item) item.failed = event.errorText
  })
  await page.addInitScript(({ targets }) => {
    window.__precarga = {
      phase: 'navigation', frames: [], last: 0, frame: 0, previousView: null,
      cameraChanges: 0, movementChanges: 0, candidateMovementAt: undefined,
      motionStarted: false, motionSettled: false, lastChangeAt: 0,
      motionArmed: false, expectedLevel: undefined, targetReached: false,
    }
    document.addEventListener('click', event => {
      const button = event.target instanceof Element ? event.target.closest('[data-level]') : null
      if (!button) return
      const data = window.__precarga
      const view = window.tukiQA?.estado().vista
      data.expectedLevel = button.getAttribute('data-level')
      data.previousView = view ? [view.azimut, view.elevacion, view.alto] : null
      data.cameraChanges = 0
      data.movementChanges = 0
      data.candidateMovementAt = undefined
      data.motionStarted = false
      data.motionSettled = false
      data.firstMovementAt = undefined
      data.motionSettledAt = undefined
      data.lastChangeAt = 0
      data.motionArmed = true
      data.targetReached = false
      data.clickAt = performance.now()
    }, true)
    const sample = time => {
      const data = window.__precarga
      data.frame++
      let firstMovementFrame = false
      if (data.motionArmed && data.frame % 5 === 0 && window.tukiQA) {
        const view = window.tukiQA.estado().vista
        if (view) {
          const current = [view.azimut, view.elevacion, view.alto]
          const changed = data.previousView && current.some((value, index) => Math.abs(value - data.previousView[index]) > 0.00002)
          if (changed) {
            data.cameraChanges++
            if (!data.motionStarted) {
              if (!data.movementChanges) data.candidateMovementAt = time
              data.movementChanges++
              if (data.movementChanges >= 2) {
                data.motionStarted = true
                data.firstMovementAt = data.candidateMovementAt
                firstMovementFrame = true
              }
            }
            if (data.motionStarted) {
              data.motionSettled = false
              data.lastChangeAt = time
            }
          } else if (!data.motionStarted) {
            data.movementChanges = 0
            data.candidateMovementAt = undefined
          } else if (!data.motionSettled && time - data.lastChangeAt >= 160) {
            const target = targets[data.expectedLevel]
            const reached = target && Math.abs(view.azimut - target.azimut) < 0.01
              && Math.abs(view.elevacion - target.elevacion) < 0.01
            if (reached) {
              data.motionSettled = true
              data.targetReached = true
              data.motionSettledAt = time
            }
          }
          data.previousView = current
        }
      }
      data.frames.push({ time, delta: data.last ? time - data.last : 0, phase: data.phase,
        cameraMoving: data.motionStarted && !data.motionSettled, firstMovementFrame })
      data.last = time
      requestAnimationFrame(sample)
    }
    requestAnimationFrame(sample)
  }, { targets: cameraTargets })
  return { context, page, cdp, network, errors }
}

async function readiness(page, visual, navigate = true) {
  if (navigate) await page.goto(baseURL + '?revision')
  await page.getByRole('button', { name: 'Desafíos', exact: true }).waitFor({ state: 'visible' })
  if (visual === 'fotorealista') {
    await page.waitForFunction(() => {
      const canvas = document.querySelector('canvas[data-render="fotorealista"]')
      return canvas && getComputedStyle(canvas).visibility === 'visible'
        && !document.querySelector('.stage')?.hasAttribute('data-preparando-calidad')
        && !document.querySelector('#interfaz')?.inert
    }, null, { timeout: 180_000 })
  } else {
    await page.waitForFunction(() => document.querySelector('#carga')?.hidden === true)
  }
}

async function marca(page, name) {
  return page.evaluate(name => {
    window.__precarga.phase = name
    return { name, time: performance.now(), wall: Date.now() }
  }, name)
}

async function diagnostico(page, errors, phase) {
  const state = await page.evaluate(phase => ({
    phase,
    destino: document.querySelector('#app')?.getAttribute('data-destino'),
    seleccionado: document.querySelector('[data-level][aria-pressed=true]')?.getAttribute('data-level'),
    carga: { hidden: document.querySelector('#carga')?.hidden, text: document.querySelector('#carga')?.innerText },
    aviso: document.querySelector('#aviso')?.innerText,
    visualStatus: document.querySelector('#progreso-visuales')?.innerText,
    stage: {
      preparing: document.querySelector('.stage')?.getAttribute('data-preparando-calidad'),
      inert: document.querySelector('.stage')?.inert,
    },
    interfazInert: document.querySelector('#interfaz')?.inert,
    cameraMonitor: {
      started: window.__precarga.motionStarted,
      settled: window.__precarga.motionSettled,
      changes: window.__precarga.cameraChanges,
      firstMovementAt: window.__precarga.firstMovementAt,
    },
    qa: window.tukiQA?.estado(),
    renderEntry: window.tukiQA?.render?.entrada?.(),
  }), phase)
  return { ...state, errors }
}

async function settleCamera(page, errors, phase) {
  try {
    await page.waitForFunction(() => window.__precarga.motionStarted, null, { timeout: 20_000 })
    await page.waitForFunction(() => window.__precarga.motionSettled && window.__precarga.targetReached, null, { timeout: 20_000 })
  } catch (error) {
    const state = await diagnostico(page, errors, phase)
    throw new Error(`No se completó el viaje de ${phase}: ${String(error)}\n${JSON.stringify(state)}`)
  }
  return page.evaluate(() => window.__precarga.motionSettledAt)
}

async function seleccionarNivel(page, id, index, errors) {
  const phase = `seleccion-${id}-${index}`
  const started = await marca(page, phase)
  await page.locator(`[data-level=${id}]`).click()
  const selected = await page.waitForFunction(id =>
    document.querySelector(`[data-level=${id}]`)?.getAttribute('aria-pressed') === 'true', id)
  await selected.dispose()
  const selectedAt = await page.evaluate(() => performance.now())
  const settledAt = await settleCamera(page, errors, `${id} #${index}`)
  const times = await page.evaluate(() => ({
    firstMovementAt: window.__precarga.firstMovementAt,
    motionSettledAt: window.__precarga.motionSettledAt,
    clickAt: window.__precarga.clickAt,
    expectedLevel: window.__precarga.expectedLevel,
    targetReached: window.__precarga.targetReached,
    finalView: window.tukiQA.estado().vista,
  }))
  const settled = await marca(page, `reposo-${id}-${index}`)
  return { id, started, selectedAt, ...times, settled }
}

async function mostrarPrevia(page, expectedType) {
  const canvas = await page.locator('#mesa').boundingBox()
  for (const [x, z] of [[-.16, 0], [.15, .10], [.15, -.10], [0, .11], [0, -.11]]) {
    const point = await page.evaluate(position => window.tukiQA.proyectar(position), [x, .018, z])
    if (point.x < canvas.x || point.x > canvas.x + canvas.width || point.y < canvas.y || point.y > canvas.y + canvas.height) continue
    await page.mouse.move(point.x, point.y)
    try {
      const preview = await page.waitForFunction(type => type
        ? window.tukiQA.estado().previas.some(piece => piece.tipo === type)
        : window.tukiQA.estado().previas.length > 0, expectedType, { timeout: 500 })
      await preview.dispose()
      return { x, z, point }
    } catch { /* Try another clear point on the same table. */ }
  }
  throw new Error('No apareció la previsualización de la pieza en el tablero')
}

async function medirCatalogo(page, network, mode, cache) {
  const start = Date.now()
  if (cache === 'cold') await page.goto(baseURL + '?revision')
  else await page.reload()
  await readiness(page, mode === 'calidad' ? 'fotorealista' : 'actual', false)
  await page.getByRole('button', { name: 'Taller libre', exact: true }).click()
  await page.getByRole('button', { name: 'Nueva mesa', exact: true }).click()
  await page.locator('#nombre-mesa').fill('Barrido de precarga ' + cache)
  await page.getByRole('button', { name: 'Crear mesa', exact: true }).click()
  await page.waitForFunction(() => window.tukiQA.estado().cargado)
  await page.locator('#bandeja [data-action=piezas]').click()
  const types = await page.locator('#inventario-rapido .menu-pieces [data-tool]').evaluateAll(buttons =>
    buttons.map(button => ({ type: button.dataset.tool, name: button.querySelector('.piece-name')?.textContent?.trim() ?? button.dataset.tool })))
  await page.locator('#inventario-rapido [data-cerrar-inventario]').click()
  const passes = []
  for (const pass of ['first', 'repeat']) {
    const samples = []
    for (const { type, name } of types) {
      const phase = `catalog-${pass}-${type}`
      const started = await marca(page, phase)
      await page.locator('#bandeja [data-action=piezas]').click()
      await page.locator(`#inventario-rapido [data-tool="${type}"]`).click()
      await page.waitForFunction(expected => window.tukiQA.estado().herramienta === expected, type)
      const point = await mostrarPrevia(page, type)
      const ready = await marca(page, `catalog-visible-${pass}-${type}`)
      samples.push({ type, name, durationMs: Math.round((ready.time - started.time) * 10) / 10, point })
    }
    passes.push({ pass, samples })
  }
  const frames = await page.evaluate(() => window.__precarga.frames)
  for (const pass of passes) for (const sample of pass.samples) {
    const phase = `catalog-${pass.pass}-${sample.type}`
    const deltas = frames.filter(frame => frame.phase === phase && frame.delta > 0).map(frame => frame.delta)
    sample.maxRafGapMs = deltas.length ? Math.max(...deltas) : null
    sample.gapsOver33ms = deltas.filter(delta => delta > 33).length
  }
  const requests = [...network.values()].filter(item => item.started >= start && /\.glb(?:\?|$)/i.test(item.url)).map(item => ({
    file: new URL(item.url).pathname.split('/').at(-1),
    startedAtMs: item.started - start,
    durationMs: item.finished ? item.finished - item.started : null,
    cached: !!(item.cache?.disk || item.cache?.serviceWorker || item.cache?.prefetch),
    failed: item.failed,
  }))
  return {
    mode,
    cache,
    totalMs: Date.now() - start,
    catalogueCount: types.length,
    types,
    passes,
    worstFirstUse: [...passes[0].samples].sort((a, b) => b.durationMs - a.durationMs).slice(0, 5),
    requests,
    renderer: await page.evaluate(() => window.tukiQA.estado().gpu),
  }
}

async function medirFlujo(page, network, errors, mode, cache, navigationStart = Date.now()) {
  const start = navigationStart
  await readiness(page, mode === 'calidad' ? 'fotorealista' : 'actual', cache === 'cold')
  const readinessMs = Date.now() - start
  const portadaCargaHidden = await page.locator('#carga').evaluate(element => element.hidden)
  await page.waitForTimeout(500)
  const homeReady = await marca(page, 'portada-reposo')
  await page.getByRole('button', { name: 'Desafíos', exact: true }).click()
  const levels = []
  for (const [index, id] of ['vuelta', 'mate', 'vuelta'].entries())
    levels.push(await seleccionarNivel(page, id, index + 1, errors))
  const entering = await marca(page, 'entrada-vuelta')
  await page.locator('[data-action=jugar-vuelta]').click()
  await page.waitForFunction(() => window.tukiQA.estado().cargado &&
    !document.querySelector('#bandeja [data-action=empujar]')?.disabled)
  const entered = await marca(page, 'seleccion-rampa-primera')
  await page.locator('#bandeja [data-tool=rampa]').click()
  await page.waitForFunction(() => document.querySelector('#bandeja [data-tool=rampa]')?.getAttribute('aria-pressed') === 'true')
  const rampaPoint = await mostrarPrevia(page)
  const rampa = await marca(page, 'previa-rampa-visible')
  const pointerRampa = await marca(page, 'puntero-rampa')
  const bounds = await page.locator('#mesa').boundingBox()
  for (let i = 0; i < 8; i++) await page.mouse.move(bounds.x + 120 + i * 28, bounds.y + 90 + i * 17)
  await page.waitForTimeout(180)
  const canalStart = await marca(page, 'pieza-canal-primera')
  await page.locator('#bandeja [data-tool=canal]').click()
  await page.waitForFunction(() => document.querySelector('#bandeja [data-tool=canal]')?.getAttribute('aria-pressed') === 'true')
  const canalPoint = await mostrarPrevia(page)
  const canal = await marca(page, 'previa-canal-visible')
  const pointerCanal = await marca(page, 'puntero-canal')
  for (let i = 0; i < 8; i++) await page.mouse.move(bounds.x + 250 + i * 21, bounds.y + 230 - i * 13)
  await page.waitForTimeout(180)
  const repeatStart = await marca(page, 'pieza-rampa-repetida')
  await page.locator('#bandeja [data-tool=rampa]').click()
  await page.waitForFunction(() => document.querySelector('#bandeja [data-tool=rampa]')?.getAttribute('aria-pressed') === 'true')
  const repeatPoint = await mostrarPrevia(page)
  const done = await marca(page, 'fin')
  const frames = await page.evaluate(() => window.__precarga.frames)
  const phases = [homeReady, ...levels.map(level => level.started), entering, entered, rampa, pointerRampa,
    canalStart, canal, pointerCanal, repeatStart, done]
  const spans = phases.slice(0, -1).map((phase, index) => {
    const end = phases[index + 1]
    const deltas = frames.filter(frame => frame.phase === phase.name && frame.delta > 0).map(frame => frame.delta).sort((a, b) => a - b)
    return {
      phase: phase.name,
      durationMs: Math.round((end.time - phase.time) * 10) / 10,
      frames: deltas.length,
      p95GapMs: deltas[Math.floor(deltas.length * .95)] ?? null,
      maxGapMs: deltas.length ? Math.max(...deltas) : null,
      gapsOver33ms: deltas.filter(delta => delta > 33).length,
      travelFrames: frames.filter(frame => frame.phase === phase.name && frame.cameraMoving).length,
      travelGapsOver33ms: frames.filter(frame => frame.phase === phase.name && frame.cameraMoving &&
        !frame.firstMovementFrame && frame.delta > 33).length,
    }
  })
  const travels = levels.map(level => {
    const travelFrames = frames.filter(frame => frame.time >= level.firstMovementAt &&
      frame.time <= level.motionSettledAt)
    const firstMovementFrame = travelFrames.find(frame => frame.firstMovementFrame)
    const movingFrames = travelFrames.slice(1)
    const gaps = movingFrames.map(frame => frame.delta).filter(delta => delta > 0).sort((a, b) => a - b)
    return {
      id: level.id,
      selectionToSelectedMs: Math.round((level.selectedAt - level.started.time) * 10) / 10,
      selectedToFirstMotionMs: Math.round((level.firstMovementAt - level.selectedAt) * 10) / 10,
      travelMs: Math.round((level.motionSettledAt - level.firstMovementAt) * 10) / 10,
      selectionToSettledMs: Math.round((level.settled.time - level.started.time) * 10) / 10,
      movingFrames: movingFrames.length,
      firstMovementIntervalMs: firstMovementFrame?.delta ?? null,
      maxRafGapInteriorTravelMs: gaps.length ? Math.max(...gaps) : null,
      travelGapsOver33ms: gaps.filter(gap => gap > 33).length,
      finalView: level.finalView,
      expectedLevel: level.expectedLevel,
      targetReached: level.targetReached,
    }
  })
  const distanceView = (a, b) => Math.hypot(
    a.centro.x - b.centro.x, a.centro.y - b.centro.y, a.centro.z - b.centro.z,
    a.azimut - b.azimut, a.elevacion - b.elevacion, a.alto - b.alto,
  )
  const viewReturn = {
    returnToVueltaDistance: distanceView(levels[0].finalView, levels[2].finalView),
    mateDistance: distanceView(levels[1].finalView, levels[2].finalView),
    matchesVuelta: distanceView(levels[0].finalView, levels[2].finalView) <
      distanceView(levels[1].finalView, levels[2].finalView),
  }
  if (!viewReturn.matchesVuelta) throw new Error(`La cámara no regresó a la vista de Vuelta: ${JSON.stringify(viewReturn)}`)
  const requests = [...network.values()].filter(item => item.started >= start && /\.glb(?:\?|$)/i.test(item.url)).map(item => ({
    file: new URL(item.url).pathname.split('/').at(-1),
    startedAtMs: item.started - start,
    durationMs: item.finished ? item.finished - item.started : null,
    cached: !!(item.cache?.disk || item.cache?.serviceWorker || item.cache?.prefetch),
    cache: item.cache ?? null,
    failed: item.failed,
  }))
  const state = await page.evaluate(() => ({
    visualCanvas: !!document.querySelector('canvas[data-render="fotorealista"]'),
    cargaHidden: document.querySelector('#carga')?.hidden,
    visualPreference: JSON.parse(localStorage.getItem('tuki.v1.preferencias.visuales') ?? '"actual"'),
    qualityPreference: JSON.parse(localStorage.getItem('tuki.v1.preferencias.calidadFotorealista') ?? '"alta"'),
    renderer: window.tukiQA.estado().gpu,
    visualStatus: document.querySelector('#aviso')?.textContent,
  }))
  return { mode, cache, readinessMs, portadaCargaHidden, spans, travels, viewReturn,
    firstUse: { rampa: rampaPoint, canal: canalPoint, rampaRepeat: repeatPoint },
    requests, state, markers: phases, frames, totalMs: Date.now() - start }
}

async function calibrar() {
  const run = await nuevoContexto('fotorealista')
  try {
    await run.page.goto(baseURL + '?revision')
    await run.page.waitForFunction(() => {
      const canvas = document.querySelector('canvas[data-render="fotorealista"]')
      return canvas && getComputedStyle(canvas).visibility === 'visible'
        && !document.querySelector('.stage')?.hasAttribute('data-preparando-calidad')
    }, null, { timeout: 180_000 })
    const approval = await run.page.evaluate(() => JSON.parse(localStorage.getItem('tuki.render.comprobacion') ?? 'null'))
    if (!approval?.profiles || !Object.keys(approval.profiles).length) throw new Error('La calibración no guardó una aprobación medida')
    if (!calibrationOutput) throw new Error('Falta --calibration-output para conservar la calibración')
    await mkdir(path.dirname(calibrationOutput), { recursive: true })
    await writeFile(calibrationOutput, JSON.stringify(approval, null, 2) + '\n')
    return { approval, output: calibrationOutput }
  } finally { await run.context.close() }
}

try {
  let approval
  if (calibrate) {
    const result = await calibrar()
    approval = result.approval
    process.stdout.write(JSON.stringify({ calibration: { output: result.output, checkedAt: approval.checkedAt, profiles: Object.keys(approval.profiles) } }) + '\n')
  }
  if (approvalPath) approval = JSON.parse(await readFile(approvalPath, 'utf8'))
  if ((mode === 'both' || mode === 'calidad') && !approval) throw new Error('Calidad requiere --approval o una calibración --calibrate')
  const modes = mode === 'both' ? ['default', 'calidad'] : [mode]
  const runs = []
  for (const visualMode of modes) for (let iteration = 1; iteration <= repetitions; iteration++) {
    const visual = visualMode === 'default' ? 'actual' : 'fotorealista'
    const run = await nuevoContexto(visual, visualMode === 'calidad' ? approval : undefined)
    try {
      const cold = await medirFlujo(run.page, run.network, run.errors, visualMode, 'cold')
      runs.push({ iteration, ...cold })
      const navigationStart = Date.now()
      await run.page.reload()
      const hot = await medirFlujo(run.page, run.network, run.errors, visualMode, 'hot', navigationStart)
      runs.push({ iteration, ...hot })
    } finally { await run.context.close() }
  }
  const catalogSweeps = []
  if (catalogSweep) for (const visualMode of modes) {
    const visual = visualMode === 'default' ? 'actual' : 'fotorealista'
    const run = await nuevoContexto(visual, visualMode === 'calidad' ? approval : undefined)
    try {
      for (const cache of ['cold', 'hot']) {
        catalogSweeps.push(await medirCatalogo(run.page, run.network, visualMode, cache))
      }
    } finally { await run.context.close() }
  }
  const result = {
    schema: 1,
    revision,
    generatedAt: new Date().toISOString(),
    dist,
    distFingerprint,
    baseURL,
    browser: { executablePath, version: browser.version(), args: ['--enable-unsafe-swiftshader'] },
    repetitions,
    cachePolicy: 'new context for cold, same context plus full page reload for hot; CDP fromDiskCache recorded',
    approval: approval ? { checkedAt: approval.checkedAt, profiles: Object.keys(approval.profiles) } : null,
    runs,
    catalogSweeps,
  }
  if (output) {
    await mkdir(path.dirname(output), { recursive: true })
    await writeFile(output, JSON.stringify(result, null, 2) + '\n')
  }
  const summary = runs.map(run => ({
    iteration: run.iteration,
    mode: run.mode,
    cache: run.cache,
    totalMs: run.totalMs,
    readinessMs: run.readinessMs,
    longestSelectionGapMs: Math.max(...run.spans.map(span => span.maxGapMs ?? 0)),
    longestInteriorTravelGapMs: Math.max(...run.travels.map(travel => travel.maxRafGapInteriorTravelMs ?? 0)),
    longestFirstUseMs: Math.max(...run.spans.filter(span => /^(seleccion-rampa-primera|pieza-canal-primera)/.test(span.phase)).map(span => span.durationMs)),
    glbRequests: run.requests.length,
    diskCacheHits: run.requests.filter(request => request.cached).length,
    qualityCanvasActive: run.state.visualCanvas,
    loadIndicatorHidden: run.state.cargaHidden,
    viewReturn: run.viewReturn,
  }))
  process.stdout.write(JSON.stringify({ output, elapsedMs: Date.now() - benchmarkStartedAt, summary,
    catalogSweeps: catalogSweeps.map(sweep => ({ mode: sweep.mode, cache: sweep.cache, totalMs: sweep.totalMs,
      catalogueCount: sweep.catalogueCount, worstFirstUse: sweep.worstFirstUse })) }) + '\n')
} finally {
  await browser.close()
  await new Promise(resolve => server.close(resolve))
}
