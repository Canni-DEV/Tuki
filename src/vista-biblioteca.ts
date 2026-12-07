import type { Resumen } from './almacen'
import type { Preferencias } from './progreso'
import { faltantesDeTipos } from './desbloqueos'
import { nivelPorId } from './levels'
import { limitePiezasTaller } from './types'
import { html, button, ico, iconButton, encabezado } from './ui'

function accionReto(id: string, nombre: string, icono: string, clase = '') {
  return button(id, '<span class="reto-etiqueta">' + nombre + '</span>', icono, 'icon ' + clase)
}

function fichaReto(e: Resumen, completados: Set<string>) {
  const certificado = e.estado === 'certificado'
  const resuelto = completados.has(e.victoria ?? '')
  const estado = certificado ? (resuelto ? 'Completado' : 'Certificado') : 'Borrador'
  const nombre = html((e.recuperada ? 'Copia recuperada · ' : '') + e.nombre)
  const id = html(e.id)
  return '<article aria-labelledby="nombre-reto-' + id + '"><div class="reto-datos">' +
    '<h3 id="nombre-reto-' + id + '">' + nombre + '</h3><p class="reto-estado" data-estado="' + estado + '">' +
    (estado === 'Completado' ? ico('ok') : '') + estado + '</p></div><div class="reto-acciones">' +
    (certificado ? accionReto('reto-jugar-' + id, 'Jugar', 'play', 'reto-jugar') : '') +
    (e.propio ? accionReto('reto-autor-' + id, 'Editar desafío', 'editar') : '') +
    accionReto('reto-exportar-' + id, 'Exportar', 'descargar') +
    accionReto('historial-reto-' + id, 'Mis soluciones', 'historial') +
    (resuelto ? accionReto('reto-solucion-' + id, 'Solución del autor', 'libro') : '') +
    accionReto('reto-borrar-' + id, 'Borrar', 'retirar', 'reto-borrar') + '</div></article>'
}

export function vistaBiblioteca(entradas: Resumen[], retos: Resumen[], completados: Set<string>, preferencias: Preferencias, elegida?: string) {
  const entry = entradas.find(e => e.id === elegida)
  const locked = entry ? faltantesDeTipos(entry.tipos ?? [], !!entry.secuencias, preferencias.completados) : []
  const fichas = entradas.map(e => '<button data-creacion="' + e.id + '" aria-pressed="' + (e.id === elegida) +
    '">' + html((e.recuperada ? 'Copia recuperada · ' : '') + e.nombre) + '</button>').join('')
  const acciones = button('nueva', 'Nueva mesa', 'mesa', entry ? '' : 'primary') + button('importar', 'Importar archivo')
  return encabezado('Mis mesas', preferencias) +
    '<input type="file" id="archivo-mesa" accept=".tuki.json,.json" hidden><section class="selector biblioteca">' +
    (entry ? '<article class="creation"><h2>' + html(entry.nombre) + '</h2><p>' + entry.objetos + ' / ' + limitePiezasTaller +
      ' objetos</p>' + (locked.length ? '<p>Para editar, completá ' + locked.map(id => nivelPorId(id).nombre).join(', ') + '.</p>' : '') +
      '<div class="acciones">' + button('mesa-' + entry.id, locked.length ? 'Ver y probar' : 'Abrir mesa', 'play', 'primary') +
      iconButton('opciones-mesa', 'Opciones de mesa', 'mas') + '</div></article><nav class="atril creaciones" aria-label="Mesas guardadas">' + fichas + '</nav>'
      : '<div class="acciones">' + acciones + '</div>') + '</section>' +
    (entry ? '<div class="gestion">' + acciones + '</div>' : '') +
    '<section class="retos-locales" aria-labelledby="titulo-retos"><header><span class="retos-marca">' + ico('bandera') +
    '</span><h2 id="titulo-retos">Mis desafíos</h2>' +
    (retos.length ? '<label class="retos-ayuda" title="Mostrar nombres de las acciones">' +
      '<input type="checkbox" aria-label="Mostrar nombres de las acciones">' + ico('ayuda') + '</label>' : '') + '</header>' +
    '<div class="retos-lista">' + (retos.length ? retos.map(e => fichaReto(e, completados)).join('') :
      '<p class="retos-vacio">Podés crear un desafío desde una mesa del taller o importar uno.</p>') + '</div></section>'
}
