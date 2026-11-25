/*
 * Vencord, a Discord client mod
 * Copyright (c) 2025 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { randomUUID } from "crypto";
import { BrowserWindow } from "electron";
import { createServer, IncomingMessage, Server, ServerResponse } from "http";

type MCPRequest = {
    jsonrpc: "2.0";
    id?: number | string;
    method: string;
    params?: Record<string, unknown>;
};

type MCPResponse = {
    jsonrpc: "2.0";
    id: number | string | null;
    result?: unknown;
    error?: { code: number; message: string; data?: unknown; };
};

type StartServerResult = { ok: boolean; port: number; error?: string; code?: string; };
type ServerStatus = { running: boolean; port: number | null; };
type OkResult = { ok: boolean; };
type QueuedRequest = { id: number; request: MCPRequest; };
type Pending = { clientId: number | string; resolve(response: MCPResponse): void; };

const HOST = "127.0.0.1";
const ALLOWED_HOSTNAMES = ["127.0.0.1", "localhost"];
const MAX_BODY_BYTES = 1024 * 1024;
const REQUEST_TIMEOUT_MS = 30_000;
const POLL_TIMEOUT_MS = 25_000;
const MAX_REQUEST_ID = 2147483647;

let server: Server | null = null;
let currentPort: number | null = null;
let requestId = 0;
const pendingRequests = new Map<number, Pending>();
const requestQueue: QueuedRequest[] = [];
const pollWaiters = new Set<(next: QueuedRequest | null) => void>();

class BodyTooLarge extends Error { }

function log(message: string) {
    console.log(`[DevCompanionExtended] ${message}`);
}

function readBody(req: IncomingMessage): Promise<string> {
    return new Promise((resolve, reject) => {
        const chunks: Buffer[] = [];
        let size = 0;
        req.on("data", (chunk: Buffer) => {
            size += chunk.length;
            if (size > MAX_BODY_BYTES) {
                reject(new BodyTooLarge());
                req.destroy();
                return;
            }
            chunks.push(chunk);
        });
        req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
        req.on("error", reject);
    });
}

function sendJson(res: ServerResponse, data: unknown, sessionId?: string, status = 200) {
    if (res.writableEnded) return;
    res.writeHead(status, {
        "Content-Type": "application/json",
        ...(sessionId ? { "Mcp-Session-Id": sessionId } : {})
    });
    res.end(JSON.stringify(data));
}

function sendError(res: ServerResponse, id: number | string | null, code: number, message: string, sessionId?: string, status = 200) {
    sendJson(res, { jsonrpc: "2.0", id, error: { code, message } }, sessionId, status);
}

function isAllowedHost(req: IncomingMessage) {
    const { host } = req.headers;
    if (!host || currentPort === null) return false;
    const separator = host.lastIndexOf(":");
    if (separator === -1) return false;
    return ALLOWED_HOSTNAMES.includes(host.slice(0, separator)) && host.slice(separator + 1) === String(currentPort);
}

function isMcpRequest(value: unknown): value is MCPRequest {
    if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
    const { method, id } = value as Record<string, unknown>;
    return typeof method === "string" && (id === undefined || id === null || typeof id === "string" || typeof id === "number");
}

function getMainWindow(): BrowserWindow | null {
    return BrowserWindow.getAllWindows().find(w => !w.isDestroyed()) ?? null;
}

function failAllPending(message: string) {
    for (const { clientId, resolve } of pendingRequests.values()) {
        resolve({ jsonrpc: "2.0", id: clientId, error: { code: -32603, message } });
    }
    pendingRequests.clear();
    requestQueue.length = 0;
    for (const waiter of pollWaiters) waiter(null);
    pollWaiters.clear();
}

function enqueue(entry: QueuedRequest) {
    const [waiter] = pollWaiters;
    if (waiter) {
        pollWaiters.delete(waiter);
        waiter(entry);
    } else {
        requestQueue.push(entry);
    }
}

function dropQueued(id: number) {
    const index = requestQueue.findIndex(entry => entry.id === id);
    if (index !== -1) requestQueue.splice(index, 1);
}

async function handle(req: IncomingMessage, res: ServerResponse) {
    if (req.headers.origin !== undefined || !isAllowedHost(req)) {
        sendError(res, null, -32600, "Forbidden", undefined, 403);
        return;
    }

    const sessionHeader = req.headers["mcp-session-id"];
    const sessionId = (Array.isArray(sessionHeader) ? sessionHeader[0] : sessionHeader) || randomUUID();

    if (req.method !== "POST") {
        sendError(res, null, -32600, "Only POST method allowed", sessionId, 405);
        return;
    }

    if (!getMainWindow()) {
        sendError(res, null, -32603, "Discord window not found", sessionId);
        return;
    }

    let body: string;
    try {
        body = await readBody(req);
    } catch (error) {
        if (error instanceof BodyTooLarge) sendError(res, null, -32600, "Request too large", sessionId, 413);
        else sendError(res, null, -32700, "Failed to read body", sessionId);
        return;
    }

    let parsed: unknown;
    try {
        parsed = JSON.parse(body);
    } catch {
        sendError(res, null, -32700, "Invalid JSON", sessionId);
        return;
    }

    if (!isMcpRequest(parsed)) {
        sendError(res, null, -32600, "Invalid request", sessionId);
        return;
    }
    const request = parsed;

    if (request.jsonrpc !== "2.0") {
        sendError(res, request.id ?? null, -32600, "Must use JSON-RPC 2.0", sessionId);
        return;
    }

    if (request.id === undefined || request.id === null) {
        res.writeHead(204, { "Mcp-Session-Id": sessionId });
        res.end();
        return;
    }

    const clientId = request.id;
    const id = requestId = (requestId + 1) % MAX_REQUEST_ID;
    const response = await new Promise<MCPResponse>(resolve => {
        const finish = (value: MCPResponse) => {
            clearTimeout(timer);
            pendingRequests.delete(id);
            dropQueued(id);
            resolve(value);
        };
        const timer = setTimeout(() => finish({ jsonrpc: "2.0", id: clientId, error: { code: -32603, message: "Timeout" } }), REQUEST_TIMEOUT_MS);
        res.on("close", () => {
            if (!res.writableEnded && pendingRequests.has(id)) finish({ jsonrpc: "2.0", id: clientId, error: { code: -32603, message: "Client disconnected" } });
        });
        pendingRequests.set(id, { clientId, resolve: finish });
        enqueue({ id, request });
    });
    sendJson(res, response, sessionId);
}

export async function startServer(_: Electron.IpcMainInvokeEvent, port: unknown = 8486): Promise<StartServerResult> {
    if (typeof port !== "number" || !Number.isInteger(port) || port < 0 || port > 65535)
        return { ok: false, port: 0, error: "Invalid port" };

    failAllPending("Session reset");

    if (server) return { ok: true, port: currentPort ?? port };

    const nextServer = createServer((req, res) => {
        handle(req, res).catch(error => {
            log(`Request failed: ${String(error)}`);
            sendError(res, null, -32603, "Internal error");
        });
    });

    return await new Promise<StartServerResult>(resolve => {
        const onStartError = (error: Error & { code?: string; }) => {
            nextServer.removeAllListeners();
            resolve({ ok: false, port, error: error.message, code: error.code });
        };

        nextServer.once("error", onStartError);
        nextServer.listen(port, HOST, () => {
            nextServer.removeListener("error", onStartError);
            nextServer.on("error", error => {
                log(`Server error: ${error.message}`);
                if (server === nextServer) {
                    server = null;
                    currentPort = null;
                }
            });
            const address = nextServer.address();
            const actualPort = typeof address === "object" && address ? address.port : port;
            server = nextServer;
            currentPort = actualPort;
            log(`IPC MCP server listening on ${HOST}:${actualPort}`);
            resolve({ ok: true, port: actualPort });
        });
    });
}

export function stopServer(_: Electron.IpcMainInvokeEvent): OkResult {
    failAllPending("Server stopped");
    server?.closeAllConnections();
    server?.close();
    server = null;
    currentPort = null;
    return { ok: true };
}

export function getServerStatus(_: Electron.IpcMainInvokeEvent): ServerStatus {
    return { running: server !== null, port: currentPort };
}

/** Long-polls: resolves with the next request, or null after a while or when the server stops. */
export function getNextRequest(_: Electron.IpcMainInvokeEvent): Promise<QueuedRequest | null> {
    const queued = requestQueue.shift();
    if (queued) return Promise.resolve(queued);
    if (!server) return Promise.resolve(null);
    return new Promise(resolve => {
        const waiter = (next: QueuedRequest | null) => {
            clearTimeout(timer);
            resolve(next);
        };
        const timer = setTimeout(() => {
            pollWaiters.delete(waiter);
            resolve(null);
        }, POLL_TIMEOUT_MS);
        pollWaiters.add(waiter);
    });
}

export function sendResponse(_: Electron.IpcMainInvokeEvent, id: unknown, response: unknown): OkResult {
    if (typeof id !== "number") return { ok: false };
    const pending = pendingRequests.get(id);
    if (!pending) return { ok: false };
    const valid = typeof response === "object" && response !== null && !Array.isArray(response) && (response as Record<string, unknown>).jsonrpc === "2.0";
    pending.resolve(valid
        ? { ...(response as MCPResponse), id: pending.clientId }
        : { jsonrpc: "2.0", id: pending.clientId, error: { code: -32603, message: "Missing response" } });
    return { ok: true };
}
