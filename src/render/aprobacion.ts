import { datosPerfil } from '../datos-perfil'
import type { Calidad } from './contrato'
import { cumpleUmbralAnterior, fpsMinimos, fpsRecomendados, type resumir } from './metricas'

export const claveComprobacion = 'tuki.render.comprobacion'
export const perfiles: readonly Calidad[] = ['alta', 'equilibrada']
export type InformeSondeo =
  | {accepted:boolean; fps:number[]; width:number; height:number; theme:'claro'|'oscuro'}
  | {accepted:false; error:string}
interface InformeAnterior {
  accepted:boolean
  results:(ReturnType<typeof resumir> & {theme:string; accepted:boolean})[]
}
type Informes = Partial<Record<Calidad, InformeSondeo | InformeAnterior>>
export interface Comprobacion {
  version: 1 | 2
  checkedAt: number
  profiles: Informes
}
type Almacen = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> & { pendiente?(k: string): boolean }
const legacyKey = (quality: Calidad) => `tuki.render.aprobacion.${quality}`

function informeAnteriorValido(value: unknown): value is InformeAnterior {
  if (!value || typeof value !== 'object') return false
  const r = value as InformeAnterior
  if (typeof r.accepted !== 'boolean' || !Array.isArray(r.results) || r.results.length !== 2) return false
  return r.accepted === r.results.every(s => s?.accepted === true) && r.results.every((s, i) => {
    if (s?.theme !== (i ? 'oscuro' : 'claro') || typeof s.accepted !== 'boolean' ||
      !Number.isInteger(s.samples) || s.samples < 1 ||
      ![s.p50, s.p95, s.p99, s.max].every(n => typeof n === 'number' && Number.isFinite(n) && n > 0) ||
      s.p50! > s.p95! || s.p95! > s.p99! || s.p99! > s.max! ||
      !Number.isInteger(s.over25) || s.over25 < 0 || s.over25 > s.samples ||
      !Number.isInteger(s.over50) || s.over50 < 0 || s.over50 > s.over25) return false
    return s.accepted === cumpleUmbralAnterior(s)
  })
}
function fechaValida(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}
function informeValido(value: unknown): value is InformeSondeo {
  if (!value || typeof value !== 'object') return false
  const r = value as InformeSondeo
  if ('error' in r) return r.accepted === false && typeof r.error === 'string' && r.error.length > 0 && !('fps' in r)
  if (!Array.isArray(r.fps) || !r.fps.every(n => Number.isFinite(n) && n > 0) ||
      ![r.width,r.height].every(n => Number.isInteger(n) && n > 0) || !['claro','oscuro'].includes(r.theme)) return false
  const [first, second] = r.fps
  if (first >= fpsMinimos) return r.fps.length === 1 && r.accepted === true
  return r.fps.length === 2 && r.accepted === (second >= fpsMinimos)
}

export function perfilRecomendado(profiles: Informes): Calidad | undefined {
  const alta = profiles.alta
  if (alta?.accepted && ('results' in alta || alta.fps[alta.fps.length-1] >= fpsRecomendados)) return 'alta'
  if (profiles.equilibrada?.accepted) return 'equilibrada'
  if (alta?.accepted) return 'alta'
}

function valida(value: unknown): value is Comprobacion {
  if (!value || typeof value !== 'object') return false
  const c = value as Comprobacion
  if (!fechaValida(c.checkedAt) || !c.profiles || typeof c.profiles !== 'object') return false
  const keys = Object.keys(c.profiles)
  if (c.version === 2) return keys.length === perfiles.length && perfiles.every(q => informeValido(c.profiles[q]))
  return c.version === 1 && keys.length > 0 && keys.every(k => perfiles.includes(k as Calidad) && informeAnteriorValido(c.profiles[k as Calidad]))
}

/** A completed check is user data, not a cache invalidated by browser/pipeline updates. */
export class Aprobaciones {
  private volatile?: Comprobacion
  get persistent() {
    try { return !this.volatile && !this.storage().pendiente?.(claveComprobacion) }
    catch { return false }
  }
  constructor(private storage: () => Almacen = () => datosPerfil, private now = () => Date.now()) {}
  read(): Comprobacion | undefined {
    if (this.volatile) return this.volatile
    try {
      const stored: unknown = JSON.parse(this.storage().getItem(claveComprobacion) ?? 'null')
      if (valida(stored)) {
        if (stored.version === 2) return stored
        // Old rejections did not establish either a drawing error or two slow runs.
        for (const q of perfiles) if (!stored.profiles[q]?.accepted) delete stored.profiles[q]
        return Object.keys(stored.profiles).length ? stored : undefined
      }
      // Preserve successful old checks regardless of their old GPU/browser/revision signature.
      const profiles: Comprobacion['profiles'] = {}
      let checkedAt = 0
      for (const quality of perfiles) {
        let old
        try { old = JSON.parse(this.storage().getItem(legacyKey(quality)) ?? 'null') } catch { continue }
        if (fechaValida(old?.approvedAt) && informeAnteriorValido(old?.report) && old.report.accepted) {
          profiles[quality] = old.report; checkedAt = Math.max(checkedAt, old.approvedAt)
        }
      }
      if (checkedAt) {
        const migrated: Comprobacion = { version: 1, checkedAt, profiles }
        this.write(migrated); return migrated
      }
    } catch { /* Restricted storage must not prevent playing. */ }
  }
  save(profiles: Record<Calidad, InformeSondeo>) {
    const check: Comprobacion = { version: 2, checkedAt: this.now(), profiles }
    if (!valida(check)) throw new Error('Comprobación incompleta o inválida.')
    this.write(check)
  }
  private write(check: Comprobacion) {
    try {
      this.storage().setItem(claveComprobacion, JSON.stringify(check))
      this.volatile = undefined
      // Do not resurrect legacy approvals after the new user record is erased.
      for (const quality of perfiles) this.storage().removeItem(legacyKey(quality))
    } catch { this.volatile = check }
  }
}

export function normalizarPerfilAnterior(valores: Map<string,string>) {
  const memoria = { getItem: (k: string) => valores.get(k) ?? null, setItem: (k: string, v: string) => { valores.set(k,v) },
    removeItem: (k: string) => { valores.delete(k) } }
  const comprobacion = new Aprobaciones(() => memoria).read()
  for (const q of perfiles) valores.delete(legacyKey(q))
  if (comprobacion) valores.set(claveComprobacion, JSON.stringify(comprobacion))
  else valores.delete(claveComprobacion)
  return valores
}
export const aprobaciones = new Aprobaciones(() => datosPerfil)
