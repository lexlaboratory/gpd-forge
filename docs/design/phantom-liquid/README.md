# GPD Forge · Phantom Liquid

Revisión del 13 de diciembre de 2026 sobre f728597. El panel de 480 × 620 abre en control manual. «Por energía» permite elegir un perfil por fuente y se activa por separado. Solo actúa al cambiar la alimentación. El guardián térmico sigue teniendo prioridad.

[Control manual](panel.png) · [Más](menu.png) · [Oscuro](dark.png) · [Sin servicio](offline.png) · [Primera ejecución](wizard.png) · [Panel rápido](overlay.png)

Estas imágenes usan lecturas simuladas. La evidencia local del equipo está en artifacts/native-panel.png, artifacts/live-panel.png y artifacts/live-overlay.png.

## Pruebas y alcance

- Playwright recorrió las 12 rutas, los menús, la paleta, los perfiles avanzados, el editor de juego, el detalle de sesión y el panel rápido. Se capturaron los temas claro y oscuro en 320×640, 360×460, 390×844, 480×620, 720×600, 768×1024, 1280×800 y 1920×1080. Se añadió texto grande a 360, 480 y 768 en claro y se midieron tres rutas en 18 anchos de transición. Los 396 controles de geometría y errores terminaron sin incidencias. Las hojas de contacto y los originales están en artifacts/liquid-review. Se inspeccionaron visualmente las rutas en equipo y por muestreo de tamaños y estados.
- Para repetir la revisión, ejecutar el simulador tools/mock-daemon/server.mjs con PORT=8798, Vite con VITE_FORGE_API=http://127.0.0.1:8798 en 127.0.0.1:5196 y node scripts/qa-liquid.mjs. El script restringe las conexiones a esos dos puertos.
- Compilación web y Tauri Release, comprobación de tipos, lint térmico, auditorías npm y NuGet, 1.824 pruebas .NET con 80,28 % de líneas del servicio, 84 de Playwright y 18 de MCP. Registros locales en artifacts/publish.log, round4.log y nativefinal.err. El movimiento reducido paró las animaciones en la muestra. Los 60 fps medidos en Chromium simulado no certifican el rendimiento de WebView2.
- Se inspeccionaron la bienvenida y el panel principal nativos con el servicio instalado. Falta la matriz completa de estados secundarios, diálogos y combinaciones de escala en WebView2, el mando físico, el cambio de cable y la suite histórica completa con sus referencias visuales. Algunos diagnósticos y comandos conservan el inglés.
