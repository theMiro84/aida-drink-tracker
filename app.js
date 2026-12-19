const CONFIG = {
    CURRENCY: '€',
    DEFAULT_NICKNAME: 'Gaston',
    STORAGE_KEY: 'aida_drink_tracker_v1',
};

// Farbklasse je Fortschrittsstatus aus DrinkCalc.progress
const STATUS_CLASS = { safe: 'text-primary', warning: 'text-warning', error: 'text-error' };

let state = {
    profile: {
        name: 'Gast',
        nickname: CONFIG.DEFAULT_NICKNAME,
        duration: 9,
        packagePrice: 240,
    },
    currentDay: null,
    archive: [],
    companions: [],
};

const elements = {};

function renderProfile() {
    document.getElementById('prof-name').value = state.profile.name;
    document.getElementById('prof-nickname').value = state.profile.nickname;
    document.getElementById('prof-duration').value = state.profile.duration;
    document.getElementById('prof-price').value = state.profile.packagePrice;
}

function saveProfileData() {
    const duration = DrinkCalc.parseDuration(document.getElementById('prof-duration').value);
    const packagePrice = DrinkCalc.parsePackagePrice(document.getElementById('prof-price').value);

    // Ohne gültige Reisetage und gültigen Paketpreis lässt sich kein Tagesziel berechnen;
    // dann bleibt das gespeicherte Profil vollständig unverändert.
    if (duration === null || packagePrice === null) {
        alert(
            `Bitte ganze Reisetage (1 bis ${DrinkCalc.MAX_DURATION}) und einen ganzen Paketpreis ` +
                `(1 bis ${DrinkCalc.MAX_PACKAGE_PRICE.toLocaleString('de-DE')} €) angeben.`
        );
        return;
    }

    // Texte werden getrimmt, leere Namen fallen auf die Standardwerte zurück.
    state.profile = DrinkCalc.normalizeProfile({
        name: document.getElementById('prof-name').value,
        nickname: document.getElementById('prof-nickname').value,
        duration,
        packagePrice,
    });

    saveState();
    updateUI();

    // Feedback und Rückkehr zum Dashboard
    if (navigator.vibrate) navigator.vibrate([30, 50, 30]);
    alert('Profil aktualisiert!');
    switchScreen('dashboard');
}

// Hilfsfunktion: Berechnet das dynamische Tagesziel
function getDailyGoal() {
    if (!state.profile) return 0;
    return DrinkCalc.dailyGoal(state.profile.packagePrice, state.profile.duration);
}

// --- 1. STAMMDATEN & CSV PARSER ---
let drinksData = [];
let favorites = [];

async function loadCSVData() {
    try {
        const response = await fetch('data/getraenke.csv');
        if (!response.ok) throw new Error(`HTTP Fehler! Status: ${response.status}`);

        const csvText = await response.text();
        drinksData = DrinkCalc.parseDrinksCsv(csvText);
    } catch (error) {
        drinksData = [];
        if (error.name === 'DrinksCsvError') {
            // Die CSV wird als Ganzes verweigert; die Konsole nennt jede fehlerhafte Zeile.
            console.error(error.message);
            alert('Die Getränkeliste (data/getraenke.csv) ist fehlerhaft und wurde nicht geladen. Details stehen in der Konsole.');
            return;
        }
        console.error('Fehler beim Laden der CSV:', error);
        alert('Konnte Getränkedaten nicht laden. Bitte Live Server nutzen.');
    }
}

// --- 1. DATEN-NORMALISIERUNG & ZENTRALE BERECHNUNG ---
// Die Rechenlogik liegt in calc.js (DrinkCalc) und ist dort getestet.
function normalizeDay(dayData, fallbackDayNumber = 1) {
    return DrinkCalc.normalizeDay(dayData, fallbackDayNumber);
}

// Paket-Erreichung (nur Getränke aus dem Paket)
function calculateTotal(drinks) {
    return DrinkCalc.sumIncluded(drinks);
}

// Zuzahlung (Getränke außerhalb des Pakets)
function calculateTotalExtra(drinks) {
    return DrinkCalc.sumExtra(drinks);
}

function createNewDay(dayNumber) {
    return normalizeDay({ day: dayNumber });
}

// --- 2. AGGREGATION FÜR SPÄTERE AUSWERTUNGEN ---

function getAggregatedStats() {
    return DrinkCalc.aggregateStats([...state.archive, state.currentDay]);
}

// --- 3. STATE MANAGEMENT ---

function loadState() {
    try {
        const savedData = localStorage.getItem(CONFIG.STORAGE_KEY);
        if (savedData) {
            const parsedData = JSON.parse(savedData);

            // Beschädigte oder alte Daten bringt der Rechenkern in die aktuelle Form
            // (Reisetage ganzzahlig ab 1, Mitreisende gültig, alte IDs migriert).
            Object.assign(state, DrinkCalc.normalizeState(parsedData));
        } else {
            state.currentDay = createNewDay(1);
        }
    } catch (error) {
        console.warn('Defekte lokale Daten gefunden, starte sauber neu:', error);
        state.currentDay = createNewDay(1);
        state.archive = [];
    }
    saveState();
}

function saveState() {
    try {
        localStorage.setItem(CONFIG.STORAGE_KEY, JSON.stringify(state));
    } catch (error) {
        console.error('Fehler beim Speichern der Daten:', error);
    }
}

// --- 4. AKTIONEN ---

function addDrink(drink) {
    if (!drink || !drink.name) return;

    state.currentDay.drinks.push({
        id: String(drink.id || 'custom'),
        name: String(drink.name),
        category: String(drink.category || 'Sonstiges'),
        price: DrinkCalc.parseAmount(drink.price) ?? 0,
        isNonAlcoholic: drink.isNonAlcoholic === true,
        isAI: drink.isAI === true,
        isF: drink.isF === true,
        timestamp: new Date().toISOString(),
    });

    state.currentDay.total = calculateTotal(state.currentDay.drinks);
    state.currentDay.totalExtra = calculateTotalExtra(state.currentDay.drinks);

    saveState();
    updateUI();
}

// Betrag, der am Tagesziel gemessen wird (Abreisetag: mit Tag 1 verrechnet).
function getGoalTotal() {
    return DrinkCalc.goalTotal(state.archive, state.currentDay);
}

function isLastTravelDay() {
    return DrinkCalc.isLastTravelDay(state.currentDay, state.profile.duration);
}

function undoLastDrink() {
    if (state.currentDay.drinks.length > 0) {
        state.currentDay.drinks.pop();

        state.currentDay.total = calculateTotal(state.currentDay.drinks);
        state.currentDay.totalExtra = calculateTotalExtra(state.currentDay.drinks);

        saveState();
        updateUI();
        return;
    }

    if (state.currentDay.drinks.length === 0 && state.archive.length > 0) {
        if (confirm(`Möchtest du Tag ${state.archive[state.archive.length - 1].day} wieder aus dem Archiv holen und bearbeiten?`)) {
            const previousDay = state.archive.pop();

            state.currentDay = previousDay;

            saveState();
            updateUI();
        }
    }
}

function startNewDay() {
    if (state.currentDay.isDeparture) return;
    const departure = isLastTravelDay();
    const message = departure
        ? `Abreisetag starten?\nEr wird mit Tag 1 verrechnet, damit An- und Abreise zusammen einen vollen Tag ergeben.${
              state.currentDay.drinks.length === 0 ? `\nTag ${state.currentDay.day} hat keine Einträge.` : ''
          }`
        : state.currentDay.drinks.length === 0
            ? `Tag ${state.currentDay.day} hat keine Einträge. Trotzdem abschließen und neuen Tag starten?`
            : `Möchtest du Tag ${state.currentDay.day} wirklich abschließen?\nEin neuer, leerer Tag wird gestartet.`;

    if (confirm(message)) {
        state.archive.push(JSON.parse(JSON.stringify(state.currentDay)));

        state.currentDay = normalizeDay({ day: state.currentDay.day + 1, ...(departure ? { isDeparture: true } : {}) });

        saveState();
        updateUI();
    }
}

function formatCurrency(amount) {
    return DrinkCalc.formatMoney(amount, CONFIG.CURRENCY);
}

function initSearch() {
    const searchInput = document.getElementById('drink-search');
    const clearBtn = document.getElementById('clear-search');
    if (!searchInput) return;

    // Suchmodus aktiv, solange das Feld fokussiert ist ODER eine Eingabe steht.
    // Im Suchmodus (CSS: body.is-searching) treten Ring, Favoriten und die
    // Bottom-Nav zurück, damit die Treffer den ganzen Raum über der Tastatur
    // bekommen – kein Einklemmen, kein Höhensprung.
    function updateSearchMode() {
        const active = document.activeElement === searchInput || searchInput.value.trim() !== '';
        document.body.classList.toggle('is-searching', active);
    }

    function applyFilter(term) {
        const categories = document.querySelectorAll('#category-list .category-item');
        categories.forEach((category) => {
            const drinks = category.querySelectorAll('.drink-card');
            let hasVisibleDrink = false;

            drinks.forEach((drink) => {
                const nameNode = drink.querySelector('.drink-card-name');
                if (!nameNode) return;
                const matches = nameNode.textContent.toLowerCase().includes(term);
                drink.hidden = !matches;
                if (matches) hasVisibleDrink = true;
            });

            // <details>-Element: native Attribute statt Inline-Styles.
            // Solange Treffer da sind, offen halten (auch bei leerem Feld im
            // Suchmodus) – vermeidet das ruckartige Zuklappen der langen Liste.
            category.hidden = !hasVisibleDrink;
            category.open = hasVisibleDrink;
        });
    }

    searchInput.addEventListener('input', (e) => {
        applyFilter(e.target.value.toLowerCase());
        updateSearchMode();
    });

    searchInput.addEventListener('focus', updateSearchMode);
    searchInput.addEventListener('blur', updateSearchMode);

    if (clearBtn) {
        clearBtn.addEventListener('click', () => {
            searchInput.value = '';
            // Liste in den ruhigen Ausgangszustand zurücksetzen: alles sichtbar,
            // Akkordeon geschlossen. Kein Refokus -> Tastatur schliesst sich.
            document.querySelectorAll('#category-list .drink-card').forEach((d) => (d.hidden = false));
            document.querySelectorAll('#category-list .category-item').forEach((c) => {
                c.hidden = false;
                c.open = false;
            });
            updateSearchMode();
            window.scrollTo({ top: 0 });
        });
    }
}

let isOverviewVisible = false;

function switchScreen(screenId) {
    document.querySelectorAll('.screen').forEach((s) => s.classList.add('hidden'));
    document.getElementById(`view-${screenId}`).classList.remove('hidden');

    document.querySelectorAll('.nav-item').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.screen === screenId);
    });

    isOverviewVisible = screenId === 'dashboard';

    if (isOverviewVisible) renderOverview(true);
    if (screenId === 'tag') renderDayRing(true);
    if (screenId === 'history') renderHistory();
}

// Fortschrittsringe: Der Bogen (index.html, .ring-arc) hängt an einem einzigen
// Wert, dem absoluten Winkel --a (ungedeckelt). Alles andere leitet das CSS ab.
// Die Füllanimation läuft hier als ein Tween dieses einen Werts.
const RING_TWEEN_MS = 1000;
const ringStates = new WeakMap();

function setRingAngle(el, status, target, fromZero) {
    const angle = Number.isFinite(target) && target > 0 ? target : 0;
    const ring = ringStates.get(el) || { value: 0, frame: 0 };
    ringStates.set(el, ring);
    cancelAnimationFrame(ring.frame);
    if (fromZero) ring.value = 0;

    el.dataset.status = status;
    el.dataset.angle = String(Math.round(angle));

    const paint = (value) => {
        ring.value = value;
        el.style.setProperty('--a', value.toFixed(2));
        el.classList.toggle('ring-idle', value <= 0);
    };

    const from = ring.value;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduceMotion || Math.abs(angle - from) < 0.01) {
        paint(angle);
        return;
    }
    paint(from);
    const start = performance.now();
    const step = (now) => {
        const t = Math.min((now - start) / RING_TWEEN_MS, 1);
        paint(from + (angle - from) * (1 - Math.pow(1 - t, 3)));
        if (t < 1) ring.frame = requestAnimationFrame(step);
    };
    ring.frame = requestAnimationFrame(step);
}

// Zuzahlung: Getränk außerhalb des Pakets (eine Regel für alle Ansichten).
function isExtraDrink(drink) {
    return !DrinkCalc.isIncluded(drink);
}

// Kennzeichen Zuzahlung in Listen: Münze und Wort, bewusst außerhalb des
// Getränkenamens (die Suche liest nur `.drink-card-name`).
function extraLabelHtml() {
    return '<span class="extra-label"><span class="material-symbols-outlined" aria-hidden="true">toll</span>Zuzahlung</span>';
}

function renderOverview(replay = false) {
    const stats = getAggregatedStats();

    const limit = state.profile.packagePrice;
    const spent = stats.grandTotal; // Nur AI-Getränke
    const extra = stats.grandTotalExtra; // Zuzahlungen
    const overall = DrinkCalc.progress(spent, limit);
    const remaining = overall.remaining;
    const percentage = overall.ratio;
    const ringState = DrinkCalc.ringProgress(spent, limit);

    document.getElementById('grand-total-display').textContent = formatCurrency(spent);

    const statsExtraEl = document.getElementById('stats-extra');
    if (statsExtraEl) statsExtraEl.textContent = formatCurrency(extra);

    const statsRemainingEl = document.getElementById('stats-remaining');
    if (statsRemainingEl) statsRemainingEl.textContent = formatCurrency(remaining);

    const ring = document.getElementById('overall-progress-ring');
    if (ring) setRingAngle(ring, overall.status, ringState.angle, replay);

    const badge = document.getElementById('status-badge');
    if (badge) {
        badge.className = percentage >= 1 ? 'badge-blue' : 'badge-amber';
        badge.textContent = `${ringState.percent}% erreicht`;
    }

    document.getElementById('total-drinks-count').textContent = `Gesamtanzahl: ${stats.totalDrinks}`;

    const topList = document.getElementById('top-drinks-list');
    if (!topList) return;
    topList.innerHTML = '';

    const topDrinks = Object.values(stats.byDrink)
        .sort((a, b) => b.count - a.count)
        .slice(0, 4);

    topDrinks.forEach((drink) => {
        const item = document.createElement('div');
        item.className = drink.isExtra ? 'drink-card is-extra' : 'drink-card';
        const iconName = getMaterialIcon(drink.category || '');

        item.innerHTML = `
            <div class="drink-card-main">
                <div class="category-icon-wrapper-sm">
                 <span class="material-symbols-outlined">${iconName}</span>
                </div>
            <div class="drink-card-info">
                <span class="drink-card-name">${DrinkCalc.escapeHtml(drink.latestName)}</span>
                <span class="drink-card-sub">${drink.count}x bestellt</span>
                ${drink.isExtra ? extraLabelHtml() : ''}
            </div>
        </div>
        <span class="drink-card-value">${formatCurrency(drink.totalSpent)}</span>
        `;

        topList.appendChild(item);
    });

    renderSocialTable();
}

function updateFavorites() {
    const stats = getAggregatedStats();

    const topStatDrinks = Object.values(stats.byDrink)
        .sort((a, b) => b.count - a.count)
        .slice(0, 4);

    favorites = [];

    topStatDrinks.forEach((statDrink) => {
        const originalDrink = drinksData.find((d) => d.id === statDrink.id);
        if (originalDrink) {
            favorites.push(originalDrink);
        }
    });
}

function renderFavorites() {
    const grid = document.getElementById('fav-grid');
    const section = document.querySelector('.favorites-section');
    if (!grid || !section) return;

    grid.innerHTML = '';

    if (favorites.length === 0) {
        section.classList.add('hidden');
        return;
    }

    section.classList.remove('hidden');
    favorites.forEach((drink) => {
        const btn = document.createElement('button');
        const isExtra = isExtraDrink(drink);
        btn.className = isExtra ? 'fav-card is-extra' : 'fav-card';

        const extraCoin = isExtra
            ? '<span class="material-symbols-outlined fav-coin" role="img" aria-label="Zuzahlung">toll</span>'
            : '';

        btn.innerHTML = `
            <span class="fav-name">${DrinkCalc.escapeHtml(drink.name)}</span>
            <span class="fav-price">${formatCurrency(drink.price)}${extraCoin}</span>
        `;

        btn.addEventListener('click', (e) => {
            const target = e.currentTarget;
            target.classList.add('tap-flash');
            if (navigator.vibrate) navigator.vibrate(40);

            setTimeout(() => {
                addDrink(drink);
            }, 150);
        });

        grid.appendChild(btn);
    });
}

function renderDrinkList(drinksToRender = drinksData) {
    const container = document.getElementById('category-list');
    if (!container) return;

    container.innerHTML = '';

    if (drinksToRender.length === 0) {
        container.innerHTML = '<div class="empty-state">Keine Getränke gefunden.</div>';
        return;
    }

    const sortedDrinks = [...drinksToRender].sort((a, b) => a.name.localeCompare(b.name));

    const categoryDiv = document.createElement('details');
    categoryDiv.className = 'category-item';

    categoryDiv.innerHTML = `
        <summary class="category-header">
            <div class="category-brand">
                <div class="category-icon-wrapper">
                    <span class="material-symbols-outlined">menu_book</span>
                </div>
                <span class="font-headline category-title">Getränke von A bis Z</span>
            </div>
            <span class="material-symbols-outlined">expand_more</span>
        </summary>
        <div class="category-content"></div>
    `;

    const contentDiv = categoryDiv.querySelector('.category-content');

    sortedDrinks.forEach((drink) => {
        const drinkDiv = document.createElement('div');
        const isExtra = isExtraDrink(drink);
        drinkDiv.className = isExtra ? 'drink-card is-extra' : 'drink-card';

        drinkDiv.innerHTML = `
            <div class="drink-card-main">
              <div class="drink-card-info">
                <span class="drink-card-name">${DrinkCalc.escapeHtml(drink.name)}</span>
                ${isExtra ? extraLabelHtml() : ''}
              </div>
            </div>
            <span class="drink-card-value">${formatCurrency(drink.price)}</span>
        `;

        drinkDiv.addEventListener('click', (e) => {
            const target = e.currentTarget;
            target.classList.add('tap-flash');
            if (navigator.vibrate) navigator.vibrate(40);

            setTimeout(() => {
                target.classList.remove('tap-flash');
                addDrink(drink);
            }, 150);
        });

        contentDiv.appendChild(drinkDiv);
    });

    container.appendChild(categoryDiv);
}

let currentHistoryFilter = 'heute'; // globaler State für den Tab

function initHistoryFilters() {
    const tabs = document.querySelectorAll('#view-history .tab-item');
    if (!tabs.length) return;

    tabs.forEach((tab) => {
        tab.addEventListener('click', (e) => {
            // Optisches Highlighting der Tabs
            tabs.forEach((t) => t.classList.remove('active'));
            e.target.classList.add('active');

            // Filter-Wert setzen
            const text = e.target.textContent.toLowerCase();
            if (text.includes('heute')) currentHistoryFilter = 'heute';
            else if (text.includes('alle')) currentHistoryFilter = 'alle';
            else if (text.includes('alkoholisch')) currentHistoryFilter = 'alkohol';

            renderHistory();
        });
    });
}

function renderHistory() {
    const container = document.getElementById('history-groups-container');
    if (!container) return;
    container.innerHTML = '';

    let drinksToRender = [];
    let groupingMode = 'time';

    if (currentHistoryFilter === 'heute') {
        drinksToRender = [...state.currentDay.drinks];
        groupingMode = 'time';
    } else if (currentHistoryFilter === 'alkohol') {
        drinksToRender = state.currentDay.drinks.filter((d) => d.isNonAlcoholic === false);
        groupingMode = 'time';
    } else if (currentHistoryFilter === 'alle') {
        const allDays = [...state.archive, state.currentDay].filter(Boolean);
        allDays.forEach((day) => {
            const label = day.isDeparture ? 'Abreisetag (verrechnet mit Tag 1)' : `Tag ${day.day}`;
            day.drinks.forEach((d) => (d._dayLabel = label));
        });
        drinksToRender = allDays.flatMap((day) => day.drinks);
        groupingMode = 'day';
    }

    if (drinksToRender.length === 0) {
        container.innerHTML = '<p class="empty-state">Keine Getränke in dieser Ansicht.</p>';
        updateSummaryCard();
        return;
    }

    drinksToRender.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));

    const groups = {};
    if (groupingMode === 'time') {
        groups['Nacht'] = [];
        groups['Abend'] = [];
        groups['Nachmittag'] = [];
        groups['Vormittag'] = [];
        drinksToRender.forEach((drink) => {
            const group = getTimeGroupName(drink.timestamp);
            groups[group].push(drink);
        });
    } else {
        drinksToRender.forEach((drink) => {
            const group = drink._dayLabel || 'Unbekannt';
            if (!groups[group]) groups[group] = [];
            groups[group].push(drink);
        });
    }

    const groupNames = groupingMode === 'time' ? ['Nacht', 'Abend', 'Nachmittag', 'Vormittag'] : Object.keys(groups);

    groupNames.forEach((groupName) => {
        const groupDrinks = groups[groupName];
        if (!groupDrinks || groupDrinks.length === 0) return;

        const groupDiv = document.createElement('div');
        groupDiv.className = 'history-group';
        groupDiv.innerHTML = `<div class="history-group-label">${groupName}</div>`;

        groupDrinks.forEach((entry) => {
            const time = new Date(entry.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

            const card = document.createElement('div');
            const isExtra = isExtraDrink(entry);
            card.className = isExtra ? 'drink-card is-extra' : 'drink-card';
            const iconName = getMaterialIcon(entry.category);

            card.innerHTML = `
                <div class="drink-card-main">
                    <div class="category-icon-wrapper-sm">
                        <span class="material-symbols-outlined">${iconName}</span>
                    </div>
                    <div class="drink-card-info">
                        <span class="drink-card-name">${DrinkCalc.escapeHtml(entry.name)}</span>
                        <span class="drink-card-sub">${time} Uhr</span>
                        ${isExtra ? extraLabelHtml() : ''}
                    </div>
                </div>
                <span class="drink-card-value">${formatCurrency(entry.price)}</span>
                `;
            groupDiv.appendChild(card);
        });

        container.appendChild(groupDiv);
    });

    updateSummaryCard();
}

function updateSummaryCard() {
    const alcoholicCount = state.currentDay.drinks.filter((d) => !d.isNonAlcoholic).length;
    // Das Budget (Betrag und Balken) rechnet am Abreisetag wie der Ring mit Tag 1; die Anzahlen zählen nur heute.
    updateSummary(state.currentDay.drinks.length, alcoholicCount, getGoalTotal());
}

function getTimeGroupName(timestamp) {
    const hour = new Date(timestamp).getHours();
    if (hour >= 6 && hour < 12) return 'Vormittag';
    if (hour >= 12 && hour < 18) return 'Nachmittag';
    if (hour >= 18 && hour < 24) return 'Abend';
    return 'Nacht';
}

function updateSummary(count, alcoholicCount, total) {
    document.getElementById('summary-count').textContent = count;
    document.getElementById('summary-alcohol-count').textContent = alcoholicCount;
    document.getElementById('summary-budget-total').textContent = formatCurrency(total);

    const goal = getDailyGoal();
    const percentage = DrinkCalc.progress(total, goal).ratio * 100;
    document.getElementById('summary-budget-fill').style.width = `${percentage}%`;
}

// --- 5. SOCIAL SYNC (QR VORBEREITUNG) ---

// Generiert das minimale Array für den eigenen QR-Code
function getSocialPayload() {
    const stats = getAggregatedStats();
    // Format: [Nickname, Limit, AI-Gesamt, Zuzahlung]
    const payload = [
        state.profile.nickname || state.profile.name,
        state.profile.packagePrice,
        Number(stats.grandTotal.toFixed(2)),
        Number(stats.grandTotalExtra.toFixed(2)),
    ];
    return JSON.stringify(payload);
}

// Verarbeitet einen gescannten String und speichert den Freund
function processScannedCompanion(jsonString) {
    try {
        const companion = DrinkCalc.parseCompanionPayload(jsonString);
        if (companion) {
            // Vorhandenen Freund updaten oder neu hinzufügen
            const index = state.companions.findIndex((c) => c.nickname === companion.nickname);
            if (index >= 0) {
                state.companions[index] = companion;
            } else {
                state.companions.push(companion);
            }

            saveState();
            if (isOverviewVisible) renderOverview();
            return true;
        }
    } catch (e) {
        console.error('Fehler beim Verarbeiten der QR-Daten:', e);
    }
    return false;
}

// Rendert die Tabelle im Dashboard
function renderSocialTable() {
    const section = document.querySelector('.social-section');
    const tableWrapper = document.getElementById('social-table-wrapper');
    const tbody = document.getElementById('social-ranking-body');

    if (!section || !tbody || !tableWrapper) return;

    section.classList.remove('hidden');

    if (state.companions.length === 0) {
        tableWrapper.classList.add('hidden');
        return;
    }

    tableWrapper.classList.remove('hidden');
    tbody.innerHTML = '';

    const stats = getAggregatedStats();
    const allUsers = [
        {
            nickname: (state.profile.nickname || 'Ich') + ' (Du)',
            limit: state.profile.packagePrice,
            spent: stats.grandTotal,
            isMe: true,
        },
        ...state.companions,
    ];

    allUsers.sort((a, b) => b.spent - a.spent);

    allUsers.forEach((user) => {
        const statusClass = STATUS_CLASS[DrinkCalc.progress(user.spent, user.limit).status];
        const percent = DrinkCalc.ringProgress(user.spent, user.limit).percent;

        const tr = document.createElement('tr');
        if (user.isMe) tr.classList.add('is-me');

        tr.innerHTML = `
            <td class="font-bold">${DrinkCalc.escapeHtml(user.nickname)}</td>
            <td class="text-right">${formatCurrency(user.spent)}</td>
            <td class="text-right font-bold ${statusClass}">${percent}%</td>
        `;
        tbody.appendChild(tr);
    });
}

// --- 6. MODAL & SCANNER LOGIK ---

let html5QrCode = null;
let isScanning = false;

function openSyncModal() {
    document.getElementById('sync-modal').classList.remove('hidden');
    renderMyQRCode();
    switchSyncTab('show');
}

function closeSyncModal() {
    document.getElementById('sync-modal').classList.add('hidden');
    stopScanner(); // Kamera hart ausschalten beim Schließen
}

function switchSyncTab(tab) {
    const showTabBtn = document.getElementById('tab-show-qr');
    const scanTabBtn = document.getElementById('tab-scan-qr');
    const showContainer = document.getElementById('qr-show-container');
    const scanContainer = document.getElementById('qr-scan-container');

    if (tab === 'show') {
        showTabBtn.classList.add('active');
        scanTabBtn.classList.remove('active');
        showContainer.classList.remove('hidden');
        scanContainer.classList.add('hidden');
        stopScanner(); // Kamera ausmachen, wenn wir auf "Mein Code" wechseln
    } else {
        showTabBtn.classList.remove('active');
        scanTabBtn.classList.add('active');
        showContainer.classList.add('hidden');
        scanContainer.classList.remove('hidden');
        // Wir starten NICHT automatisch. Der User soll den Button drücken.
    }
}

function renderMyQRCode() {
    const canvas = document.getElementById('my-qr-code');
    if (!canvas || typeof qrcode === 'undefined') return;

    try {
        const payload = getSocialPayload();

        // Umlaute im Spitznamen brauchen UTF-8; Fehlerkorrektur-Stufe M.
        qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8'];
        const qr = qrcode(0, 'M');
        qr.addData(payload);
        qr.make();

        // Weißer Rand von 4 Feldern, damit Scanner den Code sicher erkennen.
        const quietZone = 4;
        const modules = qr.getModuleCount() + quietZone * 2;
        const cell = Math.max(1, Math.floor(500 / modules));
        canvas.width = modules * cell;
        canvas.height = modules * cell;

        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = '#004e8b';
        for (let row = 0; row < qr.getModuleCount(); row += 1) {
            for (let col = 0; col < qr.getModuleCount(); col += 1) {
                if (qr.isDark(row, col)) ctx.fillRect((col + quietZone) * cell, (row + quietZone) * cell, cell, cell);
            }
        }
    } catch (err) {
        console.error('Fehler beim QR-Rendering:', err);
    }
}

function toggleScanner() {
    if (isScanning) {
        stopScanner();
    } else {
        startScanner();
    }
}

function startScanner() {
    if (!html5QrCode) {
        html5QrCode = new Html5Qrcode('qr-reader'); // Profi-API ohne UI
    }

    const btn = document.getElementById('toggle-scan-btn');
    btn.innerHTML = `<span class="material-symbols-outlined">hourglass_empty</span> Starte...`;
    btn.disabled = true;

    // Direkt die Rückkamera (environment) anfordern
    html5QrCode
        .start(
            { facingMode: 'environment' },
            {
                fps: 10,
                // Flaches 4:3-Bild statt Hochformat, damit der Stopp-Button im Modal sichtbar bleibt.
                aspectRatio: 4 / 3,
                qrbox: (width, height) => {
                    const edge = Math.floor(Math.min(width, height) * 0.75);
                    return { width: edge, height: edge };
                },
            },
            onScanSuccess,
            onScanFailure,
        )
        .then(() => {
            isScanning = true;
            btn.disabled = false;
            btn.classList.add('text-error'); // Rote Schrift signalisiert "Abbrechen"
            btn.innerHTML = `<span class="material-symbols-outlined">stop_circle</span> Scannen stoppen`;
        })
        .catch((err) => {
            console.error('Kamerafehler:', err);
            btn.disabled = false;
            btn.innerHTML = `<span class="material-symbols-outlined">photo_camera</span> Kamera starten`;
            alert('Fehler beim Kamerazugriff. Berechtigung erteilt?');
        });
}

function stopScanner() {
    if (html5QrCode && isScanning) {
        html5QrCode
            .stop()
            .then(() => {
                isScanning = false;
                const btn = document.getElementById('toggle-scan-btn');
                if (btn) {
                    btn.classList.remove('text-error');
                    btn.innerHTML = `<span class="material-symbols-outlined">photo_camera</span> Kamera starten`;
                }
            })
            .catch((err) => console.error('Fehler beim Stoppen:', err));
    }
}

function onScanSuccess(decodedText) {
    // Sobald wir was finden, sofort Kamera ausmachen
    stopScanner();

    const success = processScannedCompanion(decodedText);
    if (success) {
        if (navigator.vibrate) navigator.vibrate([30, 50, 30]);
        alert('Gast erfolgreich aktualisiert!');
        closeSyncModal();
        renderSocialTable();
    } else {
        alert('Ungültiger Code!');
    }
}

function onScanFailure() {
    // Ignorieren, passiert bei jedem Frame ohne QR Code
}

function renderDayRing(replay = false) {
    const total = getGoalTotal();
    const goal = getDailyGoal();
    const ring = document.getElementById('progress-ring');
    if (ring) setRingAngle(ring, DrinkCalc.progress(total, goal).status, DrinkCalc.ringProgress(total, goal).angle, replay);
}

function updateUI() {
    if (elements.dayLabel) elements.dayLabel.textContent = state.currentDay.isDeparture ? 'Abreise' : `Tag ${state.currentDay.day}`;
    elements.totalAmount.textContent = formatCurrency(state.currentDay.total);

    const canUndoDrink = state.currentDay.drinks.length > 0;
    const canRestoreDay = state.currentDay.drinks.length === 0 && state.archive.length > 0;

    elements.undoBtn.disabled = !(canUndoDrink || canRestoreDay);

    updateFavorites();
    renderFavorites();

    renderHistory();
    if (isOverviewVisible) renderOverview();

    renderDayRing();

    if (elements.nextDayBtn) {
        const label = elements.nextDayBtn.firstChild;
        if (label && label.nodeType === Node.TEXT_NODE) label.textContent = isLastTravelDay() ? 'Abreisetag starten\n' : 'Nächster Tag\n';
        elements.nextDayBtn.disabled = state.currentDay.isDeparture === true;
    }

    const today = DrinkCalc.progress(getGoalTotal(), getDailyGoal());
    const remaining = today.remaining;
    const limitInfo = document.getElementById('limit-info');
    if (limitInfo) {
        limitInfo.textContent = `Limit verbleibend: ${formatCurrency(remaining)}`;
        if (state.currentDay.isDeparture) {
            limitInfo.innerHTML += `<span class="limit-extra">Mit Tag 1 verrechnet: ${formatCurrency(getGoalTotal())} von ${formatCurrency(getDailyGoal())}</span>`;
        }
        if (state.currentDay.totalExtra > 0) {
            limitInfo.innerHTML += `<span class="limit-extra">Zuzahlung heute: ${formatCurrency(state.currentDay.totalExtra)}</span>`;
        }
    }
}

function getMaterialIcon(category) {
    const catLower = category.toLowerCase();

    if (catLower.includes('bier')) return 'sports_bar';
    if (catLower.includes('wein') || catLower.includes('sekt') || catLower.includes('champagner')) return 'wine_bar';
    if (catLower.includes('kaffee') || catLower.includes('tee')) return 'coffee';
    if (catLower.includes('cocktail') || catLower.includes('sprizz') || catLower.includes('mix')) return 'local_bar';
    if (
        catLower.includes('alkoholfrei') ||
        catLower.includes('softdrink') ||
        catLower.includes('wasser') ||
        catLower.includes('saft')
    )
        return 'local_drink';

    // Fallback
    return 'liquor';
}

function resetApp() {
    const confirmFirst = confirm('Möchtest du wirklich ALLE Daten löschen? Dies kann nicht rückgängig gemacht werden.');
    if (!confirmFirst) return;

    localStorage.removeItem(CONFIG.STORAGE_KEY);

    state.archive = [];
    state.currentDay = createNewDay(1);

    saveState();
    updateUI();

    switchScreen('tag');

    alert('App wurde erfolgreich zurückgesetzt.');
}

// --- DATENSICHERUNG (Export und Import im Reiter Historie) ---
// Aufbau und Prüfung der Sicherungsdatei liegen in calc.js (DrinkCalc).

// Mehr passt ohnehin nicht in den Browser-Speicher; größere Dateien sind keine Sicherung.
const BACKUP_MAX_BYTES = 5 * 1024 * 1024;

// Meldungen erscheinen als reiner Text (textContent), nie als HTML.
function setBackupStatus(message, isError = false) {
    const status = document.getElementById('backup-status');
    if (!status) return;
    status.textContent = message;
    status.classList.toggle('text-error', isError);
}

function describeBackup(summary) {
    const days = summary.days === 1 ? '1 Reisetag' : `${summary.days} Reisetage`;
    const drinks = summary.drinks === 1 ? '1 Getränk' : `${summary.drinks} Getränke`;
    return `${days}, ${drinks}`;
}

function formatBackupDate(isoString) {
    const date = new Date(isoString || '');
    if (Number.isNaN(date.getTime())) return 'unbekanntem Datum';
    return date.toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function downloadBackupFile(text, fileName) {
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Schreibt den aktuellen Stand in eine Datei. Auf dem iPhone läuft das über
// "Teilen" (dort z. B. "In Dateien sichern"), weil Apps auf dem
// Startbildschirm keine Downloads anbieten; sonst als normaler Download.
async function exportBackup() {
    const backup = DrinkCalc.createBackup(state);
    const text = JSON.stringify(backup, null, 2);
    const fileName = DrinkCalc.backupFileName(new Date());
    const summary = describeBackup(DrinkCalc.backupSummary(backup.data));

    try {
        const file = new File([text], fileName, { type: 'application/json' });
        if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
            // Nur die Datei teilen: Ein Titel oder Text würde auf manchen Geräten als zweite Textdatei landen.
            await navigator.share({ files: [file] });
            setBackupStatus(`Sicherung übergeben (${summary}). Bitte an einem sicheren Ort ablegen.`);
            return;
        }
    } catch (error) {
        if (error && error.name === 'AbortError') {
            setBackupStatus('Sicherung abgebrochen. Es wurde keine Datei erstellt.', true);
            return;
        }
        // Teilen nicht möglich: weiter mit dem Download.
    }

    try {
        downloadBackupFile(text, fileName);
        setBackupStatus(`Sicherung erstellt: ${fileName} (${summary}).`);
    } catch (error) {
        console.error('Fehler beim Erstellen der Sicherung:', error);
        setBackupStatus('Die Sicherung konnte nicht erstellt werden.', true);
    }
}

// Prüft den Inhalt einer Sicherungsdatei und ersetzt nach Rückfrage den
// aktuellen Stand. Ungültige Dateien ändern nichts.
function applyBackupText(text) {
    const result = DrinkCalc.parseBackup(text);
    if (!result.ok) {
        setBackupStatus(result.error, true);
        return false;
    }

    const current = describeBackup(DrinkCalc.backupSummary(state));
    const incoming = describeBackup(result.summary);
    const question =
        `Sicherung vom ${formatBackupDate(result.createdAt)} einspielen?\n\n` +
        `Inhalt der Sicherung: ${incoming}.\n` +
        `Der aktuelle Stand auf diesem Gerät (${current}) wird dabei ersetzt.`;
    if (!confirm(question)) {
        setBackupStatus('Einspielen abgebrochen. Es wurde nichts geändert.');
        return false;
    }

    state.profile = result.state.profile;
    state.currentDay = result.state.currentDay;
    state.archive = result.state.archive;
    state.companions = result.state.companions;

    saveState();
    updateUI();
    setBackupStatus(`Sicherung eingespielt (${incoming}).`);
    return true;
}

function importBackupFile(file) {
    if (!file) return;
    if (file.size > BACKUP_MAX_BYTES) {
        setBackupStatus('Die Datei ist zu groß für eine Sicherung des Drink Trackers.', true);
        return;
    }

    const reader = new FileReader();
    reader.onload = () => applyBackupText(String(reader.result));
    reader.onerror = () => setBackupStatus('Die Datei konnte nicht gelesen werden.', true);
    reader.readAsText(file);
}

function initBackup() {
    const fileInput = document.getElementById('backup-import-file');

    document.getElementById('backup-export-btn')?.addEventListener('click', exportBackup);
    document.getElementById('backup-import-btn')?.addEventListener('click', () => fileInput?.click());
    fileInput?.addEventListener('change', () => {
        importBackupFile(fileInput.files[0]);
        // Zurücksetzen, damit dieselbe Datei erneut gewählt werden kann.
        fileInput.value = '';
    });

    // Bittet den Browser, den Speicher dieser App nicht von sich aus zu leeren.
    // Eine Zusage ist das nicht; die Datei-Sicherung bleibt der eigentliche Schutz.
    try {
        navigator.storage?.persist?.()?.catch?.(() => {});
    } catch (error) {
        // Ohne diese Funktion läuft die App unverändert weiter.
    }
}

async function init() {
    await loadCSVData();
    loadState();

    elements.totalAmount = document.getElementById('total-amount');
    elements.dayLabel = document.getElementById('day-label');

    elements.undoBtn = document.getElementById('undo-btn');
    elements.nextDayBtn = document.getElementById('next-day-btn');

    elements.undoBtn.addEventListener('click', undoLastDrink);
    elements.nextDayBtn.addEventListener('click', startNewDay);

    document.getElementById('reset-app-btn')?.addEventListener('click', resetApp);

    document.querySelectorAll('.nav-item').forEach((btn) => {
        btn.addEventListener('click', (e) => {
            const navItem = e.target.closest('.nav-item');
            if (navItem && navItem.dataset.screen) {
                switchScreen(navItem.dataset.screen);
            }
        });
    });

    document.getElementById('profile-open-btn').addEventListener('click', () => {
        renderProfile();
        switchScreen('profile');
    });

    document.getElementById('save-profile-btn').addEventListener('click', saveProfileData);

    initSearch();
    initHistoryFilters();
    initBackup();

    // Modal & QR Events binden
    document.getElementById('open-sync-btn')?.addEventListener('click', openSyncModal);
    document.getElementById('close-sync-btn')?.addEventListener('click', closeSyncModal);
    document.getElementById('tab-show-qr')?.addEventListener('click', () => switchSyncTab('show'));
    document.getElementById('tab-scan-qr')?.addEventListener('click', () => switchSyncTab('scan'));
    document.getElementById('toggle-scan-btn')?.addEventListener('click', toggleScanner);

    renderDrinkList();
    updateUI();
}

// Offline-Betrieb: Der Service Worker (sw.js) speichert die App auf dem Gerät.
// Übernimmt eine neue Version, wird die Seite einmal neu geladen. Der Zustand
// liegt in localStorage und geht dabei nicht verloren.
function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;

    const hadController = Boolean(navigator.serviceWorker.controller);
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
        // Beim allerersten Start gibt es noch keine alte Version, die ersetzt wird.
        if (!hadController || reloading) return;
        reloading = true;
        window.location.reload();
    });

    navigator.serviceWorker.register('sw.js').catch((err) => console.warn('Offline-Modus nicht verfügbar:', err));
}

registerServiceWorker();
init().catch((err) => console.error('Kritischer Fehler beim Start:', err));
