// Browser-Test der Bedienabläufe. Start: npm run test:e2e
// Die Fälle bauen aufeinander auf und teilen sich eine Seite, wie eine echte Reise.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const playwright = require('playwright');

// BROWSER=webkit testet mit der Technik von Safari, Standard ist Chromium.
const browserType = playwright[process.env.BROWSER || 'chromium'];

const ROOT = path.join(__dirname, '..');
const STORAGE_KEY = 'aida_drink_tracker_v1';
// Anzahl der Getränke laut Datei (nicht laut parseDrinksCsv: sonst würde der Test die App mit sich
// selbst vergleichen). Eine Zeile je Getränk, ohne Kopfzeile, ohne Leerzeilen.
const DRINK_COUNT = fs.readFileSync(path.join(ROOT, 'data', 'getraenke.csv'), 'utf8').split(/\r?\n/).filter((line) => line.trim() !== '').length - 1;
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.csv': 'text/csv' };

let server;
let baseUrl;
let browser;
let page;
const pageErrors = [];
const dialogs = [];
const externalRequests = [];
// Dateien, die der Testserver mit anderem Inhalt ausliefert (simuliert eine neue Version).
const overrides = new Map();
// true: Der Testserver kappt jede Verbindung, wie ein Gerät ohne Netz.
let offline = false;

function startServer() {
    return new Promise((resolve) => {
        server = http.createServer((req, res) => {
            if (offline) {
                req.socket.destroy();
                return;
            }
            const urlPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
            const file = path.join(ROOT, urlPath === '/' ? 'index.html' : urlPath);
            if (overrides.has(urlPath)) {
                res.writeHead(200, { 'Content-Type': `${MIME[path.extname(file)]}; charset=utf-8` });
                res.end(overrides.get(urlPath));
                return;
            }
            if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
                res.writeHead(404).end();
                return;
            }
            res.writeHead(200, { 'Content-Type': `${MIME[path.extname(file)] || 'application/octet-stream'}; charset=utf-8` });
            fs.createReadStream(file).pipe(res);
        });
        server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`));
    });
}

// Öffnet die App in einem frischen Browser-Profil. Anfragen an fremde Server
// werden blockiert und protokolliert; die App darf keine brauchen.
async function openApp(savedState) {
    offline = false;
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await context.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) => {
        externalRequests.push(route.request().url());
        return route.abort();
    });
    if (savedState) {
        await context.addInitScript(
            ([key, value]) => {
                if (!localStorage.getItem(key)) localStorage.setItem(key, value);
            },
            [STORAGE_KEY, JSON.stringify(savedState)]
        );
    }
    const newPage = await context.newPage();
    newPage.on('pageerror', (error) => pageErrors.push(String(error)));
    newPage.on('dialog', (dialog) => {
        dialogs.push(dialog.message());
        dialog.accept();
    });
    await newPage.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await newPage.waitForSelector('#category-list .drink-card', { state: 'attached' });
    return newPage;
}

async function expectText(selector, expected, target = page) {
    await target
        .waitForFunction(([s, e]) => document.querySelector(s)?.textContent.trim() === e, [selector, expected], { timeout: 4000 })
        .catch(() => {});
    assert.equal((await target.locator(selector).textContent()).trim(), expected, selector);
}

async function bookFromList(name) {
    await page.fill('#drink-search', name);
    await page.locator('#category-list .drink-card:not(.hidden)', { hasText: name }).first().click();
    await page.click('#clear-search');
}

async function goTo(screen) {
    await page.click(`.nav-item[data-screen="${screen}"]`);
    await page.waitForSelector(`#view-${screen}:not(.hidden)`);
}

const savedState = () => page.evaluate((key) => JSON.parse(localStorage.getItem(key)), STORAGE_KEY);

before(async () => {
    baseUrl = await startServer();
    browser = await browserType.launch();
    page = await openApp();
});

after(async () => {
    await browser?.close();
    server?.close();
});

test('Start: leerer erster Tag mit Tagesziel 26,67 €', async () => {
    await expectText('#day-label', 'Tag 1');
    await expectText('#total-amount', '0,00 €');
    await expectText('#limit-info', 'Limit verbleibend: 26,67 €');
    assert.equal(await page.locator('#category-list .drink-card').count(), DRINK_COUNT);
    assert.ok(await page.locator('#undo-btn').isDisabled());
});

test('Getränk aus dem Paket buchen: Tagessumme steigt, Restbetrag sinkt', async () => {
    await bookFromList('APPLE CRUMBLE');
    await expectText('#total-amount', '5,50 €');
    await expectText('#limit-info', 'Limit verbleibend: 21,17 €');
});

test('Sondergetränk buchen: Tagessumme bleibt, Zuzahlung wird ausgewiesen', async () => {
    await bookFromList('OUZO 12 4 cl');
    await expectText('#limit-info', 'Limit verbleibend: 21,17 €Zuzahlung heute: 4,90 €');
    await expectText('#total-amount', '5,50 €');
});

test('Favoriten: gebuchte Getränke erscheinen als Kacheln und lassen sich erneut buchen', async () => {
    await page.waitForSelector('.favorites-section:not(.hidden)');
    assert.equal(await page.locator('#fav-grid .fav-card').count(), 2);
    await page.locator('#fav-grid .fav-card', { hasText: 'APPLE CRUMBLE' }).click();
    await expectText('#total-amount', '11,00 €');
    await expectText('#limit-info', 'Limit verbleibend: 15,67 €Zuzahlung heute: 4,90 €');
});

test('Rückgängig: nimmt die letzte Buchung zurück', async () => {
    await page.click('#undo-btn');
    await expectText('#total-amount', '5,50 €');
    await expectText('#limit-info', 'Limit verbleibend: 21,17 €Zuzahlung heute: 4,90 €');
});

test('Historie: zeigt Buchungen, Kennzeichen Zuzahlung und Tageszusammenfassung', async () => {
    await goTo('history');
    await expectText('#summary-count', '2');
    await expectText('#summary-alcohol-count', '1');
    await expectText('#summary-budget-total', '5,50 €');
    const entries = page.locator('#history-groups-container .drink-card');
    assert.equal(await entries.count(), 2);
    assert.equal(await entries.filter({ hasText: '(Zuzahlung)' }).count(), 1);
    assert.match(await entries.filter({ hasText: '(Zuzahlung)' }).textContent(), /OUZO 12 4 cl/);
    await page.locator('#view-history .tab-item', { hasText: 'Alkoholisch' }).click();
    assert.deepEqual(await entries.locator('.drink-card-name').allTextContents().then((names) => names.map((name) => name.replace(/\s+/g, ' ').trim())), ['OUZO 12 4 cl (Zuzahlung)']);
    await page.locator('#view-history .tab-item', { hasText: 'Heute' }).click();
    const width = await page.locator('#summary-budget-fill').evaluate((el) => parseFloat(el.style.width));
    assert.ok(Math.abs(width - (5.5 / 26.67) * 100) < 0.01, `Balkenbreite ${width}`);
});

test('Tag abschließen: neuer leerer Tag, Dashboard zeigt die Gesamtbeträge', async () => {
    await goTo('tag');
    dialogs.length = 0;
    await page.click('#next-day-btn');
    await expectText('#day-label', 'Tag 2');
    assert.match(dialogs[0], /Tag 1 wirklich abschließen/);
    await expectText('#total-amount', '0,00 €');
    await expectText('#limit-info', 'Limit verbleibend: 26,67 €');

    await goTo('dashboard');
    await expectText('#grand-total-display', '5,50 €');
    await expectText('#stats-extra', '4,90 €');
    await expectText('#stats-remaining', '234,50 €');
    await expectText('#status-badge', '2% erreicht');
    await expectText('#total-drinks-count', 'Gesamtanzahl: 2');
});

test('Profil: ungültige Reisetage und Paketpreise werden abgelehnt', async () => {
    await page.click('#profile-open-btn');
    await page.waitForSelector('#view-profile:not(.hidden)');

    // Reisetage: Ziffernblock, ganze Zahlen. Paketpreis: Textfeld mit Dezimaltastatur, damit das
    // deutsche Komma unabhängig von Browser und Systemsprache ankommt (type=number täte das nicht überall).
    const attributesOf = (id) =>
        page.locator(`#${id}`).evaluate((input) => ({
            type: input.type,
            inputmode: input.getAttribute('inputmode'),
            min: input.getAttribute('min'),
            max: input.getAttribute('max'),
            step: input.getAttribute('step'),
        }));
    assert.deepEqual(await attributesOf('prof-duration'), { type: 'number', inputmode: 'numeric', min: '1', max: '365', step: '1' });
    assert.deepEqual(await attributesOf('prof-price'), { type: 'text', inputmode: 'decimal', min: null, max: null, step: null });
    assert.equal(await page.locator('label[for="prof-price"]').count(), 1, 'Label gehört zum Paketpreis-Feld');

    for (const [duration, price] of [['0', '240'], ['9.5', '240'], ['', '240'], ['9', '0'], ['9', '-5'], ['9', ''], ['9', '240.555'], ['9', '1.234,50'], ['9', '1.200'], ['9', '240,555'], ['1e1', '240'], ['9', '1e3'], ['366', '240'], ['9', '100001']]) {
        dialogs.length = 0;
        await page.fill('#prof-nickname', '  Zed  ');
        await page.fill('#prof-duration', duration);
        await page.fill('#prof-price', price);
        await page.click('#save-profile-btn');
        assert.equal(await page.evaluate(() => state.profile.nickname), 'Gaston', 'Spitzname wird bei ungültigen Zahlen nicht übernommen');
        assert.deepEqual(dialogs, ['Bitte ganze Reisetage (1 bis 365) und einen Paketpreis (1 bis 100.000 €, höchstens 2 Nachkommastellen, Komma für Cent, ohne Tausenderpunkt) angeben.'], `${duration} Tage / ${price} €`);
        assert.ok(await page.locator('#view-profile').isVisible(), 'Profil bleibt offen');
        const { profile } = await savedState();
        assert.deepEqual([profile.duration, profile.packagePrice], [9, 240], 'gespeichertes Profil unverändert');
    }
});

test('Profil: Paketpreis mit deutschem Komma (244,30 €) wird erkannt und umgesetzt', async () => {
    dialogs.length = 0;
    await page.fill('#prof-duration', '7');
    // Tasten einzeln tippen wie auf der Tastatur (das Komma ist eine eigene Taste), nicht den Wert setzen.
    await page.fill('#prof-price', '');
    await page.locator('#prof-price').pressSequentially('244,30');
    await page.click('#save-profile-btn');
    assert.deepEqual(dialogs, ['Profil aktualisiert!']);
    assert.equal((await savedState()).profile.packagePrice, 244.3);
    await goTo('tag');
    await expectText('#limit-info', 'Limit verbleibend: 34,90 €');
    // Im Profil steht der Preis wieder in deutscher Schreibweise.
    await page.click('#profile-open-btn');
    await page.waitForSelector('#view-profile:not(.hidden)');
    assert.equal(await page.inputValue('#prof-price'), '244,30');
});

test('Profil: gültige Werte ändern Tagesziel und Restbetrag des Pakets', async () => {
    dialogs.length = 0;
    await page.fill('#prof-name', '  Mirco  ');
    await page.fill('#prof-nickname', '  Gaston  ');
    await page.fill('#prof-duration', '8');
    await page.fill('#prof-price', '200');
    await page.click('#save-profile-btn');
    assert.deepEqual(dialogs, ['Profil aktualisiert!']);
    const { profile } = await savedState();
    assert.deepEqual([profile.name, profile.nickname], ['Mirco', 'Gaston'], 'Texte werden getrimmt gespeichert');
    await page.waitForSelector('#view-dashboard:not(.hidden)');
    await expectText('#stats-remaining', '194,50 €');
    await expectText('#status-badge', '3% erreicht');
    await goTo('tag');
    await expectText('#limit-info', 'Limit verbleibend: 25,00 €');
});

test('Vergleichstabelle: mehrere Mitreisende, sortiert, ungültige Limits abgelehnt', async () => {
    await goTo('dashboard');
    // Mitreisende kommen in der App nur per QR-Scan; der Test übergibt den gescannten Inhalt direkt.
    const accepted = await page.evaluate(() => [
        processScannedCompanion(JSON.stringify(['Anna', 240, 120, 10])),
        processScannedCompanion(JSON.stringify(['Ben', 1000, 50, 0])),
        processScannedCompanion(JSON.stringify(['Cleo', 100, 250, 0])),
        processScannedCompanion('kein json'),
        // Nicht-Zahlen und fehlende Werte gelten als ungültiger Code und werden nicht gespeichert.
        processScannedCompanion(JSON.stringify(['Dora', 'abc', 1, 0])),
        processScannedCompanion(JSON.stringify(['Dora', 240, null, 0])),
        processScannedCompanion(JSON.stringify(['', 240, 1, 0])),
        // Das Limit ist ein Paketpreis von 1 bis 100.000 € mit höchstens zwei Nachkommastellen.
        processScannedCompanion(JSON.stringify(['Dora', 0, 1, 0])),
        processScannedCompanion(JSON.stringify(['Dora', 100001, 1, 0])),
        processScannedCompanion(JSON.stringify(['Dora', 240.555, 1, 0])),
    ]);
    assert.deepEqual(accepted, [true, true, true, false, false, false, false, false, false, false]);
    // Wer erneut gescannt wird, aktualisiert seine Zeile, statt doppelt aufzutauchen.
    await page.evaluate(() => processScannedCompanion(JSON.stringify(['Anna', 240, 130, 10])));

    await page.waitForSelector('#social-table-wrapper:not(.hidden)');
    const rows = await page.locator('#social-ranking-body tr').evaluateAll((trs) =>
        trs.map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent.trim()).concat(tr.classList.contains('is-me') ? 'ich' : ''))
    );
    assert.deepEqual(rows, [
        ['Cleo', '250,00 €', '250%', ''],
        ['Anna', '130,00 €', '54%', ''],
        ['Ben', '50,00 €', '5%', ''],
        ['Gaston (Du)', '5,50 €', '3%', 'ich'],
    ]);
});

test('Neustart: Buchungen, Profil und Mitreisende bleiben gespeichert', async () => {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#category-list .drink-card', { state: 'attached' });
    await expectText('#day-label', 'Tag 2');
    await expectText('#limit-info', 'Limit verbleibend: 25,00 €');
    // Favoriten werden nach dem Neustart aus den gespeicherten Buchungen aufgebaut.
    await page.waitForSelector('.favorites-section:not(.hidden)');
    assert.deepEqual((await page.locator('#fav-grid .fav-name').allTextContents()).map((name) => name.trim()).sort(), ['APPLE CRUMBLE', 'OUZO 12 4 cl']);
    await goTo('dashboard');
    await expectText('#grand-total-display', '5,50 €');
    await expectText('#stats-extra', '4,90 €');
    assert.equal(await page.locator('#social-ranking-body tr').count(), 4);

    const state = await savedState();
    assert.deepEqual(state.archive[0].drinks.map((drink) => drink.id), ['G0001', 'G0013']);
    assert.deepEqual([state.archive[0].total, state.archive[0].totalExtra], [5.5, 4.9]);
});

// Wählt im Reiter Historie eine Datei zum Einspielen aus.
const chooseBackupFile = (text, name = 'sicherung.json') =>
    page.setInputFiles('#backup-import-file', { name, mimeType: 'application/json', buffer: Buffer.from(text, 'utf8') });

// Legt fest, ob der Browser Dateien teilen kann (iPhone) oder nicht (Download).
const setShareSupport = (enabled) =>
    page.evaluate((on) => {
        window.__geteilt = null;
        Object.defineProperty(navigator, 'canShare', { configurable: true, value: on ? () => true : undefined });
        Object.defineProperty(navigator, 'share', {
            configurable: true,
            value: on
                ? async (data) => {
                      window.__geteilt = { name: data.files[0].name, text: await data.files[0].text(), felder: Object.keys(data).sort() };
                  }
                : undefined,
        });
    }, enabled);

test('Datensicherung: Stand als Datei sichern, nach dem Zurücksetzen wieder einspielen', async () => {
    await goTo('history');
    const before = await savedState();

    // Sichern als Download.
    await setShareSupport(false);
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#backup-export-btn')]);
    assert.match(download.suggestedFilename(), /^drink-tracker-sicherung-\d{4}-\d{2}-\d{2}-\d{4}\.json$/);
    const backupText = fs.readFileSync(await download.path(), 'utf8');
    const backup = JSON.parse(backupText);
    assert.deepEqual([backup.format, backup.version], ['drink-tracker-backup', 1]);
    assert.deepEqual(backup.data, before);
    await expectText('#backup-status', `Sicherung erstellt: ${download.suggestedFilename()} (2 Reisetage, 2 Getränke).`);

    // Sichern über "Teilen" (Weg auf dem iPhone).
    await setShareSupport(true);
    await page.click('#backup-export-btn');
    await page.waitForFunction(() => window.__geteilt !== null);
    const shared = await page.evaluate(() => window.__geteilt);
    assert.match(shared.name, /^drink-tracker-sicherung-.*\.json$/);
    // Nur die Datei wird geteilt, kein Titel oder Text (der würde als zweite Textdatei erscheinen).
    assert.deepEqual(shared.felder, ['files']);
    assert.deepEqual(JSON.parse(shared.text).data, before);
    await expectText('#backup-status', 'Sicherung übergeben (2 Reisetage, 2 Getränke). Bitte an einem sicheren Ort ablegen.');
    await setShareSupport(false);

    // Fremde und beschädigte Dateien ändern nichts.
    dialogs.length = 0;
    await chooseBackupFile('kein json');
    await expectText('#backup-status', 'Die Datei ist keine lesbare Sicherung (kein gültiges JSON).');
    await chooseBackupFile(JSON.stringify({ hallo: 'welt' }));
    await expectText('#backup-status', 'Die Datei ist keine Sicherung des Drink Trackers.');
    assert.equal(await page.locator('#backup-status.text-error').count(), 1);
    assert.deepEqual(dialogs, []);
    assert.deepEqual(await savedState(), before);

    // Daten gehen verloren (hier: Zurücksetzen) ...
    await goTo('dashboard');
    await page.click('#reset-app-btn');
    await expectText('#day-label', 'Tag 1');
    assert.equal((await savedState()).archive.length, 0);

    // ... und kommen aus der Datei zurück, nach einer Rückfrage.
    await goTo('history');
    dialogs.length = 0;
    await chooseBackupFile(backupText);
    await expectText('#backup-status', 'Sicherung eingespielt (2 Reisetage, 2 Getränke).');
    assert.equal(await page.locator('#backup-status.text-error').count(), 0);
    assert.match(dialogs[0], /^Sicherung vom \d{2}\.\d{2}\.\d{4}, \d{2}:\d{2} einspielen\?/);
    assert.match(dialogs[0], /Inhalt der Sicherung: 2 Reisetage, 2 Getränke\./);
    assert.match(dialogs[0], /\(1 Reisetag, 0 Getränke\) wird dabei ersetzt/);
    assert.deepEqual(await savedState(), before);

    // Die Anzeige zeigt den eingespielten Stand, auch nach einem Neustart.
    await page.locator('#view-history .tab-item', { hasText: 'Alle' }).click();
    assert.equal(await page.locator('#history-groups-container .drink-card').count(), 2);
    await page.locator('#view-history .tab-item', { hasText: 'Heute' }).click();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#category-list .drink-card', { state: 'attached' });
    await expectText('#day-label', 'Tag 2');
    await goTo('dashboard');
    await expectText('#grand-total-display', '5,50 €');
    assert.equal(await page.locator('#social-ranking-body tr').count(), 4);
});

test('Datensicherung: HTML in einer eingespielten Sicherung wird als Text angezeigt, nicht ausgeführt', async () => {
    const original = await savedState();
    const attack = '<img src=x onerror="window.__xssBackup = true">';
    const manipulated = JSON.parse(JSON.stringify(original));
    manipulated.archive[0].drinks[0].name = attack;
    manipulated.companions.push({ nickname: attack, limit: 240, spent: 1, extra: 0 });
    // Falsche Typen dürfen die Anzeige nicht zum Absturz bringen.
    manipulated.archive[0].drinks[1].category = 5;
    manipulated.archive[0].drinks[1].timestamp = { kaputt: true };
    const file = (data) => JSON.stringify({ format: 'drink-tracker-backup', version: 1, createdAt: attack, data });

    await goTo('history');
    await chooseBackupFile(file(manipulated));
    await expectText('#backup-status', 'Sicherung eingespielt (2 Reisetage, 2 Getränke).');
    await page.locator('#view-history .tab-item', { hasText: 'Alle' }).click();
    assert.equal(await page.locator('#history-groups-container .drink-card', { hasText: attack }).count(), 1);
    await goTo('dashboard');
    assert.equal(await page.locator('#social-ranking-body tr', { hasText: attack }).count(), 1);
    assert.equal(await page.locator('#view-history img, #view-dashboard img, #backup-status img').count(), 0);
    assert.equal(await page.evaluate(() => window.__xssBackup), undefined);

    // Ursprünglichen Stand wiederherstellen.
    await goTo('history');
    await chooseBackupFile(file(original));
    await page.waitForFunction(([key, name]) => !localStorage.getItem(key).includes(name), [STORAGE_KEY, 'onerror']);
    assert.deepEqual(await savedState(), original);
    await page.locator('#view-history .tab-item', { hasText: 'Heute' }).click();
});

test('Tag zurückholen: Rückgängig am leeren Tag öffnet den Vortag wieder', async () => {
    await goTo('tag');
    dialogs.length = 0;
    await page.click('#undo-btn');
    await expectText('#day-label', 'Tag 1');
    assert.match(dialogs[0], /Tag 1 wieder aus dem Archiv holen/);
    await expectText('#total-amount', '5,50 €');
});

test('Sicherheit: HTML in einem gescannten Spitznamen wird als Text angezeigt, nicht ausgeführt', async () => {
    await goTo('dashboard');
    const attack = '<img src=x onerror="window.__xss = true">';
    assert.equal(await page.evaluate((name) => processScannedCompanion(JSON.stringify([name, 240, 1, 0])), attack), true);
    await page.waitForFunction(() => document.querySelectorAll('#social-ranking-body tr').length === 5);
    assert.equal(await page.locator('#social-ranking-body tr', { hasText: attack }).count(), 1);
    assert.equal(await page.locator('#social-ranking-body img').count(), 0);
    assert.equal(await page.evaluate(() => window.__xss), undefined);
    await goTo('tag');
});

test('Beschädigte gespeicherte Daten: ungültige Werte fallen auf Standardwerte, die App startet und zeigt die Tabelle', async () => {
    const errorsBefore = pageErrors.length;
    const brokenPage = await openApp({
        profile: { name: 'Kaputt', nickname: 'Kai', duration: -3, packagePrice: 'abc' },
        archive: [null, 'kaputt'],
        currentDay: { day: 1, drinks: [{ id: 'G0001', name: 'APPLE CRUMBLE', price: 5.5, isAI: true }] },
        companions: [
            null,
            'x',
            { nickname: '   ' },
            { nickname: 'Anna', limit: 240, spent: 200, extra: 0 },
            { nickname: 'Ben', limit: 240, spent: 240, extra: 0 },
            { nickname: 'Cleo', limit: 240, spent: 'abc', extra: 0 },
        ],
    });
    // Reisetage -3 und Preis 'abc' sind ungültig: Standard 9 Tage / 240 € ergibt 26,67 € Tagesziel.
    await expectText('#day-label', 'Tag 1', brokenPage);
    await expectText('#limit-info', 'Limit verbleibend: 21,17 €', brokenPage);

    await brokenPage.click('.nav-item[data-screen="dashboard"]');
    await brokenPage.waitForSelector('#social-table-wrapper:not(.hidden)');
    const rows = await brokenPage.locator('#social-ranking-body tr').evaluateAll((trs) =>
        trs.map((tr) => [tr.querySelector('td').textContent.trim(), tr.querySelector('td:last-child').className])
    );
    // Farbklassen: ab 100 % sicher, ab 75 % Warnung, darunter Fehler (gleiche Schwellen wie der Ring).
    assert.deepEqual(rows.map(([name]) => name), ['Ben', 'Anna', 'Kai (Du)', 'Cleo']);
    assert.deepEqual(rows.map(([, cls]) => cls.split(' ').pop()), ['text-primary', 'text-warning', 'text-error', 'text-error']);

    const stored = await brokenPage.evaluate((key) => JSON.parse(localStorage.getItem(key)), STORAGE_KEY);
    assert.deepEqual([stored.profile.duration, stored.profile.packagePrice], [9, 240]);
    assert.deepEqual(stored.companions.map((companion) => companion.nickname), ['Anna', 'Ben', 'Cleo']);
    assert.equal(stored.archive.length, 0);
    assert.equal(pageErrors.length, errorsBefore, pageErrors.slice(errorsBefore).join('\n'));
    await brokenPage.context().close();
});

test('Getränk buchen: Texte werden schon beim Speichern getrimmt, leere Felder fallen auf Standardwerte', async () => {
    const trimPage = await openApp();
    const result = await trimPage.evaluate((key) => {
        addDrink({ id: ' X1 ', name: '  Cola  ', category: ' Softdrinks ', price: 2, isAI: true });
        addDrink({ id: '   ', name: 'Wasser', category: '   ', price: 1, isAI: true });
        addDrink({ id: 'X3', name: '   ', price: 1, isAI: true });
        return { drinks: state.currentDay.drinks.map(({ id, name, category }) => [id, name, category]), stored: JSON.parse(localStorage.getItem(key)).currentDay.drinks.map((drink) => drink.name) };
    }, STORAGE_KEY);
    // Ein Name nur aus Leerzeichen wird nicht gebucht.
    assert.deepEqual(result.drinks, [
        ['X1', 'Cola', 'Softdrinks'],
        ['custom', 'Wasser', 'Sonstiges'],
    ]);
    assert.deepEqual(result.stored, ['Cola', 'Wasser']);
    await trimPage.context().close();
});

test('Suchleiste steht im Tag-Reiter vor den Favoriten', async () => {
    const searchFirst = await page.evaluate(() => {
        const search = document.querySelector('#view-tag .search-section');
        const favorites = document.querySelector('#view-tag .favorites-section');
        return Boolean(search.compareDocumentPosition(favorites) & Node.DOCUMENT_POSITION_FOLLOWING);
    });
    assert.ok(searchFirst);
});

test('Scanner-Fenster: Stopp-Button bleibt im Modal sichtbar, auch bei hohem Kamerabild', async () => {
    await page.evaluate(() => {
        switchScreen('history');
        openSyncModal();
        switchSyncTab('scan');
        // Hohes Hochformat-Bild, wie es manche Handykameras liefern.
        const tall = document.createElement('div');
        tall.id = 'test-tall-video';
        tall.style.height = '900px';
        document.getElementById('qr-reader').appendChild(tall);
    });
    const box = await page.evaluate(() => {
        const modal = document.querySelector('.modal-content').getBoundingClientRect();
        const btn = document.getElementById('toggle-scan-btn').getBoundingClientRect();
        return { modalBottom: modal.bottom, btnBottom: btn.bottom, btnTop: btn.top, viewport: window.innerHeight };
    });
    assert.ok(box.modalBottom <= box.viewport, 'Modal passt in den Bildschirm');
    assert.ok(box.btnTop >= 0 && box.btnBottom <= box.modalBottom + 1, 'Button liegt im sichtbaren Teil des Modals');
    await page.evaluate(() => {
        document.getElementById('test-tall-video').remove();
        closeSyncModal();
        switchScreen('tag');
    });
});

test('Ringe laufen über 100 % hinaus: ein Bogen mit absolutem Winkel und ungedeckelter Prozentwert', async () => {
    // Paket 20 €, 1 Tag: Tagesziel 20 €. Prüft den Betrag der Buchung gegen beide Ringe.
    const openRings = (price) =>
        openApp({
            profile: { name: 'Ring', nickname: 'Ring', duration: 1, packagePrice: 20 },
            archive: [],
            currentDay: { day: 1, total: 0, drinks: [{ id: 'G0001', name: 'APPLE CRUMBLE', price, isAI: true }] },
            companions: [],
        });
    const ringInfo = (target, id) =>
        target.locator(id).evaluate((el) => ({
            angle: el.dataset.angle,
            a: parseFloat(el.style.getPropertyValue('--a')),
            idle: el.classList.contains('ring-idle'),
            visibility: getComputedStyle(el).visibility,
            cap: getComputedStyle(el.querySelector('.ring-cap-head')).visibility,
        }));
    // Endzustand abwarten: Der Tween dauert 1 s.
    const settle = (target) => target.waitForTimeout(1300);

    // Kein Ring-Schichten-Aufbau mehr: ein Bogen je Ring, kein zweiter Ring.
    const single = await openRings(20);
    assert.equal(await single.locator('.ring-arc').count(), 2);
    assert.equal(await single.locator('#progress-ring-2, #overall-progress-ring-2, .ring-layer, .ring-head').count(), 0);
    await single.context().close();

    // 0 %: Bogen und Kappen unsichtbar.
    const idle = await openRings(0);
    let info = await ringInfo(idle, '#progress-ring');
    assert.equal(info.angle, '0');
    assert.ok(info.idle);
    assert.equal(info.visibility, 'hidden');
    assert.equal(info.cap, 'hidden');
    await idle.click('.nav-item[data-screen="dashboard"]');
    await idle.waitForSelector('#view-dashboard:not(.hidden)');
    info = await ringInfo(idle, '#overall-progress-ring');
    assert.equal(info.angle, '0');
    assert.ok(info.idle);
    assert.equal(info.visibility, 'hidden');
    await idle.context().close();

    // Je Betrag: [Preis, Badge, Winkel]. 100 % = 360°, 150 % = 540°, 230 % = 828°.
    for (const [price, badge, angle] of [[20, '100% erreicht', 360], [30, '150% erreicht', 540], [46, '230% erreicht', 828]]) {
        const target = await openRings(price);
        await settle(target);
        info = await ringInfo(target, '#progress-ring');
        assert.equal(info.angle, String(angle), `Tag bei ${badge}`);
        assert.ok(Math.abs(info.a - angle) < 0.01, `Tag, --a ${info.a} bei ${badge}`);
        assert.ok(!info.idle);
        assert.equal(info.visibility, 'visible');
        assert.equal(info.cap, 'visible');
        assert.ok(!(await target.locator('#view-tag .ring-info').textContent()).includes('%'));
        await target.click('.nav-item[data-screen="dashboard"]');
        await target.waitForSelector('#view-dashboard:not(.hidden)');
        await expectText('#status-badge', badge, target);
        assert.equal(await target.locator('#status-badge').getAttribute('class'), price >= 20 ? 'badge-blue' : 'badge-amber');
        await settle(target);
        info = await ringInfo(target, '#overall-progress-ring');
        assert.equal(info.angle, String(angle), `Paket bei ${badge}`);
        assert.ok(Math.abs(info.a - angle) < 0.01, `Paket, --a ${info.a} bei ${badge}`);
        assert.equal(info.visibility, 'visible');
        await target.context().close();
    }
});

test('Ringe füllen sich animiert von 0; bei reduzierter Bewegung sofort', async () => {
    const saved = {
        profile: { name: 'Ring', nickname: 'Ring', duration: 1, packagePrice: 20 },
        archive: [],
        currentDay: { day: 1, total: 0, drinks: [{ id: 'G0001', name: 'APPLE CRUMBLE', price: 30, isAI: true }] },
        companions: [],
    };
    const angleNow = (target) => target.locator('#overall-progress-ring').evaluate((el) => parseFloat(el.style.getPropertyValue('--a')));

    const animated = await openApp(saved);
    await animated.click('.nav-item[data-screen="dashboard"]');
    await animated.waitForTimeout(300);
    const mid = await angleNow(animated);
    assert.ok(mid > 0 && mid < 540, `Zwischenwert ${mid}`);
    await animated.waitForTimeout(1200);
    assert.ok(Math.abs((await angleNow(animated)) - 540) < 0.01);
    await animated.context().close();

    const still = await openApp(saved);
    await still.emulateMedia({ reducedMotion: 'reduce' });
    await still.click('.nav-item[data-screen="dashboard"]');
    await still.waitForSelector('#view-dashboard:not(.hidden)');
    assert.ok(Math.abs((await angleNow(still)) - 540) < 0.01);
    await still.context().close();
});

test('Abreisetag: wird mit Tag 1 verrechnet und übersteht ein Neuladen', async () => {
    const trip = await openApp({
        profile: { name: 'Reise', nickname: 'Reise', duration: 2, packagePrice: 20 },
        archive: [],
        currentDay: { day: 1, drinks: [] },
        companions: [],
    });
    await trip.emulateMedia({ reducedMotion: 'reduce' });
    const dialogLog = [];
    trip.on('dialog', (dialog) => dialogLog.push(dialog.message()));
    const angle = () => trip.locator('#progress-ring').getAttribute('data-angle');
    const book = async (name) => {
        await trip.fill('#drink-search', name);
        await trip.locator('#category-list .drink-card:not(.hidden)', { hasText: name }).first().click();
        await trip.click('#clear-search');
    };

    // Tag 1: APPLE CRUMBLE (5,50 €), Ziel 10 €.
    await book('APPLE CRUMBLE');
    await expectText('#total-amount', '5,50 €', trip);
    await expectText('#next-day-label', 'Nächster Tag', trip);
    await trip.click('#next-day-btn');
    await expectText('#day-label', 'Tag 2', trip);

    // Letzter Reisetag: der Button führt zum Abreisetag.
    await expectText('#next-day-label', 'Abreisetag starten', trip);
    await trip.click('#next-day-btn');
    assert.match(dialogLog.at(-1), /Abreisetag starten\?\nEr wird mit Tag 1 verrechnet/);
    await expectText('#day-label', 'Abreise', trip);
    await expectText('#total-amount', '0,00 €', trip);
    assert.equal(await angle(), String(198), 'Ring zeigt Tag 1 (5,50 von 10 = 55 %)');
    await expectText('#limit-info', 'Limit verbleibend: 4,50 €Mit Tag 1 verrechnet: 5,50 € von 10,00 €', trip);
    assert.equal(await trip.locator('#next-day-btn').isDisabled(), true);

    // Eine Buchung am Abreisetag erhöht Ring und Verrechnung; der Betrag "heute" bleibt der echte.
    await book('APPLE CRUMBLE');
    await expectText('#total-amount', '5,50 €', trip);
    assert.equal(await angle(), '396', '11 von 10 = 110 %');
    await expectText('#limit-info', 'Limit verbleibend: 0,00 €Mit Tag 1 verrechnet: 11,00 € von 10,00 €', trip);

    // Die Gesamtbilanz rechnet weiter mit dem Paketpreis und zählt jede Buchung einmal.
    await trip.click('.nav-item[data-screen="dashboard"]');
    await trip.waitForSelector('#view-dashboard:not(.hidden)');
    await expectText('#grand-total-display', '11,00 €', trip);
    await expectText('#stats-remaining', '9,00 €', trip);

    // Historie: eigener Eintrag mit Hinweis.
    await trip.click('.nav-item[data-screen="history"]');
    await trip.waitForSelector('#view-history:not(.hidden)');
    await trip.click('#view-history .tab-item:has-text("Alle")');
    const groups = await trip.locator('#history-groups-container .history-group-label').allTextContents();
    assert.ok(groups.includes('Abreisetag (verrechnet mit Tag 1)'), groups.join('|'));
    assert.ok(groups.includes('Tag 1'), groups.join('|'));
    // Das Budget in der Tageszusammenfassung rechnet wie der Ring mit Tag 1 (5,50 + 5,50), die Anzahl nur heute.
    await expectText('#summary-budget-total', '11,00 €', trip);
    await expectText('#summary-count', '1', trip);

    // Neu laden: Abreisetag und Verrechnung bleiben erhalten.
    await trip.reload({ waitUntil: 'domcontentloaded' });
    await trip.waitForSelector('#category-list .drink-card', { state: 'attached' });
    await trip.click('.nav-item[data-screen="tag"]');
    await expectText('#day-label', 'Abreise', trip);
    await expectText('#limit-info', 'Limit verbleibend: 0,00 €Mit Tag 1 verrechnet: 11,00 € von 10,00 €', trip);
    assert.equal(await angle(), '396');
    assert.equal(await trip.locator('#next-day-btn').isDisabled(), true);
    const saved = await trip.evaluate((key) => JSON.parse(localStorage.getItem(key)), STORAGE_KEY);
    assert.equal(saved.currentDay.isDeparture, true);

    // Rückgängig: erst die Buchung, dann der Abreisetag zurück zu Tag 2 (ohne Feld).
    await trip.click('#undo-btn');
    await expectText('#total-amount', '0,00 €', trip);
    await trip.click('#undo-btn');
    assert.match(dialogLog.at(-1), /Tag 2 wieder aus dem Archiv/);
    await expectText('#day-label', 'Tag 2', trip);
    await expectText('#next-day-label', 'Abreisetag starten', trip);
    await trip.context().close();
});

// Wartet, bis der Service Worker die Seite übernommen hat.
const waitForServiceWorker = (target) => target.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: 15000 });

test('Offline: App startet ohne Netz mit Getränken, Schriften, Icons und QR-Code', async () => {
    const offlinePage = await openApp();
    await waitForServiceWorker(offlinePage);
    offline = true;
    await offlinePage.reload({ waitUntil: 'domcontentloaded' });
    await offlinePage.waitForSelector('#category-list .drink-card', { state: 'attached' });

    assert.equal(await offlinePage.locator('#category-list .drink-card').count(), DRINK_COUNT);
    await expectText('#limit-info', 'Limit verbleibend: 26,67 €', offlinePage);

    const fonts = await offlinePage.evaluate(async () => {
        await document.fonts.ready;
        const loaded = [...document.fonts].filter((font) => font.status === 'loaded').map((font) => font.family.replace(/["']/g, ''));
        return [...new Set(loaded)].sort();
    });
    assert.deepEqual(fonts, ['Inter', 'Material Symbols Outlined', 'Plus Jakarta Sans']);

    // Ein Icon ist ein einzelnes Zeichen der Icon-Schrift; ohne Schrift stünde dort breiter Klartext.
    const iconWidth = await offlinePage.locator('.nav-item .material-symbols-outlined').first().evaluate((el) => el.getBoundingClientRect().width);
    assert.ok(iconWidth > 0 && iconWidth <= 32, `Icon-Breite ${iconWidth}`);

    assert.deepEqual(await offlinePage.evaluate(() => [typeof qrcode, typeof Html5Qrcode]), ['function', 'function']);

    // Eigenen QR-Code erzeugen und mit dem Scanner der App wieder einlesen (ohne Kamera).
    await offlinePage.evaluate(() => {
        state.profile.nickname = 'Jürgen Müßig';
    });
    await offlinePage.click('.nav-item[data-screen="dashboard"]');
    await offlinePage.click('#open-sync-btn');
    await offlinePage.waitForFunction(() => document.getElementById('my-qr-code').width >= 250);
    const [decoded, payload] = await offlinePage.evaluate(async () => {
        const canvas = document.getElementById('my-qr-code');
        const blob = await new Promise((resolve) => canvas.toBlob(resolve));
        const scanner = new Html5Qrcode('qr-reader');
        return [await scanner.scanFile(new File([blob], 'qr.png', { type: 'image/png' }), false), getSocialPayload()];
    });
    assert.equal(decoded, payload);
    assert.deepEqual(JSON.parse(decoded), ['Jürgen Müßig', 240, 0, 0]);

    await offlinePage.context().close();
});

test('Update: eine neue Version wird automatisch geladen und ersetzt die alte', async () => {
    const updatePage = await openApp();
    await waitForServiceWorker(updatePage);
    const oldCaches = await updatePage.evaluate(() => caches.keys());
    assert.equal(oldCaches.length, 1);
    assert.equal(await updatePage.evaluate(() => window.__neueVersion), undefined);

    // Neue Version bereitstellen: geänderte Datei plus neuer Fingerabdruck in sw.js.
    overrides.set('/calc.js', `${fs.readFileSync(path.join(ROOT, 'calc.js'), 'utf8')}\nglobalThis.__neueVersion = true;\n`);
    overrides.set('/sw.js', fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8').replace(/const VERSION = '[^']*';/, "const VERSION = 'e2e-neu';"));
    try {
        // Beim nächsten Öffnen prüft der Browser sw.js; die Seite lädt sich danach selbst neu.
        await updatePage.reload({ waitUntil: 'domcontentloaded' });
        await updatePage.waitForFunction(() => window.__neueVersion === true, null, { timeout: 20000 });
        await updatePage.waitForFunction(async () => (await caches.keys()).join() === 'drink-tracker-e2e-neu', null, { timeout: 10000 });
        await expectText('#day-label', 'Tag 1', updatePage);
    } finally {
        overrides.clear();
        await updatePage.context().close();
    }
});

test('Fehlerhafte Getränke-CSV: wird verweigert, die Konsole nennt Zeile und Preis', async () => {
    overrides.set(
        '/data/getraenke.csv',
        'ID;Name;Typ;Preis NEU;Alkoholfrei;AI;F\nG0001;COLA;Soft;2,5;;;\nG0002;JACHT;Luxus;100000,01;;;\nG0003;FANTA;Soft;-1;;;\n'
    );
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    try {
        const badPage = await context.newPage();
        const consoleErrors = [];
        const badErrors = [];
        const badDialogs = [];
        badPage.on('console', (message) => message.type() === 'error' && consoleErrors.push(message.text()));
        badPage.on('pageerror', (error) => badErrors.push(String(error)));
        badPage.on('dialog', (dialog) => {
            badDialogs.push(dialog.message());
            dialog.accept();
        });
        await badPage.goto(baseUrl, { waitUntil: 'domcontentloaded' });
        for (let i = 0; i < 50 && badDialogs.length === 0; i++) await badPage.waitForTimeout(100);

        assert.equal(badDialogs.length, 1);
        assert.match(badDialogs[0], /Getränkeliste.*getraenke\.csv.*fehlerhaft.*Konsole/s);
        assert.equal(consoleErrors.length, 1);
        assert.match(consoleErrors[0], /2 Fehler/);
        assert.match(consoleErrors[0], /Zeile 3 \(G0002, "JACHT"\).*100000,01.*Höchstpreis.*100\.000/s);
        assert.match(consoleErrors[0], /Zeile 4 \(G0003, "FANTA"\).*"-1"/s);
        assert.equal(await badPage.locator('#category-list .drink-card').count(), 0, 'keine Getränke aus einer abgelehnten CSV');
        assert.deepEqual(badErrors, []);
    } finally {
        overrides.delete('/data/getraenke.csv');
        await context.close();
    }
});

test('Keine Skriptfehler und keine Anfragen an fremde Server während des gesamten Ablaufs', () => {
    assert.deepEqual(pageErrors, []);
    assert.deepEqual(externalRequests, []);
});
