// Only fixed campaign cables are baked. Moving workshop pieces still reroutes live.
import { writeFile } from 'node:fs/promises'
import { createServer } from 'vite'

const server = await createServer({ configFile: false, logLevel: 'error', server: { middlewareMode: true, hmr: false } })
try {
  const { niveles } = await server.ssrLoadModule('/src/levels.ts')
  const { SuperficiesCable } = await server.ssrLoadModule('/src/cables.ts')
  await (await server.ssrLoadModule('/src/simulation.ts')).initPhysics()
  const tendidos = {}
  for (const nivel of niveles) {
    if (!nivel.instalacion?.conexiones.length) continue
    const superficies = new SuperficiesCable(nivel, [])
    tendidos[nivel.id] = nivel.instalacion.conexiones.map(conexion => {
      const ruta = superficies.trazar(conexion)
      if (!ruta.length) throw new Error('Tendido sin recorrido en ' + nivel.id)
      const limites = superficies.limitesRuta(ruta)
      return { mando: conexion.mando, receptor: conexion.receptor, tramos: ruta.map(t => t.map(p => p.toArray())),
        min: limites.min.toArray(), max: limites.max.toArray() }
    })
  }
  await writeFile(new URL('../src/tendidos-campana.json', import.meta.url), JSON.stringify(tendidos) + '\n')
} finally { await server.close() }
