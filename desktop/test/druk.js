// Test druku (CI): przechodzi przez okno drukowania jak użytkownik i drukuje na drukarkę zapisującą do pliku.
// Zmienne: DRUK_DRUKARKA – nazwa drukarki, DRUK_PLIK – plik, do którego ona pisze, DRUK_WYNIK – folder na wyniki.
const { app, BrowserWindow } = require('electron');
const fs = require('fs'), path = require('path'), os = require('os');
const { DRUK_DRUKARKA: PRN, DRUK_PLIK: PORT, DRUK_WYNIK: OUT } = process.env;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'druk-test-'));
app.setPath('userData', path.join(tmp, 'dane'));
process.argv = [process.argv[0]];
require('../main.js');
const wait = s => new Promise(r => setTimeout(r, s * 1000));
const size = f => { try { return fs.statSync(f).size; } catch (e) { return 0; } };
const CASES = {
  calosc: {},
  zakres: { prPages: 'range', prRange: '3, 1' },
  pionowo_a5: { prOrient: 'p', prPaper: '2' },
  dwie_na_arkuszu: { prNup: '2', prCopies: '2' }
};
const die = m => { console.log('BŁĄD', m); app.exit(1); };
setTimeout(() => die('przekroczony czas'), 8 * 60000);
app.whenReady().then(async () => {
  try {
    fs.mkdirSync(OUT, { recursive: true });
    await wait(10);
    const wc = BrowserWindow.getAllWindows()[0].webContents, js = c => wc.executeJavaScript(c, true);
    const shot = async n => fs.writeFileSync(path.join(OUT, n + '.png'), (await wc.capturePage()).toPNG());
    const until = async (c, s, m) => { for (let k = 0; k < s * 5; k++) { if (await js(c)) return; await wait(0.2); } await shot('blad'); throw new Error(m + ' · ' + await js(`$('#prErr').textContent`)); };
    const doc = await js(`(async () => { const d = await PDFLib.PDFDocument.create(), f = await d.embedFont('Helvetica');
      for (let i = 1; i <= 3; i++) { const p = d.addPage(i === 2 ? [842, 595] : [595, 842]), h = p.getHeight(); p.drawText('Strona ' + i, { x: 60, y: h - 100, size: 40, font: f }); p.drawRectangle({ x: 40, y: 40, width: p.getWidth() - 80, height: h - 80, borderWidth: 2, borderColor: PDFLib.rgb(0, 0, 0) }); }
      return Array.from(await d.save()); })()`);
    const pdf = path.join(tmp, 'próba druku.pdf'); fs.writeFileSync(pdf, Buffer.from(doc));
    wc.send('open-path', pdf);
    await until('S.pages.length === 3', 30, 'plik się nie otworzył');
    console.log('drukarki:', JSON.stringify(await js('native.printers()')));
    for (const [n, c] of Object.entries(CASES)) {
      try { fs.rmSync(PORT, { force: true }); } catch (e) {}
      wc.send('menu', 'print');
      await until(`$('#printModal').style.display === 'flex' && !$('#printGo').disabled`, 30, n + ': okno druku niegotowe');
      for (const [id, v] of Object.entries({ prPrinter: PRN, ...c })) await js(`{ const x = $('#${id}'); x.value = ${JSON.stringify(v)}; x.dispatchEvent(new Event(x.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); 0 }`);
      await wait(0.5);
      await until(`$('#prPrinter').value === ${JSON.stringify(PRN)} && !$('#printGo').disabled`, 30, n + ': ustawienia nieprzyjęte');
      await shot('okno-' + n);
      const t = Date.now();
      await js(`$('#printGo').click()`);
      await until(`$('#printModal').style.display === 'none'`, 150, n + ': nie wysłano');
      const sent = ((Date.now() - t) / 1000).toFixed(1);
      let last = -1, same = 0; // plik gotowy, gdy przestał rosnąć
      for (let k = 0; k < 120 && same < 6; k++) { const s = size(PORT); same = s && s === last ? same + 1 : 0; last = s; await wait(0.5); }
      if (!last || last < 0) throw new Error(n + ': nic nie trafiło do drukarki');
      fs.copyFileSync(PORT, path.join(OUT, n + path.extname(PORT)));
      console.log('OK', n, 'wysłane po ' + sent + ' s,', last, 'B');
    }
    app.exit(0);
  } catch (e) { die(e && e.stack || e); }
});
