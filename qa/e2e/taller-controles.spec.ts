import { abrirRevision, expect, type Page } from './entorno'
import { test } from './reloj-partida'
import { idsNiveles, type Armado, type PiezaColocada } from '../../src/types'

async function iniciar(page: Page) {
  await page.addInitScript(completados => {
    if (!sessionStorage.getItem('tuki.qa.sembrado')) window.tukiPrueba.sembrar({
      completados, audio: false, movimiento: 'reducido',
    })
  }, idsNiveles.filter(id => id !== 'taller'))
  await abrirRevision(page)
  await page.getByRole('button', { name: 'Taller libre', exact: true }).click()
}
async function nueva(page: Page) {
  await iniciar(page)
  await page.getByRole('button', { name: 'Nueva mesa', exact: true }).click()
  await page.getByLabel('Nombre de la mesa').fill('Mesa de controles')
  await page.getByRole('button', { name: 'Crear mesa', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Piezas', exact: true })).toBeEnabled()
}
async function estado(page: Page) {
  await expect.poll(() => page.evaluate(() => window.tukiQA.estado().validando)).toBe(false)
  return page.evaluate(() => window.tukiQA.estado())
}
async function tocar(page: Page, posicion: number[]) {
  const p = await page.evaluate(pos => window.tukiQA.proyectar(pos), posicion)
  await page.mouse.click(p.x, p.y)
  return estado(page)
}
const menu = (page: Page) => page.getByRole('dialog', { name: 'Piezas disponibles', exact: true })

test('crear una mesa desde la biblioteca espera al editor aunque el formulario se complete enseguida', async ({ page }) => {
  let liberar!: () => void
  const espera = new Promise<void>(resolve => { liberar = resolve })
  await page.route(/\/assets\/runtime-[^/]+\.js$/, async route => { await espera; await route.continue() })
  try {
    await iniciar(page)
    await page.getByRole('button', { name: 'Nueva mesa', exact: true }).click()
    await page.getByLabel('Nombre de la mesa').fill('Mesa en frío')
    const crear = page.getByRole('button', { name: 'Crear mesa', exact: true })
    await crear.click()
    await expect(crear).toBeDisabled()
  } finally { liberar() }
  await expect(page.getByRole('heading', { name: 'Mesa en frío' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Piezas', exact: true })).toBeEnabled()
})

test('el catálogo encuentra 45 tipos y guarda favoritos sin renumerar los lugares', async ({ page }) => {
  await nueva(page)
  await expect(page.locator('#bandeja [data-tool]')).toHaveCount(9)
  await page.keyboard.press('t')
  await expect(menu(page).locator('[data-tool]')).toHaveCount(45)
  await page.getByLabel('Categoría', { exact: true }).selectOption('Libros')
  await expect(menu(page).locator('[data-tool]')).toHaveCount(7)
  await page.getByLabel('Categoría', { exact: true }).selectOption('')
  await page.getByRole('searchbox', { name: 'Buscar piezas' }).fill('DOMINO')
  await expect(menu(page).locator('[data-tool]')).toHaveCount(1)
  await page.getByRole('searchbox', { name: 'Buscar piezas' }).fill('pava')
  await page.getByRole('button', { name: 'Editar accesos', exact: true }).click()
  await page.getByLabel('Acceso rápido para Pava de acero', { exact: true }).selectOption('0')
  await expect(page.locator('#bandeja [data-tool=pava]')).toHaveAttribute('aria-keyshortcuts', '1')
  await expect(page.locator('#bandeja [data-tool=bolita]')).toHaveAttribute('aria-keyshortcuts', '2')
  await page.keyboard.press('Escape')
  await page.locator('#mesa').focus()
  await page.keyboard.press('Digit1')
  expect((await estado(page)).herramienta).toBe('pava')
  await page.keyboard.press('Escape')
  await page.reload()
  await page.getByRole('button', { name: 'Taller libre', exact: true }).click()
  await page.getByRole('button', { name: 'Abrir mesa', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Piezas', exact: true })).toBeEnabled()
  await expect(page.locator('#bandeja [data-tool=pava]')).toHaveAttribute('aria-keyshortcuts', '1')
  await page.keyboard.press('t')
  await page.getByRole('button', { name: 'Editar accesos', exact: true }).click()
  await page.getByRole('button', { name: 'Restaurar favoritos', exact: true }).click()
  await expect(page.locator('#bandeja [data-tool=domino]')).toHaveAttribute('aria-keyshortcuts', '1')
})

test('ajusta, duplica, coloca varias y rehace sin perder el inventario ni el giro', async ({ page }) => {
  await nueva(page)
  await page.getByRole('button', { name: 'Vista superior' }).click()
  await page.keyboard.press('1')
  await tocar(page, [0, 0, 0])
  const original = await estado(page)
  expect(original.herramienta).toBeNull()
  await page.keyboard.press('ArrowRight'); await estado(page)
  await page.keyboard.press('Shift+ArrowUp'); await estado(page)
  await page.keyboard.press('e'); await estado(page)
  await page.keyboard.press('Shift+q'); await estado(page)
  const ajustada = await estado(page)
  // Firefox rounds pointer coordinates to pixels. Assert the exact adjustment
  // from the placed point, which need not land at world zero after orbiting.
  expect(ajustada.armado.piezas[0].posicion[0]-original.armado.piezas[0].posicion[0]).toBeCloseTo(.002, 6)
  expect(ajustada.armado.piezas[0].posicion[2]-original.armado.piezas[0].posicion[2]).toBeCloseTo(-.0005, 6)
  expect(ajustada.armado.piezas[0].giroY).toBe(14)
  await page.keyboard.press('Control+d')
  await tocar(page, [.10, 0, 0])
  const duplicada = await estado(page)
  expect(duplicada.armado.piezas).toHaveLength(2)
  expect(duplicada.armado.piezas[1].giroY).toBe(14)
  expect(duplicada.armado.piezas[1].id).not.toBe(duplicada.armado.piezas[0].id)
  await page.keyboard.press('Control+z')
  expect((await estado(page)).armado).toEqual(ajustada.armado)
  await page.keyboard.press('Control+Shift+z')
  expect((await estado(page)).armado).toEqual(duplicada.armado)
  await page.getByRole('button', { name: 'Colocar varias', exact: true }).click()
  await page.keyboard.press('1')
  await page.keyboard.press('e')
  await tocar(page, [-.10, 0, 0])
  expect((await estado(page)).herramienta).toBe('domino')
  await tocar(page, [-.20, 0, 0])
  const varias = await estado(page)
  expect(varias.armado.piezas).toHaveLength(4)
  expect(varias.armado.piezas.slice(2).map(p => p.giroY)).toEqual([15, 15])
  await page.keyboard.press('Escape')
  expect((await estado(page)).herramienta).toBeNull()
  await page.keyboard.press('Control+z')
  expect((await estado(page)).armado.piezas).toHaveLength(3)
  await page.keyboard.press('Control+y')
  expect((await estado(page)).armado).toEqual(varias.armado)
})

test('duplicar conserva la configuración sin copiar cables y valida contra el original', async ({ page }) => {
  await iniciar(page)
  const configuracion = { clase: 'lanzador', modo: 'cable', inclinacion: 60, potencia: 'alta', demora: 2 }
  const doc = { esquema: 'tuki', tipo: 'mesa', version: 1, ordenFisico: 'geometria', nombre: 'Duplicado', formatoMesa: 'clasica', perfilFisico: 'dispositivos-1',
    piezas: [{ id: 'mando', tipo: 'boton', apoyo: 'tablero', posicion: [-.2, 0, 0], giroY: 0 },
      { id: 'original', tipo: 'lanzador', apoyo: 'tablero', posicion: [0, 0, 0], giroY: 90, configuracion }],
    conexiones: [{ mando: 'mando', receptor: 'original' }],
  }
  await page.locator('#archivo-mesa').setInputFiles({ name: 'duplicado.tuki.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(doc)) })
  await expect(page.getByRole('button', { name: 'Piezas', exact: true })).toBeEnabled()
  await page.getByRole('button', { name: 'Vista superior' }).click()
  await tocar(page, [0, .006, 0])
  const antes = await estado(page)
  expect(antes.seleccion).toBe('original')
  await page.keyboard.press('Control+d')
  await tocar(page, [0, 0, 0])
  expect((await estado(page)).armado).toEqual(antes.armado)
  await tocar(page, [0, .006, 0])
  await page.keyboard.press('Control+d')
  await tocar(page, [.2, 0, 0])
  const a = (await estado(page)).armado as unknown as Armado
  expect(a.piezas).toHaveLength(3)
  expect(a.piezas[2]).toMatchObject({ tipo: 'lanzador', configuracion, giroY: 90, apoyo: 'tablero' })
  expect(a.conexiones).toEqual(doc.conexiones)
})

test('el catálogo fijado permite editar, conserva filtros y consume el cierre exterior', async ({ page }) => {
  await nueva(page)
  await page.getByRole('button', { name: 'Vista superior' }).click()
  await page.keyboard.press('t')
  await page.getByRole('button', { name: 'Fijar catálogo' }).click()
  await page.getByRole('searchbox', { name: 'Buscar piezas' }).fill('domino')
  await menu(page).locator('[data-tool=domino]').click()
  await expect(menu(page)).toHaveAttribute('aria-modal', 'false')
  await tocar(page, [.1, 0, 0])
  expect((await estado(page)).armado.piezas).toHaveLength(1)
  await expect(page.getByRole('searchbox', { name: 'Buscar piezas' })).toHaveValue('domino')
  await page.keyboard.press('t')
  await expect(menu(page)).toHaveCount(0)
  await page.keyboard.press('t')
  await page.getByRole('button', { name: 'Fijar catálogo' }).click()
  const antes = await estado(page)
  await tocar(page, [.2, 0, .1])
  await expect(menu(page)).toHaveCount(0)
  expect((await estado(page)).armado).toEqual(antes.armado)
  await page.keyboard.press('t')
  await page.getByRole('button', { name: 'Fijar catálogo' }).click()
  await page.locator('#mesa').focus()
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(menu(page)).toHaveAttribute('aria-modal', 'true')
  await expect(page.getByRole('button', { name: 'Cerrar inventario' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(menu(page)).toHaveCount(0)
})

for (const proyeccion of ['ortografica','perspectiva']) test(`Espacio conserva el último encuadre ${proyeccion} y el historial del taller después de probar`, async ({ page, pausarPartida }) => {
  await iniciar(page)
  await page.evaluate(() => window.tukiQA.cargar('taller100'))
  await page.getByRole('button', { name: 'Preferencias', exact: true }).click()
  await page.getByLabel('Cámara', { exact: true }).selectOption(proyeccion)
  await page.getByRole('button', { name: 'Cerrar', exact: true }).click()
  await page.getByRole('button', { name: 'Vista superior' }).click()
  const antes = await estado(page)
  await page.locator('#mesa').focus()
  await pausarPartida()
  await page.keyboard.press('Space')
  await page.mouse.move(650, 300); await page.mouse.down({ button: 'right' })
  await page.mouse.move(800, 350, { steps: 5 }); await page.mouse.up({ button: 'right' })
  const vistaPrueba = (await estado(page)).vista
  expect(vistaPrueba).not.toEqual(antes.vista)
  await page.keyboard.press('Space')
  expect(await estado(page)).toMatchObject({ fase: 'edicion', armado: antes.armado, vista: vistaPrueba, historia: antes.historia, futuro: antes.futuro })
})

test('un desafío con más de nueve tipos usa catálogo y duplica solo dentro de su inventario', async ({ page }) => {
  await nueva(page)
  await page.getByRole('button', { name: 'Vista superior' }).click()
  await page.keyboard.press('8'); await tocar(page, [-.2, 0, -.1])
  await page.keyboard.press('9'); await tocar(page, [.2, 0, -.1])
  await page.getByRole('button', { name: 'Más acciones', exact: true }).click()
  await page.getByRole('button', { name: 'Crear desafío', exact: true }).click()
  await page.getByText('Inventario y piezas adicionales', { exact: true }).click()
  for (const tipo of ['domino', 'bolita', 'taco', 'rampa', 'canal', 'curva90', 'embudo', 'libro', 'bolsillo', 'atlas']) {
    await page.locator(`[data-extra=${tipo}]`).fill(tipo === 'domino' ? '2' : '1')
  }
  await page.getByRole('button', { name: 'Probar como jugador', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Piezas', exact: true })).toBeEnabled()
  await page.getByRole('button', { name: 'Vista superior' }).click()
  await page.keyboard.press('t')
  await expect(menu(page)).toHaveClass(/catalog-menu/)
  await expect(menu(page).locator('[data-tool]')).toHaveCount(10)
  await expect(menu(page).locator('[aria-keyshortcuts="10"]')).toHaveCount(0)
  await page.keyboard.press('1')
  await tocar(page, [0, 0, 0])
  await page.keyboard.press('Control+d')
  await tocar(page, [.1, 0, 0])
  expect((await estado(page)).armado.saldo.domino).toBe(0)
  await expect(page.getByRole('button', { name: 'Duplicar pieza' })).toBeDisabled()
  const antes = await estado(page)
  await page.keyboard.press('Control+d')
  expect((await estado(page)).herramienta).toBeNull()
  await page.keyboard.press('Control+z'); await page.keyboard.press('Control+Shift+z')
  expect((await estado(page)).armado).toEqual(antes.armado)
  await tocar(page, [-.2, 0, -.1])
  await expect(page.getByRole('group', { name: 'Pieza seleccionada' })).toHaveCount(0)
})

test.describe('taller táctil', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })
  test('el catálogo y Ajustar caben en vertical, horizontal y 320 px', async ({ page, browserName }, info) => {
    test.skip(browserName === 'firefox' && info.project.use.channel === 'moz-firefox', 'Firefox BiDi de escritorio no implementa tap.')
    await nueva(page)
    for (const [width, height] of [[390, 844], [844, 390], [320, 640]]) {
      await page.setViewportSize({ width, height })
      await page.getByRole('button', { name: 'Piezas', exact: true }).tap()
      await expect(menu(page)).toBeInViewport({ ratio: 1 })
      await expect(menu(page).locator('[data-tool]')).toHaveCount(45)
      await page.getByLabel('Categoría', { exact: true }).selectOption('Libros')
      await menu(page).locator('[data-tool=atlasGrande]').scrollIntoViewIfNeeded()
      // Fractional grid widths can leave a subpixel at the scroll boundary.
      await expect(menu(page).locator('[data-tool=atlasGrande]')).toBeInViewport({ ratio: .99 })
      await page.screenshot({ path: info.outputPath(`catalogo-taller-${width}.png`) })
      await page.getByRole('button', { name: 'Cerrar inventario' }).tap()
      await page.getByRole('button', { name: 'Piezas', exact: true }).tap()
      await page.getByLabel('Categoría', { exact: true }).selectOption('')
      await page.getByRole('button', { name: 'Cerrar inventario' }).tap()
    }
    await page.setViewportSize({ width: 390, height: 844 })
    await page.getByRole('button', { name: 'Piezas', exact: true }).tap()
    await page.getByRole('searchbox', { name: 'Buscar piezas' }).fill('atlas')
    // Desktop touch emulation has no OS keyboard; simulate its visual viewport
    // while leaving the layout viewport tall, as a mobile browser does.
    await page.evaluate(() => {
      Object.defineProperty(window.visualViewport!, 'height', { configurable: true, value: 320 })
      window.visualViewport!.dispatchEvent(new Event('resize'))
    })
    await expect(menu(page)).toHaveClass(/compact-catalog/)
    expect(await menu(page).evaluate(el => el.getBoundingClientRect().bottom)).toBeLessThanOrEqual(320)
    await expect(menu(page).locator('[data-tool=atlas]')).toBeInViewport({ ratio: .99 })
    await page.evaluate(() => {
      Reflect.deleteProperty(window.visualViewport!, 'height')
      window.visualViewport!.dispatchEvent(new Event('resize'))
    })
    await page.getByRole('button', { name: 'Cerrar inventario' }).tap()
    await page.getByRole('button', { name: 'Vista superior' }).tap()
    await page.locator('#bandeja [data-tool=domino]').tap()
    const pos = await page.evaluate(() => window.tukiQA.proyectar([0, 0, 0]))
    await page.touchscreen.tap(pos.x, pos.y)
    const colocada = (await estado(page)).armado.piezas[0] as unknown as PiezaColocada
    await page.getByRole('button', { name: 'Ajustar', exact: true }).tap()
    await expect(page.getByRole('group', { name: 'Ajuste fino' })).toBeInViewport({ ratio: 1 })
    await page.getByRole('button', { name: 'Fino', exact: true }).tap()
    await page.getByRole('button', { name: 'Mover arriba', exact: true }).tap()
    const pieza = (await estado(page)).armado.piezas[0] as unknown as PiezaColocada
    expect(pieza.posicion[2]-colocada.posicion[2]).toBeCloseTo(-.0005, 6)
    await page.screenshot({ path: info.outputPath('ajuste-taller-tactil.png') })
  })
})
