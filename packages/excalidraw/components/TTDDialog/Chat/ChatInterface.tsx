import React, { useRef, useEffect, useLayoutEffect, useState } from "react";
import { KEYS } from "@excalidraw/common";

import {
  ArrowRightIcon,
  CloseIcon,
  file as FileIcon,
  stop as StopIcon,
} from "../../icons";
import { InlineIcon } from "../../InlineIcon";

import { t } from "../../../i18n";

import { TTDWelcomeMessage } from "../TTDWelcomeMessage";

import { ChatMessage } from "./ChatMessage";

import type { DiagramAttachment, TChat, TTTDDialog } from "../types";

import type { FormEventHandler } from "react";

const MAX_ATTACHMENTS = 5;
const MAX_ATTACHMENT_SIZE = 5 * 1024 * 1024;
const ATTACHMENT_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/svg+xml",
  "text/plain",
  "text/html",
  "text/css",
  "text/csv",
  "text/markdown",
  "text/xml",
  "text/javascript",
  "text/typescript",
  "application/json",
  "application/xml",
  "application/javascript",
  "application/typescript",
]);
const ATTACHMENT_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".svg",
  ".txt",
  ".html",
  ".htm",
  ".css",
  ".csv",
  ".md",
  ".markdown",
  ".xml",
  ".json",
  ".js",
  ".jsx",
  ".ts",
  ".tsx",
]);

const getFileExtension = (fileName: string) => {
  const dotIndex = fileName.lastIndexOf(".");
  return dotIndex === -1 ? "" : fileName.slice(dotIndex).toLowerCase();
};

const isAcceptedAttachmentFile = (file: File) => {
  return (
    file.size <= MAX_ATTACHMENT_SIZE &&
    (ATTACHMENT_MIME_TYPES.has(file.type) ||
      ATTACHMENT_EXTENSIONS.has(getFileExtension(file.name)))
  );
};

const fileToAttachment = (file: File): Promise<DiagramAttachment> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      resolve({
        name: file.name || "image",
        mimeType: file.type,
        dataURL: String(reader.result || ""),
      });
    };
    reader.onerror = () =>
      reject(reader.error || new Error("Could not read attachment."));
    reader.readAsDataURL(file);
  });

const getAcceptedAttachmentFiles = (files: File[], availableSlots: number) => {
  return files.filter(isAcceptedAttachmentFile).slice(0, availableSlots);
};

export const ChatInterface = ({
  chatId,
  messages,
  currentPrompt,
  onPromptChange,
  onGenerate,
  isGenerating,
  rateLimits,
  onAbort,
  onMermaidTabClick,
  onAiRepairClick,
  onDeleteMessage,
  onInsertMessage,
  onRetry,
  renderWelcomeScreen,
  renderWarning,
}: {
  chatId: string;
  messages: TChat.ChatMessage[];
  currentPrompt: string;
  onPromptChange: (prompt: string) => void;
  onGenerate: TTTDDialog.OnGenerate;
  isGenerating: boolean;
  rateLimits?: {
    rateLimit: number;
    rateLimitRemaining: number;
  } | null;
  onViewAsMermaid?: () => void;
  generatedResponse?: string | null;
  onAbort?: () => void;
  onMermaidTabClick?: (message: TChat.ChatMessage) => void;
  onAiRepairClick?: (message: TChat.ChatMessage) => void;
  onDeleteMessage?: (messageId: string) => void;
  onInsertMessage?: (message: TChat.ChatMessage) => void;
  onRetry?: (message: TChat.ChatMessage) => void;
  renderWelcomeScreen?: TTTDDialog.renderWelcomeScreen;
  renderWarning?: TTTDDialog.renderWarning;
}) => {
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [attachments, setAttachments] = useState<DiagramAttachment[]>([]);
  const [isReadingAttachments, setIsReadingAttachments] = useState(false);

  useLayoutEffect(() => {
    messagesEndRef.current?.scrollIntoView();
  }, [messages]);

  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.focus();
    }
  }, [chatId]);

  const handleInputChange = (event: React.ChangeEvent<HTMLTextAreaElement>) => {
    const value = event.target.value;
    onPromptChange(value);
  };

  const handleImageInputChange = async (
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const files = Array.from(event.target.files || []);
    event.target.value = "";

    await addAttachments(files);
  };

  const addAttachments = async (files: File[]) => {
    const remainingSlots = MAX_ATTACHMENTS - attachments.length;
    const nextFiles = getAcceptedAttachmentFiles(files, remainingSlots);

    if (!nextFiles.length) {
      return;
    }

    setIsReadingAttachments(true);
    try {
      const nextAttachments = await Promise.all(
        nextFiles.map(fileToAttachment),
      );
      setAttachments((currentAttachments) => [
        ...currentAttachments,
        ...nextAttachments,
      ]);
    } finally {
      setIsReadingAttachments(false);
    }
  };

  const handlePaste = async (
    event: React.ClipboardEvent<HTMLTextAreaElement>,
  ) => {
    const files = Array.from(event.clipboardData.files || []);
    const pastedFiles = getAcceptedAttachmentFiles(
      files,
      MAX_ATTACHMENTS - attachments.length,
    );

    if (!pastedFiles.length) {
      return;
    }

    event.preventDefault();
    await addAttachments(pastedFiles);
  };

  const handleRemoveAttachment = (index: number) => {
    setAttachments((currentAttachments) =>
      currentAttachments.filter(
        (_, attachmentIndex) => attachmentIndex !== index,
      ),
    );
  };

  const handleSubmit = () => {
    if (isGenerating && onAbort) {
      onAbort();
      return;
    }

    const trimmedPrompt = currentPrompt.trim();
    if (!trimmedPrompt) {
      return;
    }

    onGenerate({ prompt: trimmedPrompt, attachments });
    onPromptChange("");
    setAttachments([]);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === KEYS.ENTER && !event.shiftKey) {
      event.preventDefault();
      if (!isGenerating) {
        handleSubmit();
      }
    }
  };

  const canSend =
    currentPrompt.trim().length > 3 &&
    !isGenerating &&
    !isReadingAttachments &&
    (rateLimits?.rateLimitRemaining ?? 1) > 0;

  const canStop = isGenerating && !!onAbort;

  const onInput: FormEventHandler<HTMLTextAreaElement> = (ev) => {
    const target = ev.target as HTMLTextAreaElement;
    target.style.height = "auto";
    target.style.height = `${Math.min(target.scrollHeight, 120)}px`;
  };

  return (
    <div className="chat-interface">
      <div className="chat-interface__messages">
        {messages.length === 0 ? (
          <div className="chat-interface__welcome-screen">
            {renderWelcomeScreen ? (
              renderWelcomeScreen({ rateLimits: rateLimits ?? null })
            ) : (
              <TTDWelcomeMessage />
            )}
          </div>
        ) : (
          messages.map((message, index) => (
            <ChatMessage
              key={message.id}
              message={message}
              onMermaidTabClick={onMermaidTabClick}
              onAiRepairClick={onAiRepairClick}
              onDeleteMessage={onDeleteMessage}
              onInsertMessage={onInsertMessage}
              onRetry={onRetry}
              rateLimitRemaining={rateLimits?.rateLimitRemaining}
              isLastMessage={index === messages.length - 1}
              renderWarning={renderWarning}
              // so we don't allow to repair parse errors which aren't the last message
              allowFixingParseError={
                message.errorType === "parse" && index === messages.length - 1
              }
            />
          ))
        )}
        <div ref={messagesEndRef} id="messages-end" />
      </div>

      <div className="chat-interface__input-container">
        <div className="chat-interface__input-outer">
          <div
            className="chat-interface__input-wrapper"
            style={{
              borderColor: isGenerating
                ? "var(--dialog-border-color)"
                : undefined,
            }}
          >
            <input
              ref={fileInputRef}
              className="chat-interface__file-input"
              type="file"
              accept="image/png,image/jpeg,image/webp,image/svg+xml,.txt,.html,.htm,.css,.csv,.md,.markdown,.xml,.json,.js,.jsx,.ts,.tsx"
              multiple
              onChange={handleImageInputChange}
            />
            <button
              aria-label="Attach file"
              className="chat-interface__attach-button"
              disabled={
                isGenerating ||
                isReadingAttachments ||
                attachments.length >= MAX_ATTACHMENTS
              }
              onClick={() => fileInputRef.current?.click()}
              title="Attach file"
              type="button"
            >
              <InlineIcon size="1.1em" icon={FileIcon} />
            </button>
            <div className="chat-interface__input-main">
              {attachments.length > 0 && (
                <div className="chat-interface__attachments">
                  {attachments.map((attachment, index) => (
                    <div
                      className="chat-interface__attachment"
                      key={`${attachment.name}-${index}`}
                      title={attachment.name}
                    >
                      <span>{attachment.name}</span>
                      <button
                        aria-label={`Remove ${attachment.name}`}
                        onClick={() => handleRemoveAttachment(index)}
                        type="button"
                      >
                        <InlineIcon size="1em" icon={CloseIcon} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
              <textarea
                ref={textareaRef}
                autoFocus
                className="chat-interface__input"
                value={currentPrompt}
                onChange={handleInputChange}
                onKeyDown={handleKeyDown}
                onPaste={handlePaste}
                placeholder={
                  isGenerating
                    ? t("chat.generating")
                    : isReadingAttachments
                    ? "Attaching file..."
                    : rateLimits?.rateLimitRemaining === 0
                    ? t("chat.rateLimit.messageLimitInputPlaceholder")
                    : messages.length > 0
                    ? t("chat.inputPlaceholderWithMessages")
                    : t("chat.inputPlaceholder", { shortcut: "Shift + Enter" })
                }
                disabled={rateLimits?.rateLimitRemaining === 0}
                rows={1}
                cols={30}
                onInput={onInput}
              />
            </div>
            <button
              className="chat-interface__send-button"
              onClick={handleSubmit}
              disabled={!canSend && !canStop}
              type="button"
            >
              <InlineIcon
                size="1.5em"
                icon={isGenerating ? StopIcon : ArrowRightIcon}
              />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
