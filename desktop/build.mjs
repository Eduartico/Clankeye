// Builds the Clankeye desktop app:  node build.mjs   (or double-click "Build Clankeye.bat")
//
//   1. builds the React UI (vite)            -> stage/ui
//   2. copies the backend + production deps  -> stage/backend
//   3. downloads Playwright's headless Chromium into browsers/ (once per Playwright version)
//   4. packages everything with Electron     -> C:\Users\<you>\Apps\Clankeye\Clankeye.exe
//   5. writes Desktop + Start Menu shortcuts (right-click either -> Pin to taskbar)
//
// The app is installed on C: (SSD) because a cold start reads ~28k backend files: about 1 minute from the
// E: hard disk. It is not under AppData because files written there from a Claude session are invisible to
// Windows. Set CLANKEYE_INSTALL_DIR to install somewhere else.

import { execSync, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { packager } from '@electron/packager';

const require = createRequire(import.meta.url);
const DESKTOP = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(DESKTOP);
const BACKEND_SRC = path.join(ROOT, 'project-backend');
const UI_SRC = path.join(ROOT, 'project-ui');
const STAGE = path.join(os.tmpdir(), 'clankeye-desktop-stage'); // on C: (fast); rebuilt every time
const BROWSERS = path.join(DESKTOP, 'browsers');
const INSTALL_DIR = process.env.CLANKEYE_INSTALL_DIR || path.join(os.homedir(), 'Apps', 'Clankeye');

// Dev/test files that the packaged backend does not need.
const BACKEND_SKIP = new Set([
  'node_modules', 'tests', 'data', 'storage', 'coverage', 'swagger-output.json', 'crawl-results.json',
  'leboncoin-test.json', 'test-scrapers.mjs', 'jest.config.js', 'nodemon.json', '_minimal.js',
]);

function run(cmd, cwd, env = {}) {
  console.log(`\n> ${cmd}   [${path.relative(ROOT, cwd) || '.'}]`);
  execSync(cmd, { cwd, stdio: 'inherit', env: { ...process.env, ...env } });
}

function step(title) {
  console.log(`\n=== ${title} ===`);
}

step('Stopping a running Clankeye');
try { execSync('taskkill /IM Clankeye.exe /T /F', { stdio: 'ignore' }); } catch { /* not running */ }

step('UI');
if (!fs.existsSync(path.join(UI_SRC, 'node_modules', 'vite'))) run('npm install --no-audit --no-fund', UI_SRC);
fs.rmSync(STAGE, { recursive: true, force: true });
// Plain vite build (the repo's `npm run build` also runs tsc, which has old type errors), written straight into
// the stage so the committed project-ui/dist stays untouched.
const uiStage = path.join(STAGE, 'ui');
run(`npx vite build --outDir "${uiStage}" --emptyOutDir`, UI_SRC);
fs.rmSync(path.join(uiStage, 'Logo.psd'), { force: true }); // Photoshop source in public/

step('Backend');
const backendStage = path.join(STAGE, 'backend');
fs.cpSync(BACKEND_SRC, backendStage, {
  recursive: true,
  filter: (src) => path.dirname(src) !== BACKEND_SRC || !(BACKEND_SKIP.has(path.basename(src)) || src.endsWith('.log')),
});
// install, not ci: the repo's (git-ignored) lock file is often out of sync; install still follows it where it can.
run('npm install --omit=dev --no-audit --no-fund', backendStage);
run('node swagger.js', backendStage); // server.js reads swagger-output.json at start-up

step('Headless Chromium for the scrapers');
run('node node_modules/playwright/cli.js install chromium-headless-shell', backendStage, {
  PLAYWRIGHT_BROWSERS_PATH: BROWSERS,
});

step(`Electron package -> ${INSTALL_DIR}`);
const outRoot = path.dirname(INSTALL_DIR);
fs.mkdirSync(outRoot, { recursive: true });
const [appDir] = await packager({
  dir: DESKTOP,
  out: outRoot,
  overwrite: true,
  platform: 'win32',
  arch: 'x64',
  name: 'Clankeye',
  executableName: 'Clankeye',
  icon: path.join(DESKTOP, 'icon.ico'),
  asar: true,
  ignore: [/^\/(stage|browsers|dist|node_modules|build\.mjs|make-shortcuts\.cjs|README\.md|\.gitignore|Build Clankeye\.bat)($|\/)/],
  extraResource: [backendStage, uiStage, BROWSERS],
  win32metadata: { CompanyName: 'Clankeye', FileDescription: 'Clankeye', ProductName: 'Clankeye', InternalName: 'Clankeye' },
});
// packager names its folder Clankeye-win32-x64; swap it in under the stable install path (same volume, so a rename).
fs.rmSync(INSTALL_DIR, { recursive: true, force: true, maxRetries: 5 });
for (let attempt = 1; ; attempt++) {
  try { fs.renameSync(appDir, INSTALL_DIR); break; } catch (err) {
    if (attempt === 10) throw err; // EPERM while antivirus still scans the fresh files
    await new Promise((r) => setTimeout(r, 1000));
  }
}
fs.rmSync(STAGE, { recursive: true, force: true }); // rebuilt every time; ~28k files
const exe = path.join(INSTALL_DIR, 'Clankeye.exe');

step('Shortcuts');
execFileSync(require('electron'), [path.join(DESKTOP, 'make-shortcuts.cjs'), exe], { stdio: 'inherit' });

console.log(`\nDone: ${exe}`);
