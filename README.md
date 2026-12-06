# Lite Prompt Guard (Mobile) para SillyTavern

Extensión ultraligera para **SillyTavern** optimizada para **Termux + Android / Brave**, diseñada para acelerar SillyTavern de forma global con **cualquier preset** (predeterminado, personalizado, Marinara, Celia, PixiJB, NemoEngine, etc.), listas grandes de personajes, lorebooks y streaming.

## Instalación rápida desde SillyTavern (Git URL)

1. Desactiva o desinstala extensiones pesadas de gestión de presets (p. ej. `NemoPresetExt`) en **Extensions → Manage Extensions** si usabas alguna.
2. En SillyTavern, abre **Extensions → Install Extension**.
3. Pega la URL pública de este repositorio:
   ```text
   https://github.com/AndhreSoriano/st-lite-prompt-guard
   ```
4. Haz clic en **Install for all users** (o **Install for current user**) y recarga la página.

---

## 1. Optimizaciones globales incluidas (`v2.0.0`)

1. **Streaming Ligero + Acelerador de Regex v2 + Caché LRU para Swipes:**
   - **Streaming ligero:** durante el streaming (`STREAM_TOKEN_RECEIVED`), pospone automáticamente los scripts Regex puramente visuales/pesados (excluyendo `promptOnly` y runtime) y los aplica una única vez al finalizar el mensaje.
   - **Pre-filtro literal O(1) v2:** intercepta `RegexProvider.instance.get()` y verifica con `includes()` subcadenas literales obligatorias —soportando patrones simples, grupos envolventes `(?:A|B)` y alternancias `A|B|C`— con caché circular de minúsculas.
   - **Caché LRU de resultados Regex (`v2.0.0`):** memoriza las últimas 120 salidas de Regex (hasta 64 KB por texto) para que navegar entre swipes ya vistos sea instantáneo, invalidándose automáticamente al cambiar de chat o preset.
   - **Profiler diagnóstico de Top 3 Regex lentos (`v2.0.0`):** activable desde Extensions para ver en milisegundos qué scripts Regex consumen más CPU en tu preset junto con el uso de memoria JS y nodos DOM del chat.

2. **Toggles instantáneos O(1), scroll virtualizado y secciones colapsables en Prompt Manager:**
   - **Sin reconstrucción del DOM:** los toggles y ediciones de prompts existentes se aplican en el acto (`<0.1 ms`) sobre la fila `<li>` usando `pmIndex` + `Map` de `prompt_order`, sin volver a ejecutar `PromptManager.render()`.
   - **`jQuery UI .sortable()` desactivado por defecto:** botón **`⇅`** en la barra para activar el arrastre solo cuando quieras reordenar módulos.
   - **Persistencia inteligente en reposo:** agrupa cambios y ejecuta `saveSettings()` una sola vez tras 3,5 s de inactividad en `requestIdleCallback` (o al cerrar panel, enviar mensaje, cambiar preset o salir).
   - **Divisores universales colapsables + `content-visibility: auto` (`v2.0.0`):** cabeceras estándar (`===`, `---`, `***`, `═══`, `━━━`, `───`, `⭐─`, `✦─`) y virtualización también sobre filas expandidas del Prompt Manager.

3. **Render Guard contra lag al borrar, editar o recibir mensajes:**
   - Pospone `PromptManager.renderDebounced()` → `tryGenerate()` mientras el panel lateral está cerrado (apertura en 0 ms si solo cambió el chat).

4. **Deshidratación real del DOM (`>30` mensajes), GPU Lite, Modo Reposo Seguro y WakeLock (`v2.0.0`):**
   - **Deshidratación automática del DOM (`IntersectionObserver`, `v2.0.0`):** los mensajes más antiguos de los últimos 30 que salen a más de 900 px fuera de pantalla vacían temporalmente su subárbol HTML en memoria manteniendo exacta su altura (`min-height`) y se rehidratan al instante al hacer scroll arriba, reduciendo drásticamente la RAM y pausas de GC en Brave.
   - **Mantenimiento chat O(1) (`v2.0.0`):** rastrea mensajes ya procesados con `WeakSet` y se pausa durante el streaming.
   - **Hoja `style.css` única cacheable:** controlada por clases en `<html>` (`lpg-cv`, `lpg-gpu-lite`, `lpg-css-guard`).
   - **Modo reposo visual seguro + WakeLock anti-corte:** pausa animaciones CSS tras 12 s sin tocar la pantalla o en segundo plano (**sin detener jamás peticiones de red ni generaciones**), y mantiene la pantalla encendida (`navigator.wakeLock`) mientras el bot genera respuesta.

---

## 2. Estructura del proyecto (ES Modules puros, sin bundler)

```text
st-lite-prompt-guard/
├── manifest.json          # Metadatos SillyTavern (js: index.js, css: style.css)
├── index.js               # Orquestador principal y eventos de SillyTavern
├── style.css              # Hoja de estilos única cacheable por el navegador
├── src/
│   ├── constants.js       # Ajustes por defecto, tiempos y Regex de divisores
│   ├── settings.js        # Persistencia en extension_settings y clases en <html>
│   ├── smart-save.js      # Guardado diferido en reposo + flush de ciclo de vida
│   ├── regex-utils.js     # Pre-filtro literal, detección de visuales pesados y caché LRU
│   ├── regex-guard.js     # Parche de RegexProvider, caché LRU, profiler y Streaming Ligero
│   ├── prompt-manager.js  # Índice O(1), secciones, barra compacta, toggle/edición in-place y ⇅
│   ├── mobile-perf.js     # Mantenimiento O(1), deshidratación DOM, reposo y WakeLock
│   └── settings-ui.js     # Panel de configuración y diagnóstico en vivo en Extensions
└── tests/
    └── core.test.mjs      # Pruebas unitarias nativas con Node (`node --test`)
```

Para ejecutar las pruebas unitarias localmente (sin instalar dependencias):
```bash
node --test tests/core.test.mjs
```

---

## 3. Ajustes recomendados extra en Termux / SillyTavern

- **Al iniciar SillyTavern en Termux (evita que Android lo cierre o duerma):**
  ```bash
  termux-wake-lock
  NODE_OPTIONS="--max-old-space-size=512" ./start.sh
  ```
- En `config.yaml` de SillyTavern (Termux):
  - `performance.lazyLoadCharacters: true`
  - `performance.memoryCacheCapacity: '50mb'`
  - `thumbnails.enabled: true` (`format: 'webp'`, `quality: 75`)
  - `logging.minLogLevel: 2` (reduce logs en consola)
- En **User Settings** de SillyTavern:
  - **# of messages to load:** `20` o `30` (reduce la RAM inicial en móvil).
  - **Streaming FPS:** `8`–`10` y desactiva `Smooth Streaming` / `Stream Fade-In`.
- En **Extensions → Manage Extensions**:
  - Desactiva extensiones integradas que no uses (`TTS`, `Image Generation`, `Vector Storage`, `Summarize`, etc.).
