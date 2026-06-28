import { getDefaultAppState } from "@excalidraw/excalidraw/appState";
import { describe, beforeEach, expect, it } from "vitest";

import type { ExcalidrawElement } from "@excalidraw/element/types";
import type { AppState } from "@excalidraw/excalidraw/types";

import { STORAGE_KEYS } from "../app_constants";
import { ProjectStorage } from "../data/ProjectStorage";

const imageElement = {
  id: "image-element",
  type: "image",
  isDeleted: false,
  fileId: "file-a",
  status: "saved",
} as ExcalidrawElement;

describe("ProjectStorage", () => {
  beforeEach(async () => {
    localStorage.clear();
    await ProjectStorage.resetForTests();
  });

  it("creates unique project names", async () => {
    const first = await ProjectStorage.createProject();
    const second = await ProjectStorage.createProject();

    expect(first.name).toBe("Untitled");
    expect(second.name).toBe("Untitled 2");
  });

  it("renames a project and keeps the renamed name during autosave", async () => {
    const project = await ProjectStorage.createProject("Untitled");

    const renamedProject = await ProjectStorage.renameProject(
      project.id,
      "Coffee flow",
    );
    await ProjectStorage.saveActiveProject([], getDefaultAppState() as AppState);
    const savedProject = await ProjectStorage.getProject(project.id);

    expect(renamedProject?.name).toBe("Coffee flow");
    expect(savedProject?.name).toBe("Coffee flow");
  });

  it("keeps a conflicting rename visibly different from the old project name", async () => {
    await ProjectStorage.createProject("Untitled");
    const project = await ProjectStorage.createProject("Untitled");

    const renamedProject = await ProjectStorage.renameProject(
      project.id,
      "Untitled",
    );

    expect(project.name).toBe("Untitled 2");
    expect(renamedProject?.name).toBe("Untitled 3");
  });

  it("migrates the legacy local scene into the first project", async () => {
    localStorage.setItem(
      STORAGE_KEYS.LOCAL_STORAGE_ELEMENTS,
      JSON.stringify([imageElement]),
    );
    localStorage.setItem(
      STORAGE_KEYS.LOCAL_STORAGE_APP_STATE,
      JSON.stringify({ viewBackgroundColor: "#ffffff" }),
    );

    const project = await ProjectStorage.ensureReady();

    expect(project.name).toBe("Migrated drawing");
    expect(project.elements).toHaveLength(1);
    expect(ProjectStorage.getActiveProjectId()).toBe(project.id);
  });

  it("tracks file ids referenced by inactive projects", async () => {
    const project = await ProjectStorage.createProject("Images", {
      elements: [imageElement],
      appState: getDefaultAppState(),
    });
    await ProjectStorage.closeProject(project.id);

    expect(await ProjectStorage.getAllReferencedFileIds()).toEqual(["file-a"]);
  });

  it("keeps the last open project open when closing it", async () => {
    const project = await ProjectStorage.createProject("Only project");

    const result = await ProjectStorage.closeProject(project.id);
    const openProjects = await ProjectStorage.listProjects({ openOnly: true });

    expect(result?.id).toBe(project.id);
    expect(openProjects).toHaveLength(1);
    expect(openProjects[0].id).toBe(project.id);
  });

  it("opens an existing recent project when deleting the active project", async () => {
    const activeProject = await ProjectStorage.createProject("Active");
    const recentProject = await ProjectStorage.createProject("Recent");
    await ProjectStorage.openProject(activeProject.id);
    await ProjectStorage.closeProject(recentProject.id);

    const result = await ProjectStorage.deleteProject(activeProject.id);

    expect(result?.id).toBe(recentProject.id);
    expect(result?.open).toBe(true);
    expect(ProjectStorage.getActiveProjectId()).toBe(recentProject.id);
  });
});
