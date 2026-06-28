import {
  CloseIcon,
  DotsHorizontalIcon,
  DuplicateIcon,
  LoadIcon,
  PlusIcon,
  TrashIcon,
} from "@excalidraw/excalidraw/components/icons";
import React, { useEffect, useRef, useState } from "react";

import "./ProjectTabs.scss";

import type { LocalProject } from "../data/ProjectStorage";
import type { KeyboardEvent } from "react";

export const ProjectTabs = ({
  projects,
  activeProjectId,
  isDisabled,
  onCreate,
  onOpen,
  onClose,
  onRename,
  onDuplicate,
  onDelete,
  onImport,
  onChooseSyncFolder,
  isSyncEnabled,
}: {
  projects: LocalProject[];
  activeProjectId: string | null;
  isDisabled: boolean;
  onCreate: () => void;
  onOpen: (id: string) => void;
  onClose: (id: string) => void;
  onRename: (id: string, name: string) => Promise<void>;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
  onImport: () => void;
  onChooseSyncFolder: () => void;
  isSyncEnabled: boolean;
}) => {
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [renamingProjectId, setRenamingProjectId] = useState<string | null>(
    null,
  );
  const [renameValue, setRenameValue] = useState("");
  const isCommittingRename = useRef(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const openProjects = projects.filter((project) => project.open);
  const recentProjects = projects.filter((project) => !project.open);
  const canCloseProject = openProjects.length > 1;
  const activeProject = projects.find(
    (project) => project.id === activeProjectId,
  );

  useEffect(() => {
    if (!isMenuOpen) {
      return;
    }
    const onPointerDown = (event: PointerEvent) => {
      if (
        menuRef.current &&
        event.target instanceof Node &&
        !menuRef.current.contains(event.target)
      ) {
        setIsMenuOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [isMenuOpen]);

  const startRename = (project: LocalProject | undefined) => {
    if (!project) {
      return;
    }
    isCommittingRename.current = false;
    setRenamingProjectId(project.id);
    setRenameValue(project.name);
    setIsMenuOpen(false);
  };

  const commitRename = async (project: LocalProject) => {
    if (isCommittingRename.current) {
      return;
    }
    isCommittingRename.current = true;
    setRenamingProjectId(null);

    const normalizedName = renameValue.trim();
    if (!normalizedName || normalizedName === project.name) {
      isCommittingRename.current = false;
      return;
    }

    try {
      await onRename(project.id, normalizedName);
    } catch (error) {
      console.error(error);
    }
    isCommittingRename.current = false;
  };

  const cancelRename = () => {
    isCommittingRename.current = false;
    setRenamingProjectId(null);
  };

  const handleRenameKeyDown = (
    event: KeyboardEvent<HTMLInputElement>,
    project: LocalProject,
  ) => {
    if (event.key === "Enter") {
      commitRename(project);
    } else if (event.key === "Escape") {
      cancelRename();
    }
  };

  const deleteActiveProject = () => {
    if (!activeProject) {
      return;
    }
    if (
      window.confirm(`Delete "${activeProject.name}"? This cannot be undone.`)
    ) {
      onDelete(activeProject.id);
    }
  };

  const deleteRecentProject = (
    project: LocalProject,
    event: React.MouseEvent<HTMLButtonElement>,
  ) => {
    event.stopPropagation();
    if (window.confirm(`Delete "${project.name}"? This cannot be undone.`)) {
      onDelete(project.id);
    }
  };

  return (
    <div className="ProjectTabs" aria-label="Projects">
      <div
        className="ProjectTabs__strip"
        role="tablist"
        aria-label="Open projects"
      >
        {openProjects.map((project) => (
          <div
            className={`ProjectTabs__tab${
              project.id === activeProjectId ? " is-active" : ""
            }`}
            key={project.id}
            role="tab"
            aria-selected={project.id === activeProjectId}
          >
            {renamingProjectId === project.id ? (
              <input
                autoFocus
                className="ProjectTabs__renameInput"
                onBlur={() => commitRename(project)}
                onChange={(e) => setRenameValue(e.target.value)}
                onKeyDown={(e) => handleRenameKeyDown(e, project)}
                type="text"
                value={renameValue}
              />
            ) : (
              <button
                className="ProjectTabs__tabName"
                disabled={isDisabled}
                onClick={() => onOpen(project.id)}
                onDoubleClick={() => startRename(project)}
                title={project.name}
                type="button"
              >
                {project.name}
              </button>
            )}
            <button
              aria-label={`Close ${project.name}`}
              className="ProjectTabs__iconButton"
              disabled={isDisabled || !canCloseProject}
              onClick={() => onClose(project.id)}
              title={
                canCloseProject
                  ? "Close project"
                  : "Keep at least one project open"
              }
              type="button"
            >
              {CloseIcon}
            </button>
          </div>
        ))}
      </div>
      <button
        aria-label="New project"
        className="ProjectTabs__newButton"
        disabled={isDisabled}
        onClick={onCreate}
        title="New project"
        type="button"
      >
        {PlusIcon}
      </button>
      <div className="ProjectTabs__menu" ref={menuRef}>
        <button
          aria-expanded={isMenuOpen}
          aria-label="Project menu"
          className="ProjectTabs__menuButton"
          disabled={isDisabled}
          onClick={() => setIsMenuOpen((value) => !value)}
          title="Project menu"
          type="button"
        >
          {DotsHorizontalIcon}
        </button>
        {isMenuOpen && (
          <div className="ProjectTabs__menuContent">
            <button
              className="ProjectTabs__menuAction"
              onClick={onCreate}
              type="button"
            >
              {PlusIcon}
              <span>New project</span>
            </button>
            <button
              className="ProjectTabs__menuAction"
              onClick={onImport}
              type="button"
            >
              {LoadIcon}
              <span>Open file as project</span>
            </button>
            <button
              className="ProjectTabs__menuAction"
              onClick={onChooseSyncFolder}
              type="button"
            >
              {LoadIcon}
              <span>
                {isSyncEnabled ? "Change sync folder" : "Sync folder..."}
              </span>
            </button>
            <button
              className="ProjectTabs__menuAction"
              disabled={!activeProject}
              onClick={() => startRename(activeProject)}
              type="button"
            >
              <span className="ProjectTabs__textIcon">Aa</span>
              <span>Rename</span>
            </button>
            <button
              className="ProjectTabs__menuAction"
              disabled={!activeProject}
              onClick={() => activeProject && onDuplicate(activeProject.id)}
              type="button"
            >
              {DuplicateIcon}
              <span>Duplicate</span>
            </button>
            <button
              className="ProjectTabs__menuAction ProjectTabs__danger"
              disabled={!activeProject}
              onClick={deleteActiveProject}
              type="button"
            >
              {TrashIcon}
              <span>Delete</span>
            </button>
            {recentProjects.length > 0 && (
              <>
                <div className="ProjectTabs__menuLabel">Recent projects</div>
                {recentProjects.slice(0, 12).map((project) => (
                  <div className="ProjectTabs__recentProject" key={project.id}>
                    <button
                      className="ProjectTabs__recentProjectOpen"
                      onClick={() => onOpen(project.id)}
                      title={project.name}
                      type="button"
                    >
                      <span className="ProjectTabs__projectDot" />
                      <span>{project.name}</span>
                    </button>
                    <button
                      aria-label={`Delete ${project.name}`}
                      className="ProjectTabs__recentProjectDelete"
                      onClick={(event) => deleteRecentProject(project, event)}
                      title={`Delete ${project.name}`}
                      type="button"
                    >
                      {CloseIcon}
                    </button>
                  </div>
                ))}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
