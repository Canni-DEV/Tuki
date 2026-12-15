import * as THREE from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { niveles } from './levels'
import { instance, loadModel, tableFrame } from './modelos'
import type { Mesa } from './scene'
import { contextoDe, type Armado, type IdNivel, type Nivel } from './types'
import type { PerfilMiniaturas } from './precarga'
import { fondoVisual } from './fondo'
import { FondoWebGL } from './render/fondo-webgl'
import { instalarSombrasWebGL } from './render/sombras-webgl'
import { acotarVista, altoPerspectiva, campoVertical, configurarCamara, distanciaPerspectiva, ejesVista, esquinas, limitesCamara, trasladarVista, type CamaraJuego, type ProyeccionCamara, type MovimientoCamara, type Vista } from './camara'

export type Encuadre = 'inicio' | 'seleccion' | 'juego'
type Estacion = IdNivel | 'inicio'
type Parada = { id: Estacion; grupo: THREE.Group; mesa?: Mesa; precargaInterrumpida?: boolean }
type Viaje = { desde: Vista; hasta: Vista; inicio: number; duracion: number; arco: number; fin: () => void }
const rad = THREE.MathUtils.degToRad
const alturaSuelo = -.151
const direccionSol = new THREE.Vector3(-.29, .49, -.20)
const reducido = () => document.documentElement.dataset.reducido === 'true'
const estaciones: Estacion[] = ['inicio', ...niveles.map(n => n.id), 'taller']
const posicionGrilla = (id: Estacion) => {
  const i = estaciones.indexOf(id)
  return new THREE.Vector3((i % 4) * 1.16, 0, -Math.floor(i / 4) * 1.08)
}
const copiar = (v: Vista): Vista => ({ ...v, centro: v.centro.clone() })

function alcanceLuz(contenido: THREE.Box3) {
  return Math.max(1.35, contenido.getSize(new THREE.Vector3()).length() + .5)
}

function focoNocturno(contenido: THREE.Box3) {
  return contenido.getCenter(new THREE.Vector3()).addScaledVector(direccionSol.clone().normalize(), alcanceLuz(contenido))
}

// A local source spreads shadows outwards; include their projection onto the floor
// when separating tables during a journey, as well as when fitting shadow cameras.
function conSombras(contenido: THREE.Box3, foco?: THREE.Vector3) {
  const limites = contenido.clone()
  limites.min.y = alturaSuelo
  for (const p of esquinas(contenido)) {
    const direccion = foco ? p.clone().sub(foco) : direccionSol.clone().negate()
    p.addScaledVector(direccion, (alturaSuelo - p.y) / direccion.y)
    limites.expandByPoint(p)
  }
  return limites
}

// Measure the meshes once in table coordinates. The sun and the local lamp
// project different footprints onto the floor.
function limitesDeParada(grupo: THREE.Group, oscuro: boolean) {
  grupo.updateWorldMatrix(true, true)
  const limites = new THREE.Box3(), parte = new THREE.Box3()
  grupo.traverseVisible(objeto => {
    if (!(objeto instanceof THREE.Mesh)) return
    const geometria = objeto.geometry
    if (!geometria.boundingBox) geometria.computeBoundingBox()
    limites.union(parte.copy(geometria.boundingBox!).applyMatrix4(objeto.matrixWorld))
  })
  limites.translate(grupo.position.clone().negate())
  const sol = conSombras(limites)
  return { sol, visibles: oscuro ? conSombras(limites, focoNocturno(limites)) : sol }
}

// Scale the travel vector until the other table clears at least one edge of this framing.
function escalaParaSalir(vista: Vista, limites: THREE.Box3, paso: THREE.Vector3, aspecto: number, proyeccion: ProyeccionCamara) {
  const { azimut, elevacion } = vista
  if (proyeccion === 'perspectiva') {
    const { derecha, arriba, fondo } = ejesVista(vista)
    const normal = fondo.multiplyScalar(Math.cos(elevacion)); normal.y = Math.sin(elevacion)
    const tan = Math.tan(rad(campoVertical/2))*1.1, distancia = distanciaPerspectiva(vista.alto)
    const puntos = esquinas(limites).map(p=>p.sub(vista.centro))
    return Math.min(...[derecha, derecha.clone().negate(), arriba, arriba.clone().negate()].map((eje,i)=>{
      const pendiente = tan*(i<2?aspecto:1), plano = eje.addScaledVector(normal,pendiente), avance = paso.dot(plano)
      return avance > .00001 ? (pendiente*distancia-Math.min(...puntos.map(p=>p.dot(plano))))/avance : Infinity
    }))
  }
  const centro = limites.getCenter(new THREE.Vector3()).sub(vista.centro)
  const mitad = limites.getSize(new THREE.Vector3()).multiplyScalar(.5)
  const distancia = (eje: THREE.Vector3, campo: number) => {
    const avance = paso.dot(eje)
    if (Math.abs(avance) < .00001) return Infinity
    const radio = Math.abs(eje.x)*mitad.x + Math.abs(eje.y)*mitad.y + Math.abs(eje.z)*mitad.z
    return (campo * .55 + radio - Math.sign(avance) * centro.dot(eje)) / Math.abs(avance)
  }
  const derecha = new THREE.Vector3(Math.cos(azimut), 0, -Math.sin(azimut))
  const arriba = new THREE.Vector3(-Math.sin(elevacion)*Math.sin(azimut), Math.cos(elevacion), -Math.sin(elevacion)*Math.cos(azimut))
  return Math.min(distancia(derecha, vista.alto * aspecto), distancia(arriba, vista.alto))
}

export class Espacio {
  readonly scene = new THREE.Scene()
  private ortografica = new THREE.OrthographicCamera(-1, 1, 1, -1, .001, 10)
  private perspectiva = new THREE.PerspectiveCamera(campoVertical, 1, .001, 10)
  get camera(): CamaraJuego { return this.proyeccionActual === 'perspectiva' ? this.perspectiva : this.ortografica }
  get proyeccion() { return this.proyeccionActual }
  readonly renderer: THREE.WebGLRenderer
  readonly vista: Vista = { centro: new THREE.Vector3(), azimut: 0, elevacion: .55, alto: .2 }
  width = 1
  height = 1
  private luz = new THREE.DirectionalLight(0xffe6be, 2.6)
  private nocturna = new THREE.SpotLight(0xffd9aa, 1, 0, .76, .65, 2)
  private relleno = new THREE.DirectionalLight(0xc4ded6, .56)
  private ambiente = new THREE.HemisphereLight(0xfff2d4, 0x9b7860, 1.16)
  private fondo = new FondoWebGL()
  private suelo = new THREE.Mesh(new THREE.PlaneGeometry(24, 24), this.fondo.suelo)
  private noche = false
  get oscuro() { return this.noche }
  private distanciaLuz = direccionSol.length()
  private portada?: Promise<Parada>
  private animacionPortada?: typeof import('./portada')
  private actual?: Parada
  private salida?: Parada
  private anterior?: Mesa
  private preparandoViaje = false
  private destinoOculto?: THREE.WebGLRenderTarget
  private fila: THREE.Group[] = []
  private inicioCaida?: number
  private finCaida = false
  private encuadre: Encuadre = 'inicio'
  private get activa() { return this.actual?.mesa }
  private viaje?: Viaje
  private solicitud = 0
  private lista = false
  private automatica = true
  private sucia = true
  /** An isolated renderer may consume the view; simulation and camera stay here. */
  renderAlternativo?: (scene: THREE.Scene, camera: CamaraJuego, t: number) => void
  calentarAlternativo?: (escena: THREE.Scene, camara: CamaraJuego, vigente: () => boolean) => Promise<void>
  perfilMiniaturas: PerfilMiniaturas = 'actual'
  get entradaTerminada() { return this.finCaida }
  get enTransicion() { return this.preparandoViaje || !!this.viaje }
  get mesaVisual() { return this.activa }
  contextoPerdido = false
  private pausasAnimacion = new Set<'contexto' | 'visuales' | 'cine'>()
  private enCine = false
  private inicioPausa = 0
  private resizeObserver: ResizeObserver

  private entorno?: THREE.WebGLRenderTarget
  private prepararEntorno() {
    this.entorno?.dispose()
    const studio = new RoomEnvironment(), generator = new THREE.PMREMGenerator(this.renderer)
    this.entorno = generator.fromScene(studio, .04)
    this.scene.environment = this.entorno.texture
    studio.dispose(); generator.dispose()
  }

  constructor(readonly canvas: HTMLCanvasElement, private proyeccionActual: ProyeccionCamara = 'ortografica', readonly esVisor = false) {
    const gl = canvas.getContext('webgl2', { alpha: true, antialias: true, powerPreference: 'high-performance' })
    if (!gl) throw new Error('Para jugar Tuki necesitás WebGL 2 con aceleración gráfica.')
    instalarSombrasWebGL()
    this.renderer = new THREE.WebGLRenderer({ canvas, context: gl, antialias: true, alpha: true })
    canvas.addEventListener('webglcontextlost', ev => {
      ev.preventDefault(); this.contextoPerdido = true; this.pausarAnimaciones(true, 'contexto')
    })
    canvas.addEventListener('webglcontextrestored', () => {
      this.pausarAnimaciones(false, 'contexto')
      this.contextoPerdido = false; this.prepararEntorno(); this.invalidar()
    })
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.65))
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.09
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFShadowMap
    this.prepararEntorno()
    this.scene.environmentIntensity = .34
    this.scene.background = new THREE.Color(0xf0e6d0)
    this.relleno.position.set(.32, .20, .38)
    this.luz.castShadow = true
    this.luz.shadow.mapSize.set(2048, 2048)
    Object.assign(this.luz.shadow.camera, { left: -.48, right: .48, top: .39, bottom: -.39, near: .02, far: 1.7 })
    this.luz.shadow.camera.updateProjectionMatrix()
    this.luz.shadow.normalBias = .00018
    this.luz.shadow.bias = -.00013
    this.nocturna.castShadow = true
    this.nocturna.shadow.mapSize.set(2048, 2048)
    this.nocturna.shadow.camera.near = .4
    this.nocturna.shadow.normalBias = .00035
    this.nocturna.shadow.radius = 2
    this.suelo.rotation.x = -Math.PI / 2
    this.suelo.position.y = alturaSuelo
    this.suelo.receiveShadow = true
    // Draw the opaque matte before HDR objects; depth still hides anything
    // below ground, and transparent overlays can preserve the backdrop mask.
    this.suelo.renderOrder = -9999
    this.suelo.userData.tukiAsset='floor'
    this.scene.add(this.fondo.pantalla, this.suelo, this.luz, this.luz.target,
      this.nocturna, this.nocturna.target, this.relleno, this.relleno.target, this.ambiente)
    this.aplicarApariencia(document.documentElement.dataset.apariencia === 'oscuro')
    this.resize()
    this.resizeObserver = new ResizeObserver(() => this.resize())
    this.resizeObserver.observe(canvas)
  }

  aplicarApariencia(oscuro: boolean) {
    this.noche = oscuro
    this.luz.visible = !oscuro
    this.nocturna.visible = oscuro
    const fondo=fondoVisual(oscuro)
    this.scene.userData.tukiFondo=fondo
    this.scene.background = new THREE.Color(fondo.superior)
    this.fondo.actualizar(fondo)
    this.scene.environmentIntensity = oscuro ? .14 : .34
    this.relleno.color.setHex(oscuro ? 0xb9cdc3 : 0xc4ded6)
    this.relleno.intensity = oscuro ? .34 : .56
    this.ambiente.color.setHex(oscuro ? 0xd5cfb9 : 0xfff2d4)
    this.ambiente.groundColor.setHex(oscuro ? 0x68513b : 0x9b7860)
    this.ambiente.intensity = oscuro ? .28 : 1.16
    this.activa?.aplicarApariencia(oscuro)
    this.salida?.mesa?.aplicarApariencia(oscuro)
    this.actualizarLuz()
  }

  private prepararPortada(): Promise<Parada> {
    return this.portada ??= Promise.all([loadModel('table'), loadModel('domino'), import('./portada')]).then(([mesa, ficha, animacion]) => {
      const grupo = new THREE.Group()
      grupo.add(instance(mesa, 'inicio'), tableFrame())
      for (let i = 0; i < animacion.cantidadPortada; i++) {
        const pieza = instance(ficha, 'muestra-' + i)
        pieza.name = 'domino-portada-' + i
        this.fila.push(pieza)
        grupo.add(pieza)
      }
      animacion.dibujarPortada(this.fila, 0)
      this.animacionPortada = animacion
      return { id: 'inicio' as const, grupo }
    }).catch(e => { this.portada = undefined; throw e })
  }

  cancelarViaje() {
    this.solicitud++
    if (this.preparandoViaje && this.calentarAlternativo && this.actual) {
      // El destino aún no se mostró. Evitar un dibujo completo de la mesa
      // descartada mientras se buscan los datos de la siguiente selección.
      this.actual.precargaInterrumpida = true
      this.sucia = false
    }
    this.preparandoViaje = false
    this.viaje?.fin()
    this.viaje = undefined
  }

  private retirar(parada: Parada) {
    parada.grupo.removeFromParent()
    if (!parada.mesa) return
    if (contextoDe(parada.mesa.nivel) !== 'campana') { parada.mesa.dispose(); return }
    this.anterior?.dispose()
    this.anterior = parada.mesa
  }

  async mostrar(modo: Encuadre, nivel?: Nivel, armado?: Armado,
    cine?: { vista: Vista; estable: boolean; poses: ReturnType<import('./simulation').Simulation['poses']> }): Promise<Mesa | undefined> {
    this.cancelarViaje()
    const solicitud = this.solicitud
    const id = nivel?.id ?? 'inicio'
    const presentes = this.actual ? [this.actual] : []
    if (this.salida) presentes.push(this.salida)
    const existente = presentes.find(p => p.id === id && p.mesa?.nivel === nivel)
    const guardada = nivel && this.anterior?.nivel === nivel ? this.anterior : undefined
    const modulo = nivel && !existente && !guardada ? await import('./scene') : undefined
    if (solicitud !== this.solicitud) return
    if (guardada) {
      this.anterior = undefined
      guardada.aplicarApariencia(this.noche)
    }
    const mesa = existente?.mesa ?? guardada ?? (nivel && modulo ? new modulo.Mesa(this, nivel) : undefined)
    const destino: Parada = existente ?? (mesa ? { id, mesa, grupo: mesa.grupo } : await this.prepararPortada())
    const edicion = modo === 'juego' && !this.esVisor && !cine
    try {
      await mesa?.preparar(armado?.piezas ?? [], edicion, () => solicitud === this.solicitud)
    } catch (e) {
      if (!existente) mesa?.dispose()
      throw e
    }
    if (solicitud !== this.solicitud) {
      if (!existente) mesa?.dispose()
      return
    }
    const desde = copiar(this.vista)
    // On interruption keep the endpoint nearest the visible camera as the departure.
    const origen = presentes.length ? presentes.reduce((a, b) =>
      a.grupo.position.distanceToSquared(desde.centro) <= b.grupo.position.distanceToSquared(desde.centro) ? a : b) : destino
    const misma = origen.id === id
    this.salida = misma ? presentes.find(p => p.id !== id) : origen
    this.actual = destino
    this.encuadre = modo
    this.enCine = !!cine
    this.automatica = true
    const baseDestino = (existente ?? origen).grupo.position.clone()
    destino.grupo.position.set(0, 0, 0)
    destino.grupo.userData.estacion = destino.grupo.uuid
    this.scene.add(destino.grupo)
    mesa?.dibujar(armado?.piezas ?? [], null, [], null, undefined, armado?.conexiones)
    if (cine) mesa?.dibujar(armado!.piezas, null, [], null, cine.poses, armado!.conexiones)
    const hasta = cine?.vista ?? this.encuadreInicial()
    const giro = Math.atan2(Math.sin(hasta.azimut-desde.azimut),Math.cos(hasta.azimut-desde.azimut))
    if (this.salida) {
      const entrada = limitesDeParada(destino.grupo, this.noche)
      const salida = limitesDeParada(this.salida.grupo, this.noche)
      if (!existente && !misma) {
        const paso = cine ? ejesVista({ ...desde, azimut:desde.azimut+giro/2 }).derecha : posicionGrilla(id).sub(posicionGrilla(origen.id))
        const aspecto = this.width / this.height
        const local = { ...desde, centro: desde.centro.clone().sub(origen.grupo.position) }
        const separar = () => Math.max(1, escalaParaSalir(local, entrada.visibles, paso, aspecto, this.proyeccion),
          escalaParaSalir(hasta, salida.visibles, paso.clone().negate(), aspecto, this.proyeccion))
        let escala = separar()
        // Below the horizon, a table travelling straight away can stay in view
        // forever. Choose a lateral travel direction without changing the camera.
        for (let i=0; !Number.isFinite(escala) && i<3; i++) {
          paso.applyAxisAngle(new THREE.Vector3(0,1,0),Math.PI/2); escala = separar()
        }
        baseDestino.addScaledVector(paso, escala)
      }
      this.salida.grupo.position.sub(baseDestino)
      salida.sol.translate(this.salida.grupo.position)
      const conjunto = entrada.sol.clone().union(salida.sol)
      this.encuadrarSol(conjunto.getCenter(new THREE.Vector3()), alcanceLuz(conjunto), [entrada.sol, salida.sol])
    }
    // Rebase both camera and departure by the same amount. Gameplay stays at local (0, 0, 0).
    desde.centro.sub(baseDestino)
    for (const p of presentes) if (p !== this.salida && p !== destino) this.retirar(p)
    this.aplicar(this.lista ? desde : hasta)
    this.scene.updateMatrixWorld(true)
    // A viewer opens directly at its final camera. Only navigation needs an offscreen rehearsal.
    if (!this.esVisor && mesa && !this.contextoPerdido && !this.pausasAnimacion.size &&
        (!existente || destino.precargaInterrumpida || modo === 'juego')) {
      this.preparandoViaje = true
      try {
        await this.calentarDestino(hasta, edicion ? mesa.muestrasDeEdicion() : undefined)
      } finally {
        if (solicitud === this.solicitud) this.preparandoViaje = false
      }
      if (solicitud !== this.solicitud) return
      destino.precargaInterrumpida = false
    }
    if (!this.esVisor && this.lista && !reducido() && !cine?.estable && (cine || !this.pausasAnimacion.size)) {
      await new Promise<void>(fin => {
        const arco = misma ? 0 : cine ? .15 : .26
        const angulo = Math.hypot(giro,Math.abs(hasta.elevacion-desde.elevacion)+Math.PI*arco)
        const duracion = cine ? Math.max(1650,1500*angulo/rad(35)) : misma ? 350 : 700
        this.viaje = { desde, hasta, inicio: performance.now(), duracion, arco, fin }
      })
    } else {
      this.aplicar(hasta)
      this.terminarEncuadre()
    }
    if (solicitud !== this.solicitud) return
    return mesa
  }

  private terminarEncuadre() {
    this.lista = true
    if (this.salida) this.retirar(this.salida)
    this.salida = undefined
    this.actualizarLuz()
  }

  private calentarDestino(vista: Vista, muestras?: THREE.Group) {
    const camera = this.camera.clone()
    configurarCamara(camera, vista, this.width, this.height)
    if (muestras) {
      muestras.position.copy(vista.centro)
      this.scene.add(muestras)
    }
    const anterior = this.renderer.getRenderTarget()
    try {
      if (this.calentarAlternativo) {
        const solicitud = this.solicitud
        return this.calentarAlternativo(this.scene, camera, () => solicitud === this.solicitud)
      }
      // Compile for the canvas too: Three uses a different tone mapping on render targets.
      this.renderer.compile(this.scene, camera)
      const target = this.destinoOculto ??= new THREE.WebGLRenderTarget(96, 96)
      this.renderer.setRenderTarget(target)
      this.renderer.render(this.scene, camera)
      return this.renderer.readRenderTargetPixelsAsync(target, 0, 0, 1, 1, new Uint8Array(4))
    } finally {
      this.renderer.setRenderTarget(anterior)
      muestras?.removeFromParent()
      muestras?.clear()
    }
  }

  private encuadreInicial(): Vista {
    const vertical = this.width < this.height, aspecto = this.width / this.height
    if (!this.activa) {
      const alto = vertical ? .227 / aspecto : Math.max(.125, .245 / aspecto)
      return { centro: new THREE.Vector3(vertical ? .042 : -.035, vertical ? -.010 : .020, vertical ? .018 : .013), azimut: rad(vertical ? 42 : -16), elevacion: rad(vertical ? 42 : 27), alto }
    }
    const n = this.activa.nivel, cam = n.camara
    const centro = new THREE.Vector3(...cam.objetivo)
    const azimut = rad(cam.azimut), elevacion = rad(cam.elevacion)
    const derecha = new THREE.Vector3(Math.cos(azimut), 0, -Math.sin(azimut))
    const arriba = new THREE.Vector3(-Math.sin(elevacion)*Math.sin(azimut), Math.cos(elevacion), -Math.sin(elevacion)*Math.cos(azimut))
    let alto = cam.altoVisible
    // A level's controls and scenery must remain visible in portrait too.
    // Fitting only start and goal crops lateral branches such as the mate switches.
    const objetos = this.activa.objetosCamara
    if (!objetos.isEmpty()) for (const x of [objetos.min.x,objetos.max.x])
      for (const y of [objetos.min.y,objetos.max.y]) for (const z of [objetos.min.z,objetos.max.z]) {
        const p = new THREE.Vector3(x,y,z).sub(centro)
        alto = Math.max(alto, (Math.abs(p.dot(derecha))+.012)*2/aspecto, (Math.abs(p.dot(arriba))+.012)*2)
      }
    for (const extremo of n.fijos.filter(p => p.rol === 'inicio' || p.rol === 'meta')) {
      for (const y of [0, .074]) {
        const p = new THREE.Vector3(...extremo.posicion).sub(centro)
        p.y += y
        alto = Math.max(alto, (Math.abs(p.dot(derecha)) + (extremo.rol === 'meta' ? .052 : .017)) * 2 / aspecto, (Math.abs(p.dot(arriba)) + .009) * 2)
      }
    }
    if (n.id === 'taller') alto = Math.max(alto, this.activa.tableroCamara.w / aspecto)
    const seleccion = this.encuadre === 'seleccion'
    alto *= seleccion ? 1.29 : 1.06
    // Keep the pieces between the top controls and bottom rack, also in short landscape viewports.
    const cabecera = document.querySelector('.game-head')?.getBoundingClientRect()
    const margenArriba = seleccion ? 58 : Math.max(56, (cabecera?.bottom ?? 0) - this.canvas.getBoundingClientRect().top + 8)
    const margenAbajo = seleccion ? Math.min(this.height * .37, 166) : (n.id === 'taller' ? 128 : 74)
    alto *= this.height / Math.max(this.height * .5, this.height - margenArriba - margenAbajo)
    centro.addScaledVector(arriba, (margenArriba - margenAbajo) * .5 * alto / this.height)
    if (this.proyeccion === 'perspectiva' && !objetos.isEmpty()) {
      const escala = Math.min(1, this.height*.5/(margenArriba+margenAbajo))
      alto = altoPerspectiva({ centro, azimut, elevacion, alto }, esquinas(objetos.clone().expandByScalar(.012)), aspecto,
        margenArriba*escala/this.height, margenAbajo*escala/this.height)
    }
    return { centro, azimut, elevacion, alto }
  }

  aplicar(vista: Vista) {
    this.vista.centro.copy(vista.centro)
    this.vista.azimut = vista.azimut
    this.vista.elevacion = vista.elevacion
    this.vista.alto = vista.alto
    const centro = this.vista.centro
    configurarCamara(this.camera, this.vista, this.width, this.height)
    if (!this.activa || this.encuadre !== 'juego' || this.viaje) {
      // The two-table shadow map stays fixed through warm-up, motion and interruptions.
      if (!this.salida) {
        this.luz.target.position.copy(centro)
        this.luz.position.copy(centro).addScaledVector(direccionSol, this.distanciaLuz/direccionSol.length())
      }
      this.posicionarNocturna(centro, Math.max(1.35, this.distanciaLuz))
    }
    // Fill has a fixed direction in the room, independent of camera orbit or travel.
    this.relleno.target.position.copy(centro)
    this.relleno.position.copy(centro).add(new THREE.Vector3(.32, .20, .38))
    this.activa?.actualizarSellos()
    this.invalidar()
  }

  encuadrar() { this.automatica = true; this.aplicar(this.encuadreInicial()) }
  cambiarProyeccion(proyeccion: ProyeccionCamara) {
    if (proyeccion === this.proyeccionActual) return
    this.proyeccionActual = proyeccion
    // Preserve the target, orientation and scale at the target plane for A/B comparison.
    this.aplicar(this.vista)
  }
  superior() {
    if (!this.puedeNavegar) return
    this.automatica = false
    this.aplicar({ ...this.vista, azimut: 0, elevacion: Math.PI / 2 })
  }
  get puedeNavegar() { return this.encuadre === 'juego' && !this.viaje && !!this.activa }

  private limites(vista: Vista) {
    const box = this.canvas.getBoundingClientRect()
    const cabecera = document.querySelector('.game-head')?.getBoundingClientRect()
    const bandeja = document.querySelector('#bandeja')?.getBoundingClientRect()
    return limitesCamara(vista, this.activa!.tableroCamara, this.activa!.contenidoCamara,
      this.width, this.height, this.encuadreInicial().alto, {
        arriba: cabecera ? Math.max(0, cabecera.bottom - box.top + 8) : 56,
        abajo: bandeja ? Math.max(0, box.bottom - bandeja.top + 8) : 74,
      }, this.proyeccion)
  }
  private acotar(vista: Vista) {
    return this.puedeNavegar ? acotarVista(vista, this.activa!.tableroCamara, this.limites(vista)) : vista
  }
  mover(movimiento: MovimientoCamara) {
    if (!this.puedeNavegar) return
    this.automatica = false
    const { anterior, actual, modo, zoom } = movimiento
    const dx = actual.x-anterior.x, dy = actual.y-anterior.y
    let vista = copiar(this.vista)
    if (modo === 'orbitar' && (dx || dy)) {
      vista.azimut -= dx * .006
      vista.elevacion = THREE.MathUtils.clamp(vista.elevacion + dy * .006, rad(12), rad(85))
    }
    // Framing bounds depend on orientation. Applying them to an orbit caused
    // zoom and target drift, even when the player had not requested either.
    if (modo === 'orbitar' && zoom === 1) { this.aplicar(vista); return }
    const limites = this.limites(vista)
    const alto = THREE.MathUtils.clamp(vista.alto * zoom, limites.minimo, limites.maximo)
    if (modo === 'desplazar' || alto !== vista.alto) {
      const rect = this.canvas.getBoundingClientRect()
      const local = (p: { x: number; y: number }) => ({ x: p.x-rect.left, y: p.y-rect.top })
      const plano = alto !== vista.alto ? this.activa!.alturaAnclaCamara(anterior.x, anterior.y) : this.activa!.tableroCamara.y
      vista = trasladarVista(vista, local(modo === 'desplazar' ? anterior : actual), local(actual),
        alto, this.width, this.height, plano, this.proyeccion)
    }
    this.aplicar(acotarVista(vista, this.activa!.tableroCamara, limites))
  }

  private posicionarNocturna(centro: THREE.Vector3, distancia: number) {
    this.nocturna.target.position.copy(centro)
    this.nocturna.position.copy(centro).addScaledVector(direccionSol, distancia / direccionSol.length())
    // Keep illumination at the working plane stable when tall workshop builds
    // require raising the source. The source itself has no visible geometry.
    this.nocturna.intensity = 1.9 * distancia * distancia
    this.nocturna.shadow.focus = 1
    this.nocturna.shadow.camera.near = distancia * .3
    this.nocturna.shadow.camera.far = distancia * 2 + .5
    this.ajustarProfundidadNocturna(distancia)
  }

  private ajustarProfundidadNocturna(distancia: number) {
    const camara = this.nocturna.shadow.camera
    const { near, far } = camara
    // The wider title/travel map needs more offset to suppress self-shadowing.
    // Convert metres into perspective depth so near-plane changes do not detach shadows.
    const margen = this.nocturna.shadow.focus === 1 ? .004 : .001
    this.nocturna.shadow.bias = -margen * near * far / ((far - near) * distancia * distancia)
    camara.updateProjectionMatrix()
  }

  private encuadrarSol(centro: THREE.Vector3, distancia: number, coberturas: THREE.Box3[]) {
    this.luz.target.position.copy(centro)
    this.luz.position.copy(centro).addScaledVector(direccionSol, distancia / direccionSol.length())
    const cam = this.luz.shadow.camera
    cam.position.copy(this.luz.position); cam.lookAt(centro); cam.updateMatrixWorld(true)
    // Project each footprint separately to keep a diagonal trip's map tight.
    const luz = new THREE.Box3().setFromPoints(coberturas.flatMap(esquinas).map(p => p.applyMatrix4(cam.matrixWorldInverse)))
    Object.assign(cam, { left: luz.min.x-.03, right: luz.max.x+.03, bottom: luz.min.y-.03, top: luz.max.y+.03,
      near: Math.max(.001, -luz.max.z-.03), far: Math.max(.1, -luz.min.z+.03) })
    cam.updateProjectionMatrix()
  }

  actualizarLuz() {
    const contenido = this.activa?.contenidoCamara
    if (!contenido || contenido.isEmpty()) {
      this.distanciaLuz = direccionSol.length()
      this.posicionarNocturna(this.vista.centro, 1.35)
      if (!this.salida) {
        this.luz.target.position.copy(this.vista.centro)
        this.luz.position.copy(this.vista.centro).add(direccionSol)
        Object.assign(this.luz.shadow.camera, { left: -.48, right: .48, top: .39, bottom: -.39, near: .02, far: 1.7 })
        this.luz.shadow.camera.updateProjectionMatrix()
      }
      this.invalidar()
      return
    }
    const centro = contenido.getCenter(new THREE.Vector3())
    const alcance = alcanceLuz(contenido)
    this.distanciaLuz = alcance
    this.posicionarNocturna(centro, alcance)
    const sombra = this.nocturna.shadow, perspectiva = sombra.camera
    perspectiva.position.copy(this.nocturna.position)
    perspectiva.lookAt(centro)
    perspectiva.updateMatrixWorld(true)
    const puntos = esquinas(conSombras(contenido, this.nocturna.position)).map(p => p.applyMatrix4(perspectiva.matrixWorldInverse))
    const angulo = Math.max(...puntos.map(p => Math.atan2(Math.max(Math.abs(p.x), Math.abs(p.y)), -p.z)))
    // Fit the shadow map to the table and its floor shadow, not the whole light cone.
    sombra.focus = Math.min(1, (angulo + .025) / this.nocturna.angle)
    perspectiva.near = Math.max(.02, Math.min(...puntos.map(p => -p.z)) - .03)
    perspectiva.far = Math.max(...puntos.map(p => -p.z)) + .03
    this.ajustarProfundidadNocturna(alcance)
    if (!this.salida) this.encuadrarSol(centro, alcance, [conSombras(contenido)])
    this.invalidar()
  }
  private resize() {
    const { width, height } = this.canvas.getBoundingClientRect()
    this.width = Math.max(1, Math.round(width))
    this.height = Math.max(1, Math.round(height))
    this.renderer.setSize(this.width, this.height, false)
    if (!this.actual) return
    if (this.enCine) { this.aplicar(this.vista); return }
    if (this.viaje) this.viaje.hasta = this.encuadreInicial()
    this.aplicar(this.automatica && !this.viaje ? this.encuadreInicial() : this.acotar(this.vista))
  }
  invalidar() { this.sucia = true }

  estadoEntrada() {
    return { iniciada: this.inicioCaida !== undefined, terminada: this.finCaida, duracion: this.animacionPortada?.duracionPortada ?? 0,
      tiempo: this.inicioCaida === undefined ? 0 : Math.max(0, (this.pausasAnimacion.size ? this.inicioPausa : performance.now()) - this.inicioCaida),
      poses: this.fila.map(p => [...p.position.toArray(), ...p.quaternion.toArray()]) }
  }

  /** Keep presentation time still while a renderer loads, including overlapping context loss. */
  pausarAnimaciones(paused: boolean, reason: 'contexto' | 'visuales' | 'cine' = 'visuales') {
    const now = performance.now()
    if (paused) {
      if (!this.pausasAnimacion.size) this.inicioPausa = now
      this.pausasAnimacion.add(reason)
    } else if (this.pausasAnimacion.delete(reason) && !this.pausasAnimacion.size) {
      if (this.viaje) this.viaje.inicio += Math.max(0, now - Math.max(this.inicioPausa, this.viaje.inicio))
      if (this.inicioCaida !== undefined) this.inicioCaida += Math.max(0, now - Math.max(this.inicioPausa, this.inicioCaida))
      this.invalidar()
    }
  }

  /** Used by the isolated acceptance scene; shared GLB resources remain cached. */
  dispose() {
    this.cancelarViaje(); this.resizeObserver.disconnect()
    this.activa?.dispose(); this.salida?.mesa?.dispose(); this.anterior?.dispose()
    this.destinoOculto?.dispose()
    this.entorno?.dispose(); this.suelo.geometry.dispose(); this.fondo.dispose()
    this.luz.shadow.dispose(); this.nocturna.shadow.dispose()
    this.renderer.dispose(); this.renderer.forceContextLoss(); this.scene.clear()
  }

  render(t: number) {
    if (!this.actual || this.contextoPerdido || this.pausasAnimacion.size || this.preparandoViaje) return
    const viaje = this.viaje
    let llegada = false
    if (viaje) {
      const u = reducido() ? 1 : Math.min(1, Math.max(0, (t - viaje.inicio) / viaje.duracion))
      const k = u*u*(3 - 2*u), subida = Math.sin(k * Math.PI) * viaje.arco
      this.aplicar({ centro: viaje.desde.centro.clone().lerp(viaje.hasta.centro, k),
        alto: THREE.MathUtils.lerp(viaje.desde.alto, viaje.hasta.alto, k) + subida,
        azimut: viaje.desde.azimut + Math.atan2(Math.sin(viaje.hasta.azimut-viaje.desde.azimut), Math.cos(viaje.hasta.azimut-viaje.desde.azimut))*k,
        elevacion: THREE.MathUtils.lerp(viaje.desde.elevacion, viaje.hasta.elevacion, k) + subida })
      llegada = u === 1
    }
    if (this.actual.id === 'inicio' && this.animacionPortada && !this.finCaida) {
      this.inicioCaida ??= t
      const { dibujarPortada, duracionPortada } = this.animacionPortada
      const tiempo = reducido() ? duracionPortada : t - this.inicioCaida
      dibujarPortada(this.fila, tiempo)
      this.finCaida = tiempo >= duracionPortada
      if (this.finCaida) this.canvas.dispatchEvent(new Event('finportada'))
      this.invalidar()
    }
    if (this.sucia) {
      // Una vuelta a Default durante el dibujo puede pedir otro cuadro.
      this.sucia = false
      try {
        if (this.renderAlternativo) this.renderAlternativo(this.scene, this.camera, t)
        else this.renderer.render(this.scene, this.camera)
      } catch (error) {
        this.invalidar()
        throw error
      }
    }
    // Present the exact arrival pose before retiring the departure, even if
    // the preceding animation frame was still in the middle of the trip.
    if (llegada && viaje) {
      this.viaje = undefined
      this.terminarEncuadre()
      this.invalidar()
      viaje.fin()
    }
  }
}
