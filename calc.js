// Rechenkern des Drink Trackers.
// Reine Funktionen ohne DOM und ohne globalen Zustand: Alle Werte kommen als
// Parameter. Die Datei läuft unverändert im Browser (globales `DrinkCalc`) und
// in Node (`require('./calc.js')`), damit dieselbe Logik getestet und später
// auch serverseitig genutzt werden kann.
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.DrinkCalc = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    const PACKAGE_TYPES = { ALL_INCLUSIVE: 'ai', FUN: 'fun' };
    const CSV_COLUMNS = ['ID', 'Name', 'Typ', 'Preis NEU', 'Alkoholfrei', 'AI', 'F'];
    const WARNING_THRESHOLD = 0.75;
    // Obergrenzen: größere Werte gelten als Unsinn und werden abgelehnt. Reisetage
    // sind ganze Zahlen ab 1; der Paketpreis darf Cent haben (ab 1 €).
    const MAX_DURATION = 365;
    const MAX_PACKAGE_PRICE = 100000;
    const MAX_AMOUNT = 100000; // Getränkesummen (Bezahltes, Zuzahlung)
    const MAX_RATIO = 1e9; // schützt Prozent- und Winkelwerte vor Überlauf

    function toAmount(value) {
        const number = Number(value);
        return Number.isFinite(number) ? number : 0;
    }

    // Getränkesumme aus fremder oder gespeicherter Quelle: eine Zahl von 0 bis MAX_AMOUNT oder
    // Text in Dezimalschreibweise ("12.5", " 240 "). Negativ, Hex ("0x10"),
    // Exponent ("1e3"), Komma und leerer Text ergeben null; Number() allein ließe
    // sie durch. Cent-Beträge sind erlaubt (Getränkesummen), 0 ebenfalls.
    function parseAmount(value) {
        const amount =
            typeof value === 'number' ? value : typeof value === 'string' && /^\d+(\.\d+)?$/.test(value.trim()) ? Number(value) : NaN;
        // Überlange Ziffernfolgen ergeben Infinity und zählen nicht als Betrag.
        return Number.isFinite(amount) && amount >= 0 && amount <= MAX_AMOUNT ? amount + 0 : null; // + 0 macht aus -0 eine 0
    }

    // Ganze Zahl von 1 bis max (Standard: höchste erlaubte Reisedauer); sonst null.
    // Der Paketpreis darf Cent haben und läuft über parsePackagePrice.
    function parseWholeNumber(value, max = MAX_DURATION) {
        const amount = parseAmount(value);
        return Number.isSafeInteger(amount) && amount >= 1 && amount <= max ? amount : null;
    }

    // Reisetage: ganze Zahl von 1 bis 365.
    function parseDuration(value) {
        return parseWholeNumber(value, MAX_DURATION);
    }

    // Paketpreis: 1 bis 100.000 €, höchstens zwei Nachkommastellen (Cent). Eine
    // dritte Stelle wird abgelehnt statt gerundet, damit eine Eingabe nie still
    // verändert wird. Das gilt auch für eine Null als dritte Stelle: "1.200" ist
    // vermutlich 1.200 € mit Tausenderpunkt, nicht 1,20 €.
    function parsePackagePrice(value) {
        if (typeof value === 'string' && /\.\d{3,}/.test(value)) return null;
        const amount = parseAmount(value);
        if (amount === null || amount < 1 || amount > MAX_PACKAGE_PRICE) return null;
        return Math.round(amount * 100) / 100 === amount ? amount : null;
    }

    // Eingabe im Profilfeld: auf deutschen Tastaturen steht das Komma als
    // Dezimalzeichen ("244,30"). Genau ein Komma zwischen Ziffern gilt als
    // Dezimalpunkt; Tausenderpunkte ("1.234,50") und alles Übrige bleiben
    // unverändert und fallen in parsePackagePrice durch.
    function parsePackagePriceInput(text) {
        const trimmed = typeof text === 'string' ? text.trim() : text;
        return parsePackagePrice(typeof trimmed === 'string' && /^\d+,\d+$/.test(trimmed) ? trimmed.replace(',', '.') : trimmed);
    }

    // Gegenstück zu parsePackagePriceInput: Paketpreis für das Profilfeld, mit Komma
    // statt Punkt, ganzzahlig ohne Nachkommastellen, sonst immer mit zwei ("244,30").
    function formatPackagePriceInput(price) {
        const amount = toAmount(price);
        return (Number.isInteger(amount) ? String(amount) : amount.toFixed(2)).replace('.', ',');
    }

    // Kaufmännisch auf Cent runden; verhindert Fließkomma-Reste wie 0.30000000000000004.
    function roundMoney(value) {
        return Math.round((toAmount(value) + Number.EPSILON) * 100) / 100;
    }

    // Division, die nie durch 0 teilt: ohne positiven Nenner ist das Ergebnis 0.
    // Ein unsinnig großer Quotient (winziger Nenner) wird auf MAX_RATIO gedeckelt,
    // damit er nie überläuft und eine Überschreitung eine Überschreitung bleibt.
    function safeRatio(part, whole) {
        const divisor = toAmount(whole);
        if (divisor <= 0) return 0;
        return Math.min(Math.max(toAmount(part) / divisor, -MAX_RATIO), MAX_RATIO);
    }

    // Macht Text aus fremden Quellen (gescannte QR-Codes, importierte Daten) für
    // die Ausgabe in HTML unschädlich.
    function escapeHtml(value) {
        return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
    }

    function formatMoney(amount, currency = '€') {
        return `${roundMoney(amount).toFixed(2).replace('.', ',')} ${currency}`;
    }

    // Tagesziel = Paketpreis / Reisetage, auf Cent gerundet.
    // Für die Gesamtbilanz zählt der Paketpreis selbst, nicht Tagesziel × Tage.
    function dailyGoal(packagePrice, duration) {
        return roundMoney(safeRatio(packagePrice, duration));
    }

    // Ein Getränk ist im Paket enthalten oder nicht – es gibt keinen Teil-Aufschlag.
    function isIncluded(drink, packageType = PACKAGE_TYPES.ALL_INCLUSIVE) {
        if (!drink) return false;
        return packageType === PACKAGE_TYPES.FUN ? drink.isF === true : drink.isAI === true;
    }

    function sumPrices(drinks) {
        return roundMoney(drinks.reduce((sum, drink) => sum + toAmount(drink.price), 0));
    }

    // Wert der Getränke, die zum Paket zählen.
    function sumIncluded(drinks, packageType) {
        if (!Array.isArray(drinks)) return 0;
        return sumPrices(drinks.filter((drink) => isIncluded(drink, packageType)));
    }

    // Zuzahlung: Getränke außerhalb des Pakets, mit vollem Preis.
    function sumExtra(drinks, packageType) {
        if (!Array.isArray(drinks)) return 0;
        return sumPrices(drinks.filter((drink) => !isIncluded(drink, packageType)));
    }

    // Fortschritt gegen ein Ziel (Tagesziel oder Paketpreis).
    // status: 'error' unter 75 %, 'warning' unter 100 %, sonst 'safe'.
    function progress(spent, limit) {
        const spentAmount = toAmount(spent);
        const limitAmount = toAmount(limit);
        const ratio = Math.min(Math.max(safeRatio(spentAmount, limitAmount), 0), 1);

        let status = 'safe';
        if (limitAmount <= 0 || spentAmount < limitAmount * WARNING_THRESHOLD) status = 'error';
        else if (spentAmount < limitAmount) status = 'warning';

        return {
            ratio,
            percent: Math.round(ratio * 100),
            remaining: roundMoney(Math.max(limitAmount - spentAmount, 0)),
            status,
        };
    }

    // Ring im Stil der Aktivitätsringe: läuft über 100 % hinaus.
    // percent und angle sind ungedeckelt; angle ist der absolute Winkel
    // (Verhältnis × 360°, auf 0,01° gerundet). Ungültige Eingaben ergeben 0.
    function ringProgress(spent, limit) {
        const ratio = Math.max(safeRatio(spent, limit), 0);
        return {
            percent: Math.round(ratio * 100),
            angle: Math.round(ratio * 360 * 100) / 100,
        };
    }

    // Text aus gespeicherten oder importierten Daten: nur echte, nicht leere
    // Zeichenketten (IDs auch als Zahl) zählen, alles andere wird ersetzt.
    // Alle Texte werden getrimmt.
    function textOr(value, fallback) {
        return typeof value === 'string' && value.trim() !== '' ? value.trim() : fallback;
    }

    function normalizeDay(dayData, fallbackDayNumber = 1, packageType, now = new Date().toISOString()) {
        const source = dayData || {};
        const drinks = Array.isArray(source.drinks)
            ? source.drinks.filter(Boolean).map((drink) => ({
                  id: textOr(typeof drink.id === 'number' ? String(drink.id) : drink.id, 'unknown'),
                  name: textOr(drink.name, 'Unbekanntes Getränk'),
                  category: textOr(drink.category, 'Sonstiges'),
                  price: parseAmount(drink.price) ?? 0,
                  isNonAlcoholic: drink.isNonAlcoholic === true,
                  isAI: drink.isAI === true,
                  isF: drink.isF === true,
                  timestamp: textOr(drink.timestamp, now),
              }))
            : [];

        return {
            day: Number.isInteger(Number(source.day)) && Number(source.day) >= 1 && Number(source.day) <= MAX_DURATION + 1 ? Number(source.day) : fallbackDayNumber,
            date: textOr(source.date, now),
            drinks,
            total: sumIncluded(drinks, packageType),
            totalExtra: sumExtra(drinks, packageType),
            ...(source.isDeparture === true ? { isDeparture: true } : {}),
        };
    }

    // Betrag, der am Tagesziel gemessen wird. Der Abreisetag wird mit Tag 1
    // verrechnet (An- und Abreise sind zusammen ein voller Tag); sonst zählt
    // nur der aktuelle Tag. Nur Paketgetränke (`total`), nie die Zuzahlung.
    function goalTotal(archive, currentDay) {
        const current = isPlainObject(currentDay) ? currentDay : {};
        const own = toAmount(current.total);
        if (current.isDeparture !== true) return own;
        const first = (Array.isArray(archive) ? archive : []).find((day) => isPlainObject(day) && Number(day.day) === 1);
        return roundMoney((first ? toAmount(first.total) : 0) + own);
    }

    // Ist der aktuelle Tag der letzte Reisetag (Tage laut Paket), von dem aus der
    // Abreisetag beginnt? Nur bei exakt `day === duration` und ohne Abreisetag.
    // Alte Daten mit `day > duration` bleiben unverändert (kein Abreisetag).
    function isLastTravelDay(currentDay, duration) {
        if (!isPlainObject(currentDay) || currentDay.isDeparture === true) return false;
        const days = Number(duration);
        return Number.isInteger(days) && days >= 1 && Number(currentDay.day) === days;
    }

    // Summen über alle Reisetage. Gerechnet wird aus den Getränken, nicht aus
    // gespeicherten Tagessummen.
    function aggregateStats(days, packageType) {
        const stats = { grandTotal: 0, grandTotalExtra: 0, totalDrinks: 0, byDrink: {} };

        (Array.isArray(days) ? days : []).filter(Boolean).forEach((day) => {
            const drinks = Array.isArray(day.drinks) ? day.drinks : [];
            stats.grandTotal += sumIncluded(drinks, packageType);
            stats.grandTotalExtra += sumExtra(drinks, packageType);
            stats.totalDrinks += drinks.length;

            drinks.forEach((drink) => {
                if (!stats.byDrink[drink.id]) {
                    stats.byDrink[drink.id] = {
                        id: drink.id,
                        latestName: drink.name,
                        category: drink.category,
                        count: 0,
                        totalSpent: 0,
                    };
                }
                stats.byDrink[drink.id].count += 1;
                stats.byDrink[drink.id].totalSpent = roundMoney(stats.byDrink[drink.id].totalSpent + toAmount(drink.price));
            });
        });

        stats.grandTotal = roundMoney(stats.grandTotal);
        stats.grandTotalExtra = roundMoney(stats.grandTotalExtra);
        return stats;
    }

    // Liest die Getränke-CSV (Semikolon-getrennt, optional mit BOM). Spalten
    // werden über den Kopf gefunden, nicht über ihre Position.
    // Ein ungültiger Preis (leer, Text, negativ, über 100.000 €) verweigert die
    // ganze CSV: Es wird ein Fehler `DrinksCsvError` geworfen, der alle
    // fehlerhaften Zeilen mit echter Zeilennummer, ID, Name und Wert nennt.
    function parseDrinksCsv(csvText) {
        const entries = String(csvText || '')
            .replace(/^﻿/, '')
            .split(/\r?\n/)
            .map((line, index) => ({ line, number: index + 1 }))
            .filter((entry) => entry.line.trim() !== '');
        if (entries.length === 0) return [];

        const header = entries[0].line.split(';').map((name) => name.trim());
        const column = Object.fromEntries(CSV_COLUMNS.map((name) => [name, header.indexOf(name)]));
        const problems = [];
        if (column['Preis NEU'] < 0 && entries.length > 1) problems.push('Kopfzeile: Die Spalte "Preis NEU" fehlt.');

        const drinks = entries.slice(1).map((entry, index) => {
            const cols = entry.line.split(';');
            const get = (name) => (column[name] >= 0 ? (cols[column[name]] || '').trim() : '');
            const priceText = get('Preis NEU');
            const price = parseAmount(priceText.replace(',', '.'));
            const drink = {
                id: get('ID') || `G${String(index + 1).padStart(4, '0')}`,
                name: get('Name') || 'Unbekannt',
                category: get('Typ') || 'Sonstiges',
                price,
                isNonAlcoholic: get('Alkoholfrei') === 'Ja',
                isAI: get('AI') === 'Ja',
                isF: get('F') === 'Ja',
            };

            if (price === null && column['Preis NEU'] >= 0) {
                const tooHigh = /^\d+([.,]\d+)?$/.test(priceText) && Number(priceText.replace(',', '.')) > MAX_AMOUNT;
                const reason = tooHigh
                    ? `liegt über dem Höchstpreis von ${MAX_AMOUNT.toLocaleString('de-DE')} €`
                    : 'ist keine gültige Zahl von 0 bis ' + MAX_AMOUNT.toLocaleString('de-DE') + ' (Beispiel: 2,5)';
                problems.push(`Zeile ${entry.number} (${drink.id}, "${drink.name}"): Preis "${priceText}" ${reason}.`);
            }
            return drink;
        });

        if (problems.length > 0) {
            const error = new Error(
                `Getränke-CSV fehlerhaft und abgelehnt (${problems.length} Fehler). Bitte data/getraenke.csv korrigieren:\n- ${problems.join('\n- ')}`
            );
            error.name = 'DrinksCsvError';
            error.problems = problems;
            throw error;
        }
        return drinks;
    }

    // --- Datensicherung ---
    // Eine Sicherung ist eine JSON-Datei mit Kennung, Formatversion und dem
    // vollständigen Zustand der App. Die Version steigt nur, wenn sich der
    // Aufbau so ändert, dass ältere App-Versionen ihn nicht mehr lesen können.
    const BACKUP_FORMAT = 'drink-tracker-backup';
    const BACKUP_VERSION = 1;
    const PROFILE_DEFAULTS = { name: 'Gast', nickname: 'Gaston', duration: 9, packagePrice: 240 };

    function isPlainObject(value) {
        return typeof value === 'object' && value !== null && !Array.isArray(value);
    }

    // Reisetage (1 bis 365, ganze Zahl) und Paketpreis (1 bis 100.000 €, mit Cent);
    // alles andere fällt auf den Standardwert zurück. Namen werden getrimmt.
    function normalizeProfile(profile, defaults = PROFILE_DEFAULTS) {
        const source = isPlainObject(profile) ? profile : {};
        return {
            name: textOr(source.name, defaults.name),
            nickname: textOr(source.nickname, defaults.nickname),
            duration: parseDuration(source.duration) ?? defaults.duration,
            packagePrice: parsePackagePrice(source.packagePrice) ?? defaults.packagePrice,
        };
    }

    function normalizeCompanions(companions, now = new Date().toISOString()) {
        if (!Array.isArray(companions)) return [];
        return companions
            .filter((companion) => isPlainObject(companion) && String(companion.nickname ?? '').trim() !== '')
            .map((companion) => ({
                nickname: String(companion.nickname).trim(),
                limit: parsePackagePrice(companion.limit) ?? 0,
                spent: parseAmount(companion.spent) ?? 0,
                extra: parseAmount(companion.extra) ?? 0,
                lastUpdate: typeof companion.lastUpdate === 'string' ? companion.lastUpdate : now,
            }));
    }

    // Liest den Inhalt eines gescannten QR-Codes: [Spitzname, Limit, Paket-Gesamt,
    // Zuzahlung]. Verlangt werden ein Name (getrimmt), das Limit als
    // Paketpreis (parsePackagePrice, auch mit Cent) und die Getränkesummen laut parseAmount (auch
    // als Text, z. B. "240"); alles andere ergibt null, damit keine Nicht-Zahlen
    // in der Vergleichstabelle landen.
    function parseCompanionPayload(text, now = new Date().toISOString()) {
        let data;
        try {
            data = JSON.parse(text);
        } catch (error) {
            return null;
        }
        if (!Array.isArray(data) || data.length < 4) return null;

        const [nickname, limitValue, spentValue, extraValue] = data;
        if (typeof nickname !== 'string' || nickname.trim() === '') return null;
        const limit = parsePackagePrice(limitValue);
        const spent = parseAmount(spentValue);
        const extra = parseAmount(extraValue);
        if (limit === null || spent === null || extra === null) return null;

        return { nickname: nickname.trim(), limit, spent, extra, lastUpdate: now };
    }

    // Bringt einen kompletten Zustand (aus einer Sicherung) in die aktuelle Form.
    // Summen werden aus den Getränken neu berechnet, unbekannte Felder entfallen.
    // Tageszahlen folgen der Reihenfolge (Archiv 1, 2, 3 ..., dann der aktuelle Tag):
    // goalTotal, isLastTravelDay und startNewDay verlassen sich darauf.
    function normalizeState(raw, packageType, now = new Date().toISOString()) {
        const source = isPlainObject(raw) ? raw : {};
        const archive = Array.isArray(source.archive)
            ? source.archive.filter(isPlainObject).map((day, index) => normalizeDay({ ...day, day: index + 1 }, index + 1, packageType, now))
            : [];
        return {
            profile: normalizeProfile(source.profile),
            currentDay: normalizeDay({ ...(isPlainObject(source.currentDay) ? source.currentDay : null), day: archive.length + 1 }, archive.length + 1, packageType, now),
            archive,
            companions: normalizeCompanions(source.companions, now),
        };
    }

    // Kennzahlen für Rückfragen und Meldungen ("3 Reisetage, 12 Getränke").
    function backupSummary(state) {
        const source = isPlainObject(state) ? state : {};
        const days = [...(Array.isArray(source.archive) ? source.archive : []), source.currentDay].filter(Boolean);
        return { days: days.length, drinks: aggregateStats(days).totalDrinks };
    }

    function createBackup(state, now = new Date().toISOString()) {
        return {
            format: BACKUP_FORMAT,
            version: BACKUP_VERSION,
            createdAt: now,
            data: normalizeState(state, undefined, now),
        };
    }

    // Dateiname mit lokalem Datum und Uhrzeit, z. B. drink-tracker-sicherung-2027-01-14-0930.json
    function backupFileName(date = new Date()) {
        const pad = (number) => String(number).padStart(2, '0');
        const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
        return `drink-tracker-sicherung-${day}-${pad(date.getHours())}${pad(date.getMinutes())}.json`;
    }

    // Prüft den Text einer Sicherungsdatei. Ergebnis: { ok: true, state, createdAt,
    // summary } oder { ok: false, error } mit einer Meldung für die Anzeige.
    // Wirft nie; eine fremde oder beschädigte Datei verändert nichts.
    function parseBackup(text, now = new Date().toISOString()) {
        const fail = (error) => ({ ok: false, error });

        let parsed;
        try {
            parsed = JSON.parse(String(text ?? '').replace(/^﻿/, ''));
        } catch (error) {
            return fail('Die Datei ist keine lesbare Sicherung (kein gültiges JSON).');
        }

        if (!isPlainObject(parsed) || parsed.format !== BACKUP_FORMAT) {
            return fail('Die Datei ist keine Sicherung des Drink Trackers.');
        }
        if (!Number.isInteger(parsed.version) || parsed.version < 1) {
            return fail('Die Sicherung hat keine gültige Formatversion.');
        }
        if (parsed.version > BACKUP_VERSION) {
            return fail('Die Sicherung stammt aus einer neueren App-Version. Bitte die App zuerst aktualisieren.');
        }

        const data = parsed.data;
        if (!isPlainObject(data) || !isPlainObject(data.profile) || !isPlainObject(data.currentDay) || !Array.isArray(data.archive)) {
            return fail('Die Sicherung ist unvollständig (Profil, aktueller Tag oder Archiv fehlen).');
        }

        const state = normalizeState(data, undefined, now);
        return {
            ok: true,
            state,
            createdAt: typeof parsed.createdAt === 'string' ? parsed.createdAt : null,
            summary: backupSummary(state),
        };
    }

    return {
        PACKAGE_TYPES,
        CSV_COLUMNS,
        BACKUP_FORMAT,
        BACKUP_VERSION,
        parseAmount,
        MAX_DURATION,
        MAX_PACKAGE_PRICE,
        parseWholeNumber,
        parseDuration,
        parsePackagePrice,
        parsePackagePriceInput,
        formatPackagePriceInput,
        normalizeProfile,
        normalizeState,
        parseCompanionPayload,
        backupSummary,
        createBackup,
        backupFileName,
        parseBackup,
        roundMoney,
        safeRatio,
        formatMoney,
        escapeHtml,
        dailyGoal,
        isIncluded,
        sumIncluded,
        sumExtra,
        progress,
        ringProgress,
        goalTotal,
        isLastTravelDay,
        normalizeDay,
        aggregateStats,
        parseDrinksCsv,
    };
});
