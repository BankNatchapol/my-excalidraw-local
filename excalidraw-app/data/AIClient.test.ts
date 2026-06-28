import { describe, expect, it, vi } from "vitest";

import {
  getStoredAIProvider,
  localAITextToDiagramFetch,
  normalizeAIProvider,
  setStoredAIProvider,
} from "./AIClient";

describe("AIClient", () => {
  it("normalizes providers", () => {
    expect(normalizeAIProvider("codex")).toBe("codex");
    expect(normalizeAIProvider("claude")).toBe("claude");
    expect(normalizeAIProvider("unknown")).toBe("auto");
  });

  it("persists provider selection", () => {
    setStoredAIProvider("claude");
    expect(getStoredAIProvider()).toBe("claude");
  });

  it("sends provider and parses SSE content", async () => {
    const encoder = new TextEncoder();
    const fetchMock = vi
      .spyOn(window, "fetch")
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true })))
      .mockResolvedValueOnce(
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(
                encoder.encode(
                  `data: ${JSON.stringify({
                    type: "content",
                    delta: "flowchart TD\nA-->B",
                  })}\n\n`,
                ),
              );
              controller.enqueue(encoder.encode("data: [DONE]\n\n"));
              controller.close();
            },
          }),
          { status: 200 },
        ),
      );

    const result = await localAITextToDiagramFetch({
      provider: "codex",
      messages: [{ role: "user", content: "make a diagram" }],
    });

    expect(String(fetchMock.mock.calls[0][0])).toContain("/health");
    expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toEqual({
      provider: "codex",
      messages: [{ role: "user", content: "make a diagram" }],
    });
    expect(result.generatedResponse).toBe("flowchart TD\nA-->B");
    fetchMock.mockRestore();
  });

  it("shows friendly message when the bridge is not running", async () => {
    const fetchMock = vi
      .spyOn(window, "fetch")
      .mockRejectedValue(new TypeError("Failed to fetch"));

    const result = await localAITextToDiagramFetch({
      provider: "auto",
      messages: [{ role: "user", content: "make a diagram" }],
    });

    expect(result.error?.message).toContain("yarn start:ai");
    fetchMock.mockRestore();
  });
});
