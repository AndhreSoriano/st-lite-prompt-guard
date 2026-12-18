/**
 * Constantes globales y expresiones regulares puras para Lite Prompt Guard (Mobile).
 */

export const EXTENSION_KEY = 'lite_prompt_guard';

export const CHAT_OPEN_SCROLL_MODES = Object.freeze(['bottom', 'last_start', 'off']);

export const DEFAULT_SETTINGS = Object.freeze({
    sectionsEnabled: true,
    startCollapsed: true,
    deferHiddenRender: true,
    fastToggle: true,
    contentVisibilityEnabled: true,
    gpuLiteEnabled: true,
    lazyImagesEnabled: true,
    autoCollapseReasoning: true,
    cssGuardEnabled: true,
    regexPrefilterEnabled: true,
    streamLiteEnabled: true,
    domTrimEnabled: true,
    idlePowerSaveEnabled: true,
    keepAwakeOnGenerate: true,
    domDehydrationEnabled: true,
    regexResultCacheEnabled: true,
    profilerEnabled: false,
    chatOpenScrollMode: 'bottom',
});

export const SEARCH_DEBOUNCE_MS = 120;
export const RENDER_DEBOUNCE_MS = 250;
export const SMART_SAVE_IDLE_MS = 3500;
export const SMART_SAVE_MAX_WAIT_MS = 15000;
export const IDLE_TIMEOUT_MS = 12000;
export const OLD_MESSAGE_KEEP_COUNT = 25;
export const DEHYDRATE_KEEP_RECENT = 30;
export const DEHYDRATE_MIN_HTML_LEN = 600;
export const DEHYDRATE_MIN_CHILDREN = 3;
export const RECENT_EAGER_IMAGE_MESSAGES = 3;
export const CHAT_OPEN_SCROLL_STABILIZE_MS = 1200;
export const CHAT_OPEN_LAST_MSG_TOP_OFFSET_PX = 6;
export const CHAT_RESUME_SCROLL_STABILIZE_MS = 520;
export const CHAT_BOTTOM_SNAP_THRESHOLD_PX = 80;
export const CHAT_USER_INPUT_WINDOW_MS = 650;
export const LOWER_CACHE_SIZE = 4;
export const REGEX_RESULT_CACHE_SIZE = 240;
export const REGEX_RESULT_CACHE_MAX_LEN = 65536;
export const REGEX_RESULT_CACHE_MAX_BYTES = 2 * 1024 * 1024;
export const MAX_PREFILTER_BRANCHES = 20;

export const SECTION_DIVIDER_REGEX = /^(?:={2,}|-{3,}|\*{3,}|_{3,}|═{2,}|━+|─{3,}|[~～]{3,}|[┌┏╔][─━═]+|(?:[⭐★☆✦✧◈◆❖▶▸•§]|[\u{1F300}-\u{1FAFF}])\s*[─━═=-]{2,})/u;
export const SUBHEADER_REGEX = /^<[^>]+>$/;
export const HEAVY_NEMO_REGEX_PATTERN = /\b(mental\s*projection|magpie|tracker\s*ui|emoji\s*fx|nemo\s*mp)\b/i;
export const CORE_RUNTIME_REGEX_PATTERN = /\b(nemo\s*runtime|nemo\s*story|nemo\s*commands)\b/i;
export const HEAVY_HTML_OUTPUT_REGEX = /<(?:style|table|svg|iframe|canvas|details)\b|@keyframes|animation\s*:|backdrop-filter\s*:/i;
