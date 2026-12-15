import { Box3, MathUtils, Matrix4, Quaternion, Ray, Vector3 } from 'three'
import { altoPerspectiva, distanciaPerspectiva, ejesVista, esquinas, type Vista } from './camara'
import { Lector, type Repeticion } from './repeticion'
import type { Vec3 } from './types'

export const ajustesDirector = {
  anticipacion: .6, persistencia: .25, margen: .14, zonaMuerta: .18,
  gradosSegundo: 35, permanencia: .9, alturaMinima: .115,
  angulos: [-60, -30, 0, 30, 60], elevaciones: [26, 42, 58, 76],
  intervalo: .1, velocidadMeta: .35,
}
export interface Volumen { id: string; min: Vec3; max: Vec3 }
export interface Objetivo { id: string; p: Vec3 }
type Encuadre = Omit<Vista,'centro'> & { centro: Vec3 }
export interface Clave extends Encuadre { paso: number; tiempo: number; objetivos: Objetivo[] }
export interface Plan { aspecto: number; general: Encuadre; claves: Clave[]; duracion: number }
const rad = MathUtils.degToRad
const raiz = (id: string) => id.split('/')[0]
const serializar = (v: Vista): Encuadre => ({ ...v, centro: v.centro.toArray() })
const vista = (v: Encuadre): Vista => ({ ...v, centro: new Vector3(...v.centro) })
export function ojo(v: Vista) {
  const dir = ejesVista(v).fondo.multiplyScalar(Math.cos(v.elevacion))
  dir.y = Math.sin(v.elevacion)
  return dir.multiplyScalar(distanciaPerspectiva(v.alto)).add(v.centro)
}
function ajustar(v: Vista, puntos: Vector3[], aspecto: number, margen: number) {
  return altoPerspectiva(v, puntos, aspecto * (1-2*margen), margen, margen)
}

// Retroceder desde la meta evita seguir rebotes residuales o piezas que caen fuera del tablero.
function cadena(clip: Repeticion) {
  const relevantes = new Set(['meta', 'inicio'])
  const señales = clip.eventos.filter(e => e.paso <= clip.victoria &&
    ['empujon','victoria','activo','llave','secuencia','captura','disparo','liberacion','tope'].includes(e.tipo))
  for (let i = señales.length-1; i>=0; i--) {
    const e = señales[i]
    if (relevantes.has(raiz(e.b)) || ['llave','secuencia','captura','disparo','liberacion'].includes(e.tipo)) {
      relevantes.add(raiz(e.a))
      if (e.b) relevantes.add(raiz(e.b))
    }
  }
  const causas = new Set(señales)
  return clip.eventos.filter(e => e.paso <= clip.victoria && (e.tipo === 'impacto'
    ? relevantes.has(raiz(e.a)) && relevantes.has(raiz(e.b))
    : causas.has(e) && (relevantes.has(raiz(e.a)) || relevantes.has(raiz(e.b)))))
}

export function planificar(clip: Repeticion, volumenes: Volumen[], aspecto: number, azimut: number,
  opciones: Partial<typeof ajustesDirector> = {}): Plan {
  const cfg = { ...ajustesDirector, ...opciones }, lector = new Lector(clip)
  const inicio = lector.posicionar(0)
  const matriz = new Matrix4(), escala = new Vector3(1,1,1), giro = new Quaternion(), posicion = new Vector3()
  const cajas = volumenes.map(({id,min,max}) => {
    const caja = new Box3(new Vector3(...min), new Vector3(...max))
    const pose = inicio.get(id)
    // El pivote de un dominó está al pie. Conservar la distancia entre pivote y centro
    // también al seguir brazos articulados, banderas y fichas ya derribadas.
    const inversa = pose && new Matrix4().compose(posicion.fromArray(pose.p),giro.fromArray(pose.q),escala).invert()
    return { id, caja, pose, inversa, reposo:caja.clone() }
  })
  const porId = new Map(cajas.map(c => [c.id, c]))
  const total = new Box3()
  for (const c of cajas) total.union(c.caja)
  const base = rad(azimut)
  const eventos = cadena(clip)
  const activosEnCadena = new Set(eventos.flatMap(e=>[e.a,e.b]))
  const pasoClave = Math.max(1, Math.round(cfg.intervalo / clip.paso))
  const duracion = clip.fin * clip.paso
  const vistas = cfg.angulos.flatMap(g => cfg.elevaciones.map(e => ({ azimut: base + rad(g), elevacion: rad(e) })))
  const ray = new Ray(), hit = new Vector3()
  let tiempo = 0, anterior = 0
  const cuadros = Array.from({ length: Math.ceil(clip.fin/pasoClave)+1 }, (_,i) => {
    const paso = Math.min(i*pasoClave, clip.fin)
    lector.avanzar(paso,()=>{})
    for (const c of cajas) if (c.pose && c.inversa) {
      matriz.compose(posicion.fromArray(c.pose.p),giro.fromArray(c.pose.q),escala).multiply(c.inversa)
      c.caja.copy(c.reposo).applyMatrix4(matriz)
    }
    const activos = new Set<string>()
    const pendientes = new Map<string,string>()
    let ultimo = 'inicio', complejo = false
    for (const e of eventos) {
      const dt = (e.paso-paso)*clip.paso
      if (dt > cfg.anticipacion) break
      if (dt <= 0 && e.tipo !== 'impacto') {
        ultimo = e.b || e.a
        if (e.tipo === 'captura') pendientes.set(raiz(e.a),e.b)
        if (e.tipo === 'disparo' || e.tipo === 'liberacion') pendientes.delete(raiz(e.a))
      }
      if (dt < -cfg.persistencia) continue
      activos.add(e.a)
      if (e.b) activos.add(e.b)
      if (Math.abs(dt)<.18 && ['llave','captura','secuencia','disparo','liberacion'].includes(e.tipo)) complejo = true
    }
    if (!activos.size) activos.add(ultimo)
    if (paso < clip.victoria) for (const [id,rodadura] of lector.rodaduras)
      if (rodadura.velocidad > .025 && activosEnCadena.has(id)) activos.add(id)
    for (const id of pendientes.values()) activos.add(id)
    if (paso >= clip.victoria) activos.add('meta')
    const objetivos: Objetivo[] = [], puntos: Vector3[] = [], zona = new Box3()
    const vistos = new Set<string>()
    for (const id of activos) {
      const c = porId.get(id) ?? porId.get(raiz(id))
      if (!c || vistos.has(c.id)) continue
      vistos.add(c.id)
      objetivos.push({ id: c.id, p: c.caja.getCenter(new Vector3()).toArray() })
      puntos.push(...esquinas(c.caja))
      zona.union(c.caja)
    }
    if (!puntos.length) { zona.copy(total); puntos.push(...esquinas(total)) }
    total.union(zona)
    const centro = zona.getCenter(new Vector3()), extension = zona.getSize(new Vector3()).length()
    const cercaMeta = (paso-clip.victoria)*clip.paso
    const velocidad = cercaMeta >= -.18 && cercaMeta <= .22 ? cfg.velocidadMeta :
      Math.min(1, Math.max(.25, duracion / 3.5), complejo ? .52 : 1)
    tiempo += (paso-anterior)*clip.paso/velocidad
    anterior = paso
    const costes = vistas.map(angulo => {
      const v = { ...angulo, centro, alto: cfg.alturaMinima }
      v.alto = ajustar(v,puntos,aspecto,cfg.margen)
      const origen = ojo(v)
      let ocultos = 0
      for (const obj of objetivos) {
        const p = new Vector3(...obj.p)
        ray.set(origen,p.clone().sub(origen).normalize())
        if (cajas.some(c => raiz(c.id) !== raiz(obj.id) && ray.intersectBox(c.caja,hit) &&
          hit.distanceToSquared(origen) < p.distanceToSquared(origen))) ocultos++
      }
      const ideal = extension > .32 ? 72 : extension > .18 ? 53 : 30
      return 5*ocultos/Math.max(1,objetivos.length) + Math.abs(angulo.elevacion-rad(ideal)) +
        .22*Math.abs(angulo.azimut-base) + v.alto*.55
    })
    return { paso, tiempo, objetivos, puntos, centro, costes, camino: [] as number[], angulo: 0 }
  })

  // Optimizar el recorrido completo. Cambiar de ángulo sólo compensa si la mejora se sostiene.
  let costes = cuadros[0].costes
  for (const c of cuadros.slice(1)) {
    const nuevos = c.costes.map((coste,j) => {
      let mejor = Infinity, previo = 0
      for (let k=0;k<vistas.length;k++) {
        const giro = Math.hypot(vistas[j].azimut-vistas[k].azimut,vistas[j].elevacion-vistas[k].elevacion)
        const precio = costes[k] + (k===j ? 0 : (giro+.2)*cfg.permanencia/cfg.intervalo)
        if (precio < mejor) { mejor = precio; previo = k }
      }
      c.camino.push(previo)
      return mejor+coste
    })
    costes = nuevos
  }
  let mejor = costes.indexOf(Math.min(...costes))
  for (let i=cuadros.length-1;i>=0;i--) {
    const c = cuadros[i]
    c.angulo = mejor
    mejor = c.camino[mejor]
  }
  const claves: Clave[] = []
  let foco = cuadros[0].centro.clone()
  for (const c of cuadros) {
    const v: Vista = { ...vistas[c.angulo], centro: new Vector3(), alto: cfg.alturaMinima }
    const previa = claves.at(-1)
    if (previa) {
      const da = v.azimut-previa.azimut, de = v.elevacion-previa.elevacion
      const k = Math.min(1, rad(cfg.gradosSegundo)*(c.tiempo-previa.tiempo)/(Math.hypot(da,de)||1))
      v.azimut = previa.azimut + da*k
      v.elevacion = previa.elevacion + de*k
    }
    let peso = 0
    const vecinos = Math.ceil(.5/cfg.intervalo)+1
    const indice = claves.length
    for (const otra of cuadros.slice(Math.max(0,indice-vecinos),indice+vecinos+1)) {
      const t = (otra.tiempo-c.tiempo-.07)/.42
      if (Math.abs(t) >= 1) continue
      v.centro.addScaledVector(otra.centro,1-t*t)
      peso += 1-t*t
    }
    v.centro.divideScalar(peso)
    const distancia = v.centro.distanceTo(foco)
    if (distancia > 0) foco.lerp(v.centro, Math.max(0,1-cfg.zonaMuerta*cfg.alturaMinima*.5/distancia))
    v.centro.copy(foco)
    v.alto = ajustar(v,c.puntos,aspecto,cfg.margen)
    claves.push({ ...serializar(v), paso:c.paso, tiempo:c.tiempo, objetivos:c.objetivos })
  }
  const general: Vista = { centro:total.getCenter(new Vector3()), azimut:base, elevacion:rad(51), alto:.18 }
  general.alto = ajustar(general,esquinas(total),aspecto,.07)
  suavizarAltos(claves)
  return { aspecto, general: serializar(general), claves, duracion: tiempo }
}

export function suavizarAltos(claves: Clave[]) {
  // Anticipar la apertura y dar más tiempo al regreso al detalle.
  for (let i=claves.length-2;i>=0;i--) {
    const a=claves[i], b=claves[i+1]
    a.alto = Math.max(a.alto,b.alto*Math.exp(-1.65*(b.tiempo-a.tiempo)))
  }
  for (let i=1;i<claves.length;i++) {
    const a=claves[i-1], b=claves[i]
    b.alto = Math.max(b.alto,a.alto*Math.exp(-.92*(b.tiempo-a.tiempo)))
  }
}

export function interpolar(a: Vista,b: Vista,k: number): Vista {
  return { centro: a.centro.clone().lerp(b.centro,k), alto: MathUtils.lerp(a.alto,b.alto,k),
    azimut: MathUtils.lerp(a.azimut,b.azimut,k), elevacion: MathUtils.lerp(a.elevacion,b.elevacion,k) }
}
export function consultar(plan: Plan, posicion: number, aspecto: number, estable=false, reloj: 'paso'|'tiempo'='tiempo') {
  const { claves } = plan
  let i=0, fin=claves.length-1
  while (fin-i>1) {
    const m=(i+fin)>>1
    if (claves[m][reloj] <= posicion) i=m
    else fin=m
  }
  const a=claves[i], b=claves[fin]
  const k=MathUtils.clamp((posicion-a[reloj])/(b[reloj]-a[reloj] || 1),0,1)
  const paso=MathUtils.lerp(a.paso,b.paso,k)
  let v=vista(plan.general)
  if (!estable) {
    // Spline cúbico uniforme, con vecinos repetidos en los extremos. Sin sobrepasar los controles.
    const pesos=[(1-k)**3, 4-6*k*k+3*k**3, 1+3*k+3*k*k-3*k**3, k**3]
    v={ centro:new Vector3(), alto:0, azimut:0, elevacion:0 }
    pesos.forEach((w,j) => {
      const c=claves[MathUtils.clamp(i+j-1,0,claves.length-1)]
      v.centro.addScaledVector(new Vector3(...c.centro),w/6)
      v.alto+=c.alto*w/6
      v.azimut+=c.azimut*w/6
      v.elevacion+=c.elevacion*w/6
    })
  }
  v.alto *= Math.max(1,plan.aspecto/aspecto)
  return { vista:v, paso }
}
