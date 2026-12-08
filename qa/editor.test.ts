import { acreditarVictoria } from '../src/progreso'
import { describe, it, expect, beforeAll } from 'vitest'
import { Editor, validarPieza } from '../src/editor'
import { nivelPorId, validarNivel } from '../src/levels'
import { initPhysics, gana } from '../src/simulation'
import { leer, guardar } from '../src/progreso'
import type { PiezaColocada, Vec3 } from '../src/types'
beforeAll(initPhysics)
const n = nivelPorId('curva')
const pieza = (id: string, x: number, z: number): PiezaColocada => ({
  id,
  tipo: 'domino',
  posicion: [x, 0, z],
  giroY: 90,
  apoyo: 'tablero',
})
describe('Edición confirmada', () => {
  it('fila atómica, IDs propios, retiro y corrección individual', () => {
    const e = new Editor(n),
      tramo = e.trazar(
        [
          [-0.14, 0, 0.07],
          [0.18, 0, 0.07],
        ],
        'tablero',
      )
    expect(tramo.error).toBe('Límite de fichas')
    expect(tramo.piezas).toHaveLength(10)
    expect(e.agregar(tramo.piezas)).toBe(true)
    expect(e.armado.saldo.domino).toBe(0)
    const inicial = structuredClone(e.armado)
    const id = e.armado.piezas[3].id
    e.seleccion = id
    e.retirar()
    expect(e.armado.saldo.domino).toBe(1)
    e.agregar([pieza('nueva', 0, -0.08)])
    e.deshacer()
    e.deshacer()
    expect(e.armado).toEqual(inicial)
    e.mover({ ...e.armado.piezas[3], posicion: [0, 0, -0.06] })
    expect(
      e.armado.piezas
        .filter((p, i) => JSON.stringify(p) !== JSON.stringify(inicial.piezas[i]))
        .map((p) => p.id),
    ).toEqual([id])
    e.deshacer()
    e.deshacer()
    expect(e.armado.piezas).toHaveLength(0)
    expect(e.armado.saldo.domino).toBe(10)
  })
  it('corta un arrastre rápido en un obstáculo y acepta huecos amplios', () => {
    const e = new Editor(n),
      ob = n.fijos.find((o) => o.id === 'obstaculo')!
    const z = ob.posicion[2]
    const r = e.trazar(
      [
        [-0.09, 0, z],
        [0.12, 0, z],
      ],
      'tablero',
    )
    expect(r.piezas.length).toBeGreaterThan(0)
    expect(r.piezas.every((p) => p.posicion[0] < ob.posicion[0] - .026)).toBe(true)
    expect(validarPieza(n, pieza('centro', ob.posicion[0], z), [])).toBe('Separá las piezas')
    expect(e.agregar([pieza('a', -0.08, 0.08), pieza('b', 0.11, 0.08)])).toBe(true)
    expect(e.agregar([pieza('a', -0.08, 0.08)])).toBe(false)
    expect(validarPieza(n, pieza('a', 0.211, 0), [])).toBe('Apoyá toda la base')
    const antes = e.armado
    expect(e.mover({ ...e.armado.piezas[0], posicion: [0.6, 0, 0] })).toBe(false)
    expect(e.armado).toBe(antes)
  })
  it('corta el trazo al borde de un libro', () => {
    const libro = nivelPorId('libro'),
      e = new Editor(libro)
    const s = libro.superficies.find((s) => s.objeto === 'libro-alto')!
    const obj = libro.fijos.find((o) => o.id === s.objeto)!,
      y = (s.altura ?? 0.018) * (obj.escala?.[1] ?? 1) + obj.posicion[1]
    const z = obj.posicion[2] + 0.035
    const p: Vec3 = [obj.posicion[0] + .05, y, z]
    const r = e.trazar([p, [0.18, y, z]], s.id)
    expect(r.piezas.length).toBeGreaterThan(0)
    expect(r.piezas.length).toBeLessThan(e.disponibles('domino'))
    expect(e.agregar(r.piezas)).toBe(true)
  })
})
it('rechaza nivel inválido y exige superar el umbral causal', () => {
  const malo = structuredClone(n)
  malo.objetos!.push(malo.objetos![0])
  expect(() => validarNivel(malo)).toThrow()
  expect(gana(true, 0.5)).toBe(false)
  expect(gana(true, 0.49999)).toBe(true)
  expect(gana(false, 0)).toBe(false)
})
it('conserva ajustes y soporta almacenamiento ilegible o bloqueado', () => {
  const datos = new Map<string, string>()
  const storage = () => ({ getItem: (k: string) => datos.get(k) ?? null, setItem: (k: string, v: string) => { datos.set(k, v) } })
  const p = leer(storage)
  p.completados = ['recta', 'curva']
  p.movimiento = 'reducido'
  p.audio = false
  expect(guardar(p, storage)).toBe(true)
  expect(leer(storage)).toEqual(p)
  for (const d of ['{', '{"version":2}']) {
    datos.clear(); datos.set('tuki.v1.preferencias.audio', d)
    expect(leer(storage).completados).toEqual([])
  }
  expect(
    guardar(p, () => {
      throw Error()
    }),
  ).toBe(false)
  expect(p.completados).toEqual(['recta', 'curva'])
})

it('usa un espacio nuevo sin leer ni borrar progreso anterior', () => {
  const leidas: string[] = [], escritas: string[] = []
  const p = leer(() => ({getItem: key => {leidas.push(key); return null}, setItem: key => {escritas.push(key)}}))
  expect(leidas.length).toBeGreaterThan(0)
  expect(leidas.every(k => k.startsWith('tuki.v1.'))).toBe(true)
  expect(p.completados).toEqual([])
  expect(p.apariencia).toBe('claro')
  expect(escritas).toEqual([])
})

it.each(['claro', 'oscuro', 'sistema'] as const)('guarda la apariencia %s sin perder progreso ni preferencias anteriores', apariencia => {
  const datos = new Map([['tuki.v1.campana.recta', 'true'], ['tuki.v1.campana.curva', 'true'], ['tuki.v1.preferencias.audio', 'false'], ['tuki.v1.preferencias.movimiento', '"reducido"'], ['tuki.v1.preferencias.apariencia', JSON.stringify(apariencia)]])
  const storage = () => ({ getItem: (k: string) => datos.get(k) ?? null, setItem: (k: string, v: string) => { datos.set(k, v) } })
  const p = leer(storage)
  expect(p).toMatchObject({ apariencia, completados: ['recta', 'curva'], audio: false, movimiento: 'reducido' })
  guardar(p, storage)
  expect(leer(storage)).toEqual(p)
})

it.each([undefined, null, 'desconocido', 2])('una apariencia ausente o inválida (%s) conserva el progreso', apariencia => {
  const datos = new Map([['tuki.v1.campana.recta', 'true'], ['tuki.v1.preferencias.audio', 'false'], ['tuki.v1.preferencias.apariencia', JSON.stringify(apariencia)]])
  expect(leer(() => ({ getItem: (k: string) => datos.get(k) ?? null, setItem() {} }))).toMatchObject({ apariencia: 'claro', completados: ['recta'], audio: false })
})

it('conserva únicamente los desbloqueos nuevos de cada victoria', () => {
  const p = leer(() => ({ getItem: () => null, setItem() {} }))
  const ganar = (id: Parameters<typeof nivelPorId>[0]) => acreditarVictoria(nivelPorId(id), p)
  expect(ganar('recta')).toMatchObject({ primera: true, abreTaller: true, desafios: ['La curva'], piezas: ['domino', 'inicio', 'meta','libro','bolsillo','atlas','cajaGrapas','cajaZapatos','cajaCubica','mate','pava','posavasos','yerbera','servilletero',
    'libroGrande','bolsilloGrande','atlasGrande','cajaGrapasGrande','cajaZapatosGrande','cajaCubicaGrande','estuche','cajaUtiles','cajaTe','paquete','cuaderno','portalibros'] })
  expect(ganar('recta')).toMatchObject({ primera: false, abreTaller: false, desafios: [], piezas: [] })
  ganar('curva')
  ganar('libro')
  expect(ganar('taza')).toMatchObject({ desafios: ['A la vuelta', 'La llave de paso'], piezas: ['embudo', 'taza', 'canal'] })
  expect(ganar('taza-llave').piezas).toEqual(expect.arrayContaining(['boton', 'palanca', 'compuerta']))
  expect(ganar('puerta').piezas).toEqual(['puerta'])
})
