const test = require('node:test');
const assert = require('node:assert/strict');
const calc = require('../calc.js');

const drink = (price, flags = {}) => ({ id: 'G0001', name: 'Test', category: 'Test', price, isAI: true, isF: false, ...flags });
const special = (price) => drink(price, { isAI: false });

test('Tagesziel: Paketpreis / Reisetage, auf Cent gerundet', () => {
    assert.equal(calc.dailyGoal(240, 9), 26.67);
    assert.equal(calc.dailyGoal(240, 8), 30);
    assert.equal(calc.dailyGoal(199.9, 7), 28.56);
    assert.equal(calc.dailyGoal(244.3, 7), 34.9);
    assert.equal(calc.dailyGoal(100, 3), 33.33);
});

test('Tagesziel: gilt für beliebige Reisen, nicht nur 9 Tage / 240 Euro', () => {
    for (const [price, days] of [[240, 9], [350, 14], [99, 4], [1, 365]]) {
        const goal = calc.dailyGoal(price, days);
        assert.ok(Math.abs(goal - price / days) <= 0.005, `${price} / ${days}`);
    }
});

test('Division durch 0: liefert 0 statt NaN oder Infinity', () => {
    for (const bad of [0, -3, NaN, undefined, null, 'abc', Infinity]) {
        assert.equal(calc.dailyGoal(240, bad), 0, `Reisetage ${bad}`);
        assert.equal(calc.safeRatio(10, bad), 0, `Nenner ${bad}`);
    }
    assert.equal(calc.dailyGoal(undefined, 9), 0);

    const noLimit = calc.progress(50, 0);
    assert.deepEqual(noLimit, { ratio: 0, percent: 0, remaining: 0, status: 'error' });
    assert.ok(Object.values(calc.progress(NaN, NaN)).every((v) => typeof v !== 'number' || Number.isFinite(v)));
});

test('Tagessumme: zählt nur Getränke aus dem Paket', () => {
    const drinks = [drink(5.5), drink(7.5), special(12.9), drink(6.5)];
    assert.equal(calc.sumIncluded(drinks), 19.5);
    assert.equal(calc.sumExtra(drinks), 12.9);
});

test('Sondergetränke: voller Preis als Zuzahlung, kein Beitrag zum Paket', () => {
    const drinks = [special(64.9), special(4.9)];
    assert.equal(calc.sumIncluded(drinks), 0);
    assert.equal(calc.sumExtra(drinks), 69.8);
    assert.equal(calc.progress(calc.sumIncluded(drinks), 26.67).percent, 0);
});

test('Summen: jedes Getränk zählt genau einmal (Paket + Zuzahlung = Gesamt)', () => {
    const drinks = [drink(5.5), special(4.9), drink(0.1), drink(0.2), special(149)];
    const all = calc.roundMoney(drinks.reduce((sum, d) => sum + d.price, 0));
    assert.equal(calc.roundMoney(calc.sumIncluded(drinks) + calc.sumExtra(drinks)), all);
});

test('Summen: keine Fließkomma-Reste', () => {
    assert.equal(calc.sumIncluded([drink(0.1), drink(0.2)]), 0.3);
    assert.equal(calc.sumIncluded(Array.from({ length: 10 }, () => drink(4.9))), 49);
});

test('Summen: leere und ungültige Eingaben ergeben 0', () => {
    assert.equal(calc.sumIncluded([]), 0);
    assert.equal(calc.sumExtra(undefined), 0);
    assert.equal(calc.sumIncluded([drink('abc'), drink(undefined)]), 0);
});

test('Paket-Typ: "fun" wertet die Spalte F aus, Standard ist All Inclusive', () => {
    const drinks = [drink(5.5, { isF: true }), drink(8.9), special(12)];
    assert.equal(calc.sumIncluded(drinks), 14.4);
    assert.equal(calc.sumIncluded(drinks, calc.PACKAGE_TYPES.ALL_INCLUSIVE), 14.4);
    assert.equal(calc.sumIncluded(drinks, calc.PACKAGE_TYPES.FUN), 5.5);
    assert.equal(calc.sumExtra(drinks, calc.PACKAGE_TYPES.FUN), 20.9);
});

test('Check gegen das Tagesziel: Ampel, Prozent und Restbetrag', () => {
    const goal = calc.dailyGoal(240, 9);
    assert.deepEqual(calc.progress(0, goal), { ratio: 0, percent: 0, remaining: 26.67, status: 'error' });
    assert.equal(calc.progress(20, goal).status, 'error');
    assert.equal(calc.progress(20.01, goal).status, 'warning');
    assert.equal(calc.progress(26.66, goal).status, 'warning');
    assert.equal(calc.progress(26.66, goal).remaining, 0.01);
    assert.deepEqual(calc.progress(26.67, goal), { ratio: 1, percent: 100, remaining: 0, status: 'safe' });
});

test('Check gegen das Ziel: Übererfüllung wird bei 100 % gedeckelt', () => {
    assert.deepEqual(calc.progress(500, 240), { ratio: 1, percent: 100, remaining: 0, status: 'safe' });
});

test('Ring über 100 %: ungedeckelter Prozentwert und absoluter Winkel', () => {
    assert.deepEqual(calc.ringProgress(0, 20), { percent: 0, angle: 0 });
    assert.deepEqual(calc.ringProgress(10, 20), { percent: 50, angle: 180 });
    assert.deepEqual(calc.ringProgress(20, 20), { percent: 100, angle: 360 });
    assert.deepEqual(calc.ringProgress(20.2, 20), { percent: 101, angle: 363.6 });
    assert.deepEqual(calc.ringProgress(30, 20), { percent: 150, angle: 540 });
    assert.deepEqual(calc.ringProgress(46, 20), { percent: 230, angle: 828 });
    assert.deepEqual(calc.ringProgress(500, 20), { percent: 2500, angle: 9000 });
    // progress() bleibt gedeckelt
    assert.equal(calc.progress(46, 20).percent, 100);
});

test('Ring über 100 %: nie durch 0 teilen, ungültige Eingaben ergeben 0', () => {
    const empty = { percent: 0, angle: 0 };
    for (const limit of [0, -5, NaN, undefined, null, 'abc']) {
        assert.deepEqual(calc.ringProgress(46, limit), empty, `Limit ${limit}`);
    }
    for (const spent of [-10, NaN, undefined, null, 'abc']) {
        assert.deepEqual(calc.ringProgress(spent, 20), empty, `Betrag ${spent}`);
    }
});

test('Gesamtbilanz: der Paketpreis zählt, nicht die Summe der Tagesziele', () => {
    const goal = calc.dailyGoal(240, 9);
    assert.equal(calc.roundMoney(goal * 9), 240.03);

    // 9 Tage knapp unter dem gerundeten Tagesziel ergeben 239,94 € – das Paket ist nicht erreicht.
    assert.equal(calc.progress(calc.roundMoney(26.66 * 9), 240).status, 'warning');
    // Exakt der Paketpreis reicht, auch wenn 9 × Tagesziel 3 Cent darüber läge.
    assert.deepEqual(calc.progress(240, 240), { ratio: 1, percent: 100, remaining: 0, status: 'safe' });
    assert.equal(calc.progress(239.99, 240).remaining, 0.01);
});

test('Gesamtbeträge: Summe über alle Tage, Sondergetränke getrennt', () => {
    const days = [
        { day: 1, drinks: [drink(5.5), drink(7.5), special(12.9)] },
        { day: 2, drinks: [drink(6.5), special(4.9)] },
        { day: 3, drinks: [] },
        null,
    ];
    const stats = calc.aggregateStats(days);
    assert.equal(stats.grandTotal, 19.5);
    assert.equal(stats.grandTotalExtra, 17.8);
    assert.equal(stats.totalDrinks, 5);
});

test('Gesamtbeträge: Gesamtsumme entspricht der Summe der Tagessummen', () => {
    const days = [
        calc.normalizeDay({ day: 1, drinks: [drink(0.1), drink(0.2), special(1.1)] }),
        calc.normalizeDay({ day: 2, drinks: [drink(4.9), drink(4.9), drink(4.9)] }),
    ];
    const stats = calc.aggregateStats(days);
    assert.equal(stats.grandTotal, calc.roundMoney(days[0].total + days[1].total));
    assert.equal(stats.grandTotalExtra, calc.roundMoney(days[0].totalExtra + days[1].totalExtra));
    assert.equal(stats.grandTotal, 15);
});

test('Gesamtbeträge: gespeicherte Tagessummen werden nicht blind übernommen', () => {
    const stats = calc.aggregateStats([{ day: 1, total: 999, totalExtra: 999, drinks: [drink(5)] }]);
    assert.equal(stats.grandTotal, 5);
    assert.equal(stats.grandTotalExtra, 0);
});

test('Statistik pro Getränk: Anzahl und Ausgaben je ID', () => {
    const a = (price) => drink(price, { id: 'G0001', name: 'A' });
    const b = drink(3, { id: 'G0002', name: 'B', isAI: false });
    const stats = calc.aggregateStats([{ drinks: [a(0.1), b] }, { drinks: [a(0.2)] }]);
    assert.equal(stats.byDrink.G0001.count, 2);
    assert.equal(stats.byDrink.G0001.totalSpent, 0.3);
    assert.equal(stats.byDrink.G0002.count, 1);
    assert.deepEqual(stats.grandTotal + stats.grandTotalExtra, 3.3);
});

test('Tag normalisieren: berechnet Summen neu und füllt Lücken', () => {
    const day = calc.normalizeDay(
        { day: '2', total: 999, drinks: [{ id: 'G0005', name: 'X', price: '5.5', isAI: true }, { price: 4 }, null] },
        7,
        undefined,
        '2026-01-01T00:00:00.000Z'
    );
    assert.equal(day.day, 2);
    assert.equal(day.total, 5.5);
    assert.equal(day.totalExtra, 4);
    assert.equal(day.drinks.length, 2);
    assert.deepEqual(day.drinks[1], {
        id: 'unknown',
        name: 'Unbekanntes Getränk',
        category: 'Sonstiges',
        price: 4,
        isNonAlcoholic: false,
        isAI: false,
        isF: false,
        timestamp: '2026-01-01T00:00:00.000Z',
    });
    assert.equal(calc.normalizeDay(undefined, 7).day, 7);
    assert.deepEqual(calc.normalizeDay(null).drinks, []);
});

test('IDs: gespeicherte IDs bleiben unverändert (getrimmt), fehlende werden ersetzt', () => {
    const ids = calc.normalizeDay({ drinks: [{ id: ' G0013 ', price: 1 }, { id: 'custom', price: 1 }, { id: 7, price: 1 }, { price: 1 }] }).drinks.map((d) => d.id);
    assert.deepEqual(ids, ['G0013', 'custom', '7', 'unknown']);
    assert.equal(calc.parseDrinksCsv('Name;Preis NEU\nCola;2,5\nFanta;2,5')[1].id, 'G0002');
});

test('Formatierung: deutsches Dezimalkomma, zwei Nachkommastellen', () => {
    assert.equal(calc.formatMoney(26.666666), '26,67 €');
    assert.equal(calc.formatMoney(240), '240,00 €');
    assert.equal(calc.formatMoney(NaN), '0,00 €');
});

test('HTML-Ausgabe: fremder Text wird unschädlich gemacht', () => {
    assert.equal(calc.escapeHtml('<img src=x onerror="alert(1)">'), '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;');
    assert.equal(calc.escapeHtml("Tom & Jerry's"), 'Tom &amp; Jerry&#39;s');
    assert.equal(calc.escapeHtml('Jürgen Müßig'), 'Jürgen Müßig');
    assert.equal(calc.escapeHtml(undefined), '');
    assert.equal(calc.escapeHtml(42), '42');
});

test('CSV-Parser: liest Spalten über den Kopf, mit BOM, CRLF und Dezimalkomma', () => {
    const csv = '﻿ID;Name;Typ;Preis NEU;Alkoholfrei;AI;F\r\nG0001;COLA;Soft;3,5;Ja;Ja;Ja\r\nG0002; OUZO ;Anises;4.9;;;\r\n\r\n';
    assert.deepEqual(calc.parseDrinksCsv(csv), [
        { id: 'G0001', name: 'COLA', category: 'Soft', price: 3.5, isNonAlcoholic: true, isAI: true, isF: true },
        { id: 'G0002', name: 'OUZO', category: 'Anises', price: 4.9, isNonAlcoholic: false, isAI: false, isF: false },
    ]);
});

test('CSV-Parser: Spaltenreihenfolge ist egal, fehlende ID fällt auf die Zeilennummer zurück', () => {
    const csv = 'Preis NEU;Name;AI\n2;A;Ja\n0;B;\n';
    const drinks = calc.parseDrinksCsv(csv);
    assert.deepEqual(drinks.map((d) => [d.id, d.name, d.price, d.isAI]), [
        ['G0001', 'A', 2, true],
        ['G0002', 'B', 0, false],
    ]);
    assert.deepEqual(calc.parseDrinksCsv(''), []);
});

test('CSV-Parser: Höchstpreis 100.000 € ist erlaubt', () => {
    assert.equal(calc.parseDrinksCsv('Name;Preis NEU\nJacht;100000\nCola;2,50')[0].price, 100000);
});

test('CSV-Parser: ungültige Preise verweigern die ganze CSV mit Fehler, der Zeile und Wert nennt', () => {
    const header = 'ID;Name;Typ;Preis NEU\n';
    const reject = (rows, pattern) =>
        assert.throws(() => calc.parseDrinksCsv(header + rows), (error) => {
            assert.equal(error.name, 'DrinksCsvError');
            assert.match(error.message, pattern);
            return true;
        });
    // Teurer als 100.000 €: eigener Fehler mit dem Höchstpreis.
    reject('G0001;Cola;Soft;2,5\nG0002;Jacht;Luxus;100000,01', /Zeile 3.*G0002.*Jacht.*100000,01.*100\.000/s);
    reject('G0001;Cola;Soft;1e12', /Zeile 2.*1e12/s);
    // Negativ, Text, Hex, Exponent, leer: ungültig, nie still 0.
    ['-2', 'xyz', '0x10', '1e3', '', '2,5 €', '2,5,1', '.5'].forEach((price) => reject(`G0001;Cola;Soft;${price}`, /Zeile 2.*G0001.*Cola/s));
    // Alle Fehler stehen in einer Meldung, mit echten Zeilennummern (leere Zeilen zählen mit).
    reject('G0001;Cola;Soft;-1\n\nG0003;Fanta;Soft;2\nG0004;Sprite;Soft;abc', /2 Fehler/);
    assert.throws(() => calc.parseDrinksCsv(header + 'G0001;Cola;Soft;-1\n\nG0003;Fanta;Soft;2\nG0004;Sprite;Soft;abc'), /Zeile 2.*Zeile 5/s);
    // Ohne Preisspalte lässt sich keine Zeile prüfen.
    assert.throws(() => calc.parseDrinksCsv('ID;Name\nG0001;Cola'), { name: 'DrinksCsvError', message: /Preis NEU/ });
    // Nur eine Kopfzeile ist keine fehlerhafte CSV.
    assert.deepEqual(calc.parseDrinksCsv(header), []);
});

test('Abreisetag: beginnt nur am letzten Reisetag (isLastTravelDay)', () => {
    const day = (n, extra = {}) => calc.normalizeDay({ day: n, ...extra });
    assert.equal(calc.isLastTravelDay(day(14), 14), true);
    assert.equal(calc.isLastTravelDay(day(13), 14), false);
    assert.equal(calc.isLastTravelDay(day(1), 1), true, 'eintägige Reise');
    assert.equal(calc.isLastTravelDay(day(15, { isDeparture: true }), 14), false, 'Abreisetag selbst nicht');
    assert.equal(calc.isLastTravelDay(day(15), 14), false, 'alte Daten mit day > duration bleiben unverändert');
    assert.equal(calc.isLastTravelDay(day(9), '9'), true, 'duration als Zahl in Text');
    for (const bad of [null, undefined, 0, -1, 1.5, NaN, 'x']) {
        assert.equal(calc.isLastTravelDay(day(1), bad), false, `duration ${bad}`);
    }
    for (const bad of [null, undefined, 'x', 5]) {
        assert.equal(calc.isLastTravelDay(bad, 14), false, `currentDay ${bad}`);
    }
});

test('Abreisetag: wird mit Tag 1 verrechnet (goalTotal)', () => {
    const archive = [calc.normalizeDay({ day: 1, drinks: [drink(10)] }), calc.normalizeDay({ day: 2, drinks: [drink(7)] })];
    const normal = calc.normalizeDay({ day: 3, drinks: [drink(5)] });
    const departure = calc.normalizeDay({ day: 3, isDeparture: true, drinks: [drink(5)] });

    assert.equal(calc.goalTotal(archive, normal), 5);
    assert.equal(calc.goalTotal(archive, departure), 15);
    // Zuzahlung zählt nie mit
    const withExtra = calc.normalizeDay({ day: 3, isDeparture: true, drinks: [drink(5), special(4.9)] });
    assert.equal(calc.goalTotal([calc.normalizeDay({ day: 1, drinks: [drink(10), special(3)] })], withExtra), 15);
    // Ring: 10 € Tag 1 bei 26,67 € Ziel = 37 %
    const onlyDay1 = calc.normalizeDay({ day: 3, isDeparture: true });
    assert.equal(calc.ringProgress(calc.goalTotal(archive, onlyDay1), 26.67).percent, 37);
});

test('Abreisetag: Tag 1 über 100 %, Tag 1 fehlt, Tag 1 wird über die Nummer gefunden', () => {
    const departure = calc.normalizeDay({ day: 15, isDeparture: true, drinks: [drink(5)] });
    assert.equal(calc.ringProgress(calc.goalTotal([calc.normalizeDay({ day: 1, drinks: [drink(40)] })], departure), 20).percent, 225);
    assert.equal(calc.goalTotal([], departure), 5);
    assert.equal(calc.goalTotal([calc.normalizeDay({ day: 2, drinks: [drink(9)] })], departure), 5);
    // Tag 1 ist nicht zwingend das erste Archiv-Element
    const shuffled = [calc.normalizeDay({ day: 2, drinks: [drink(9)] }), calc.normalizeDay({ day: 1, drinks: [drink(0.1)] })];
    assert.equal(calc.goalTotal(shuffled, calc.normalizeDay({ day: 3, isDeparture: true, drinks: [drink(0.2)] })), 0.3);
});

test('Abreisetag: alte Daten ohne Feld und ungültige Eingaben', () => {
    const archive = [calc.normalizeDay({ day: 1, drinks: [drink(10)] })];
    // Tag über der Reisedauer ohne Feld bleibt ein normaler Tag
    assert.equal(calc.goalTotal(archive, calc.normalizeDay({ day: 20, drinks: [drink(5)] })), 5);
    assert.equal(calc.goalTotal(archive, { day: 20, total: 5, isDeparture: 'true' }), 5);
    for (const bad of [null, undefined, 'abc', 42]) {
        assert.equal(calc.goalTotal(bad, { day: 3, total: 5, isDeparture: true }), 5, `archive ${bad}`);
        assert.equal(calc.goalTotal(archive, bad), 0, `currentDay ${bad}`);
    }
    assert.equal(calc.goalTotal(archive, { isDeparture: true, total: 'x' }), 10);
});

test('Tag normalisieren: isDeparture bleibt nur bei true erhalten', () => {
    assert.equal(calc.normalizeDay({ day: 15, isDeparture: true }).isDeparture, true);
    for (const value of [false, 'true', 1, null, undefined]) {
        assert.equal('isDeparture' in calc.normalizeDay({ day: 2, isDeparture: value }), false, String(value));
    }
    assert.equal('isDeparture' in calc.normalizeDay({ day: 2 }), false);
});

test('QR-Daten eines Mitreisenden: gültiger Inhalt ergibt einen Eintrag', () => {
    const now = '2027-01-14T09:30:00.000Z';
    assert.deepEqual(calc.parseCompanionPayload(JSON.stringify(['Anna', 240, 120.5, 10]), now), {
        nickname: 'Anna',
        limit: 240,
        spent: 120.5,
        extra: 10,
        lastUpdate: now,
    });
    // Weitere Felder werden ignoriert; das Limit ist der ganze Paketpreis (1 bis 100.000).
    assert.equal(calc.parseCompanionPayload('["Ben",100000,50,0,"mehr"]', now).limit, 100000);
    assert.equal(typeof calc.parseCompanionPayload('["Cleo",1,2,3]').lastUpdate, 'string');
    // Zahlen als Text (wie bisher mit Number()) werden als Zahl übernommen.
    assert.deepEqual(calc.parseCompanionPayload('["Dora","240"," 12.5 ","0"]', now), {
        nickname: 'Dora',
        limit: 240,
        spent: 12.5,
        extra: 0,
        lastUpdate: now,
    });
});

test('QR-Daten eines Mitreisenden: Nicht-Zahlen, fehlende Felder und fremde Inhalte werden abgelehnt', () => {
    const rejected = [
        ['Anna', 'abc', 1, 0],
        ['Anna', 240, 'abc', 0],
        ['Anna', 240, 1, 'abc'],
        ['Anna', null, 1, 0],
        ['Anna', 240, 1, true],
        ['Anna', '', 1, 0],
        ['Anna', '  ', 1, 0],
        ['Anna', 240, [1], 0],
        ['Anna', 240, 1],
        ['', 240, 1, 0],
        ['   ', 240, 1, 0],
        [null, 240, 1, 0],
        [42, 240, 1, 0],
        [{ a: 1 }, 240, 1, 0],
        { nickname: 'Anna', limit: 240, spent: 1, extra: 0 },
        'Anna',
        null,
    ].map((payload) => JSON.stringify(payload));
    rejected.push('kein json', '', 'null', '["Anna",1e999,1,0]', undefined, null, 42);
    rejected.forEach((text) => assert.equal(calc.parseCompanionPayload(text), null, String(text)));
});

test('Ganze Zahlen ab 1 (Reisetage): nur echte natürliche Zahlen, auch als Text', () => {
    [[7, 7], ['7', 7], [' 240 ', 240], [9.0, 9], ['007', 7]].forEach(([input, expected]) => {
        assert.equal(calc.parseWholeNumber(input), expected, String(input));
    });
    const invalid = [0, -3, 2.5, '2.5', '0', '-4', '', '  ', 'abc', '0x10', '1e3', '1,5', '9 Tage', null, undefined, true, [7], {}, NaN, Infinity, 1e300];
    invalid.forEach((input) => assert.equal(calc.parseWholeNumber(input), null, String(input)));
});

test('Beträge aus fremden Quellen: Dezimalschreibweise, keine Hex- oder Exponentenschreibweise', () => {
    [[12.5, 12.5], ['12.5', 12.5], [' 0 ', 0], ['240', 240], [0, 0]].forEach(([input, expected]) => {
        assert.equal(calc.parseAmount(input), expected, String(input));
    });
    ['1'.padEnd(400, '0'), '-2', -2, -0.5, '-0.5', '+5', '0x10', '1e3', '1,5', '', ' ', 'abc', 'Infinity', '.5', '5.', null, undefined, true, [1], NaN, Infinity].forEach((input) => {
        assert.equal(calc.parseAmount(input), null, String(input));
    });
});

test('QR-Daten eines Mitreisenden: Spitzname wird getrimmt, Hex- und Exponentenschreibweise abgelehnt', () => {
    assert.equal(calc.parseCompanionPayload('["  Anna  ",240,1,0]').nickname, 'Anna');
    ['"0x10"', '"1e3"', '"1,5"'].forEach((value) => {
        assert.equal(calc.parseCompanionPayload(`["Anna",${value},1,0]`), null, value);
        assert.equal(calc.parseCompanionPayload(`["Anna",240,${value},0]`), null, value);
    });
    assert.equal(calc.parseCompanionPayload('["Anna","240","12.50"," 0 "]').spent, 12.5);
    // Beträge sind nie negativ; 0 bleibt als Getränkesumme erlaubt (Reisebeginn).
    ['["Anna",-5,1,0]', '["Anna",240,-1,0]', '["Anna",240,1,"-2"]'].forEach((text) => assert.equal(calc.parseCompanionPayload(text), null, text));
    assert.deepEqual(calc.parseCompanionPayload('["Anna",1,0,0]').spent, 0);
    // Überlange Ziffernfolgen wären als Zahl unendlich und gelten nicht als Betrag.
    assert.equal(calc.parseCompanionPayload(JSON.stringify(['Anna', '1'.padEnd(400, '0'), 1, 0])), null);
});

test('Obergrenzen: Reisetage bis 365, Paketpreis bis 100.000 €, Getränkesummen bis 100.000 €', () => {
    assert.equal(calc.MAX_DURATION, 365);
    assert.equal(calc.MAX_PACKAGE_PRICE, 100000);
    assert.equal(calc.parseDuration(365), 365);
    assert.equal(calc.parseDuration('365'), 365);
    [366, '366', 1e9, 0, 2.5].forEach((value) => assert.equal(calc.parseDuration(value), null, String(value)));
    assert.equal(calc.parsePackagePrice(100000), 100000);
    assert.equal(calc.parsePackagePrice('1'), 1);
    [100001, '100001', 1e307, 0, 0.5, '0.99', '240.555', 240.001, '1e3', '0x10'].forEach((value) => assert.equal(calc.parsePackagePrice(value), null, String(value)));
    // Der Paketpreis darf Cent haben (z. B. 7 Tage × 34,90 €).
    [[244.3, 244.3], ['244.30', 244.3], [199.9, 199.9], ['239.49', 239.49], [1, 1], [100000, 100000]].forEach(([value, expected]) => assert.equal(calc.parsePackagePrice(value), expected, String(value)));

    assert.equal(calc.parseAmount(100000), 100000);
    [100000.01, 1e9, 1e307, '1'.repeat(308), `1${'0'.repeat(20)}`].forEach((value) => assert.equal(calc.parseAmount(value), null, String(value)));
    assert.equal(calc.parseCompanionPayload(JSON.stringify(['Big', 240, '1'.repeat(308), 0])), null);
});

test('QR-Daten eines Mitreisenden: das Limit ist ein Paketpreis von 1 bis 100.000 € (mit Cent)', () => {
    ['0', '-5', '0.5', '240.555', '"240.555"', '100001', '"1e3"', '"0x10"', 'null', '""'].forEach((limit) => {
        assert.equal(calc.parseCompanionPayload(`["Anna",${limit},1,0]`), null, limit);
    });
    assert.equal(calc.parseCompanionPayload('["Anna",1,1,0]').limit, 1);
    assert.equal(calc.parseCompanionPayload('["Anna",244.3,1,0]').limit, 244.3);
    // Getränkesummen dürfen Cent haben, ab 0 bis 100.000.
    assert.deepEqual(calc.parseCompanionPayload('["Anna",240,0,12.5]'), { ...calc.parseCompanionPayload('["Anna",240,0,12.5]'), spent: 0, extra: 12.5 });
    assert.equal(calc.parseCompanionPayload('["Anna",240,100001,0]'), null);
});

test('Quotienten laufen nie über: winzige Nenner werden gedeckelt, nicht auf 0 gesetzt', () => {
    // Eine Überschreitung bleibt eine Überschreitung (100 %, nicht 0 %).
    const tiny = `0.${'0'.repeat(300)}1`;
    assert.equal(calc.parseAmount(tiny), 1e-301);
    assert.equal(calc.safeRatio(1e5, 1e-301), 1e9);
    assert.equal(calc.safeRatio(1e5, 1e-299), 1e9);
    assert.equal(calc.safeRatio(50, 100), 0.5);
    assert.deepEqual(calc.progress(250, 1e-9), { ratio: 1, percent: 100, remaining: 0, status: 'safe' });
    const ring = calc.ringProgress(1e5, 1e-299);
    assert.ok(Number.isFinite(ring.percent) && Number.isFinite(ring.angle));
});

test('Paketpreis-Eingabe: deutsches Komma wird als Dezimalzeichen gelesen', () => {
    [['244,30', 244.3], ['244.30', 244.3], [' 244,3 ', 244.3], ['240', 240], ['1,5', 1.5], ['100000,00', 100000], [240, 240]].forEach(([input, expected]) => {
        assert.equal(calc.parsePackagePriceInput(input), expected, String(input));
    });
    // Tausenderpunkt, zwei Kommas, dritte Nachkommastelle, loses Komma: abgelehnt statt geraten.
    ['1.234,50', '1.200', '10.000', '100.000', '240,500', '240.500', '2,4,5', '240,555', '240,', ',5', '0,5', '', 'abc', '1e3', '100000,01', null, undefined].forEach((input) => {
        assert.equal(calc.parsePackagePriceInput(input), null, String(input));
    });
    // Ein Tausenderpunkt ohne Komma wird nicht als Cent-Betrag gelesen (1.200 ≠ 1,20 €).
    assert.equal(calc.parsePackagePrice('1.200'), null);
    assert.equal(calc.parsePackagePrice(1200), 1200);
    // Das Komma gilt nur für die Eingabe; gespeicherte und gescannte Werte bleiben streng.
    assert.equal(calc.parsePackagePrice('244,30'), null);
});

test('Paketpreis anzeigen: Komma statt Punkt, ganzzahlig ohne Cent, sonst zwei Stellen', () => {
    assert.equal(calc.formatPackagePriceInput(240), '240');
    assert.equal(calc.formatPackagePriceInput(244.3), '244,30');
    assert.equal(calc.formatPackagePriceInput(1234.56), '1234,56');
    assert.equal(calc.formatPackagePriceInput(0.5), '0,50');
    // Rundreise: was angezeigt wird, liest parsePackagePriceInput wieder zum selben Preis.
    [240, 244.3, 99.99, 100000, 1.05].forEach((price) => {
        assert.equal(calc.parsePackagePriceInput(calc.formatPackagePriceInput(price)), price, String(price));
    });
});
