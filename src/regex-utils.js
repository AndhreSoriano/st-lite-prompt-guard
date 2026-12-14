import {
    CORE_RUNTIME_REGEX_PATTERN,
    HEAVY_HTML_OUTPUT_REGEX,
    HEAVY_NEMO_REGEX_PATTERN,
    LOWER_CACHE_SIZE,
    MAX_PREFILTER_BRANCHES,
    REGEX_RESULT_CACHE_MAX_BYTES,
    REGEX_RESULT_CACHE_SIZE,
} from './constants.js';

/**
 * Determina de forma universal (cualquier preset/personaje/global) si un script Regex es
 * puramente visual y costoso durante streaming o renderizado.
 * Nunca marca scripts de tipo promptOnly ni scripts esenciales de runtime.
 * @param {object} script
 * @returns {boolean}
 */
export function isHeavyDisplayRegex(script) {
    if (!script || typeof script !== 'object' || script.promptOnly) return false;
    const name = String(script.scriptName || '');
    if (CORE_RUNTIME_REGEX_PATTERN.test(name)) return false;
    if (HEAVY_NEMO_REGEX_PATTERN.test(name)) return true;

    const isDisplayOnly = Boolean(script.markdownOnly)
        || (Array.isArray(script.placement) && script.placement.length === 1 && script.placement[0] === 0);
    if (!isDisplayOnly) return false;

    const findLen = String(script.findRegex || '').length;
    const replaceStr = String(script.replaceString || '');
    return findLen >= 1200 || replaceStr.length >= 900 || HEAVY_HTML_OUTPUT_REGEX.test(replaceStr);
}

/**
 * Divide una expresión regular por '|' de nivel superior (fuera de paréntesis y clases '[...]').
 * @param {string} src
 * @returns {string[]}
 */
export function splitTopLevelPipes(src) {
    const branches = [];
    let depth = 0;
    let inClass = false;
    let start = 0;

    for (let i = 0; i < src.length; i++) {
        const ch = src[i];
        if (ch === '\\') { i++; continue; }
        if (inClass) { if (ch === ']') inClass = false; continue; }
        if (ch === '[') { inClass = true; continue; }
        if (ch === '(') depth++;
        else if (ch === ')') depth--;
        else if (ch === '|' && depth === 0) {
            branches.push(src.slice(start, i));
            start = i + 1;
        }
    }
    branches.push(src.slice(start));
    return branches;
}

/**
 * Desenvuelve repetidamente un grupo envolvente obligatorio `(...)` o `(?:...)` que cubra
 * toda la expresión (p. ej. `(?:<tagA>|<tagB>)`), ignorando lookarounds y grupos con cuantificador.
 * @param {string} src
 * @returns {string}
 */
export function unwrapOuterGroup(src) {
    let cur = src;
    while (cur.startsWith('(') && cur.endsWith(')')) {
        let depth = 0;
        let inClass = false;
        let closesAtEnd = false;

        for (let i = 0; i < cur.length; i++) {
            const ch = cur[i];
            if (ch === '\\') { i++; continue; }
            if (inClass) { if (ch === ']') inClass = false; continue; }
            if (ch === '[') { inClass = true; continue; }
            if (ch === '(') depth++;
            else if (ch === ')') {
                depth--;
                if (depth === 0) {
                    closesAtEnd = (i === cur.length - 1);
                    break;
                }
            }
        }

        if (!closesAtEnd) break;

        const inner = cur.slice(1, -1);
        if (inner.startsWith('?:')) {
            cur = inner.slice(2);
        } else if (inner.startsWith('?<') && !inner.startsWith('?<!') && !inner.startsWith('?<=')) {
            const gt = inner.indexOf('>');
            if (gt === -1) break;
            cur = inner.slice(gt + 1);
        } else if (!inner.startsWith('?')) {
            cur = inner;
        } else {
            break;
        }
    }
    return cur;
}

function isOptionalQuantifierAt(src, idx) {
    if (idx >= src.length) return false;
    const q = src[idx];
    if (q === '?' || q === '*') return true;
    if (q === '{') return /^\{0[,}]/.test(src.slice(idx));
    return false;
}

function skipQuantifier(src, idx) {
    if (idx >= src.length) return idx;
    if (src[idx] === '?' || src[idx] === '*' || src[idx] === '+') {
        idx++;
        if (src[idx] === '?') idx++;
        return idx;
    }
    if (src[idx] === '{') {
        const m = src.slice(idx).match(/^\{\d+(?:,\d*)?\}\??/);
        if (m) return idx + m[0].length;
    }
    return idx;
}

/**
 * Extrae una subcadena literal obligatoria (longitud >= 3) de una única rama de expresión regular
 * sin '|' de nivel superior.
 * @param {string} branchPattern
 * @returns {string | null}
 */
export function extractSingleBranchLiteral(branchPattern) {
    if (!branchPattern || typeof branchPattern !== 'string') return null;
    const literals = [];

    const scanSequence = (rawSrc) => {
        const src = unwrapOuterGroup(rawSrc);
        if (!src || splitTopLevelPipes(src).length > 1) return;
        let i = 0;
        let currentLit = '';
        const flush = () => {
            if (currentLit.length >= 3) literals.push(currentLit);
            currentLit = '';
        };

        while (i < src.length) {
            const ch = src[i];
            if (ch === '\\') {
                const next = src[i + 1];
                let litChar = null;
                if (next === 'n') litChar = '\n';
                else if (next === 'r') litChar = '\r';
                else if (next === 't') litChar = '\t';
                else if (next === 'f') litChar = '\f';
                else if (next === 'v') litChar = '\v';
                else if (next && /^[^a-zA-Z0-9]$/.test(next)) litChar = next;

                const after = i + 2;
                if (litChar !== null && !isOptionalQuantifierAt(src, after)) {
                    currentLit += litChar;
                    i = skipQuantifier(src, after);
                    if (i !== after) flush();
                } else {
                    flush();
                    i = skipQuantifier(src, after);
                }
                continue;
            }
            if (ch === '[') {
                flush();
                i++;
                while (i < src.length) {
                    if (src[i] === '\\') { i += 2; continue; }
                    if (src[i] === ']') { i++; break; }
                    i++;
                }
                i = skipQuantifier(src, i);
                continue;
            }
            if (ch === '(') {
                flush();
                let depth = 1;
                let j = i + 1;
                let inCls = false;
                while (j < src.length && depth > 0) {
                    if (src[j] === '\\') { j += 2; continue; }
                    if (inCls) { if (src[j] === ']') inCls = false; j++; continue; }
                    if (src[j] === '[') { inCls = true; j++; continue; }
                    if (src[j] === '(') depth++;
                    else if (src[j] === ')') depth--;
                    j++;
                }
                const inner = src.slice(i + 1, j - 1);
                const optional = isOptionalQuantifierAt(src, j);
                const afterQ = skipQuantifier(src, j);
                if (!optional) {
                    if (inner.startsWith('?=')) scanSequence(inner.slice(2));
                    else if (inner.startsWith('?<=')) scanSequence(inner.slice(3));
                    else if (inner.startsWith('?:')) scanSequence(inner.slice(2));
                    else if (inner.startsWith('?<') && !inner.startsWith('?<!')) {
                        const gt = inner.indexOf('>');
                        if (gt !== -1) scanSequence(inner.slice(gt + 1));
                    } else if (!inner.startsWith('?')) {
                        scanSequence(inner);
                    }
                }
                i = afterQ;
                continue;
            }
            if ('.^$*+?{}|'.includes(ch)) {
                flush();
                i = skipQuantifier(src, i + 1);
                continue;
            }
            const after = i + 1;
            if (isOptionalQuantifierAt(src, after)) {
                flush();
                i = skipQuantifier(src, after);
            } else {
                currentLit += ch;
                i = skipQuantifier(src, after);
                if (i !== after) flush();
            }
        }
        flush();
    };

    scanSequence(branchPattern);
    literals.sort((a, b) => b.length - a.length);
    return literals[0] || null;
}

/**
 * Extrae uno o varios literales obligatorios (soporta secuencias simples, grupos envolventes
 * `(?:A|B)` y alternancias `A|B|C` de hasta MAX_PREFILTER_BRANCHES ramas cuando TODAS las ramas tienen literal >= 3 chars).
 * @param {string} pattern
 * @returns {{ literals: string[], minLen: number } | null}
 */
export function extractRequiredLiterals(pattern) {
    if (!pattern || typeof pattern !== 'string') return null;
    const normalized = unwrapOuterGroup(pattern);
    const branches = splitTopLevelPipes(normalized);
    if (branches.length === 0 || branches.length > MAX_PREFILTER_BRANCHES) return null;

    if (branches.length === 1) {
        const lit = extractSingleBranchLiteral(branches[0]);
        return lit ? { literals: [lit], minLen: lit.length } : null;
    }

    const unique = [];
    let minLen = Infinity;
    for (let i = 0; i < branches.length; i++) {
        const lit = extractSingleBranchLiteral(branches[i]);
        if (!lit) return null;
        if (lit.length < minLen) minLen = lit.length;
        if (!unique.includes(lit)) unique.push(lit);
    }

    return unique.length > 0 ? { literals: unique, minLen } : null;
}

/**
 * Crea una caché circular (ring buffer) de strings convertidos a minúsculas.
 * @param {number} size
 */
export function createLowerCache(size = LOWER_CACHE_SIZE) {
    const ring = [];
    let cursor = 0;

    return {
        get(str) {
            for (let i = 0; i < ring.length; i++) {
                if (ring[i].src === str) {
                    return ring[i].lower;
                }
            }
            const lower = str.toLowerCase();
            if (ring.length < size) {
                ring.push({ src: str, lower });
            } else {
                ring[cursor] = { src: str, lower };
                cursor = (cursor + 1) % size;
            }
            return lower;
        },
        clear() {
            ring.length = 0;
            cursor = 0;
        },
    };
}

/**
 * Crea una caché LRU basada en Map para resultados de Regex (ideal para swipes repetidos)
 * con límite por número de entradas y presupuesto máximo de caracteres en memoria.
 * @param {number} [maxSize]
 * @param {number} [maxChars]
 */
export function createLruCache(maxSize = REGEX_RESULT_CACHE_SIZE, maxChars = REGEX_RESULT_CACHE_MAX_BYTES) {
    const map = new Map();
    const weights = new Map();
    let totalChars = 0;
    let hits = 0;
    let misses = 0;

    return {
        get(key) {
            if (!map.has(key)) {
                misses++;
                return undefined;
            }
            const val = map.get(key);
            map.delete(key);
            map.set(key, val);
            hits++;
            return val;
        },
        set(key, val) {
            const weight = key.length + (typeof val === 'string' ? val.length : 0);
            if (map.has(key)) {
                totalChars -= weights.get(key) || 0;
                map.delete(key);
                weights.delete(key);
            }
            if (maxSize <= 0 || maxChars <= 0 || weight > maxChars) {
                return;
            }
            while (map.size >= maxSize || (map.size > 0 && totalChars + weight > maxChars)) {
                const oldestKey = map.keys().next().value;
                totalChars -= weights.get(oldestKey) || 0;
                map.delete(oldestKey);
                weights.delete(oldestKey);
            }
            map.set(key, val);
            weights.set(key, weight);
            totalChars += weight;
        },
        clear() {
            map.clear();
            weights.clear();
            totalChars = 0;
        },
        getStats() {
            return { size: map.size, hits, misses };
        },
        getTotalChars() {
            return totalChars;
        },
    };
}
