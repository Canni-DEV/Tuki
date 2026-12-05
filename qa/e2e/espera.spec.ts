import { expect, test } from './entorno'
import { piezaInventario } from './inventario'
import nivel from '../../src/data/espera.json' with { type: 'json' }
import referencia from '../fixtures/espera.json' with { type: 'json' }

const anteriores = ['recta', 'curva', 'libro', 'taza', 'vuelta', 'bajada', 'subibaja', 'salto', 'recepcion', 'puerta', 'disparo', 'puente']

test('espera: la campaña abre con las cuatro piezas del arranque en la bandeja y permite colocarlas', async ({ page }) => {
  await page.addInitScript(completados => window.tukiPrueba.sembrar({ completados, audio: false, movimiento: 'reducido' }), anteriores)
  await page.goto('./?revision')
  await page.getByRole('button', { name: 'Jugar Esperá al puente', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Empujar', exact: true })).toBeEnabled()
  const armado = () => page.evaluate(() => window.tukiQA.estado().armado)
  expect(await armado()).toMatchObject({ piezas: [], saldo: { domino: 42, bolita: 1, taco: 1, retenedor: 1 } })
  await page.getByRole('button', { name: 'Vista superior', exact: true }).click()
  const salida = referencia.armado.piezas.filter(p => ['d1', 'd2', 'taco', 'bola'].includes(p.id))
  for (const [i, p] of salida.entries()) {
    await (await piezaInventario(page, p.tipo)).click()
    const [x, y, z] = p.posicion
    const punto = await page.evaluate(pos => window.tukiQA.proyectar(pos), [x, p.tipo === 'bolita' ? y - .008 : y, z])
    await page.mouse.click(punto.x, punto.y)
    await expect.poll(async () => (await armado()).piezas.length).toBe(i + 1)
  }
  const construido = await armado()
  expect(construido.saldo).toMatchObject({ domino: 40, bolita: 0, taco: 0, retenedor: 1 })
  expect(construido.piezas[3].apoyo).toBe(construido.piezas[2].id + '/apoyo')
})

for (const [width, height] of [[1366, 768], [390, 844]]) for (const apariencia of ['claro', 'oscuro']) {
  test(`espera: recorrido y llegada visibles en ${width} × ${height}, ${apariencia}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height })
    await page.addInitScript(apariencia => window.tukiPrueba.sembrar({ completados: [], audio: false, movimiento: 'reducido', apariencia }), apariencia)
    await page.goto('./?revision')
    await page.evaluate(() => window.tukiQA.cargar('espera'))
    await expect(page.getByRole('button', { name: 'Empujar', exact: true })).toBeEnabled()
    const puntos = nivel.objetos.filter(p => ['inicio', 'meta', 'mando', 'puente'].includes(p.id))
      .map(p => [p.posicion[0], p.posicion[1] + .05, p.posicion[2]])
    puntos.push([-.30, .17, -.21], [.34, .17, -.21])
    const vistos = await page.evaluate(puntos => puntos.map(p => window.tukiQA.proyectar(p)), puntos)
    const cabecera = await page.locator('.game-head').boundingBox()
    for (const p of vistos) {
      expect(p.x).toBeGreaterThan(8)
      expect(p.x).toBeLessThan(width - 8)
      expect(p.y).toBeGreaterThan(cabecera!.y + cabecera!.height)
      expect(p.y).toBeLessThan(height - 74)
    }
    await page.screenshot({ path: info.outputPath('espera.png') })
  })
}

test('espera: Copiar al taller abre el escenario completo con el puente conectado', async ({ page }) => {
  await page.addInitScript(completados => window.tukiPrueba.sembrar({ completados, audio: false, movimiento: 'reducido' }), [...anteriores, 'espera'])
  await page.goto('./?revision')
  await page.evaluate(() => window.tukiQA.cargar('espera'))
  await page.getByRole('button', { name: 'Más acciones', exact: true }).click()
  await page.getByRole('button', { name: 'Copiar al taller', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Volver a mis mesas', exact: true })).toBeVisible()
  const armado = await page.evaluate(() => window.tukiQA.estado().armado)
  expect(armado.piezas.map(p => p.id).sort()).toEqual(nivel.objetos.map(p => p.id).sort())
  expect(armado.conexiones).toEqual([{ mando: 'mando', receptor: 'puente' }])
})
