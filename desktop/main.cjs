// Clankeye desktop shell.
//
// Starts the Express/Playwright backend as a hidden child process (Electron's own Node runtime),
// serves the built React UI from app://clankeye/ and shows it in a native window.
// Listing links open in the default browser. Closing the window stops the backend and its Chromium.

const { app, BrowserWindow, protocol, net, shell, dialog, nativeTheme, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const http = require('http');
const { spawn, execFileSync } = require('child_process');
const { pathToFileURL } = require('url');

const APP_ID = 'Clankeye.App';
const API_PORT = 4000; // project-ui/src/services/api.js talks to http://localhost:4000
const UI_ORIGIN = 'app://clankeye';
const STARTUP_LIMIT_MS = 180000;

// Packaged: everything sits in resources/. Unpackaged (`npm start`): the staging folder made by build.mjs.
const RES = app.isPackaged ? process.resourcesPath : path.join(__dirname, 'stage');
const BACKEND_DIR = path.join(RES, 'backend');
const UI_DIR = path.join(RES, 'ui');
const BROWSERS_DIR = app.isPackaged ? path.join(RES, 'browsers') : path.join(__dirname, 'browsers');

let win = null;
let backend = null;
let quitting = false;
let ready = false; // the UI is up; before that, ensureBackend() reports a dead backend itself

app.setAppUserModelId(APP_ID);
nativeTheme.themeSource = 'dark';

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });
}

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
]);

// ── Backend ─────────────────────────────────────────────────────

function ping(timeoutMs = 1500) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port: API_PORT, path: '/health', timeout: timeoutMs }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => resolve(res.statusCode === 200 && body.includes('healthy')));
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(false));
  });
}

function portInUse() {
  return new Promise((resolve) => {
    const srv = require('net').createServer();
    srv.once('error', () => resolve(true));
    srv.once('listening', () => srv.close(() => resolve(false)));
    srv.listen(API_PORT);
  });
}

function startBackend() {
  const userData = app.getPath('userData');
  const dataDir = path.join(userData, 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  const log = fs.createWriteStream(path.join(userData, 'backend.log'), { flags: 'w' });

  backend = spawn(process.execPath, [path.join(BACKEND_DIR, '_start.js')], {
    cwd: BACKEND_DIR,
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      CLANKEYE_DATA_DIR: dataDir,
      PLAYWRIGHT_BROWSERS_PATH: BROWSERS_DIR,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  backend.stdout.pipe(log);
  backend.stderr.pipe(log);
  backend.on('exit', (code) => {
    backend = null;
    if (!quitting && ready) fail(`The search backend stopped (exit code ${code}).`);
  });
}

// Shows the error, then exits for sure (a blocking error box can leave a half-closed app behind).
async function fail(message) {
  if (quitting) return app.exit(0); // the user closed the window during start-up
  quitting = true;
  stopBackend();
  const log = path.join(app.getPath('userData'), 'backend.log');
  await dialog.showMessageBox(win ?? undefined, { type: 'error', title: 'Clankeye', message, detail: `Backend log: ${log}` });
  app.exit(1);
}

function setStatus(text) {
  if (!win || win.webContents.getURL().startsWith(UI_ORIGIN)) return;
  win.webContents.executeJavaScript(`window.setStatus && window.setStatus(${JSON.stringify(text)})`).catch(() => {});
}

function stopBackend() {
  if (!backend) return;
  // /T takes the Playwright Chromium processes down with it.
  try { execFileSync('taskkill', ['/pid', String(backend.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }); } catch {}
  backend = null;
}

async function ensureBackend() {
  if (await ping()) return; // a dev backend (npm start) is already up: reuse it
  if (await portInUse()) {
    throw new Error(`Port ${API_PORT} is taken by another program. Close it and start Clankeye again.`);
  }
  startBackend();
  // Usually a few seconds; the first start after a reboot reads ~28k backend files cold (slow on a hard disk).
  const started = Date.now();
  while (Date.now() - started < STARTUP_LIMIT_MS) {
    if (!backend) throw new Error('The search backend exited during start-up.');
    if (await ping(800)) return;
    const secs = Math.round((Date.now() - started) / 1000);
    if (secs >= 5) setStatus(`Starting the search backend… ${secs} s`);
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`The search backend did not answer within ${STARTUP_LIMIT_MS / 1000} s.`);
}

// ── Window ──────────────────────────────────────────────────────

const boundsFile = () => path.join(app.getPath('userData'), 'window.json');

function loadBounds() {
  try { return JSON.parse(fs.readFileSync(boundsFile(), 'utf-8')); } catch { return null; }
}

function saveBounds() {
  if (!win) return;
  try {
    fs.writeFileSync(boundsFile(), JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() }));
  } catch {}
}

function openExternal(url) {
  if (/^https?:\/\//i.test(url)) shell.openExternal(url);
}

function createWindow() {
  const saved = loadBounds();
  win = new BrowserWindow({
    width: saved?.width ?? 1440,
    height: saved?.height ?? 900,
    x: saved?.x,
    y: saved?.y,
    minWidth: 800,
    minHeight: 560,
    title: 'Clankeye',
    icon: path.join(__dirname, 'icon.ico'),
    backgroundColor: '#020617',
    show: false,
    webPreferences: { contextIsolation: true, sandbox: true },
  });
  if (saved?.maximized) win.maximize();
  win.once('ready-to-show', () => win.show());
  win.on('close', saveBounds);
  win.on('closed', () => (win = null));

  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (url.startsWith(UI_ORIGIN) || url.startsWith('file:')) return;
    event.preventDefault();
    openExternal(url);
  });
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F5' || (input.control && input.key.toLowerCase() === 'r')) {
      win.webContents.reload();
      event.preventDefault();
    } else if (input.key === 'F12' || (input.control && input.shift && input.key.toLowerCase() === 'i')) {
      win.webContents.toggleDevTools();
      event.preventDefault();
    }
  });

  win.loadFile(path.join(__dirname, 'loading.html'));
}

function serveUi() {
  protocol.handle('app', (request) => {
    const { pathname } = new URL(request.url);
    let file = path.join(UI_DIR, decodeURIComponent(pathname));
    const inside = !path.relative(UI_DIR, file).startsWith('..');
    if (!inside || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      file = path.join(UI_DIR, 'index.html'); // single-page app fallback
    }
    return net.fetch(pathToFileURL(file).toString());
  });
}

// ── Lifecycle ───────────────────────────────────────────────────

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);
  serveUi();
  createWindow();
  try {
    await ensureBackend();
    ready = true;
    if (win) win.loadURL(`${UI_ORIGIN}/`);
  } catch (err) {
    fail(err.message);
  }
});

app.on('window-all-closed', () => app.quit());
app.on('before-quit', () => {
  quitting = true;
  stopBackend();
});
