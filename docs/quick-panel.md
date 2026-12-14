# Juego y panel rápido

## Protección en Control manual

El interruptor bajo la temperatura activa los avisos y la reducción térmica del TDP con una sola solicitud a /guardian. Conserva los umbrales actuales. Con la reducción activada, el interruptor pide confirmación antes de cambiar a **Solo avisos**. Para desactivar también las alertas se usan los ajustes del guardián. La reducción por temperatura funciona con perfiles manuales.

La etiqueta indica el estado leído del servicio. Si interviene el guardián, los vatios mostrados corresponden al límite STAPM confirmado cuando el guardián es el propietario de la escritura. **Sin verificar** indica que no hay confirmación suficiente. **Sin sensor** indica que falta la temperatura. Los umbrales se refieren a la CPU.

## Menú de bandeja de Windows

Pasa el cursor sobre el icono para ver el perfil, la temperatura, el límite de TDP, el consumo y las revoluciones del ventilador. Si el icono está oculto, abre primero la flecha de la bandeja de Windows. Mientras el cliente esté en ejecución, el icono sigue leyendo datos aunque cierres la ventana principal.

Desde el engranaje del menú, abre **Preferencias → Apariencia → Icono inteligente**. Puedes desactivar el resumen y las animaciones por separado.

- **Contextual** muestra a Nilo en el escritorio, la temperatura al jugar o si está alta y el anillo durante tres segundos al cambiar el TDP verificado. La intervención del guardián tiene prioridad. Este ajuste sólo cambia la representación visual.
- **Nilo** cambia de expresión y color según la actividad y el estado térmico.
- **Pulso** muestra temperatura de CPU, consumo, TDP, FPS o batería. Elige una cifra fija o alterna cada cinco segundos. La línea inferior indica el estado térmico.
- **Núcleo** representa el límite de TDP verificado sobre una escala de 40 W. El anillo toma el color del perfil salvo avisos de temperatura o protección.

El gris y los guiones señalan lecturas no disponibles. El TDP y el consumo son valores distintos.

Haz un clic izquierdo o derecho sobre el icono del cliente de escritorio. Windows usa el intervalo configurado para distinguir un clic izquierdo de dos. **Potencia** muestra el consumo del paquete con una décima de vatio. Tócala para alternar con la media desde que abriste el menú, hasta 60 segundos. **TDP** muestra el límite leído. El menú permite ajustar el TDP un vatio por pulsación o seleccionar Eco, Juego eco, Equilibrado o Turbo. La temperatura y las RPM se actualizan al abrir el menú. Mientras está oculto deja de solicitar datos. Los accesos rápidos se bloquean al intervenir el guardián, perder comunicación o quedar obsoleta la lectura. Los pasos de TDP requieren una lectura verificada. El límite real también depende del servicio.

Escape y un clic fuera ocultan el menú. Para mostrar la ventana principal, selecciona **Abrir consola** o haz doble clic izquierdo sobre el icono. **Salir** cierra el cliente y deja activo el servicio. Si Windows no permite crear la ventana de bandeja, se intenta mostrar el menú nativo. La bandeja opcional del notificador de PowerShell es independiente y conserva su menú clásico.

## Mando

El cliente de escritorio incorpora el panel en la bandeja de Windows. Con la aplicación abierta, mantén **Vista + Menú** (Back + Start) en un mismo mando XInput durante medio segundo. Suelta para poder repetir. También puedes elegir **Panel rápido** en la bandeja. El acceso anterior por tecla asignada en WinControls sigue disponible.

El panel se abre encima de otras ventanas en el monitor del cursor. Usa la cruceta o el stick izquierdo para desplazarte, A para elegir y B para cerrar. El atajo lee el mando sin bloquear sus pulsaciones dentro del juego. Si el juego también responde, abre el panel desde la bandeja. Se recomienda el modo de juego en ventana sin bordes. Queda por comprobar el comportamiento con pantalla completa exclusiva, mandos físicos y varias pantallas en F8.

En **Juegos** elige un título detectado. Guarda el perfil para más tarde o selecciona **Aplicar ahora** para solicitar los valores del editor, incluidos los cambios sin guardar. El modo se solicita primero y sustituye el TDP manual anterior. Los demás ajustes se envían por sus rutas normales. Un fallo detiene la secuencia y conserva los cambios aceptados, que se enumeran en pantalla. El controlador de gráficos puede tardar en confirmar. Comprueba el TDP en Potencia y el ventilador en su página. Los ajustes manuales siguen vigentes al cerrar el juego hasta el siguiente cambio. Las excepciones antiguas de Chill, Anti-Lag y suspensión de procesos se conservan sin ejecutarse.

Las carátulas predeterminadas se dibujan localmente. Puedes elegir un JPG, PNG o WebP de hasta 6 MB. Se conserva una miniatura JPEG de 192 × 240 en el almacenamiento local del cliente. No se envía a la red y puede retirarse en el editor.

## Diagnóstico y compatibilidad

En **Hardware**, las lecturas de gatillos incluyen el máximo. **Probar botones y sticks** pausa durante 30 segundos la navegación por mando de esa ventana. Se muestran botones y ejes X/Y de ambos sticks con el mapeo estándar. El atajo nativo de Vista + Menú permanece disponible.

La implementación actual obtiene los tiempos de fotograma y el 1 % bajo de PresentMon a través de /frames. El valor en milisegundos es la media de los tiempos recibidos. No se genera una lectura sin datos. Se conserva esta vía para evitar múltiples fuentes de FPS. El panel no se integra con RTSS. Antes de ofrecer un adaptador alternativo habría que validar la fuente, la selección del proceso y la equivalencia de métricas en F8.

El lector de mando solo interpreta botones, ejes y gatillos. No existe una lectura de giroscopio en esta conexión. Para habilitarla haría falta identificar el dispositivo y su interfaz, validar unidades y orientación y comparar datos con el equipo inmóvil y con movimiento controlado. No se infieren rotaciones a partir de los sticks.
