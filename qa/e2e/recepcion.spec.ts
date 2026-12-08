import { abrirRevision, expect, test } from './entorno'
import { piezaInventario } from './inventario'
import nivel from '../../src/data/recepcion.json' with { type: 'json' }
import alternativa from '../fixtures/recepcion-alternativo.json' with { type: 'json' }

const anteriores = ['recta', 'curva', 'libro', 'taza', 'vuelta', 'bajada', 'subibaja', 'salto']

test('recepcion: apuntar desde la bandeja y subir la potencia permite derribar la bandera', async ({ page }) => {
  await abrirRevision(page)
  await page.evaluate(() => window.tukiQA.cargar('recepcion-alternativo', false, 'lanzador'))
  await page.getByRole('button', { name: 'Vista superior', exact: true }).click()
  await (await piezaInventario(page, 'lanzador')).click()
  const pose = alternativa.armado.piezas.find(p => p.tipo === 'lanzador')!.posicion
  const punto = await page.evaluate(p => window.tukiQA.proyectar(p), pose)
  await page.mouse.move(punto.x, punto.y)
  await page.keyboard.press('e')
  await page.mouse.click(punto.x, punto.y)
  const lanzador = () => page.evaluate(() => window.tukiQA.estado().armado.piezas.find(p => p.tipo === 'lanzador'))
  await expect.poll(lanzador).toMatchObject({ giroY: 105 })
  await page.getByRole('button', { name: 'Configurar dispositivo' }).click()
  const potencia = page.getByLabel('Potencia', { exact: true })
  await expect(potencia).toHaveValue('media')
  await potencia.selectOption('alta')
  await page.getByRole('button', { name: 'Guardar', exact: true }).click()
  await expect.poll(lanzador).toMatchObject({ configuracion: { potencia: 'alta' } })
  await page.getByRole('button', { name: 'Empujar', exact: true }).click()
  await page.waitForFunction(() => window.tukiQA.estado().fase === 'resultado')
  expect(await page.evaluate(() => window.tukiQA.estado().resultado)).toBe('victoria')
})

for (const [width, height] of [[1366, 768], [390, 844]]) for (const apariencia of ['claro', 'oscuro']) {
  test(`recepcion: las cuatro tazas y la bandera se ven al abrir el desafío a ${width} × ${height}, ${apariencia}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height })
    await page.addInitScript(({ completados, apariencia }) => {
      window.tukiPrueba.sembrar({ completados, apariencia, audio: false, movimiento: 'reducido' })
    }, { completados: anteriores, apariencia })
    await abrirRevision(page)
    await page.getByRole('button', { name: 'Jugar Por encima de las tazas', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Empujar', exact: true })).toBeEnabled()
    const armado = await page.evaluate(() => window.tukiQA.estado().armado)
    expect(armado).toMatchObject({ piezas: [], saldo: { lanzador: 1 } })
    expect(nivel.objetos.some(p => p.tipo === 'lanzador')).toBe(false)

    const tazas = nivel.objetos.filter(p => p.tipo === 'taza')
    expect(tazas).toHaveLength(4)
    const inicio = nivel.objetos.find(p => p.tipo === 'inicio')!
    const meta = nivel.objetos.find(p => p.tipo === 'meta')!
    expect(meta.posicion[2] - inicio.posicion[2]).toBeCloseTo(-.108, 6)
    const puntos = [...tazas, inicio, meta].flatMap(p => [
      p.posicion, [p.posicion[0], p.posicion[1] + (p.tipo === 'taza' ? .064 : .05), p.posicion[2]],
    ])
    const vistos = await page.evaluate(puntos => puntos.map(p => window.tukiQA.proyectar(p)), puntos)
    const cabecera = await page.locator('.game-head').boundingBox()
    for (const punto of vistos) {
      expect(punto.x).toBeGreaterThan(8)
      expect(punto.x).toBeLessThan(width - 8)
      expect(punto.y).toBeGreaterThan(cabecera!.y + cabecera!.height)
      expect(punto.y).toBeLessThan(height - 74)
    }
    await page.screenshot({ path: info.outputPath('recepcion.png') })
  })
}
