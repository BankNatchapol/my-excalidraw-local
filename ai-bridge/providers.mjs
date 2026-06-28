import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import {
  BridgeError,
  buildDiagramPrompt,
  diagramSchema,
  normalizeProvider,
  parseJSONFromText,
  validateAttachments,
  validateDiagramPayload,
} from "./schema.mjs";

const DEFAULT_TIMEOUT_MS = Number(process.env.AI_BRIDGE_TIMEOUT_MS || 120000);

const AUTH_PATTERNS = [
  /not authenticated/i,
  /authentication/i,
  /login/i,
  /sign in/i,
  /unauthorized/i,
  /oauth/i,
];

export const buildCodexArgs = (
  prompt,
  schemaPath,
  imagePaths = [],
  attachmentDir,
) => [
  "exec",
  "--ephemeral",
  "--skip-git-repo-check",
  "--sandbox",
  "read-only",
  ...(attachmentDir ? ["--add-dir", attachmentDir] : []),
  ...imagePaths.flatMap((imagePath) => ["--image", imagePath]),
  "--output-schema",
  schemaPath,
  prompt,
];

export const buildClaudeArgs = (prompt, schema, imageDir) => [
  "-p",
  prompt,
  ...(imageDir ? ["--add-dir", imageDir] : []),
  "--output-format",
  "json",
  "--json-schema",
  JSON.stringify(schema),
];

const commandNotFoundError = (provider) =>
  new BridgeError(
    `${
      provider === "codex" ? "Codex" : "Claude Code"
    } CLI was not found. Install it and log in from Terminal first.`,
    {
      code: "PROVIDER_MISSING",
      status: 503,
      provider,
    },
  );

const providerFailedError = (provider, output, exitCode) => {
  const message = output.trim();
  const isAuth = AUTH_PATTERNS.some((pattern) => pattern.test(message));
  return new BridgeError(
    isAuth
      ? `${
          provider === "codex" ? "Codex" : "Claude Code"
        } is not logged in. Run "${provider}" in Terminal and sign in first.`
      : `${
          provider === "codex" ? "Codex" : "Claude Code"
        } failed to generate a diagram.${message ? `\n\n${message}` : ""}`,
    {
      code: isAuth ? "PROVIDER_AUTH" : "PROVIDER_FAILED",
      status: isAuth ? 401 : 502,
      provider,
      exitCode,
    },
  );
};

export const runCommand = (
  command,
  args,
  { cwd = process.cwd(), timeoutMs = DEFAULT_TIMEOUT_MS } = {},
) =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    let settled = false;

    const timeout = setTimeout(() => {
      if (settled) {
        return;
      }
      settled = true;
      child.kill("SIGTERM");
      reject(
        new BridgeError(
          "The AI provider timed out while generating a diagram.",
          {
            code: "PROVIDER_TIMEOUT",
            status: 504,
          },
        ),
      );
    }, timeoutMs);

    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });

    child.on("error", (error) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timeout);
      reject(error);
    });

    child.on("close", (code) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timeout);
      resolve({ code, stdout, stderr });
    });
  });

export const checkProviderAvailable = async (provider) => {
  try {
    const command = provider === "codex" ? "codex" : "claude";
    const result = await runCommand(command, ["--version"], {
      timeoutMs: 5000,
    });
    return {
      available: result.code === 0,
      detail: (result.stdout || result.stderr).trim(),
    };
  } catch (error) {
    return {
      available: false,
      detail: error.code === "ENOENT" ? "Command not found" : error.message,
    };
  }
};

const withSchemaFile = async (fn) => {
  const dir = await mkdtemp(path.join(tmpdir(), "excalidraw-ai-"));
  const schemaPath = path.join(dir, "diagram.schema.json");
  await writeFile(schemaPath, JSON.stringify(diagramSchema), "utf8");
  try {
    return await fn(schemaPath);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
};

const sanitizeFileName = (name, fallback) => {
  const sanitized = String(name || fallback)
    .replace(/[/\\?%*:|"<>]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
  return sanitized || fallback;
};

const withAttachmentFiles = async (attachments, fn) => {
  const validAttachments = validateAttachments(attachments);
  if (!validAttachments.length) {
    return fn({ attachmentPaths: [], imagePaths: [] });
  }

  const dir = await mkdtemp(path.join(tmpdir(), "excalidraw-ai-attachments-"));
  try {
    const attachmentPaths = [];
    const imagePaths = [];
    for (const [index, attachment] of validAttachments.entries()) {
      const imagePath = path.join(
        dir,
        `${index + 1}-${sanitizeFileName(
          attachment.name,
          `attachment${attachment.extension}`,
        )}`,
      );
      await writeFile(imagePath, attachment.data);
      attachmentPaths.push({ path: imagePath, kind: attachment.kind });
      if (attachment.kind === "image") {
        imagePaths.push(imagePath);
      }
    }
    return await fn({ attachmentPaths, imagePaths, attachmentDir: dir });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
};

export const parseCodexOutput = (stdout) => parseJSONFromText(stdout);

export const parseClaudeOutput = (stdout) => {
  const parsed = parseJSONFromText(stdout);
  return parsed.structured_output || parsed;
};

const buildPromptWithAttachmentContext = (
  messages,
  attachmentPaths,
  imagePaths,
) => {
  const prompt = buildDiagramPrompt(messages);
  if (!attachmentPaths.length) {
    return prompt;
  }

  const fileContext = attachmentPaths
    .map((attachment) => `- ${attachment.path} (${attachment.kind})`)
    .join("\n");

  return `${prompt}

Attached reference files:
${fileContext}

Important: inspect the attached reference file${
    attachmentPaths.length === 1 ? "" : "s"
  } before generating Mermaid. Image files are visual references. Text/code files such as HTML, CSS, JS, JSON, Markdown, CSV, XML, and TXT are source references. If the prompt says "this diagram", "this file", or similar, it refers to the attached file${
    attachmentPaths.length === 1 ? "" : "s"
  }. Do not ask the user to attach files; they are already attached.`;
};

export const generateWithCodex = async (messages, options = {}) => {
  return withAttachmentFiles(options.attachments, (attachmentContext) =>
    withSchemaFile(async (schemaPath) => {
      const prompt = buildPromptWithAttachmentContext(
        messages,
        attachmentContext.attachmentPaths,
        attachmentContext.imagePaths,
      );
      let result;
      try {
        result = await runCommand(
          "codex",
          buildCodexArgs(
            prompt,
            schemaPath,
            attachmentContext.imagePaths,
            attachmentContext.attachmentDir,
          ),
          {
            cwd: attachmentContext.attachmentDir || process.cwd(),
            timeoutMs: options.timeoutMs,
          },
        );
      } catch (error) {
        if (error.code === "ENOENT") {
          throw commandNotFoundError("codex");
        }
        throw error;
      }

      if (result.code !== 0) {
        throw providerFailedError(
          "codex",
          `${result.stderr}\n${result.stdout}`,
          result.code,
        );
      }

      return validateDiagramPayload(parseCodexOutput(result.stdout), "codex");
    }),
  );
};

export const generateWithClaude = async (messages, options = {}) => {
  return withAttachmentFiles(options.attachments, async (attachmentContext) => {
    const prompt = buildPromptWithAttachmentContext(
      messages,
      attachmentContext.attachmentPaths,
      attachmentContext.imagePaths,
    );
    let result;
    try {
      result = await runCommand(
        "claude",
        buildClaudeArgs(
          prompt,
          diagramSchema,
          attachmentContext.attachmentDir,
        ),
        {
          cwd: attachmentContext.attachmentDir || process.cwd(),
          timeoutMs: options.timeoutMs,
        },
      );
    } catch (error) {
      if (error.code === "ENOENT") {
        throw commandNotFoundError("claude");
      }
      throw error;
    }

    if (result.code !== 0) {
      throw providerFailedError(
        "claude",
        `${result.stderr}\n${result.stdout}`,
        result.code,
      );
    }

    return validateDiagramPayload(parseClaudeOutput(result.stdout), "claude");
  });
};

export const generateDiagram = async (messages, options = {}) => {
  const provider = normalizeProvider(
    options.provider,
    normalizeProvider(process.env.AI_BRIDGE_PROVIDER, "auto"),
  );

  if (provider === "codex") {
    return {
      provider: "codex",
      diagram: await generateWithCodex(messages, options),
    };
  }

  if (provider === "claude") {
    return {
      provider: "claude",
      diagram: await generateWithClaude(messages, options),
    };
  }

  try {
    return {
      provider: "codex",
      diagram: await generateWithCodex(messages, options),
    };
  } catch (codexError) {
    try {
      return {
        provider: "claude",
        diagram: await generateWithClaude(messages, options),
      };
    } catch (claudeError) {
      throw new BridgeError(
        `Both local AI providers failed.\n\nCodex: ${codexError.message}\n\nClaude: ${claudeError.message}`,
        {
          code: "ALL_PROVIDERS_FAILED",
          status: 502,
        },
      );
    }
  }
};
