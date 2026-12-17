// Run with Electron (build.mjs does this):  electron make-shortcuts.cjs <path to Clankeye.exe>
// Writes Desktop + Start Menu shortcuts carrying the app's AppUserModelID, so a pinned taskbar
// icon and the running window share one taskbar button.

const { app, shell } = require('electron');
const path = require('path');

const exe = path.resolve(process.argv[process.argv.length - 1]);
const options = {
  target: exe,
  cwd: path.dirname(exe),
  icon: exe,
  iconIndex: 0,
  appUserModelId: 'Clankeye.App',
  description: 'Clankeye - search collector marketplaces at once',
};
const places = [
  path.join(app.getPath('desktop'), 'Clankeye.lnk'),
  path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Clankeye.lnk'),
];

app.whenReady().then(() => {
  let failed = false;
  for (const place of places) {
    const ok = shell.writeShortcutLink(place, 'create', options);
    console.log(`${ok ? 'wrote ' : 'FAILED'} ${place}`);
    failed ||= !ok;
  }
  app.exit(failed ? 1 : 0);
});
