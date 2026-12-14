# Movimiento de la GPD WIN 4

El panel visualiza la orientación relativa del equipo. No remapea entradas del mando ni cambia las preferencias de Windows.

## Referencia

Se interpretan los ejes del sensor en horizontal, con X hacia el borde derecho, Y hacia el borde superior y Z hacia el usuario. El giro alrededor de X inclina la pantalla, Y la gira hacia los lados y Z la gira en su plano. El montaje físico del sensor puede cambiar los signos. X e Y se pueden invertir en la interfaz.

El puente de Tauri entrega velocidad angular en grados por segundo, aceleración en g y la hora Unix en milisegundos. Se integra la velocidad con el intervalo entre lecturas, se resta el sesgo de reposo y se aplica un filtro exponencial. La sensibilidad de 65 % equivale a ganancia unitaria. El giro se limita para mantener visible el equipo. **Centrar** restaura la pose inicial. No hay referencia absoluta al norte y puede acumularse deriva.

**Calibrar** necesita al menos dos segundos y veinte muestras quietas. Se rechaza si la velocidad supera 3 °/s o el vector de aceleración cambia más de 0,07 g. **Guardar** persiste el sesgo, la activación, la sensibilidad, el suavizado y la inversión de ejes en el almacenamiento local de ese perfil de energía.

## Renderizado y pruebas

La vista en reposo usa `win4.webp`, generada desde `createConsole` con `draw(1650,750,0,0,0)` a escala 1 y `canvas.toDataURL('image/webp',.95)` inmediatamente después de dibujar. Se carga Three.js localmente al primer giro. Si WebGL 2 no está disponible, se conserva la previsualización con perspectiva CSS. Se puede arrastrar o usar las flechas cuando la señal está ausente o la vista automática está desactivada.

La suite `tests/e2e/motion.spec.ts` usa Chromium y muestras simuladas. Comprueba control manual, centrado, guardado, desactivación del sondeo, sesgo en reposo, rechazo del movimiento, muestras caducadas y movimiento reducido. Para verificar los signos reales en el equipo físico hay que moverlo alrededor de cada eje por separado y comprobar el modelo tras centrarlo.
