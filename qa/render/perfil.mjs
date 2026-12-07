import { actualizarEsquema } from '../../src/esquema-almacen.ts'
import { sembrarPreferencias } from '../preferencias.ts'

export function prepararPerfil(destino, opciones) {
  return destino.addInitScript({ content: `window.tukiEsquemaPrueba = ${actualizarEsquema};
    (${sembrarPreferencias})(${JSON.stringify({ parcial: true, audio: false, ...opciones })});` })
}
