const test = require('node:test');
const assert = require('node:assert/strict');
const calc = require('../calc.js');

const NOW = '2027-01-14T09:30:00.000Z';

const drink = (price, flags = {}) => ({
    id: 'G0001',
    name: 'Test',
    category: 'Test',
    price,
    isNonAlcoholic: false,
    isAI: true,
    isF: false,
    timestamp: '2027-01-12T18:00:00.000Z',
    ...flags,
});

const sampleState = () => ({
    profile: { name: 'Mirco', nickname: 'Miro', duration: 9, packagePrice: 240 },
    archive: [
        { day: 1, date: '2027-01-12T08:00:00.000Z', drinks: [drink(5.5), drink(4.9, { id: 'G0013', isAI: false })], total: 5.5, totalExtra: 4.9 },
    ],
    currentDay: { day: 2, date: '2027-01-13T08:00:00.000Z', drinks: [drink(3)], total: 3, totalExtra: 0 },
    companions: [{ nickname: 'Anna', limit: 240, spent: 12.5, extra: 0, lastUpdate: '2027-01-13T10:00:00.000Z' }],
});

const fileText = (overrides = {}) => JSON.stringify({ ...calc.createBackup(sampleState(), NOW), ...overrides });

test('Sicherung: enthält Kennung, Formatversion, Zeitpunkt und den vollständigen Zustand', () => {
    const backup = calc.createBackup(sampleState(), NOW);
    assert.equal(backup.format, 'drink-tracker-backup');
    assert.equal(backup.version, 1);
    assert.equal(backup.createdAt, NOW);
    assert.deepEqual(backup.data, sampleState());
});

test('Sicherung: Export und Import ergeben wieder denselben Zustand', () => {
    const result = calc.parseBackup(JSON.stringify(calc.createBackup(sampleState(), NOW)), NOW);
    assert.equal(result.ok, true);
    assert.deepEqual(result.state, sampleState());
    assert.equal(result.createdAt, NOW);
    assert.deepEqual(result.summary, { days: 2, drinks: 3 });
});

test('Sicherung: Hilfsfelder der Anzeige und der Ausgangszustand bleiben unberührt', () => {
    const state = sampleState();
    state.archive[0].drinks[0]._dayLabel = 'Tag 1';
    const before = JSON.stringify(state);
    const backup = calc.createBackup(state, NOW);
    assert.equal('_dayLabel' in backup.data.archive[0].drinks[0], false);
    assert.equal(JSON.stringify(state), before);
    assert.notEqual(backup.data.archive, state.archive);
});

test('Sicherung: Dateiname trägt lokales Datum und Uhrzeit', () => {
    assert.equal(calc.backupFileName(new Date(2027, 0, 4, 9, 5)), 'drink-tracker-sicherung-2027-01-04-0905.json');
    assert.equal(calc.backupFileName(new Date(2026, 11, 31, 23, 59)), 'drink-tracker-sicherung-2026-12-31-2359.json');
});

test('Sicherung: Kennzahlen zählen Reisetage und Getränke', () => {
    assert.deepEqual(calc.backupSummary(sampleState()), { days: 2, drinks: 3 });
    assert.deepEqual(calc.backupSummary({ archive: [], currentDay: { day: 1, drinks: [] } }), { days: 1, drinks: 0 });
    assert.deepEqual(calc.backupSummary(null), { days: 0, drinks: 0 });
});

test('Import: fremde und beschädigte Dateien werden mit Meldung abgelehnt, ohne Fehler zu werfen', () => {
    const rejected = [
        ['', /kein gültiges JSON/],
        ['kein json', /kein gültiges JSON/],
        [undefined, /kein gültiges JSON/],
        ['null', /keine Sicherung des Drink Trackers/],
        ['[1,2,3]', /keine Sicherung des Drink Trackers/],
        [JSON.stringify(sampleState()), /keine Sicherung des Drink Trackers/],
        [fileText({ format: 'etwas-anderes' }), /keine Sicherung des Drink Trackers/],
        [fileText({ version: undefined }), /Formatversion/],
        [fileText({ version: '1' }), /Formatversion/],
        [fileText({ version: 0 }), /Formatversion/],
        [fileText({ version: 2 }), /neueren App-Version/],
        [fileText({ data: null }), /unvollständig/],
        [fileText({ data: [] }), /unvollständig/],
        [fileText({ data: { ...sampleState(), profile: undefined } }), /unvollständig/],
        [fileText({ data: { ...sampleState(), currentDay: null } }), /unvollständig/],
        [fileText({ data: { ...sampleState(), archive: 'x' } }), /unvollständig/],
    ];
    rejected.forEach(([text, expected]) => {
        const result = calc.parseBackup(text, NOW);
        assert.equal(result.ok, false, String(text).slice(0, 40));
        assert.match(result.error, expected);
        assert.equal(result.state, undefined);
    });
});

test('Import: Datei mit BOM wird gelesen', () => {
    assert.equal(calc.parseBackup(`﻿${fileText()}`, NOW).ok, true);
});

test('Import: Summen werden aus den Getränken neu berechnet, nicht aus der Datei übernommen', () => {
    const data = sampleState();
    data.archive[0].total = 999;
    data.archive[0].totalExtra = 999;
    data.currentDay.total = -5;
    const { state } = calc.parseBackup(fileText({ data }), NOW);
    assert.deepEqual([state.archive[0].total, state.archive[0].totalExtra], [5.5, 4.9]);
    assert.deepEqual([state.currentDay.total, state.currentDay.totalExtra], [3, 0]);
});

test('Import: ungültige Reisetage und Paketpreise fallen auf die Standardwerte zurück (nie durch 0 teilen)', () => {
    const profiles = [
        [{ duration: 0, packagePrice: 0 }, 9, 240],
        [{ duration: -3, packagePrice: -1 }, 9, 240],
        [{ duration: 2.5, packagePrice: 'abc' }, 9, 240],
        [{ duration: '7', packagePrice: '199' }, 7, 199],
        // Paketpreis mit Cent ist gültig, eine dritte Nachkommastelle und Werte über den Obergrenzen (365 Tage, 100.000 €) nicht.
        [{ duration: 9, packagePrice: 199.9 }, 9, 199.9],
        [{ duration: 9, packagePrice: '239.49' }, 9, 239.49],
        [{ duration: 9, packagePrice: 239.499 }, 9, 240],
        [{ duration: 365, packagePrice: 100000 }, 365, 100000],
        [{ duration: 366, packagePrice: 100001 }, 9, 240],
        [{ duration: 1e9, packagePrice: 1e300 }, 9, 240],
        [{ duration: '0x10', packagePrice: '0x10' }, 9, 240],
        [{ duration: '1e1', packagePrice: '1e3' }, 9, 240],
        [{}, 9, 240],
    ];
    profiles.forEach(([profile, duration, packagePrice]) => {
        const { state } = calc.parseBackup(fileText({ data: { ...sampleState(), profile } }), NOW);
        assert.deepEqual([state.profile.duration, state.profile.packagePrice], [duration, packagePrice]);
        assert.ok(calc.dailyGoal(state.profile.packagePrice, state.profile.duration) > 0);
    });
    assert.deepEqual(calc.normalizeProfile(null), { name: 'Gast', nickname: 'Gaston', duration: 9, packagePrice: 240 });
});

test('Import: Sicherungen mit fehlenden Feldern bleiben ladbar', () => {
    const data = {
        profile: { name: 'Alt' },
        archive: [{ drinks: [{ id: 'G0001', name: 'APPLE CRUMBLE', price: 5.5, isAI: true }] }, null, 'kaputt'],
        currentDay: { drinks: [{ id: 'G0013', price: '4.9' }, null] },
    };
    const { ok, state } = calc.parseBackup(fileText({ data }), NOW);
    assert.equal(ok, true);
    assert.equal(state.archive.length, 1);
    assert.equal(state.archive[0].day, 1);
    assert.equal(state.archive[0].drinks[0].id, 'G0001');
    assert.equal(state.currentDay.day, 2);
    assert.deepEqual(state.currentDay.drinks.map((d) => [d.id, d.name, d.price, d.timestamp]), [['G0013', 'Unbekanntes Getränk', 4.9, NOW]]);
    assert.equal(state.currentDay.totalExtra, 4.9);
    assert.deepEqual(state.companions, []);
    assert.equal(state.profile.nickname, 'Gaston');
});

test('Import: Mitreisende werden bereinigt, Text bleibt Text', () => {
    const attack = '<img src=x onerror="alert(1)">';
    const companions = [
        { nickname: attack, limit: '240', spent: 'x', extra: null, lastUpdate: 5, fremd: true },
        { nickname: '', limit: 1 },
        null,
        'Anna',
        [1, 2],
    ];
    const { state } = calc.parseBackup(fileText({ data: { ...sampleState(), companions } }), NOW);
    assert.deepEqual(state.companions, [{ nickname: attack, limit: 240, spent: 0, extra: 0, lastUpdate: NOW }]);
    assert.equal(calc.escapeHtml(state.companions[0].nickname).includes('<'), false);
});

test('Import: Felder mit falschem Typ werden ersetzt, damit die Anzeige nie daran scheitert', () => {
    const broken = { id: { a: 1 }, name: ['x'], category: 5, price: {}, timestamp: 12345, isAI: 'ja' };
    const data = { ...sampleState(), currentDay: { day: '2', date: { jahr: 2027 }, drinks: [broken, { id: 7, category: {}, name: true }] } };
    const { ok, state } = calc.parseBackup(fileText({ data }), NOW);
    assert.equal(ok, true);
    assert.equal(state.currentDay.date, NOW);
    assert.deepEqual(state.currentDay.drinks, [
        { id: 'unknown', name: 'Unbekanntes Getränk', category: 'Sonstiges', price: 0, isNonAlcoholic: false, isAI: false, isF: false, timestamp: NOW },
        { id: '7', name: 'Unbekanntes Getränk', category: 'Sonstiges', price: 0, isNonAlcoholic: false, isAI: false, isF: false, timestamp: NOW },
    ]);
    state.currentDay.drinks.forEach((entry) => Object.values(entry).forEach((value) => assert.notEqual(typeof value, 'object')));
});

test('Import: fehlender oder ungültiger Zeitpunkt der Sicherung wird als unbekannt geführt', () => {
    assert.equal(calc.parseBackup(fileText({ createdAt: 5 }), NOW).createdAt, null);
    assert.equal(calc.parseBackup(fileText({ createdAt: undefined }), NOW).createdAt, null);
});

test('Sicherung: unvollständiger Zustand ergibt trotzdem eine vollständige, ladbare Sicherung', () => {
    [null, 'x', {}, { archive: 'x', companions: 'y' }].forEach((raw) => {
        const backup = calc.createBackup(raw, NOW);
        assert.deepEqual(backup.data, {
            profile: { name: 'Gast', nickname: 'Gaston', duration: 9, packagePrice: 240 },
            currentDay: { day: 1, date: NOW, drinks: [], total: 0, totalExtra: 0 },
            archive: [],
            companions: [],
        });
        assert.equal(calc.parseBackup(JSON.stringify(backup), NOW).ok, true);
    });
    assert.deepEqual(calc.backupSummary({}), { days: 0, drinks: 0 });
    assert.deepEqual(calc.backupSummary({ currentDay: { drinks: [drink(1)] } }), { days: 1, drinks: 1 });
    assert.match(calc.backupFileName(), /^drink-tracker-sicherung-\d{4}-\d{2}-\d{2}-\d{4}\.json$/);
});

test('Import: Mitreisende ohne erkennbaren Namen (nur Leerzeichen) entfallen', () => {
    const companions = [{ nickname: '   ', limit: 1 }, { nickname: 42, limit: 1 }];
    const { state } = calc.parseBackup(fileText({ data: { ...sampleState(), companions } }), NOW);
    assert.deepEqual(state.companions.map((c) => c.nickname), ['42']);
});

test('Import: unbekannte Zusatzfelder werden nicht übernommen', () => {
    const data = { ...sampleState(), fremd: { a: 1 }, __proto__: { polluted: true } };
    const { state } = calc.parseBackup(fileText({ data, zusatz: 'x' }), NOW);
    assert.deepEqual(Object.keys(state).sort(), ['archive', 'companions', 'currentDay', 'profile']);
    assert.equal({}.polluted, undefined);
});

test('Sicherung: der Abreisetag (isDeparture) übersteht Export und Import', () => {
    const state = sampleState();
    state.currentDay = { day: 3, isDeparture: true, date: '2027-01-14T08:00:00.000Z', drinks: [drink(2)], total: 2, totalExtra: 0 };
    const result = calc.parseBackup(JSON.stringify(calc.createBackup(state, NOW)), NOW);
    assert.equal(result.ok, true);
    assert.equal(result.state.currentDay.isDeparture, true);
    assert.equal('isDeparture' in result.state.archive[0], false);
    assert.equal(calc.BACKUP_VERSION, 1);
});

// Der gespeicherte Zustand im Browser (localStorage) kann beschädigt sein. `loadState`
// verlässt sich auf normalizeState; diese Fälle halten den Vertrag fest.
test('Beschädigte Speicherdaten: ungültiges Profil fällt auf Standardwerte zurück, Mitreisende bleiben nutzbar', () => {
    const stored = {
        profile: { name: 'Alt', nickname: '', duration: -3, packagePrice: 'abc' },
        archive: [null, 'kaputt', { day: 1, drinks: [{ id: 'G0001', name: 'APPLE CRUMBLE', price: 5.5, isAI: true }] }],
        currentDay: { drinks: [{ id: 'G0013', price: '4.9' }] },
        companions: [null, 'x', 7, {}, { nickname: '  ' }, { nickname: 'Anna', limit: 'abc', spent: '12.5', extra: null }],
    };
    const state = calc.normalizeState(stored, undefined, NOW);
    assert.deepEqual(state.profile, { name: 'Alt', nickname: 'Gaston', duration: 9, packagePrice: 240 });
    assert.deepEqual(state.companions, [{ nickname: 'Anna', limit: 0, spent: 12.5, extra: 0, lastUpdate: NOW }]);
    assert.equal(state.archive.length, 1);
    assert.equal(state.archive[0].drinks[0].id, 'G0001');
    assert.equal(state.currentDay.day, 2);
    assert.equal(state.currentDay.drinks[0].id, 'G0013');
    state.companions.forEach((companion) => assert.ok(Number.isFinite(companion.spent) && Number.isFinite(companion.limit)));

    [-3, 0, 2.5, NaN, 'abc', null].forEach((duration) => {
        assert.equal(calc.normalizeState({ profile: { duration } }, undefined, NOW).profile.duration, 9, String(duration));
    });
});

test('Beschädigte Speicherdaten: Zustand, der kein Objekt ist, ergibt einen leeren, ladbaren Zustand', () => {
    for (const stored of [null, undefined, 'text', 42, [], { companions: 'x', archive: 'y', currentDay: 'z' }]) {
        const state = calc.normalizeState(stored, undefined, NOW);
        assert.deepEqual(state.companions, [], String(stored));
        assert.deepEqual(state.archive, [], String(stored));
        assert.equal(state.currentDay.day, 1, String(stored));
        assert.equal(state.profile.duration, 9, String(stored));
    }
});

test('Tageszahlen: nur ganze Zahlen von 1 bis 366 bleiben, sonst gilt die Reihenfolge im Archiv', () => {
    const days = [1.5, -3, 0, 367, 1e308, 'abc', null].map((day) => ({ day, drinks: [] }));
    const state = calc.normalizeState({ archive: days, currentDay: { day: -3, drinks: [] } }, undefined, NOW);
    assert.deepEqual(state.archive.map((day) => day.day), [1, 2, 3, 4, 5, 6, 7]);
    assert.equal(state.currentDay.day, 8);
    assert.equal(calc.normalizeDay({ day: 366 }, 1, undefined, NOW).day, 366);
    // normalizeDay prüft den Bereich selbst (app.js ruft es auch einzeln auf): ungültig heißt Ersatzzahl.
    [1.5, -3, 0, 367, 1e308, Infinity, NaN, 'abc', null, undefined, {}, true, false, [2], ['2'], '1e1', '0x2'].forEach((value) => {
        assert.equal(calc.normalizeDay({ day: value }, 4, undefined, NOW).day, 4, String(value));
    });
    assert.equal(calc.normalizeDay({ day: '2' }, 4, undefined, NOW).day, 2);
});

test('Tageszahlen: Archiv und aktueller Tag werden fortlaufend ab 1 nummeriert, auch bei falschen Zahlen', () => {
    const day = (number, isDeparture) => ({ day: number, drinks: [], ...(isDeparture ? { isDeparture: true } : {}) });
    // Der erste Archiv-Tag trägt 2 statt 1, der aktuelle Tag 9 statt 3: beides gültige Zahlen, aber falsch.
    const state = calc.normalizeState({ archive: [day(2), day(2)], currentDay: day(9, true) }, undefined, NOW);
    assert.deepEqual(state.archive.map((entry) => entry.day), [1, 2]);
    assert.equal(state.currentDay.day, 3);
    assert.equal(state.currentDay.isDeparture, true);
    // Damit findet goalTotal am Abreisetag Tag 1 wieder.
    const withDrinks = calc.normalizeState({ archive: [{ day: 2, drinks: [drink(10)] }], currentDay: day(7, true) }, undefined, NOW);
    assert.equal(calc.goalTotal(withDrinks.archive, withDrinks.currentDay), 10);
});

test('Mitreisende: Spitznamen werden beim Laden getrimmt, damit neue Scans denselben Eintrag treffen', () => {
    const state = calc.normalizeState({ companions: [{ nickname: '  Anna ', limit: 240, spent: 1, extra: 0 }] }, undefined, NOW);
    assert.deepEqual(state.companions.map((companion) => companion.nickname), ['Anna']);
});

test('Gespeicherte und importierte Mitreisende: Beträge nur in Dezimalschreibweise ab 0, sonst 0', () => {
    const companion = { nickname: 'Anna', limit: '-5', spent: '0x10', extra: '1e3' };
    const state = calc.normalizeState({ companions: [companion, { nickname: 'Ben', limit: '240', spent: 12.5, extra: -0 }, { nickname: 'Cleo', limit: 99.5, spent: 200000, extra: 1 }] }, undefined, NOW);
    assert.deepEqual(state.companions.map(({ limit, spent, extra }) => [limit, spent, extra]), [
        [0, 0, 0],
        [240, 12.5, 0],
        [99.5, 0, 1],
    ]);
    assert.ok(state.companions.every((entry) => !Object.is(entry.extra, -0)));
    assert.equal(calc.parseAmount(-0) === 0 && !Object.is(calc.parseAmount(-0), -0), true);
});

test('Alle Texte werden getrimmt: Profil, Mitreisende und Getränkefelder', () => {
    const state = calc.normalizeState(
        {
            profile: { name: '  Mirco ', nickname: '  Miro  ', duration: 9, packagePrice: 240 },
            currentDay: { drinks: [{ id: ' G0001 ', name: '  Cola  ', category: ' Soft ', price: 2 }] },
        },
        undefined,
        NOW
    );
    assert.deepEqual([state.profile.name, state.profile.nickname], ['Mirco', 'Miro']);
    assert.deepEqual([state.currentDay.drinks[0].id, state.currentDay.drinks[0].name, state.currentDay.drinks[0].category], ['G0001', 'Cola', 'Soft']);
    // Nur Leerzeichen zählt als leer und fällt auf den Standard zurück.
    assert.deepEqual(calc.normalizeProfile({ name: '   ', nickname: '\t', duration: 9, packagePrice: 240 }), { name: 'Gast', nickname: 'Gaston', duration: 9, packagePrice: 240 });
});

test('Gespeicherte und importierte Getränkepreise: nur Beträge von 0 bis 100.000, sonst 0', () => {
    const drinks = [-5, 1e12, '0x10', '1e3', 'abc', null, 100001, 5.5, '4.9', 0, 100000].map((price, index) => ({
        id: `G${index}`,
        name: 'Test',
        price,
        isAI: true,
    }));
    const { currentDay } = calc.normalizeState({ currentDay: { drinks } }, undefined, NOW);
    assert.deepEqual(
        currentDay.drinks.map((entry) => entry.price),
        [0, 0, 0, 0, 0, 0, 0, 5.5, 4.9, 0, 100000]
    );
    assert.equal(currentDay.total, 100010.4);
});
