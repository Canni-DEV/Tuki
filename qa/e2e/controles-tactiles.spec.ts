import { abrirRevision, test, expect, type Page } from './entorno'

const estado = (page: Page) => page.evaluate(() => window.tukiQA.estado())
const punto = (page: Page, posicion: number[]) => page.evaluate(p => window.tukiQA.proyectar(p), posicion)
async function cargar(page: Page, nombre: string) {
  await abrirRevision(page)
  await page.evaluate(n => window.tukiQA.cargar(n), nombre)
  await expect(page.getByRole('button', { name: 'Empujar', exact: true })).toBeEnabled()
}

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })
test('la cuadrícula cabe en ambas orientaciones y el panel permite ajustes por toque', async ({ page, browserName }, testInfo) => {
  test.skip(browserName === 'firefox' && testInfo.project.use.channel === 'moz-firefox',
    'El transporte BiDi de Firefox de escritorio no implementa tap. Se ejecuta con Firefox empaquetado en CI.')
  await cargar(page, 'taza-fichas')
  for (const [width, height] of [[390, 844], [844, 390], [320, 640]]) {
    await page.setViewportSize({ width, height })
    await page.getByRole('button', { name: 'Piezas', exact: true }).tap()
    const menu = page.getByRole('dialog', { name: 'Piezas disponibles' })
    await expect(menu).toHaveClass(/grid-menu/)
    await expect(menu).toBeInViewport({ ratio: 1 })
    await page.screenshot({ path: testInfo.outputPath('inventario-' + width + '.png') })
    await menu.locator('[data-tool=bolita]').tap()
    await expect(menu).toHaveCount(0)
    await expect(page.locator('#bandeja [data-tool=bolita]')).toHaveAttribute('aria-pressed', 'true')
    await page.getByRole('button', { name: 'Seleccionar', exact: true }).tap()
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await page.evaluate(() => window.tukiQA.cargar('recta'))
  await page.getByRole('button', { name: 'Vista superior' }).tap()
  const centro = await punto(page, [0, 0, 0])
  await page.touchscreen.tap(centro.x, centro.y)
  await page.getByRole('button', { name: 'Ajustar', exact: true }).tap()
  await expect(page.getByRole('group', { name: 'Ajuste fino' })).toBeInViewport({ ratio: 1 })
  await page.getByRole('button', { name: 'Fino', exact: true }).tap()
  const antes = await estado(page)
  await page.getByRole('button', { name: 'Mover arriba' }).tap()
  const indice = antes.armado.piezas.findIndex(p => p.id === antes.seleccion)
  await expect.poll(async () => (await estado(page)).armado.piezas[indice].posicion[2])
    .toBeCloseTo(antes.armado.piezas[indice].posicion[2] - .0005, 7)
  await page.screenshot({ path: testInfo.outputPath('ajuste-tactil.png') })
})

test('el lanzador se configura por toque sin salir del ancho de pantalla',async({page,browserName},info)=>{
  test.skip(browserName==='firefox'&&info.project.use.channel==='moz-firefox','Firefox BiDi de escritorio no implementa tap; se verifica con Firefox empaquetado en CI.')
  await cargar(page,'salto')
  await page.getByRole('button',{name:'Vista superior'}).tap()
  const pos=await punto(page,[-.075,.003,.026]);await page.touchscreen.tap(pos.x,pos.y)
  const abrir=page.getByRole('button',{name:'Configurar dispositivo'})
  await expect(abrir).toBeInViewport({ratio:1});await abrir.tap()
  const modal=page.locator('dialog[open]');await expect(modal).toBeInViewport({ratio:1})
  await page.getByLabel('Inclinación',{exact:true}).selectOption('60')
  await page.getByLabel('Potencia',{exact:true}).selectOption('media')
  await page.getByRole('button',{name:'Guardar',exact:true}).tap()
  await expect.poll(async()=>(await estado(page)).historia).toBe(1)
  await page.screenshot({path:info.outputPath('lanzador-tactil.png')})
})
