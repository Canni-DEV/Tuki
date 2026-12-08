import { beforeAll, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { Editor, validarPieza } from '../src/editor'
import { nivelPorId } from '../src/levels'
import { initPhysics, Simulation, type SimEvent } from '../src/simulation'
import { assemblies } from '../src/shapes'
import { perfil, type Armado, type Vec3 } from '../src/types'
import { trazoRecta, trazoS } from './trazos'

const montajes = ['s', 'rampa', 'taza-fichas', 'taza-mixta', 'llave-abierta', 'bola-temprana']
type Montaje = { nombre: string; armado: Armado; esperado: 'detenida' | 'victoria'; grupos: string[][] }

function leer(nombre: string): Montaje {
  return JSON.parse(readFileSync(new URL(`./fixtures/${nombre}.json`, import.meta.url), 'utf8'))
}

function comprobarArmado(armado: Armado) {
  const nivel = nivelPorId(armado.nivel)
  // The internal reference is subject to the same support, overlap and inventory rules as a player's route.
  new Editor(nivel).cargar(armado)
  for (const pieza of armado.piezas) {
    expect(validarPieza(nivel, pieza, armado.piezas), pieza.id).toBeNull()
  }
}

function ejecutar(armado: Armado) {
  const sim = new Simulation(nivelPorId(armado.nivel), armado)
  try {
    const eventos: SimEvent[] = []
    while (!sim.result && sim.tick < 2400) eventos.push(...sim.step())
    expect(sim.result, 'El intento tiene que terminar por reposo o victoria').not.toBeNull()
    for (const { id, dynamic, body } of sim.actors.values()) {
      if (dynamic && body.isEnabled()) expect(body.isSleeping(), id).toBe(true)
    }
    return { resultado: sim.result, eventos, poses: sim.poses(), pasoFinal: sim.tick }
  } finally {
    sim.dispose()
  }
}

const contacto = (eventos: SimEvent[], a: string, b: string) =>
  eventos.find(e => e.tipo === 'impacto' && ((e.a === a && e.b === b) || (e.a === b && e.b === a)))?.paso

beforeAll(initPhysics)

describe('montajes físicos de control', () => {
  it('A la vuelta entrega la bola a la meta desde la canaleta', () => {
    const armado = leer('vuelta').armado
    const codo = armado.piezas.find(p => p.tipo === 'curva90')!
    const rampa = armado.piezas.find(p => p.tipo === 'rampa')!
    const { eventos } = ejecutar(armado)
    const descenso = contacto(eventos, 'bola', rampa.id)
    const entrada = contacto(eventos, 'bola', codo.id)
    const golpe = eventos.find(e => e.tipo === 'activo' && e.tipo === 'activo' && e.b === 'meta')
    expect(descenso).toBeDefined()
    expect(descenso).toBeGreaterThan(entrada!)
    expect(golpe?.paso).toBeGreaterThan(descenso!)
  })

  it.each(montajes)('%s se puede construir y reproduce su desenlace', slug => {
    const { armado, esperado } = leer(slug)
    comprobarArmado(armado)
    const { resultado, eventos } = ejecutar(armado)
    expect(resultado).toBe(esperado)
    expect(eventos.filter(e => e.tipo === 'empujon').map(e => e.paso)).toEqual([0])
    expect(eventos.filter(e => e.tipo === esperado)).toHaveLength(1)
  })

  it('la longitud de una rama determina si la bola llega antes o después de la apertura', () => {
    const corta = leer('llave-abierta').armado
    const larga = leer('bola-temprana').armado
    const entrada = (a: Armado) => a.piezas.filter(p => !p.id.startsWith('rama'))
    expect(entrada(corta)).toEqual(entrada(larga))

    const temprano = ejecutar(corta)
    const tarde = ejecutar(larga)
    const apertura = (ev: SimEvent[]) => ev.find(e => e.tipo === 'llave')!.paso
    expect(apertura(temprano.eventos) + 12).toBeLessThan(contacto(temprano.eventos, 'bola', 'receptor')!)
    const victoria = temprano.eventos.find(e => e.tipo === 'victoria')!.paso
    const bandeja = contacto(temprano.eventos, 'bola', 'gate/tray')
    if (bandeja !== undefined) expect(bandeja).toBeGreaterThan(contacto(temprano.eventos, 'bola', 'receptor')!)
    expect((temprano.pasoFinal - victoria) * perfil.paso).toBeGreaterThanOrEqual(1)
    expect(contacto(tarde.eventos, 'bola', 'gate/slider')).toBeLessThan(apertura(tarde.eventos))
    expect(contacto(tarde.eventos, 'bola', 'gate/diverter')).toBeLessThan(contacto(tarde.eventos, 'bola', 'gate/tray')!)
    expect(contacto(tarde.eventos, 'bola', 'receptor')).toBeUndefined()
    const gate = nivelPorId(larga.nivel).instalacion!.dispositivos.find(p => p.id === 'gate')!
    const tray = assemblies.shutter.find(p => p.key === 'tray')!
    const ang = gate.giroY * Math.PI / 180
    const giro = ang + tray.yaw!
    const [x, y, z] = tarde.poses.get('bola')!.p
    const dx = x - gate.posicion[0] - tray.at[0] * Math.cos(ang) - tray.at[2] * Math.sin(ang)
    const dz = z - gate.posicion[2] + tray.at[0] * Math.sin(ang) - tray.at[2] * Math.cos(ang)
    expect(Math.abs(dx * Math.cos(giro) - dz * Math.sin(giro))).toBeLessThan(.024)
    expect(Math.abs(dx * Math.sin(giro) + dz * Math.cos(giro))).toBeLessThan(.021)
    expect(y).toBeGreaterThan(0)
  })
})

describe('rutas y fallos derivados', () => {
  it('retira la pila de La llave de paso y recupera todo el armado con un solo deshacer', () => {
    const nivel = nivelPorId('taza-llave')
    const editor = new Editor(nivel)
    const inicial = structuredClone(editor.armado)
    editor.cargar(leer('llave-abierta').armado)
    const armado = structuredClone(editor.armado)
    editor.seleccion = 'taco'
    expect(editor.retirar()).toBe(false)

    expect(editor.retirarTodas()).toBe(true)
    expect(editor.armado).toEqual(inicial)
    expect(editor.seleccion).toBeNull()
    expect(editor.fallo).toBeNull()
    expect(editor.retirarTodas()).toBe(false)
    expect(editor.historia).toHaveLength(1)
    editor.deshacer()
    expect(editor.armado).toEqual(armado)
  })

  it('la meta de La recta termina de caer durante el segundo posterior a la victoria', () => {
    const editor = new Editor(nivelPorId('recta'))
    expect(editor.agregar(editor.trazar(trazoRecta, 'tablero').piezas)).toBe(true)
    const { eventos, pasoFinal, poses, resultado } = ejecutar(editor.armado)
    const victorias = eventos.filter(e => e.tipo === 'victoria')
    expect(resultado).toBe('victoria')
    expect(victorias).toHaveLength(1)
    expect((pasoFinal - victorias[0].paso) * perfil.paso).toBeGreaterThanOrEqual(1)
    const [x,,z] = poses.get('meta')!.q
    // The long axis of a domino lying on the table is nearly horizontal.
    expect(Math.abs(1 - 2 * (x * x + z * z))).toBeLessThan(.05)
  })

  it.each([3, 4, 5, 6])('la recta admite una fila manual de %i fichas', cantidad => {
    const editor = new Editor(nivelPorId('recta'))
    const piezas = Array.from({ length: cantidad }, (_, i) => ({
      id: 'd' + i, tipo: 'domino' as const, apoyo: 'tablero', giroY: 90,
      posicion: [-.081 + .162 * (i + 1) / (cantidad + 1), 0, 0] as Vec3,
    }))
    expect(editor.agregar(piezas)).toBe(true)
    expect(editor.armado.saldo.domino).toBe(6 - cantidad)
    expect(ejecutar(editor.armado).resultado).toBe('victoria')
  })

  it('una recta trazada gana, se interrumpe con un hueco y se repara en el editor', () => {
    const editor = new Editor(nivelPorId('recta'))
    const fila = editor.trazar(trazoRecta, 'tablero')
    expect(editor.agregar(fila.piezas)).toBe(true)
    expect(ejecutar(editor.armado).resultado).toBe('victoria')
    const centrales = editor.armado.piezas.slice(1, 3)
    for (const p of centrales) expect(editor.mover({ ...p, posicion: [p.posicion[0], 0, .075] })).toBe(true)
    expect(ejecutar(editor.armado).resultado).toBe('detenida')
    for (const p of centrales) expect(editor.mover(p)).toBe(true)
    expect(ejecutar(editor.armado).resultado).toBe('victoria')
  })

  it('una S trazada en un único gesto alcanza la meta y se deshace por completo', () => {
    const editor = new Editor(nivelPorId('curva'))
    const fila = editor.trazar(trazoS, 'tablero')
    expect(fila.piezas).toHaveLength(8)
    expect(editor.agregar(fila.piezas)).toBe(true)
    expect(editor.armado.saldo.domino).toBe(2)
    expect(ejecutar(editor.armado).resultado).toBe('victoria')
    editor.deshacer()
    expect(editor.armado.piezas).toEqual([])
    expect(editor.armado.saldo.domino).toBe(10)
  })

  it('una única ficha desplazada corta la S y volverla a su sitio la repara', () => {
    const armado = leer('s').armado
    const ficha = armado.piezas.find(p => p.id === 'd4')!
    const original = ficha.posicion[2]
    ficha.posicion[2] -= .020
    comprobarArmado(armado)
    expect(ejecutar(armado).resultado).toBe('detenida')
    ficha.posicion[2] = original
    expect(ejecutar(armado).resultado).toBe('victoria')
  })

  it('girar la cuarta ficha de la S corta la cadena y recuperar su ángulo la repara', () => {
    const editor = new Editor(nivelPorId('curva'))
    editor.cargar(leer('s').armado)
    const cuarta = editor.armado.piezas.find(p => p.id === 'd4')!
    expect(editor.mover({ ...cuarta, giroY: cuarta.giroY + 90 })).toBe(true)
    expect(ejecutar(editor.armado).resultado).toBe('detenida')
    expect(editor.mover(cuarta)).toBe(true)
    expect(ejecutar(editor.armado).resultado).toBe('victoria')
  })

  it.each([-.03, .065])('una curva suave de amplitud %f bordea el vasito y llega a la meta', amplitud => {
    const armado = leer('s').armado
    armado.piezas.forEach((p, i) => {
      const t = (i + 1) / 9
      p.posicion = [-.108 + .216 * t, 0, amplitud * Math.sin(Math.PI * t)]
      p.giroY = Math.atan2(.216, amplitud * Math.PI * Math.cos(Math.PI * t)) * 180 / Math.PI
    })
    comprobarArmado(armado)
    expect(ejecutar(armado).resultado).toBe('victoria')
  })

  it.each(['bola', 'rampa'])('el descenso de cuatro dominós se interrumpe al retirar la pieza %s', id => {
    const editor = new Editor(nivelPorId('libro'))
    editor.cargar(leer('rampa').armado)
    expect(editor.disponibles('domino')).toBe(0)
    editor.seleccion = id
    expect(editor.retirar()).toBe(true)
    expect(ejecutar(editor.armado).resultado).toBe('detenida')
  })

  it('la rampa desalineada entrega la bola fuera de la fila y se repara girándola', () => {
    const armado = leer('rampa').armado
    const rampa = armado.piezas.find(p => p.tipo === 'rampa')!
    rampa.giroY = 140
    comprobarArmado(armado)
    const { resultado, eventos } = ejecutar(armado)
    expect(resultado).toBe('detenida')
    expect(contacto(eventos, 'bola', 'rampa')).toBeDefined()
    expect(eventos.some(e => e.tipo === 'descarte' && e.a === 'bola')).toBe(true)
    expect(contacto(eventos, 'bola', 'd3')).toBeUndefined()
    rampa.giroY = 90
    expect(ejecutar(armado).resultado).toBe('victoria')
  })

  it('una tercera construcción entra por el extremo expuesto del canal con piezas sobrantes', () => {
    const armado = leer('taza-mixta').armado
    armado.piezas = armado.piezas.filter(p => p.tipo !== 'embudo')
    armado.saldo.embudo++
    const receptor = armado.piezas.find(p => p.id === 'receptor')!
    receptor.posicion = [.155, 0, -.044]
    receptor.giroY = 45
    comprobarArmado(armado)
    const { resultado, eventos } = ejecutar(armado)
    expect(resultado).toBe('victoria')
    expect(contacto(eventos, 'bola', 'canal')).toBeLessThan(contacto(eventos, 'bola', 'receptor')!)
    expect(armado.saldo.domino).toBeGreaterThan(0)
  })
})
