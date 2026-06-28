#!/usr/bin/env node
import http from "node:http";

import { checkProviderAvailable, generateDiagram } from "./providers.mjs";
import { BridgeError, normalizeProvider } from "./schema.mjs";

const PORT = Number(process.env.AI_BRIDGE_PORT || 8787);
const HOST = process.env.AI_BRIDGE_HOST || "127.0.0.1";
const BRIDGE_VERSION = 2;

const allowedOrigin = (origin) => {
  if (!origin) {
    return "*";
  }
  try {
    const url = new URL(origin);
    if (
      ["localhost", "127.0.0.1", "::1"].includes(url.hostname) ||
      url.hostname.endsWith(".localhost")
    ) {
      return origin;
    }
  } catch {
    // ignore malformed origins
  }
  return null;
};

const setCors = (req, res) => {
  const origin = allowedOrigin(req.headers.origin);
  if (origin) {
    res.setHeader("Access-Control-Allow-Origin", origin);
  }
  res.setHeader("Vary", "Origin");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type,Accept");
};

const readJSONBody = (req) =>
  new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 30 * 1024 * 1024) {
        reject(
          new BridgeError("Request body is too large.", {
            code: "REQUEST_TOO_LARGE",
            status: 413,
          }),
        );
        req.destroy();
      }
    });
    req.on("end", () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch {
        reject(
          new BridgeError("Request body must be valid JSON.", {
            code: "INVALID_REQUEST_JSON",
            status: 400,
          }),
        );
      }
    });
    req.on("error", reject);
  });

const sendJSON = (req, res, status, data) => {
  setCors(req, res);
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(data));
};

const writeSSE = (res, chunk) => {
  res.write(`data: ${JSON.stringify(chunk)}\n\n`);
};

const sendSSEError = (res, error) => {
  const status = error.status || 500;
  writeSSE(res, {
    type: "error",
    error: {
      message: error.message || "Local AI bridge failed.",
      status,
    },
  });
  writeSSE(res, { type: "done", finishReason: "stop" });
  res.write("data: [DONE]\n\n");
  res.end();
};

export const createServer = () =>
  http.createServer(async (req, res) => {
    setCors(req, res);

    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    if (!allowedOrigin(req.headers.origin)) {
      sendJSON(req, res, 403, {
        error: "Origin is not allowed by the local AI bridge.",
      });
      return;
    }

    const url = new URL(req.url || "/", `http://${req.headers.host}`);

    if (req.method === "GET" && url.pathname === "/health") {
      const [codex, claude] = await Promise.all([
        checkProviderAvailable("codex"),
        checkProviderAvailable("claude"),
      ]);
      sendJSON(req, res, 200, {
        ok: true,
        version: BRIDGE_VERSION,
        provider: normalizeProvider(process.env.AI_BRIDGE_PROVIDER, "auto"),
        providers: { codex, claude },
      });
      return;
    }

    if (
      req.method === "POST" &&
      url.pathname === "/v1/ai/diagram-to-code/generate"
    ) {
      sendJSON(req, res, 501, {
        message: "Local AI bridge v1 supports text-to-diagram only.",
      });
      return;
    }

    if (
      req.method === "POST" &&
      url.pathname === "/v1/ai/text-to-diagram/chat-streaming"
    ) {
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      });

      try {
        const body = await readJSONBody(req);
        const { diagram } = await generateDiagram(body.messages, {
          attachments: body.attachments,
          provider: body.provider,
        });

        writeSSE(res, { type: "content", delta: diagram.mermaid });
        writeSSE(res, { type: "done", finishReason: "stop" });
        res.write("data: [DONE]\n\n");
        res.end();
      } catch (error) {
        sendSSEError(res, error);
      }
      return;
    }

    sendJSON(req, res, 404, { error: "Not found" });
  });

const startServer = () => {
  const server = createServer();

  server.on("error", async (error) => {
    if (error.code === "EADDRINUSE") {
      try {
        const response = await fetch(`http://${HOST}:${PORT}/health`);
        const health = await response.json().catch(() => null);
        if (response.ok && health?.version === BRIDGE_VERSION) {
          console.log(
            `Excalidraw AI bridge is already running at http://${HOST}:${PORT}`,
          );
          process.exit(0);
        }
        if (response.ok) {
          console.error(
            `An older Excalidraw AI bridge is already running at http://${HOST}:${PORT}.`,
          );
          console.error(
            "Stop it with Ctrl+C in its terminal, or run: lsof -nP -iTCP:8787 -sTCP:LISTEN",
          );
          process.exit(1);
        }
      } catch {
        // The port is occupied by something else. Fall through to the error.
      }

      console.error(
        `Port ${PORT} is already in use, but it does not look like the Excalidraw AI bridge.`,
      );
      console.error(
        `Stop the other process or run with a different port, for example: AI_BRIDGE_PORT=${
          PORT + 1
        } yarn start:ai`,
      );
      process.exit(1);
    }

    throw error;
  });

  server.listen(PORT, HOST, () => {
    console.log(`Excalidraw AI bridge listening at http://${HOST}:${PORT}`);
    console.log(
      "Use AI_BRIDGE_PROVIDER=auto|codex|claude to choose a provider.",
    );
  });
};

if (import.meta.url === `file://${process.argv[1]}`) {
  startServer();
}
