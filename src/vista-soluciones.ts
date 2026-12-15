import { almacen } from './almacen'
import { editarSolucion, listarSoluciones, type Solucion } from './soluciones'
import { html, ico, iconButton } from './ui'

export interface DesafioDelHistorial { origen: string; nombre: string }
const mes = new Intl.DateTimeFormat('es-AR', { month: 'short' })
const hora = new Intl.DateTimeFormat('es-AR', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
function fechaCorta(fecha: Date) {
  const anio = fecha.getFullYear() === new Date().getFullYear() ? '' : ' ' + fecha.getFullYear()
  return fecha.getDate() + ' ' + mes.format(fecha) + anio + ' · ' + hora.format(fecha)
}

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
  visor.addEventListener('load', () => {
    visor.contentDocument?.addEventListener('keydown', e => {
      if (e.key === 'Escape' && !visor.contentDocument?.querySelector('dialog[open]')) {
        e.preventDefault()
        e.stopPropagation()
        d.close()
      }
    }, true)
  })
  d.showModal()
  return d
}
/** Resolves when the list itself closes, including time spent in a nested viewer. */
export function mostrarHistorial(desafio?: DesafioDelHistorial): Promise<void> {
  const titulo = desafio ? 'Mis soluciones' : 'Historial de soluciones'
  const d = modal(titulo)
  d.innerHTML = iconButton('cerrar', 'Cerrar', 'cierre') +
    '<header><h2>' + titulo + '</h2><p>' + html(desafio?.nombre ?? 'Campaña y taller') + '</p></header>' +
    '<p role="status"></p><div class="soluciones-lista"></div>'
  const cerrar = d.querySelector<HTMLButtonElement>('.icon')!
  const estado = d.querySelector<HTMLElement>('[role=status]')!
  const lista = d.querySelector<HTMLElement>('.soluciones-lista')!
  cerrar.onclick = () => d.close()
  d.showModal()
  let viendo = false, pendiente = false, leyendo = false
  const ocupada = () => viendo || lista.querySelector('[aria-expanded=true]')

  function solicitarActualizacion() {
    if (pendiente) return
    pendiente = true
    queueMicrotask(actualizar)
  }

  async function actualizar() {
    if (!pendiente || leyendo || !d.open || ocupada()) return
    pendiente = false
    leyendo = true
    try {
      const entradas = await listarSoluciones(desafio?.origen)
      // Un aviso durante la lectura invalida el resultado. El menú o el visor
      // también pudieron abrirse mientras IndexedDB respondía.
      if (!d.open || pendiente) return
      if (ocupada()) { pendiente = true; return }
      const foco = document.activeElement as HTMLElement | null
      const id = foco?.closest('article')?.dataset.id
      const posicion = lista.scrollTop
      lista.replaceChildren(...entradas.map(ficha))
      lista.scrollTop = posicion
      if (id) {
        const item = Array.from(lista.children).find(e => (e as HTMLElement).dataset.id === id)
        const clase = foco?.classList.contains('solucion-opciones') ? '.solucion-opciones' : '.solucion-revisar'
        const siguiente = item?.querySelector<HTMLButtonElement>(clase) ?? lista.querySelector<HTMLButtonElement>('.solucion-revisar') ?? cerrar
        siguiente.focus({ preventScroll: true })
      }
      estado.textContent = entradas.length ? '' : desafio
        ? 'Todavía no guardaste una solución para ' + desafio.nombre + '.' : 'Todavía no hay soluciones guardadas.'
    } catch {
      if (d.open && !pendiente) estado.textContent = 'No se pudo leer el historial.'
    } finally {
      leyendo = false
      if (pendiente) void actualizar()
    }
  }

  function ficha(s: Solucion) {
    // Los manejadores de la fila solo necesitan estos datos del armado guardado.
    const { id, nombre, primera } = s
    const item = document.createElement('article')
    item.dataset.id = id
    const categoria = s.origen.startsWith('campana/') ? 'Campaña' : 'Taller'
    const fecha = new Date(s.fecha)
    const piezas = s.armado.piezas.length
    item.innerHTML = '<div class="solucion-datos">' + (desafio ? '' : '<p>' + categoria + ' · ' + html(s.desafio) + '</p>') +
      '<h3>' + html(nombre) + '</h3><p>' + piezas + (piezas === 1 ? ' pieza' : ' piezas') + ' · ' +
      '<time datetime="' + fecha.toISOString() + '">' + fechaCorta(fecha) + '</time></p></div>'
    const acciones = document.createElement('div'), extras = document.createElement('div')
    if (primera) {
      const marca = document.createElement('small')
      marca.textContent = primera === 'original' ? 'Primera victoria' : 'Victoria recuperada'
      item.querySelector('.solucion-datos')!.append(marca)
    }
    acciones.className = 'solucion-acciones'; extras.className = 'solucion-gestion'; extras.hidden = true
    const revisar = boton('Revisar', () => {
      viendo = true
      abrirVisor(id, nombre).addEventListener('close', () => {
        viendo = false
        revisar.focus({ preventScroll: true })
        if (pendiente) void actualizar()
      }, { once: true })
    })
    revisar.className = 'primary solucion-revisar'
    const opciones = boton('', () => {
      if (!extras.hidden) { plegar(); return }
      const previa = lista.querySelector<HTMLButtonElement>('[aria-expanded=true]')
      previa?.click()
      opciones.setAttribute('aria-expanded','true')
      extras.hidden = false
      extras.replaceChildren(boton('Renombrar', renombrar))
      if (!primera) extras.append(boton('Borrar', confirmarBorrado))
      opciones.focus({ preventScroll: true })
    })
    opciones.className = 'icon solucion-opciones'; opciones.innerHTML = ico('mas')
    opciones.setAttribute('aria-expanded', 'false')
    opciones.setAttribute('aria-label', 'Más opciones de ' + nombre)
    opciones.title = 'Más opciones'
    acciones.append(revisar, opciones); item.append(acciones, extras)

    function plegar() {
      extras.hidden = true
      opciones.setAttribute('aria-expanded','false')
      opciones.focus({ preventScroll: true })
      // Al pasar de una fila a otra, dejar que termine de abrirse el otro menú.
      if (pendiente) queueMicrotask(actualizar)
    }
    async function guardar(nuevoNombre: string | null) {
      try {
        await editarSolucion(id, nuevoNombre)
        // editarSolucion ya avisó del cambio al confirmar la transacción.
        if (d.open && !extras.hidden) plegar()
      } catch { estado.textContent = 'No se pudo guardar el cambio. Volvé a intentar.' }
    }
    function renombrar() {
      const form = document.createElement('form'), input = document.createElement('input')
      input.value = nombre; input.maxLength = 80; input.required = true; input.setAttribute('aria-label','Nombre de la solución')
      const submit = document.createElement('button'); submit.textContent = 'Guardar'
      form.append(input, submit, boton('Cancelar', plegar))
      form.onsubmit = e => { e.preventDefault(); if (input.value.trim()) void guardar(input.value.trim()) }
      extras.replaceChildren(form); input.focus(); input.select()
    }
    function confirmarBorrado() {
      const pregunta = document.createElement('p'); pregunta.textContent = '¿Borrar «' + nombre + '»?'
      const cancelar = boton('Cancelar', plegar)
      extras.replaceChildren(pregunta, cancelar, boton('Confirmar borrado', () => void guardar(null)))
      cancelar.focus()
    }
    return item
  }
  almacen.addEventListener('cambio', solicitarActualizacion)
  solicitarActualizacion()
  return new Promise(resolve => d.addEventListener('close', () => {
    almacen.removeEventListener('cambio', solicitarActualizacion)
    resolve()
  }, { once: true }))
}
