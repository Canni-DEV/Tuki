import { trayectoriaLanzador } from './trayectoria'
import { configurable } from './dispositivos'
import type { EstadoDispositivo } from './dispositivos-simulacion'
import * as THREE from 'three'
import { loadModel, instance, tableFrame } from './modelos'
import { activosDeMesa, tiposDeMesa, prepararIconos, urlMiniatura } from './precarga'
import type { Espacio } from './espacio'
import { surfaceRect, conApoyos, objetosDeNivel, niveles } from './levels'
import tendidos from './tendidos-campana.json'
import { borne, obstaculoCable, radioCable, SuperficiesCable, type Tendido } from './cables'
import { initPhysics } from './simulation'
import { contactosDePieza, admiteVoladizo } from './contactos'
import { shapes, assemblies, partRotation, bases, escenario } from './shapes'
import { diametroBaseLanzador } from './formas-dispositivos'
import { familiaApoyada, validarPieza } from './editor'
import { crearSello } from './sellos'
import { SuspiroVictoria, duracionVictoria } from './victoria'
import { claveConexion, esMesaLibre, puedeCablear, objetosInstalados, pieceAsset, esMando, esReceptor, type Conexion } from './types'
import type { Nivel, PiezaColocada, Pose, TipoColocable, Vec3 } from './types'

type Poses = Map<string, { p: Vec3, q: [number, number, number, number] }>
export type ActualizacionMatrices = 'inmediata' | 'alRenderizar'
interface ModeloMesa {
  root: THREE.Group
  reposo: Pose & { id: string }
  moverPartes?: (poses?: Poses) => void
  sello?: THREE.Sprite
}
type Previa = { piezas: PiezaColocada[]; error: string | null }
type DetallePrevia = { pieza: PiezaColocada; otras: PiezaColocada[]; objeto?: string }
type RutaCable = { reposo: Tendido; limites: THREE.Box3; grupo: THREE.Group }
interface IndicadorDispositivo {
  root: THREE.Group
  altura: number
  fase: EstadoDispositivo['fase']
  resorte?: THREE.Object3D
  sello?: THREE.Sprite
}
const simbolosDispositivo: Record<EstadoDispositivo['fase'], string> = {
  vacio: '', cargando: '…', cargado: '●', demora: '◷', expulsion: '↑', descargado: '✓', moviendo: '↑', bloqueado: '×',
}
type Surface = ReturnType<typeof surfaceRect> & Nivel['superficies'][number]
const deg = THREE.MathUtils.degToRad
const vertical = new THREE.Vector3(0, 1, 0)

function ring(radius: number, thickness: number, material: THREE.Material) {
  const mesh = new THREE.Mesh(new THREE.RingGeometry(radius - thickness, radius + thickness, 56), material)
  mesh.rotation.x = -Math.PI / 2
  return mesh
}

function planarShape(xz: number[], material: THREE.Material) {
  const shape = new THREE.Shape()
  for (let i = 0; i < xz.length; i += 2) {
    if (i === 0) shape.moveTo(xz[i], -xz[i + 1])
    else shape.lineTo(xz[i], -xz[i + 1])
  }
  shape.closePath()
  const mesh = new THREE.Mesh(new THREE.ShapeGeometry(shape), material)
  mesh.rotation.x = -Math.PI / 2
  return mesh
}

function arrow(material: THREE.Material) {
  return planarShape([-.0012, 0, .0012, 0, .0012, .009, .0042, .009, 0, .016, -.0042, .009, -.0012, .009], material)
}

function flat(color: number, opacity = 1) {
  return new THREE.MeshBasicMaterial({ color, opacity, transparent: opacity < 1, side: THREE.DoubleSide, depthWrite: opacity === 1 })
}

const huellas: Partial<Record<TipoColocable, [number, number]>> = {
  taco: [.024, .026], boton: [.031, .031], palanca: [.022, .023], compuerta: [.085, .060], puerta: [.06, .023],
  inicio: [.025, .008], meta: [.025, .008],
  lanzador: [diametroBaseLanzador, diametroBaseLanzador], retenedor: [.046, .066], placa: [.054, .054], elevador: [.090, .070],
  canal: [.026, .09], curva90: [.075, .075],
  pendulo: [.052, .028], balancin: [.038, .024], puente: [.04, .025],
  domino: [.025, .008], bolita: [.016, .016], rampa: [.032, .095], embudo: [.054, .054],
}

function footprint(tipo: TipoColocable) {
  return escenario[pieceAsset(tipo)]?.tamanoEnPlanta ?? huellas[tipo]!
}

function radioHuella(tipo: TipoColocable) {
  return tipo === 'lanzador' ? diametroBaseLanzador / 2 : Math.hypot(...footprint(tipo)) / 2
}

function localXZ(point: THREE.Vector3, surface: Surface) {
  const x = point.x - surface.x, z = point.z - surface.z
  const cos = Math.cos(surface.ang), sin = Math.sin(surface.ang)
  return [x * cos - z * sin, x * sin + z * cos]
}

function disposeOwned(root: THREE.Object3D) {
  disposeGeometry(root)
  root.traverse(node => {
    node.userData.disposeOverlay?.()
    if (node instanceof THREE.Sprite && ['extremo', 'letra-mando', 'estado-dispositivo'].includes(node.name)) {
      node.material.map?.dispose(); node.material.dispose()
    }
  })
}
function disposeGeometry(root: THREE.Object3D) {
  root.traverse(node => {
    if (node instanceof THREE.Mesh && node.userData.generated) node.geometry.dispose()
  })
}

function generated<T extends THREE.Object3D>(root: T): T {
  root.traverse(node => { if (node instanceof THREE.Mesh) node.userData.generated = true })
  return root
}

// Resolver los nodos y la pose de reposo una sola vez por instancia del modelo.
function prepararPartes(root: THREE.Group, asset: string, id: string) {
  const definicion = assemblies[asset]
  if (!definicion) return
  const partes = definicion.map(p => ({
    nodo: root.getObjectByName(p.key)!, clave: id + '/' + p.key,
    posicion: p.at, rotacion: partRotation(p),
  }))
  const inversa = new THREE.Quaternion()
  const actualizarHerrajes = prepararHerrajes(root, asset)
  return (poses?: Poses) => {
    if (poses) inversa.copy(root.quaternion).invert()
    for (const parte of partes) {
      const pose = poses?.get(parte.clave)
      if (pose) {
        parte.nodo.position.fromArray(pose.p).sub(root.position).applyQuaternion(inversa)
        parte.nodo.quaternion.fromArray(pose.q).premultiply(inversa)
      } else {
        parte.nodo.position.fromArray(parte.posicion)
        parte.nodo.quaternion.copy(parte.rotacion)
      }
    }
    actualizarHerrajes?.()
  }
}

function prepararHerrajes(root: THREE.Group, asset: string) {
  if (asset === 'shutter') {
    const corredera = root.getObjectByName('slider')!, pinon = root.getObjectByName('pinon')!
    return () => { pinon.rotation.z = corredera.position.x / .0035 }
  }
  if (asset === 'drawbridge') {
    const hoja = root.getObjectByName('leaf')!, pasador = root.getObjectByName('pasador')!
    return () => {
      const apertura = THREE.MathUtils.clamp((hoja.rotation.x + 1.14) / .08, 0, 1)
      pasador.position.x = .017 + .007 * apertura
    }
  }
  if (asset.startsWith('springplate')) {
    const head = root.getObjectByName('head')!, resorte = root.getObjectByName('resorte')!
    return () => {
      resorte.quaternion.copy(head.quaternion)
      resorte.scale.y = head.position.distanceTo(resorte.position)
    }
  }
  if (asset.startsWith('lift')) {
    const platform = root.getObjectByName('platform')!, weight = root.getObjectByName('weight')!
    const lastre = Number(asset.slice(4)) / 1000
    const cuerdas = [0, 1].map(i => ({
      hilo: root.getObjectByName('cuerda-' + i)!, polea: root.getObjectByName('polea-' + i)!,
    }))
    return () => {
      for (let i = 0; i < cuerdas.length; i++) {
        const altura = i === 0 ? platform.position.y + .011 : weight.position.y + .008 + lastre
        const { hilo, polea } = cuerdas[i]
        hilo.position.y = (.168 + altura) / 2
        hilo.scale.y = Math.max(.001, .168 - altura)
        polea.rotation.y = (platform.position.y - .012) / .007
      }
    }
  }
}

export class Mesa {
  private curvaTiro = new THREE.Line(new THREE.BufferGeometry(),new THREE.LineDashedMaterial({color:0xd49a49,dashSize:.008,gapSize:.005}))
  private claveTiro = ''
  private readonly objetos: Nivel['fijos']
  readonly grupo = new THREE.Group()
  private get camera() { return this.espacio.camera }
  private get renderer() { return this.espacio.renderer }
  private get canvas() { return this.espacio.canvas }
  private get height() { return this.espacio.height }
  private get viewHeight() { return this.espacio.vista.alto }
  private invalidar() {
    // Preparar o retirar una mesa fuera de la escena no cambia la imagen visible.
    if (this.grupo.parent) this.espacio.invalidar()
  }
  private readonly conflicto = new THREE.BoxHelper(new THREE.Object3D(), 0xb34832)
  private circuitos = new THREE.Group()
  private terminales = new THREE.Group()
  private objetosCable = new Map<string,PiezaColocada>()
  private piezasCable?: PiezaColocada[]
  private conexionesCable?: Conexion[]
  private cablesEditables?: Conexion[]
  private previewCable = ''
  private superficiesCable?: SuperficiesCable
  private rutas = new Map<string, RutaCable>()
  mostrarCables(visible: boolean) { this.circuitos.visible = visible; this.invalidar() }
  recorridosCable() { return Array.from(this.rutas.values(), r => r.reposo.map(t => t.map(p => p.toArray()))) }
  private hilo = new THREE.MeshStandardMaterial({ color: 0x3c5055, roughness: .82 })
  private borne = new THREE.MeshStandardMaterial({ color: 0xd29b49, metalness: .48, roughness: .34 })
  motivoPuntero = 'Volvé a la mesa'
  private readonly limitesModelo = new Map<string, THREE.Box3>()
  private ray = new THREE.Raycaster()
  private plane = new THREE.Plane(new THREE.Vector3(0, 1, 0))
  private colliderOverlay?: typeof import('./scene-debug').mostrarColisionadores
  private readonly loaded = new Map<string, THREE.Group>()
  private readonly fixed = new Map<string, ModeloMesa>()
  private readonly sellos = new Map<Nivel['fijos'][number], THREE.Sprite>()
  private readonly placed = new Map<string, ModeloMesa>()
  private colocados: ModeloMesa[] = []
  private enSimulacion = false
  private readonly indicadores = new Map<string, IndicadorDispositivo>()
  private marcaCompuerta?: THREE.Sprite
  marcarCompuerta(id?: string, texto?: string) {
    if (this.marcaCompuerta) {
      this.marcaCompuerta.removeFromParent()
      this.marcaCompuerta.material.map?.dispose()
      this.marcaCompuerta.material.dispose()
      this.marcaCompuerta = undefined
    }
    if (id && texto) {
      const mecanismo = this.fixed.get(id)?.root
      if (mecanismo) {
        const sello = crearSello('mando', texto)
        sello.position.set(-.040, .039, .01)
        sello.scale.setScalar(.029)
        mecanismo.add(sello)
        this.marcaCompuerta = sello
      }
    }
    this.invalidar()
  }
  private cantoMeta?: THREE.MeshStandardMaterial
  private readonly recorridoLuz = { value: -1 }
  private readonly fuerzaLuz = { value: 1 }
  private inicioReflejo?: number
  private primeraVictoria = false
  private suprimirMotas = false
  private suspiro?: SuspiroVictoria
  private pausaReflejo?: number
  private surfaces: Surface[]
  private lastPieces?: PiezaColocada[]
  readonly tableroCamara: ReturnType<typeof surfaceRect>
  readonly contenidoCamara = new THREE.Box3()
  readonly objetosCamara = new THREE.Box3()
  private readonly fixedOccluders: THREE.Mesh[] = []
  private readonly pickables = new Map<string, THREE.Mesh[]>()
  private mallasPuntero?: { seleccionables: THREE.Mesh[]; solidas: THREE.Mesh[] }
  private detallePrevia?: DetallePrevia
  private selection = new THREE.Group()
  private contactos = new THREE.Group()
  private materialContacto = new THREE.MeshBasicMaterial({color:0x41aa81, transparent:true, opacity:.25, depthTest:false, depthWrite:false, side:THREE.DoubleSide})
  private bordeContacto = new THREE.LineBasicMaterial({color:0x197156, depthTest:false, transparent:true, opacity:.9})
  private marcaContacto = ''
  private avisoInestable?: ReturnType<typeof setTimeout>
  private piezasContacto?: PiezaColocada[]
  private previews = new THREE.Group()
  private previewTemplates = new Map<string, THREE.Group>()
  private coverMaterials = new Set<THREE.Material>()
  private previewKey = ''
  private selectionKey = ''
  private selectedId: string | null = null
  private selectedRadius = 0
  private selectedBase = 0
  private materials = {
    ink: flat(0x204d49), cream: flat(0xfff6d8), orange: flat(0xf68b36),
    valid: flat(0x266b60), fill: flat(0x90cba1, .31), invalid: flat(0xac4027),
    ghost: new THREE.MeshStandardMaterial({ color: 0xc6dfbb, transparent: true, opacity: .52, roughness: .86, depthWrite: false }),
    badGhost: new THREE.MeshStandardMaterial({ color: 0xf5b585, transparent: true, opacity: .48, roughness: .86, depthWrite: false }),
  }
  private retired = false

  constructor(private espacio: Espacio, readonly nivel: Nivel) {
    this.objetos = objetosDeNivel(nivel)
    this.surfaces = nivel.superficies.map(s => ({ ...s, ...surfaceRect(nivel, s.id) }))
    this.tableroCamara = surfaceRect(nivel, nivel.superficies.find(s =>
      nivel.fijos.some(o => o.id === s.objeto && o.activo === 'table'))!.id)
    this.conflicto.visible = false
    this.circuitos.add(this.terminales)
    this.grupo.add(this.curvaTiro)
    this.grupo.add(this.conflicto, this.selection, this.previews, this.contactos, this.circuitos)
    this.aplicarApariencia(espacio.oscuro)
  }

  aplicarApariencia(oscuro: boolean) {
    this.materials.ink.color.setHex(oscuro ? 0xb4d5ba : 0x204d49)
    this.materials.valid.color.setHex(oscuro ? 0x89bfa2 : 0x266b60)
    this.materials.invalid.color.setHex(oscuro ? 0xf2a078 : 0xac4027)
    this.materials.fill.opacity = oscuro ? .23 : .31
    this.materials.ghost.emissive.setHex(oscuro ? 0x2b4535 : 0)
    this.materials.badGhost.emissive.setHex(oscuro ? 0x593120 : 0)
    this.bordeContacto.color.setHex(oscuro ? 0x95d1ac : 0x197156)
    this.hilo.color.setHex(oscuro ? 0x70877e : 0x3c5055)
    this.conflicto.material.color.setHex(oscuro ? 0xf2a078 : 0xb34832)
    this.invalidar()
  }

  async preparar(piezas: PiezaColocada[], edicion: boolean, vigente: () => boolean) {
    const assets = activosDeMesa(this.nivel, piezas, edicion)
    const modelos = [...assets].filter(asset => !this.loaded.has(asset)).map(async asset => {
      this.loaded.set(asset, await loadModel(asset))
    })
    await Promise.all([...modelos, this.nivel.instalacion && initPhysics(),
      edicion && prepararIconos(this.espacio.perfilMiniaturas, this.nivel)])
    if (this.retired || !vigente()) return
    if (!this.fixed.size) await this.montar()
  }

  async anticiparHerramienta(tipo: TipoColocable, vigente: () => boolean) {
    const activo = pieceAsset(tipo), modelo = await loadModel(activo)
    if (this.retired || !vigente()) return
    this.loaded.set(activo, modelo)
    this.plantillaPrevia(tipo, activo, false)
    this.plantillaPrevia(tipo, activo, true)
  }

  muestrasDeEdicion() {
    const muestras = new THREE.Group()
    muestras.userData.piece = 'preview'
    for (const tipo of tiposDeMesa(this.nivel)) {
      const activo = pieceAsset(tipo)
      for (const invalida of [false, true]) {
        const plantilla = this.plantillaPrevia(tipo, activo, invalida)
        plantilla.position.set(0, 0, 0)
        plantilla.rotation.set(0, 0, 0)
        muestras.add(plantilla)
      }
    }
    return muestras
  }

  private async montar() {
    if (this.nivel.instalacion) this.dibujarCables([], [], [])
    for (const item of this.objetos) {
      const root = instance(this.loaded.get(item.activo)!, item.id)
      root.position.fromArray(item.posicion)
      root.rotation.y = deg(item.giroY)
      if (item.escala) root.scale.fromArray(item.escala)
      if (item.activo === 'book' && item.id !== 'libro-alto') this.tintCover(root, item.id)
      const meshes = this.collectMeshes(root)
      this.fixedOccluders.push(...meshes)
      if (item.rol === 'inicio' || item.rol === 'meta') this.pickables.set(item.id, meshes)
      if (item.activo === 'table') {
        const [sx,sy,sz] = item.escala ?? [1,1,1]
        const frame = tableFrame(.42*sx,.26*sz)
        frame.scale.set(1/sx,1/sy,1/sz)
        root.add(frame)
      }
      if (item.rol === 'inicio' || item.rol === 'meta') {
        const sello = crearSello(item.rol)
        this.sellos.set(item, sello)
        this.grupo.add(sello)
      }
      if (this.nivel.instalacion?.secuencias?.some(s => s.mandos.includes(item.id))) {
        const letra = crearSello('mando', item.id)
        letra.name = 'letra-mando'
        letra.position.set(0, .037, 0)
        letra.scale.setScalar(.029)
        root.add(letra)
      }
      if (item.rol === 'meta') this.prepararCanto(root)
      this.grupo.add(root)
      this.fixed.set(item.id, { root, reposo: item, sello: this.sellos.get(item),
        moverPartes: prepararPartes(root, item.activo, item.id) })
    }
    this.mallasPuntero = undefined
    for (const pieza of objetosInstalados(this.nivel)) this.registrarIndicador(pieza, this.fixed.get(pieza.id)!.root)
    if (new URLSearchParams(location.search).has('colisionadores')) {
      this.colliderOverlay = (await import('./scene-debug')).mostrarColisionadores
      if (this.retired) return
      for (const item of this.objetos) this.fixed.get(item.id)!.root.add(this.colliderOverlay(item.activo))
    }
    this.grupo.updateMatrixWorld(true)
    this.invalidar()
  }

  private prepararCanto(meta: THREE.Group) {
    meta.traverse(node => {
      if (!(node instanceof THREE.Mesh) || !(node.material instanceof THREE.MeshStandardMaterial) ||
          node.material.name !== 'Canto mandarina') return
      if (!this.cantoMeta) {
        const canto: THREE.MeshStandardMaterial = node.material.clone()
        canto.userData.tukiCanto = { recorrido: this.recorridoLuz, fuerza: this.fuerzaLuz }
        canto.onBeforeCompile = shader => {
          shader.uniforms.recorridoLuz = this.recorridoLuz
          shader.uniforms.fuerzaLuz = this.fuerzaLuz
          shader.vertexShader = 'varying float alturaCanto;\n' + shader.vertexShader.replace(
            '#include <begin_vertex>', '#include <begin_vertex>\nalturaCanto = position.y / 0.05;')
          shader.fragmentShader = 'uniform float recorridoLuz;\nuniform float fuerzaLuz;\nvarying float alturaCanto;\n' + shader.fragmentShader.replace(
            '#include <emissivemap_fragment>', `#include <emissivemap_fragment>
            float franja = 1.0 - smoothstep(0.0, 0.22, abs(alturaCanto - recorridoLuz));
            float luz = recorridoLuz > 1.5 ? 0.48 : franja;
            totalEmissiveRadiance += vec3(0.85, 0.48, 0.18) * luz * fuerzaLuz;`)
        }
        this.cantoMeta = canto
      }
      node.material = this.cantoMeta
    })
  }

  iniciarReflejo(t: number, primera = false) {
    this.terminarReflejo()
    this.inicioReflejo = t
    this.primeraVictoria = primera
  }

  actualizarReflejo(t: number, reducido: boolean, resultado = false) {
    if (this.inicioReflejo === undefined) return
    const transcurrido = t - this.inicioReflejo
    const duracion = this.primeraVictoria ? duracionVictoria : 500
    const terminado = reducido && !this.primeraVictoria ? resultado : transcurrido >= duracion
    if (terminado) {
      this.terminarReflejo()
      return
    }
    const avance = transcurrido / 500
    // Position is measured along the domino's own edge, even while the piece is falling.
    this.recorridoLuz.value = reducido ? 2 : avance < 1 ? .04 + avance * 1.2 : -1
    this.fuerzaLuz.value = !this.primeraVictoria ? 1 : reducido
      ? 1 - THREE.MathUtils.smoothstep(transcurrido, 0, duracionVictoria)
      : 1 + .65 * Math.max(0, 1 - transcurrido / 280)
    if (reducido) {
      this.suprimirMotas = true
      this.suspiro?.dispose()
      this.suspiro = undefined
    }
    if (this.primeraVictoria && !this.suprimirMotas) {
      if (!this.suspiro) {
        const meta = (this.fixed.get('meta') ?? this.placed.get('meta'))?.root
        if (meta) {
          this.suspiro = new SuspiroVictoria(meta)
          this.grupo.add(this.suspiro.motas)
        }
      }
      this.suspiro?.actualizar(transcurrido, this.height * this.renderer.getPixelRatio())
    }
    this.invalidar()
  }

  reflejoVisible(visible: boolean, t: number) {
    if (!visible) this.pausaReflejo ??= t
    else if (this.pausaReflejo !== undefined) {
      if (this.inicioReflejo !== undefined) this.inicioReflejo += t - this.pausaReflejo
      this.pausaReflejo = undefined
    }
  }

  terminarReflejo() {
    this.inicioReflejo = undefined
    this.pausaReflejo = undefined
    this.primeraVictoria = false
    this.suprimirMotas = false
    this.suspiro?.dispose()
    this.suspiro = undefined
    this.recorridoLuz.value = -1
    this.fuerzaLuz.value = 1
    this.invalidar()
  }

  private collectMeshes(root: THREE.Object3D) {
    const meshes: THREE.Mesh[] = []
    root.traverseVisible(node => { if (node instanceof THREE.Mesh) meshes.push(node) })
    return meshes
  }

  private tintCover(root: THREE.Object3D, id: string) {
    const colors: Record<string, number> = {
      'escalon-medio': 0x849783, 'escalon-bajo': 0x9a8061, 'base-del-libro': 0x6e7461,
    }
    const color = colors[id]
    if (!color) return
    const clones = new Map<THREE.Material, THREE.Material>()
    const tint = (material: THREE.Material) => {
      if (!material.name.startsWith('Tela encerada') || !(material instanceof THREE.MeshStandardMaterial)) return material
      let clone = clones.get(material)
      if (!clone) {
        const cover = material.clone()
        cover.color.setHex(color)
        this.coverMaterials.add(cover)
        clones.set(material, cover)
        clone = cover
      }
      return clone
    }
    root.traverse(node => {
      if (node instanceof THREE.Mesh) node.material = Array.isArray(node.material) ? node.material.map(tint) : tint(node.material)
    })
  }

  miniatura(tipo: TipoColocable) { return urlMiniatura(this.espacio.perfilMiniaturas, tipo) }

  encuadrar() { this.espacio.encuadrar() }
  superior() { this.espacio.superior() }

  actualizarSellos() {
    const pixel = this.viewHeight / this.height
    const diametro = THREE.MathUtils.clamp(.012 / pixel, 21, 30) * pixel
    const arriba = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 1)
    const [ancho, alto, fondo] = shapes('domino')[0].size
    const start = this.placed.get('inicio')
    if (start?.sello) {
      const direction = new THREE.Vector3(0, 0, 1).applyQuaternion(start.root.quaternion).transformDirection(this.camera.matrixWorldInverse)
      start.sello.material.rotation = Math.atan2(direction.y, direction.x)
    }
    for (const [pieza, sello] of this.sellos) {
      const giro = deg(pieza.giroY)
      const [sx, sy, sz] = pieza.escala ?? [1, 1, 1]
      // Project the top face's half-extents onto screen-up, including in plan view.
      const local = arriba.clone().applyAxisAngle(vertical, -giro)
      const borde = (Math.abs(local.x) * ancho * sx + Math.abs(local.z) * fondo * sz) / 2
      sello.position.fromArray(pieza.posicion)
      sello.position.y += alto * sy
      sello.position.addScaledVector(arriba, borde + 6 * pixel + diametro / 2)
      sello.scale.setScalar(diametro)
      if (pieza.rol === 'inicio') {
        const sentido = new THREE.Vector3().fromArray(this.nivel.empujon.impulsoLocal)
        sentido.y = 0
        sentido.applyAxisAngle(vertical, giro).transformDirection(this.camera.matrixWorldInverse)
        sello.material.rotation = Math.atan2(sentido.y, sentido.x)
      }
    }
  }

  private pointerRay(clientX: number, clientY: number) {
    const box = this.canvas.getBoundingClientRect()
    const x = ((clientX - box.left) / box.width) * 2 - 1
    const y = 1 - ((clientY - box.top) / box.height) * 2
    this.ray.setFromCamera(new THREE.Vector2(x, y), this.camera)
  }

  superficiePunto(clientX: number, clientY: number, y: number): Vec3 | null {
    this.pointerRay(clientX, clientY)
    this.plane.constant = -y
    const point = this.ray.ray.intersectPlane(this.plane, new THREE.Vector3())
    return point ? [point.x, point.y, point.z] : null
  }

  private mallasDeMesa() {
    if (!this.mallasPuntero) {
      const seleccionables = [...this.pickables.values()].flat()
      // Inicio y meta fijos también se pueden seleccionar. Conservar el orden de intersección.
      const solidas = [...new Set([...this.fixedOccluders, ...seleccionables])]
      this.mallasPuntero = { seleccionables, solidas }
    }
    return this.mallasPuntero
  }

  volumenesDirector(cuerpos: string[]) {
    const volumenes: import('./director').Volumen[] = []
    for (const [id, { root }] of [...this.fixed, ...this.placed]) {
      const caja = new THREE.Box3()
      for (const mesh of this.collectMeshes(root)) {
        if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox()
        caja.union(mesh.geometry.boundingBox!.clone().applyMatrix4(mesh.matrixWorld))
      }
      if (!caja.isEmpty()) volumenes.push({ id, min:caja.min.toArray(), max:caja.max.toArray() })
      for (const clave of cuerpos) if (clave.startsWith(id+'/')) {
        const parte = root.getObjectByName(clave.slice(id.length+1))
        if (!parte) continue
        const limites = new THREE.Box3().setFromObject(parte)
        if (!limites.isEmpty()) volumenes.push({ id:clave, min:limites.min.toArray(), max:limites.max.toArray() })
      }
    }
    return volumenes
  }

  ocultosDirector(origen: THREE.Vector3, objetivos: import('./director').Objetivo[]) {
    const ray = new THREE.Raycaster()
    return objetivos.filter(({ id, p }) => {
      const direccion = new THREE.Vector3(...p).sub(origen)
      ray.far = direccion.length()
      ray.set(origen, direccion.normalize())
      const primero = ray.intersectObjects(this.mallasDeMesa().solidas, false)[0]
      return primero && primero.object.userData.piece !== id.split('/')[0]
    }).length
  }

  alturaAnclaCamara(x: number, y: number) {
    this.pointerRay(x, y)
    // Only committed models participate: never ghosts, selection rings or labels.
    const meshes = this.mallasDeMesa().solidas.filter(mesh => {
      for (let o: THREE.Object3D | null = mesh; o; o = o.parent) if (!o.visible) return false
      return true
    })
    return this.ray.intersectObjects(meshes, false)[0]?.point.y ?? this.tableroCamara.y
  }

  private limitesDelModelo(activo: string) {
    let limites = this.limitesModelo.get(activo)
    if (!limites) {
      limites = new THREE.Box3().setFromObject(this.loaded.get(activo)!)
      this.limitesModelo.set(activo, limites)
    }
    return limites
  }

  private medirContenido(piezas: PiezaColocada[]) {
    const t = this.tableroCamara
    this.contenidoCamara.makeEmpty()
    this.objetosCamara.makeEmpty()
    for (const x of [-t.w/2, t.w/2]) for (const z of [-t.d/2, t.d/2])
      this.contenidoCamara.expandByPoint(new THREE.Vector3(x, 0, z).applyAxisAngle(vertical, t.ang).add(new THREE.Vector3(t.x, t.y, t.z)))
    const objetos = [...this.objetos.filter(o => o.activo !== 'table'),
      ...piezas.map(p => ({ ...p, activo: pieceAsset(p.tipo, p.configuracion), escala: undefined, rol: p.tipo }))]
    for (const o of objetos) {
      const limites = this.limitesDelModelo(o.activo)
      const matriz = new THREE.Matrix4().compose(new THREE.Vector3(...o.posicion),
        new THREE.Quaternion().setFromAxisAngle(vertical, deg(o.giroY)), new THREE.Vector3(...o.escala ?? [1, 1, 1]))
      const caja = limites.clone().applyMatrix4(matriz)
      this.contenidoCamara.union(caja)
      this.objetosCamara.union(caja)
      if (o.rol === 'meta' || o.rol === 'inicio')
        this.contenidoCamara.union(new THREE.Box3(new THREE.Vector3(-.035, 0, -.015), new THREE.Vector3(.035, .08, .015)).applyMatrix4(matriz))
    }
    this.espacio.actualizarLuz()
  }

  paneo(pos: Vec3) {
    return .55 * Math.max(-1, Math.min(1, new THREE.Vector3(...pos).project(this.camera).x))
  }

  proyectar(pos: Vec3) {
    const point = new THREE.Vector3(...pos).project(this.camera)
    const box = this.canvas.getBoundingClientRect()
    return { x: box.left + (point.x + 1) * box.width / 2, y: box.top + (1 - point.y) * box.height / 2 }
  }

  desplazarEnVista(pos: Vec3, horizontal: number, vertical: number): Vec3 {
    const derecha = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0)
    derecha.y = 0
    derecha.normalize()
    return [pos[0] + derecha.x * horizontal + derecha.z * vertical, pos[1],
      pos[2] + derecha.z * horizontal - derecha.x * vertical]
  }

  private cimaVisible(pieza: PiezaColocada, solids: THREE.Mesh[]) {
    const { tipo, posicion: pos, giroY } = pieza
    const asset = pieceAsset(tipo, pieza.configuracion)
    if (!this.loaded.has(asset)) return false
    const box = this.limitesDelModelo(asset)
    const centro = box.getCenter(new THREE.Vector3())
    const corona = tipo === 'embudo'
      ? Array.from({ length: 12 }, (_, i) => [.98 * Math.cos(i * Math.PI / 6), .98 * Math.sin(i * Math.PI / 6)])
      : [[0, 0], [-.8, 0], [.8, 0], [0, -.8], [0, .8]]
    return corona.some(([u, v]) => {
      const top = new THREE.Vector3(centro.x + u * (box.max.x - box.min.x) / 2, box.max.y,
        centro.z + v * (box.max.z - box.min.z) / 2)
        .applyAxisAngle(vertical, deg(giroY)).add(new THREE.Vector3(...pos))
      const projected = top.clone().project(this.camera)
      if (Math.abs(projected.x) > 1 || Math.abs(projected.y) > 1) return false
      this.ray.setFromCamera(new THREE.Vector2(projected.x, projected.y), this.camera)
      const front = this.ray.intersectObjects(solids, false)[0]
      return !front || front.distance >= this.ray.ray.origin.distanceTo(top) - .0006
    })
  }

  previaVisible(p: PiezaColocada) {
    const solids = this.mallasDeMesa().solidas.filter(mesh => mesh.userData.piece !== p.id)
    return this.cimaVisible(p, solids)
  }

  apuntar(clientX: number, clientY: number, tipo: TipoColocable, origen?: PiezaColocada, giroY = 0,
    validarMovimiento?: (pieza: PiezaColocada) => Previa,
    configuracion = origen?.configuracion): (Previa & { apoyo: string, posicion: Vec3 }) | null {
    this.pointerRay(clientX, clientY)
    const pointer = this.ray.ray.clone()
    this.motivoPuntero = 'Volvé a la mesa'
    const propuesta = (apoyo: string, posicion: Vec3): PiezaColocada => ({
      id: origen?.id ?? '@previa', tipo, ...(configuracion && { configuracion }), apoyo, posicion, giroY,
    })
    const piezas = this.lastPieces ?? []
    const excluded = origen && familiaApoyada(piezas, origen.id)
    const { solidas } = this.mallasDeMesa()
    const solids = excluded ? solidas.filter(mesh => !excluded.has(mesh.userData.piece)) : solidas
    const hit = this.ray.intersectObjects(solids, false)[0]
    const selected = hit?.object.userData.piece
    const candidates: { apoyo: string, posicion: Vec3, directo: boolean, distance: number }[] = []
    const radio = radioHuella(tipo)
    for (const s of this.surfaces) {
      if (excluded?.has(s.objeto) || !s.admite.includes(tipo)) continue
      this.plane.constant = -s.y
      const point = pointer.intersectPlane(this.plane, new THREE.Vector3())
      if (!point) continue
      const [x, z] = localXZ(point, s), seat = s.zona === 'asiento', direct = selected === s.objeto
      const margen = seat ? 0 : radio
      if (!(seat && direct) && (Math.abs(x) > s.w / 2 + margen || Math.abs(z) > s.d / 2 + margen)) continue
      if (s.objeto === 'mesa' && Math.abs(x) <= s.w / 2 && Math.abs(z) <= s.d / 2)
        this.motivoPuntero = 'Girá la cámara para ver la pieza'
      const y = s.y + (tipo === 'bolita' && !seat ? .008 : 0)
      const pos: Vec3 = seat ? [s.x, y, s.z] : [point.x, y, point.z]
      if (!direct && hit && hit.distance < pointer.origin.distanceTo(point) - .0006) {
        if (!this.cimaVisible(propuesta(s.id, pos), solids)) continue
      }
      candidates.push({ apoyo: s.id, posicion: pos, directo: direct, distance: pointer.origin.distanceTo(point) })
    }
    this.ray.ray.copy(pointer)
    candidates.sort((a, b) => Number(b.directo) - Number(a.directo) || a.distance - b.distance)
    const otras = excluded && !validarMovimiento ? piezas.filter(p => !excluded.has(p.id)) : piezas
    let primera = null
    for (const { apoyo, posicion } of candidates) {
      const pieza = propuesta(apoyo, posicion)
      const detalle: DetallePrevia = { pieza, otras }
      const resultado = validarMovimiento ? validarMovimiento(pieza)
        : { piezas: [pieza], error: validarPieza(this.nivel, pieza, otras, detalle) }
      if (!resultado.error) return { apoyo, posicion, ...resultado }
      // Si todos los apoyos fallan, el editor muestra el primer candidato con su propio motivo.
      if (!primera) {
        primera = { apoyo, posicion, ...resultado }
        if (!origen && !validarMovimiento) this.detallePrevia = detalle
      }
    }
    return primera
  }

  seleccionar(clientX: number, clientY: number): { id: string, aro: boolean } | null {
    this.pointerRay(clientX, clientY)
    const targets = this.mallasDeMesa().seleccionables
    const hit = this.ray.intersectObjects(targets, false)[0]
    const occluder = this.ray.intersectObjects(this.fixedOccluders, false)[0]
    if (this.selectedId && this.selectedRadius) {
      this.plane.constant = -this.selectedBase
      const point = this.ray.ray.intersectPlane(this.plane, new THREE.Vector3())
      if (point) {
        const radius = Math.hypot(point.x - this.selection.position.x, point.z - this.selection.position.z)
        const tolerance = Math.max(.002, this.viewHeight / Math.max(1, this.height) * 5)
        const nearRing = Math.abs(radius - this.selectedRadius) <= tolerance
        if (nearRing && (!occluder || occluder.distance + .001 >= point.distanceTo(this.ray.ray.origin))) return { id: this.selectedId, aro: true }
      }
    }
    if (hit && (!occluder || occluder.distance + .0002 >= hit.distance)) return { id: hit.object.userData.piece, aro: false }
    return null
  }

  elegirBorne(x: number, y: number, receptor: boolean) {
    const piezas = [...objetosInstalados(this.nivel),...this.lastPieces ?? []].filter(p => receptor ? esReceptor(p.tipo) : esMando(p.tipo))
    let cerca = 17, id: string | undefined
    for (const p of piezas) {
      const punto = this.proyectar(borne(p).punto.toArray() as Vec3)
      const distancia = Math.hypot(x - punto.x, y - punto.y)
      if (distancia < cerca) { cerca = distancia; id = p.id }
    }
    return id
  }
  private tubos(grupo: THREE.Group, ruta: Tendido) {
    disposeGeometry(grupo); grupo.clear()
    for (const puntos of ruta) {
      if (puntos.length < 2) continue
      // One ring at every validated vertex so a short bend never gets cut by length resampling.
      class Polilinea extends THREE.Curve<THREE.Vector3> {
        constructor() { super() }
        getPoint(t: number, out = new THREE.Vector3()) {
          const u = t * (puntos.length - 1), i = Math.min(Math.floor(u), puntos.length - 2)
          return out.copy(puntos[i]).lerp(puntos[i + 1], u - i)
        }
        getPointAt(t: number, out?: THREE.Vector3) { return this.getPoint(t, out) }
        getTangentAt(t: number, out = new THREE.Vector3()) {
          const i = Math.round(t * (puntos.length - 1))
          return out.subVectors(puntos[Math.min(i + 1, puntos.length - 1)], puntos[Math.max(0, i - 1)]).normalize()
        }
      }
      const tubo = new THREE.Mesh(new THREE.TubeGeometry(new Polilinea(), puntos.length - 1, radioCable, 8, false), this.hilo)
      tubo.castShadow = true; tubo.receiveShadow = true
      grupo.add(generated(tubo))
    }
  }
  private dibujarCables(piezas: PiezaColocada[], cables: Conexion[], previas: PiezaColocada[]) {
    const conexionesCambiaron = !this.conexionesCable || cables !== this.cablesEditables
    const conexiones = conexionesCambiaron ? [...this.nivel.instalacion?.conexiones ?? [], ...cables] : this.conexionesCable!
    this.cablesEditables = cables
    previas = previas.filter(obstaculoCable)
    const preview = previas.length ? JSON.stringify(previas) : ''
    if (piezas === this.piezasCable && !conexionesCambiaron && this.previewCable === preview) return
    this.piezasCable = piezas; this.conexionesCable = conexiones; this.previewCable = preview
    const porId = new Map([...piezas.filter(obstaculoCable), ...previas].map(p => [p.id, p]))
    const cambios = [...new Set([...this.objetosCable.keys(), ...porId.keys()])].filter(id => {
      const a = this.objetosCable.get(id), b = porId.get(id)
      return a !== b && (!a || !b || pieceAsset(a.tipo, a.configuracion) !== pieceAsset(b.tipo, b.configuracion) || a.giroY !== b.giroY || a.posicion.some((x, i) => x !== b.posicion[i]))
    })
    this.objetosCable = porId
    if (!cambios.length && !conexionesCambiaron) return

    disposeGeometry(this.terminales); this.terminales.clear()
    const anteriores = this.rutas, antes = this.superficiesCable
    this.rutas = new Map()
    const actuales = Array.from(porId.values())
    for (const p of [...objetosInstalados(this.nivel), ...actuales]) {
      if (!esMando(p.tipo) && !esReceptor(p.tipo)) continue
      const m = new THREE.Mesh(new THREE.SphereGeometry(.003, 12, 8), this.borne)
      m.position.copy(borne(p).punto); this.terminales.add(generated(m))
    }
    let superficies = antes
    if (!conexiones.length) superficies = undefined
    else if (cambios.length || !superficies) superficies = new SuperficiesCable(this.nivel, actuales)
    this.superficiesCable = superficies
    // Only the canonical, unobstructed campaign installation has baked routes.
    const fijas = !actuales.length && niveles.includes(this.nivel)
      ? tendidos[this.nivel.id as keyof typeof tendidos] : undefined
    const precalculadas = fijas && new Map(fijas.map(r => [claveConexion(r), r]))
    if (superficies) for (const conexion of conexiones) {
      const clave = claveConexion(conexion)
      const anterior = anteriores.get(clave)
      const afecta = !anterior || !anterior.reposo.length || cambios.some(id => {
        if (id === conexion.mando || id === conexion.receptor) return true
        return [antes?.limitesObjetos.get(id), superficies.limitesObjetos.get(id)].some(c => c && c.intersectsBox(anterior.limites))
      })
      if (anterior && !afecta) {
        this.rutas.set(clave, anterior)
        anteriores.delete(clave)
        continue
      }
      const fija = precalculadas?.get(clave)
      const reposo = fija ? fija.tramos.map(t => t.map(p => new THREE.Vector3().fromArray(p))) : superficies.trazar(conexion)
      const limites = fija ? new THREE.Box3(new THREE.Vector3().fromArray(fija.min), new THREE.Vector3().fromArray(fija.max))
        : superficies.limitesRuta(reposo)
      const grupo = new THREE.Group()
      this.rutas.set(clave, { reposo, limites, grupo })
      this.tubos(grupo, reposo); this.circuitos.add(grupo)
    }
    // Quedan únicamente los tendidos retirados o reemplazados por un nuevo recorrido.
    for (const r of anteriores.values()) {
      this.circuitos.remove(r.grupo); disposeGeometry(r.grupo)
    }
  }
  private sincronizarPiezas(piezas: PiezaColocada[]) {
    this.detallePrevia = undefined
    const support = conApoyos(this.nivel, piezas)
    this.surfaces = support.superficies.map(s => ({ ...s, ...surfaceRect(support, s.id) }))
    this.medirContenido(piezas)
    const ids = new Set(piezas.map(p => p.id))
    for (const [id, modelo] of this.placed) if (!ids.has(id)) {
      this.retirarPieza(id, modelo.root)
      this.pickables.delete(id)
    }
    this.colocados = piezas.map(piece => {
      const anterior = this.placed.get(piece.id)
      const asset = pieceAsset(piece.tipo, piece.configuracion)
      if (anterior && anterior.root.userData.activo === asset) {
        anterior.reposo = piece
        return anterior
      }
      if (anterior) this.retirarPieza(piece.id, anterior.root)
      const root = instance(this.loaded.get(asset)!, piece.id)
      const modelo: ModeloMesa = { root, reposo: piece, moverPartes: prepararPartes(root, asset, piece.id) }
      if (piece.tipo === 'meta') this.prepararCanto(root)
      if (piece.tipo === 'inicio' || piece.tipo === 'meta') {
        const label = crearSello(piece.tipo)
        label.name = 'extremo'; label.position.y = .066; label.scale.setScalar(.020)
        root.add(label)
        modelo.sello = label
      }
      root.userData.activo = asset
      this.grupo.add(root); this.placed.set(piece.id, modelo)
      this.registrarIndicador(piece, root)
      this.pickables.set(piece.id, this.collectMeshes(root))
      this.mallasPuntero = undefined
      if (this.colliderOverlay) root.add(this.colliderOverlay(asset))
      return modelo
    })
    this.lastPieces = piezas
  }

  private actualizarModelo(modelo: ModeloMesa, poses?: Poses) {
    this.setPose(modelo.root, modelo.reposo, poses?.get(modelo.reposo.id))
    modelo.moverPartes?.(poses)
    if (modelo.sello) modelo.sello.visible = !poses
  }

  dibujar(piezas: PiezaColocada[], seleccion: string | null, previas: PiezaColocada[], error: string | null,
    poses?: Poses, cables: Conexion[] = [], matrices: ActualizacionMatrices = 'inmediata') {
    if (this.retired || !this.fixed.size) return
    this.invalidar()
    const cambio = this.lastPieces !== piezas
    if (cambio) this.sincronizarPiezas(piezas)
    // Una previa solo cambia la visibilidad. Al volver de la simulación hay que
    // restituir también los mecanismos con base fija y partes móviles.
    const mover = cambio || this.enSimulacion || !!poses
    const previews = previas.length ? new Set(previas.map(piece => piece.id)) : undefined
    for (const modelo of this.colocados) {
      modelo.root.visible = !previews?.has(modelo.reposo.id)
      if (mover) this.actualizarModelo(modelo, poses)
    }
    if (mover) for (const modelo of this.fixed.values()) this.actualizarModelo(modelo, poses)
    this.enSimulacion = !!poses
    const selection = !poses && seleccion ? piezas.find(p => p.id === seleccion) : undefined
    const fixed = !poses && seleccion && !selection ? this.objetos.find(p => p.id === seleccion) : undefined
    if (!poses && esMesaLibre(this.nivel)) this.actualizarSellos()
    if (puedeCablear(this.nivel) && !poses) this.dibujarCables(piezas, cables, previas)
    this.curvaTiro.visible = !poses && selection?.tipo === 'lanzador'
    const clave = this.curvaTiro.visible ? JSON.stringify([selection,piezas]) : ''
    if (clave && clave !== this.claveTiro) {
      this.curvaTiro.geometry.dispose()
      this.curvaTiro.geometry = new THREE.BufferGeometry().setFromPoints(trayectoriaLanzador(this.nivel,selection!,piezas).map(p => new THREE.Vector3(...p)))
      this.curvaTiro.computeLineDistances()
    }
    this.claveTiro=clave
    if (!poses) this.mostrarEstadosDispositivos()
    this.showSelection(selection, fixed)
    this.mostrarContactos(piezas,poses ? undefined : previas[0] ?? selection,previas)
    this.showPreviews(poses ? [] : previas, error)
    // WebGL y la captura de Calidad recorren la escena antes de dibujarla.
    // Fuera de ese cuadro, cámara y selección pueden consultar la mesa en el acto.
    if (matrices === 'inmediata' || !poses || this.grupo.parent !== this.espacio.scene || !this.espacio.scene.matrixWorldAutoUpdate)
      this.grupo.updateMatrixWorld(true)
  }

  private retirarPieza(id: string, root: THREE.Group) {
    disposeOwned(root)
    this.grupo.remove(root)
    this.placed.delete(id)
    this.indicadores.delete(id)
    this.mallasPuntero = undefined
  }

  private registrarIndicador(pieza: PiezaColocada, root: THREE.Group) {
    if (!configurable(pieza.tipo)) return
    this.indicadores.set(pieza.id, {
      root, fase: 'vacio', altura: pieza.tipo === 'elevador' ? .195 : .075,
      // El resorte de la placa sigue su cabezal en prepararHerrajes.
      resorte: pieza.tipo === 'lanzador' ? root.getObjectByName('resorte') : undefined,
    })
  }

  mostrarEstadosDispositivos(estados?: ReadonlyMap<string, EstadoDispositivo>, mostrarSellos = true) {
    for (const [id, indicador] of this.indicadores) {
      const fase = estados?.get(id)?.fase ?? 'vacio'
      if (indicador.fase === fase) continue
      indicador.fase = fase
      const { root, resorte, sello: previo } = indicador
      if (resorte) resorte.scale.y = fase === 'expulsion' || fase === 'descargado' || fase === 'bloqueado' ? .017 : .009
      if (previo) {
        previo.material.map?.dispose()
        previo.material.dispose()
        root.remove(previo)
        indicador.sello = undefined
      }
      const texto = simbolosDispositivo[fase]
      if (texto && mostrarSellos) {
        const sello = crearSello('mando', texto)
        sello.name = 'estado-dispositivo'
        sello.position.set(0, indicador.altura, 0)
        sello.scale.setScalar(.020)
        root.add(sello)
        indicador.sello = sello
      }
    }
  }
  private mostrarContactos(piezas: PiezaColocada[], pieza: PiezaColocada | undefined, previas: PiezaColocada[]) {
    const clave = pieza && bases(pieceAsset(pieza.tipo, pieza.configuracion)).length ? JSON.stringify([pieza, previas]) : ''
    if (clave === this.marcaContacto && piezas === this.piezasContacto) return
    this.marcaContacto = clave; this.piezasContacto = piezas
    for (const parche of this.contactos.children) (parche as THREE.Mesh).geometry.dispose()
    this.contactos.clear()
    if (!clave || !pieza) return
    const propuestas = new Map([...piezas,...previas].map(p => [p.id,p]))
    for (const c of contactosDePieza(this.nivel,pieza,[...propuestas.values()])) {
      const mesh = planarShape(c.poligono.flat(),this.materialContacto)
      mesh.position.y = pieza.posicion[1] + .0002
      mesh.renderOrder = 4
      const contorno = new THREE.BufferGeometry().setFromPoints(c.poligono.map(([x,z]) => new THREE.Vector3(x,mesh.position.y,z)))
      const borde = new THREE.LineLoop(contorno,this.bordeContacto)
      borde.renderOrder = 5
      this.contactos.add(mesh,borde)
    }
  }
  marcarInestable(id: string, propuesta?: PiezaColocada) {
    this.limpiarInestable()
    let objeto = this.placed.get(id)?.root
    if (!objeto && propuesta) {
      objeto = this.loaded.get(pieceAsset(propuesta.tipo, propuesta.configuracion))?.clone(true)
      if (objeto) this.setPose(objeto, propuesta)
    }
    if (!objeto) return
    this.conflicto.setFromObject(objeto)
    this.conflicto.visible = true
    this.invalidar()
    this.avisoInestable = setTimeout(() => this.limpiarInestable(), 4000)
  }
  limpiarInestable() {
    if (!this.avisoInestable) return
    clearTimeout(this.avisoInestable)
    this.avisoInestable = undefined
    this.conflicto.visible = false
    this.invalidar()
  }

  private setPose(root: THREE.Object3D, rest: Pose, simulated?: { p: Vec3, q: [number, number, number, number] }) {
    if (simulated) {
      root.position.fromArray(simulated.p)
      root.quaternion.fromArray(simulated.q)
    } else {
      root.position.fromArray(rest.posicion)
      root.rotation.set(0, deg(rest.giroY), 0)
    }
  }

  private showSelection(piece?: PiezaColocada, fixed?: Nivel['fijos'][number]) {
    const item = piece ?? fixed
    this.selection.visible = Boolean(item)
    this.selectedId = piece?.id ?? null
    this.selectedRadius = 0
    if (!item) return
    const type = piece?.tipo ?? 'domino'
    const radius = Math.max(.019, radioHuella(type) + .005)
    const key = type + ':' + Boolean(fixed)
    if (this.selectionKey !== key) {
      disposeGeometry(this.selection); this.selection.clear()
      this.selection.add(ring(radius, .00070, this.materials.ink))
      if (piece) {
        this.selection.add(ring(radius + .0011, .00038, this.materials.cream))
        for (const side of [-1, 1]) {
          const knob = planarShape([-.0024, 0, 0, -.0024, .0024, 0, 0, .0024], this.materials.cream)
          knob.position.x = side * radius; knob.position.y = .00014
          this.selection.add(knob)
        }
        const direction = arrow(this.materials.ink)
        direction.position.z = radius + .001
        this.selection.add(direction)
      }
      generated(this.selection)
      this.selectionKey = key
    }
    this.selection.position.fromArray(item.posicion)
    this.selection.position.y += .00045 - (type === 'bolita' ? .008 : 0)
    this.selection.rotation.y = deg(item.giroY)
    this.selectedBase = this.selection.position.y
    this.selectedRadius = piece ? radius : 0
  }

  private showPreviews(pieces: PiezaColocada[], invalid: string | null) {
    const key = pieces.map(p => [p.id, p.tipo, pieceAsset(p.tipo, p.configuracion), ...p.posicion, p.giroY].join(',')).join('|') + (invalid ?? '')
    if (this.previewKey === key) return
    this.limpiarInestable()
    this.previewKey = key
    this.conflicto.visible = false
    if (invalid && pieces.length === 1 && this.lastPieces) {
      const previa = this.detallePrevia
      const detalle: { objeto?: string } = previa?.pieza === pieces[0] && previa.otras === this.lastPieces ? previa : {}
      if (detalle !== previa) validarPieza(this.nivel, pieces[0], this.lastPieces, detalle)
      const objeto = detalle.objeto && (this.fixed.get(detalle.objeto) ?? this.placed.get(detalle.objeto))?.root
      if (objeto) {
        this.conflicto.setFromObject(objeto)
        this.conflicto.visible = true
      }
    }
    while (this.previews.children.length > pieces.length) this.previews.remove(this.previews.children.at(-1)!)
    for (const [index, piece] of pieces.entries()) {
      const row = /^@fila-\d+$/.test(piece.id)
      const rejected = Boolean(invalid && !row && invalid !== 'Límite de fichas')
      const limit = index === pieces.length - 1 && invalid === 'Límite de fichas'
      const pie = invalid?.includes('izquierda') ? -1 : invalid?.includes('derecha') ? 1 : 0
      const asset = pieceAsset(piece.tipo, piece.configuracion)
      const template = this.plantillaPrevia(piece.tipo, asset, rejected, limit, pie)
      let group = this.previews.children[index]
      if (!group || group.userData.template !== template.userData.template) {
        if (group) this.previews.remove(group)
        // The pointer reuses the actual warmed meshes. Additional dominoes in a row need independent transforms.
        group = index === 0 ? template : template.clone(true)
        // Replacing a slot must keep its row index stable for the next pointer sample.
        this.previews.add(group)
        this.previews.children.splice(this.previews.children.indexOf(group), 1)
        this.previews.children.splice(index, 0, group)
      }
      this.setPose(group, piece)
    }
  }

  private plantillaPrevia(tipo: TipoColocable, asset: string, invalid: boolean, limit = false, pie = 0) {
    const key = [tipo, asset, invalid, limit, pie].join(',')
    let template = this.previewTemplates.get(key)
    if (!template) {
      this.limitesDelModelo(asset)
      template = this.previewTemplate(tipo, asset, invalid, limit, pie)
      template.userData.template = key
      this.previewTemplates.set(key, template)
    }
    return template
  }

  private previewTemplate(tipo: TipoColocable, asset: string, invalid: boolean, limit: boolean, pie: number) {
    const group = new THREE.Group()
    const ghost = instance(this.loaded.get(asset)!, 'preview')
    ghost.traverse(node => {
      if (node instanceof THREE.Mesh) {
        node.material = invalid ? this.materials.badGhost : this.materials.ghost
        node.castShadow = false
      }
    })
    group.add(ghost)
    const ground = new THREE.Group()
    let material = invalid ? this.materials.invalid : this.materials.valid
    const stripe = (x1: number, z1: number, x2: number, z2: number, t: number) => {
      const length = Math.hypot(x2 - x1, z2 - z1)
      const dx = -(z2 - z1) / length * t, dz = (x2 - x1) / length * t
      const stroke = planarShape([x1+dx,z1+dz,x2+dx,z2+dz,x2-dx,z2-dz,x1-dx,z1-dz], material)
      stroke.position.y = .00012
      ground.add(stroke)
    }
    const pad = (cx: number, cz: number, w: number, d: number) => {
      const x1 = cx - w/2 - .001, x2 = cx + w/2 + .001
      const z1 = cz - d/2 - .001, z2 = cz + d/2 + .001
      ground.add(planarShape([x1,z1,x2,z1,x2,z2,x1,z2], this.materials.fill))
      stripe(x1,z1,x2,z1,.0005); stripe(x2,z1,x2,z2,.0005)
      stripe(x2,z2,x1,z2,.0005); stripe(x1,z2,x1,z1,.0005)
      if (invalid && material === this.materials.invalid) {
        stripe(x1,z1,x2,z2,.0007); stripe(x1,z2,x2,z1,.0007)
        for (let x = x1+.003; x < x2-.001; x += .004) {
          const dx = Math.min(.003, x2-x)
          stripe(x,z1,x+dx,z1+Math.min(dx, d),.0003)
        }
      }
    }
    const [width, depth] = footprint(tipo)
    if (tipo === 'embudo') {
      for (const foot of shapes('funnel').filter(s => s.kind === 'box')) {
        material = invalid && (!pie || pie === Math.sign(foot.at[0])) ? this.materials.invalid : this.materials.valid
        pad(foot.at[0], foot.at[2], foot.size[0], foot.size[2])
      }
    } else if (['curva90', 'balancin', 'pendulo', 'puente', 'canal', 'lanzador', 'retenedor', 'placa', 'elevador'].includes(tipo)) {
      for (const patch of bases(asset)) {
        ground.add(planarShape(patch.flat(), this.materials.fill))
        for (let i = 0; i < patch.length; i++) {
          const a = patch[i], b = patch[(i + 1) % patch.length]
          stripe(a[0], a[1], b[0], b[1], .0004)
        }
        if (invalid) stripe(patch[0][0], patch[0][1], patch[2][0], patch[2][1], .0007)
      }
    } else if (!admiteVoladizo(this.nivel,{tipo} as PiezaColocada)) pad(0, 0, width, depth)
    const front = depth / 2 + .002
    if (limit) stripe(-width/2, front + .004, width/2, front + .004, .0012)
    else if (!invalid) {
      const direction = arrow(material)
      direction.position.z = front
      ground.add(direction)
    }
    ground.position.y = .00045 - (tipo === 'bolita' ? .008 : 0)
    group.add(generated(ground))
    return group
  }

  dispose() {
    if (this.retired) return
    this.terminarReflejo()
    this.limpiarInestable()
    for (const parche of this.contactos.children) (parche as THREE.Mesh).geometry.dispose()
    this.curvaTiro.geometry.dispose()
    this.curvaTiro.material.dispose()
    this.bordeContacto.dispose()
    this.materialContacto.dispose()
    this.conflicto.dispose()
    this.hilo.dispose()
    this.borne.dispose()
    this.retired = true
    this.previews.clear()
    this.previewTemplates.forEach(disposeGeometry)
    disposeOwned(this.grupo)
    this.colocados = []
    this.placed.clear()
    this.fixed.clear()
    this.mallasPuntero = undefined
    this.pickables.clear()
    this.fixedOccluders.length = 0
    this.indicadores.clear()
    Object.values(this.materials).forEach(material => material.dispose())
    this.coverMaterials.forEach(material => material.dispose())
    for (const sello of this.sellos.values()) {
      sello.material.map?.dispose()
      sello.material.dispose()
    }
    this.marcarCompuerta()
    this.cantoMeta?.dispose()
    this.grupo.clear()
    this.grupo.removeFromParent()
  }
}
