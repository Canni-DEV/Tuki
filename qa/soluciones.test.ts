import { describe, expect, it } from 'vitest'
import { firmaArmado } from '../src/soluciones'
import { inventario, type Armado } from '../src/types'

describe('identidad física de una solución', () => {
  const armado: Armado = { nivel:'recta', revision:1, perfilFisico:'dispositivos-1', saldo:inventario(),
    piezas:[{id:'a', tipo:'domino', posicion:[0,0,0], giroY:0, apoyo:'tablero'},
      {id:'b',tipo:'domino',posicion:[1,0,0],giroY:0,apoyo:'a/apoyo'}], conexiones:[{mando:'a',receptor:'b'}] }
  it('reconoce las piezas reconstruidas y sus apoyos, cables y eventos', async () => {
    const copia = structuredClone(armado)
    copia.piezas[0].id = 'x'; copia.piezas[1].id = 'y'; copia.piezas[1].apoyo = 'x/apoyo'
    copia.piezas.reverse(); copia.conexiones = [{mando:'x',receptor:'y'}]
    const original = await firmaArmado(armado,[{tipo:'activo',paso:5,a:'a',b:'b/borne'}])
    expect(await firmaArmado(copia,[{tipo:'activo',paso:5,a:'x',b:'y/borne'}])).toBe(original)
    expect(await firmaArmado(copia,[{tipo:'activo',paso:6,a:'x',b:'y/borne'}])).not.toBe(original)
  })
  it('distingue cambios físicos incluso cuando usan las mismas piezas', async () => {
    const original = await firmaArmado(armado,[])
    const copia = structuredClone(armado); copia.piezas[1].giroY = 1
    expect(await firmaArmado(copia,[])).not.toBe(original)
    expect(await firmaArmado({...armado,conexiones:[]},[])).not.toBe(original)
  })
})
