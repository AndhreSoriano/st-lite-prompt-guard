import { CHAT_OPEN_SCROLL_MODES, DEFAULT_SETTINGS, EXTENSION_KEY } from './constants.js';

/**
 * Crea el gestor de configuración persistente y sincronización de clases CSS en <html>.
 * @param {object} extensionSettings Referencia a `extension_settings` de SillyTavern
 */
export function createSettingsManager(extensionSettings) {
    /**
     * Inicializa y devuelve la configuración persistente de la extensión.
     */
    function getSettings() {
        if (!extensionSettings[EXTENSION_KEY] || typeof extensionSettings[EXTENSION_KEY] !== 'object') {
            extensionSettings[EXTENSION_KEY] = { ...DEFAULT_SETTINGS };
        }
        const settings = extensionSettings[EXTENSION_KEY];
        for (const [key, defaultVal] of Object.entries(DEFAULT_SETTINGS)) {
            if (typeof settings[key] !== typeof defaultVal) {
                settings[key] = defaultVal;
            }
        }
        if (!CHAT_OPEN_SCROLL_MODES.includes(settings.chatOpenScrollMode)) {
            settings.chatOpenScrollMode = DEFAULT_SETTINGS.chatOpenScrollMode;
        }
        return settings;
    }

    /**
     * Sincroniza las clases CSS globales en <html> sin crear ni destruir nodos <style>.
     */
    function syncStyleClasses() {
        const settings = getSettings();
        const root = document.documentElement;
        root.classList.toggle('lpg-cv', Boolean(settings.contentVisibilityEnabled));
        root.classList.toggle('lpg-gpu-lite', Boolean(settings.gpuLiteEnabled));
        root.classList.toggle('lpg-css-guard', Boolean(settings.cssGuardEnabled));
    }

    return {
        getSettings,
        syncStyleClasses,
    };
}
