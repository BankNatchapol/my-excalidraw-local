import { RequestError } from "@excalidraw/excalidraw/errors";

export type LocalAIProvider = "auto" | "codex" | "claude";

export type LLMMessage = {
  role: "user" | "assistant";
  content: string;
};

export type LocalAIAttachment = {
  name: string;
  mimeType: string;
  dataURL: string;
};

type StreamChunk =
  | {
      type: "content";
      delta: string;
    }
  | {
      type: "done";
      finishReason: "stop" | "length" | "content_filter" | "tool_calls" | null;
    }
  | {
      type: "error";
      error: {
        message: string;
        status?: number;
      };
    };

export const LOCAL_AI_PROVIDER_STORAGE_KEY = "excalidraw-ai-provider";
const ENV_AI_BACKEND = import.meta.env.VITE_APP_AI_BACKEND;
const DEFAULT_LOCAL_AI_BACKENDS = [
  "http://127.0.0.1:8787",
  "http://localhost:8787",
];
const LOCAL_AI_BACKEND_CANDIDATES = Array.from(
  new Set([ENV_AI_BACKEND, ...DEFAULT_LOCAL_AI_BACKENDS].filter(Boolean)),
);
export const LOCAL_AI_BACKEND = LOCAL_AI_BACKEND_CANDIDATES[0];

export const normalizeAIProvider = (
  provider: string | null | undefined,
): LocalAIProvider => {
  return provider === "codex" || provider === "claude" ? provider : "auto";
};

export const getStoredAIProvider = (): LocalAIProvider => {
  try {
    return normalizeAIProvider(
      window.localStorage.getItem(LOCAL_AI_PROVIDER_STORAGE_KEY),
    );
  } catch {
    return "auto";
  }
};

export const setStoredAIProvider = (provider: LocalAIProvider) => {
  try {
    window.localStorage.setItem(LOCAL_AI_PROVIDER_STORAGE_KEY, provider);
  } catch {
    // Ignore storage failures. The current session state still updates.
  }
};

async function* parseSSEStream(
  reader: ReadableStreamDefaultReader<Uint8Array>,
): AsyncGenerator<string, void, unknown> {
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    while (true) {
      const { done, value } = await reader.read();

      if (done) {
        break;
      }

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";

      for (const line of lines) {
        const trimmedLine = line.trim();
        if (trimmedLine.startsWith("data: ")) {
          yield trimmedLine.slice(6);
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}

const getFriendlyBridgeError = (error: any) => {
  const message = String(error?.message || "");
  if (
    message.includes("Failed to fetch") ||
    message.includes("NetworkError") ||
    message.includes("Load failed")
  ) {
    return `Local AI bridge is not reachable. Start it with "yarn start:ai", then reload Excalidraw and try Text to diagram again. Tried: ${LOCAL_AI_BACKEND_CANDIDATES.join(
      ", ",
    )}.`;
  }
  return message || "Local AI bridge request failed.";
};

export const resolveLocalAIBackend = async (signal?: AbortSignal) => {
  let lastFetchError: any = null;

  for (const backend of LOCAL_AI_BACKEND_CANDIDATES) {
    try {
      const response = await fetch(`${backend}/health`, {
        cache: "no-store",
        signal,
      });

      if (response.ok) {
        return backend;
      }

      lastFetchError = new RequestError({
        message: `Local AI bridge health check failed at ${backend} with status ${response.status}.`,
        status: response.status,
      });
    } catch (fetchError) {
      lastFetchError = fetchError;
      if (signal?.aborted) {
        throw fetchError;
      }
    }
  }

  throw lastFetchError;
};

export const localAITextToDiagramFetch = async ({
  messages,
  attachments,
  provider,
  onChunk,
  onStreamCreated,
  signal,
}: {
  messages: readonly LLMMessage[];
  attachments?: readonly LocalAIAttachment[];
  provider: LocalAIProvider;
  onChunk?: (chunk: string) => void;
  onStreamCreated?: () => void;
  signal?: AbortSignal;
}) => {
  try {
    let fullResponse = "";
    let error: RequestError | null = null;

    const backend = await resolveLocalAIBackend(signal);
    const response = await fetch(
      `${backend}/v1/ai/text-to-diagram/chat-streaming`,
      {
        method: "POST",
        headers: {
          Accept: "text/event-stream",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ messages, attachments, provider }),
        signal,
      },
    );

    if (!response.ok) {
      const text = await response.text();
      throw new RequestError({
        message: text || "Local AI bridge failed.",
        status: response.status,
      });
    }

    const reader = response.body?.getReader();
    if (!reader) {
      throw new RequestError({
        message: "Couldn't read the local AI bridge response.",
        status: 500,
      });
    }

    onStreamCreated?.();

    for await (const data of parseSSEStream(reader)) {
      if (data === "[DONE]") {
        break;
      }

      try {
        const chunk: StreamChunk = JSON.parse(data);
        if (chunk.type === "content") {
          fullResponse += chunk.delta;
          onChunk?.(chunk.delta);
        } else if (chunk.type === "error") {
          error = new RequestError({
            message: chunk.error.message,
            status: chunk.error.status || 500,
          });
        }
      } catch (parseError) {
        console.warn("Failed to parse local AI bridge SSE data:", data);
      }
    }

    if (error) {
      return { error };
    }

    if (!fullResponse) {
      return {
        error: new RequestError({
          message: "Local AI bridge returned an empty diagram.",
          status: 502,
        }),
      };
    }

    return {
      generatedResponse: fullResponse,
      error: null,
      rateLimit: null,
      rateLimitRemaining: null,
    };
  } catch (error: any) {
    return {
      error: new RequestError({
        message:
          error instanceof RequestError
            ? error.message
            : getFriendlyBridgeError(error),
        status: error?.status || 500,
      }),
    };
  }
};
