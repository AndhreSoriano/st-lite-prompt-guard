# Lite Prompt Guard (Mobile) para SillyTavern

Extensión ultraligera para **SillyTavern (`v2.2.1`)** optimizada para **Termux + Android / Brave** y navegadores móviles basados en Chromium. Diseñada para eliminar tirones, reducir el consumo de RAM/GPU y acelerar **cualquier preset** (predeterminado, personalizado, NemoEngine, Marinara, Celia, PixiJB, etc.), chats largos y sesiones con cientos de scripts Regex activos.

---

## ¿Qué soluciona?

| Situación en SillyTavern móvil | Sin optimizar | Con Lite Prompt Guard `v2.2.1` |
| :--- | :--- | :--- |
| **Prompt Manager con 400–630+ bloques** | Reconstruye el DOM y `.sortable()` en cada clic; dispara *dry-run* de tokens aunque el panel esté cerrado | Toggle y edición *in-place* **O(1)** (`< 0.1 ms`), Render Guard con panel cerrado, secciones colapsables y `⇅` bajo demanda |
| **260+ scripts Regex en Streaming y Swipes** | Evalúa cada Regex completo token tras token y repite el trabajo al volver entre swipes | **Streaming Ligero**, pre-filtro literal O(1) de hasta **20 ramas**, y **caché LRU** (`240` entradas / `2 MB`) protegida en streaming |
| **Abrir un chat o minimizar Brave en móvil** | Si desactivaste *Auto-scroll* o Brave dispara `resize` al minimizar/volver (`position: fixed` de SillyTavern), el chat vuelve arriba del todo | **Posicionamiento al abrir/cambiar de chat** + **Guardián de scroll al minimizar/reanudar** que restaura el punto exacto tras `visibilitychange` / `resize` |
| **Chats de 80–300+ mensajes con tarjetas HTML** | Miles de nodos DOM activos en RAM provocan pausas de GC, sobrecalentamiento y caídas de FPS | **Deshidratación DOM automática (`>30` mensajes)** vía `IntersectionObserver` preservando altura, compactación `>25` y virtualización CSS |
| **Fondos con blur, animaciones y batería** | `backdrop-filter`, `filter: blur()` en `#bg1`/`#bg2` y `@keyframes` consumen GPU en cada frame de scroll | **GPU Lite** (paneles, mensajes y fondos `#bg1`/`#bg2`/`#bg_custom`), reposo visual tras 12 s y **WakeLock** en generación |

---

## Instalación y actualización desde SillyTavern

### Instalación nueva (Git URL)
1. Si usabas extensiones pesadas de gestión de presets (por ejemplo `NemoPresetExt`), desactívalas o desinstálalas en **Extensions → Manage Extensions** para evitar conflictos.
2. En SillyTavern, abre **Extensions → Install Extension**.
3. Pega la URL pública del repositorio:
   ```text
   https://github.com/AndhreSoriano/st-lite-prompt-guard
   ```
4. Haz clic en **Install for all users** (o **Install for current user**) y recarga la página.

### Actualizar a la última versión
- En **Extensions → Manage Extensions**, pulsa **Update** junto a **Lite Prompt Guard (Mobile)** y recarga la página.

---

## Características detalladas (`v2.2.1`)

### 1. Chat, Scroll Inteligente y Ahorro de RAM / GPU
- **Posición configurable al abrir o cambiar de chat (`v2.1.0`):** selector directo en Extensions para elegir entre:
  - **Al final del todo (fondo del último mensaje)** — por defecto.
  - **Al inicio del último mensaje (leer desde arriba)** — útil para respuestas largas.
  - **Desactivado** — mantiene el comportamiento nativo de SillyTavern.
  - Funciona incluso si desactivaste *Auto-scroll chat to bottom* para leer cómodo durante el streaming, excluye los últimos mensajes de `content-visibility: auto` (últimos 4) y `loading="lazy"` (últimos 3), y cancela la estabilización al instante si tocas la pantalla o haces scroll manual.
- **Guardián de scroll al minimizar/reanudar Brave (`v2.2.1`):** guarda un snapshot continuo de tu posición (incluyendo ancla al mensaje visible si lees historial antiguo), ignora resets falsos provocados por el `position: fixed` de SillyTavern en `resize` móvil y restaura automáticamente tu posición al volver a abrir la app (`visibilitychange`, `pageshow`, `resume`, `resize`).
- **Deshidratación automática del DOM (`>30` mensajes):** mediante `IntersectionObserver` (`rootMargin: 900px`), los mensajes más antiguos que salen fuera de pantalla vacían temporalmente su subárbol HTML en memoria manteniendo su altura exacta (`min-height`) y se rehidratan al instante al volver hacia arriba.
- **Compactación de mensajes antiguos (`>25`):** añade `.lpg-old-mes` con contención estricta de layout/paint y sin animaciones ni filtros costosos.
- **Virtualización CSS global (`lpg-cv`):** aplica `content-visibility: auto` en chat (excepto los 4 últimos mensajes), lista de personajes, lorebooks, lista de scripts Regex y filas del Prompt Manager (incluyendo filas expandidas).
- **Modo GPU Lite ampliado (`lpg-gpu-lite`):** desactiva `backdrop-filter`, `box-shadow`, `text-shadow` y transiciones en paneles/mensajes, pausa `@keyframes` en mensajes anteriores al último y desactiva `filter: blur()` / transiciones en las capas de fondo `#bg1`, `#bg2` y `#bg_custom`.
- **Escudo CSS anti-rotura (`lpg-css-guard`):** evita que tarjetas HTML personalizadas rompan el ancho o superpongan elementos fuera de `.mes_text`.
- **Auto-colapso de razonamiento (`thinking`), carga diferida de imágenes, reposo visual y WakeLock:** colapsa `<details>` antiguos, aplica `loading="lazy"` + `decoding="async"` en imágenes antiguas y avatares, pausa animaciones CSS tras 12 s sin actividad o al ocultar la pestaña (**sin detener red ni generaciones**) y solicita `navigator.wakeLock` mientras el bot responde.

### 2. Motor Regex y Streaming
- **Streaming Ligero:** durante `STREAM_TOKEN_RECEIVED`, pospone scripts Regex puramente visuales/pesados (detectados por nombre o tamaño/HTML complejo) y los ejecuta una única vez al finalizar el mensaje (`finishStreamingPass`).
- **Pre-filtro literal O(1) v2 (`v2.2.0`):** envuelve `RegexProvider.instance.get()` y comprueba subcadenas literales obligatorias (`>= 3` caracteres) mediante `.includes()` —soportando patrones simples, grupos envolventes `(?:A|B)` y alternancias `A|B|C` de hasta **20 ramas**— con caché circular de minúsculas.
- **Caché LRU protegida en streaming (`v2.2.0`):** memoriza hasta **240 salidas** de Regex (presupuesto máximo de **2 MB** de texto y límite de 64 KB por mensaje) para que navegar entre *swipes* ya vistos sea instantáneo. **No escribe durante el streaming**, evitando que los tokens parciales expulsen los swipes cacheados, y se invalida automáticamente al cambiar de chat o preset.
- **Controles rápidos de preset y Profiler Top 3:** botones en Extensions para desactivar solo Regex visuales pesados, pausar/restaurar todos los Regex del preset y activar el **Profiler diagnóstico** con el Top 3 de Regex más lentos, nodos DOM y memoria JS en vivo.

### 3. Prompt Manager O(1) y Barra `#lpg-toolbar`
- **Toggles y edición *in-place* sin reconstruir el DOM:** actualiza directamente la fila `<li>`, el `Map` de `prompt_order` e iconos sin volver a ejecutar `PromptManager.render()` (protegiendo los iconos FontAwesome al renombrar).
- **Render Guard con panel cerrado:** pospone `PromptManager.renderDebounced()` → `tryGenerate()` mientras `#left-nav-panel` está cerrado (`closedDrawer`).
- **Guardado inteligente en reposo:** agrupa cambios y ejecuta `saveSettings()` una sola vez tras 3,5 s de inactividad en `requestIdleCallback` (máximo 15 s) o inmediatamente al cerrar el panel, enviar mensaje, cambiar preset o salir de la pestaña.
- **Divisores universales colapsables:** agrupa automáticamente separadores estándar (`===`, `---`, `***`, `═══`, `━━━`, `───`, `⭐─`, `✦─`) con contador `activos/total` y subcabeceras `<...>`.
- **Barra compacta encima del Prompt Manager:**
  - **Buscador + `×`:** filtra módulos en tiempo real sin destruir nodos DOM.
  - **`Solo ON`:** muestra únicamente prompts activos.
  - **`+` / `−`:** expande o colapsa todas las secciones.
  - **`⇅`:** activa/desactiva el arrastre (`jQuery UI .sortable()`) solo cuando quieras reordenar módulos.
  - **`↻`:** fuerza el recálculo completo de tokens cuando lo necesites.

---

## Seguridad del rol y memoria de los personajes

- **Historial, Lorebooks y contexto intactos:** la extensión **no** recorta ni modifica `chat.jsonl`, tarjetas de personaje, *World Info*, resúmenes ni los mensajes enviados al modelo.
- **Qué limita realmente la caché de 240 entradas / 2 MB:** es únicamente un atajo temporal en RAM del navegador para acelerar *swipes*; si una entrada antigua se expulsa, simplemente se vuelve a evaluar el Regex normalmente con el mismo resultado.
- **Macros y lógica protegidas:** los scripts `promptOnly`, los scripts esenciales (`Nemo Runtime`, `Nemo Story`, `Nemo Commands`) y cualquier reemplazo dinámico basado en función (`{{setvar}}`, `{{getvar}}`, `{{roll}}`, etc.) **nunca** se omiten en streaming ni se sirven desde la caché de resultados.
- **Red y generación intactas:** el modo reposo visual solo aplica `animation-play-state: paused` en CSS; jamás pausa `fetch`, WebSockets ni timers de generación.

---

## Arquitectura (ES Modules puros, sin bundler ni dependencias)

```text
st-lite-prompt-guard/
├── manifest.json          # Metadatos SillyTavern (js: index.js, css: style.css, v2.2.1)
├── index.js               # Orquestador principal e integración de eventos de SillyTavern
├── style.css              # Hoja de estilos única cacheable controlada por clases en <html>
├── src/
│   ├── constants.js       # 18 ajustes por defecto, umbrales y Regex de divisores
│   ├── settings.js        # Validación/persistencia en extension_settings y clases en <html>
│   ├── smart-save.js      # Guardado diferido en reposo + auto-flush de ciclo de vida
│   ├── regex-utils.js     # Pre-filtro literal (<=20 ramas), detección de pesados y caché LRU
│   ├── regex-guard.js     # Parche de RegexProvider, caché LRU segura, profiler y Streaming Ligero
│   ├── prompt-manager.js  # Índice O(1), secciones, barra #lpg-toolbar, toggle/edición in-place y ⇅
│   ├── mobile-perf.js     # Scroll al abrir chat, mantenimiento O(1), deshidratación DOM y WakeLock
│   └── settings-ui.js     # Panel de 18 ajustes y monitor de diagnóstico en vivo en Extensions
└── tests/
    └── core.test.mjs      # Suite unitaria nativa con Node (`node --test`)
```

Ejecutar las pruebas unitarias localmente (sin instalar dependencias npm):
```bash
node --test tests/core.test.mjs
```

---

## Ajustes recomendados extra en Termux / SillyTavern

- **Al iniciar SillyTavern en Termux (evita que Android cierre o duerma el servidor):**
  ```bash
  termux-wake-lock
  NODE_OPTIONS="--max-old-space-size=512" ./start.sh
  ```
- **En `config.yaml` de SillyTavern:**
  - `performance.lazyLoadCharacters: true`
  - `performance.memoryCacheCapacity: '50mb'`
  - `thumbnails.enabled: true` (`format: 'webp'`, `quality: 75`)
  - `logging.minLogLevel: 2`
- **En User Settings de SillyTavern:**
  - **# of messages to load:** `20`–`30` (reduce el pico de CPU y RAM al abrir chats muy largos).
  - **Streaming FPS:** `8`–`10` y desactiva `Smooth Streaming` / `Stream Fade-In`.
- **En Extensions → Manage Extensions:**
  - Desactiva módulos integrados que no uses (`TTS`, `Image Generation`, `Vector Storage`, `Summarize`, etc.).
