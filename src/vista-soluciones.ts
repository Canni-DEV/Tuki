import { almacen } from './almacen'
import { editarSolucion, listarSoluciones, type Solucion } from './soluciones'
import { html } from './ui'

function modal(titulo: string) {
  const d = document.createElement('dialog')
  d.className = 'historial'
  d.setAttribute('aria-label', titulo)
  document.body.append(d)
  d.onclose = () => d.remove()
  return d
}
function boton(texto: string, accion: () => void) {
  const b = document.createElement('button')
  b.type = 'button'; b.textContent = texto; b.onclick = accion
  return b
}
export function abrirVisor(id: string, titulo: string, autor = false) {
  const d = modal(titulo), visor = document.createElement('iframe')
  d.classList.add('visor')
  const url = new URL(location.href)
  url.search = ''; url.hash = ''
  url.searchParams.set(autor ? 'solucionAutor' : 'miSolucion', id)
  visor.title = titulo; visor.src = url.href
  d.append(boton('Volver', () => d.close()), visor)
  d.showModal()
}
export async function mostrarHistorial(origen?: string) {
  const d = modal('Mis soluciones')
  const titulo = document.createElement('h2'), lista = document.createElement('div'), estado = document.createElement('p')
  titulo.textContent = 'Mis soluciones'; estado.setAttribute('role','status')
  d.append(titulo, boton('Cerrar', () => d.close()), estado, lista)
  d.showModal()
  async function actualizar() {
    try {
      const entradas = await listarSoluciones(origen)
      if (!d.open) return
      lista.replaceChildren(...entradas.map(ficha))
      estado.textContent = entradas.length ? '' : 'Todavía no hay soluciones guardadas.'
    } catch { estado.textContent = 'No se pudo leer el historial.' }
  }
  async function guardar(id: string, nombre: string | null) {
    try { await editarSolucion(id, nombre); await actualizar() }
    catch { estado.textContent = 'No se pudo guardar el cambio. Volvé a intentar.' }
  }
  function ficha(s: Solucion) {
    const item = document.createElement('article')
    item.innerHTML = '<h3>' + html(s.nombre) + '</h3><p>' + html(s.desafio) + ' · ' +
      new Date(s.fecha).toLocaleString('es-AR') + ' · ' + s.armado.piezas.length + ' piezas</p>'
    item.append(boton('Revisar', () => abrirVisor(s.id, s.nombre)),
      boton('Renombrar', () => {
        const form = document.createElement('form'), input = document.createElement('input')
        input.value = s.nombre; input.maxLength = 80; input.required = true; input.setAttribute('aria-label','Nombre de la solución')
        const submit = document.createElement('button'); submit.textContent = 'Guardar'
        form.append(input, submit, boton('Cancelar', actualizar))
        form.onsubmit = e => { e.preventDefault(); if (input.value.trim()) void guardar(s.id, input.value.trim()) }
        item.replaceChildren(form); input.focus()
      }),
      boton('Borrar', () => {
        item.dataset.confirmando = 'true'
        item.replaceChildren('¿Borrar «' + s.nombre + '»?', boton('Confirmar borrado', () => void guardar(s.id,null)), boton('Cancelar',actualizar))
      }))
    return item
  }
  const cambio = () => { if (!lista.querySelector('form') && !d.querySelector('[data-confirmando]')) void actualizar() }
  almacen.addEventListener('cambio', cambio)
  d.addEventListener('close', () => almacen.removeEventListener('cambio', cambio), {once:true})
  await actualizar()
}
