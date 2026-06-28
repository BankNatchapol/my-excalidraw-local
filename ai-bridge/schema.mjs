export const PROVIDERS = new Set(["auto", "codex", "claude"]);

export const diagramSchema = {
  type: "object",
  properties: {
    title: { type: "string" },
    mermaid: { type: "string" },
    notes: {
      type: "array",
      items: { type: "string" },
    },
  },
  required: ["title", "mermaid", "notes"],
  additionalProperties: false,
};

export class BridgeError extends Error {
  constructor(message, { code = "BRIDGE_ERROR", status = 500, provider } = {}) {
    super(message);
    this.name = "BridgeError";
    this.code = code;
    this.status = status;
    this.provider = provider;
  }
}

export const MAX_ATTACHMENTS = 5;
export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
export const ATTACHMENT_MIME_TYPES = new Map([
  ["image/png", ".png"],
  ["image/jpeg", ".jpg"],
  ["image/webp", ".webp"],
  ["image/svg+xml", ".svg"],
  ["text/plain", ".txt"],
  ["text/html", ".html"],
  ["text/css", ".css"],
  ["text/csv", ".csv"],
  ["text/markdown", ".md"],
  ["text/xml", ".xml"],
  ["text/javascript", ".js"],
  ["text/typescript", ".ts"],
  ["application/json", ".json"],
  ["application/xml", ".xml"],
  ["application/javascript", ".js"],
  ["application/typescript", ".ts"],
]);
export const ATTACHMENT_EXTENSIONS = new Map([
  [".png", { mimeType: "image/png", extension: ".png" }],
  [".jpg", { mimeType: "image/jpeg", extension: ".jpg" }],
  [".jpeg", { mimeType: "image/jpeg", extension: ".jpg" }],
  [".webp", { mimeType: "image/webp", extension: ".webp" }],
  [".svg", { mimeType: "image/svg+xml", extension: ".svg" }],
  [".txt", { mimeType: "text/plain", extension: ".txt" }],
  [".html", { mimeType: "text/html", extension: ".html" }],
  [".htm", { mimeType: "text/html", extension: ".html" }],
  [".css", { mimeType: "text/css", extension: ".css" }],
  [".csv", { mimeType: "text/csv", extension: ".csv" }],
  [".md", { mimeType: "text/markdown", extension: ".md" }],
  [".markdown", { mimeType: "text/markdown", extension: ".md" }],
  [".xml", { mimeType: "text/xml", extension: ".xml" }],
  [".json", { mimeType: "application/json", extension: ".json" }],
  [".js", { mimeType: "text/javascript", extension: ".js" }],
  [".jsx", { mimeType: "text/javascript", extension: ".jsx" }],
  [".ts", { mimeType: "text/typescript", extension: ".ts" }],
  [".tsx", { mimeType: "text/typescript", extension: ".tsx" }],
]);

export const normalizeProvider = (provider, fallback = "auto") => {
  const normalized = String(provider || fallback).toLowerCase();
  return PROVIDERS.has(normalized) ? normalized : fallback;
};

export const stripMermaidFences = (text) => {
  const trimmed = String(text || "").trim();
  const fenced = trimmed.match(/^```(?:mermaid)?\s*([\s\S]*?)\s*```$/i);
  return (fenced ? fenced[1] : trimmed).trim();
};

export const validateDiagramPayload = (payload, provider) => {
  const mermaid = stripMermaidFences(payload?.mermaid);

  if (!mermaid) {
    throw new BridgeError(
      "The AI provider returned an empty Mermaid diagram. Try a more specific prompt.",
      {
        code: "EMPTY_MERMAID",
        status: 502,
        provider,
      },
    );
  }

  return {
    title: String(payload?.title || "Generated diagram"),
    mermaid,
    notes: Array.isArray(payload?.notes)
      ? payload.notes.map((note) => String(note))
      : [],
  };
};

export const parseJSONFromText = (text) => {
  const trimmed = String(text || "").trim();
  if (!trimmed) {
    throw new BridgeError("The AI provider returned no output.", {
      code: "EMPTY_OUTPUT",
      status: 502,
    });
  }

  try {
    return JSON.parse(trimmed);
  } catch {
    const jsonBlock = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
    if (jsonBlock) {
      return JSON.parse(jsonBlock[1]);
    }

    const firstBrace = trimmed.indexOf("{");
    const lastBrace = trimmed.lastIndexOf("}");
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
    }

    throw new BridgeError("The AI provider returned invalid JSON.", {
      code: "INVALID_JSON",
      status: 502,
    });
  }
};

export const buildDiagramPrompt = (messages) => {
  const conversation = (Array.isArray(messages) ? messages : [])
    .map((message) => {
      const role = message?.role === "assistant" ? "assistant" : "user";
      return `${role.toUpperCase()}:\n${String(message?.content || "").trim()}`;
    })
    .filter(Boolean)
    .join("\n\n");

  return `You generate Mermaid diagrams for Excalidraw.

Return only structured data matching the provided JSON schema.
The "mermaid" value must be a complete, valid Mermaid diagram.
Do not wrap the Mermaid value in Markdown fences.
Prefer flowchart, sequenceDiagram, classDiagram, stateDiagram, or erDiagram when appropriate.
Keep labels concise and readable.

Conversation:
${conversation || "USER:\nCreate a helpful diagram."}`;
};

const getExtension = (fileName) => {
  const dotIndex = fileName.lastIndexOf(".");
  return dotIndex === -1 ? "" : fileName.slice(dotIndex).toLowerCase();
};

export const validateAttachments = (attachments = []) => {
  if (!Array.isArray(attachments)) {
    return [];
  }

  return attachments.slice(0, MAX_ATTACHMENTS).map((attachment) => {
    const name = String(attachment?.name || "attachment").slice(0, 120);
    const extensionInfo = ATTACHMENT_EXTENSIONS.get(getExtension(name));
    const attachmentMimeType = String(attachment?.mimeType || "").toLowerCase();
    const mimeType = ATTACHMENT_MIME_TYPES.has(attachmentMimeType)
      ? attachmentMimeType
      : extensionInfo?.mimeType;

    if (!mimeType) {
      throw new BridgeError(
        "Unsupported attachment type. Use images or text/code files like HTML, CSS, JS, JSON, Markdown, CSV, XML, or TXT.",
        {
          code: "UNSUPPORTED_ATTACHMENT_TYPE",
          status: 400,
        },
      );
    }

    const dataURL = String(attachment?.dataURL || "");
    const match = dataURL.match(/^data:([^;,]+);base64,([\s\S]+)$/i);
    if (!match) {
      throw new BridgeError("Attachment must be a valid data URL.", {
        code: "INVALID_ATTACHMENT_DATA",
        status: 400,
      });
    }

    const data = Buffer.from(match[2], "base64");
    if (!data.length || data.length > MAX_ATTACHMENT_BYTES) {
      throw new BridgeError("Attachment is too large.", {
        code: "ATTACHMENT_TOO_LARGE",
        status: 413,
      });
    }

    const extension = ATTACHMENT_MIME_TYPES.get(mimeType) || extensionInfo.extension;

    return {
      name,
      mimeType,
      extension,
      kind: mimeType.startsWith("image/") ? "image" : "file",
      data,
    };
  });
};
