/**
 * Monta el panel de ajustes en Extensiones con los toggles de rendimiento global de SillyTavern.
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
                <label class="lpg-check-row" for="lpg-setting-cv">
                    <input type="checkbox" id="lpg-setting-cv" />
                    <span>Virtualización CSS global (chat, personajes, lorebooks, personas y listas regex)</span>
                </label>
                <label class="lpg-check-row" for="lpg-setting-dom-trim">
                    <input type="checkbox" id="lpg-setting-dom-trim" />
                    <span>Compactar mensajes antiguos (&gt;25) para ahorrar RAM y GPU en chats largos</span>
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
            </div>
        </div>
    `;

    container.appendChild(wrapper);

    wrapper.querySelector('#lpg-regex-disable-heavy')?.addEventListener('click', () => regexGuard.disableHeavyPresetRegexes());
    wrapper.querySelector('#lpg-regex-disallow-all')?.addEventListener('click', () => regexGuard.disallowAllPresetRegexes());
    wrapper.querySelector('#lpg-regex-restore-all')?.addEventListener('click', () => regexGuard.restoreAllPresetRegexes());
    wrapper.querySelector('.inline-drawer-toggle')?.addEventListener('click', () => regexGuard.refreshRegexStatsUI());
    regexGuard.refreshRegexStatsUI();

    const bindings = [
        ['#lpg-setting-sections', 'sectionsEnabled', () => { pmController.invalidatePmIndex(); pmController.scheduleVisibilityUpdate(); }],
        ['#lpg-setting-collapsed', 'startCollapsed', (v) => pmController.setAllSectionsOpen(!v)],
        ['#lpg-setting-defer-render', 'deferHiddenRender', () => {}],
        ['#lpg-setting-fast-toggle', 'fastToggle', () => pmController.syncSortableMode()],
        ['#lpg-setting-cv', 'contentVisibilityEnabled', () => syncStyleClasses()],
        ['#lpg-setting-dom-trim', 'domTrimEnabled', () => mobilePerf.trimOldChatMessages()],
        ['#lpg-setting-gpu-lite', 'gpuLiteEnabled', () => syncStyleClasses()],
        ['#lpg-setting-lazy-img', 'lazyImagesEnabled', (v) => { if (v) mobilePerf.observeLazyContainers(); }],
        ['#lpg-setting-collapse-reasoning', 'autoCollapseReasoning', (v) => { if (v) mobilePerf.collapseOldReasoningBlocks(); }],
        ['#lpg-setting-css-guard', 'cssGuardEnabled', () => syncStyleClasses()],
        ['#lpg-setting-idle-power', 'idlePowerSaveEnabled', () => { mobilePerf.syncIdlePowerState(); mobilePerf.resetIdleTimer(); }],
        ['#lpg-setting-wake-lock', 'keepAwakeOnGenerate', (v) => { if (!v) mobilePerf.releaseGenerationWakeLock(); }],
        ['#lpg-setting-regex-prefilter', 'regexPrefilterEnabled', () => { regexGuard.patchRegexProvider(); regexGuard.refreshRegexStatsUI(); }],
        ['#lpg-setting-stream-lite', 'streamLiteEnabled', () => { regexGuard.syncHeavyStreamRegexCache(); regexGuard.refreshRegexStatsUI(); }],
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
}
