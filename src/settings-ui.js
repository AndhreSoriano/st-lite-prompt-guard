/**
 * Monta el panel de ajustes en Extensiones con los toggles de rendimiento global de SillyTavern
 * y el monitor de diagnóstico en vivo (RAM/DOM + Top 3 Regex lentos).
 */
export function mountExtensionSettings({
    getSettings,
    saveSettingsDebounced,
    syncStyleClasses,
    pmController,
    mobilePerf,
    regexGuard,
}) {
    if (document.getElementById('lpg-settings-panel')) return;

    const container = document.getElementById('extensions_settings2') || document.getElementById('extensions_settings');
    if (!container) return;

    const settings = getSettings();
    const wrapper = document.createElement('div');
    wrapper.id = 'lpg-settings-panel';
    wrapper.className = 'extension_container';
    wrapper.innerHTML = `
        <div class="inline-drawer">
            <div class="inline-drawer-toggle inline-drawer-header">
                <b>Lite Prompt Guard (Mobile)</b>
                <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
            </div>
            <div class="inline-drawer-content">
                <div class="lpg-group-title">Prompt Manager (Cualquier Preset)</div>
                <label class="lpg-check-row" for="lpg-setting-sections">
                    <input type="checkbox" id="lpg-setting-sections" />
                    <span>Agrupar divisores de secciones (===, ---, ═══, ━) colapsables</span>
                </label>
                <label class="lpg-check-row" for="lpg-setting-collapsed">
                    <input type="checkbox" id="lpg-setting-collapsed" />
                    <span>Iniciar con secciones colapsadas (recomendado en móvil)</span>
                </label>
                <label class="lpg-check-row" for="lpg-setting-defer-render">
                    <input type="checkbox" id="lpg-setting-defer-render" />
                    <span>No re-renderizar Prompt Manager si el panel está cerrado</span>
                </label>
                <label class="lpg-check-row" for="lpg-setting-fast-toggle">
                    <input type="checkbox" id="lpg-setting-fast-toggle" />
                    <span>Toggle y edición O(1) sin reconstruir lista ni sortable (botón ↻ para tokens)</span>
                </label>

                <div class="lpg-group-title">Chat, UI y rendimiento móvil (Global)</div>
                <div class="lpg-select-row">
                    <label for="lpg-setting-open-scroll">Posición al abrir/cambiar de chat</label>
                    <select id="lpg-setting-open-scroll" class="text_pole lpg-select">
                        <option value="bottom">Al final del todo (fondo del último mensaje)</option>
                        <option value="last_start">Al inicio del último mensaje (leer desde arriba)</option>
                        <option value="off">Desactivado (comportamiento nativo de SillyTavern)</option>
                    </select>
                </div>
                <label class="lpg-check-row" for="lpg-setting-cv">
                    <input type="checkbox" id="lpg-setting-cv" />
                    <span>Virtualización CSS global (chat, personajes, lorebooks, Prompt Manager y regex)</span>
                </label>
                <label class="lpg-check-row" for="lpg-setting-dom-trim">
                    <input type="checkbox" id="lpg-setting-dom-trim" />
                    <span>Compactar mensajes antiguos (&gt;25) con contención CSS</span>
                </label>
                <label class="lpg-check-row" for="lpg-setting-dom-dehydrate">
                    <input type="checkbox" id="lpg-setting-dom-dehydrate" />
                    <span>Deshidratar DOM de mensajes antiguos (&gt;30 fuera de pantalla, ahorra RAM)</span>
                </label>
                <label class="lpg-check-row" for="lpg-setting-gpu-lite">
                    <input type="checkbox" id="lpg-setting-gpu-lite" />
                    <span>Modo GPU Lite + pausar animaciones @keyframes en mensajes antiguos</span>
                </label>
                <label class="lpg-check-row" for="lpg-setting-lazy-img">
                    <input type="checkbox" id="lpg-setting-lazy-img" />
                    <span>Carga diferida de imágenes y avatares (lazy/async)</span>
                </label>
                <label class="lpg-check-row" for="lpg-setting-collapse-reasoning">
                    <input type="checkbox" id="lpg-setting-collapse-reasoning" />
                    <span>Auto-colapsar bloques de razonamiento (thinking) antiguos</span>
                </label>
                <label class="lpg-check-row" for="lpg-setting-css-guard">
                    <input type="checkbox" id="lpg-setting-css-guard" />
                    <span>Escudo CSS anti-rotura en mensajes (.mes_text)</span>
                </label>
                <label class="lpg-check-row" for="lpg-setting-idle-power">
                    <input type="checkbox" id="lpg-setting-idle-power" />
                    <span>Modo reposo visual en inactividad/2º plano (pausa animaciones sin detener mensajes)</span>
                </label>
                <label class="lpg-check-row" for="lpg-setting-wake-lock">
                    <input type="checkbox" id="lpg-setting-wake-lock" />
                    <span>Mantener pantalla activa mientras el bot genera respuesta (WakeLock anti-corte)</span>
                </label>

                <div class="lpg-group-title">Motor Regex y Streaming (Global / Personaje / Preset)</div>
                <label class="lpg-check-row" for="lpg-setting-regex-prefilter">
                    <input type="checkbox" id="lpg-setting-regex-prefilter" />
                    <span>Acelerador automático de Regex v2 (pre-filtro simple, grupo externo y multi-rama '|')</span>
                </label>
                <label class="lpg-check-row" for="lpg-setting-regex-cache">
                    <input type="checkbox" id="lpg-setting-regex-cache" />
                    <span>Caché LRU de resultados Regex (swipes instantáneos)</span>
                </label>
                <label class="lpg-check-row" for="lpg-setting-stream-lite">
                    <input type="checkbox" id="lpg-setting-stream-lite" />
                    <span>Streaming ligero (pospone Regex visuales pesados hasta terminar el mensaje)</span>
                </label>
                <div id="lpg-regex-stats">Analizando Regex activos...</div>
                <div class="lpg-btn-stack">
                    <button type="button" id="lpg-regex-disable-heavy" class="menu_button lpg-action-btn">
                        Desactivar Regex visuales pesados del preset actual
                    </button>
                    <button type="button" id="lpg-regex-disallow-all" class="menu_button lpg-action-btn">
                        Pausar TODOS los Regex del preset actual
                    </button>
                    <button type="button" id="lpg-regex-restore-all" class="menu_button lpg-action-btn">
                        Restaurar Regex del preset actual
                    </button>
                </div>

                <div class="lpg-group-title">Diagnóstico de RAM y Regex lentos</div>
                <label class="lpg-check-row" for="lpg-setting-profiler">
                    <input type="checkbox" id="lpg-setting-profiler" />
                    <span>Activar Profiler de Regex lentos (modo diagnóstico)</span>
                </label>
                <div id="lpg-perf-stats">Pulsa "Actualizar diagnóstico" para ver nodos DOM, RAM y Top 3 Regex.</div>
                <div class="lpg-btn-stack">
                    <button type="button" id="lpg-perf-refresh" class="menu_button lpg-action-btn">
                        Actualizar diagnóstico
                    </button>
                    <button type="button" id="lpg-perf-reset-profiler" class="menu_button lpg-action-btn">
                        Reiniciar profiler
                    </button>
                </div>
            </div>
        </div>
    `;

    container.appendChild(wrapper);

    function refreshPerfStatsUI() {
        const perfEl = document.getElementById('lpg-perf-stats');
        if (!perfEl) return;

        const snap = mobilePerf.getPerfSnapshot();
        const cacheStats = regexGuard.getCacheStats();
        const memPart = snap.heapUsedMB !== null
            ? `${snap.heapUsedMB}/${snap.heapLimitMB} MB`
            : 'N/D en este navegador';
        const lines = [
            `Chat: ${snap.chatMessages} msgs · ${snap.chatDomNodes} nodos DOM · Deshidratados: ${snap.dehydratedCount}`,
            `Memoria JS: ${memPart} · Caché Regex: ${cacheStats.size} entradas (${cacheStats.hits} hits)`,
        ];

        if (getSettings().profilerEnabled) {
            const top = regexGuard.getTopSlowRegexes(3);
            if (top.length === 0) {
                lines.push('Profiler: activo (envía o formatea un mensaje para medir).');
            } else {
                lines.push('Top 3 Regex más lentos:');
                for (let i = 0; i < top.length; i++) {
                    const r = top[i];
                    lines.push(`${i + 1}. ${r.name}: ${r.totalMs.toFixed(1)} ms (${r.calls}x, máx ${r.maxMs.toFixed(1)} ms)`);
                }
            }
        } else {
            lines.push('Profiler: desactivado (actívalo arriba solo cuando quieras medir).');
        }

        perfEl.textContent = lines.join('\n');
    }

    wrapper.querySelector('#lpg-regex-disable-heavy')?.addEventListener('click', () => regexGuard.disableHeavyPresetRegexes());
    wrapper.querySelector('#lpg-regex-disallow-all')?.addEventListener('click', () => regexGuard.disallowAllPresetRegexes());
    wrapper.querySelector('#lpg-regex-restore-all')?.addEventListener('click', () => regexGuard.restoreAllPresetRegexes());
    wrapper.querySelector('#lpg-perf-refresh')?.addEventListener('click', () => {
        regexGuard.refreshRegexStatsUI();
        refreshPerfStatsUI();
    });
    wrapper.querySelector('#lpg-perf-reset-profiler')?.addEventListener('click', () => {
        regexGuard.resetProfiler();
        refreshPerfStatsUI();
    });
    wrapper.querySelector('.inline-drawer-toggle')?.addEventListener('click', () => {
        regexGuard.refreshRegexStatsUI();
        refreshPerfStatsUI();
    });
    regexGuard.refreshRegexStatsUI();
    refreshPerfStatsUI();

    const bindings = [
        ['#lpg-setting-sections', 'sectionsEnabled', () => { pmController.invalidatePmIndex(); pmController.scheduleVisibilityUpdate(); }],
        ['#lpg-setting-collapsed', 'startCollapsed', (v) => pmController.setAllSectionsOpen(!v)],
        ['#lpg-setting-defer-render', 'deferHiddenRender', () => {}],
        ['#lpg-setting-fast-toggle', 'fastToggle', () => pmController.syncSortableMode()],
        ['#lpg-setting-cv', 'contentVisibilityEnabled', () => syncStyleClasses()],
        ['#lpg-setting-dom-trim', 'domTrimEnabled', () => mobilePerf.trimOldChatMessages()],
        ['#lpg-setting-dom-dehydrate', 'domDehydrationEnabled', () => mobilePerf.scheduleChatMaintenance()],
        ['#lpg-setting-gpu-lite', 'gpuLiteEnabled', () => syncStyleClasses()],
        ['#lpg-setting-lazy-img', 'lazyImagesEnabled', (v) => { if (v) mobilePerf.observeLazyContainers(); }],
        ['#lpg-setting-collapse-reasoning', 'autoCollapseReasoning', (v) => { if (v) mobilePerf.collapseOldReasoningBlocks(); }],
        ['#lpg-setting-css-guard', 'cssGuardEnabled', () => syncStyleClasses()],
        ['#lpg-setting-idle-power', 'idlePowerSaveEnabled', () => { mobilePerf.syncIdlePowerState(); mobilePerf.resetIdleTimer(); }],
        ['#lpg-setting-wake-lock', 'keepAwakeOnGenerate', (v) => { if (!v) mobilePerf.releaseGenerationWakeLock(); }],
        ['#lpg-setting-regex-prefilter', 'regexPrefilterEnabled', () => { regexGuard.patchRegexProvider(); regexGuard.refreshRegexStatsUI(); }],
        ['#lpg-setting-regex-cache', 'regexResultCacheEnabled', (v) => { if (!v) regexGuard.clearCaches(); regexGuard.refreshRegexStatsUI(); refreshPerfStatsUI(); }],
        ['#lpg-setting-stream-lite', 'streamLiteEnabled', () => { regexGuard.syncHeavyStreamRegexCache(); regexGuard.refreshRegexStatsUI(); }],
        ['#lpg-setting-profiler', 'profilerEnabled', () => refreshPerfStatsUI()],
    ];

    for (const [selector, key, onChange] of bindings) {
        const checkbox = wrapper.querySelector(selector);
        checkbox.checked = settings[key];
        checkbox.addEventListener('change', () => {
            settings[key] = checkbox.checked;
            saveSettingsDebounced();
            onChange(checkbox.checked);
        });
    }

    const openScrollSelect = wrapper.querySelector('#lpg-setting-open-scroll');
    if (openScrollSelect) {
        openScrollSelect.value = settings.chatOpenScrollMode;
        openScrollSelect.addEventListener('change', () => {
            settings.chatOpenScrollMode = openScrollSelect.value;
            saveSettingsDebounced();
            if (settings.chatOpenScrollMode !== 'off') {
                mobilePerf.scrollChatOnOpen();
            } else {
                mobilePerf.cancelOpenScrollStabilizer();
            }
        });
    }
}
