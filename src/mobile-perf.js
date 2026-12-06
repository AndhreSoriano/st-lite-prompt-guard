import { IDLE_TIMEOUT_MS, OLD_MESSAGE_KEEP_COUNT } from './constants.js';

/**
 * Crea el controlador de rendimiento móvil: carga diferida de imágenes, auto-colapso de thinking,
 * compactación de mensajes antiguos (>25), modo reposo visual y WakeLock durante generación.
 */
export function createMobilePerf({ getSettings }) {
    const lazyObservers = new Map();
    let chatObserver = null;
    let chatMaintenanceFrameId = null;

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
            if (img.loading !== 'lazy') img.loading = 'lazy';
            if (img.decoding !== 'async') img.decoding = 'async';
        }
    }

    function collapseOldReasoningBlocks() {
        if (!getSettings().autoCollapseReasoning) return;
        const chat = document.getElementById('chat');
        if (!chat) return;

        const messages = chat.querySelectorAll(':scope > .mes');
        const limit = messages.length - 1;
        for (let i = 0; i < limit; i++) {
            const openDetails = messages[i].querySelectorAll('.mes_reasoning_details[open], .mes_text details[open]');
            for (let j = 0; j < openDetails.length; j++) {
                openDetails[j].removeAttribute('open');
            }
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

    function scheduleChatMaintenance() {
        if (chatMaintenanceFrameId !== null) return;
        chatMaintenanceFrameId = requestAnimationFrame(() => {
            chatMaintenanceFrameId = null;
            collapseOldReasoningBlocks();
            trimOldChatMessages();
            const chat = document.getElementById('chat');
            if (chat) applyLazyImagesIn(chat);
        });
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
                if (getSettings().lazyImagesEnabled) {
                    for (const m of mutations) {
                        for (const node of m.addedNodes) {
                            if (node instanceof Element) applyLazyImagesIn(node);
                        }
                    }
                }
                if (getSettings().autoCollapseReasoning || getSettings().domTrimEnabled) {
                    scheduleChatMaintenance();
                }
            });
            chatObserver.observe(chat, { childList: true, subtree: false });
            applyLazyImagesIn(chat);
            collapseOldReasoningBlocks();
            trimOldChatMessages();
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
    }

    function onChatChanged() {
        isGenerationActive = false;
        releaseGenerationWakeLock();
        scheduleChatMaintenance();
    }

    return {
        applyLazyImagesIn,
        collapseOldReasoningBlocks,
        trimOldChatMessages,
        scheduleChatMaintenance,
        observeLazyContainers,
        setupIdleAndWakeLockManager,
        syncIdlePowerState,
        resetIdleTimer,
        onGenerationStarted,
        onGenerationEnded,
        onChatChanged,
        releaseGenerationWakeLock,
    };
}
