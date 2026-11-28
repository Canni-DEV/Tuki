// Run after changing a model, finish or thumbnail framing. The checked-in images
// let release builds reproduce the catalogue without installing a browser in CI.
import { mkdir, writeFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createServer } from 'vite'

const server = await createServer({ base: '/', logLevel: 'error',
  server: { host: '127.0.0.1', port: 0, watch: null, hmr: false } })
let browser
try {
  await server.listen()
  browser = await chromium.launch({ channel: process.env.TUKI_CHROME ? undefined : 'msedge',
    executablePath: process.env.TUKI_CHROME, headless: true, ignoreDefaultArgs: ['--enable-unsafe-swiftshader'] })
  for (const perfil of ['actual', 'equilibrada', 'alta']) {
    const page = await browser.newPage()
    // A blank document on the asset origin avoids starting the actual game.
    await page.route('**/hornear', route => route.fulfill({ contentType: 'text/html', body: '<canvas></canvas>' }))
    await page.goto(new URL('hornear', server.resolvedUrls.local[0]).href)
    const imagenes = await page.evaluate(async perfil => {
      const { generar } = await import('/art/miniaturas.ts')
      return generar(perfil)
    }, perfil)
    const dir = new URL('../public/miniaturas/' + perfil + '/', import.meta.url)
    await mkdir(dir, { recursive: true })
    for (const [activo, data] of Object.entries(imagenes)) {
      if (!data.startsWith('data:image/webp;base64,')) throw new Error('Formato inesperado para ' + activo)
      await writeFile(new URL(activo + '.webp', dir), Buffer.from(data.split(',')[1], 'base64'))
    }
    await page.close()
    console.log(perfil, Object.keys(imagenes).length)
  }
} finally { await browser?.close(); await server.close() }
