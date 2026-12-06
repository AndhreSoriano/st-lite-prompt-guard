import { SMART_SAVE_IDLE_MS, SMART_SAVE_MAX_WAIT_MS } from './constants.js';

/**
 * Crea el gestor de guardado inteligente en reposo para evitar JSON.stringify + I/O
 * durante toques rápidos o scroll dentro del Prompt Manager en Termux.
 */
export function createSmartSaver({ saveSettingsImmediate }) {
    let pendingSettingsSave = false;
    let smartSaveTimer = null;
    let smartSaveIdleId = null;
    let smartSaveIdleIsTimeout = false;
    let smartSaveFirstQueuedAt = 0;
    let panelActivityBound = false;
    let lifecycleFlushBound = false;

    function clearScheduledIdleSave() {
        if (smartSaveIdleId === null) return;
        if (smartSaveIdleIsTimeout) {
            clearTimeout(smartSaveIdleId);
        } else if (typeof cancelIdleCallback === 'function') {
            cancelIdleCallback(smartSaveIdleId);
        }
        smartSaveIdleId = null;
        smartSaveIdleIsTimeout = false;
    }

    /**
     * Vuelca los cambios pendientes en settings.json si existe un guardado diferido.
     */
    function flushPendingSettingsSave() {
        if (smartSaveTimer !== null) {
            clearTimeout(smartSaveTimer);
            smartSaveTimer = null;
        }
        clearScheduledIdleSave();
        if (!pendingSettingsSave) return;

        pendingSettingsSave = false;
        smartSaveFirstQueuedAt = 0;
        saveSettingsImmediate();
    }

    /**
     * Programa el guardado de ajustes tras una pausa de inactividad.
     */
    function scheduleSmartSettingsSave() {
        pendingSettingsSave = true;
        const now = performance.now();
        if (smartSaveFirstQueuedAt === 0) {
            smartSaveFirstQueuedAt = now;
        }

        if (smartSaveTimer !== null) {
            clearTimeout(smartSaveTimer);
            smartSaveTimer = null;
        }
        clearScheduledIdleSave();

        const elapsed = now - smartSaveFirstQueuedAt;
        const runIdleFlush = () => {
            if (!pendingSettingsSave) return;
            if (typeof requestIdleCallback === 'function') {
                smartSaveIdleIsTimeout = false;
                smartSaveIdleId = requestIdleCallback(() => {
                    smartSaveIdleId = null;
                    smartSaveIdleIsTimeout = false;
                    flushPendingSettingsSave();
                }, { timeout: 2000 });
            } else {
                smartSaveIdleIsTimeout = true;
                smartSaveIdleId = setTimeout(() => {
                    smartSaveIdleId = null;
                    smartSaveIdleIsTimeout = false;
                    flushPendingSettingsSave();
                }, 0);
            }
        };

        if (elapsed >= SMART_SAVE_MAX_WAIT_MS) {
            runIdleFlush();
            return;
        }

        const waitMs = Math.min(SMART_SAVE_IDLE_MS, SMART_SAVE_MAX_WAIT_MS - elapsed);
        smartSaveTimer = setTimeout(() => {
            smartSaveTimer = null;
            runIdleFlush();
        }, waitMs);
    }

    function notePanelInteraction() {
        if (!pendingSettingsSave) return;
        if (performance.now() - smartSaveFirstQueuedAt >= SMART_SAVE_MAX_WAIT_MS) return;
        scheduleSmartSettingsSave();
    }

    function bindPanelInteractionTracker() {
        if (panelActivityBound) return;
        const panel = document.getElementById('left-nav-panel');
        if (!panel) return;

        const opts = { passive: true, capture: true };
        panel.addEventListener('pointerdown', notePanelInteraction, opts);
        panel.addEventListener('touchmove', notePanelInteraction, opts);
        panel.addEventListener('wheel', notePanelInteraction, opts);
        panel.addEventListener('keydown', notePanelInteraction, opts);
        panelActivityBound = true;
    }

    function bindLifecycleSaveFlush() {
        if (lifecycleFlushBound) return;

        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'hidden') {
                flushPendingSettingsSave();
            }
        });
        window.addEventListener('pagehide', () => flushPendingSettingsSave());
        window.addEventListener('beforeunload', () => flushPendingSettingsSave());

        document.addEventListener('click', (event) => {
            if (!pendingSettingsSave) return;
            const target = event.target instanceof Element ? event.target : null;
            if (!target) return;
            if (target.closest('[data-preset-manager-update], [data-preset-manager-new], [data-preset-manager-rename], [data-preset-manager-export], #update_oai_preset')) {
                flushPendingSettingsSave();
            }
        }, true);

        lifecycleFlushBound = true;
    }

    return {
        scheduleSmartSettingsSave,
        flushPendingSettingsSave,
        bindPanelInteractionTracker,
        bindLifecycleSaveFlush,
    };
}
