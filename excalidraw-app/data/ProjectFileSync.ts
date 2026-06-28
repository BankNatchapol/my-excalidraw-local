import { MIME_TYPES } from "@excalidraw/common";
import { serializeAsJSON } from "@excalidraw/excalidraw/data/json";
import { createStore, del, get, set } from "idb-keyval";

import type { BinaryFiles } from "@excalidraw/excalidraw/types";

import { STORAGE_KEYS } from "../app_constants";

import { ProjectStorage } from "./ProjectStorage";

import type { LocalProject } from "./ProjectStorage";

const syncStore = createStore(
  `${STORAGE_KEYS.IDB_PROJECT_SYNC}-db`,
  `${STORAGE_KEYS.IDB_PROJECT_SYNC}-store`,
);

const DIRECTORY_HANDLE_KEY = "directory-handle";

type FileSystemPermissionDescriptor = {
  mode: "read" | "readwrite";
};

type WritableDirectoryHandle = FileSystemDirectoryHandle & {
  queryPermission: (
    descriptor?: FileSystemPermissionDescriptor,
  ) => Promise<PermissionState>;
  requestPermission: (
    descriptor?: FileSystemPermissionDescriptor,
  ) => Promise<PermissionState>;
};

const sanitizeFileName = (name: string) => {
  const sanitized = name
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, "-")
    .replace(/\s+/g, " ")
    .replace(/^\.+/, "")
    .slice(0, 120);
  return sanitized || "Untitled";
};

const getProjectFileName = (project: LocalProject) => {
  return `${sanitizeFileName(project.name)}.excalidraw`;
};

const requestDirectoryPermission = async (
  directoryHandle: FileSystemDirectoryHandle,
) => {
  const writableDirectoryHandle = directoryHandle as WritableDirectoryHandle;
  const opts = { mode: "readwrite" as const };
  if ((await writableDirectoryHandle.queryPermission(opts)) === "granted") {
    return true;
  }
  return (await writableDirectoryHandle.requestPermission(opts)) === "granted";
};

const getDirectoryHandle = async () => {
  const directoryHandle = await get<FileSystemDirectoryHandle>(
    DIRECTORY_HANDLE_KEY,
    syncStore,
  );
  if (!directoryHandle) {
    return null;
  }
  if (!(await requestDirectoryPermission(directoryHandle))) {
    return null;
  }
  return directoryHandle;
};

export class ProjectFileSync {
  static isSupported() {
    return "showDirectoryPicker" in window;
  }

  static async hasSyncDirectory() {
    return !!(await get<FileSystemDirectoryHandle>(
      DIRECTORY_HANDLE_KEY,
      syncStore,
    ));
  }

  static async chooseDirectory() {
    if (!ProjectFileSync.isSupported()) {
      throw new Error("Project file sync requires a browser with folder access.");
    }
    const directoryHandle = await (
      window as typeof window & {
        showDirectoryPicker: (opts?: {
          mode?: "read" | "readwrite";
        }) => Promise<FileSystemDirectoryHandle>;
      }
    ).showDirectoryPicker({ mode: "readwrite" });
    if (!(await requestDirectoryPermission(directoryHandle))) {
      throw new Error("Write permission was not granted for this folder.");
    }
    await set(DIRECTORY_HANDLE_KEY, directoryHandle, syncStore);
    return directoryHandle;
  }

  static async clearDirectory() {
    await del(DIRECTORY_HANDLE_KEY, syncStore);
  }

  static async saveProject(project: LocalProject, files: BinaryFiles) {
    const directoryHandle = await getDirectoryHandle();
    if (!directoryHandle) {
      return false;
    }

    const nextFileName = getProjectFileName(project);
    try {
      if (project.syncedFileName && project.syncedFileName !== nextFileName) {
        await directoryHandle.removeEntry(project.syncedFileName).catch(() => {
          // Old file may already be gone. The next write still succeeds.
        });
      }

      const fileHandle = await directoryHandle.getFileHandle(nextFileName, {
        create: true,
      });
      const writable = await fileHandle.createWritable();
      await writable.write(
        new Blob(
          [
            serializeAsJSON(
              project.elements,
              project.appState || {},
              files,
              "local",
            ),
          ],
          { type: MIME_TYPES.excalidraw },
        ),
      );
      await writable.close();

      if (project.syncedFileName !== nextFileName) {
        await ProjectStorage.setSyncedFileName(project.id, nextFileName);
      }
      return true;
    } catch (error) {
      console.warn("Failed to sync Excalidraw project file:", error);
      return false;
    }
  }

  static async deleteProjectFile(project: LocalProject) {
    const directoryHandle = await getDirectoryHandle();
    if (!directoryHandle || !project.syncedFileName) {
      return;
    }
    await directoryHandle.removeEntry(project.syncedFileName).catch(() => {
      // Already removed or no longer accessible.
    });
  }
}
