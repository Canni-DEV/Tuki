import { describe, it, expect, vi } from 'vitest'
import { Aprobaciones, claveComprobacion, perfilRecomendado } from '../src/render/aprobacion'
import { medirFluidez, resumir } from '../src/render/metricas'

const storage = () => {
  const values = new Map<string, string>()
  return { values, getItem: (k: string) => values.get(k) ?? null,
    setItem: (k: string, v: string) => { values.set(k, v) }, removeItem: (k: string) => { values.delete(k) } }
}
const legacyReport = (pass = true) => ({ accepted: pass,
  results: ['claro', 'oscuro'].map(theme => ({ theme, accepted: pass, ...resumir(Array(300).fill(pass ? 16.7 : 40)) })) })
const report = (pass = true, fps = pass ? [30] : [10,11]) => ({
  accepted: pass, fps, width:1366, height:768, theme:'claro' as const,
})

describe('fluidez y recomendación de Calidad', () => {
  it.each([
    [[12],true], [[11,12],true], [[11.99,11.99],false], [[24],true],
  ] as const)('mide %j y habilita el perfil según las ventanas completas', async (fps,accepted) => {
    const pendientes = [...fps]
    const medir = vi.fn(async () => pendientes.shift()!)
    expect(await medirFluidez(medir)).toEqual({fps,accepted})
    expect(medir).toHaveBeenCalledTimes(fps.length)
  })
  it('recomienda sin bloquear el perfil más lento y considera la recuperación', () => {
    const elegir = (alta:number[], eq=true) => perfilRecomendado({alta:report(true,alta), equilibrada:report(eq)})
    expect(elegir([30])).toBe('alta')
    expect(elegir([29.99])).toBe('equilibrada')
    expect(elegir([10,31])).toBe('alta')
    expect(elegir([20],false)).toBe('alta')
    expect(perfilRecomendado({alta:{accepted:false,error:'GPU'},equilibrada:report(false)})).toBeUndefined()
  })
})

describe('comprobación única de CALIDAD', () => {
  it('guarda ambos perfiles en un registro sin caducidad y permite borrar los datos', () => {
    const s = storage(), first = new Aprobaciones(() => s, () => 10000)
    first.save({ alta: report(), equilibrada: report() })
    const restored = new Aprobaciones(() => s, () => 10000 + 10 * 365 * 86400000)
    expect(restored.read()?.profiles).toEqual({ alta: report(), equilibrada: report() })
    expect([...s.values.keys()]).toEqual([claveComprobacion])
    s.values.clear()
    expect(restored.read()).toBeUndefined()
    expect(first.read()).toBeUndefined()
  })
  it('conserva los resultados fallidos sin habilitar esos perfiles ni pedir otro ensayo', () => {
    const s = storage(), a = new Aprobaciones(() => s)
    a.save({ alta: report(false), equilibrada: report() })
    expect(new Aprobaciones(() => s).read()?.profiles.alta?.accepted).toBe(false)
    expect(a.read()?.profiles.equilibrada?.accepted).toBe(true)
    a.save({ alta: report(false), equilibrada: report(false) })
    expect(a.read()).toBeDefined()
    expect(Object.values(a.read()!.profiles).every(r => !r.accepted)).toBe(true)
  })
  it('migra aprobaciones previas aunque cambien navegador, GPU o revisión, sin inventar otro perfil', () => {
    const s = storage()
    s.setItem('tuki.render.aprobacion.alta', JSON.stringify({ signature: 'old-browser-old-gpu-old-pipeline', approvedAt: 12345, report: legacyReport() }))
    const migrated = new Aprobaciones(() => s).read()!
    expect(migrated.checkedAt).toBe(12345)
    expect(migrated.profiles.alta).toEqual(legacyReport())
    expect(migrated.profiles.equilibrada).toBeUndefined()
    expect(s.getItem('tuki.render.aprobacion.alta')).toBeNull()
    s.removeItem(claveComprobacion)
    expect(new Aprobaciones(() => s).read()).toBeUndefined()
  })
  it('migra los dos perfiles cuando existen y no restaura un falso aprobado', () => {
    const s = storage()
    for (const q of ['alta', 'equilibrada']) s.setItem(`tuki.render.aprobacion.${q}`,
      JSON.stringify({ signature: q, approvedAt: 100, report: legacyReport() }))
    expect(Object.keys(new Aprobaciones(() => s).read()!.profiles)).toEqual(['alta', 'equilibrada'])
    s.values.clear()
    s.setItem('tuki.render.aprobacion.alta', JSON.stringify({ approvedAt: 100, report: { ...legacyReport(false), accepted: true } }))
    expect(new Aprobaciones(() => s).read()).toBeUndefined()
  })
  it('rechaza datos incompletos, duplicados e inconsistentes sin sobrescribir una aprobación', () => {
    const s = storage(), a = new Aprobaciones(() => s)
    a.save({ alta: report(), equilibrada: report() })
    const before = s.getItem(claveComprobacion)
    for (const invalid of [report(false,[10]), report(false,[10,12]), report(true,[30,30]), report(true,[])])
      expect(() => a.save({ alta: invalid, equilibrada: report() })).toThrow()
    expect(s.getItem(claveComprobacion)).toBe(before)
    const duplicated = { ...legacyReport(), results: [legacyReport().results[0], legacyReport().results[0]] }
    for (const value of ['{', '{}', JSON.stringify({ version:1, checkedAt:100, profiles:{alta:duplicated} }),
      JSON.stringify({ version: 1, checkedAt: 100, profiles: { alta: { ...legacyReport(false), accepted: true } } })]) {
      s.setItem(claveComprobacion, value); expect(a.read()).toBeUndefined()
    }
  })
  it('libera rechazos del criterio anterior y conserva sus perfiles aprobados', () => {
    const s = storage(), a = new Aprobaciones(() => s)
    for (const eq of [false,true]) {
      s.setItem(claveComprobacion, JSON.stringify({version:1,checkedAt:123,profiles:{alta:legacyReport(false),equilibrada:legacyReport(eq)}}))
      expect(a.read()?.profiles).toEqual(eq ? {equilibrada:legacyReport()} : undefined)
    }
    a.save({alta:{accepted:false,error:'Error de dibujo'},equilibrada:report()})
    expect(a.read()?.profiles.alta).toEqual({accepted:false,error:'Error de dibujo'})
  })
  it('reutiliza en sesión e informa que no persistió si el navegador bloquea el guardado', () => {
    const a = new Aprobaciones(() => { throw new Error('Storage blocked') })
    a.save({ alta: report(), equilibrada: report() })
    expect(a.read()?.profiles.alta?.accepted).toBe(true)
    expect(a.persistent).toBe(false)
  })
})
