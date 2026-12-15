export function actualizarEsquema(db: IDBDatabase, anterior: number) {
  if (anterior < 1) {
    for (const tabla of ['documentos', 'intentos', 'indice']) db.createObjectStore(tabla, { keyPath: 'id' })
    db.createObjectStore('victorias')
  }
  if (anterior < 2) {
    db.createObjectStore('perfil')
    db.createObjectStore('escenarios')
    const soluciones = db.createObjectStore('soluciones', { keyPath: 'id' })
    soluciones.createIndex('origen', 'origen')
    soluciones.createIndex('escenario', 'escenario')
    db.createObjectStore('borradores', { keyPath: 'id' }).createIndex('nivel', 'nivel')
  }
  if (anterior < 3) {
    db.createObjectStore('primerasVictorias', { keyPath: 'nivel' })
    db.createObjectStore('repeticiones')
  }
}
