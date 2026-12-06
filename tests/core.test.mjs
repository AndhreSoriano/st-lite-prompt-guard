import test from 'node:test';
import assert from 'node:assert/strict';

import {
    DEFAULT_SETTINGS,
    SECTION_DIVIDER_REGEX,
    SUBHEADER_REGEX,
} from '../src/constants.js';
import {
    createLowerCache,
    createLruCache,
    extractRequiredLiterals,
    isHeavyDisplayRegex,
    unwrapOuterGroup,
} from '../src/regex-utils.js';
import { findPromptTitleElement } from '../src/prompt-manager.js';

test('DEFAULT_SETTINGS: incluye las 17 claves booleanas esperadas', () => {
    const expectedKeys = [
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
    assert.deepEqual(Object.keys(DEFAULT_SETTINGS).sort(), expectedKeys.sort());
    for (const key of expectedKeys) {
        assert.equal(typeof DEFAULT_SETTINGS[key], 'boolean');
    }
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
