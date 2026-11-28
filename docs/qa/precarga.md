# Precarga y viajes entre desafíos

Comparación del 28 de noviembre de 2026 entre la versión de `main` en `8379e84` y la rama `codex/precarga-viajes`.

## Cambios en el juego

La carga de la mesa programaba un aviso a los 950 ms. Si la mesa terminaba primero, el juego ocultaba el aviso y esperaba la activación de Calidad. El temporizador podía vencer durante esa segunda espera y volver a mostrarlo. Ahora la preparación cancela el temporizador al terminar la mesa. Cada operación sigue ocupándose de sus propios avisos y el botón Reintentar conserva los fallos de carga.

Al terminar la animación de portada se anticipan los recursos del próximo desafío. El selector aprovecha el reposo y el foco o puntero sobre una ficha para preparar modelos, inventario y previsualizaciones. Cada viaje aprovecha las descargas en curso, descarta el trabajo obsoleto y espera un primer dibujo del destino fuera de pantalla. En Calidad, las mallas nuevas se dibujan en grupos en cuadros sucesivos con las mismas pasadas de iluminación y contacto que usa el juego. La cámara arranca una vez que la GPU termina el último cuadro de preparación. Las dos mesas mantienen grupos de dibujo separados para conservar los programas al retirar la mesa de origen.

Las 129 miniaturas WebP pesan 343.538 bytes entre los tres perfiles. Rampa, Canal y el resto de las herramientas reutilizan los modelos de previsualización que se prepararon para la edición. Los cables fijos de campaña usan recorridos precalculados. Una prueba los compara con el trazado físico original y el Taller recalcula los tramos afectados cuando cambia un obstáculo.

En una grabación de Edge con Calidad Alta y tema oscuro, al volver de La curva a La recta se veía el destino durante un cuadro antes de arrancar la cámara. A los 1,367 s se ve la taza, a los 1,400 s aparece la mesa de La recta a oscuras y a los 1,433 s vuelve la taza. Three.js r187 reutilizaba la imagen de la precarga cuando el primer dibujo visible caía en el mismo cuadro de animación. Calidad ahora actualiza el color, la geometría y la oclusión de contacto para cada dibujo. La prueba de GPU de `qa/e2e/visuales.spec.ts` fija el reloj de animación, prepara un destino fuera de pantalla y lee el primer píxel visible de la vista de salida en ambos sentidos.

Al reutilizar el primer dominó de una fila, los clones podían heredar una rotación de 180° alrededor de los ejes X y Z. Esto reflejaba las flechas al trazar por arriba de la taza de La curva. Ahora cada previa recibe la posición y la orientación completas con la misma función que coloca la pieza definitiva. Una prueba de navegador recorre ambos lados de la taza, compara la matriz que dibujó Three.js con cada ficha del editor y verifica el resultado al soltar el mouse.

En el Taller, el formulario de creación espera al editor antes de guardar. La prueba de regresión demora la descarga de ese módulo y pulsa «Crear mesa» mientras sigue pendiente.

## Recorrido medido

En Windows, Edge 158.0.4370.45 abrió dos compilaciones de producción servidas por HTTP local. Se usaron la misma RTX 5070 Ti, una ventana de 1366 × 768, movimiento completo y los mismos desafíos desbloqueados. En Calidad se usó el perfil Alta con una comprobación real del equipo guardada antes de medir. El tiempo de esa comprobación inicial queda fuera de los resultados.

En cada versión se hicieron tres pares de recorridos por modo. El primero de cada par abrió un contexto de navegador nuevo, con caché HTTP fría. El segundo recargó la página en ese mismo contexto y repitió todo el recorrido. La recarga conservó la caché HTTP y volvió a crear las escenas y el estado del juego. El protocolo de Chromium registró el origen de cada GLB.

Desde la portada se abrió Desafíos y se visitaron Vuelta, Mate y nuevamente Vuelta. Al entrar a jugar en Vuelta se eligieron Rampa y Canal, se movió el puntero y se volvió a elegir Rampa. Se midieron los intervalos entre callbacks de `requestAnimationFrame` y los tiempos de interacción con Playwright. En el evento de clic de cada ficha se empezó a observar la orientación y el tamaño del encuadre cada cinco cuadros. Dos cambios consecutivos marcaron el movimiento. La llegada exigió 160 ms de quietud y la orientación del desafío solicitado. Así se distingue la animación del cambio interno de coordenadas al preparar la escena. Las medidas de latencia incluyen la automatización de la interacción.

El Taller se midió por separado. Primero se creó una mesa en un contexto nuevo. Se abrió el catálogo, se seleccionó cada uno de sus 45 tipos, se llevó el puntero al tablero y se comprobó que el juego generara una previsualización del tipo esperado. Se repitió la vuelta al catálogo en la misma mesa. Después se recargó la página en ese contexto y se hicieron las dos pasadas en una mesa nueva, con la caché HTTP caliente y los objetos de la escena recién creados. La estabilidad física al soltar una pieza pertenece a la suite funcional.

## Resultados

En la versión anterior, el cartel seguía visible en la portada en **3 de 3** entradas con Calidad y caché fría. En caliente quedó oculto en las tres. En la rama quedó oculto al terminar la preparación en **12 de 12** entradas. La regresión de navegador también cubre una consulta al adaptador gráfico que tarda más que el temporizador y termina sin adaptador disponible.

Cada celda compara antes → después, en milisegundos. Se informa la mediana de tres recorridos por condición. Para la primera columna numérica se tomó el intervalo más largo observado entre los tres viajes de cada recorrido. Para la segunda se tomó el más largo de toda la selección de Mate, incluida la preparación. La espera se mide desde que Playwright empieza a seleccionar la ficha hasta el primer movimiento detectado.

| Perfil y caché | Peor cuadro durante los viajes | Peor cuadro al seleccionar Mate | Espera hasta el movimiento hacia Mate | Entrada a edición de Vuelta |
|---|---:|---:|---:|---:|
| Default fría | 7,3 → 7,3 | 730,0 → 7,2 | 788,5 → 101,0 | 440,4 → 443,7 |
| Default caliente | 7,2 → 7,2 | 722,9 → 7,2 | 780,5 → 100,5 | 433,3 → 427,9 |
| Calidad Alta fría | 278,3 → 20,8 | 792,5 → 132,0 | 850,5 → 993,3 | 436,2 → 545,3 |
| Calidad Alta caliente | 243,3 → 21,0 | 778,5 → 125,1 | 1.100,9 → 973,8 | 424,9 → 525,4 |

Los 36 viajes llegaron al encuadre solicitado en ambas versiones. El peor intervalo individual durante el movimiento pasó de **285,1 a 27,9 ms**. En Calidad la preparación inicial de Vuelta todavía registró un intervalo de hasta 326,6 ms antes del movimiento. El recorrido completo en frío pasó de 6,70 a 7,63 s y en caliente de 6,68 a 7,37 s. En Default pasó de 5,25 a 4,72 s y de 5,26 a 4,67 s, respectivamente. Son mediciones de esta GPU en un servidor local.

### Primer uso de piezas

Las latencias de Vuelta incluyen pulsar el botón de la pieza y llevar el puntero al tablero. La última columna muestra el mayor intervalo alrededor de la selección de Rampa y del movimiento inmediato del puntero.

| Perfil y caché | Primera Rampa | Primer Canal | Peor cuadro al usar Rampa |
|---|---:|---:|---:|
| Default fría | 53,6 → 58,6 | 36,2 → 33,0 | 14,0 → 7,2 |
| Default caliente | 38,5 → 49,1 | 38,0 → 38,0 | 13,9 → 7,3 |
| Calidad Alta fría | 43,3 → 54,0 | 37,7 → 43,7 | 76,5 → 13,9 |
| Calidad Alta caliente | 30,3 → 44,3 | 36,0 → 39,3 | 76,4 → 7,1 |

En el barrido del Taller, cada tiempo de selección incluye abrir el catálogo, elegir el tipo y generar su previsualización. El percentil 95 se calcula sobre las primeras selecciones de los 45 tipos del mismo perfil.

| Perfil y caché | Mediana del primer uso | Percentil 95 | Primer uso más lento | Peor cuadro |
|---|---:|---:|---:|---:|
| Default fría | 48,6 → 49,5 | 62,6 → 57,5 | 148,7 → 60,0 | 90,4 → 7,2 |
| Default caliente | 48,5 → 48,6 | 54,1 → 58,9 | 68,4 → 68,5 | 13,9 → 7,3 |
| Calidad Alta fría | 55,0 → 54,0 | 149,8 → 74,8 | 218,0 → 88,6 | 76,4 → 41,8 |
| Calidad Alta caliente | 54,7 → 48,2 | 154,0 → 63,3 | 251,8 → 69,7 | 76,5 → 27,8 |

La Placa impulsora fue el único tipo de la rama cuyo primer uso superó un intervalo de 33 ms entre cuadros en este barrido. Ocurrió en Calidad con caché fría. Se generó la previsualización del tipo esperado para las 45 herramientas en las cuatro condiciones. En el Taller se solicitaron 61 GLB en ambas versiones. En campaña la precarga adelantó cuatro modelos y el total pasó de 23 a 27. En frío todos se descargaron y en caliente todos salieron de caché. Los datos por cuadro y las peticiones están en los [viajes originales](../../.qa-local/precarga/antes/robusto.json), el [barrido del Taller original](../../.qa-local/precarga/antes/catalogo-pareado.json) y los [resultados de la rama](../../.qa-local/precarga/despues/calidad-experimento-2/final-pareado.json).

## Reproducción

Usar la versión de Node de `.node-version` y compilar cada revisión en un directorio independiente con base `/Tuki/`. Ejecutar ambos recorridos en serie con la misma GPU y la misma versión del medidor. Las rutas del ejemplo apuntan a las copias de los builds de esta comparación.

```powershell
node qa/render/precarga.mjs --dist=.qa-local/precarga/antes/build-verificado/dist --mode=both --runs=3 --calibrate --calibration-output=.qa-local/precarga/antes/approval.json --revision=8379e84 --output=.qa-local/precarga/antes/robusto.json
node qa/render/precarga.mjs --dist=.qa-local/precarga/antes/build-verificado/dist --mode=both --runs=0 --catalog-sweep --approval=.qa-local/precarga/antes/approval.json --revision=8379e84 --output=.qa-local/precarga/antes/catalogo-pareado.json
node qa/render/precarga.mjs --dist=.qa-local/precarga/despues/calidad-experimento-2/dist --mode=both --runs=3 --catalog-sweep --approval=.qa-local/precarga/antes/approval.json --revision=codex/precarga-viajes+working-tree-final --output=.qa-local/precarga/despues/calidad-experimento-2/final-pareado.json
```

Las huellas SHA-256 del contenido servido son `16a808e7275c01f8f5492167d25418ddda0b2b58f087d8b2734632c61900ca86` para la base y `13ac674b7f614114e56a40e62d3dc0bb1ff208c9af290a1cbd85a364d9d0eb7a` para la rama. Para regenerar las miniaturas después de cambiar la apariencia de una pieza, ejecutar `node art/bake_miniaturas.mjs` con el render de Calidad compilado. Para regenerar los recorridos después de cambiar las conexiones fijas de un desafío, ejecutar `node art/bake_tendidos.mjs`.
