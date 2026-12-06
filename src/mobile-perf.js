import {
    DEHYDRATE_KEEP_RECENT,
    DEHYDRATE_MIN_CHILDREN,
    DEHYDRATE_MIN_HTML_LEN,
    IDLE_TIMEOUT_MS,
    OLD_MESSAGE_KEEP_COUNT,
} from './constants.js';

/**
 * Crea el controlador de rendimiento móvil:
 * - Mantenimiento O(1) con WeakSets (pausado durante streaming).
 * - Deshidratación real de DOM para mensajes antiguos (>30 fuera de pantalla) vía IntersectionObserver.
 * - Carga diferida de imágenes, auto-colapso de thinking, compactación >25, modo reposo visual y WakeLock.
 */
export function createMobilePerf({ getSettings, isStreaming = () => false }) {
    const lazyObservers = new Map();
    const processedReasoningSet = new WeakSet();
    const processedLazyImgSet = new WeakSet();
    const observedDehydrateSet = new WeakSet();
    const dehydratedMap = new Map();

    let chatObserver = null;
    let dehydrateObserver = null;
    let chatMaintenanceFrameId = null;
    let maintenanceDeferredDuringStream = false;

    let idleTimer = null;
    let wakeLockSafetyTimer = null;
    let activeWakeLock = null;
    let idlePowerListenersBound = false;
    let isGenerationActive = false;

    function applyLazyImagesIn(root) {
        if (!getSettings().lazyImagesEnabled || !root || !(root instanceof Element || root instanceof Document)) return;
        const imgs = root.querySelectorAll('img');
        for (let i = 0; i < imgs.length; i++) {
            const img = imgs[i];
            if (processedLazyImgSet.has(img)) continue;
            if (img.loading !== 'lazy') img.loading = 'lazy';
            if (img.decoding !== 'async') img.decoding = 'async';
            processedLazyImgSet.add(img);
        }
    }

    function collapseReasoningInMessage(msg) {
        const openDetails = msg.querySelectorAll('.mes_reasoning_details[open], .mes_text details[open]');
        for (let j = 0; j < openDetails.length; j++) {
            openDetails[j].removeAttribute('open');
        }
    }

    function collapseOldReasoningBlocks() {
        if (!getSettings().autoCollapseReasoning) return;
        const chat = document.getElementById('chat');
        if (!chat) return;

        const messages = chat.querySelectorAll(':scope > .mes');
        const limit = messages.length - 1;
        for (let i = 0; i < limit; i++) {
            const msg = messages[i];
            if (processedReasoningSet.has(msg)) continue;
            collapseReasoningInMessage(msg);
            processedReasoningSet.add(msg);
        }
    }

    function trimOldChatMessages() {
        const chat = document.getElementById('chat');
        if (!chat) return;

        const enabled = getSettings().domTrimEnabled;
        const messages = chat.querySelectorAll(':scope > .mes');
        const cutoff = Math.max(0, messages.length - OLD_MESSAGE_KEEP_COUNT);

        for (let i = 0; i < messages.length; i++) {
            const shouldTrim = enabled && i < cutoff;
            const msg = messages[i];
            if (msg.classList.contains('lpg-old-mes') !== shouldTrim) {
                msg.classList.toggle('lpg-old-mes', shouldTrim);
            }
        }
    }

    function isMessageEligibleForDehydration(msg) {
        if (!getSettings().domDehydrationEnabled) return false;
        const chat = document.getElementById('chat');
        if (!chat || msg.parentElement !== chat) return false;

        const messages = chat.querySelectorAll(':scope > .mes');
        const cutoff = messages.length - DEHYDRATE_KEEP_RECENT;
        if (cutoff <= 0) return false;

        for (let i = 0; i < cutoff; i++) {
            if (messages[i] === msg) return true;
        }
        return false;
    }

    function tryDehydrateMessage(msg) {
        if (!msg || dehydratedMap.has(msg)) return;
        if (!isMessageEligibleForDehydration(msg)) return;
        if (msg.querySelector('textarea.edit_textarea')) return;
        if (document.activeElement && msg.contains(document.activeElement)) return;

        const mesText = msg.querySelector('.mes_text');
        if (!mesText) return;
        const html = mesText.innerHTML;
        if (mesText.childElementCount < DEHYDRATE_MIN_CHILDREN && html.length < DEHYDRATE_MIN_HTML_LEN) {
            return;
        }

        const height = mesText.offsetHeight;
        if (height <= 0) return;

        dehydratedMap.set(msg, { html, height });
        mesText.style.minHeight = `${Math.max(height, 40)}px`;
        mesText.innerHTML = '';
        msg.classList.add('lpg-dehydrated');
    }

    function rehydrateMessage(msg) {
        const saved = dehydratedMap.get(msg);
        if (!saved) return;

        const mesText = msg.querySelector('.mes_text');
        if (mesText) {
            mesText.innerHTML = saved.html;
            mesText.style.minHeight = '';
            applyLazyImagesIn(mesText);
            if (getSettings().autoCollapseReasoning) {
                collapseReasoningInMessage(msg);
            }
        }
        msg.classList.remove('lpg-dehydrated');
        dehydratedMap.delete(msg);
    }

    function rehydrateAll() {
        for (const msg of Array.from(dehydratedMap.keys())) {
            rehydrateMessage(msg);
        }
        dehydratedMap.clear();
    }

    function ensureDehydrateObserver() {
        if (dehydrateObserver || typeof IntersectionObserver !== 'function') return dehydrateObserver;
        dehydrateObserver = new IntersectionObserver((entries) => {
            for (let i = 0; i < entries.length; i++) {
                const entry = entries[i];
                if (entry.isIntersecting) {
                    rehydrateMessage(entry.target);
                } else if (getSettings().domDehydrationEnabled) {
                    tryDehydrateMessage(entry.target);
                }
            }
        }, { root: null, rootMargin: '900px 0px', threshold: 0 });
        return dehydrateObserver;
    }

    function syncDehydrationObservers() {
        const chat = document.getElementById('chat');
        if (!chat) return;

        if (!getSettings().domDehydrationEnabled) {
            rehydrateAll();
            return;
        }

        const observer = ensureDehydrateObserver();
        if (!observer) return;

        const messages = chat.querySelectorAll(':scope > .mes');
        const cutoff = Math.max(0, messages.length - DEHYDRATE_KEEP_RECENT);

        for (let i = 0; i < cutoff; i++) {
            const msg = messages[i];
            if (!observedDehydrateSet.has(msg)) {
                observedDehydrateSet.add(msg);
                observer.observe(msg);
            }
        }

        for (let i = cutoff; i < messages.length; i++) {
            const msg = messages[i];
            if (dehydratedMap.has(msg)) {
                rehydrateMessage(msg);
            }
        }
    }

    function scheduleChatMaintenance() {
        if (isStreaming()) {
            maintenanceDeferredDuringStream = true;
            return;
        }
        if (chatMaintenanceFrameId !== null) return;
        chatMaintenanceFrameId = requestAnimationFrame(() => {
            chatMaintenanceFrameId = null;
            if (isStreaming()) {
                maintenanceDeferredDuringStream = true;
                return;
            }
            collapseOldReasoningBlocks();
            trimOldChatMessages();
            syncDehydrationObservers();
            const chat = document.getElementById('chat');
            if (chat) applyLazyImagesIn(chat);
        });
    }

    function onMessageMutated(mesId) {
        const chat = document.getElementById('chat');
        if (chat && mesId !== undefined && mesId !== null && !Number.isNaN(Number(mesId))) {
            const msg = chat.querySelector(`:scope > .mes[mesid="${Number(mesId)}"]`);
            if (msg) {
                processedReasoningSet.delete(msg);
                rehydrateMessage(msg);
                const imgs = msg.querySelectorAll('img');
                for (let i = 0; i < imgs.length; i++) {
                    processedLazyImgSet.delete(imgs[i]);
                }
            }
        }
        scheduleChatMaintenance();
    }

    function observeLazyElement(elementId) {
        const el = document.getElementById(elementId);
        if (!el) return;

        const existing = lazyObservers.get(elementId);
        if (existing) existing.disconnect();

        const observer = new MutationObserver((mutations) => {
            if (!getSettings().lazyImagesEnabled) return;
            for (const m of mutations) {
                for (const node of m.addedNodes) {
                    if (node instanceof Element) applyLazyImagesIn(node);
                }
            }
        });
        observer.observe(el, { childList: true, subtree: false });
        lazyObservers.set(elementId, observer);
        applyLazyImagesIn(el);
    }

    function observeLazyContainers() {
        const chat = document.getElementById('chat');
        if (chat) {
            if (chatObserver) chatObserver.disconnect();
            chatObserver = new MutationObserver((mutations) => {
                if (getSettings().lazyImagesEnabled && !isStreaming()) {
                    for (const m of mutations) {
                        for (const node of m.addedNodes) {
                            if (node instanceof Element) applyLazyImagesIn(node);
                        }
                    }
                }
                if (getSettings().autoCollapseReasoning || getSettings().domTrimEnabled || getSettings().domDehydrationEnabled) {
                    scheduleChatMaintenance();
                }
            });
            chatObserver.observe(chat, { childList: true, subtree: false });
            applyLazyImagesIn(chat);
            collapseOldReasoningBlocks();
            trimOldChatMessages();
            syncDehydrationObservers();
        }

        for (const id of ['rm_print_characters_block', 'user_avatar_block', 'HotSwapWrapper']) {
            observeLazyElement(id);
        }
    }

    function syncIdlePowerState() {
        const enabled = getSettings().idlePowerSaveEnabled;
        const root = document.documentElement;
        if (!enabled) {
            if (idleTimer !== null) {
                clearTimeout(idleTimer);
                idleTimer = null;
            }
            root.classList.remove('lpg-idle', 'lpg-tab-hidden');
            return;
        }

        root.classList.toggle('lpg-tab-hidden', Boolean(document.hidden));
    }

    function resetIdleTimer() {
        const root = document.documentElement;
        if (root.classList.contains('lpg-idle')) {
            root.classList.remove('lpg-idle');
        }
        if (idleTimer !== null) {
            clearTimeout(idleTimer);
            idleTimer = null;
        }
        if (!getSettings().idlePowerSaveEnabled || document.hidden) return;

        idleTimer = setTimeout(() => {
            idleTimer = null;
            if (getSettings().idlePowerSaveEnabled) {
                document.documentElement.classList.add('lpg-idle');
            }
        }, IDLE_TIMEOUT_MS);
    }

    async function acquireGenerationWakeLock() {
        if (!getSettings().keepAwakeOnGenerate || document.hidden) return;
        if (!navigator.wakeLock || typeof navigator.wakeLock.request !== 'function') return;

        try {
            if (activeWakeLock) return;
            activeWakeLock = await navigator.wakeLock.request('screen');
            activeWakeLock.addEventListener?.('release', () => {
                activeWakeLock = null;
            });
            if (wakeLockSafetyTimer !== null) clearTimeout(wakeLockSafetyTimer);
            wakeLockSafetyTimer = setTimeout(() => {
                wakeLockSafetyTimer = null;
                releaseGenerationWakeLock();
            }, 180000);
        } catch (_err) {
            // Ignorar silenciosamente si el navegador o nivel de batería rechaza el WakeLock
        }
    }

    async function releaseGenerationWakeLock() {
        if (wakeLockSafetyTimer !== null) {
            clearTimeout(wakeLockSafetyTimer);
            wakeLockSafetyTimer = null;
        }
        if (!activeWakeLock) return;
        const lock = activeWakeLock;
        activeWakeLock = null;
        try {
            await lock.release();
        } catch (_err) {
            // Ignorar errores al liberar
        }
    }

    function setupIdleAndWakeLockManager() {
        if (idlePowerListenersBound) return;
        idlePowerListenersBound = true;

        const onActivity = () => resetIdleTimer();
        window.addEventListener('pointerdown', onActivity, { passive: true });
        window.addEventListener('touchstart', onActivity, { passive: true });
        window.addEventListener('keydown', onActivity, { passive: true });
        window.addEventListener('wheel', onActivity, { passive: true });

        document.addEventListener('visibilitychange', () => {
            if (!document.hidden) {
                resetIdleTimer();
                if (isGenerationActive) {
                    acquireGenerationWakeLock();
                }
            }
            syncIdlePowerState();
        });

        syncIdlePowerState();
        resetIdleTimer();
    }

    function onGenerationStarted() {
        isGenerationActive = true;
        acquireGenerationWakeLock();
    }

    function onGenerationEnded() {
        isGenerationActive = false;
        releaseGenerationWakeLock();
        if (maintenanceDeferredDuringStream) {
            maintenanceDeferredDuringStream = false;
            scheduleChatMaintenance();
        }
    }

    function onChatChanged() {
        isGenerationActive = false;
        maintenanceDeferredDuringStream = false;
        releaseGenerationWakeLock();
        if (dehydrateObserver) {
            dehydrateObserver.disconnect();
        }
        dehydratedMap.clear();
        scheduleChatMaintenance();
    }

    function getPerfSnapshot() {
        const chat = document.getElementById('chat');
        const chatMessages = chat ? chat.querySelectorAll(':scope > .mes').length : 0;
        const chatDomNodes = chat ? chat.querySelectorAll('*').length : 0;
        const mem = typeof performance !== 'undefined' && performance.memory ? performance.memory : null;
        return {
            chatMessages,
            chatDomNodes,
            dehydratedCount: dehydratedMap.size,
            heapUsedMB: mem ? (mem.usedJSHeapSize / (1024 * 1024)).toFixed(1) : null,
            heapLimitMB: mem ? (mem.jsHeapSizeLimit / (1024 * 1024)).toFixed(0) : null,
        };
    }

    return {
        applyLazyImagesIn,
        collapseOldReasoningBlocks,
        trimOldChatMessages,
        rehydrateAll,
        onMessageMutated,
        scheduleChatMaintenance,
        observeLazyContainers,
        setupIdleAndWakeLockManager,
        syncIdlePowerState,
        resetIdleTimer,
        onGenerationStarted,
        onGenerationEnded,
        onChatChanged,
        releaseGenerationWakeLock,
        getPerfSnapshot,
    };
}
