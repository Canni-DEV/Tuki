import { abrirRevision, expect, test } from './entorno'
import { idsNiveles } from '../../src/types'
import saltos from '../../src/data/a-los-saltos.json' with { type: 'json' }
import ciudad from '../../src/data/ciudad-de-cajas.json' with { type: 'json' }
import correo from '../../src/data/correo.json' with { type: 'json' }
import turno from '../../src/data/turno.json' with { type: 'json' }
import puenteDoble from '../../src/data/puente-de-doble-uso.json' with { type: 'json' }

const mesas = [saltos, ciudad, correo, puenteDoble]
const hastaElMate = idsNiveles.slice(0, idsNiveles.indexOf('mate') + 1)

test('un progreso de 16 mesas continúa hasta el desafío 20 sin pasar por el 19b', async ({ page }) => {
  await page.addInitScript(completados => window.tukiPrueba.sembrar({
    completados, audio: false, movimiento: 'reducido',
  }), hastaElMate)
  await abrirRevision(page)
  await page.getByRole('button', { name: 'Jugar A los saltos', exact: true }).click()
  for (const [i, mesa] of mesas.entries()) {
    await expect(page.getByRole('heading', { name: `${17 + i} · ${mesa.nombre}` })).toBeVisible()
    const empujar = page.getByRole('button', { name: 'Empujar', exact: true })
    await expect(empujar).toBeEnabled()
    const armado = await page.evaluate(() => window.tukiQA.estado().armado)
    expect(armado.piezas).toHaveLength(0)
    expect(armado.saldo).toMatchObject(mesa.inventario)
    if ('instalacion' in mesa) expect(await page.evaluate(() => window.tukiQA.recorridosCable())).toHaveLength(mesa.instalacion.conexiones.length)
    const solucionDeAutor = mesa.id === saltos.id ? 'a-los-saltos-autor' : mesa.id
    await page.evaluate(id => window.tukiQA.cargar(id), solucionDeAutor)
    await empujar.click()
    await page.evaluate(() => (window.tukiQA as typeof window.tukiQA & { avanzarHastaResultado(): Promise<void> }).avanzarHastaResultado())
    await expect(page.getByRole('heading', { name: 'Completaste ' + mesa.nombre })).toBeVisible()
    if (i < mesas.length - 1) await page.getByRole('button', { name: 'Siguiente', exact: true }).click()
  }
  await expect(page.getByRole('button', { name: 'Siguiente', exact: true })).toHaveCount(0)
  await page.reload()
  await page.getByRole('button', { name: 'Jugar', exact: true }).click()
  for (const [i, mesa] of mesas.entries())
    await expect(page.getByRole('button', { name: `${17 + i} · ${mesa.nombre}, completado` })).toBeVisible()
})

test('el 19b abre desde la ficha del 19 y guarda su victoria por separado', async ({ page }) => {
  await page.addInitScript(completados => window.tukiPrueba.sembrar({
    completados, audio: false, movimiento: 'reducido',
  }), idsNiveles.slice(0, idsNiveles.indexOf('correo') + 1))
  await abrirRevision(page)
  await page.getByRole('button', { name: 'Desafíos', exact: true }).click()
  await page.getByRole('button', { name: '19 · ' + correo.nombre + ', completado' }).click()
  await page.getByRole('button', { name: '19b · ' + turno.nombre, exact: true }).click()
  await page.getByRole('button', { name: 'Jugar ' + turno.nombre }).click()
  await expect(page.getByRole('heading', { name: '19b · ' + turno.nombre })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Empujar', exact: true })).toBeEnabled()
  expect((await page.evaluate(() => window.tukiQA.estado())).armado.piezas).toHaveLength(0)
  await page.evaluate(id => window.tukiQA.cargar(id), turno.id)
  await page.getByRole('button', { name: 'Empujar', exact: true }).click()
  await page.evaluate(() => (window.tukiQA as typeof window.tukiQA & { avanzarHastaResultado(): Promise<void> }).avanzarHastaResultado())
  await expect(page.getByRole('heading', { name: 'Completaste ' + turno.nombre })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('button', { name: 'Jugar ' + puenteDoble.nombre })).toBeVisible()
  expect(await page.evaluate(() => window.tukiPrueba.progreso())).toContain(turno.id)
})

for (const [width, height] of [[1366, 768], [390, 844]]) for (const apariencia of ['claro', 'oscuro']) {
  test(`los extremos de las mesas finales quedan a la vista a ${width} × ${height}, ${apariencia}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height })
    await page.addInitScript(apariencia => window.tukiPrueba.sembrar({ apariencia, audio: false, movimiento: 'reducido' }), apariencia)
    await abrirRevision(page)
    for (const mesa of [...mesas, turno]) {
      await page.evaluate(id => window.tukiQA.cargar(id), mesa.id)
      await expect(page.getByRole('button', { name: 'Empujar', exact: true })).toBeEnabled()
      const extremos = mesa.objetos.filter(p => p.tipo === 'inicio' || p.tipo === 'meta')
      const puntos = extremos.flatMap(p => [p.posicion, [p.posicion[0], p.posicion[1] + .05, p.posicion[2]]])
      const proyectados = await page.evaluate(ps => ps.map(p => window.tukiQA.proyectar(p)), puntos)
      const cabecera = await page.locator('.game-head').boundingBox()
      for (const p of proyectados) {
        expect(p.x).toBeGreaterThan(8)
        expect(p.x).toBeLessThan(width - 8)
        expect(p.y).toBeGreaterThan(cabecera!.y + cabecera!.height)
        expect(p.y).toBeLessThan(height - 74)
      }
      await page.screenshot({ path: info.outputPath(mesa.id + '.png') })
    }
  })
}
