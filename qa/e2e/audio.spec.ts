import { abrirRevision, expect, type Page } from './entorno'
import { test } from './reloj-partida'
import { readFileSync } from 'node:fs'
const codigoMedidor = readFileSync(new URL('./medidor.worklet.js', import.meta.url), 'utf8')
// Keep the DOM trace, and leave the software renderer available for the simulation.
test.use({ trace: { mode: 'retain-on-failure', screenshots: false } })

// Observe the browser's real transport and gain nodes, including in the production build.
declare global {
  interface Window {
    transporte: HTMLMediaElement
    gananciasMusica: () => number[]
    volumenesAudio: () => number[]
    reproductoresMusica: number
    pausasMusica: number
    fraseEnPausa: () => { reloj: number; estado: AudioContextState; terminada: boolean }
    activarCanales: () => void
    medirMesa: () => Promise<number>
    frasesVictoria: () => { archivo: string; coincide: boolean; desde: number; duracion: number; termino: boolean }[]
  }
}
async function observar(page: Page) {
  await page.addInitScript((codigo: string) => {
    const conexiones = new WeakMap<AudioNode, AudioNode>()
    const canales: GainNode[] = []
    let contextoMusica: BaseAudioContext | undefined
    const canalesMesa = () => canales.filter(n => n.context !== contextoMusica)
    window.reproductoresMusica = 0
    window.pausasMusica = 0
    window.volumenesAudio = () => {
      const [musica, ambiente, interfaz] = canales.filter(n => n.context === contextoMusica)
      const [mesa, remate] = canalesMesa()
      return [musica, mesa, ambiente, interfaz, remate].map(n => Math.round(n.gain.value * 100))
    }
    // Idle buses can skip rendering their AudioParams until the next sound arrives.
    window.activarCanales = () => {
      for (const canal of canales) {
        const referencia = canal.context.createConstantSource()
        referencia.offset.value = .000001
        referencia.connect(canal)
        referencia.start()
      }
    }
    let medidor: AudioWorkletNode
    window.medirMesa = async () => {
      if (!medidor) {
        const [mesa] = canalesMesa()
        const ctx = mesa.context
        const url = URL.createObjectURL(new Blob([codigo], { type: 'text/javascript' }))
        try { await ctx.audioWorklet.addModule(url) } finally { URL.revokeObjectURL(url) }
        medidor = new AudioWorkletNode(ctx, 'medidor-mesa')
        mesa.connect(medidor).connect(ctx.destination)
      }
      return new Promise<number>(resolve => {
        medidor.port.onmessage = event => resolve(event.data)
        medidor.port.postMessage('leer')
      })
    }
    const conectar = AudioNode.prototype.connect
    AudioNode.prototype.connect = function (this: AudioNode, ...args: unknown[]) {
      if (args[0] instanceof AudioNode) {
        if (this instanceof GainNode && conexiones.get(args[0]) instanceof DynamicsCompressorNode) canales.push(this)
        conexiones.set(this, args[0])
      }
      return Reflect.apply(conectar, this, args)
    } as typeof conectar
    const crear = AudioContext.prototype.createMediaElementSource
    AudioContext.prototype.createMediaElementSource = function (elemento) {
      window.transporte = elemento
      window.reproductoresMusica++
      contextoMusica = this
      elemento.addEventListener('pause', () => window.pausasMusica++)
      const fuente = crear.call(this, elemento)
      window.gananciasMusica = () => {
        const valores: number[] = []
        let nodo = conexiones.get(fuente)
        while (nodo instanceof GainNode) { valores.push(nodo.gain.value); nodo = conexiones.get(nodo) }
        return valores
      }
      return fuente
    }
  }, codigoMedidor)
  await abrirRevision(page)
}

test('cuatro volúmenes independientes se aplican con el teclado y sobreviven al silencio y la recarga', async ({ page }) => {
  await observar(page)
  await page.getByRole('button', { name: 'Preferencias' }).click()
  await page.evaluate(() => window.activarCanales())
  const sliders = page.getByRole('slider')
  const mezcla = [40, 85, 25, 65]
  await expect(sliders).toHaveCount(4)
  for (const [i, nombre] of ['Música', 'Mesa', 'Ambiente', 'Interfaz'].entries()) {
    const slider = page.getByRole('slider', { name: nombre, exact: true })
    await expect(slider).toHaveValue(String(mezcla[i]))
    await slider.press('Home')
    for (let j = 0; j < 4; j++) await expect(sliders.nth(j)).toHaveValue(String(j === i ? 0 : mezcla[j]))
    const actuales = mezcla.map((v, j) => j === i ? 0 : v)
    await expect.poll(() => page.evaluate(() => window.volumenesAudio())).toEqual([...actuales, actuales[3]])
    await slider.press('ArrowRight')
    mezcla[i] = 1
    await expect(slider).toHaveAttribute('aria-valuetext', '1 %')
  }
  await page.getByRole('checkbox', { name: 'Sonido' }).uncheck()
  await expect.poll(() => page.evaluate(() => window.gananciasMusica()[3])).toBeCloseTo(0, 3)
  await page.reload()
  await expect(page.getByRole('button', { name: 'Activar sonido' })).toBeVisible()
  await page.getByRole('button', { name: 'Activar sonido' }).click()
  await page.getByRole('button', { name: 'Preferencias' }).click()
  for (let i = 0; i < 4; i++) await expect(sliders.nth(i)).toHaveValue('1')
  await expect.poll(() => page.evaluate(() => window.volumenesAudio())).toEqual([...mezcla, mezcla[3]])
})

test('la lista alterna los dos MP3 y mantiene posición, tempo y mezcla al navegar', async ({ page, pausarPartida }) => {
  await observar(page)
  expect(await page.evaluate(() => !!window.transporte)).toBe(false)
  await page.getByRole('button', { name: 'Preferencias' }).click()
  const pista = () => page.evaluate(() => decodeURI(window.transporte.currentSrc))
  await expect.poll(() => page.evaluate(() => window.transporte.currentTime)).toBeGreaterThan(0)
  expect(await pista()).toMatch(/\/Tuki\/music\/Pregunta y Respuesta\.mp3$/)
  for (const nombre of ['Una ficha mas.mp3', 'Pregunta y Respuesta.mp3']) {
    await page.evaluate(() => { window.transporte.currentTime = window.transporte.duration - .18 })
    await expect.poll(pista).toContain(nombre)
    await expect.poll(() => page.evaluate(() => window.transporte.currentTime)).toBeGreaterThan(0)
  }
  await page.evaluate(() => { window.transporte.currentTime = 25 })
  await page.getByRole('button', { name: 'Cerrar' }).click()
  await page.getByRole('button', { name: 'Jugar La recta' }).click()
  await page.evaluate(() => window.tukiQA.cargar('subibaja'))
  await pausarPartida()
  await page.getByRole('button', { name: 'Empujar', exact: true }).click()
  await page.clock.runFor(48)
  expect((await page.evaluate(() => window.tukiQA.estado())).paso).toBeGreaterThan(0)
  await expect.poll(() => page.evaluate(() => window.gananciasMusica()[1])).toBeCloseTo(10 ** (-12 / 20), 3)
  await page.getByRole('button', { name: 'Cámara lenta' }).click()
  await expect(page.getByRole('button', { name: 'Velocidad normal' })).toBeVisible()
  expect(await page.evaluate(() => window.transporte.playbackRate)).toBe(1)
  await page.getByRole('button', { name: 'Preferencias' }).click()
  await page.getByRole('slider', { name: 'Música' }).press('End')
  await expect.poll(() => page.evaluate(() => window.gananciasMusica()[2])).toBeCloseTo(1, 3)
  await page.getByRole('button', { name: 'Cerrar' }).click()
  await page.getByRole('button', { name: /^(Detener y editar|Editar armado)$/ }).click()
  await page.clock.resume()
  await expect(page.getByRole('button', { name: 'Empujar', exact: true })).toBeEnabled()
  await expect.poll(() => page.evaluate(() => window.gananciasMusica()[1])).toBeCloseTo(1, 3)
  expect(await page.evaluate(() => window.transporte.currentTime)).toBeGreaterThanOrEqual(25)
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  expect(await page.evaluate(() => window.transporte.paused)).toBe(true)
  const posicion = await page.evaluate(() => window.transporte.currentTime)
  await page.evaluate(() => { Reflect.deleteProperty(document, 'hidden'); document.dispatchEvent(new Event('visibilitychange')) })
  await expect.poll(() => page.evaluate(() => window.transporte.currentTime)).toBeGreaterThan(posicion)
})

test('la música continúa en el historial y el visor mientras se congela el sonido de la cadena original', async ({ page }) => {
  await observar(page)
  await page.getByRole('button', { name: 'Desafíos', exact: true }).click()
  await expect.poll(() => page.evaluate(() => window.transporte.currentTime)).toBeGreaterThan(0)
  const musica = () => page.evaluate(() => ({
    pista: window.transporte.currentSrc, tiempo: window.transporte.currentTime,
    pausas: window.pausasMusica, reproductores: window.reproductoresMusica,
  }))
  const inicial = await musica()
  await page.getByRole('button', { name: 'Mis soluciones', exact: true }).click()
  await expect.poll(async () => (await musica()).tiempo).toBeGreaterThan(inicial.tiempo)
  await page.getByRole('button', { name: 'Cerrar', exact: true }).click()
  await page.evaluate(() => window.tukiQA.cargar('recta'))
  // Open the history during an actual sustained sound, before the victory tail can end.
  await page.evaluate(() => {
    const start = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function (...args) {
      start.apply(this, args)
      if (!this.buffer || Math.abs(this.buffer.duration - 6.9435) > .001) return
      AudioBufferSourceNode.prototype.start = start
      let terminada = false
      this.addEventListener('ended', () => { terminada = true })
      window.fraseEnPausa = () => ({ reloj: this.context.currentTime, estado: this.context.state, terminada })
      queueMicrotask(() => document.querySelector<HTMLButtonElement>('[data-action=historial]')!.click())
    }
  })
  await page.getByRole('button', { name: 'Empujar', exact: true }).click()
  const lista = page.getByRole('dialog', { name: 'Historial de soluciones' })
  const frase = () => page.evaluate(() => window.fraseEnPausa())
  await expect(lista).toBeVisible()
  await expect.poll(async () => (await frase()).estado).toBe('suspended')
  const congelada = await frase(), paso = await page.evaluate(() => window.tukiQA.estado().paso)
  expect(congelada.terminada).toBe(false)
  const alAbrir = await musica()
  const nivelMusica = await page.evaluate(() => window.gananciasMusica()[1])
  await lista.getByRole('button', { name: 'Revisar' }).click()
  const visor = page.frameLocator('iframe')
  await visor.getByRole('button', { name: 'Vista superior' }).click()
  await visor.getByRole('button', { name: 'Lenta ¼×' }).click()
  await visor.locator('body').evaluate(() => window.medirMesa())
  await visor.getByRole('button', { name: 'Empujar' }).click()
  await expect.poll(() => visor.locator('body').evaluate(() => window.medirMesa())).toBeGreaterThan(.005)
  expect(await page.evaluate(() => window.transporte.playbackRate)).toBe(1)
  expect(await musica()).toMatchObject({ pista: alAbrir.pista, pausas: alAbrir.pausas, reproductores: 1 })
  await visor.getByRole('button', { name: 'Normal 1×' }).click()
  await expect(visor.getByRole('heading', { name: 'Meta alcanzada' })).toBeVisible()
  expect(await visor.locator('body').evaluate(() => ({
    reproductores: window.reproductoresMusica, pistas: performance.getEntriesByType('resource').filter(r => r.name.includes('/music/')).length,
  }))).toEqual({ reproductores: 0, pistas: 0 })
  await page.getByRole('button', { name: 'Volver', exact: true }).click()
  expect(await frase()).toEqual(congelada)
  expect(await page.evaluate(() => window.tukiQA.estado().paso)).toBe(paso)
  expect(await page.evaluate(() => window.gananciasMusica()[1])).toBeCloseTo(nivelMusica, 3)
  expect((await musica()).tiempo).toBeGreaterThan(alAbrir.tiempo)
  await lista.getByRole('button', { name: 'Cerrar', exact: true }).click()
  await expect.poll(async () => (await frase()).reloj).toBeGreaterThan(congelada.reloj)
  await expect.poll(() => page.evaluate(() => window.tukiQA.estado().paso)).toBeGreaterThan(paso)
  await expect.poll(async () => (await frase()).terminada, { timeout: 10000 }).toBe(true)
  expect(await musica()).toMatchObject({ pista: inicial.pista, pausas: inicial.pausas, reproductores: 1 })
})

test('una pista que falta da paso a la otra', async ({ page }) => {
  await page.route('**/music/Pregunta*', route => route.fulfill({ status: 404, body: '' }))
  await observar(page)
  await page.getByRole('button', { name: 'Preferencias' }).click()
  await expect.poll(() => page.evaluate(() => decodeURI(window.transporte.currentSrc))).toContain('Una ficha mas.mp3')
  await expect.poll(() => page.evaluate(() => window.transporte.currentTime)).toBeGreaterThan(0)
})

for (const [pista, breve] of [
  ['Pregunta y Respuesta.mp3', 'victoria-pregunta.wav'],
  ['Una ficha mas.mp3', 'victoria-ficha.wav'],
]) {
  test(`remate completo al ganar y nota original al repetir con ${pista}`, async ({ page }) => {
    await observar(page)
    await page.getByRole('button', { name: 'Jugar La recta' }).click()
    await page.evaluate(() => window.tukiQA.cargar('recta'))
    await expect.poll(() => page.evaluate(() => window.transporte.duration)).toBeGreaterThan(1)
    if (pista === 'Una ficha mas.mp3') {
      await page.evaluate(() => { window.transporte.currentTime = window.transporte.duration - .1 })
    }
    await expect.poll(() => page.evaluate(() => decodeURI(window.transporte.currentSrc))).toContain(pista)
    await page.evaluate(async breve => {
      const ctx = new OfflineAudioContext(1, 1, 24000)
      const referencias = await Promise.all(['remate-la-menor.wav', breve].map(async archivo => {
        const r = await fetch(new URL('music/' + archivo, location.href))
        return { archivo, buffer: await ctx.decodeAudioData(await r.arrayBuffer()) }
      }))
      const frases: ReturnType<Window['frasesVictoria']> = []
      window.frasesVictoria = () => frases
      const inicio = AudioBufferSourceNode.prototype.start
      AudioBufferSourceNode.prototype.start = function (cuando, desde, duracion) {
        const referencia = referencias.find(r => r.buffer.length === this.buffer?.length)
        if (referencia && this.buffer) {
          const datos = this.buffer.getChannelData(0), esperados = referencia.buffer.getChannelData(0)
          const frase = { archivo: referencia.archivo,
            coincide: datos.every((valor, i) => Math.abs(valor - esperados[i]) < .0001),
            desde: desde ?? 0, duracion: this.buffer.duration - (desde ?? 0), termino: false }
          frases.push(frase)
          this.addEventListener('ended', () => { frase.termino = true }, { once: true })
        }
        inicio.call(this, cuando, desde, duracion)
      }
    }, breve)
    await page.getByRole('button', { name: 'Empujar', exact: true }).click()
    const resultado = page.getByRole('heading', { name: 'Completaste La recta', exact: true })
    await expect(resultado).toBeVisible()
    const primera = await page.evaluate(() => window.frasesVictoria())
    expect(primera).toHaveLength(1)
    expect(primera[0]).toMatchObject({ archivo: 'remate-la-menor.wav', coincide: true, desde: 0, termino: false })
    expect(primera[0].duracion).toBeCloseTo(6.9435, 3)
    // The result is usable while the full phrase plays, with the existing music attenuation.
    await expect(page.getByRole('button', { name: 'Repetir', exact: true })).toBeEnabled()
    expect(await page.evaluate(() => window.gananciasMusica()[1])).toBeCloseTo(10 ** (-12 / 20), 3)
    if (pista === 'Pregunta y Respuesta.mp3') {
      await page.getByRole('button', { name: 'Historial de soluciones', exact: true }).click()
      const desde = await page.evaluate(() => window.transporte.currentTime)
      await expect.poll(() => page.evaluate(() => window.transporte.currentTime), { timeout: 12000 }).toBeGreaterThan(desde + primera[0].duracion)
      expect(await page.evaluate(() => window.frasesVictoria()[0].termino)).toBe(false)
      expect(await page.evaluate(() => window.gananciasMusica()[1])).toBeCloseTo(10 ** (-12 / 20), 3)
      await page.getByRole('dialog', { name: 'Historial de soluciones' }).getByRole('button', { name: 'Cerrar' }).click()
    }
    await expect.poll(() => page.evaluate(() => window.frasesVictoria()[0].termino)).toBe(true)
    await expect.poll(() => page.evaluate(() => window.gananciasMusica()[1])).toBeCloseTo(1, 3)
    await page.getByRole('button', { name: 'Repetir', exact: true }).click()
    await expect.poll(() => page.evaluate(() => window.frasesVictoria().length)).toBe(2)
    const repetida = (await page.evaluate(() => window.frasesVictoria()))[1]
    expect(repetida).toMatchObject({ archivo: breve, coincide: true, desde: .48 })
    expect(repetida.duracion).toBeCloseTo(.72, 3)
    await expect(resultado).toBeVisible()
    await expect.poll(() => page.evaluate(() => window.gananciasMusica()[1])).toBeCloseTo(1, 3)
  })
}

test('el remate responde con la segunda pista y se corta al editar sin perder el premio', async ({ page }) => {
  await observar(page)
  await page.getByRole('button', { name: 'Jugar La recta' }).click()
  await page.evaluate(() => window.tukiQA.cargar('recta'))
  await expect.poll(() => page.evaluate(() => window.transporte.duration)).toBeGreaterThan(1)
  await page.evaluate(() => { window.transporte.currentTime = window.transporte.duration - .1 })
  await expect.poll(() => page.evaluate(() => decodeURI(window.transporte.currentSrc))).toContain('Una ficha mas.mp3')
  const respuesta = page.evaluate(async () => {
    const ctx = new OfflineAudioContext(1, 1, 24000)
    const r = await fetch(new URL('music/remate-la-menor.wav', location.href))
    const esperada = await ctx.decodeAudioData(await r.arrayBuffer())
    const inicio = AudioBufferSourceNode.prototype.start
    return new Promise<{ coincide: boolean; fase: string; victoria: boolean; corteInmediato: boolean }>(resolve => {
      AudioBufferSourceNode.prototype.start = function (cuando, desde, duracion) {
        if (this.buffer?.length !== esperada.length) return inicio.call(this, cuando, desde, duracion)
        AudioBufferSourceNode.prototype.start = inicio
        const datos = this.buffer.getChannelData(0), referencia = esperada.getChannelData(0)
        const coincide = [317, 7103, 15215].every(i => Math.abs(datos[i] - referencia[i]) < .0001)
        // Keep this real source sounding until the editor stops it, even if a frame
        // takes longer than the sample. A natural end must never satisfy this check.
        this.loop = true
        const fin = new Promise<void>(terminar => this.addEventListener('ended', () => terminar(), { once: true }))
        inicio.call(this, cuando, desde, duracion)
        queueMicrotask(async () => {
          const fase = window.tukiQA.estado().fase
          const victoria = document.querySelector('#bandeja h2')?.textContent === 'Meta alcanzada'
          const detener = this.stop.bind(this)
          let corteInmediato = false
          this.stop = instante => {
            corteInmediato = (instante ?? 0) <= this.context.currentTime
            detener(instante)
          }
          document.querySelector<HTMLButtonElement>('[data-action=editar]')!.click()
          if (corteInmediato) await fin
          resolve({ coincide, fase, victoria, corteInmediato })
        })
      }
      document.querySelector<HTMLButtonElement>('[data-action=empujar]')!.click()
    })
  })
  expect(await respuesta).toEqual({ coincide: true, fase: 'prueba', victoria: true, corteInmediato: true })
  await expect(page.getByRole('button', { name: 'Empujar', exact: true })).toBeEnabled()
  expect(await page.evaluate(() => window.tukiPrueba.progreso())).toEqual(['recta'])
})

test('si faltan los dos MP3, el juego continúa y evita reintentos en bucle', async ({ page }) => {
  const errores: string[] = [], archivos = new Set<string>()
  let solicitudes = 0
  page.on('pageerror', error => errores.push(error.message))
  await page.route('**/music/*.mp3', route => {
    solicitudes++
    archivos.add(route.request().url())
    return route.fulfill({ status: 404, body: '' })
  })
  await observar(page)
  await page.getByRole('button', { name: 'Jugar La recta' }).click()
  await expect.poll(() => archivos.size).toBe(2)
  await expect.poll(() => page.evaluate(() => !!window.transporte.error)).toBe(true)
  await page.getByRole('button', { name: 'Empujar', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Cadena detenida' })).toBeVisible()
  expect(solicitudes).toBe(2)
  expect(errores).toEqual([])
})

test.describe('señal de Mesa y silencio al volver a editar', () => {
  test.use({ viewport: { width: 960, height: 640 } })
  for (const montaje of ['recta', 'taza-mixta', 'llave-abierta', 'vuelta', 'subibaja', 'puente', 'taller100']) {
    test(montaje, async ({ page }) => {
      test.slow(true, 'El recorrido físico se ejecuta completo con renderizado por software')
      await observar(page)
      await page.getByRole('button', { name: 'Jugar La recta' }).click()
      await expect(page.getByRole('button', { name: 'Empujar', exact: true })).toBeEnabled()
      if (montaje !== 'recta') await page.evaluate(id => window.tukiQA.cargar(id), montaje)
      await page.evaluate(() => window.medirMesa())
      await page.getByRole('button', { name: 'Empujar', exact: true }).click()
      const resultado = montaje === 'recta' ? 'Cadena detenida' : /^(Completaste|Resolviste) /
      await page.getByRole('heading', { name: resultado, exact: true }).waitFor()
      const pico = await page.evaluate(() => window.medirMesa())
      expect(pico).toBeGreaterThan(.005)
      await page.getByRole('button', { name: /^(Detener y editar|Editar armado)$/ }).click()
      await expect.poll(() => page.evaluate(() => window.medirMesa())).toBeLessThan(.0001)
    })
  }
})
