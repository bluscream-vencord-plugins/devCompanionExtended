/*
 * Vencord, a Discord client mod
 * Copyright (c) 2025 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { definePluginSettings } from "@api/Settings";
import { EquicordDevs } from "@utils/constants";
import { Logger } from "@utils/Logger";
import definePlugin, { OptionType, PluginNative } from "@utils/types";

import { PATTERNS } from "./patterns";
import { initWs, sockets, startMcpIpcBridge, stopMcpIpcBridge, stopWs } from "./ws";

export const DEFAULT_PORT = 8487;
export const logger = new Logger("DevCompanionExtended");

const Native = VencordNative.pluginHelpers.devcompanionExtended as PluginNative<typeof import("./native")>;

function inRange(min: number, max: number) {
    return (value: number) => Number.isInteger(value) && value >= min && value <= max || `Must be a whole number from ${min} to ${max}.`;
}

export const settings = definePluginSettings({
    notifyOnConnect: {
        description: "Show a notification when the MCP server connects.",
        type: OptionType.BOOLEAN,
        default: true
    },
    allowReload: {
        description: "Allow the MCP server to reload Discord.",
        type: OptionType.BOOLEAN,
        default: true
    },
    allowPluginToggle: {
        description: "Allow the MCP server to enable and disable plugins.",
        type: OptionType.BOOLEAN,
        default: true
    },
    debugMode: {
        description: "Enable debug logging.",
        type: OptionType.BOOLEAN,
        default: true
    },
    ports: {
        description: "Comma or space separated MCP ports or ranges. Leave empty to auto detect.",
        type: OptionType.STRING,
        default: ""
    },
    maxReconnectAttempts: {
        description: "No longer used. Reconnecting now keeps trying with a doubling delay.",
        type: OptionType.NUMBER,
        default: 5,
        hidden: true
    },
    scanSpread: {
        description: "When ports are empty, scan this many ports below and above the default.",
        type: OptionType.NUMBER,
        default: 2,
        isValid: inRange(0, 20)
    },
    enableIpcServer: {
        description: "Host an in-app MCP HTTP server via IPC (fast path).",
        type: OptionType.BOOLEAN,
        default: true
    },
    enableWebSocketFallback: {
        description: "Fall back to an external MCP server (WebSocket) if the IPC server fails.",
        type: OptionType.BOOLEAN,
        default: false
    },
    ipcPort: {
        description: "Port for the in-app MCP HTTP server (0 picks one automatically).",
        type: OptionType.NUMBER,
        default: 8486,
        isValid: inRange(0, 65535)
    },
    cacheEnabled: {
        description: "Cache responses of read-only MCP tools.",
        type: OptionType.BOOLEAN,
        default: true
    },
    cacheTtlMs: {
        description: "How long cached responses stay valid, in ms.",
        type: OptionType.NUMBER,
        default: 10000,
        isValid: inRange(0, 300000)
    },
    cacheMaxEntries: {
        description: "Maximum number of cached responses.",
        type: OptionType.NUMBER,
        default: 300,
        isValid: inRange(50, 2000)
    },
    prebuildSearchIndex: {
        description: "Prebuild a module token index to speed up literal searches.",
        type: OptionType.BOOLEAN,
        default: false
    },
    prebuildPatchIndex: {
        description: "Prebuild a patch index to speed up patch analysis.",
        type: OptionType.BOOLEAN,
        default: false
    },
    prewarmStoreCache: {
        description: "Prewarm the store cache at startup to speed up store listing.",
        type: OptionType.BOOLEAN,
        default: false
    },
    prewarmSearchQueries: {
        description: "Comma or space separated literal search queries to prewarm on startup.",
        type: OptionType.STRING,
        default: ""
    },
    ipcReadyTimeoutMs: {
        description: "How long to wait for the IPC server after a reload, in ms.",
        type: OptionType.NUMBER,
        default: 12000,
        isValid: inRange(1000, 60000)
    },
    ipcReadyIntervalMs: {
        description: "How often to check the IPC server while waiting, in ms.",
        type: OptionType.NUMBER,
        default: 300,
        isValid: inRange(100, 5000)
    }
});

let running = false;

async function startIpcServer() {
    let result = await Native.startServer(settings.store.ipcPort);
    if (!result.ok && result.code === PATTERNS.addressInUse && settings.store.ipcPort !== 0) {
        logger.warn(`IPC MCP port ${settings.store.ipcPort} is in use, falling back to an automatic port.`);
        result = await Native.startServer(0);
    }
    if (!running) {
        await Native.stopServer();
        return true;
    }
    if (!result.ok) return false;
    startMcpIpcBridge();
    logger.info(`IPC MCP server listening on port ${result.port}.`);
    return true;
}

export default definePlugin({
    name: "devcompanionExtended",
    description: "MCP server for Devcompanion.",
    authors: [EquicordDevs.Prism, EquicordDevs.justjxke],

    settings,

    toolboxActions: {
        "Reconnect"() {
            if (!settings.store.enableWebSocketFallback) {
                logger.warn("WebSocket fallback is turned off, nothing to reconnect.");
                return;
            }
            stopWs();
            initWs(true);
        },
        "Test Connection"() {
            const openPorts = Array.from(sockets.entries())
                .filter(([, sock]) => sock.readyState === WebSocket.OPEN)
                .map(([port]) => port)
                .sort((a, b) => a - b);
            if (openPorts.length) {
                logger.info(`WebSocket(s) connected on ports: ${openPorts.join(", ")}`);
            } else {
                logger.warn("No WebSocket connections");
            }
        }
    },

    async start() {
        running = true;
        logger.info("Devcompanion starting...");
        try {
            if (settings.store.enableIpcServer) {
                if (await startIpcServer()) return;
                logger.warn("IPC MCP server failed to start.");
            }
        } catch (error) {
            logger.error("Failed to start: " + String(error));
        }
        if (running && settings.store.enableWebSocketFallback) {
            initWs();
            logger.info("WebSocket initialization started.");
        }
    },

    stop() {
        running = false;
        logger.info("Devcompanion stopping...");
        stopWs();
        stopMcpIpcBridge();
        Native.stopServer().catch(error => logger.warn("IPC MCP server stop failed: " + String(error)));
    }
});
