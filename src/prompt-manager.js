import {
    RENDER_DEBOUNCE_MS,
    SEARCH_DEBOUNCE_MS,
    SECTION_DIVIDER_REGEX,
    SUBHEADER_REGEX,
} from './constants.js';

/**
 * Localiza el elemento de texto del nombre del prompt evitando tocar iconos FontAwesome (<span class="fa-...">).
 * @param {Element} nameWrap
 * @returns {Element | null}
 */
export function findPromptTitleElement(nameWrap) {
    if (!nameWrap) return null;
    const isFontAwesomeIcon = (el) => /\bfa(?:-[\w-]+)?\b/.test(el.className || '');

    const inspectEl = nameWrap.querySelector('.prompt-manager-inspect-action');
    if (inspectEl && !isFontAwesomeIcon(inspectEl)) {
        return inspectEl;
    }

    const candidates = nameWrap.querySelectorAll('a, span[title], span');
    for (let i = 0; i < candidates.length; i++) {
        const el = candidates[i];
        if (el.children.length === 0 && !isFontAwesomeIcon(el)) {
            return el;
        }
    }
    return null;
}

/**
 * Crea el controlador de PromptManager O(1), secciones colapsables, barra compacta y Render Guard.
 */
export function createPromptManagerController({ promptManager, getSettings, smartSave }) {
    const rowMetaCache = new WeakMap();
    const patchedPromptManagers = new WeakSet();
    const openSections = new Set();
    const promptOrderMap = new Map();

    let pmIndex = null;
    let pmIndexDirty = true;
    let cachedOrderArrayRef = null;
    let cachedOrderLength = -1;

    let initializedPresetSections = false;
    let onlyActiveFilter = false;
    let reorderMode = false;
    let origMakeDraggableRef = null;
    let deferredStructureDirty = false;
    let forceFullRender = false;

    let searchDebounceTimer = null;
    let renderDebouncedTimer = null;
    let sortableTimer = null;
    let visibilityFrameId = null;

    let containerObserver = null;
    let listObserver = null;
    let drawerObserver = null;
    let sectionClickBound = false;
    let editSaveBound = false;

    function isAiConfigPanelOpen() {
        const panel = document.getElementById('left-nav-panel');
        if (!panel) return true;
        return panel.classList.contains('openDrawer') && !panel.classList.contains('closedDrawer');
    }

    function hasRenderedPromptItems() {
        return Boolean(document.querySelector('#completion_prompt_manager_list > .completion_prompt_manager_prompt'));
    }

    function destroySortableIfActive() {
        const listEl = document.getElementById('completion_prompt_manager_list');
        if (!listEl || typeof window.jQuery !== 'function') return;

        const $list = window.jQuery(listEl);
        if ($list.hasClass('ui-sortable') || Boolean($list.data('ui-sortable') || $list.data('sortable'))) {
            try {
                $list.sortable('destroy');
            } catch (_) {
                // Ignorar si ya fue destruido parcialmente
            }
        }

        const leftoverHandles = listEl.querySelectorAll('.ui-sortable-handle');
        for (let i = 0; i < leftoverHandles.length; i++) {
            leftoverHandles[i].classList.remove('ui-sortable-handle');
        }
    }

    function syncSortableMode() {
        const reorderBtn = document.getElementById('lpg-reorder-mode');
        if (reorderBtn) {
            reorderBtn.classList.toggle('lpg-active', reorderMode);
            reorderBtn.setAttribute('aria-pressed', String(reorderMode));
        }

        if (!getSettings().fastToggle || reorderMode) {
            if (typeof origMakeDraggableRef === 'function') {
                origMakeDraggableRef();
                if (reorderMode && typeof window.jQuery === 'function') {
                    const $list = window.jQuery('#completion_prompt_manager_list');
                    if ($list.data('ui-sortable') || $list.data('sortable')) {
                        try {
                            $list.sortable('option', 'handle', '.drag-handle');
                        } catch (_) {
                            // Ignorar si aún no está inicializado
                        }
                    }
                }
            }
            return;
        }

        if (sortableTimer !== null) {
            clearTimeout(sortableTimer);
            sortableTimer = null;
        }
        destroySortableIfActive();
    }

    function getRowMeta(row, index) {
        let cached = rowMetaCache.get(row);
        if (cached !== undefined) return cached;

        const nameEl = row.querySelector('.completion_prompt_manager_prompt_name');
        const rawName = (nameEl?.dataset?.pmName || nameEl?.textContent || '').trim();
        const identifier = (row.dataset?.pmIdentifier || '').trim();
        const isSection = SECTION_DIVIDER_REGEX.test(rawName);
        const isSubheader = !isSection && SUBHEADER_REGEX.test(rawName);

        cached = {
            id: identifier || `lpg-row-${index}`,
            searchText: `${rawName} ${identifier}`.toLowerCase(),
            isSection,
            isSubheader,
        };
        rowMetaCache.set(row, cached);
        return cached;
    }

    function invalidatePmIndex() {
        pmIndexDirty = true;
    }

    function scheduleVisibilityUpdate() {
        if (visibilityFrameId !== null) {
            cancelAnimationFrame(visibilityFrameId);
        }
        visibilityFrameId = requestAnimationFrame(() => {
            visibilityFrameId = null;
            applyVisibilityNow();
        });
    }

    function buildPmIndex(listEl, settings) {
        const rows = listEl.querySelectorAll(':scope > .completion_prompt_manager_prompt');
        const entries = new Array(rows.length);
        const byRow = new WeakMap();
        const sections = [];
        const subheaders = [];

        let currentSection = null;
        let currentSubheader = null;
        let totalLeafPrompts = 0;

        for (let i = 0; i < rows.length; i++) {
            const row = rows[i];
            const meta = getRowMeta(row, i);
            const isEnabled = !row.classList.contains('completion_prompt_manager_prompt_disabled');
            const domSection = row.classList.contains('lpg-section');
            const domSubheader = row.classList.contains('lpg-subheader');
            const domOpen = row.classList.contains('lpg-open');
            const domBadge = row.getAttribute('data-lpg-badge');
            const domHidden = row.classList.contains('lpg-hidden');

            if (meta.isSection && settings.sectionsEnabled) {
                const entry = {
                    row,
                    meta,
                    section: null,
                    subheader: null,
                    isEnabled,
                    isSectionHeader: true,
                    isSubheaderRow: false,
                    domSection,
                    domSubheader,
                    domOpen,
                    domBadge,
                    domHidden,
                };
                currentSection = {
                    id: meta.id,
                    headerEntry: entry,
                    subheaders: [],
                    leafEntries: [],
                    memberEntries: [],
                    total: 0,
                    active: 0,
                    hasVisibleChild: false,
                };
                entry.section = currentSection;
                sections.push(currentSection);
                currentSubheader = null;
                entries[i] = entry;
                byRow.set(row, entry);
                continue;
            }

            if (meta.isSubheader && settings.sectionsEnabled) {
                const entry = {
                    row,
                    meta,
                    section: currentSection,
                    subheader: null,
                    isEnabled,
                    isSectionHeader: false,
                    isSubheaderRow: true,
                    domSection,
                    domSubheader,
                    domOpen,
                    domBadge,
                    domHidden,
                };
                currentSubheader = {
                    entry,
                    section: currentSection,
                    hasVisibleChild: false,
                };
                entry.subheader = currentSubheader;
                subheaders.push(currentSubheader);
                if (currentSection) {
                    currentSection.subheaders.push(currentSubheader);
                    currentSection.memberEntries.push(entry);
                }
                entries[i] = entry;
                byRow.set(row, entry);
                continue;
            }

            totalLeafPrompts++;
            if (currentSection) {
                currentSection.total++;
                if (isEnabled) currentSection.active++;
            }

            const entry = {
                row,
                meta,
                section: currentSection,
                subheader: currentSubheader,
                isEnabled,
                isSectionHeader: false,
                isSubheaderRow: false,
                domSection,
                domSubheader,
                domOpen,
                domBadge,
                domHidden,
            };
            if (currentSection) {
                currentSection.leafEntries.push(entry);
                currentSection.memberEntries.push(entry);
            }
            entries[i] = entry;
            byRow.set(row, entry);
        }

        if (!initializedPresetSections && sections.length > 0) {
            if (!settings.startCollapsed) {
                for (let i = 0; i < sections.length; i++) {
                    openSections.add(sections[i].id);
                }
            }
            initializedPresetSections = true;
        }

        pmIndex = {
            listEl,
            entries,
            byRow,
            sections,
            subheaders,
            totalLeafPrompts,
        };
        pmIndexDirty = false;
    }

    function applyVisibilityNow() {
        const settings = getSettings();
        const toolbar = document.getElementById('lpg-toolbar');
        const input = document.getElementById('lpg-prompt-search');
        const clearBtn = document.getElementById('lpg-search-clear');
        const countEl = document.getElementById('lpg-search-count');
        const activeBtn = document.getElementById('lpg-only-active');
        const listEl = document.getElementById('completion_prompt_manager_list');

        const query = (input?.value || '').trim().toLowerCase();
        const isFiltered = query.length > 0 || onlyActiveFilter;

        if (clearBtn) {
            clearBtn.classList.toggle('lpg-empty', query.length === 0);
        }
        if (activeBtn) {
            activeBtn.classList.toggle('lpg-active', onlyActiveFilter);
            activeBtn.setAttribute('aria-pressed', String(onlyActiveFilter));
        }

        if (!listEl) {
            pmIndex = null;
            pmIndexDirty = true;
            if (countEl) countEl.textContent = '';
            if (toolbar) toolbar.classList.add('lpg-no-sections');
            return;
        }

        if (pmIndexDirty || !pmIndex || pmIndex.listEl !== listEl) {
            buildPmIndex(listEl, settings);
        }

        const { entries, sections, subheaders, totalLeafPrompts } = pmIndex;

        if (toolbar) {
            toolbar.classList.toggle('lpg-no-sections', !settings.sectionsEnabled || sections.length === 0);
        }

        for (let i = 0; i < sections.length; i++) {
            sections[i].hasVisibleChild = false;
        }
        for (let i = 0; i < subheaders.length; i++) {
            subheaders[i].hasVisibleChild = false;
        }

        let visibleLeafPrompts = 0;
        for (let i = 0; i < entries.length; i++) {
            const entry = entries[i];
            if (entry.isSectionHeader || entry.isSubheaderRow) continue;

            let hide = false;
            if (isFiltered) {
                const matchesActive = !onlyActiveFilter || entry.isEnabled;
                const matchesQuery = query.length === 0 || entry.meta.searchText.includes(query);
                hide = !(matchesActive && matchesQuery);
            } else if (settings.sectionsEnabled && entry.section) {
                hide = !openSections.has(entry.section.id);
            }

            entry.nextHide = hide;
            if (!hide) {
                visibleLeafPrompts++;
                if (entry.section) entry.section.hasVisibleChild = true;
                if (entry.subheader) entry.subheader.hasVisibleChild = true;
            }
        }

        for (let i = 0; i < subheaders.length; i++) {
            const sub = subheaders[i];
            const entry = sub.entry;
            if (isFiltered) {
                const selfMatches = !onlyActiveFilter && query.length > 0 && entry.meta.searchText.includes(query);
                entry.nextHide = !(sub.hasVisibleChild || selfMatches);
            } else if (settings.sectionsEnabled && sub.section) {
                entry.nextHide = !openSections.has(sub.section.id);
            } else {
                entry.nextHide = false;
            }
        }

        for (let i = 0; i < sections.length; i++) {
            const sec = sections[i];
            const entry = sec.headerEntry;
            if (isFiltered) {
                const selfMatches = !onlyActiveFilter && query.length > 0 && entry.meta.searchText.includes(query);
                entry.nextHide = !(sec.hasVisibleChild || selfMatches);
            } else {
                entry.nextHide = false;
            }
        }

        for (let i = 0; i < entries.length; i++) {
            const entry = entries[i];
            const row = entry.row;

            if (entry.domSection !== entry.isSectionHeader) {
                entry.domSection = entry.isSectionHeader;
                row.classList.toggle('lpg-section', entry.isSectionHeader);
            }
            if (entry.domSubheader !== entry.isSubheaderRow) {
                entry.domSubheader = entry.isSubheaderRow;
                row.classList.toggle('lpg-subheader', entry.isSubheaderRow);
            }

            if (entry.isSectionHeader) {
                const isOpen = isFiltered || openSections.has(entry.section.id);
                if (entry.domOpen !== isOpen) {
                    entry.domOpen = isOpen;
                    row.classList.toggle('lpg-open', isOpen);
                }
                const badge = `${entry.section.active}/${entry.section.total}`;
                if (entry.domBadge !== badge) {
                    entry.domBadge = badge;
                    row.setAttribute('data-lpg-badge', badge);
                }
            } else {
                if (entry.domOpen) {
                    entry.domOpen = false;
                    row.classList.remove('lpg-open');
                }
                if (entry.domBadge !== null) {
                    entry.domBadge = null;
                    row.removeAttribute('data-lpg-badge');
                }
            }

            const hide = entry.nextHide;
            if (entry.domHidden !== hide) {
                entry.domHidden = hide;
                row.classList.toggle('lpg-hidden', hide);
            }
        }

        if (countEl) {
            countEl.textContent = isFiltered ? `${visibleLeafPrompts}/${totalLeafPrompts}` : '';
        }
    }

    function updateIndexForSingleToggle(row, newEnabled) {
        if (pmIndexDirty || !pmIndex || pmIndex.listEl !== row.parentElement) {
            scheduleVisibilityUpdate();
            return;
        }

        const entry = pmIndex.byRow.get(row);
        if (!entry) {
            scheduleVisibilityUpdate();
            return;
        }

        if (entry.isEnabled === newEnabled) return;
        entry.isEnabled = newEnabled;

        if (!entry.isSectionHeader && !entry.isSubheaderRow && entry.section) {
            entry.section.active += newEnabled ? 1 : -1;
            const headerEntry = entry.section.headerEntry;
            const badge = `${entry.section.active}/${entry.section.total}`;
            if (headerEntry.domBadge !== badge) {
                headerEntry.domBadge = badge;
                headerEntry.row.setAttribute('data-lpg-badge', badge);
            }
        }

        if (onlyActiveFilter) {
            applyVisibilityNow();
        }
    }

    function toggleSectionByRow(sectionRow) {
        const meta = getRowMeta(sectionRow, 0);
        let nowOpen;
        if (openSections.has(meta.id)) {
            openSections.delete(meta.id);
            nowOpen = false;
        } else {
            openSections.add(meta.id);
            nowOpen = true;
        }

        const query = (document.getElementById('lpg-prompt-search')?.value || '').trim();
        const isFiltered = query.length > 0 || onlyActiveFilter;

        if (!isFiltered && !pmIndexDirty && pmIndex && pmIndex.listEl === sectionRow.parentElement) {
            const headerEntry = pmIndex.byRow.get(sectionRow);
            if (headerEntry?.section) {
                if (headerEntry.domOpen !== nowOpen) {
                    headerEntry.domOpen = nowOpen;
                    sectionRow.classList.toggle('lpg-open', nowOpen);
                }
                const hide = !nowOpen;
                const members = headerEntry.section.memberEntries;
                for (let i = 0; i < members.length; i++) {
                    const m = members[i];
                    if (m.domHidden !== hide) {
                        m.domHidden = hide;
                        m.row.classList.toggle('lpg-hidden', hide);
                    }
                }
                return;
            }
        }

        scheduleVisibilityUpdate();
    }

    function setAllSectionsOpen(expand) {
        if (!expand) {
            openSections.clear();
            scheduleVisibilityUpdate();
            return;
        }

        const listEl = document.getElementById('completion_prompt_manager_list');
        if (!listEl) return;

        if (!pmIndexDirty && pmIndex && pmIndex.listEl === listEl) {
            const sections = pmIndex.sections;
            for (let i = 0; i < sections.length; i++) {
                openSections.add(sections[i].id);
            }
        } else {
            const rows = listEl.querySelectorAll(':scope > .completion_prompt_manager_prompt');
            for (let i = 0; i < rows.length; i++) {
                const meta = getRowMeta(rows[i], i);
                if (meta.isSection) {
                    openSections.add(meta.id);
                }
            }
        }
        scheduleVisibilityUpdate();
    }

    function getPromptOrderEntryFast(pm, promptId) {
        const activeChar = pm.activeCharacter
            ?? (pm.configuration?.promptOrder?.strategy === 'global' ? { id: pm.configuration.promptOrder.dummyId } : null);
        if (!activeChar) return null;

        const orderArr = pm.getPromptOrderForCharacter?.(activeChar);
        if (Array.isArray(orderArr)) {
            if (orderArr !== cachedOrderArrayRef || orderArr.length !== cachedOrderLength) {
                promptOrderMap.clear();
                for (let i = 0; i < orderArr.length; i++) {
                    const item = orderArr[i];
                    if (item && item.identifier) {
                        promptOrderMap.set(item.identifier, item);
                    }
                }
                cachedOrderArrayRef = orderArr;
                cachedOrderLength = orderArr.length;
            }
            const found = promptOrderMap.get(promptId);
            if (found) return found;
        }

        return pm.getPromptOrderEntry?.(activeChar, promptId) ?? null;
    }

    function handleInstantToggle(toggleEl, event) {
        if (!getSettings().fastToggle || !promptManager) return false;

        const row = toggleEl.closest('.completion_prompt_manager_prompt');
        const promptId = row?.dataset?.pmIdentifier;
        if (!promptId) return false;

        const entry = getPromptOrderEntryFast(promptManager, promptId);
        if (!entry) return false;

        event?.preventDefault?.();
        event?.stopPropagation?.();
        event?.stopImmediatePropagation?.();

        const counts = promptManager.tokenHandler?.getCounts?.();
        if (counts && counts[promptId] !== null) {
            counts[promptId] = null;
        }

        const enabled = !entry.enabled;
        entry.enabled = enabled;

        row.classList.toggle('completion_prompt_manager_prompt_disabled', !enabled);
        toggleEl.classList.toggle('fa-toggle-on', enabled);
        toggleEl.classList.toggle('fa-toggle-off', !enabled);

        const tokEl = row.querySelector('.prompt_manager_prompt_tokens');
        if (tokEl && tokEl.dataset.pmTokens !== '-') {
            tokEl.dataset.pmTokens = '-';
            tokEl.textContent = '-';
        }

        updateIndexForSingleToggle(row, enabled);
        smartSave.scheduleSmartSettingsSave();
        return true;
    }

    function wrapPromptManagerHandleToggle(pm) {
        if (!pm || typeof pm.handleToggle !== 'function' || pm.handleToggle.__lpgPatched) return;

        const origHandleToggle = pm.handleToggle.bind(pm);
        const wrappedHandleToggle = function (event) {
            if (getSettings().fastToggle) {
                const target = event?.target instanceof Element ? event.target : null;
                const toggleEl = target?.closest('.prompt-manager-toggle-action');
                if (toggleEl && handleInstantToggle(toggleEl, event)) {
                    return;
                }
            }
            return origHandleToggle(event);
        };
        wrappedHandleToggle.__lpgPatched = true;
        pm.handleToggle = wrappedHandleToggle;
    }

    function patchPromptManager() {
        if (!promptManager) return;

        wrapPromptManagerHandleToggle(promptManager);
        if (patchedPromptManagers.has(promptManager)) {
            syncSortableMode();
            return;
        }

        const origRender = promptManager.render.bind(promptManager);
        if (typeof promptManager.makeDraggable === 'function') {
            origMakeDraggableRef = promptManager.makeDraggable.bind(promptManager);
        }

        promptManager.render = function (afterTryGenerate = true) {
            const settings = getSettings();

            if (!forceFullRender && settings.deferHiddenRender && !isAiConfigPanelOpen()) {
                if (!hasRenderedPromptItems()) {
                    deferredStructureDirty = true;
                }
                return;
            }

            deferredStructureDirty = false;
            const effectiveDryRun = forceFullRender
                ? true
                : (settings.fastToggle ? false : afterTryGenerate);

            return origRender(effectiveDryRun);
        };

        promptManager.renderDebounced = function () {
            if (renderDebouncedTimer !== null) {
                clearTimeout(renderDebouncedTimer);
            }
            renderDebouncedTimer = setTimeout(() => {
                renderDebouncedTimer = null;
                const settings = getSettings();
                if (settings.deferHiddenRender && !isAiConfigPanelOpen() && hasRenderedPromptItems()) {
                    return;
                }
                promptManager.render(true);
            }, RENDER_DEBOUNCE_MS);
        };

        if (origMakeDraggableRef) {
            promptManager.makeDraggable = function () {
                if (!getSettings().fastToggle) {
                    return origMakeDraggableRef();
                }
                if (!reorderMode) {
                    destroySortableIfActive();
                    return;
                }
                if (sortableTimer !== null) {
                    clearTimeout(sortableTimer);
                }
                sortableTimer = setTimeout(() => {
                    sortableTimer = null;
                    if (!reorderMode) {
                        destroySortableIfActive();
                        return;
                    }
                    origMakeDraggableRef();
                    if (typeof window.jQuery === 'function') {
                        const $list = window.jQuery('#completion_prompt_manager_list');
                        if ($list.data('ui-sortable') || $list.data('sortable')) {
                            try {
                                $list.sortable('option', 'handle', '.drag-handle');
                            } catch (_) {
                                // Ignorar
                            }
                        }
                    }
                }, 100);
            };
        }

        patchedPromptManagers.add(promptManager);
        syncSortableMode();
    }

    function forceRecalculateTokens() {
        if (!promptManager) return;
        smartSave.flushPendingSettingsSave();
        patchPromptManager();
        forceFullRender = true;
        try {
            promptManager.render(true);
        } finally {
            forceFullRender = false;
        }
    }

    function observeDrawerOpen() {
        const panel = document.getElementById('left-nav-panel');
        if (!panel) return;

        smartSave.bindPanelInteractionTracker();

        if (drawerObserver) {
            drawerObserver.disconnect();
            drawerObserver = null;
        }

        drawerObserver = new MutationObserver(() => {
            if (!isAiConfigPanelOpen()) {
                smartSave.flushPendingSettingsSave();
                return;
            }
            if (deferredStructureDirty || !hasRenderedPromptItems()) {
                deferredStructureDirty = false;
                if (promptManager) {
                    promptManager.render(!getSettings().fastToggle);
                }
            }
        });
        drawerObserver.observe(panel, { attributes: true, attributeFilter: ['class'] });
    }

    function mountToolbar() {
        if (document.getElementById('lpg-toolbar')) return;

        const pmContainer = document.getElementById('completion_prompt_manager');
        if (!pmContainer || !pmContainer.parentElement) return;

        const toolbar = document.createElement('div');
        toolbar.id = 'lpg-toolbar';
        toolbar.className = 'lpg-no-sections';
        toolbar.innerHTML = `
            <input
                type="text"
                id="lpg-prompt-search"
                class="text_pole"
                placeholder="Buscar en Prompt Manager..."
                autocomplete="off"
                autocorrect="off"
                autocapitalize="off"
                spellcheck="false"
                aria-label="Buscar en Prompt Manager"
            />
            <span id="lpg-search-count" aria-live="polite"></span>
            <button type="button" id="lpg-search-clear" class="menu_button lpg-tool-btn lpg-empty" title="Limpiar búsqueda" aria-label="Limpiar búsqueda">&times;</button>
            <button type="button" id="lpg-only-active" class="menu_button lpg-tool-btn" aria-pressed="false" title="Mostrar solo prompts activos">Solo ON</button>
            <button type="button" id="lpg-expand-all" class="menu_button lpg-tool-btn lpg-sec-btn" title="Expandir todas las secciones" aria-label="Expandir secciones">+</button>
            <button type="button" id="lpg-collapse-all" class="menu_button lpg-tool-btn lpg-sec-btn" title="Colapsar todas las secciones" aria-label="Colapsar secciones">&minus;</button>
            <button type="button" id="lpg-reorder-mode" class="menu_button lpg-tool-btn" aria-pressed="false" title="Activar/desactivar arrastrar para reordenar módulos" aria-label="Reordenar módulos">&#8645;</button>
            <button type="button" id="lpg-recalc-tokens" class="menu_button lpg-tool-btn" title="Recalcular tokens del preset" aria-label="Recalcular tokens">&#8635;</button>
        `;

        pmContainer.parentElement.insertBefore(toolbar, pmContainer);

        const input = toolbar.querySelector('#lpg-prompt-search');
        const clearBtn = toolbar.querySelector('#lpg-search-clear');
        const activeBtn = toolbar.querySelector('#lpg-only-active');
        const expandBtn = toolbar.querySelector('#lpg-expand-all');
        const collapseBtn = toolbar.querySelector('#lpg-collapse-all');
        const reorderBtn = toolbar.querySelector('#lpg-reorder-mode');
        const recalcBtn = toolbar.querySelector('#lpg-recalc-tokens');

        input.addEventListener('input', () => {
            if (searchDebounceTimer !== null) {
                clearTimeout(searchDebounceTimer);
            }
            if (!input.value.trim()) {
                scheduleVisibilityUpdate();
                return;
            }
            searchDebounceTimer = setTimeout(() => {
                searchDebounceTimer = null;
                scheduleVisibilityUpdate();
            }, SEARCH_DEBOUNCE_MS);
        });

        input.addEventListener('keydown', (event) => {
            if (event.key === 'Escape' && input.value) {
                event.stopPropagation();
                input.value = '';
                scheduleVisibilityUpdate();
            }
        });

        clearBtn.addEventListener('click', () => {
            input.value = '';
            scheduleVisibilityUpdate();
            input.focus();
        });

        activeBtn.addEventListener('click', () => {
            onlyActiveFilter = !onlyActiveFilter;
            scheduleVisibilityUpdate();
        });

        expandBtn.addEventListener('click', () => setAllSectionsOpen(true));
        collapseBtn.addEventListener('click', () => setAllSectionsOpen(false));
        reorderBtn.addEventListener('click', () => {
            reorderMode = !reorderMode;
            syncSortableMode();
        });
        recalcBtn.addEventListener('click', forceRecalculateTokens);
        syncSortableMode();
    }

    function bindPromptManagerDelegatedClicks() {
        if (sectionClickBound) return;

        const pmContainer = document.getElementById('completion_prompt_manager');
        if (!pmContainer) return;

        pmContainer.addEventListener('click', (event) => {
            const target = event.target instanceof Element ? event.target : null;
            if (!target) return;

            const toggleEl = target.closest('.prompt-manager-toggle-action');
            if (toggleEl && handleInstantToggle(toggleEl, event)) {
                return;
            }

            if (!getSettings().sectionsEnabled) return;

            const sectionRow = target.closest('.completion_prompt_manager_prompt.lpg-section');
            if (!sectionRow) return;

            if (target.closest('.prompt_manager_prompt_controls, .drag-handle')) return;

            event.preventDefault();
            event.stopPropagation();

            toggleSectionByRow(sectionRow);
        }, true);

        sectionClickBound = true;
    }

    function bindInstantEditSave() {
        if (editSaveBound) return;

        const saveBtn = document.getElementById('completion_prompt_manager_popup_entry_form_save');
        if (!saveBtn) return;

        saveBtn.addEventListener('click', (event) => {
            if (!getSettings().fastToggle || !promptManager) return;

            const promptId = saveBtn.dataset?.pmPrompt;
            if (!promptId) return;

            const prompt = promptManager.getPromptById?.(promptId);
            if (!prompt) return;

            event.preventDefault();
            event.stopPropagation();
            event.stopImmediatePropagation();

            promptManager.updatePromptWithPromptEditForm?.(prompt);

            if (document.getElementById(`${promptId}_prompt`) && typeof promptManager.updateQuickEdit === 'function') {
                promptManager.updateQuickEdit(promptId, prompt);
            }

            promptManager.hidePopup?.();
            promptManager.clearEditForm?.();

            const listEl = document.getElementById('completion_prompt_manager_list');
            if (listEl) {
                const rows = listEl.querySelectorAll(':scope > .completion_prompt_manager_prompt');
                for (let i = 0; i < rows.length; i++) {
                    const row = rows[i];
                    if (row.dataset?.pmIdentifier !== promptId) continue;

                    const nameWrap = row.querySelector('.completion_prompt_manager_prompt_name');
                    if (nameWrap) {
                        const newName = prompt.name || '';
                        nameWrap.dataset.pmName = newName;
                        const titleEl = findPromptTitleElement(nameWrap);
                        if (titleEl) {
                            titleEl.textContent = newName;
                            titleEl.title = newName;
                        }
                    }
                    rowMetaCache.delete(row);
                    break;
                }
            }

            invalidatePmIndex();
            smartSave.scheduleSmartSettingsSave();
            scheduleVisibilityUpdate();
        }, true);

        editSaveBound = true;
    }

    function attachListObserver() {
        if (listObserver) {
            listObserver.disconnect();
            listObserver = null;
        }

        const listEl = document.getElementById('completion_prompt_manager_list');
        if (!listEl) return;

        invalidatePmIndex();
        listObserver = new MutationObserver(() => {
            invalidatePmIndex();
            syncSortableMode();
            scheduleVisibilityUpdate();
        });
        listObserver.observe(listEl, { childList: true, subtree: false });

        syncSortableMode();
        scheduleVisibilityUpdate();
    }

    function observePromptManager() {
        patchPromptManager();
        bindInstantEditSave();

        const pmContainer = document.getElementById('completion_prompt_manager');
        if (!pmContainer) return;

        bindPromptManagerDelegatedClicks();

        if (containerObserver) {
            containerObserver.disconnect();
            containerObserver = null;
        }

        containerObserver = new MutationObserver(() => {
            invalidatePmIndex();
            patchPromptManager();
            attachListObserver();
        });
        containerObserver.observe(pmContainer, { childList: true, subtree: false });

        attachListObserver();
    }

    function resetPresetState() {
        smartSave.flushPendingSettingsSave();
        if (!isAiConfigPanelOpen()) {
            deferredStructureDirty = true;
        }
        initializedPresetSections = false;
        openSections.clear();
        cachedOrderArrayRef = null;
        cachedOrderLength = -1;
        promptOrderMap.clear();
        invalidatePmIndex();
    }

    function markDeferredStructureDirty() {
        if (!isAiConfigPanelOpen()) {
            deferredStructureDirty = true;
        }
    }

    return {
        isAiConfigPanelOpen,
        patchPromptManager,
        observeDrawerOpen,
        mountToolbar,
        observePromptManager,
        bindInstantEditSave,
        scheduleVisibilityUpdate,
        invalidatePmIndex,
        setAllSectionsOpen,
        syncSortableMode,
        resetPresetState,
        markDeferredStructureDirty,
    };
}
