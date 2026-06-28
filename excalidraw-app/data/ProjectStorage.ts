import { clearAppStateForLocalStorage } from "@excalidraw/excalidraw/appState";
import { getDefaultAppState } from "@excalidraw/excalidraw/appState";
import { isInitializedImageElement } from "@excalidraw/element";
import { getNonDeletedElements } from "@excalidraw/element";
import { clear, createStore, del, entries, get, set, values } from "idb-keyval";

import type { ExcalidrawElement, FileId } from "@excalidraw/element/types";
import type { AppState, BinaryFiles } from "@excalidraw/excalidraw/types";
import type { ImportedDataState } from "@excalidraw/excalidraw/data/types";

import { STORAGE_KEYS } from "../app_constants";

import { importFromLocalStorage } from "./localStorage";

export type LocalProject = {
  id: string;
  name: string;
  elements: readonly ExcalidrawElement[];
  appState: Partial<AppState> | null;
  createdAt: number;
  updatedAt: number;
  lastOpenedAt: number;
  open: boolean;
  fileIds: FileId[];
  syncedFileName?: string;
};

const projectsStore = createStore(
  `${STORAGE_KEYS.IDB_PROJECTS}-db`,
  `${STORAGE_KEYS.IDB_PROJECTS}-store`,
);

const createId = () => {
  if (crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `project-${Date.now()}-${Math.random().toString(36).slice(2)}`;
};

const getFileIdsFromElements = (
  elements: readonly ExcalidrawElement[],
): FileId[] => {
  const fileIds = new Set<FileId>();
  for (const element of elements) {
    if (isInitializedImageElement(element)) {
      fileIds.add(element.fileId);
    }
  }
  return [...fileIds];
};

const normalizeProjectName = (name: string) => {
  return name.trim() || "Untitled";
};

const getUniqueName = (projects: LocalProject[], baseName: string) => {
  const normalizedBaseName = normalizeProjectName(baseName);
  const names = new Set(projects.map((project) => project.name));
  if (!names.has(normalizedBaseName)) {
    return normalizedBaseName;
  }

  let index = 2;
  while (names.has(`${normalizedBaseName} ${index}`)) {
    index++;
  }
  return `${normalizedBaseName} ${index}`;
};

const getActiveProjectId = () => {
  try {
    return localStorage.getItem(STORAGE_KEYS.LOCAL_STORAGE_ACTIVE_PROJECT);
  } catch (error) {
    console.error(error);
    return null;
  }
};

const setActiveProjectId = (id: string) => {
  try {
    localStorage.setItem(STORAGE_KEYS.LOCAL_STORAGE_ACTIVE_PROJECT, id);
  } catch (error) {
    console.error(error);
  }
};

const hasMigrated = () => {
  try {
    return localStorage.getItem(STORAGE_KEYS.LOCAL_STORAGE_PROJECTS_MIGRATED);
  } catch (error) {
    console.error(error);
    return false;
  }
};

const setMigrated = () => {
  try {
    localStorage.setItem(STORAGE_KEYS.LOCAL_STORAGE_PROJECTS_MIGRATED, "1");
  } catch (error) {
    console.error(error);
  }
};

const putProject = async (project: LocalProject) => {
  await set(project.id, project, projectsStore);
  return project;
};

export class ProjectStorage {
  static async listProjects(opts?: {
    openOnly?: boolean;
  }): Promise<LocalProject[]> {
    const projects = (await values(projectsStore)) as LocalProject[];
    return projects
      .filter((project) => !opts?.openOnly || project.open)
      .sort((a, b) => b.lastOpenedAt - a.lastOpenedAt);
  }

  static async getProject(id: string) {
    return (await get<LocalProject>(id, projectsStore)) || null;
  }

  static getActiveProjectId = getActiveProjectId;

  static async ensureReady() {
    if (!hasMigrated()) {
      const existingProjects = await ProjectStorage.listProjects();
      if (!existingProjects.length) {
        const localDataState = importFromLocalStorage();
        const hasLegacyScene =
          !!localDataState.elements.length || !!localDataState.appState;
        const project = await ProjectStorage.createProject(
          hasLegacyScene ? "Migrated drawing" : "Untitled",
          {
            elements: localDataState.elements,
            appState: localDataState.appState,
          },
        );
        setActiveProjectId(project.id);
      }
      setMigrated();
    }

    const activeProjectId = getActiveProjectId();
    const projects = await ProjectStorage.listProjects();
    const activeProject = activeProjectId
      ? await ProjectStorage.getProject(activeProjectId)
      : null;

    if (activeProject) {
      return activeProject;
    }

    const openProject = projects.find((project) => project.open);
    if (openProject) {
      setActiveProjectId(openProject.id);
      return openProject;
    }

    const project = await ProjectStorage.createProject();
    setActiveProjectId(project.id);
    return project;
  }

  static async createProject(
    name = "Untitled",
    data?: Pick<ImportedDataState, "elements" | "appState">,
  ) {
    const now = Date.now();
    const projects = await ProjectStorage.listProjects();
    const elements = data?.elements ? [...data.elements] : [];
    const appState = data?.appState
      ? clearAppStateForLocalStorage({
          ...getDefaultAppState(),
          ...data.appState,
        } as AppState)
      : null;
    const project: LocalProject = {
      id: createId(),
      name: getUniqueName(projects, name),
      elements,
      appState,
      createdAt: now,
      updatedAt: now,
      lastOpenedAt: now,
      open: true,
      fileIds: getFileIdsFromElements(elements),
    };
    await putProject(project);
    return project;
  }

  static async openProject(id: string) {
    const project = await ProjectStorage.getProject(id);
    if (!project) {
      return null;
    }
    const nextProject = {
      ...project,
      open: true,
      lastOpenedAt: Date.now(),
    };
    await putProject(nextProject);
    setActiveProjectId(id);
    return nextProject;
  }

  static async closeProject(id: string) {
    const project = await ProjectStorage.getProject(id);
    if (!project) {
      return null;
    }

    const openProjects = await ProjectStorage.listProjects({ openOnly: true });
    if (
      project.open &&
      openProjects.length <= 1 &&
      openProjects[0]?.id === project.id
    ) {
      setActiveProjectId(project.id);
      return project;
    }

    const nextProject = { ...project, open: false };
    await putProject(nextProject);

    if (getActiveProjectId() === id) {
      const nextOpenProject = (
        await ProjectStorage.listProjects({
          openOnly: true,
        })
      ).find((candidate) => candidate.id !== id);
      if (nextOpenProject) {
        setActiveProjectId(nextOpenProject.id);
        return nextOpenProject;
      }
      setActiveProjectId(project.id);
      return project;
    }
    return nextProject;
  }

  static async renameProject(id: string, name: string) {
    const project = await ProjectStorage.getProject(id);
    if (!project) {
      return null;
    }
    const projects = (await ProjectStorage.listProjects()).filter(
      (candidate) => candidate.id !== id,
    );
    const normalizedName = normalizeProjectName(name);
    let nextName = getUniqueName(projects, normalizedName);
    if (nextName === project.name && normalizedName !== project.name) {
      nextName = getUniqueName([...projects, project], normalizedName);
    }
    const nextProject = {
      ...project,
      name: nextName,
      updatedAt: Date.now(),
    };
    await putProject(nextProject);
    return nextProject;
  }

  static async setSyncedFileName(id: string, syncedFileName: string | null) {
    const project = await ProjectStorage.getProject(id);
    if (!project) {
      return null;
    }
    const nextProject = {
      ...project,
      syncedFileName: syncedFileName || undefined,
    };
    await putProject(nextProject);
    return nextProject;
  }

  static async duplicateProject(id: string) {
    const project = await ProjectStorage.getProject(id);
    if (!project) {
      return null;
    }
    return ProjectStorage.createProject(`${project.name} copy`, {
      elements: project.elements,
      appState: project.appState,
    });
  }

  static async deleteProject(id: string) {
    await del(id, projectsStore);
    if (getActiveProjectId() === id) {
      const nextProject =
        (await ProjectStorage.listProjects({ openOnly: true }))[0] ||
        (await ProjectStorage.listProjects())[0] ||
        (await ProjectStorage.createProject());
      return ProjectStorage.openProject(nextProject.id);
    }
    return null;
  }

  static async importProjectFromScene(
    scene: ImportedDataState,
    sourceName = "Imported drawing",
  ) {
    const name = sourceName.replace(/\.excalidraw$/i, "");
    const project = await ProjectStorage.createProject(name, scene);
    setActiveProjectId(project.id);
    return project;
  }

  static async saveActiveProject(
    elements: readonly ExcalidrawElement[],
    appState: AppState,
  ) {
    let project = await ProjectStorage.ensureReady();
    const activeProjectId = getActiveProjectId();
    if (activeProjectId && activeProjectId !== project.id) {
      project = (await ProjectStorage.getProject(activeProjectId)) || project;
    }

    const nextProject: LocalProject = {
      ...project,
      elements: getNonDeletedElements(elements),
      appState: clearAppStateForLocalStorage(appState),
      updatedAt: Date.now(),
      fileIds: getFileIdsFromElements(elements),
    };
    await putProject(nextProject);
    return nextProject;
  }

  static async getAllReferencedFileIds() {
    const fileIds = new Set<FileId>();
    const projectEntries = (await entries(projectsStore)) as [
      string,
      LocalProject,
    ][];
    for (const [, project] of projectEntries) {
      for (const fileId of project.fileIds || []) {
        fileIds.add(fileId);
      }
    }
    return [...fileIds];
  }

  static async getInitialDataState() {
    const project = await ProjectStorage.ensureReady();
    return {
      elements: project.elements,
      appState: project.appState
        ? {
            ...getDefaultAppState(),
            ...clearAppStateForLocalStorage(project.appState),
          }
        : null,
    };
  }

  static async getOpenProjectCount() {
    return (await ProjectStorage.listProjects({ openOnly: true })).length;
  }

  static async getFilesForProject(
    project: LocalProject,
    files: BinaryFiles,
  ): Promise<BinaryFiles> {
    return project.fileIds.reduce<BinaryFiles>((acc, fileId) => {
      if (files[fileId]) {
        acc[fileId] = files[fileId];
      }
      return acc;
    }, {});
  }

  static async resetForTests() {
    await clear(projectsStore);
    localStorage.removeItem(STORAGE_KEYS.LOCAL_STORAGE_ACTIVE_PROJECT);
    localStorage.removeItem(STORAGE_KEYS.LOCAL_STORAGE_PROJECTS_MIGRATED);
  }
}
