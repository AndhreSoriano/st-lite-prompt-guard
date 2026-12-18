/**
 * Lite Prompt Guard (Mobile) v2.2.1
 *
 * Orquestador principal de SillyTavern (Termux / Android / Brave).
 * Centraliza los imports de SillyTavern, enlaza eventos y coordina los módulos de src/.
 */

import * as stScript from '../../../../script.js';
import { extension_settings } from '../../../extensions.js';
import { promptManager } from '../../../openai.js';

import { createSettingsManager } from './src/settings.js';
import { createSmartSaver } from './src/smart-save.js';
import { createPromptManagerController } from './src/prompt-manager.js';
import { createMobilePerf } from './src/mobile-perf.js';
import { createRegexGuard } from './src/regex-guard.js';
import { mountExtensionSettings } from './src/settings-ui.js';

const { eventSource, event_types, saveSettingsDebounced } = stScript;
const saveSettingsImmediate = typeof stScript.saveSettings === 'function'
    ? () => stScript.saveSettings()
    : () => saveSettingsDebounced();

let cachedRegexEngine = undefined;

async function getRegexEngine() {
    if (cachedRegexEngine !== undefined) return cachedRegexEngine;
    try {
        cachedRegexEngine = await import('../../regex/engine.js');
    } catch (err) {
        console.warn('[Lite Prompt Guard] No se pudo cargar regex/engine.js:', err);
        cachedRegexEngine = null;
    }
    return cachedRegexEngine;
}

const { getSettings, syncStyleClasses } = createSettingsManager(extension_settings);
const smartSave = createSmartSaver({ saveSettingsImmediate });
let regexGuard = null;
const mobilePerf = createMobilePerf({
    getSettings,
    isStreaming: () => Boolean(regexGuard?.isStreaming()),
});
const pmController = createPromptManagerController({ promptManager, getSettings, smartSave });
regexGuard = createRegexGuard({
    getRegexEngine,
    getSettings,
    stScript,
    onChatMaintenance: () => mobilePerf.scheduleChatMaintenance(),
});

function registerSillyTavernEvents() {
    const refresh = () => {
        pmController.patchPromptManager();
        regexGuard.patchRegexProvider();
        regexGuard.syncHeavyStreamRegexCache();
        pmController.observeDrawerOpen();
        pmController.mountToolbar();
        pmController.observePromptManager();
        mobilePerf.observeLazyContainers();
        regexGuard.refreshRegexStatsUI();
    };

    const resetPresetSections = () => {
        pmController.resetPresetState();
        regexGuard.clearCaches();
        refresh();
    };

    if (event_types?.APP_READY) {
        eventSource.on(event_types.APP_READY, () => {
            refresh();
            mobilePerf.scrollChatOnOpen();
        });
    }
    if (event_types?.CHAT_CHANGED) {
        eventSource.on(event_types.CHAT_CHANGED, () => {
            smartSave.flushPendingSettingsSave();
            regexGuard.resetStreamingState();
            regexGuard.clearCaches();
            mobilePerf.onChatChanged();
            refresh();
            mobilePerf.scrollChatOnOpen();
        });
    }
    if (event_types?.CHAT_LOADED) {
        eventSource.on(event_types.CHAT_LOADED, () => {
            mobilePerf.scrollChatOnOpen();
        });
    }
    if (event_types?.CHARACTER_SELECTED) eventSource.on(event_types.CHARACTER_SELECTED, refresh);
    if (event_types?.CHARACTER_EDITED) {
        eventSource.on(event_types.CHARACTER_EDITED, () => {
            pmController.markDeferredStructureDirty();
            regexGuard.syncHeavyStreamRegexCache();
        });
    }
    if (event_types?.OAI_PRESET_CHANGED_BEFORE) {
        eventSource.on(event_types.OAI_PRESET_CHANGED_BEFORE, () => smartSave.flushPendingSettingsSave());
    }
    if (event_types?.OAI_PRESET_CHANGED_AFTER) eventSource.on(event_types.OAI_PRESET_CHANGED_AFTER, resetPresetSections);
    if (event_types?.MAIN_API_CHANGED) eventSource.on(event_types.MAIN_API_CHANGED, resetPresetSections);

    if (event_types?.STREAM_TOKEN_RECEIVED) {
        eventSource.on(event_types.STREAM_TOKEN_RECEIVED, () => {
            regexGuard.markStreamingActive();
        });
    }

    if (event_types?.CHARACTER_MESSAGE_RENDERED) {
        eventSource.on(event_types.CHARACTER_MESSAGE_RENDERED, (mesId) => {
            regexGuard.finishStreamingPass(typeof mesId === 'number' ? mesId : Number(mesId));
            mobilePerf.onMessageMutated(mesId);
        });
    }

    for (const evt of ['GENERATION_STARTED', 'GENERATION_ENDED', 'GENERATION_STOPPED', 'MESSAGE_SENT', 'MESSAGE_RECEIVED', 'MESSAGE_DELETED', 'MESSAGE_EDITED']) {
        if (event_types?.[evt]) {
            eventSource.on(event_types[evt], (arg1) => {
                if (evt === 'GENERATION_STARTED') {
                    regexGuard.resetStreamingState();
                    smartSave.flushPendingSettingsSave();
                    regexGuard.syncHeavyStreamRegexCache();
                    mobilePerf.onGenerationStarted();
                } else if (evt === 'MESSAGE_SENT') {
                    smartSave.flushPendingSettingsSave();
                } else if (evt === 'MESSAGE_RECEIVED') {
                    regexGuard.finishStreamingPass(typeof arg1 === 'number' ? arg1 : Number(arg1));
                    mobilePerf.onMessageMutated(arg1);
                } else if (evt === 'MESSAGE_EDITED') {
                    mobilePerf.onMessageMutated(arg1);
                } else if (evt === 'GENERATION_ENDED' || evt === 'GENERATION_STOPPED') {
                    mobilePerf.onGenerationEnded();
                    regexGuard.finishStreamingPass();
                }
                pmController.patchPromptManager();
                regexGuard.patchRegexProvider();
            });
        }
    }

    if (event_types?.MESSAGE_SWIPED) {
        eventSource.on(event_types.MESSAGE_SWIPED, (mesId) => mobilePerf.onMessageMutated(mesId));
    }

    for (const evt of ['MESSAGE_RECEIVED', 'MESSAGE_SENT', 'MESSAGE_DELETED']) {
        if (event_types?.[evt]) {
            eventSource.on(event_types[evt], () => mobilePerf.scheduleChatMaintenance());
        }
    }
}

jQuery(() => {
    getSettings();
    syncStyleClasses();
    mobilePerf.setupIdleAndWakeLockManager();
    mountExtensionSettings({
        getSettings,
        saveSettingsDebounced,
        syncStyleClasses,
        pmController,
        mobilePerf,
        regexGuard,
    });
    smartSave.bindLifecycleSaveFlush();
    smartSave.bindPanelInteractionTracker();
    pmController.patchPromptManager();
    regexGuard.patchRegexProvider();
    pmController.observeDrawerOpen();
    pmController.mountToolbar();
    pmController.observePromptManager();
    mobilePerf.observeLazyContainers();
    registerSillyTavernEvents();
    if (document.querySelector('#chat > .mes')) {
        mobilePerf.scrollChatOnOpen();
    }
    setTimeout(() => {
        pmController.patchPromptManager();
        regexGuard.patchRegexProvider();
        regexGuard.syncHeavyStreamRegexCache();
        pmController.bindInstantEditSave();
        smartSave.bindPanelInteractionTracker();
    }, 1500);
});
