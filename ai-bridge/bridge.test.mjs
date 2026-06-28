import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  buildClaudeArgs,
  buildCodexArgs,
  generateDiagram,
  parseClaudeOutput,
  parseCodexOutput,
} from "./providers.mjs";
import {
  stripMermaidFences,
  validateAttachments,
  validateDiagramPayload,
} from "./schema.mjs";

let originalPath;
let tempDir;

const writeFakeCommand = async (name, script) => {
  const file = path.join(tempDir, name);
  await writeFile(file, `#!/usr/bin/env node\n${script}`, {
    mode: 0o755,
  });
  return file;
};

beforeEach(async () => {
  originalPath = process.env.PATH;
  tempDir = await mkdtemp(path.join(tmpdir(), "excalidraw-ai-test-"));
  process.env.PATH = `${tempDir}:${originalPath}`;
});

afterEach(async () => {
  process.env.PATH = originalPath;
  delete process.env.AI_BRIDGE_PROVIDER;
  await rm(tempDir, { recursive: true, force: true });
});

describe("ai bridge providers", () => {
  it("builds the codex command", () => {
    expect(
      buildCodexArgs("prompt", "/tmp/schema.json", ["/tmp/image.png"], "/tmp"),
    ).toEqual([
      "exec",
      "--ephemeral",
      "--skip-git-repo-check",
      "--sandbox",
      "read-only",
      "--add-dir",
      "/tmp",
      "--image",
      "/tmp/image.png",
      "--output-schema",
      "/tmp/schema.json",
      "prompt",
    ]);
  });

  it("builds the claude command", () => {
    const args = buildClaudeArgs("prompt", { type: "object" });
    expect(args.slice(0, 5)).toEqual([
      "-p",
      "prompt",
      "--output-format",
      "json",
      "--json-schema",
    ]);
    expect(JSON.parse(args[5])).toEqual({ type: "object" });
  });

  it("parses codex JSON output", () => {
    expect(
      parseCodexOutput(
        JSON.stringify({
          title: "T",
          mermaid: "flowchart TD\nA-->B",
          notes: [],
        }),
      ),
    ).toEqual({ title: "T", mermaid: "flowchart TD\nA-->B", notes: [] });
  });

  it("parses claude structured output", () => {
    expect(
      parseClaudeOutput(
        JSON.stringify({
          result: "ok",
          structured_output: {
            title: "T",
            mermaid: "sequenceDiagram\nA->>B: Hi",
            notes: [],
          },
        }),
      ),
    ).toEqual({
      title: "T",
      mermaid: "sequenceDiagram\nA->>B: Hi",
      notes: [],
    });
  });

  it("strips Mermaid fences and rejects empty diagrams", () => {
    expect(stripMermaidFences("```mermaid\nflowchart TD\nA-->B\n```")).toBe(
      "flowchart TD\nA-->B",
    );
    expect(() =>
      validateDiagramPayload({ title: "T", mermaid: "", notes: [] }, "codex"),
    ).toThrow(/empty Mermaid/i);
  });

  it("validates image and source file data URL attachments", () => {
    const attachments = validateAttachments([
      {
        name: "diagram.png",
        mimeType: "image/png",
        dataURL: `data:image/png;base64,${Buffer.from("png").toString(
          "base64",
        )}`,
      },
      {
        name: "index.html",
        mimeType: "text/html",
        dataURL: `data:text/html;base64,${Buffer.from("<main />").toString(
          "base64",
        )}`,
      },
    ]);

    expect(attachments).toHaveLength(2);
    expect(attachments[0].extension).toBe(".png");
    expect(attachments[0].kind).toBe("image");
    expect(attachments[0].data.toString()).toBe("png");
    expect(attachments[1].extension).toBe(".html");
    expect(attachments[1].kind).toBe("file");
    expect(attachments[1].data.toString()).toBe("<main />");
    expect(() =>
      validateAttachments([
        {
          name: "archive.zip",
          mimeType: "application/zip",
          dataURL: "data:application/zip;base64,Zm9v",
        },
      ]),
    ).toThrow(/unsupported attachment/i);
  });

  it("falls back from codex to claude in auto mode", async () => {
    await writeFakeCommand("codex", "process.exit(1);");
    await writeFakeCommand(
      "claude",
      `console.log(JSON.stringify({ structured_output: { title: "Claude", mermaid: "flowchart TD\\\\nA-->B", notes: [] } }));`,
    );

    const result = await generateDiagram(
      [{ role: "user", content: "diagram" }],
      {
        provider: "auto",
        timeoutMs: 5000,
      },
    );

    expect(result.provider).toBe("claude");
    expect(result.diagram.mermaid).toBe("flowchart TD\\nA-->B");
  });

  it("does not require API key environment variables", async () => {
    delete process.env.OPENAI_API_KEY;
    delete process.env.CODEX_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;

    await writeFakeCommand(
      "codex",
      `console.log(JSON.stringify({ title: "Codex", mermaid: "flowchart TD\\\\nA-->B", notes: [] }));`,
    );

    const result = await generateDiagram(
      [{ role: "user", content: "diagram" }],
      {
        provider: "codex",
        timeoutMs: 5000,
      },
    );

    expect(result.provider).toBe("codex");
    expect(result.diagram.mermaid).toBe("flowchart TD\\nA-->B");
  });
});
