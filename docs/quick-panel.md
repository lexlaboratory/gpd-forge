# Juego y panel rápido

El cliente de escritorio incorpora el panel en la bandeja de Windows. Con la aplicación abierta, mantén **Vista + Menú** (Back + Start) en un mismo mando XInput durante medio segundo. Suelta para poder repetir. También puedes elegir **Panel rápido** en la bandeja. El acceso anterior por tecla asignada en WinControls sigue disponible.

El panel se abre encima de otras ventanas en el monitor del cursor. Usa la cruceta o el stick izquierdo para desplazarte, A para elegir y B para cerrar. El atajo lee el mando sin bloquear sus pulsaciones dentro del juego. Si el juego también responde, abre el panel desde la bandeja. Se recomienda el modo de juego en ventana sin bordes. Queda por comprobar el comportamiento con pantalla completa exclusiva, mandos físicos y varias pantallas en F8.

En **Juegos** elige un título detectado. Guarda el perfil para más tarde o selecciona **Aplicar ahora** para solicitar los valores del editor, incluidos los cambios sin guardar. El modo se solicita primero y sustituye el TDP manual anterior. Los demás ajustes se envían por sus rutas normales. Un fallo detiene la secuencia y conserva los cambios aceptados, que se enumeran en pantalla. El controlador de gráficos puede tardar en confirmar. Comprueba el TDP en Potencia y el ventilador en su página. Los ajustes manuales siguen vigentes al cerrar el juego hasta el siguiente cambio. Las excepciones antiguas de Chill, Anti-Lag y suspensión de procesos se conservan sin ejecutarse.

Las carátulas predeterminadas se dibujan localmente. Puedes elegir un JPG, PNG o WebP de hasta 6 MB. Se conserva una miniatura JPEG de 192 × 240 en el almacenamiento local del cliente. No se envía a la red y puede retirarse en el editor.

## Diagnóstico y compatibilidad

En **Hardware**, las lecturas de gatillos incluyen el máximo. **Probar botones y sticks** pausa durante 30 segundos la navegación por mando de esa ventana. Se muestran botones y ejes X/Y de ambos sticks con el mapeo estándar. El atajo nativo de Vista + Menú permanece disponible.

La implementación actual obtiene los tiempos de fotograma y el 1 % bajo de PresentMon a través de /frames. El valor en milisegundos es la media de los tiempos recibidos. No se genera una lectura sin datos. Se conserva esta vía para evitar múltiples fuentes de FPS. El panel no se integra con RTSS. Antes de ofrecer un adaptador alternativo habría que validar la fuente, la selección del proceso y la equivalencia de métricas en F8.

El lector de mando solo interpreta botones, ejes y gatillos. No existe una lectura de giroscopio en esta conexión. Para habilitarla haría falta identificar el dispositivo y su interfaz, validar unidades y orientación y comparar datos con el equipo inmóvil y con movimiento controlado. No se infieren rotaciones a partir de los sticks.
