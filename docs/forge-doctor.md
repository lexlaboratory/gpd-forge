# Forge Doctor y caja negra

El servicio expone un resumen local en `GET /doctor`. En **Sistema → Forge Doctor** se ven las lecturas, los incidentes de Windows y las últimas 25 operaciones disponibles en `GET /audit`. El historial de operaciones cubre la sesión del servicio. El botón **Exportar informe** descarga en el equipo un JSON con el resumen, las operaciones y el diagnóstico de componentes. Revísalo antes de compartirlo. El centro de reparaciones orienta la revisión y enlaza con los controles correspondientes. No modifica el hardware por su cuenta.

## Captura independiente

La tarea de usuario `GPDForge-PowerDiagnostics` ejecuta `scripts/diagnostics/watch-power-events.ps1`. Funciona aunque el servicio deje de responder. Usa una única instancia por sesión, lee las API locales, WMI y el registro de Windows y guarda cada línea antes de continuar. El intervalo objetivo es de cinco segundos. Las llamadas lentas pueden alargarlo. Con los argumentos actuales termina a las 24 horas o al cerrar sesión y vuelve a iniciarse en el siguiente inicio de sesión. Si se necesita otra ventana se puede volver a ejecutar la tarea una vez finalizada la anterior.

- Los registros originales quedan intactos. La rotación administra doce archivos de hasta 8 MiB en `out/repair-validation/power-events/ring-v1` bajo la raíz del script. Solo sustituye los archivos numerados de esa carpeta, empezando por el más antiguo. Una sesión nueva abre otro segmento para evitar concatenar datos a una línea truncada.
- El resumen de hasta 256 KiB se reemplaza de forma atómica en `%ProgramData%/GPD Forge/doctor.json`. Incluye las últimas 24 muestras y hasta 16 eventos con seis muestras previas al arranque cuando existen. Exportar los incidentes importantes antes de que roten. El registro bruto puede contener identificadores locales. No incorporarlo al repositorio.
- Los eventos 41 de Kernel-Power y 6008 de EventLog indican un apagado inesperado. Los informes 1001 de BugCheck o WER se muestran por separado. Windows puede registrar varios eventos del mismo episodio. La hora del registro puede ser posterior al apagado. Verificar siempre la hora y antigüedad de cada muestra antes de correlacionarla con un evento.
- Un estado reciente indica actividad del registrador. No garantiza que todos los sensores estén disponibles. Si falta el resumen, comprobar la tarea, el espacio libre y el acceso a ProgramData. Si la consulta del registro falla, la ausencia de eventos no descarta incidentes.

## Verificación aislada

Ejecutar `scripts/diagnostics/test-power-ring.ps1` para probar la rotación en una carpeta temporal. Para una captura aislada, usar `-OutputDirectory` con una ruta absoluta nueva bajo `out/repair-validation/power-events`. En ese modo el resumen permanece junto a la captura y no reemplaza el del equipo. No ejecutar otra instancia en paralelo.

La comprobación del 13 de diciembre recogió 115 muestras en 603 s. La mediana del intervalo fue 5,01 s y el máximo 11,76 s. No hubo huecos superiores a 15 s ni fallos de consulta de telemetría. Es una prueba de captura, no una reproducción de apagones.
