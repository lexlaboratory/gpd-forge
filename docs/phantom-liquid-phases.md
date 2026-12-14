# GPD Forge · Phantom Liquid

Alcance del rediseño acordado el 13 de diciembre de 2026. El diagnóstico inicial de siete fases conserva su propia numeración.

| Fase | Entrega | Validación que queda |
| --- | --- | --- |
| F0 | Recuperación de la base y respaldo | Comprobar la restauración antes del lanzamiento |
| F1 | Prioridad manual y cambio voluntario por alimentación | Ciclo físico de batería y red y persistencia del ajuste tras reiniciar |
| F2 | Ventana compacta, tema claro y oscuro | Escalado real y rutas secundarias en WebView2 |
| F3 | Iconos Liquid Glass y movimiento reducido | Rendimiento en el dispositivo |
| F4 | [Sensores aislados, detección de bloqueos y recuperación](service-recovery.md) | Reinicio del servicio, lectura GPU optativa y suspensión e hibernación |
| F5 | TDP, GPU, refrigeración, alimentación y presets editables | Calibración de los perfiles, validación del guardián en condiciones supervisadas y comprobación del dock |
| F6 | [Panel rápido, biblioteca, perfiles manuales y diagnóstico de mando](quick-panel.md) | Foco en juego, atajo Vista + Menú, mando físico y varios monitores |
| F7 | [Forge Doctor y registro circular](forge-doctor.md) | Continuidad tras iniciar sesión y lectura desde el servicio actualizado |
| F8 | Auditoría integral y comparativa | Sesión de pruebas con el usuario |
| F9 | Distribución e instalación definitiva | Tras superar F8 |

## Entrada a F8

La candidata se compila por separado de la versión instalada. Confirmar la revisión de cada binario antes de medir. Conservar los respaldos y la evidencia local. No cargar dos controladores de potencia simultáneos. Registrar cualquier diferencia entre lo solicitado, lo observado y lo confirmado. No inducir una emergencia térmica para probar el guardián.

1. Revisar los cambios y repetir la suite completa, seguridad y cobertura. Examinar errores, estados vacíos y diálogos en los temas y escalas soportados.
2. Probar arranque, reanudación y recuperación. Confirmar que el registro siga avanzando y que siga disponible el estado anterior si falla la actualización.
3. Revisar alimentación, autonomía, curvas, temperatura y detección de controladores externos. Verificar que un indicio de USB-C no se presente como potencia negociada.
4. Validar mando, panel rápido y perfiles manuales dentro de un juego. Comparar con Motion Assistant en sesiones separadas con la misma carga, batería, resolución y límites de potencia. Registrar CPU, memoria, consumo, FPS y tiempos de fotograma.
5. Reservar 24 horas para la estabilidad, comprobar huecos del registrador y cerrar defectos críticos antes de F9.
