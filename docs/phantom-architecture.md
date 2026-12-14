# GPD Forge · Navegación de la ventana principal

Inicio, Juegos y Movimiento abren las vistas de uso frecuente. Ajustes despliega los destinos secundarios debajo de la cabecera. El contador de alertas queda visible incluso al cerrar el menú. En cada vista secundaria se puede pasar a otra del mismo grupo sin abrirlo de nuevo.

| Grupo | Destinos |
| --- | --- |
| Rendimiento | Potencia, Ventilador, Pantalla |
| Biblioteca | Perfiles, Sesiones |
| Diagnóstico | Monitor, Alertas |
| Equipo | Sistema, Hardware, Preferencias |

Se conservan los identificadores de ruta y los enlaces por hash. Preferencias conserva #settings. Movimiento usa #motion y recibe el perfil efectivo. Escape o B cierran el menú y devuelven el foco a Ajustes. LB y RB mantienen el orden previo con Movimiento entre Sesiones y Sistema. Ctrl+K permite usar los comandos de navegación. El tema inicial es oscuro y se respeta la preferencia guardada.

## Revisión del 13 de diciembre de 2026

Chromium con Playwright, interfaz en español, Vite local y servicio simulado aislado. Evidencia local en `artifacts/architecture/`. Los archivos se identifican por ancho, tema y vista. La L indica texto grande.

- Se capturaron Juegos y las diez vistas secundarias en claro y oscuro a 320 × 460, 360 × 460, 768 × 1024 y 1120 × 740. Se repitió a 360 × 460 con texto grande. Incluye menú, paleta, editor de juego, detalle de sesión y cuatro pasos de bienvenida. Se revisaron composiciones completas en los mosaicos dark0, mobile0, tablet0 y wizard0 y capturas individuales seleccionadas.
- Se comprobó la navegación entre vistas relacionadas, Atrás, el foco al cerrar Ajustes y la desconexión y reconexión del servicio en Ventilador. Se acortó el ejemplo de la paleta, se corrigieron las palabras partidas en Juegos, se amplió el motivo de reactivación en Sistema y se distribuyeron las capacidades de Hardware en columnas.
- Menú, Potencia y Preferencias tuvieron capturas adicionales a 399, 400, 559, 560, 719, 720, 899, 900, 959, 960 y 1440 px. Durante una recarga de desarrollo se interrumpió una prueba a 559 px. La repetición en ambos temas pasó. Ver check320.json y check559q.json.
- Esta pasada no cubre Inicio, Movimiento, bandeja, superposición, aviso de cambio de entrada, ventanas nativas, un mando físico ni todas las combinaciones de datos y errores. Las capturas no equivalen a una revisión manual individual de cada estado. No se efectuaron cambios de hardware.

## Inicio y ventanas auxiliares

- El contador del paquete abre la gráfica de las muestras disponibles de los últimos 60 segundos en Inicio. Usa las flechas para recorrer las lecturas. La media de la bandeja se calcula por separado mientras permanece abierta.
- El límite de potencia conserva pasos de 1 W. Los perfiles, el TDP y la protección térmica quedan encima de los controles plegables de ventilador, GPU, FPS y alimentación.
- Movimiento permite centrar y calibrar el modelo relativo con ajustes por perfil. Ver [referencia de los ejes](../ui/src/motion/README.md).
- El aviso sugiere Gaming (Turbo) o Gaming de batería (Juego eco) al detectar el mando y Equilibrado al volver al ratón. El cambio requiere pulsar Aplicar y confirmar nuevamente las condiciones con el servicio. La identificación usa la disposición USB interna del G1618-04. La desaparición del mando por avería del puerto puede confundirse con la posición ratón.
- [Gestos y funcionamiento de la bandeja](quick-panel.md).

La segunda revisión en Chromium cubrió Inicio entre 320 y 1920 px, las 13 rutas a 360, 768 y 1280 px, los dos temas y la gráfica expandida a 1120 px. El panel de juego se inspeccionó también al final del desplazamiento. Las capturas locales están en artifacts/v2-final, v2-quick, v2-motion y v2aux. Las capturas automatizadas de Windows están junto a visual.spec.ts. La revisión no abarca todas las combinaciones de fallos de sensores, idiomas de Windows, monitores y dispositivos externos.
