'use strict';

const SOURCE = 'parcels';
const SRC_LAYER = 'parcely';
const STORAGE_KEY = 'jicin.marked';

const map = new maplibregl.Map({
    container: 'map',
    center: [15.3515, 50.4365], // Jičín
    zoom: 14,
    style: {
        version: 8,
        sources: {
            osm: {
                type: 'raster',
                tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
                tileSize: 256,
                attribution: '© OpenStreetMap přispěvatelé',
            },
            [SOURCE]: {
                type: 'vector',
                tiles: [location.origin + '/api/tiles/{z}/{x}/{y}.mvt'],
                minzoom: 13,
                maxzoom: 16,
                promoteId: 'id',
            },
        },
        layers: [
            { id: 'osm', type: 'raster', source: 'osm' },
            {
                id: 'parcels-fill',
                type: 'fill',
                source: SOURCE,
                'source-layer': SRC_LAYER,
                paint: {
                    'fill-color': [
                        'case',
                        ['boolean', ['feature-state', 'selected'], false], '#dd6b20',
                        ['boolean', ['feature-state', 'marked'], false], '#38a169',
                        ['boolean', ['feature-state', 'hover'], false], '#f6ad55',
                        '#2b6cb0',
                    ],
                    'fill-opacity': [
                        'case',
                        ['boolean', ['feature-state', 'selected'], false], 0.5,
                        ['boolean', ['feature-state', 'marked'], false], 0.4,
                        ['boolean', ['feature-state', 'hover'], false], 0.3,
                        0.1,
                    ],
                },
            },
            {
                id: 'parcels-line',
                type: 'line',
                source: SOURCE,
                'source-layer': SRC_LAYER,
                paint: {
                    'line-color': [
                        'case',
                        ['boolean', ['feature-state', 'selected'], false], '#c05621',
                        ['boolean', ['feature-state', 'marked'], false], '#2f855a',
                        '#2b6cb0',
                    ],
                    'line-width': [
                        'case',
                        ['boolean', ['feature-state', 'selected'], false], 2.5,
                        ['boolean', ['feature-state', 'marked'], false], 1.8,
                        0.7,
                    ],
                },
            },
        ],
    },
});

map.addControl(new maplibregl.NavigationControl(), 'top-left');
map.addControl(new maplibregl.ScaleControl());

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
const tooltip = document.getElementById('tooltip');
let hoveredId = null;
let selectedId = null;
let markMode = false;
/** id -> {id, label, ku, lng, lat} */
const marked = new Map();

function setState(id, state) {
    if (id === null || id === undefined) return;
    map.setFeatureState({ source: SOURCE, sourceLayer: SRC_LAYER, id }, state);
}

// ---------------------------------------------------------------------------
// Hover: highlight + follow-cursor tooltip
// ---------------------------------------------------------------------------
map.on('mousemove', 'parcels-fill', (e) => {
    map.getCanvas().style.cursor = markMode ? 'crosshair' : 'pointer';
    const feature = e.features[0];

    if (hoveredId !== feature.id) {
        if (hoveredId !== null) setState(hoveredId, { hover: false });
        hoveredId = feature.id;
        setState(hoveredId, { hover: true });
    }

    tooltip.hidden = false;
    tooltip.textContent = feature.properties.parcel_label ?? '–';
    tooltip.style.left = `${e.point.x + 12}px`;
    tooltip.style.top = `${e.point.y + 12}px`;
});

map.on('mouseleave', 'parcels-fill', () => {
    map.getCanvas().style.cursor = '';
    if (hoveredId !== null) setState(hoveredId, { hover: false });
    hoveredId = null;
    tooltip.hidden = true;
});

// ---------------------------------------------------------------------------
// Click: mark (in mark mode) or select + detail
// ---------------------------------------------------------------------------
map.on('click', 'parcels-fill', (e) => {
    const feature = e.features[0];
    if (markMode) {
        toggleMark(feature, e.lngLat);
    } else {
        selectParcel(feature.id);
    }
});

function selectParcel(id) {
    if (selectedId !== null) setState(selectedId, { selected: false });
    selectedId = id;
    setState(selectedId, { selected: true });
    loadDetail(id);
}

async function loadDetail(id) {
    const dl = document.getElementById('detail');
    dl.hidden = false;
    dl.innerHTML = '<dt>Načítám…</dt><dd></dd>';

    try {
        const res = await fetch(`/api/parcels/${id}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const p = await res.json();

        dl.innerHTML = `
            <dt>Parcelní číslo</dt><dd>${esc(p.parcel_label)}</dd>
            <dt>Katastrální území</dt><dd>${esc(p.ku_name)} (${esc(p.ku_code)})</dd>
            <dt>Výměra</dt><dd>${formatArea(p.area_m2 ?? p.computed_area_m2)}</dd>
            <dt>Národní ref.</dt><dd>${esc(p.national_ref)}</dd>
        `;
    } catch (err) {
        dl.innerHTML = `<dt>Chyba</dt><dd>${esc(err.message)}</dd>`;
    }
}

// ---------------------------------------------------------------------------
// Search by parcel number, with camera fly-to
// ---------------------------------------------------------------------------
const searchInput = document.getElementById('search-input');
const searchResults = document.getElementById('search-results');
let searchTimer = null;

searchInput.addEventListener('input', () => {
    clearTimeout(searchTimer);
    const q = searchInput.value.trim();
    if (q.length < 1) {
        searchResults.hidden = true;
        searchResults.innerHTML = '';
        return;
    }
    searchTimer = setTimeout(() => runSearch(q), 250);
});

searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
        const first = searchResults.querySelector('li');
        if (first) first.click();
    } else if (e.key === 'Escape') {
        searchResults.hidden = true;
    }
});

async function runSearch(q) {
    try {
        const res = await fetch(`/api/parcels/search?q=${encodeURIComponent(q)}&limit=10`);
        const hits = await res.json();
        renderSearchResults(hits);
    } catch {
        searchResults.hidden = true;
    }
}

function renderSearchResults(hits) {
    if (!hits.length) {
        searchResults.innerHTML = '<li class="search__empty">Nic nenalezeno</li>';
        searchResults.hidden = false;
        return;
    }

    searchResults.innerHTML = '';
    for (const h of hits) {
        const li = document.createElement('li');
        li.innerHTML = `<strong>${esc(h.parcel_label)}</strong><span>${esc(h.ku_name)}</span>`;
        li.addEventListener('click', () => {
            flyTo(Number(h.lon), Number(h.lat));
            selectParcel(Number(h.id));
            searchResults.hidden = true;
            searchInput.value = h.parcel_label;
        });
        searchResults.appendChild(li);
    }
    searchResults.hidden = false;
}

function flyTo(lng, lat, zoom = 18) {
    map.flyTo({ center: [lng, lat], zoom, duration: 1200, essential: true });
}

// ---------------------------------------------------------------------------
// Mark mode: accumulate a list of interesting parcels
// ---------------------------------------------------------------------------
const markToggle = document.getElementById('mark-toggle');
const markClear = document.getElementById('mark-clear');
const markList = document.getElementById('mark-list');

markToggle.addEventListener('click', () => {
    markMode = !markMode;
    markToggle.textContent = `Režim značení: ${markMode ? 'zap' : 'vyp'}`;
    markToggle.classList.toggle('btn--active', markMode);
    document.body.classList.toggle('mark-mode', markMode);
});

markClear.addEventListener('click', () => {
    for (const id of marked.keys()) setState(id, { marked: false });
    marked.clear();
    persistMarks();
    renderMarks();
});

async function toggleMark(feature, lngLat) {
    const id = feature.id;

    if (marked.has(id)) {
        removeMark(id);
        return;
    }

    const entry = {
        id,
        label: feature.properties.parcel_label ?? '–',
        ku: null,
        lng: lngLat.lng,
        lat: lngLat.lat,
    };
    marked.set(id, entry);
    setState(id, { marked: true });
    renderMarks();
    persistMarks();

    // Enrich with cadastral unit name (parcel numbers repeat across k.ú.).
    try {
        const res = await fetch(`/api/parcels/${id}`);
        if (res.ok) {
            const p = await res.json();
            entry.ku = p.ku_name;
            renderMarks();
            persistMarks();
        }
    } catch {
        /* keep the entry without ku */
    }
}

function removeMark(id) {
    setState(id, { marked: false });
    marked.delete(id);
    renderMarks();
    persistMarks();
}

function renderMarks() {
    markClear.hidden = marked.size === 0;
    markList.innerHTML = '';

    if (marked.size === 0) {
        markList.innerHTML = '<li class="marks__empty">Zapni režim značení a klikej na parcely.</li>';
        return;
    }

    for (const entry of marked.values()) {
        const li = document.createElement('li');
        li.className = 'marks__item';
        li.innerHTML = `
            <button class="marks__go" type="button">
                <strong>${esc(entry.label)}</strong>
                <span>${esc(entry.ku ?? '…')}</span>
            </button>
            <button class="marks__del" type="button" title="Odebrat">×</button>
        `;
        li.querySelector('.marks__go').addEventListener('click', () => {
            flyTo(entry.lng, entry.lat);
            selectParcel(entry.id);
        });
        li.querySelector('.marks__del').addEventListener('click', () => removeMark(entry.id));
        markList.appendChild(li);
    }
}

function persistMarks() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...marked.values()]));
}

function restoreMarks() {
    try {
        const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
        for (const entry of saved) {
            marked.set(entry.id, entry);
            setState(entry.id, { marked: true });
        }
    } catch {
        /* ignore corrupt storage */
    }
    renderMarks();
}

// feature-state must be re-applied once the style is ready.
map.on('load', restoreMarks);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function formatArea(m2) {
    if (m2 == null) return '–';
    return `${Number(m2).toLocaleString('cs-CZ')} m²`;
}

function esc(value) {
    if (value == null) return '–';
    return String(value).replace(/[&<>"]/g, (c) => (
        { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]
    ));
}
