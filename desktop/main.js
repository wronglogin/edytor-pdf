// Edytor PDF – aplikacja na Windows i macOS (Electron)
// Edytor to ta sama strona co na GitHub Pages, spakowana do aplikacji. Nowe wersje edytora
// pobierają się same w tle; nowe wersje samej aplikacji – na Windowsie instalują się same.
const { app, BrowserWindow, protocol, net, ipcMain, dialog, shell, Menu, safeStorage, nativeTheme, WebContentsView } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { execFile } = require('child_process');
const { scan } = require('./fontnames');

const SITE = 'https://wronglogin.github.io/edytor-pdf/';
const RELEASES = 'https://github.com/wronglogin/edytor-pdf/releases/latest';
const BUNDLE = path.join(__dirname, 'app');
const USER = () => app.getPath('userData');
const WEB = () => path.join(USER(), 'web');      // nowsza wersja edytora pobrana z sieci
const EXTRA = () => path.join(USER(), 'extra');  // pliki dociągnięte z sieci (np. nowe czcionki)
const UPDATED_FILES = ['edytor-pdf.html', 'spell-worker.js', 'lib/nspell.js'];

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }]);

if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }

/* ---------- wersje edytora: spakowana vs pobrana ---------- */
const verOf = html => { const m = /Edytor PDF · wersja (\d+)/.exec(html || ''); return m ? +m[1] : 0; };
const readText = p => { try { return fs.readFileSync(p, 'utf8'); } catch (e) { return null; } };
let useWeb = false, webVer = 0, bundleVer = 0;
function pickVersion() {
  bundleVer = verOf(readText(path.join(BUNDLE, 'edytor-pdf.html')));
  webVer = verOf(readText(path.join(WEB(), 'edytor-pdf.html')));
  useWeb = webVer > bundleVer && UPDATED_FILES.every(f => fs.existsSync(path.join(WEB(), f)));
}
const exists = p => { try { return fs.statSync(p).isFile(); } catch (e) { return false; } };

// biblioteki z CDN → lokalne kopie z instalatora (działa bez internetu)
function rewriteCdn(html) {
  const loc = rel => (exists(path.join(BUNDLE, rel)) ? rel : null);
  return html
    .replace(/https:\/\/cdnjs\.cloudflare\.com\/ajax\/libs\/([^/]+)\/([\d.]+)\/([\w.-]+)/g, (m, n, v, f) => loc(`vendor/cdnjs/${n}/${v}/${f}`) || m)
    .replace(/https:\/\/unpkg\.com\/((?:@[\w-]+\/)?[\w.-]+@[\d.]+)\/dist\/([\w.-]+)/g, (m, p, f) => loc(`vendor/unpkg/${p}/${f}`) || m);
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.ttf': 'font/ttf', '.otf': 'font/otf', '.css': 'text/css', '.aff': 'text/plain', '.dic': 'text/plain', '.txt': 'text/plain', '.wasm': 'application/wasm' };
function serveFile(file, rel) {
  const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
  if (rel === 'edytor-pdf.html') return new Response(rewriteCdn(fs.readFileSync(file, 'utf8')), { headers: { 'content-type': type } });
  return new Response(fs.readFileSync(file), { headers: { 'content-type': type } });
}
async function handleApp(req) {
  const u = new URL(req.url);
  let rel = decodeURIComponent(u.pathname).replace(/^\/+/, '') || 'edytor-pdf.html';
  if (rel === 'index.html') rel = 'edytor-pdf.html';
  if (rel.split('/').includes('..')) return new Response('', { status: 403 });
  const cands = [];
  if (useWeb) cands.push(path.join(WEB(), rel));
  cands.push(path.join(BUNDLE, rel), path.join(EXTRA(), rel));
  for (const c of cands) if (exists(c)) return serveFile(c, rel);
  // brak w instalatorze (np. czcionka dodana później) → z GitHub Pages, z zapamiętaniem
  try {
    const r = await net.fetch(SITE + rel);
    if (!r.ok) return new Response('', { status: 404 });
    const buf = Buffer.from(await r.arrayBuffer()), dst = path.join(EXTRA(), rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true }); fs.writeFileSync(dst, buf);
    return serveFile(dst, rel);
  } catch (e) { return new Response('', { status: 404 }); }
}

/* ---------- aktualizacja edytora w tle ---------- */
async function updateEditor() {
  try {
    const get = async f => { const r = await net.fetch(SITE + f + '?t=' + Date.now(), { cache: 'no-store' }); if (!r.ok) throw new Error(f + ' ' + r.status); return Buffer.from(await r.arrayBuffer()); };
    const html = await get('edytor-pdf.html'), v = verOf(html.toString('utf8'));
    if (!v || v <= Math.max(bundleVer, webVer)) return;
    const files = { 'edytor-pdf.html': html };
    for (const f of UPDATED_FILES.slice(1)) files[f] = await get(f);
    const tmp = WEB() + '.tmp';
    fs.rmSync(tmp, { recursive: true, force: true });
    for (const [f, b] of Object.entries(files)) { const p = path.join(tmp, f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, b); }
    fs.rmSync(WEB(), { recursive: true, force: true }); fs.renameSync(tmp, WEB());
    webVer = v;
    for (const w of BrowserWindow.getAllWindows()) w.webContents.send('editor-updated', v);
  } catch (e) { console.warn('Aktualizacja edytora:', e.message); }
}

/* ---------- aktualizacja samej aplikacji ---------- */
function updateApp() {
  if (!app.isPackaged) return;
  if (process.platform === 'win32') {
    try {
      const { autoUpdater } = require('electron-updater');
      autoUpdater.autoDownload = true; autoUpdater.autoInstallOnAppQuit = true;
      autoUpdater.on('update-downloaded', i => { for (const w of BrowserWindow.getAllWindows()) w.webContents.send('app-updated', i.version); });
      autoUpdater.checkForUpdates().catch(() => {});
    } catch (e) {}
    return;
  }
  // macOS bez podpisu Apple nie może się sam podmienić – informujemy o nowej wersji
  net.fetch('https://api.github.com/repos/wronglogin/edytor-pdf/releases/latest', { headers: { 'User-Agent': 'edytor-pdf' } })
    .then(r => r.json()).then(j => {
      const v = (j.tag_name || '').replace(/^v/, ''), cur = app.getVersion();
      const n = s => s.split('.').map(Number), a = n(v), b = n(cur);
      const newer = a.length === 3 && (a[0] - b[0] || a[1] - b[1] || a[2] - b[2]) > 0;
      if (newer) for (const w of BrowserWindow.getAllWindows()) w.webContents.send('app-available', v);
    }).catch(() => {});
}

/* ---------- czcionki z komputera: system, Word/Office, Acrobat ---------- */
function fontDirs() {
  const H = os.homedir(), L = [];
  if (process.platform === 'darwin') {
    L.push('/System/Library/Fonts', '/Library/Fonts', path.join(H, 'Library/Fonts'),
      path.join(H, 'Library/Group Containers/UBF8T346G9.Office/FontCache'));
    for (const a of ['Microsoft Word', 'Microsoft Excel', 'Microsoft PowerPoint', 'Microsoft Outlook'])
      L.push(`/Applications/${a}.app/Contents/Resources/DFonts`);
    L.push('/Applications/Adobe Acrobat DC/Adobe Acrobat.app/Contents/Resources/Resource/Font',
      '/Applications/Adobe Acrobat Reader.app/Contents/Resources/Resource/Font',
      '/Applications/Adobe Acrobat Reader DC.app/Contents/Resources/Resource/Font');
  } else if (process.platform === 'win32') {
    const W = process.env.WINDIR || 'C:\\Windows', LA = process.env.LOCALAPPDATA || path.join(H, 'AppData\\Local');
    const PF = [process.env.ProgramFiles || 'C:\\Program Files', process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)'];
    L.push(path.join(W, 'Fonts'), path.join(LA, 'Microsoft\\Windows\\Fonts'), path.join(LA, 'Microsoft\\FontCache\\4\\CloudFonts'));
    for (const pf of PF) L.push(path.join(pf, 'Adobe\\Acrobat DC\\Resource\\Font'), path.join(pf, 'Adobe\\Acrobat Reader DC\\Reader\\Resource\\Font'),
      path.join(pf, 'Adobe\\Acrobat Reader\\Reader\\Resource\\Font'), path.join(pf, 'Microsoft Office\\root\\vfs\\Fonts\\private'));
  } else L.push('/usr/share/fonts', '/usr/local/share/fonts', path.join(H, '.fonts'), path.join(H, '.local/share/fonts'));
  return L.filter(d => fs.existsSync(d)).map(d => ({ dir: d, anyExt: /CloudFonts|FontCache/i.test(d) }));
}
let fontIndex = null, fontScan = null;
function loadFontIndex() {
  if (fontScan) return fontScan;
  const cache = path.join(USER(), 'font-index.json');
  let seen = {};
  try { const c = JSON.parse(fs.readFileSync(cache, 'utf8')); if (Array.isArray(c.index)) fontIndex = c.index; if (c.files) seen = c.files; } catch (e) {}
  fontScan = scan(fontDirs(), seen).then(idx => {
    fontIndex = idx;
    try { fs.writeFileSync(cache, JSON.stringify({ when: Date.now(), index: idx, files: seen })); } catch (e) {}
    return idx;
  });
  return fontIndex ? Promise.resolve(fontIndex) : fontScan;
}
const normFont = n => (n || '').replace(/^[A-Z]{6}\+/, '').toLowerCase().replace(/[\s_\-,]/g, '').replace(/mt$/, '');
ipcMain.handle('find-font', async (e, want) => {
  const W = new Set(want || []);
  let idx = await loadFontIndex();
  let f = idx.find(x => W.has(normFont(x.ps))) || idx.find(x => W.has(normFont(x.full)));
  if (!f && idx !== (await fontScan)) { idx = await fontScan; f = idx.find(x => W.has(normFont(x.ps))) || idx.find(x => W.has(normFont(x.full))); }
  if (!f) return null;
  try { return { data: fs.readFileSync(f.file), label: f.full, file: f.file }; } catch (err) { return null; }
});
ipcMain.handle('font-status', async () => { const idx = await loadFontIndex(); return { count: idx.length, dirs: fontDirs().map(d => d.dir) }; });

/* ---------- zapamiętane hasła do plików (szyfrowane przez system: DPAPI / pęk kluczy) ---------- */
const PWFILE = () => path.join(USER(), 'passwords.json');
const pwAll = () => { try { return JSON.parse(fs.readFileSync(PWFILE(), 'utf8')); } catch (e) { return {}; } };
const pwKey = p => (process.platform === 'win32' ? p.toLowerCase() : p);
ipcMain.handle('pw-get', (e, p) => {
  try { const v = pwAll()[pwKey(p)]; return v && safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(Buffer.from(v, 'base64')) : null; } catch (err) { return null; }
});
ipcMain.on('pw-set', (e, p, pw) => {
  try {
    const all = pwAll();
    if (!pw) delete all[pwKey(p)];
    else if (safeStorage.isEncryptionAvailable()) all[pwKey(p)] = safeStorage.encryptString(pw).toString('base64');
    else return; // bez szyfrowania systemowego nie zapisujemy haseł
    fs.writeFileSync(PWFILE(), JSON.stringify(all));
  } catch (err) {}
});

/* ---------- załączniki PDF: otwarcie w domyślnym programie ---------- */
const UNSAFE_EXT = /\.(exe|bat|cmd|com|scr|msi|msp|ps1|vbs|vbe|js|jse|wsf|wsh|hta|lnk|jar|reg|cpl|dll|app|command|sh|pkg|dmg|iso|scf|url)$/i;
ipcMain.handle('open-temp', async (e, name, bytes) => {
  try {
    const safe = path.basename(String(name)).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 150) || 'zalacznik';
    if (UNSAFE_EXT.test(safe) || !/\.[a-z0-9]{1,8}$/i.test(safe)) return false; // pliki wykonywalne tylko do zapisania
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'edytor-pdf-'));
    const file = path.join(dir, safe);
    fs.writeFileSync(file, Buffer.from(bytes));
    return (await shell.openPath(file)) === '';
  } catch (err) { return false; }
});

/* ---------- drukowanie wprost z okna edytora ---------- */
// Edytor przysyła gotowe arkusze (PDF), tu wczytuje je niewidoczny widok i wysyła prosto do drukarki.
// Electron przy cichym druku PDF pomija zakres stron, orientację i marginesy – dlatego układa je edytor, a nie ta funkcja.
// Widok nie jest oknem (BrowserWindow), żeby nie wpływał na zamykanie programu i listę okien.
const PDF_VIEWER = 'chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai';
const wait = ms => new Promise(ok => setTimeout(ok, ms));
const within = (pr, ms, val) => Promise.race([pr.catch(() => val), wait(ms).then(() => val)]); // żadne oczekiwanie nie może zawiesić druku
let printBusyUntil = 0;
const printDirs = new Set(); // kopie dokumentów do druku nie zostają na dysku
const dropDir = d => { try { fs.rmSync(d, { recursive: true, force: true }); printDirs.delete(d); } catch (err) {} };
app.on('will-quit', () => printDirs.forEach(dropDir));
const printerList = async wc => (await wc.getPrintersAsync()).map(p => ({ name: p.name, label: p.displayName || p.name, isDefault: !!p.isDefault }));
ipcMain.handle('printers', e => printerList(e.sender));
// Druk zlecony przed wczytaniem całego dokumentu przepada bez błędu
async function pdfReady(wc, stuck) {
  const t0 = Date.now(); let seen = t0, last = null;
  while (Date.now() - t0 < 120000 && Date.now() - seen < stuck) { // zbyt długo bez postępu = nie wczyta się
    if (wc.isDestroyed() || wc.isCrashed()) return false;
    const f = wc.mainFrame.framesInSubtree.find(x => x.url.startsWith(PDF_VIEWER));
    const p = f ? await within(f.executeJavaScript('(document.querySelector("pdf-viewer") || {}).loadProgress_'), 2000, null) : null;
    if (p !== last) { last = p; seen = Date.now(); }
    if (p === 100) { await wait(200); return true; }
    if (p === -1) return false;
    await wait(100);
  }
  return false;
}
ipcMain.handle('print-pdf', async (e, bytes, o) => {
  let dir = null, view = null;
  const clean = () => {
    if (view) try { view.webContents.close(); } catch (err) {}
    if (dir) dropDir(dir);
    view = dir = null;
  };
  try {
    const dev = (await printerList(e.sender)).find(p => p.name === o.printer);
    if (!dev) return { ok: false, error: 'Nie ma takiej drukarki w systemie.' };
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'edytor-pdf-druk-')); printDirs.add(dir);
    const file = path.join(dir, (String(o.title || '').replace(/[<>:"/\\|?*%#\x00-\x1f]/g, '_').replace(/[. ]+$/, '').slice(0, 80) || 'dokument') + '.pdf');
    fs.writeFileSync(file, Buffer.from(bytes));
    let ready = false;
    for (const stuck of [9000, 15000, 40000]) { // ponowne próby tylko przed wysłaniem – nic nie wydrukuje się podwójnie
      if (view) try { view.webContents.close(); } catch (err) {}
      view = new WebContentsView({ webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
      ready = (await within(view.webContents.loadFile(file).then(() => true), 20000, false)) && (await pdfReady(view.webContents, stuck));
      if (ready) break;
    }
    const wc = view.webContents;
    if (!ready) { clean(); return { ok: false, error: 'Nie udało się przygotować dokumentu do druku.' }; }
    const num = (v, a, b, d) => (Number.isFinite(+v) ? Math.min(b, Math.max(a, Math.round(+v))) : d);
    // przy druku PDF Electron zgłasza tylko błędy na starcie; brak błędu = zadanie przyjęte
    const err = await Promise.race([
      new Promise(ok => wc.print({
        silent: true, deviceName: dev.name, printBackground: true, copies: num(o.copies, 1, 999, 1), collate: o.collate !== false, color: o.color !== false,
        duplexMode: ['simplex', 'longEdge', 'shortEdge'].includes(o.duplex) ? o.duplex : 'simplex',
        pageSize: { width: num(o.paper && o.paper[0], 20000, 2000000, 210000), height: num(o.paper && o.paper[1], 20000, 2000000, 297000) }
      }, (done, why) => ok(done ? '' : why || 'Drukowanie przerwane.'))),
      wait(1500).then(() => '')
    ]);
    if (err) { clean(); return { ok: false, error: /deviceName/.test(err) ? 'Drukarka jest niedostępna.' : err }; }
    const hold = Math.min(120000, 10000 + num(o.sheets, 1, 5000, 1) * 300);
    printBusyUntil = Math.max(printBusyUntil, Date.now() + hold);
    setTimeout(clean, hold + 180000); // duży dokument może się jeszcze przygotowywać
    return { ok: true };
  } catch (err) { clean(); return { ok: false, error: err.message }; }
});
// Ustawienia sterownika (jakość, oszczędzanie toneru, podajnik) – system zapamiętuje je dla tej drukarki
ipcMain.handle('printer-prefs', async (e, name) => {
  if (!(await printerList(e.sender)).some(p => p.name === name)) return false;
  if (process.platform === 'win32') { execFile('rundll32.exe', ['printui.dll,PrintUIEntry', '/e', '/n', name], () => {}); return true; }
  if (process.platform === 'darwin') { shell.openExternal('x-apple.systempreferences:com.apple.preference.printfax'); return true; }
  return false;
});
ipcMain.handle('printer-add', () => {
  if (process.platform === 'win32') shell.openExternal('ms-settings:printers');
  else if (process.platform === 'darwin') shell.openExternal('x-apple.systempreferences:com.apple.preference.printfax');
  return true;
});

/* ---------- ostatnio otwierane ---------- */
const RECENT = () => path.join(USER(), 'recent.json');
function recentList() { try { return JSON.parse(fs.readFileSync(RECENT(), 'utf8')).filter(r => exists(r.path)); } catch (e) { return []; } }
function addRecent(p) {
  const L = [{ path: p, name: path.basename(p), when: Date.now() }, ...recentList().filter(r => r.path !== p)].slice(0, 15);
  try { fs.writeFileSync(RECENT(), JSON.stringify(L)); } catch (e) {}
  try { app.addRecentDocument(p); } catch (e) {}
  buildMenu();
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send('recent-changed');
}
ipcMain.handle('recent', () => recentList());
ipcMain.handle('recent-clear', () => { try { fs.writeFileSync(RECENT(), '[]'); } catch (e) {} try { app.clearRecentDocuments(); } catch (e) {} buildMenu(); return true; });
ipcMain.on('recent-add', (e, p) => { if (p && exists(p)) addRecent(p); });

/* ---------- pliki: otwieranie i zapis do tego samego pliku ---------- */
ipcMain.handle('read-file', async (e, p) => { const data = fs.readFileSync(p); addRecent(p); return { path: p, name: path.basename(p), data }; });
// Najpierw cała treść trafia do pliku tymczasowego obok (pełny dysk albo awaria nie zniszczą oryginału), dopiero potem do właściwego.
ipcMain.handle('write-file', async (e, p, bytes) => {
  const buf = Buffer.from(bytes), tmp = path.join(path.dirname(p), '.~' + path.basename(p) + '.zapis');
  let safe = false;
  if (exists(p)) try { const fd = fs.openSync(tmp, 'w'); try { fs.writeSync(fd, buf, 0, buf.length, 0); fs.fsyncSync(fd); } finally { fs.closeSync(fd); } safe = fs.statSync(tmp).size === buf.length; if (!safe) throw Object.assign(new Error('Za mało miejsca na dysku'), { code: 'ENOSPC' }); }
  catch (err) { try { fs.rmSync(tmp, { force: true }); } catch (e2) {} if (err.code === 'ENOSPC' || err.code === 'EIO') throw err; safe = false; } // w folderze nie wolno tworzyć plików – zapis wprost, jak dotąd
  fs.writeFileSync(p, buf);
  if (safe) try { fs.rmSync(tmp, { force: true }); } catch (err) {}
  addRecent(p); return true;
});
ipcMain.handle('save-dialog', async (e, name) => {
  const w = BrowserWindow.fromWebContents(e.sender);
  const r = await dialog.showSaveDialog(w, { defaultPath: name, filters: [{ name: 'Dokument PDF', extensions: ['pdf'] }] });
  return r.canceled ? null : r.filePath;
});
ipcMain.handle('open-dialog', async e => {
  const w = BrowserWindow.fromWebContents(e.sender);
  const r = await dialog.showOpenDialog(w, { properties: ['openFile', 'multiSelections'], filters: [{ name: 'Dokument PDF', extensions: ['pdf'] }] });
  return r.canceled ? [] : r.filePaths;
});
ipcMain.on('set-doc', (e, name) => { const w = BrowserWindow.fromWebContents(e.sender); if (w) w.hasDoc = !!name; });
let quitting = false;
app.on('before-quit', () => { quitting = true; });
// Kończenie programu zawsze w osobnym zadaniu: app.quit() wywołane wprost z kontynuacji po await
// potrafi na Macu zostawić proces bez okna, który potem blokuje wyłączenie komputera.
// Tuż po wysłaniu wydruku program czeka chwilę w tle, żeby dokument zdążył trafić do kolejki drukarki.
function finishQuit() {
  setTimeout(() => { if (!BrowserWindow.getAllWindows().length || quitting) app.quit(); }, Math.max(0, printBusyUntil - Date.now()));
}
// Ostatnia deska ratunku (Mac): kończenie już zatwierdzone, okien brak, a proces dalej żyje.
// Zapis plików jest synchroniczny i zakończony przed zamknięciem okna, więc nic nie ginie.
app.on('will-quit', () => {
  if (process.platform === 'darwin') setTimeout(() => process.kill(process.pid, 'SIGKILL'), 3000);
});
function closeNow(w) {
  setTimeout(() => {
    if (!w.isDestroyed()) { w.forceClose = true; w.destroy(); }
    finishQuit();
  }, 0);
}
ipcMain.on('relaunch', () => { app.relaunch(); app.quit(); });
ipcMain.on('app-version', e => { e.returnValue = app.getVersion(); });
ipcMain.on('app-action', (e, what) => {
  const w = BrowserWindow.fromWebContents(e.sender);
  if (what === 'new-window') createWindow();
  else if (what === 'fullscreen' && w) w.setFullScreen(!w.isFullScreen());
  else if (what === 'releases') shell.openExternal(RELEASES);
  else if (what === 'forget-pw') { try { fs.rmSync(PWFILE(), { force: true }); } catch (err) {} dialog.showMessageBox(w, { type: 'info', title: 'Edytor PDF', message: 'Zapamiętane hasła do plików zostały usunięte.' }); }
});

const pdfArgs = argv => argv.slice(1).filter(a => /\.pdf$/i.test(a) && exists(a));
let pending = pdfArgs(process.argv);
app.on('open-file', (e, p) => { e.preventDefault(); if (app.isReady()) openPaths([p]); else pending.push(p); }); // macOS
app.on('second-instance', (e, argv) => {
  const ps = pdfArgs(argv);
  if (ps.length) openPaths(ps);
  else { const w = BrowserWindow.getAllWindows()[0]; if (w) { if (w.isMinimized()) w.restore(); w.show(); w.focus(); } else if (app.isReady()) createWindow(); }
});
function openPaths(ps) {
  for (const p of ps) {
    const w = BrowserWindow.getAllWindows()[0] || createWindow(); // kolejne pliki otwierają się jako karty
    w.hasDoc = true;
    const send = () => w.webContents.send('open-path', p);
    if (w.webContents.isLoading() || !w.ready) w.once('app-ready', send); else send();
    w.show(); w.focus();
  }
}

/* ---------- okno ---------- */
function createWindow() {
  // jeden pasek u góry: edytor rysuje własny pasek tytułu, system dokłada tylko przyciski okna
  const frame = process.platform === 'win32' ? { titleBarStyle: 'hidden', titleBarOverlay: { color: '#1e1f22', symbolColor: '#e3e5e8', height: 40 } }
    : process.platform === 'darwin' ? { titleBarStyle: 'hiddenInset' } : {};
  const w = new BrowserWindow({
    ...frame, backgroundColor: '#1e1f22',
    width: 1400, height: 950, minWidth: 900, minHeight: 600, show: false, title: 'Edytor PDF',
    icon: path.join(BUNDLE, 'icon-512.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false }
  });
  if (process.platform === 'win32') w.setMenuBarVisibility(false); // skróty z menu działają dalej
  w.on('enter-full-screen', () => w.webContents.send('fullscreen', true));
  w.on('leave-full-screen', () => w.webContents.send('fullscreen', false));
  w.webContents.on('did-finish-load', () => { w.ready = true; w.emit('app-ready'); if (!w.isDestroyed() && !w.isVisible()) w.show(); });
  w.once('ready-to-show', () => w.show());
  setTimeout(() => { if (!w.isDestroyed() && !w.isVisible()) w.show(); }, 1500); // na wszelki wypadek – okno nigdy nie zostaje ukryte
  w.loadURL('app://edytor/edytor-pdf.html');
  // linki (pobieranie czcionek, GitHub) – w zwykłej przeglądarce
  w.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  w.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('app://')) { e.preventDefault(); shell.openExternal(url); } });
  // prawy przycisk myszy w polach tekstowych: Wytnij / Kopiuj / Wklej
  w.webContents.on('context-menu', (e, params) => {
    if (!params.isEditable) return;
    Menu.buildFromTemplate([{ role: 'cut', label: 'Wytnij' }, { role: 'copy', label: 'Kopiuj' }, { role: 'paste', label: 'Wklej' }, { type: 'separator' }, { role: 'selectAll', label: 'Zaznacz wszystko' }]).popup({ window: w });
  });
  // niezapisane zmiany przy zamykaniu: Zapisz / Nie zapisuj / Anuluj
  w.on('close', async e => {
    if (w.forceClose) return;
    e.preventDefault();
    if (w.asking) { w.show(); w.focus(); return; } // pytanie już czeka – pokaż je
    w.asking = true;
    // okno zawieszone nigdy by nie odpowiedziało i programu nie dałoby się zamknąć
    if (w.webContents.isCrashed()) { closeNow(w); return; }
    let timer;
    const dirty = await Promise.race([
      w.webContents.executeJavaScript('!!(typeof isDirty === "function" && isDirty())').catch(() => false),
      new Promise(ok => { timer = setTimeout(() => ok('hung'), 5000); })
    ]);
    clearTimeout(timer);
    if (w.isDestroyed()) return;
    if (dirty === 'hung') {
      w.show(); w.focus();
      const r = await dialog.showMessageBox(w, { type: 'warning', buttons: ['Zamknij mimo to', 'Czekaj'], defaultId: 1, cancelId: 1, noLink: true,
        title: 'Edytor PDF', message: 'Edytor nie odpowiada.', detail: 'Jeśli go zamkniesz, niezapisane zmiany zostaną utracone.' });
      w.asking = false;
      if (r.response === 0) closeNow(w); else quitting = false;
      return;
    }
    if (dirty) { if (w.isMinimized()) w.restore(); w.show(); w.focus(); } // pytanie o zapis musi być widoczne
    // edytor z kartami sam pyta o każdy niezapisany dokument
    let res = null;
    try { res = await w.webContents.executeJavaScript('typeof appCloseCheck === "function" ? appCloseCheck() : null', true); } catch (err) {}
    w.asking = false;
    if (res === false) { quitting = false; return; }
    if (res === true) { closeNow(w); return; }
    let st = { dirty: false, name: '' };
    try { st = await w.webContents.executeJavaScript('({ dirty: !!(typeof isDirty === "function" && isDirty()), name: typeof S !== "undefined" ? S.name : "" })'); } catch (err) {}
    if (st.dirty) {
      w.asking = true; w.show(); w.focus();
      const r = await dialog.showMessageBox(w, { type: 'warning', buttons: ['Zapisz', 'Zapisz jako…', 'Nie zapisuj', 'Anuluj'], defaultId: 0, cancelId: 3, noLink: true,
        title: 'Edytor PDF', message: 'Zapisać zmiany w pliku „' + (st.name || 'dokument') + '”?', detail: 'Jeśli nie zapiszesz, wprowadzone zmiany zostaną utracone.' });
      w.asking = false;
      if (r.response === 3) { quitting = false; return; }
      if (r.response === 0 || r.response === 1) {
        let ok = false;
        try { ok = await w.webContents.executeJavaScript('exportPdf(' + (r.response === 1 ? '"saveas"' : '') + ').then(() => !isDirty())'); } catch (err) {}
        if (!ok) { quitting = false; return; } // anulowano zapis albo błąd – okno zostaje
      }
    }
    closeNow(w);
  });
  w.webContents.on('will-prevent-unload', e => {
    const c = dialog.showMessageBoxSync(w, { type: 'question', buttons: ['Zamknij bez zapisywania', 'Anuluj'], defaultId: 1, cancelId: 1,
      title: 'Edytor PDF', message: 'Masz niezapisane zmiany.', detail: 'Zamknąć dokument bez zapisywania?' });
    if (c === 0) e.preventDefault();
  });
  return w;
}

function buildMenu() {
  const mac = process.platform === 'darwin';
  const send = ch => () => { const w = BrowserWindow.getFocusedWindow(); if (w) w.webContents.send('menu', ch); };
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(mac ? [{ role: 'appMenu' }] : []),
    { label: 'Plik', submenu: [
      { label: 'Nowe okno', accelerator: 'CmdOrCtrl+N', click: () => createWindow() },
      { label: 'Otwórz…', accelerator: 'CmdOrCtrl+O', click: send('open') },
      { label: 'Otwórz ostatnie', submenu: (() => {
        const L = recentList();
        if (!L.length) return [{ label: 'Brak ostatnio otwieranych plików', enabled: false }];
        return [...L.slice(0, 12).map(r => ({ label: r.name, sublabel: r.path, click: () => openPaths([r.path]) })), { type: 'separator' },
          { label: 'Wyczyść listę', click: () => { try { fs.writeFileSync(RECENT(), '[]'); } catch (e) {} try { app.clearRecentDocuments(); } catch (e) {} buildMenu(); for (const w of BrowserWindow.getAllWindows()) w.webContents.send('recent-changed'); } }];
      })() },
      { type: 'separator' },
      { label: 'Zapisz', accelerator: 'CmdOrCtrl+S', click: send('save') },
      { label: 'Zapisz jako…', accelerator: 'CmdOrCtrl+Shift+S', click: send('saveas') },
      { label: 'Drukuj…', accelerator: 'CmdOrCtrl+P', click: send('print') },
      { type: 'separator' },
      { label: 'Zapomnij zapamiętane hasła', click: () => { try { fs.rmSync(PWFILE(), { force: true }); } catch (e) {} dialog.showMessageBox({ type: 'info', title: 'Edytor PDF', message: 'Zapamiętane hasła do plików zostały usunięte.' }); } },
      { type: 'separator' },
      mac ? { role: 'close', label: 'Zamknij okno' } : { role: 'quit', label: 'Zakończ' }
    ] },
    { label: 'Edycja', submenu: [{ role: 'undo', label: 'Cofnij' }, { role: 'redo', label: 'Ponów' }, { type: 'separator' }, { role: 'cut', label: 'Wytnij' }, { role: 'copy', label: 'Kopiuj' }, { role: 'paste', label: 'Wklej' }, { role: 'selectAll', label: 'Zaznacz wszystko' }, { type: 'separator' }, { label: 'Szukaj w dokumencie…', accelerator: 'CmdOrCtrl+F', click: send('find') }] },
    { label: 'Widok', submenu: [{ role: 'reload', label: 'Odśwież' }, { role: 'togglefullscreen', label: 'Pełny ekran', accelerator: process.platform === 'darwin' ? 'Ctrl+Cmd+F' : 'F11' }, { role: 'toggleDevTools', label: 'Narzędzia dewelopera' }] },
    { label: 'Pomoc', submenu: [
      { label: 'Pomoc edytora', accelerator: 'F1', click: send('help') },
      { label: 'Pobierz najnowszą wersję aplikacji', click: () => shell.openExternal(RELEASES) },
      { label: 'Wersja aplikacji ' + app.getVersion(), enabled: false }
    ] }
  ]));
}

app.whenReady().then(() => {
  nativeTheme.themeSource = 'dark';
  // program nigdy nie startuje sam przy logowaniu
  try { if (app.getLoginItemSettings().openAtLogin) app.setLoginItemSettings({ openAtLogin: false }); } catch (e) {}
  pickVersion();
  protocol.handle('app', handleApp);
  buildMenu();
  const first = createWindow();
  if (pending.length) { openPaths(pending); pending = []; } else first.hasDoc = false;
  // lista czcionek dopiero po wczytaniu okna – wcześniej blokowałaby start programu (szukanie czcionki i tak wywoła ją samo)
  first.webContents.once('did-finish-load', () => setTimeout(loadFontIndex, 500));
  setTimeout(updateEditor, 3000);
  setTimeout(updateApp, 8000);
  setInterval(updateEditor, 6 * 3600 * 1000);
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
});
// zamknięcie ostatniego okna kończy program – także na Macu (inaczej działa dalej w Docku
// i macOS uruchamia go ponownie po restarcie, jeśli zaznaczone jest „Otwórz ponownie okna po zalogowaniu”)
app.on('window-all-closed', finishQuit);

// Test rozruchu (CI): EDYTOR_SMOKE=<plik> – po starcie zapisuje stan okna do pliku i kończy
if (process.env.EDYTOR_SMOKE) {
  const out = process.env.EDYTOR_SMOKE, done = d => { try { fs.writeFileSync(out, JSON.stringify(d)); } catch (e) {} app.exit(d.ok ? 0 : 1); };
  process.on('uncaughtException', e => done({ ok: false, err: String(e && e.stack || e) }));
  setTimeout(() => done({ ok: false, err: 'timeout' }), 60000);
  app.whenReady().then(() => setTimeout(async () => {
    try {
      const w = BrowserWindow.getAllWindows()[0];
      const r = await w.webContents.executeJavaScript(`({ cls: document.body.className, bar: !!document.querySelector('#titlebar'), pdfjs: typeof pdfjsLib, lib: typeof PDFLib, ver: native.appVersion, frameless: native.frameless })`);
      done({ ok: true, visible: w.isVisible(), bounds: w.getBounds(), menuVisible: w.isMenuBarVisible(), ...r });
    } catch (e) { done({ ok: false, err: String(e && e.stack || e) }); }
  }, 12000));
}

