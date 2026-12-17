# Clankeye desktop app

Clankeye as a standalone Windows app: one window, one taskbar icon, no terminals.

`Clankeye.exe` is an Electron shell that:

- starts `project-backend` hidden in the background (Electron's own Node runtime, so no Node install is needed to *run* it),
- shows the built `project-ui` in its own window (dark by default; the in-app theme toggle still works),
- opens listing links in your default browser,
- ships its own headless Chromium for the scrapers (Playwright),
- uses the installed Microsoft Edge for eBay, Todocoleccion and Leboncoin, which block every headless browser: a normal
  Edge window placed off-screen (an Edge button shows on the taskbar during those searches) that closes after 30 s idle,
- stops the backend and its Chromium when you close the window.

If a dev backend (`npm start` in `project-backend`) is already running on port 4000, the app uses it instead of starting its own.

## Use it

After a build there is a **Clankeye** shortcut on the Desktop and in the Start Menu.
Right-click either one and choose **Pin to taskbar**. (Windows 11 does not let programs pin themselves.)
You can also start the app and right-click its taskbar button, then choose **Pin to taskbar**.

The app itself is installed in `C:\Users\<you>\Apps\Clankeye\` (`Clankeye.exe`), on the SSD because the backend reads
thousands of small files at start-up and E: is a hard disk. It is not under AppData because files that a Claude session
writes there are invisible to Windows. Set `CLANKEYE_INSTALL_DIR` before building to install elsewhere.
While the backend starts, the window shows the Clankeye logo and, after 5 s, a seconds counter (limit 3 minutes).

The backend imports its logger from `@apify/log` instead of `crawlee`: crawlee re-exports that same logger, but
importing all of crawlee took about a minute on a cold start.

## Rebuild after code changes

Double-click **`Build Clankeye.bat`** (or run `npm run build` here). It closes a running Clankeye, then:

1. builds the UI with `vite build` into a temp staging folder (the repo's `npm run build` also runs `tsc`, which currently fails on old type errors),
2. copies the backend there and installs only its production dependencies,
3. downloads Playwright's headless Chromium into `browsers/` (only when the Playwright version changes),
4. packages everything and swaps it into the install folder, then deletes the staging folder,
5. rewrites the Desktop and Start Menu shortcuts. A taskbar pin keeps working because the exe path does not change.

Needs Node.js and npm for building only.

## Where things are

| What | Where |
| --- | --- |
| Wishlist / filter terms, search dumps | `%APPDATA%\Clankeye\data\` |
| Backend log (for errors) | `%APPDATA%\Clankeye\backend.log` |
| Window size and position | `%APPDATA%\Clankeye\window.json` |

The packaged backend reads `CLANKEYE_DATA_DIR` (set by the app), so its data is separate from the dev backend's `project-backend/data/`.

## Shortcuts in the window

- `F5` or `Ctrl+R`: reload
- `F12` or `Ctrl+Shift+I`: developer tools
