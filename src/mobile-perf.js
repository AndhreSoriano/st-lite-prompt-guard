import {
    CHAT_BOTTOM_SNAP_THRESHOLD_PX,
    CHAT_OPEN_LAST_MSG_TOP_OFFSET_PX,
    CHAT_OPEN_SCROLL_STABILIZE_MS,
    CHAT_RESUME_SCROLL_STABILIZE_MS,
    CHAT_USER_INPUT_WINDOW_MS,
    DEHYDRATE_KEEP_RECENT,
    DEHYDRATE_MIN_CHILDREN,
    DEHYDRATE_MIN_HTML_LEN,
    IDLE_TIMEOUT_MS,
    OLD_MESSAGE_KEEP_COUNT,
    RECENT_EAGER_IMAGE_MESSAGES,
} from './constants.js';

function isMesElement(el) {
    if (!el) return false;
    if (el.classList && typeof el.classList.contains === 'function') {
        return el.classList.contains('mes');
    }
    return typeof el.matches === 'function' ? el.matches('.mes') : false;
}

/**
 * Determina en O(1) si un mensaje pertenece a los últimos N mensajes del chat
 * para evitar aplicar loading="lazy" en el tramo final visible al abrir.
 * @param {Element | null | undefined} mesEl
 * @param {number} [keepEagerCount]
 * @returns {boolean}
 */
export function isRecentTailMessage(mesEl, keepEagerCount = RECENT_EAGER_IMAGE_MESSAGES) {
    if (!mesEl || keepEagerCount <= 0) return false;
    let mesAfter = 0;
    let sibling = mesEl.nextElementSibling;
    while (sibling) {
        if (isMesElement(sibling)) {
            mesAfter++;
            if (mesAfter >= keepEagerCount) return false;
        }
        sibling = sibling.nextElementSibling;
    }
    return true;
}

/**
 * Calcula la posición scrollTop objetivo al abrir o cambiar de chat.
 * @param {'bottom' | 'last_start' | 'off' | string} mode
 * @param {object} metrics
 * @returns {number | null}
 */
export function computeChatOpenScrollTop(
    mode,
    {
        scrollHeight,
        clientHeight,
        currentScrollTop = 0,
        chatTop = 0,
        lastMesTop = null,
        topOffset = CHAT_OPEN_LAST_MSG_TOP_OFFSET_PX,
    },
) {
    if (mode !== 'bottom' && mode !== 'last_start') return null;
    const maxScrollTop = Math.max(0, scrollHeight - clientHeight);
    if (mode === 'bottom' || typeof lastMesTop !== 'number' || !Number.isFinite(lastMesTop)) {
        return maxScrollTop;
    }
    const rawTarget = currentScrollTop + (lastMesTop - chatTop) - topOffset;
    return Math.max(0, Math.min(maxScrollTop, Math.round(rawTarget)));
}

/**
 * Calcula la posición scrollTop a restaurar tras minimizar/reanudar la app o un resize móvil.
 * Devuelve null si el usuario estaba arriba intencionalmente o si la posición sigue estable.
 * @param {{ wasAtBottom?: boolean, distanceFromBottom?: number, scrollTop?: number, anchorMesId?: string | null, anchorOffset?: number } | null} snapshot
 * @param {{ scrollHeight: number, clientHeight: number, currentScrollTop?: number, chatTop?: number, anchorMesTop?: number | null }} currentMetrics
 * @returns {number | null}
 */
export function computeRestoredScrollTop(snapshot, currentMetrics) {
    if (!snapshot || !currentMetrics) return null;

    const maxScrollTop = Math.max(0, currentMetrics.scrollHeight - currentMetrics.clientHeight);
    const currentScrollTop = currentMetrics.currentScrollTop || 0;

    if (snapshot.wasAtBottom) {
        const target = Math.max(0, Math.min(maxScrollTop, Math.round(maxScrollTop - (snapshot.distanceFromBottom || 0))));
        return Math.abs(currentScrollTop - target) > 4 ? target : null;
    }

    if ((snapshot.scrollTop || 0) <= 10) {
        return null;
    }

    let target;
    if (typeof currentMetrics.anchorMesTop === 'number' && Number.isFinite(currentMetrics.anchorMesTop)) {
        const raw = currentScrollTop + (currentMetrics.anchorMesTop - (currentMetrics.chatTop || 0)) + (snapshot.anchorOffset || 0);
        target = Math.max(0, Math.min(maxScrollTop, Math.round(raw)));
    } else {
        target = Math.max(0, Math.min(maxScrollTop, Math.round(snapshot.scrollTop)));
    }

    return (currentScrollTop <= 10 || Math.abs(currentScrollTop - target) > 24) ? target : null;
}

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
    let observedDehydrateSet = new WeakSet();
    const dehydratedMap = new Map();

    let chatObserver = null;
    let dehydrateObserver = null;
    let chatMaintenanceFrameId = null;
    let maintenanceDeferredDuringStream = false;

    let openScrollRafId = null;
    let openScrollResizeObserver = null;
    let openScrollTimers = [];
    let openScrollCleanupInteraction = null;

    let lastKnownScroll = null;
    let lastUserScrollInputAt = 0;
    let scrollAnchorTimer = null;
    let boundScrollChatEl = null;
    let resumeScrollRafId = null;
    let resumeScrollTimers = [];
    let resumeScrollCleanup = null;
    let isRestoringScroll = false;

    let idleTimer = null;
    let wakeLockSafetyTimer = null;
    let activeWakeLock = null;
    let idlePowerListenersBound = false;
    let isGenerationActive = false;

    function applyLazyImagesIn(root) {
        if (!getSettings().lazyImagesEnabled || !root || !(root instanceof Element || root instanceof Document)) return;
        const chat = document.getElementById('chat');
        const imgs = root.querySelectorAll('img');
        for (let i = 0; i < imgs.length; i++) {
            const img = imgs[i];
            if (processedLazyImgSet.has(img)) continue;
            if (img.decoding !== 'async') img.decoding = 'async';
            if (chat && chat.contains(img)) {
                const mes = img.closest('.mes');
                if (mes && isRecentTailMessage(mes, RECENT_EAGER_IMAGE_MESSAGES)) {
                    continue;
                }
            }
            if (img.loading !== 'lazy') img.loading = 'lazy';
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
            if (document.hidden || document.documentElement?.style?.position === 'fixed') return;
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
            bindChatScrollTracker(chat);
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

    function isPositionFixedHackActive() {
        return Boolean(
            document.documentElement?.style?.position === 'fixed'
            || document.body?.style?.position === 'absolute',
        );
    }

    function findVisibleAnchorMessage(chat, chatTop) {
        const messages = chat.querySelectorAll(':scope > .mes');
        if (messages.length === 0) return { anchorMesId: null, anchorOffset: 0 };

        let lo = 0;
        let hi = messages.length - 1;
        let foundIdx = -1;
        let foundRect = null;

        while (lo <= hi) {
            const mid = (lo + hi) >> 1;
            const rect = messages[mid].getBoundingClientRect();
            if (rect.bottom > chatTop + 8) {
                foundIdx = mid;
                foundRect = rect;
                hi = mid - 1;
            } else {
                lo = mid + 1;
            }
        }

        if (foundIdx === -1 || !foundRect) {
            return { anchorMesId: null, anchorOffset: 0 };
        }

        return {
            anchorMesId: messages[foundIdx].getAttribute('mesid'),
            anchorOffset: chatTop - foundRect.top,
        };
    }

    function updateScrollSnapshotNow(includeAnchor = false) {
        if (isPositionFixedHackActive()) return;
        const chat = document.getElementById('chat');
        if (!chat || chat.scrollHeight <= chat.clientHeight + 20) return;

        const scrollTop = chat.scrollTop;
        const scrollHeight = chat.scrollHeight;
        const clientHeight = chat.clientHeight;

        if (
            scrollTop <= 2
            && lastKnownScroll
            && lastKnownScroll.scrollTop > 50
            && (performance.now() - lastUserScrollInputAt) > CHAT_USER_INPUT_WINDOW_MS
        ) {
            return;
        }

        const distanceFromBottom = Math.max(0, scrollHeight - clientHeight - scrollTop);
        const wasAtBottom = distanceFromBottom <= CHAT_BOTTOM_SNAP_THRESHOLD_PX;

        let anchorMesId = null;
        let anchorOffset = 0;
        if (includeAnchor && !wasAtBottom && scrollTop > 20) {
            const anchor = findVisibleAnchorMessage(chat, chat.getBoundingClientRect().top);
            anchorMesId = anchor.anchorMesId;
            anchorOffset = anchor.anchorOffset;
        } else if (!wasAtBottom && lastKnownScroll && Math.abs(lastKnownScroll.scrollTop - scrollTop) <= 4) {
            anchorMesId = lastKnownScroll.anchorMesId;
            anchorOffset = lastKnownScroll.anchorOffset;
        }

        lastKnownScroll = {
            wasAtBottom,
            distanceFromBottom,
            scrollTop,
            anchorMesId,
            anchorOffset,
        };
    }

    function captureChatScrollSnapshot(includeAnchor = false) {
        if (isRestoringScroll) return;
        updateScrollSnapshotNow(includeAnchor);
    }

    function bindChatScrollTracker(chat) {
        if (!chat || boundScrollChatEl === chat) return;
        boundScrollChatEl = chat;

        const markUserInput = () => {
            lastUserScrollInputAt = performance.now();
        };
        const passiveOpts = { passive: true };
        chat.addEventListener('touchstart', markUserInput, passiveOpts);
        chat.addEventListener('touchmove', markUserInput, passiveOpts);
        chat.addEventListener('wheel', markUserInput, passiveOpts);
        chat.addEventListener('pointerdown', markUserInput, passiveOpts);

        chat.addEventListener('scroll', () => {
            if (document.hidden || isRestoringScroll || isPositionFixedHackActive()) return;
            captureChatScrollSnapshot(false);
            if (scrollAnchorTimer !== null) clearTimeout(scrollAnchorTimer);
            scrollAnchorTimer = setTimeout(() => {
                scrollAnchorTimer = null;
                if (!document.hidden && !isRestoringScroll && !isPositionFixedHackActive()) {
                    captureChatScrollSnapshot(true);
                }
            }, 180);
        }, passiveOpts);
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
            if (document.hidden) {
                captureChatScrollSnapshot(true);
            } else {
                resetIdleTimer();
                if (isGenerationActive) {
                    acquireGenerationWakeLock();
                }
                restoreChatScrollAfterResume();
            }
            syncIdlePowerState();
        });

        window.addEventListener('pagehide', () => captureChatScrollSnapshot(true));
        document.addEventListener('freeze', () => captureChatScrollSnapshot(true));

        window.addEventListener('pageshow', () => {
            if (!document.hidden) restoreChatScrollAfterResume();
        });
        document.addEventListener('resume', () => {
            if (!document.hidden) restoreChatScrollAfterResume();
        });

        const onViewportResize = () => {
            if (!document.hidden && lastKnownScroll) {
                restoreChatScrollAfterResume();
            }
        };
        window.addEventListener('resize', onViewportResize, { passive: true });
        window.visualViewport?.addEventListener('resize', onViewportResize, { passive: true });

        syncIdlePowerState();
        resetIdleTimer();
    }

    function cancelOpenScrollStabilizer() {
        if (openScrollRafId !== null) {
            cancelAnimationFrame(openScrollRafId);
            openScrollRafId = null;
        }
        if (openScrollResizeObserver) {
            openScrollResizeObserver.disconnect();
            openScrollResizeObserver = null;
        }
        for (let i = 0; i < openScrollTimers.length; i++) {
            clearTimeout(openScrollTimers[i]);
        }
        openScrollTimers = [];
        if (openScrollCleanupInteraction) {
            openScrollCleanupInteraction();
            openScrollCleanupInteraction = null;
        }
    }

    function cancelResumeScrollStabilizer() {
        if (resumeScrollRafId !== null) {
            cancelAnimationFrame(resumeScrollRafId);
            resumeScrollRafId = null;
        }
        for (let i = 0; i < resumeScrollTimers.length; i++) {
            clearTimeout(resumeScrollTimers[i]);
        }
        resumeScrollTimers = [];
        if (resumeScrollCleanup) {
            resumeScrollCleanup();
            resumeScrollCleanup = null;
        }
    }

    function applyOpenScrollPositionNow(mode) {
        const chat = document.getElementById('chat');
        const messages = chat?.querySelectorAll(':scope > .mes');
        if (!chat || !messages || messages.length === 0) return false;

        const scrollHeight = chat.scrollHeight;
        const clientHeight = chat.clientHeight;
        let target;

        if (mode === 'last_start') {
            const lastMes = messages[messages.length - 1];
            const chatRect = chat.getBoundingClientRect();
            const lastRect = lastMes.getBoundingClientRect();
            target = computeChatOpenScrollTop(mode, {
                scrollHeight,
                clientHeight,
                currentScrollTop: chat.scrollTop,
                chatTop: chatRect.top,
                lastMesTop: lastRect.top,
            });
        } else {
            target = computeChatOpenScrollTop(mode, { scrollHeight, clientHeight });
        }

        if (target !== null && Math.abs(chat.scrollTop - target) > 1) {
            isRestoringScroll = true;
            chat.scrollTop = target;
            requestAnimationFrame(() => {
                isRestoringScroll = false;
            });
        }
        updateScrollSnapshotNow(true);
        return true;
    }

    function applyRestoredScrollNow() {
        if (document.hidden || isPositionFixedHackActive()) return false;
        const chat = document.getElementById('chat');
        const messages = chat?.querySelectorAll(':scope > .mes');
        if (!chat || !messages || messages.length === 0) return false;

        if (!lastKnownScroll) {
            if (chat.scrollTop <= 10 && getSettings().chatOpenScrollMode !== 'off') {
                return applyOpenScrollPositionNow(getSettings().chatOpenScrollMode);
            }
            return false;
        }

        const scrollHeight = chat.scrollHeight;
        const clientHeight = chat.clientHeight;
        const currentScrollTop = chat.scrollTop;
        let chatTop = 0;
        let anchorMesTop = null;

        if (!lastKnownScroll.wasAtBottom && lastKnownScroll.anchorMesId !== null) {
            const rawId = String(lastKnownScroll.anchorMesId);
            const escapedId = typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(rawId) : rawId;
            const anchorEl = chat.querySelector(`:scope > .mes[mesid="${escapedId}"]`);
            if (anchorEl) {
                chatTop = chat.getBoundingClientRect().top;
                anchorMesTop = anchorEl.getBoundingClientRect().top;
            }
        }

        const target = computeRestoredScrollTop(lastKnownScroll, {
            scrollHeight,
            clientHeight,
            currentScrollTop,
            chatTop,
            anchorMesTop,
        });

        if (target !== null) {
            isRestoringScroll = true;
            chat.scrollTop = target;
            requestAnimationFrame(() => {
                isRestoringScroll = false;
            });
        }
        return true;
    }

    function restoreChatScrollAfterResume() {
        if (isStreaming()) return;
        cancelResumeScrollStabilizer();

        const chat = document.getElementById('chat');
        if (!chat) return;

        const onUserInteract = () => {
            lastUserScrollInputAt = performance.now();
            cancelResumeScrollStabilizer();
        };
        const opts = { passive: true };
        chat.addEventListener('touchstart', onUserInteract, opts);
        chat.addEventListener('wheel', onUserInteract, opts);
        chat.addEventListener('pointerdown', onUserInteract, opts);
        resumeScrollCleanup = () => {
            chat.removeEventListener('touchstart', onUserInteract, opts);
            chat.removeEventListener('wheel', onUserInteract, opts);
            chat.removeEventListener('pointerdown', onUserInteract, opts);
        };

        resumeScrollRafId = requestAnimationFrame(() => {
            resumeScrollRafId = requestAnimationFrame(() => {
                resumeScrollRafId = null;
                applyRestoredScrollNow();
            });
        });

        resumeScrollTimers.push(
            setTimeout(() => applyRestoredScrollNow(), 90),
            setTimeout(() => applyRestoredScrollNow(), 240),
            setTimeout(() => applyRestoredScrollNow(), 450),
            setTimeout(() => cancelResumeScrollStabilizer(), CHAT_RESUME_SCROLL_STABILIZE_MS),
        );
    }

    function scrollChatOnOpen() {
        cancelOpenScrollStabilizer();
        cancelResumeScrollStabilizer();
        const mode = getSettings().chatOpenScrollMode;
        if (!mode || mode === 'off') return;

        const chat = document.getElementById('chat');
        if (!chat) return;

        bindChatScrollTracker(chat);

        const onUserInteract = () => {
            lastUserScrollInputAt = performance.now();
            cancelOpenScrollStabilizer();
        };
        const opts = { passive: true };
        chat.addEventListener('touchstart', onUserInteract, opts);
        chat.addEventListener('wheel', onUserInteract, opts);
        chat.addEventListener('pointerdown', onUserInteract, opts);
        openScrollCleanupInteraction = () => {
            chat.removeEventListener('touchstart', onUserInteract, opts);
            chat.removeEventListener('wheel', onUserInteract, opts);
            chat.removeEventListener('pointerdown', onUserInteract, opts);
        };

        openScrollRafId = requestAnimationFrame(() => {
            openScrollRafId = null;
            collapseOldReasoningBlocks();
            trimOldChatMessages();
            const currentMode = getSettings().chatOpenScrollMode;
            if (!currentMode || currentMode === 'off') return;

            const messages = chat.querySelectorAll(':scope > .mes');
            if (messages.length === 0) return;

            if (currentMode === 'last_start' && chat.scrollTop === 0) {
                isRestoringScroll = true;
                chat.scrollTop = chat.scrollHeight;
                openScrollRafId = requestAnimationFrame(() => {
                    openScrollRafId = null;
                    isRestoringScroll = false;
                    applyOpenScrollPositionNow(getSettings().chatOpenScrollMode);
                });
            } else {
                applyOpenScrollPositionNow(currentMode);
            }

            if (typeof ResizeObserver === 'function') {
                openScrollResizeObserver = new ResizeObserver(() => {
                    applyOpenScrollPositionNow(getSettings().chatOpenScrollMode);
                });
                openScrollResizeObserver.observe(chat);
                const startIdx = Math.max(0, messages.length - 2);
                for (let i = startIdx; i < messages.length; i++) {
                    openScrollResizeObserver.observe(messages[i]);
                }
            }
        });

        openScrollTimers.push(
            setTimeout(() => applyOpenScrollPositionNow(getSettings().chatOpenScrollMode), 150),
            setTimeout(() => applyOpenScrollPositionNow(getSettings().chatOpenScrollMode), 400),
            setTimeout(() => applyOpenScrollPositionNow(getSettings().chatOpenScrollMode), 800),
            setTimeout(() => applyOpenScrollPositionNow(getSettings().chatOpenScrollMode), 1120),
            setTimeout(() => cancelOpenScrollStabilizer(), CHAT_OPEN_SCROLL_STABILIZE_MS),
        );
    }

    function onGenerationStarted() {
        cancelOpenScrollStabilizer();
        cancelResumeScrollStabilizer();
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
        cancelOpenScrollStabilizer();
        cancelResumeScrollStabilizer();
        if (scrollAnchorTimer !== null) {
            clearTimeout(scrollAnchorTimer);
            scrollAnchorTimer = null;
        }
        lastKnownScroll = null;
        isGenerationActive = false;
        maintenanceDeferredDuringStream = false;
        releaseGenerationWakeLock();
        if (dehydrateObserver) {
            dehydrateObserver.disconnect();
            observedDehydrateSet = new WeakSet();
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
        scrollChatOnOpen,
        cancelOpenScrollStabilizer,
        restoreChatScrollAfterResume,
        cancelResumeScrollStabilizer,
        releaseGenerationWakeLock,
        getPerfSnapshot,
    };
}
