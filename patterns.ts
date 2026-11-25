/*
 * Vencord, a Discord client mod
 * Copyright (c) 2025 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/** Strings and regexes this plugin matches against. Global regexes are only used with match, matchAll and replace, which reset them. */
export const PATTERNS = {
    /** The external MCP server's WebSocket host, followed by the port. */
    wsHost: "ws://127.0.0.1:",
    /** Node's error code when the IPC server's port is taken. */
    addressInUse: "EADDRINUSE",
    /** Splits "8485, 8486 8487" style setting values. */
    listSeparator: /[,\s]+/,
    /** Separates the ends of a port range, as in "8485-8489". */
    portRangeSeparator: "-",

    /** A factory stringified as a method, `123(e,t,r){...}`, rather than `function(...)` or an arrow. */
    methodShorthandFactory: /^\d+\(/,
    /** Line and column of evaluated code in an error stack. */
    evalStackAnonymous: /<anonymous>:(\d+):(\d+)/,
    evalStackEvalAt: /eval at .*?:(\d+):(\d+)/,
    /** A batch_tools request that hit its timeout. */
    batchTimedOut: /Timed out/,

    /** Hints for common tool errors. */
    errorHints: [
        [/required/, "Check required fields in the request."],
        [/Expected exactly 1 match/, "Refine the find pattern or run patch.unique first."],
        [/had no effect/, "Match did not apply; check pattern and preview context."],
        [/Pattern not found/, "Find string did not exist in the target module."],
        [/timed out|timeout/i, "Retry after Discord finishes loading."]
    ] as const,

    /** Characters that need escaping to use a string inside a RegExp. */
    regexSpecialChars: /[.*+?^${}()|[\]\\]/g,
    /** Runs of whitespace, collapsed in previews and snippets. */
    whitespace: /\s+/g,
    /** `exports.name` / `export.name` assignments in module source. */
    exportName: /exports?\.([a-zA-Z_$][a-zA-Z0-9_$]*)/g,
    /** Named function declarations in module source. */
    functionName: /function\s+([a-zA-Z_$][a-zA-Z0-9_$]*)/g,
    /** Class declarations in module source. */
    className: /class\s+([a-zA-Z_$][a-zA-Z0-9_$]*)/g,
    /** `require("x")` calls in module source; group 1 is the module. */
    requireCall: /require\(['"](.*?)['"]\)/g,
    /** Equicord's `#{intl::KEY}` / `#{intl::KEY::modifier}` placeholders. */
    intlPlaceholder: /#{intl::([\w$+/]*)(?:::(\w+))?}/g,
    /** React stores a DOM node's fiber under a key with this prefix. */
    reactFiberPrefix: "__reactFiber$",

    /** Object keys whose values get redacted. */
    sensitiveKey: /token|authorization|cookie|password|pass|email|phone|secret/i,
    /** Values shaped like a Discord token. */
    tokenValue: /[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{10,}/g
};
