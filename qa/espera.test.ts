import { beforeAll, expect, it } from 'vitest'
import { Editor, validarPieza } from '../src/editor'
import { nivelPorId, surfaceRect, vacio } from '../src/levels'
import { shapes } from '../src/shapes'
import { initPhysics, Simulation, type SimEvent } from '../src/simulation'
import type { Armado, Nivel, PiezaColocada } from '../src/types'
import { referencia } from './normalizacion'

beforeAll(initPhysics)
const nivel = nivelPorId('espera')
const domino = (id: string, x: number, z: number, apoyo: string, giroY = 90): PiezaColocada => ({
  id, tipo: 'domino', posicion: [x, surfaceRect(nivel, apoyo).y, z], giroY, apoyo,
})
const esDeFila = (p: PiezaColocada) => p.id.startsWith('fila-')
const arranque = () => referencia('espera').piezas.filter(p => ['d1', 'd2', 'taco', 'bola'].includes(p.id))
function conPiezas(piezas: PiezaColocada[]) {
  const a = vacio(nivel)
  a.piezas = piezas
  for (const p of piezas) a.saldo[p.tipo]--
  return a
}
function probar(armado: Armado, n: Nivel = nivel) {
  new Editor(n).cargar(armado)
  const sim = new Simulation(n, armado), eventos: SimEvent[] = []
  try {
    while (!sim.result && sim.tick < 36000) eventos.push(...sim.step())
    const activo = (id: string) => eventos.find(e => e.tipo === 'activo' && e.b === id)
    const contactoHoja = eventos.find(e => e.tipo === 'impacto' && [e.a, e.b].includes('bola') && [e.a, e.b].includes('puente/leaf'))
    return { resultado: sim.result, activo, contactoHoja, eventos }
  } finally { sim.dispose() }
}

it('permite construir el arranque desde la bandeja y ganar con las piezas colocadas por el jugador', () => {
  const editor = new Editor(nivel), ref = referencia('espera')
  expect(editor.armado.piezas).toEqual([])
  expect(nivel.objetos!.filter(p => ['domino', 'bolita', 'taco', 'retenedor'].includes(p.tipo))).toEqual([])
  expect(editor.armado.saldo).toMatchObject({ domino: 42, bolita: 1, taco: 1, retenedor: 1 })
  expect(() => editor.cargar({ ...ref, revision: 3 })).toThrow('Montaje de otra revisión')

  let taco = ''
  for (const p of arranque()) {
    const propuesta = p.tipo === 'bolita' ? { ...p, apoyo: taco + '/apoyo' } : p
    expect(editor.agregar([propuesta]), p.tipo).toBe(true)
    if (p.tipo === 'taco') taco = editor.seleccion!
  }
  expect(editor.armado.piezas.find(p => p.tipo === 'bolita')!.apoyo).toBe(taco + '/apoyo')
  expect(editor.armado.saldo).toMatchObject({ domino: 40, bolita: 0, taco: 0, retenedor: 1 })
  expect(editor.agregar(ref.piezas.filter(p => esDeFila(p) || p.tipo === 'retenedor'))).toBe(true)
  expect(probar(editor.armado).resultado).toBe('victoria')
})

it.each(['espera', 'espera-alternativo'])('%s gana por el cruce físico de la bola tras accionar la palanca', nombre => {
  const a = referencia(nombre), r = probar(a)
  const fichas = a.piezas.filter(esDeFila)
  expect(fichas).toHaveLength(nombre === 'espera' ? 30 : 36)
  const pasos = fichas.map(p => r.activo(p.id)!.paso)
  expect(pasos).toEqual([...pasos].sort((a, b) => a - b))
  const mando = r.activo('mando/paddle')!, apertura = r.activo('puente/leaf')!
  expect(mando.a).toBe(fichas.at(-1)!.id)
  expect(apertura.a).toBe('mando/paddle')
  const captura = r.eventos.find(e => e.tipo === 'captura' && e.b === 'bola')!
  const salida = r.eventos.find(e => e.tipo === 'liberacion' && e.b === 'bola')!
  expect(captura.paso).toBeLessThan(mando.paso)
  expect(r.contactoHoja!.paso).toBeGreaterThan(Math.max(apertura.paso, salida.paso))
  expect(r.activo('meta')!.a).toBe('bola')
  expect(r.activo('meta')!.paso).toBeGreaterThan(r.contactoHoja!.paso)
  expect(r.resultado).toBe('victoria')
})

it.each(['sin retenedor', 'demasiado pronto', 'sin cable'])('%s impide la victoria aun con la palanca activada', caso => {
  const n = structuredClone(nivel), a = referencia(caso === 'demasiado pronto' ? 'espera-fallo' : 'espera')
  if (caso === 'sin retenedor') {
    const editor = new Editor(n)
    editor.cargar(a)
    editor.seleccion = 'retenedor'
    expect(editor.retirar()).toBe(true)
    Object.assign(a, editor.armado)
  }
  if (caso === 'sin cable') n.instalacion!.conexiones = []
  const r = probar(a, n)
  expect(r.activo('mando/paddle')).toBeDefined()
  if (caso === 'sin cable') expect(r.activo('puente/leaf')).toBeUndefined()
  if (caso === 'demasiado pronto') expect(r.contactoHoja!.paso).toBeLessThan(r.activo('mando/paddle')!.paso)
  expect(r.resultado).toBe('detenida')
})

it.each(['d1', 'd2', 'bola', 'taco'])('la solución de referencia pierde al omitir %s del arranque', id => {
  const piezas = referencia('espera').piezas.filter(p => p.id !== id)
  if (id === 'taco') {
    const bola = piezas.find(p => p.tipo === 'bolita')!
    bola.apoyo = 'libro/apoyo'
    bola.posicion[1] = surfaceRect(nivel, bola.apoyo).y + .008
  }
  expect(probar(conPiezas(piezas)).resultado).toBe('detenida')
})

it('colocar la bolita sobre el taco junto a la bandera no gana al bajar el puente', () => {
  const piezas = referencia('espera').piezas.filter(p => p.tipo !== 'retenedor')
  const taco = piezas.find(p => p.tipo === 'taco')!, bola = piezas.find(p => p.tipo === 'bolita')!
  taco.apoyo = 'destino/apoyo'
  taco.posicion = [.136, surfaceRect(nivel, taco.apoyo).y, .16]
  bola.posicion = [.131, taco.posicion[1] + shapes('spacer')[0].size[1] + .008, .16]
  const r = probar(conPiezas(piezas))
  expect(r.activo('puente/leaf')).toBeDefined()
  expect(r.activo('meta')).toBeUndefined()
  expect(r.resultado).toBe('detenida')
})

it('el hueco excede el alcance de una ficha y los resguardos dejan libre sólo el ancho del puente', () => {
  const pie = surfaceRect(nivel, 'pie/apoyo'), destino = surfaceRect(nivel, 'destino/apoyo')
  const alcance = Math.hypot(...shapes('domino')[0].size)
  const taco = shapes('spacer')[0].size
  expect(destino.y).toBeGreaterThan(alcance + taco[1])
  expect(destino.x - destino.w / 2 - (pie.x + pie.d / 2)).toBeGreaterThan(Math.max(alcance, Math.hypot(taco[0], taco[2])))
  const norte = surfaceRect(nivel, 'guarda-norte-2/apoyo'), sur = surfaceRect(nivel, 'guarda-sur-2/apoyo')
  const abertura = sur.z - sur.d / 2 - (norte.z + norte.d / 2)
  const hoja = shapes('leaf')[0].size[0], bola = shapes('ball')[0].size[0]
  expect(abertura).toBeGreaterThanOrEqual(hoja)
  expect(abertura - hoja).toBeLessThan(bola)
  expect(Math.min(norte.y, sur.y) - pie.y).toBeGreaterThan(alcance)
  const inicio = nivel.objetos!.find(p => p.id === 'inicio')!, mando = nivel.objetos!.find(p => p.id === 'mando')!
  expect(Math.hypot(mando.posicion[0] - inicio.posicion[0], mando.posicion[2] - inicio.posicion[2])).toBeGreaterThan(.70)
  expect(surfaceRect(nivel, mando.apoyo).y).toBeGreaterThan(alcance)
  const intento = domino('debajo', destino.x, destino.z, 'tablero')
  expect(validarPieza(nivel, intento, [])).toBe('Separá las piezas')
})

it.each([-1, 1])('el rodeo lateral %i alcanza la última ficha del pedestal con el puente levantado', lado => {
  const z = .16 + lado * .026
  const a = conPiezas([
    ...arranque(),
    domino('desvio', -.299, .16 + lado * .022, 'libro/apoyo', lado === 1 ? 65 : 115),
    domino('borde', -.260, z, 'libro/apoyo'),
    ...[-.208, -.174, -.135, -.096, -.057, -.018].map((x, i) => domino('paso-' + i, x, z, 'medio/apoyo')),
    domino('ultima', .017, .16 + lado * .034, 'pie/apoyo'),
  ])
  const r = probar(a)
  expect(r.activo('ultima')).toBeDefined()
  expect(r.activo('puente/leaf')).toBeUndefined()
  expect(r.activo('meta')).toBeUndefined()
  expect(r.resultado).toBe('detenida')
})

it.each([{ giro: -15, lado: 'sur' }, { giro: 15, lado: 'norte' }])('la bolita desviada golpea el resguardo $lado', ({ giro, lado }) => {
  const retenedor = referencia('espera').piezas.find(p => p.tipo === 'retenedor')!
  retenedor.posicion[0] += .004
  retenedor.giroY += giro
  const r = probar(conPiezas([...arranque(), retenedor]))
  const guarda = 'guarda-' + lado + '-2'
  expect(r.eventos.some(e => e.tipo === 'impacto' && [e.a, e.b].includes('bola') && [e.a, e.b].includes(guarda))).toBe(true)
  expect(r.contactoHoja).toBeUndefined()
  expect(r.activo('meta')).toBeUndefined()
  expect(r.resultado).toBe('detenida')
})

/** Keep the fork and both endpoints. Distribute the remaining tiles along the support surfaces,
 * optionally cutting inside the two back corners, as a player placing tiles by hand could do. */
function espaciarFila(cantidad: number, recorte: number) {
  const ref = referencia('espera'), fila = ref.piezas.filter(esDeFila)
  const camino = fila.slice(2).map(({ posicion: [x, , z] }, i) => {
    if (i === fila.length - 3) return [x, z]
    return [x + (x < -.19 ? recorte : x > .26 ? -recorte : 0), z < -.16 ? z + recorte : z]
  })
  const largo = [0]
  for (let i = 1; i < camino.length; i++) {
    largo.push(largo[i - 1] + Math.hypot(camino[i][0] - camino[i - 1][0], camino[i][1] - camino[i - 1][1]))
  }
  const puntos = Array.from({ length: cantidad - 2 }, (_, i) => {
    const distancia = largo.at(-1)! * i / (cantidad - 3)
    let j = 1
    while (j < largo.length - 1 && largo[j] < distancia) j++
    const t = (distancia - largo[j - 1]) / (largo[j] - largo[j - 1])
    return camino[j].map((v, eje) => camino[j - 1][eje] + t * (v - camino[j - 1][eje]))
  })
  const piezas = [...arranque(), ...fila.slice(0, 2)], tapas = [...new Set(fila.map(p => p.apoyo))]
  const [mx, , mz] = nivel.objetos!.find(p => p.id === 'mando')!.posicion
  for (const [i, [x, z]] of puntos.entries()) {
    const [sx, sz] = puntos[i + 1] ?? [mx, mz]
    const giro = Math.atan2(sx - x, sz - z) * 180 / Math.PI
    const pieza = tapas.map(tapa => domino('espaciada-' + i, x, z, tapa, giro))
      .find(p => !validarPieza(nivel, p, piezas))
    if (!pieza) throw new Error('Sin apoyo para la ficha ' + i)
    piezas.push(pieza)
  }
  return conPiezas([...piezas, ref.piezas.find(p => p.tipo === 'retenedor')!])
}

it.each([
  { cantidad: 24, recorte: .012, mando: false, gana: false },
  { cantidad: 25, recorte: 0, mando: false, gana: false },
  { cantidad: 25, recorte: .012, mando: true, gana: false },
  { cantidad: 26, recorte: .012, mando: true, gana: true },
  { cantidad: 27, recorte: 0, mando: true, gana: true },
])('$cantidad fichas, recorte de $recorte m: palanca $mando, victoria $gana', ({ cantidad, recorte, mando, gana }) => {
  const r = probar(espaciarFila(cantidad, recorte))
  expect(r.activo('espaciada-0')).toBeDefined()
  expect(!!r.activo('mando/paddle')).toBe(mando)
  if (mando && !gana) expect(r.activo('mando/paddle')!.paso).toBeGreaterThan(r.contactoHoja!.paso)
  expect(r.resultado).toBe(gana ? 'victoria' : 'detenida')
})
