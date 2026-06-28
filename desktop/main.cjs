const { app, BrowserWindow, Menu, shell } = require("electron");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

const APP_PORT = Number(process.env.EXCALIDRAW_DESKTOP_PORT || 35871);
const AI_BRIDGE_PORT = Number(process.env.AI_BRIDGE_PORT || 8787);
const HOST = "127.0.0.1";

let appServer = null;
let bridgeServer = null;
let mainWindow = null;
let appUrlPromise = null;
let bridgeStartPromise = null;

const isPackaged = app.isPackaged;
const repoRoot = path.resolve(__dirname, "..");

const getBuildDir = () => {
  if (!isPackaged) {
    return path.join(repoRoot, "excalidraw-app", "build");
  }

  const candidates = [
    path.join(process.resourcesPath, "excalidraw-app-build"),
    path.join(process.resourcesPath, "build"),
  ];

  return (
    candidates.find((candidate) =>
      fs.existsSync(path.join(candidate, "index.html")),
    ) || candidates[0]
  );
};

const getBridgeEntry = () => {
  return isPackaged
    ? path.join(process.resourcesPath, "ai-bridge", "server.mjs")
    : path.join(repoRoot, "ai-bridge", "server.mjs");
};

const mimeTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".woff2": "font/woff2",
};

const sendFile = (res, filePath) => {
  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, {
    "Content-Type": mimeTypes[ext] || "application/octet-stream",
    "Cache-Control": "no-store",
  });
  fs.createReadStream(filePath).pipe(res);
};

const startStaticServer = (buildDir) =>
  new Promise((resolve, reject) => {
    if (appServer) {
      const address = appServer.address();
      resolve(`http://${HOST}:${address.port}`);
      return;
    }

    if (!fs.existsSync(path.join(buildDir, "index.html"))) {
      reject(
        new Error(
          `App build not found at ${buildDir}. Run "yarn build:app" first.`,
        ),
      );
      return;
    }

    const server = http.createServer((req, res) => {
      const url = new URL(req.url || "/", `http://${req.headers.host}`);
      const decodedPath = decodeURIComponent(url.pathname);
      const safePath = path.normalize(decodedPath).replace(/^(\.\.[/\\])+/, "");
      let filePath = path.join(buildDir, safePath);

      if (!filePath.startsWith(buildDir)) {
        res.writeHead(403);
        res.end("Forbidden");
        return;
      }

      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(buildDir, "index.html");
      }

      sendFile(res, filePath);
    });

    server.on("error", reject);
    server.listen(APP_PORT, HOST, () => {
      appServer = server;
      const address = server.address();
      resolve(`http://${HOST}:${address.port}`);
    });
  });

const startAIBridge = async () => {
  if (bridgeServer) {
    return;
  }

  try {
    const { createServer } = await import(`file://${getBridgeEntry()}`);
    const server = createServer();
    server.on("error", (error) => {
      if (error.code === "EADDRINUSE") {
        console.warn(
          `AI bridge port ${AI_BRIDGE_PORT} is already in use. The desktop app will use the existing bridge.`,
        );
        return;
      }
      console.warn("AI bridge failed:", error);
    });
    server.listen(AI_BRIDGE_PORT, HOST, () => {
      bridgeServer = server;
      console.log(`AI bridge listening at http://${HOST}:${AI_BRIDGE_PORT}`);
    });
  } catch (error) {
    console.warn("Could not start bundled AI bridge:", error);
  }
};

const getAppUrl = () => {
  if (!appUrlPromise) {
    appUrlPromise = startStaticServer(getBuildDir());
  }
  return appUrlPromise;
};

const ensureAIBridge = () => {
  if (!bridgeStartPromise) {
    bridgeStartPromise = startAIBridge();
  }
  return bridgeStartPromise;
};

const createWindow = async () => {
  await ensureAIBridge();
  const appUrl = await getAppUrl();

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 960,
    minWidth: 900,
    minHeight: 640,
    title: "Excalidraw Local",
    icon: path.join(__dirname, "assets", "icon.png"),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  await mainWindow.webContents.session.clearStorageData({
    storages: ["cachestorage", "serviceworkers"],
  });
  mainWindow.loadURL(appUrl);

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: "deny" };
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
  });
};

const template = [
  {
    label: "Excalidraw Local",
    submenu: [
      { role: "about" },
      { type: "separator" },
      { role: "hide" },
      { role: "hideOthers" },
      { role: "unhide" },
      { type: "separator" },
      { role: "quit" },
    ],
  },
  {
    label: "Edit",
    submenu: [
      { role: "undo" },
      { role: "redo" },
      { type: "separator" },
      { role: "cut" },
      { role: "copy" },
      { role: "paste" },
      { role: "selectAll" },
    ],
  },
  {
    label: "View",
    submenu: [
      { role: "reload" },
      { role: "toggleDevTools" },
      { type: "separator" },
      { role: "resetZoom" },
      { role: "zoomIn" },
      { role: "zoomOut" },
      { type: "separator" },
      { role: "togglefullscreen" },
    ],
  },
  {
    label: "Window",
    submenu: [{ role: "minimize" }, { role: "close" }],
  },
];

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

app.on("second-instance", () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) {
      mainWindow.restore();
    }
    mainWindow.focus();
    return;
  }

  createWindow();
});

app.whenReady().then(async () => {
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  try {
    await createWindow();
  } catch (error) {
    console.error(error);
    app.quit();
  }
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});

app.on("before-quit", () => {
  appServer?.close();
  bridgeServer?.close();
});
