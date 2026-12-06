import {
    createLowerCache,
    extractRequiredLiterals,
    isHeavyDisplayRegex,
} from './regex-utils.js';

/**
 * Crea el controlador de RegexProvider y Streaming Ligero.
 */
export function createRegexGuard({ getRegexEngine, getSettings, stScript, onChatMaintenance }) {
    const patchedRegexProviders = new WeakSet();
    const patchedRegexes = new WeakSet();
    const requiredLiteralCache = new Map();
    const heavyStreamRegexSources = new Set();
    const promptOnlyRegexSources = new Set();
    const lowerCache = createLowerCache();

    let regexSkippedCount = 0;
    let streamSkippedCount = 0;
    let isActivelyStreaming = false;
    let streamDeferredHit = false;

    /**
     * Actualiza en memoria el conjunto de Regex visuales pesados activos (Global, Personaje y Preset)
     * para posponerlos durante streaming sin afectar scripts promptOnly ni runtime.
     */
    async function syncHeavyStreamRegexCache() {
        heavyStreamRegexSources.clear();
        promptOnlyRegexSources.clear();
        const engine = await getRegexEngine();
        if (!engine) return;

        let activeScripts = [];
        if (typeof engine.getRegexScripts === 'function') {
            activeScripts = engine.getRegexScripts({ allowedOnly: true }) || [];
        } else if (typeof engine.getScriptsByType === 'function' && engine.SCRIPT_TYPES) {
            for (const typeVal of Object.values(engine.SCRIPT_TYPES)) {
                const list = engine.getScriptsByType(typeVal, { allowedOnly: true });
                if (Array.isArray(list)) activeScripts.push(...list);
            }
        }

        for (let i = 0; i < activeScripts.length; i++) {
            const script = activeScripts[i];
            if (!script || script.disabled || !script.findRegex) continue;
            if (script.promptOnly) {
                promptOnlyRegexSources.add(script.findRegex);
            } else if (isHeavyDisplayRegex(script)) {
                heavyStreamRegexSources.add(script.findRegex);
            }
        }
    }

    /**
     * Al terminar el streaming, re-renderiza el último mensaje una sola vez si se pospuso
     * algún Regex visual pesado, garantizando que el HTML final quede completo.
     * @param {number} [mesIdHint]
     */
    function finishStreamingPass(mesIdHint) {
        const needsFinalRerender = streamDeferredHit;
        isActivelyStreaming = false;
        streamDeferredHit = false;
        if (!needsFinalRerender) return;

        const chatArr = stScript.chat;
        const formatFn = stScript.messageFormatting;
        if (!Array.isArray(chatArr) || typeof formatFn !== 'function' || chatArr.length === 0) return;

        const mesId = (typeof mesIdHint === 'number' && Number.isInteger(mesIdHint) && mesIdHint >= 0 && mesIdHint < chatArr.length)
            ? mesIdHint
            : chatArr.length - 1;
        const msg = chatArr[mesId];
        if (!msg || msg.is_user) return;

        const mesTextEl = document.querySelector(`#chat .mes[mesid="${mesId}"] .mes_text`);
        if (!mesTextEl) return;

        mesTextEl.innerHTML = formatFn(msg.mes, msg.name, Boolean(msg.is_system), Boolean(msg.is_user), mesId, {}, false);
        if (typeof stScript.addCopyToCodeBlocks === 'function' && typeof window.jQuery === 'function') {
            const mesRoot = mesTextEl.closest('.mes');
            if (mesRoot) stScript.addCopyToCodeBlocks(window.jQuery(mesRoot));
        }
        onChatMaintenance?.();
    }

    /**
     * Envuelve RegexProvider.instance.get() para añadir Streaming Guard y Pre-filtro literal v2.
     */
    async function patchRegexProvider() {
        const engine = await getRegexEngine();
        const provider = engine?.RegexProvider?.instance;
        if (!provider || typeof provider.get !== 'function' || patchedRegexProviders.has(provider)) {
            return;
        }

        const origGet = provider.get.bind(provider);
        const nativeReplace = RegExp.prototype[Symbol.replace];

        provider.get = function (regexString) {
            const regex = origGet(regexString);
            if (!regex || !(regex instanceof RegExp)) {
                return regex;
            }

            regex.__lpgHeavyStream = !promptOnlyRegexSources.has(regexString)
                && (heavyStreamRegexSources.has(regexString) || regex.source.length >= 1200);

            if (patchedRegexes.has(regex)) {
                return regex;
            }

            let spec;
            if (requiredLiteralCache.has(regexString)) {
                spec = requiredLiteralCache.get(regexString);
            } else {
                spec = extractRequiredLiterals(regex.source);
                if (requiredLiteralCache.size >= 1500) {
                    requiredLiteralCache.clear();
                }
                requiredLiteralCache.set(regexString, spec);
            }

            const icase = regex.ignoreCase;
            const hasSpec = Boolean(spec && spec.literals.length > 0);
            const minLen = hasSpec ? spec.minLen : 0;
            const matchLiterals = hasSpec
                ? (icase ? spec.literals.map((l) => l.toLowerCase()) : spec.literals)
                : null;
            const isSingle = Boolean(matchLiterals && matchLiterals.length === 1);
            const singleLit = isSingle ? matchLiterals[0] : null;

            Object.defineProperty(regex, Symbol.replace, {
                configurable: true,
                writable: true,
                value(target, replaceValue) {
                    if (typeof target === 'string') {
                        const settings = getSettings();
                        if (isActivelyStreaming && settings.streamLiteEnabled && this.__lpgHeavyStream) {
                            streamDeferredHit = true;
                            streamSkippedCount++;
                            return target;
                        }
                        if (hasSpec && settings.regexPrefilterEnabled) {
                            if (target.length < minLen) {
                                regexSkippedCount++;
                                return target;
                            }
                            const hay = icase ? lowerCache.get(target) : target;
                            if (isSingle) {
                                if (!hay.includes(singleLit)) {
                                    regexSkippedCount++;
                                    return target;
                                }
                            } else {
                                let foundAny = false;
                                for (let i = 0; i < matchLiterals.length; i++) {
                                    if (hay.includes(matchLiterals[i])) {
                                        foundAny = true;
                                        break;
                                    }
                                }
                                if (!foundAny) {
                                    regexSkippedCount++;
                                    return target;
                                }
                            }
                        }
                    }
                    return nativeReplace.call(this, target, replaceValue);
                },
            });

            patchedRegexes.add(regex);
            return regex;
        };

        patchedRegexProviders.add(provider);
        await syncHeavyStreamRegexCache();
    }

    /**
     * Actualiza el indicador del optimizador de Regex (Global, Personaje y Preset) en Extensiones.
     */
    async function refreshRegexStatsUI() {
        const statsEl = document.getElementById('lpg-regex-stats');
        if (!statsEl) return;

        const disableHeavyBtn = document.getElementById('lpg-regex-disable-heavy');
        const disallowAllBtn = document.getElementById('lpg-regex-disallow-all');
        const restoreAllBtn = document.getElementById('lpg-regex-restore-all');

        const engine = await getRegexEngine();
        if (!engine) {
            statsEl.classList.remove('lpg-warn');
            statsEl.textContent = 'Motor Regex no disponible en esta versión de SillyTavern.';
            [disableHeavyBtn, disallowAllBtn, restoreAllBtn].forEach((b) => { if (b) b.disabled = true; });
            return;
        }

        await syncHeavyStreamRegexCache();

        const getCount = (typeVal, allowedOnly) => {
            const list = engine.getScriptsByType?.(typeVal, { allowedOnly });
            return Array.isArray(list) ? list : [];
        };

        const globalActive = getCount(engine.SCRIPT_TYPES.GLOBAL, true).filter((s) => s && !s.disabled).length;
        const scopedActive = getCount(engine.SCRIPT_TYPES.SCOPED, true).filter((s) => s && !s.disabled).length;
        const presetAll = getCount(engine.SCRIPT_TYPES.PRESET, false);
        const apiId = engine.getCurrentPresetAPI?.();
        const presetName = engine.getCurrentPresetName?.();
        const presetAllowed = Boolean(apiId && presetName && engine.isPresetScriptsAllowed?.(apiId, presetName));
        const presetActive = presetAllowed ? presetAll.filter((s) => s && !s.disabled).length : 0;

        const activeAll = [
            ...getCount(engine.SCRIPT_TYPES.GLOBAL, true),
            ...getCount(engine.SCRIPT_TYPES.SCOPED, true),
            ...(presetAllowed ? presetAll : []),
        ].filter((s) => s && !s.disabled);

        const totalActive = activeAll.length;
        const heavyActive = activeAll.filter((s) => isHeavyDisplayRegex(s)).length;

        const hasPresetScripts = Boolean(apiId && presetName && presetAll.length > 0);
        [disableHeavyBtn, disallowAllBtn, restoreAllBtn].forEach((b) => {
            if (b) b.disabled = !hasPresetScripts;
        });

        statsEl.classList.toggle('lpg-warn', totalActive >= 30);

        const settings = getSettings();
        const extras = [];
        if (settings.regexPrefilterEnabled) extras.push(`Saltos rápidos: ${regexSkippedCount}`);
        if (settings.streamLiteEnabled) extras.push(`En streaming: ${streamSkippedCount}`);
        const extraSuffix = extras.length ? ` · ${extras.join(' · ')}` : '';
        const presetLabel = presetName
            ? (presetAllowed ? `Preset "${presetName}": ${presetActive}/${presetAll.length}` : `Preset "${presetName}": PAUSADOS`)
            : 'Sin preset activo';

        statsEl.textContent = `Regex activos: ${totalActive} (Global: ${globalActive}, Personaje: ${scopedActive}, ${presetLabel} · ${heavyActive} visuales pesados)${extraSuffix}.`;
    }

    async function disableHeavyPresetRegexes() {
        const engine = await getRegexEngine();
        if (!engine) return;

        const scripts = engine.getScriptsByType?.(engine.SCRIPT_TYPES.PRESET, { allowedOnly: false });
        if (!Array.isArray(scripts) || scripts.length === 0) {
            window.toastr?.info('El preset actual no tiene scripts Regex.', 'Lite Prompt Guard');
            return;
        }

        let disabledNow = 0;
        const updated = scripts.map((script) => {
            if (script && !script.disabled && isHeavyDisplayRegex(script)) {
                disabledNow++;
                return { ...script, disabled: true };
            }
            return script;
        });

        if (disabledNow > 0) {
            await engine.saveScriptsByType(updated, engine.SCRIPT_TYPES.PRESET);
        }

        await refreshRegexStatsUI();
        window.toastr?.success(
            disabledNow > 0
                ? `Se desactivaron ${disabledNow} Regex visuales pesados del preset.`
                : 'Los Regex visuales pesados del preset ya estaban desactivados.',
            'Lite Prompt Guard',
        );
    }

    async function disallowAllPresetRegexes() {
        const engine = await getRegexEngine();
        if (!engine) return;

        const apiId = engine.getCurrentPresetAPI?.();
        const presetName = engine.getCurrentPresetName?.();
        if (!apiId || !presetName) return;

        engine.disallowPresetScripts(apiId, presetName);
        await refreshRegexStatsUI();
        window.toastr?.info(`Regex del preset "${presetName}" pausados.`, 'Lite Prompt Guard');
    }

    async function restoreAllPresetRegexes() {
        const engine = await getRegexEngine();
        if (!engine) return;

        const apiId = engine.getCurrentPresetAPI?.();
        const presetName = engine.getCurrentPresetName?.();
        if (!apiId || !presetName) return;

        engine.allowPresetScripts(apiId, presetName);

        const scripts = engine.getScriptsByType?.(engine.SCRIPT_TYPES.PRESET, { allowedOnly: false });
        if (Array.isArray(scripts) && scripts.length > 0) {
            let restored = 0;
            const updated = scripts.map((script) => {
                if (script && script.disabled && isHeavyDisplayRegex(script)) {
                    restored++;
                    return { ...script, disabled: false };
                }
                return script;
            });
            if (restored > 0) {
                await engine.saveScriptsByType(updated, engine.SCRIPT_TYPES.PRESET);
            }
        }

        await refreshRegexStatsUI();
        window.toastr?.info(`Regex del preset "${presetName}" restaurados.`, 'Lite Prompt Guard');
    }

    function markStreamingActive() {
        isActivelyStreaming = true;
    }

    function resetStreamingState() {
        isActivelyStreaming = false;
        streamDeferredHit = false;
    }

    function clearLowerCache() {
        lowerCache.clear();
    }

    return {
        patchRegexProvider,
        syncHeavyStreamRegexCache,
        finishStreamingPass,
        refreshRegexStatsUI,
        disableHeavyPresetRegexes,
        disallowAllPresetRegexes,
        restoreAllPresetRegexes,
        markStreamingActive,
        resetStreamingState,
        clearLowerCache,
    };
}
