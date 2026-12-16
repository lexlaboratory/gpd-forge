# Manual operativo maestro · GPD Forge
Propuesta del 13 de diciembre de 2026. Complementa F0–F6 del [plan de pruebas](2026-12-13-gpd-forge.md). La auditoría produce evidencia para decidir el desarrollo. La implementación empieza con alcance confirmado.

## A · Ingeniería

1. Reconstruir primero el contexto desde el código instalado, las decisiones previas y las incidencias. Separar hechos, hipótesis y preguntas. Registrar qué debe conservarse.
2. Entrevistar por rondas. Preguntar juntas las decisiones independientes sobre usuario, tarea, dolor, restricciones y éxito. Recomendar una opción por decisión y esperar las respuestas antes de derivar las siguientes. Resolver las preguntas técnicas investigando el proyecto.
3. Escribir una especificación breve con escenarios, límites, alternativa descartada, contratos, riesgos, métricas y reversión. Dividir por comportamientos completos. Cada tarea tiene responsable, dependencias, archivos propios y prueba observable.
4. Reproducir el fallo y aislar la causa con una hipótesis por experimento. En TDD comprobar primero que una prueba pública falla por la razón prevista, aplicar el cambio mínimo, verla pasar y refactorizar en verde. Repetir por conducta. Evitar abstracciones especulativas y cambios ajenos.
5. Revisión independiente en dos pasadas, primero requisitos y después corrección, concurrencia, seguridad y mantenimiento. El autor reproduce cada objeción y verifica su corrección. Cierre con build, tipos, lint, pruebas, cobertura de líneas ≥80 % por componente y seguridad. Reportar huecos. Ninguna simulación certifica el hardware.

## B · Interfaz

- Establecer una dirección visual específica. En Forge priorizar lectura rápida de estado, origen del cambio y acción principal. Separar pedido, aplicado, verificado y obsoleto. Un sensor ausente muestra «Sin lectura».
- Definir tipografía por función, cifras tabulares, unidades estables, color semántico, espaciado y densidad mediante variables compartidas. Usar alineación y proximidad para agrupar. Conservar convenciones útiles del producto.
- Evitar como plantilla automática gradientes morados, fondos luminosos, vidrio, tarjetas iguales anidadas, etiquetas redondeadas para todo, iconos decorativos repetidos, títulos gigantes y entradas escalonadas sin propósito.
- HTML semántico, nombres accesibles, foco visible y restaurado, contraste medido, teclado, táctil y mando cuando aplique. Acompañar el color con texto o forma. Diseñar carga, vacío, error, desconexión, recuperación y datos parciales.
- React con componentes compuestos y variantes explícitas. Separar adquisición de datos de presentación, mantener estado local cuando proceda y evitar efectos redundantes. Paralelizar lecturas independientes y medir renders y tamaño antes de optimizar. Forge usa Vite y React 18. Aplicar solo recomendaciones compatibles.
- Dos revisiones distintas, crítica de utilidad y jerarquía, y auditoría de accesibilidad, rendimiento y adaptación. Inspeccionar render real de todas las vistas con la matriz F4, guardar capturas y repetir tras corregir.

## C · Movimiento web

| Caso | Regla |
|---|---|
| Entrada o salida | ease-out · cubic-bezier(0.23, 1, 0.32, 1) |
| Desplazamiento visible o transformación | ease-in-out · cubic-bezier(0.77, 0, 0.175, 1) |
| Panel deslizante tipo iOS | cubic-bezier(0.32, 0.72, 0, 1) |
| Hover o cambio de color | ease |
| Velocidad constante | linear |

Evitar ease-in en controles. Pulsación 100–160 ms, tooltip o popover pequeño 125–200 ms, menú 150–250 ms. Regla general inferior a 300 ms. Diálogos y paneles 200–500 ms. Las hojas y avisos temporales admiten excepciones. Una curva temporal sirve para estados discretos. Usar spring para inercia, arrastre o inversión de gesto con velocidad continua. Evitar rebote gratuito.

No animar acciones de teclado, operaciones repetidas cientos de veces al día ni cambios sin función. En Forge mantener instantáneas las alertas críticas y las lecturas en vivo. Respetar prefers-reduced-motion y conservar el significado sin desplazamiento.

Preferir transiciones CSS explícitas de transform y opacity. Evitar transition: all. Verificar composición y fotogramas en el dispositivo bajo carga, con objetivo de 60 fps y presupuesto aproximado de 16,7 ms por cuadro. No asumir aceleración por GPU. Abrir, invertir al 50 %, volver a activar y comprobar continuidad, foco y respuesta inmediata, incluso con movimiento reducido.

## Orquestación propuesta

KRÓNOS mantiene la especificación, los contratos y la integración. Máximo tres agentes auxiliares. Cada encargo lleva alcance, archivos exclusivos, restricciones, prueba y evidencia. Los revisores no aprueban su propio cambio. Reasignar un puesto a un revisor nuevo al cerrar implementación. Solo el coordinador dirige cambios de controlador o pruebas físicas autorizadas.

| Fase | Reparto | Entrega |
|---|---|---|
| 1. Encuadre | Coordinador y Sol medio para inventario F0 | Alcance, línea base y decisiones abiertas |
| 2. Diagnóstico | Astra alto para resiliencia F1, Sol alto para contratos F2, Terra alto para revisión visual F4 | Casos reproducibles y cobertura real |
| 3. Validación | Coordinador en F3 y F5, Sol para métricas, Astra para revisar comparabilidad | Resultados por escenario y límites |
| 4. Decisión | Coordinador consolida F6 y Astra cuestiona prioridades | Backlog, riesgos y primer corte para aprobación |
| 5. Implementación aprobada | Sol implementa por conducta, Terra valida UI y Astra revisa arquitectura | Cambio acotado con prueba y reversión |
| 6. Cierre | Revisión independiente y verificación del coordinador | Evidencia, incidencias abiertas y decisión de entrega |

Modelos propuestos para auxiliares: GPT-6.3 Astra para razonamiento complejo, GPT-6.2 Sol para código y pruebas, GPT-6.1 Terra para interacción visual. Usar menos puestos cuando haya dependencias o trabajo pequeño.

## Fuentes consultadas
- [Catálogo de Emil](https://aiforui.dev/skills)
- [emilkowalski · README.md](https://raw.githubusercontent.com/emilkowalski/skills/main/README.md)
- [emilkowalski · skills/emil-design-eng/SKILL.md](https://raw.githubusercontent.com/emilkowalski/skills/main/skills/emil-design-eng/SKILL.md)
- [emilkowalski · skills/animate/SKILL.md](https://raw.githubusercontent.com/emilkowalski/skills/main/skills/animate/SKILL.md)
- [emilkowalski · skills/interrupt-ui/SKILL.md](https://raw.githubusercontent.com/emilkowalski/skills/main/skills/interrupt-ui/SKILL.md)
- [delphi-ai · README.md](https://raw.githubusercontent.com/delphi-ai/animate-skill/main/README.md)
- [delphi-ai · SKILL.md](https://raw.githubusercontent.com/delphi-ai/animate-skill/main/SKILL.md)
- [obra · README.md](https://raw.githubusercontent.com/obra/superpowers/main/README.md)
- [obra · skills/test-driven-development/SKILL.md](https://raw.githubusercontent.com/obra/superpowers/main/skills/test-driven-development/SKILL.md)
- [obra · skills/systematic-debugging/SKILL.md](https://raw.githubusercontent.com/obra/superpowers/main/skills/systematic-debugging/SKILL.md)
- [multica-ai · README.md](https://raw.githubusercontent.com/multica-ai/andrej-karpathy-skills/main/README.md)
- [multica-ai · CLAUDE.md](https://raw.githubusercontent.com/multica-ai/andrej-karpathy-skills/main/CLAUDE.md)
- [mattpocock · README.md](https://raw.githubusercontent.com/mattpocock/skills/main/README.md)
- [mattpocock · skills/productivity/grill-me/SKILL.md](https://raw.githubusercontent.com/mattpocock/skills/main/skills/productivity/grill-me/SKILL.md)
- [mattpocock · skills/productivity/grilling/SKILL.md](https://raw.githubusercontent.com/mattpocock/skills/main/skills/productivity/grilling/SKILL.md)
- [mattpocock · skills/engineering/tdd/SKILL.md](https://raw.githubusercontent.com/mattpocock/skills/main/skills/engineering/tdd/SKILL.md)
- [vercel-labs · README.md](https://raw.githubusercontent.com/vercel-labs/agent-skills/main/README.md)
- [vercel-labs · skills/react-best-practices/SKILL.md](https://raw.githubusercontent.com/vercel-labs/agent-skills/main/skills/react-best-practices/SKILL.md)
- [vercel-labs · skills/composition-patterns/SKILL.md](https://raw.githubusercontent.com/vercel-labs/agent-skills/main/skills/composition-patterns/SKILL.md)
- [anthropics · skills/frontend-design/SKILL.md](https://raw.githubusercontent.com/anthropics/skills/main/skills/frontend-design/SKILL.md)
- [nextlevelbuilder · README.md](https://raw.githubusercontent.com/nextlevelbuilder/ui-ux-pro-max-skill/main/README.md)
- [nextlevelbuilder · .claude/skills/ui-ux-pro-max/SKILL.md](https://raw.githubusercontent.com/nextlevelbuilder/ui-ux-pro-max-skill/main/.claude/skills/ui-ux-pro-max/SKILL.md)
- [pbakaus · README.md](https://raw.githubusercontent.com/pbakaus/impeccable/main/README.md)
- [pbakaus · .agents/skills/impeccable/SKILL.md](https://raw.githubusercontent.com/pbakaus/impeccable/main/.agents/skills/impeccable/SKILL.md)
- [jakubkrehel · README.md](https://raw.githubusercontent.com/jakubkrehel/skills/main/README.md)
- [jakubkrehel · skills/better-interface/SKILL.md](https://raw.githubusercontent.com/jakubkrehel/skills/main/skills/better-interface/SKILL.md)
