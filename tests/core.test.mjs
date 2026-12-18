import test from 'node:test';
import assert from 'node:assert/strict';

import {
    CHAT_OPEN_SCROLL_MODES,
    DEFAULT_SETTINGS,
    MAX_PREFILTER_BRANCHES,
    SECTION_DIVIDER_REGEX,
    SUBHEADER_REGEX,
} from '../src/constants.js';
import { createSettingsManager } from '../src/settings.js';
import {
    computeChatOpenScrollTop,
    computeRestoredScrollTop,
    isRecentTailMessage,
} from '../src/mobile-perf.js';
import { createRegexGuard } from '../src/regex-guard.js';
import {
    createLowerCache,
    createLruCache,
    extractRequiredLiterals,
    isHeavyDisplayRegex,
    unwrapOuterGroup,
} from '../src/regex-utils.js';
import { findPromptTitleElement } from '../src/prompt-manager.js';

test('DEFAULT_SETTINGS: incluye las 18 claves esperadas y modo chatOpenScrollMode válido', () => {
    const expectedBooleanKeys = [
        'sectionsEnabled',
        'startCollapsed',
        'deferHiddenRender',
        'fastToggle',
        'contentVisibilityEnabled',
        'gpuLiteEnabled',
        'lazyImagesEnabled',
        'autoCollapseReasoning',
        'cssGuardEnabled',
        'regexPrefilterEnabled',
        'streamLiteEnabled',
        'domTrimEnabled',
        'idlePowerSaveEnabled',
        'keepAwakeOnGenerate',
        'domDehydrationEnabled',
        'regexResultCacheEnabled',
        'profilerEnabled',
    ];
    const expectedKeys = [...expectedBooleanKeys, 'chatOpenScrollMode'];
    assert.deepEqual(Object.keys(DEFAULT_SETTINGS).sort(), expectedKeys.sort());
    for (const key of expectedBooleanKeys) {
        assert.equal(typeof DEFAULT_SETTINGS[key], 'boolean');
    }
    assert.equal(DEFAULT_SETTINGS.chatOpenScrollMode, 'bottom');
    assert.ok(CHAT_OPEN_SCROLL_MODES.includes(DEFAULT_SETTINGS.chatOpenScrollMode));
});

test('extractRequiredLiterals: extrae literal de patrón simple e ignora cuantificadores opcionales', () => {
    const res = extractRequiredLiterals('(?:foo)?<mental_state>[\\s\\S]*?</mental_state>');
    assert.deepEqual(res, {
        literals: ['</mental_state>'],
        minLen: '</mental_state>'.length,
    });
});

test('extractRequiredLiterals: soporta alternancias multi-rama A|B|C', () => {
    const res = extractRequiredLiterals('<tracker_ui>.*|<magpie>.*|<nemo_mp>.*');
    assert.deepEqual(res, {
        literals: ['<tracker_ui>', '<magpie>', '<nemo_mp>'],
        minLen: '<magpie>'.length,
    });
});

test('extractRequiredLiterals: desenvuelve grupo envolvente (?:A|B) con alternancias internas', () => {
    assert.equal(unwrapOuterGroup('(?:<tagAlpha>|<tagBeta>)'), '<tagAlpha>|<tagBeta>');
    const res = extractRequiredLiterals('(?:<tagAlpha>.*|<tagBeta>.*)');
    assert.deepEqual(res, {
        literals: ['<tagAlpha>', '<tagBeta>'],
        minLen: '<tagBeta>'.length,
    });
});

test('extractRequiredLiterals: no pre-filtra si una rama carece de literal >= 3 o es lookahead negativo', () => {
    assert.equal(extractRequiredLiterals('<tagAlpha>|.*'), null);
    assert.equal(extractRequiredLiterals('(?!forbidden)'), null);
    assert.equal(extractRequiredLiterals('(a)|(b)'), null);
});

test('isHeavyDisplayRegex: detecta visuales pesados y protege promptOnly y core runtime', () => {
    assert.equal(isHeavyDisplayRegex({ scriptName: 'Mental Projection v2', markdownOnly: true }), true);
    assert.equal(isHeavyDisplayRegex({ scriptName: 'Custom Card', markdownOnly: true, replaceString: '<style>.x{}</style>' }), true);
    assert.equal(isHeavyDisplayRegex({ scriptName: 'Long Display', placement: [0], findRegex: 'a'.repeat(1200) }), true);

    assert.equal(isHeavyDisplayRegex({ scriptName: 'Mental Projection', promptOnly: true, markdownOnly: true }), false);
    assert.equal(isHeavyDisplayRegex({ scriptName: 'Nemo Runtime Core', markdownOnly: true, findRegex: 'a'.repeat(1500) }), false);
    assert.equal(isHeavyDisplayRegex({ scriptName: 'Nemo Story Parser', markdownOnly: true, findRegex: 'a'.repeat(1500) }), false);
    assert.equal(isHeavyDisplayRegex({ scriptName: 'Nemo Commands', markdownOnly: true, findRegex: 'a'.repeat(1500) }), false);
});

test('createLowerCache: cachea y rota en ring buffer de tamaño fijo', () => {
    const cache = createLowerCache(2);
    assert.equal(cache.get('AbC'), 'abc');
    assert.equal(cache.get('DeF'), 'def');
    assert.equal(cache.get('AbC'), 'abc');
    assert.equal(cache.get('GhI'), 'ghi');
    cache.clear();
    assert.equal(cache.get('XyZ'), 'xyz');
});

test('createLruCache: promueve entradas usadas recientemente, expulsa la más antigua y lleva stats', () => {
    const lru = createLruCache(2);
    assert.equal(lru.get('k1'), undefined);
    lru.set('k1', 'v1');
    lru.set('k2', 'v2');
    assert.equal(lru.get('k1'), 'v1'); // Promueve k1; ahora k2 es la más antigua
    lru.set('k3', 'v3');               // Debe expulsar k2
    assert.equal(lru.get('k2'), undefined);
    assert.equal(lru.get('k1'), 'v1');
    assert.equal(lru.get('k3'), 'v3');
    assert.deepEqual(lru.getStats(), { size: 2, hits: 3, misses: 2 });
    lru.clear();
    assert.equal(lru.getStats().size, 0);
});

test('SECTION_DIVIDER_REGEX y SUBHEADER_REGEX: identifican divisores universales y subcabeceras', () => {
    for (const divider of ['=== CORE ===', '--- Section ---', '*** Rules ***', '═══ Style ═══', '━━━ Extra', '⭐─── Nemo ───']) {
        assert.equal(SECTION_DIVIDER_REGEX.test(divider), true, `Debería coincidir: ${divider}`);
    }
    assert.equal(SECTION_DIVIDER_REGEX.test('Normal System Prompt'), false);
    assert.equal(SUBHEADER_REGEX.test('<Core: Narrative>'), true);
    assert.equal(SUBHEADER_REGEX.test('Normal Prompt'), false);
});

test('findPromptTitleElement: evita el icono FontAwesome y devuelve el título real del prompt', () => {
    const faIcon = { className: 'fa-fw fa-solid fa-robot', children: [], title: 'System', textContent: '' };
    const titleLink = { className: 'prompt-manager-inspect-action', children: [], title: 'Old', textContent: 'Old' };

    const wrapWithLink = {
        querySelector: (sel) => (sel === '.prompt-manager-inspect-action' ? titleLink : null),
        querySelectorAll: () => [faIcon, titleLink],
    };
    assert.equal(findPromptTitleElement(wrapWithLink), titleLink);

    const spanTitle = { className: 'prompt_name_text', children: [], title: 'Old', textContent: 'Old' };
    const wrapFallback = {
        querySelector: () => null,
        querySelectorAll: () => [faIcon, spanTitle],
    };
    assert.equal(findPromptTitleElement(wrapFallback), spanTitle);

    const wrapIconOnly = {
        querySelector: () => null,
        querySelectorAll: () => [faIcon],
    };
    assert.equal(findPromptTitleElement(wrapIconOnly), null);
});

test('createSettingsManager: inicializa defaults, preserva modos válidos y corrige chatOpenScrollMode inválido', () => {
    const extSettings = {};
    const mgr = createSettingsManager(extSettings);

    const initial = mgr.getSettings();
    assert.equal(initial.chatOpenScrollMode, 'bottom');

    initial.chatOpenScrollMode = 'last_start';
    assert.equal(mgr.getSettings().chatOpenScrollMode, 'last_start');

    initial.chatOpenScrollMode = 'off';
    assert.equal(mgr.getSettings().chatOpenScrollMode, 'off');

    initial.chatOpenScrollMode = 'invalid_mode';
    assert.equal(mgr.getSettings().chatOpenScrollMode, 'bottom');
});

test('computeChatOpenScrollTop: calcula bottom, last_start, off y respeta límites del scroll', () => {
    assert.equal(
        computeChatOpenScrollTop('off', { scrollHeight: 5000, clientHeight: 800 }),
        null,
    );
    assert.equal(
        computeChatOpenScrollTop('bottom', { scrollHeight: 5000, clientHeight: 800 }),
        4200,
    );
    assert.equal(
        computeChatOpenScrollTop('bottom', { scrollHeight: 400, clientHeight: 800 }),
        0,
    );
    // Último mensaje largo (alto 1400px, empieza en y=3600 respecto al chat top=0 cuando scrollTop=0)
    assert.equal(
        computeChatOpenScrollTop('last_start', {
            scrollHeight: 5000,
            clientHeight: 800,
            currentScrollTop: 0,
            chatTop: 100,
            lastMesTop: 3700,
            topOffset: 6,
        }),
        3594,
    );
    // Último mensaje corto cerca del final -> se limita a maxScrollTop
    assert.equal(
        computeChatOpenScrollTop('last_start', {
            scrollHeight: 5000,
            clientHeight: 800,
            currentScrollTop: 4200,
            chatTop: 100,
            lastMesTop: 650,
            topOffset: 6,
        }),
        4200,
    );
    // Inicio muy arriba -> no baja de 0
    assert.equal(
        computeChatOpenScrollTop('last_start', {
            scrollHeight: 1200,
            clientHeight: 800,
            currentScrollTop: 0,
            chatTop: 100,
            lastMesTop: 102,
            topOffset: 6,
        }),
        0,
    );
});

test('isRecentTailMessage: detecta los últimos N mensajes .mes ignorando nodos auxiliares', () => {
    const makeNode = (isMes, next = null) => ({
        classList: { contains: (cls) => isMes && cls === 'mes' },
        nextElementSibling: next,
    });

    const msg5 = makeNode(true, null);
    const helper = makeNode(false, msg5);
    const msg4 = makeNode(true, helper);
    const msg3 = makeNode(true, msg4);
    const msg2 = makeNode(true, msg3);
    const msg1 = makeNode(true, msg2);

    assert.equal(isRecentTailMessage(msg5, 3), true);
    assert.equal(isRecentTailMessage(msg4, 3), true);
    assert.equal(isRecentTailMessage(msg3, 3), true);
    assert.equal(isRecentTailMessage(msg2, 3), false);
    assert.equal(isRecentTailMessage(msg1, 3), false);
    assert.equal(isRecentTailMessage(null, 3), false);
});

test('extractRequiredLiterals: soporta hasta MAX_PREFILTER_BRANCHES ramas y rechaza si se excede', () => {
    const branches15 = Array.from({ length: 15 }, (_, i) => `<tag_${i}>.*`).join('|');
    const res15 = extractRequiredLiterals(branches15);
    assert.ok(res15);
    assert.equal(res15.literals.length, 15);
    assert.equal(res15.minLen, '<tag_0>'.length);

    const branchesOver = Array.from({ length: MAX_PREFILTER_BRANCHES + 1 }, (_, i) => `<tag_${i}>.*`).join('|');
    assert.equal(extractRequiredLiterals(branchesOver), null);
});

test('createLruCache: respeta el presupuesto maxChars expulsando entradas antiguas', () => {
    const lru = createLruCache(10, 12);
    lru.set('a1', '1234'); // weight 6
    lru.set('b1', '5678'); // weight 6 -> total 12
    assert.equal(lru.getStats().size, 2);
    assert.equal(lru.getTotalChars(), 12);

    lru.set('c1', '9012'); // weight 6 -> debe expulsar a1
    assert.equal(lru.get('a1'), undefined);
    assert.equal(lru.get('b1'), '5678');
    assert.equal(lru.get('c1'), '9012');
    assert.equal(lru.getTotalChars(), 12);

    // Entrada que por sí sola supera maxChars no se guarda
    lru.set('hugeKey', 'hugeValue123');
    assert.equal(lru.get('hugeKey'), undefined);

    lru.clear();
    assert.equal(lru.getTotalChars(), 0);
});

test('createRegexGuard: no escribe en la caché LRU durante streaming para proteger swipes', async () => {
    const provider = {
        get: () => new RegExp('<tag>([^<]+)</tag>', 'g'),
    };
    const mockEngine = {
        RegexProvider: { instance: provider },
        getRegexScripts: () => [],
    };
    const guard = createRegexGuard({
        getRegexEngine: async () => mockEngine,
        getSettings: () => ({
            regexPrefilterEnabled: true,
            regexResultCacheEnabled: true,
            streamLiteEnabled: true,
            profilerEnabled: false,
        }),
        stScript: {},
        onChatMaintenance: () => {},
    });

    await guard.patchRegexProvider();
    const rx = provider.get('<tag>([^<]+)</tag>');

    // 1. Texto final guardado normalmente en caché
    assert.equal('final <tag>swipe1</tag>'.replace(rx, '[$1]'), 'final [swipe1]');
    assert.equal(guard.getCacheStats().size, 1);

    // 2. Durante streaming no debe contaminar ni expulsar entradas de caché
    guard.markStreamingActive();
    assert.equal('stream <tag>tok1</tag>'.replace(rx, '[$1]'), 'stream [tok1]');
    assert.equal('stream <tag>tok2</tag>'.replace(rx, '[$1]'), 'stream [tok2]');
    assert.equal(guard.getCacheStats().size, 1);

    // 3. Al terminar streaming el swipe guardado sigue intacto y produce hit
    guard.resetStreamingState();
    assert.equal('final <tag>swipe1</tag>'.replace(rx, '[$1]'), 'final [swipe1]');
    assert.equal(guard.getCacheStats().hits, 1);
});

test('computeRestoredScrollTop: restaura fondo, ancla de lectura media y respeta intención del usuario', () => {
    // Sin snapshot -> null
    assert.equal(
        computeRestoredScrollTop(null, { scrollHeight: 5000, clientHeight: 800, currentScrollTop: 0 }),
        null,
    );

    // Estaba al fondo y Brave reseteó scrollTop a 0 -> vuelve al fondo
    assert.equal(
        computeRestoredScrollTop(
            { wasAtBottom: true, distanceFromBottom: 12, scrollTop: 4188 },
            { scrollHeight: 5000, clientHeight: 800, currentScrollTop: 0 },
        ),
        4188,
    );

    // Estaba al fondo y ya sigue al fondo (<=4px) -> no mueve nada
    assert.equal(
        computeRestoredScrollTop(
            { wasAtBottom: true, distanceFromBottom: 0, scrollTop: 4200 },
            { scrollHeight: 5000, clientHeight: 800, currentScrollTop: 4197 },
        ),
        null,
    );

    // Lectura a mitad de chat con ancla de mensaje tras reset a 0 -> restaura posición exacta
    assert.equal(
        computeRestoredScrollTop(
            { wasAtBottom: false, scrollTop: 2100, anchorMesId: '14', anchorOffset: 45 },
            { scrollHeight: 5000, clientHeight: 800, currentScrollTop: 0, chatTop: 100, anchorMesTop: 2155 },
        ),
        2100,
    );

    // Lectura a mitad de chat sin nodo ancla -> fallback a snapshot.scrollTop acotado
    assert.equal(
        computeRestoredScrollTop(
            { wasAtBottom: false, scrollTop: 2100, anchorMesId: null, anchorOffset: 0 },
            { scrollHeight: 5000, clientHeight: 800, currentScrollTop: 0 },
        ),
        2100,
    );

    // Lectura a mitad de chat cuando el scroll no saltó (<=24px) -> null
    assert.equal(
        computeRestoredScrollTop(
            { wasAtBottom: false, scrollTop: 2100, anchorMesId: null, anchorOffset: 0 },
            { scrollHeight: 5000, clientHeight: 800, currentScrollTop: 2110 },
        ),
        null,
    );

    // Usuario estaba arriba intencionalmente -> null
    assert.equal(
        computeRestoredScrollTop(
            { wasAtBottom: false, scrollTop: 0, anchorMesId: '0', anchorOffset: 0 },
            { scrollHeight: 5000, clientHeight: 800, currentScrollTop: 0 },
        ),
        null,
    );
});
