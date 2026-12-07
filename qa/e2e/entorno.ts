import { test as base, type Page } from '@playwright/test'
import { actualizarEsquema } from '../../src/esquema-almacen'
import { sembrarPreferencias, progresoGuardado } from '../preferencias'
export * from '@playwright/test'
declare global {
  interface Window { tukiPrueba: { sembrar: typeof sembrarPreferencias; progreso: typeof progresoGuardado } }
}
export async function abrirRevision(page: Page) {
  await page.goto('./?revision')
  await page.waitForFunction(() => !!window.tukiQA)
}
export const test = base.extend({
  page: async ({ page }, use) => {
    await page.addInitScript({ content: `window.tukiEsquemaPrueba = ${actualizarEsquema.toString()}; window.tukiPrueba = { sembrar: ${sembrarPreferencias.toString()}, progreso: ${progresoGuardado.toString()} }` })
    await use(page)
  },
})
