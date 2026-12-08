import type { actualizarEsquema } from '../src/esquema-almacen'
declare global { interface Window { tukiEsquemaPrueba?: typeof actualizarEsquema } }

/** Self-contained so Playwright and Windows acceptance can install it before the app starts. */
export async function sembrarPreferencias(p: Record<string, unknown>) {
  if (!['http:', 'https:'].includes(location.protocol)) return
  if (document.readyState === 'loading' && sessionStorage.getItem('tuki.qa.sembrado')) return
  sessionStorage.setItem('tuki.qa.sembrado', '1')
  const prefijo = 'tuki.v1.preferencias.'
  for (const k of ['apariencia','movimiento']) {
    if (k in p) localStorage.setItem(prefijo + k, JSON.stringify(p[k]))
    else if (!p.parcial) localStorage.removeItem(prefijo + k)
  }
  const req = indexedDB.open('tuki.v1', 2)
  req.onupgradeneeded = e => window.tukiEsquemaPrueba!(req.result, e.oldVersion)
  await new Promise<void>((resolve,reject) => {
    req.onerror = () => reject(req.error)
    req.onsuccess = () => {
      const db = req.result, tx = db.transaction('perfil','readwrite'), tabla = tx.objectStore('perfil')
      tx.oncomplete = () => { db.close(); resolve() }
      tx.onabort = () => { db.close(); reject(tx.error) }
      const keys = tabla.getAllKeys()
      keys.onsuccess = () => {
        if (!p.parcial) for (const k of keys.result) if (typeof k === 'string' && (k.startsWith(prefijo) || k.startsWith('tuki.v1.campana.'))) tabla.delete(k)
        for (const id of (p.completados ?? []) as string[]) tabla.put('true', 'tuki.v1.campana.' + id)
        for (const k of ['audio','visuales','calidadFotorealista','proyeccionCamara']) if (k in p) tabla.put(JSON.stringify(p[k]), prefijo + k)
        for (const [canal,v] of Object.entries(p.volumenes ?? {})) tabla.put(JSON.stringify(v), prefijo + 'volumen.' + canal)
        for (const [i,v] of ((p.favoritosTaller ?? []) as unknown[]).entries()) tabla.put(JSON.stringify(v), prefijo + 'favorito.' + i)
        if (p.comprobacion) tabla.put(JSON.stringify(p.comprobacion),'tuki.render.comprobacion')
      }
    }
  })
}
export async function progresoGuardado() {
  const req = indexedDB.open('tuki.v1')
  return new Promise<string[]>((resolve,reject) => {
    req.onerror = () => reject(req.error)
    req.onsuccess = () => {
      const db = req.result, tx = db.transaction('perfil'), tabla = tx.objectStore('perfil')
      const orden = ['recta','curva','libro','taza','vuelta','bajada','subibaja','salto','recepcion','puerta','disparo','puente','espera','saltos','contrapeso','mate','a-los-saltos','ciudad-de-cajas','correo','puente-de-doble-uso','taza-llave','curva-laberinto','turno']
      const valores = orden.map(id => tabla.get('tuki.v1.campana.' + id))
      tx.oncomplete = () => { db.close(); resolve(orden.filter((_,i) => valores[i].result === 'true')) }
      tx.onabort = () => { db.close(); reject(tx.error) }
    }
  })
}
