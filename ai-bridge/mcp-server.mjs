#!/usr/bin/env node
import { generateDiagram } from "./providers.mjs";

let buffer = "";

const send = (message) => {
  process.stdout.write(`${JSON.stringify(message)}\n`);
};

const tools = [
  {
    name: "generate_mermaid_diagram",
    description:
      "Generate a complete Mermaid diagram from a natural language prompt using the local Excalidraw AI bridge providers.",
    inputSchema: {
      type: "object",
      properties: {
        prompt: { type: "string" },
        provider: {
          type: "string",
          enum: ["auto", "codex", "claude"],
        },
      },
      required: ["prompt"],
      additionalProperties: false,
    },
  },
];

const handleRequest = async (request) => {
  const { id, method, params } = request;

  if (method === "initialize") {
    send({
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: params?.protocolVersion || "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: {
          name: "excalidraw-ai-bridge",
          version: "1.0.0",
        },
      },
    });
    return;
  }

  if (method === "tools/list") {
    send({ jsonrpc: "2.0", id, result: { tools } });
    return;
  }

  if (method === "tools/call") {
    if (params?.name !== "generate_mermaid_diagram") {
      send({
        jsonrpc: "2.0",
        id,
        error: { code: -32602, message: "Unknown tool" },
      });
      return;
    }

    try {
      const result = await generateDiagram(
        [{ role: "user", content: params.arguments.prompt }],
        { provider: params.arguments.provider },
      );
      send({
        jsonrpc: "2.0",
        id,
        result: {
          content: [
            {
              type: "text",
              text: result.diagram.mermaid,
            },
          ],
        },
      });
    } catch (error) {
      send({
        jsonrpc: "2.0",
        id,
        result: {
          isError: true,
          content: [{ type: "text", text: error.message }],
        },
      });
    }
    return;
  }

  if (id !== undefined) {
    send({
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: "Method not found" },
    });
  }
};

process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  const lines = buffer.split("\n");
  buffer = lines.pop() || "";

  for (const line of lines) {
    if (!line.trim()) {
      continue;
    }
    try {
      handleRequest(JSON.parse(line));
    } catch (error) {
      send({
        jsonrpc: "2.0",
        error: { code: -32700, message: error.message },
      });
    }
  }
});
