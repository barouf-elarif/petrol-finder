'use strict';

const PRICES_API =
  'https://data.economie.gouv.fr/api/explore/v2.1/catalog/datasets/prix-des-carburants-en-france-flux-instantane-v2/records';
const GEOCODE_API = 'https://data.geopf.fr/geocodage/search';

const PAGE_SIZE = 100;      // max autorisé par l'API
const MAX_STATIONS = 1000;  // plafond pour les grands rayons en zone dense
const STALE_DAYS = 3;       // au-delà, le prix est signalé comme ancien
const MAX_AGE_DAYS = 30;    // au-delà, la station est ignorée (probablement fermée)
const ROAD_FACTOR = 1.3;    // vol d'oiseau → distance routière approximative

const FUEL_LABELS = { gazole: 'Gazole', e10: 'SP95-E10', sp95: 'SP95', sp98: 'SP98', e85: 'E85', gplc: 'GPLc' };

const $ = (sel) => document.querySelector(sel);
const els = {
  form: $('#search-form'), address: $('#address'), suggestions: $('#suggestions'),
  locate: $('#locate'), fuel: $('#fuel'), radius: $('#radius'),
  litres: $('#litres'), conso: $('#conso'),
  status: $('#status'), results: $('#results'), sortButtons: document.querySelectorAll('.sort button'),
};

const state = {
  origin: null,        // { lat, lon, label }
  stations: [],
  sort: 'cost',
  selectedId: null,
  requestId: 0,
};

/* ---------- Carte ---------- */

const map = L.map('map', { zoomControl: true, zoomSnap: 0.25 }).setView([46.6, 2.4], 6);
// Plan IGN (Géoplateforme) : gratuit, sans clé, et fonctionne même en ouvrant le fichier en local (file://),
// contrairement aux tuiles OpenStreetMap qui exigent un en-tête Referer.
L.tileLayer(
  'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2' +
    '&STYLE=normal&TILEMATRIXSET=PM&FORMAT=image/png&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}',
  {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.ign.fr/" target="_blank" rel="noopener">IGN</a> – Plan IGN',
  },
).addTo(map);

const stationLayer = L.layerGroup().addTo(map);
let originMarker = null;
let radiusCircle = null;
const markersById = new Map();

map.on('click', (e) => {
  setOrigin({ lat: e.latlng.lat, lon: e.latlng.lng, label: 'Point choisi sur la carte' });
});

/* ---------- Utilitaires ---------- */

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function haversineKm(a, b) {
  const R = 6371;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

const fmtPrice = (p) => p.toFixed(3).replace('.', ',');
const fmtEuros = (v) => v.toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });
const fmtKm = (d) => (d < 1 ? `${Math.round(d * 1000)} m` : `${d.toFixed(1).replace('.', ',')} km`);

function fmtAge(date) {
  const mins = (Date.now() - date.getTime()) / 60000;
  if (mins < 60) return `il y a ${Math.max(1, Math.round(mins))} min`;
  const hours = mins / 60;
  if (hours < 24) return `il y a ${Math.round(hours)} h`;
  const days = Math.round(hours / 24);
  return `il y a ${days} jour${days > 1 ? 's' : ''}`;
}

function debounce(fn, ms) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

function setStatus(text, isError = false) {
  els.status.textContent = text;
  els.status.classList.toggle('error', isError);
}

// Vert (moins cher) → orange → rouge (plus cher)
function priceColor(price, min, max) {
  const t = max > min ? (price - min) / (max - min) : 0;
  const hue = 130 - 130 * t;
  // Plus clair en thème sombre pour rester lisible sur fond foncé
  return window.isDarkTheme && window.isDarkTheme() ? `hsl(${hue}, 70%, 62%)` : `hsl(${hue}, 70%, 38%)`;
}

/* ---------- Préférences ---------- */

const PREFS_KEY = 'petrol-finder:prefs';

function loadPrefs() {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS_KEY)) || {};
    if (p.fuel) els.fuel.value = p.fuel;
    if (p.radius) els.radius.value = p.radius;
    if (p.litres) els.litres.value = p.litres;
    if (p.conso) els.conso.value = p.conso;
    if (p.sort) setSort(p.sort, false);
    return p;
  } catch { return {}; }
}

function savePrefs() {
  const prefs = {
    fuel: els.fuel.value, radius: els.radius.value,
    litres: els.litres.value, conso: els.conso.value,
    sort: state.sort, origin: state.origin,
  };
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch { /* stockage indisponible */ }
}

/* ---------- Données ---------- */

async function fetchStations(origin, fuel, radiusKm) {
  const where =
    `within_distance(geom, geom'POINT(${origin.lon} ${origin.lat})', ${radiusKm}km) AND ${fuel}_prix IS NOT NULL`;
  const select = ['id', 'adresse', 'ville', 'cp', 'geom', `${fuel}_prix`, `${fuel}_maj`, 'horaires_automate_24_24'].join(',');

  const page = async (offset) => {
    const params = new URLSearchParams({ where, select, order_by: `${fuel}_prix`, limit: PAGE_SIZE, offset });
    const res = await fetch(`${PRICES_API}?${params}`);
    if (!res.ok) throw new Error(`API prix : HTTP ${res.status}`);
    return res.json();
  };

  const first = await page(0);
  const total = Math.min(first.total_count, MAX_STATIONS);
  const offsets = [];
  for (let o = PAGE_SIZE; o < total; o += PAGE_SIZE) offsets.push(o);
  const rest = await Promise.all(offsets.map(page));

  const records = [first, ...rest].flatMap((r) => r.results);
  const now = Date.now();

  return records
    .filter((r) => r.geom && r[`${fuel}_prix`] > 0)
    .map((r) => {
      const updated = r[`${fuel}_maj`] ? new Date(r[`${fuel}_maj`]) : null;
      const pos = { lat: r.geom.lat, lon: r.geom.lon };
      return {
        id: r.id,
        address: r.adresse,
        city: `${r.cp ?? ''} ${r.ville ?? ''}`.trim(),
        pos,
        price: r[`${fuel}_prix`],
        updated,
        ageDays: updated ? (now - updated.getTime()) / 86400000 : Infinity,
        automate24: r.horaires_automate_24_24 === 'Oui',
        distance: haversineKm(origin, pos),
      };
    })
    .filter((s) => s.ageDays <= MAX_AGE_DAYS);
}

// Coût réel = prix du plein + carburant brûlé pour l'aller-retour jusqu'à la station
function computeCosts() {
  const litres = Math.max(0, parseFloat(els.litres.value) || 0);
  const conso = Math.max(0, parseFloat(els.conso.value) || 0);
  for (const s of state.stations) {
    const tripLitres = (2 * s.distance * ROAD_FACTOR * conso) / 100;
    s.fillCost = s.price * litres;
    s.tripCost = s.price * tripLitres;
    s.totalCost = s.fillCost + s.tripCost;
  }
}

function sortedStations() {
  const key = { cost: 'totalCost', price: 'price', distance: 'distance' }[state.sort];
  return [...state.stations].sort((a, b) => a[key] - b[key] || a.distance - b.distance);
}

/* ---------- Rendu ---------- */

function render() {
  computeCosts();
  const list = sortedStations();
  stationLayer.clearLayers();
  markersById.clear();
  els.results.innerHTML = '';

  if (!list.length) return;

  const prices = list.map((s) => s.price);
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  const bestId = list[0].id;
  const worstCost = Math.max(...list.map((s) => s.totalCost));
  const litres = parseFloat(els.litres.value) || 0;

  for (const s of list) {
    const isBest = s.id === bestId;
    const color = priceColor(s.price, min, max);

    // Marqueur avec le prix affiché directement sur la carte
    const icon = L.divIcon({
      className: '',
      html: `<div class="price-pin${isBest ? ' best' : ''}" style="border-color:${color};${isBest ? '' : `color:${color}`}">${fmtPrice(s.price)}</div>`,
      iconSize: [50, 20],
      iconAnchor: [25, 10],
    });
    const marker = L.marker([s.pos.lat, s.pos.lon], { icon, zIndexOffset: isBest ? 1000 : Math.round((max - s.price) * 1000) })
      .bindPopup(`<strong>${escapeHtml(s.address)}</strong><br>${escapeHtml(s.city)}<br>${fmtPrice(s.price)} €/L · ${fmtKm(s.distance)}`)
      .on('click', () => selectStation(s.id, false));
    marker.addTo(stationLayer);
    markersById.set(s.id, marker);

    // Carte dans la liste
    const saving = worstCost - s.totalCost;
    const li = document.createElement('li');
    li.className = `station${isBest ? ' best' : ''}`;
    li.dataset.id = s.id;
    const dest = `${s.pos.lat},${s.pos.lon}`;
    li.innerHTML = `
      <div class="addr">${isBest ? '<span class="badge">Top</span> ' : ''}${escapeHtml(s.address)}</div>
      <div class="price" style="color:${color}">${fmtPrice(s.price)} €<small>par litre</small></div>
      <div class="city">${escapeHtml(s.city)}</div>
      <div class="meta">
        <span>📏 ${fmtKm(s.distance)}</span>
        ${litres ? `<span title="Plein ${fmtEuros(s.fillCost)} + trajet aller-retour ${fmtEuros(s.tripCost)}">🧾 ${fmtEuros(s.totalCost)} le plein + trajet</span>` : ''}
        ${litres && saving >= 0.5 ? `<span>💰 −${fmtEuros(saving)} vs. le pire</span>` : ''}
        ${s.updated ? `<span class="${s.ageDays > STALE_DAYS ? 'stale' : ''}">🕒 ${fmtAge(s.updated)}</span>` : ''}
        ${s.automate24 ? '<span>🏧 24h/24</span>' : ''}
      </div>
      <div class="actions">
        <a href="https://www.google.com/maps/dir/?api=1&destination=${dest}" target="_blank" rel="noopener">Google Maps</a>
        <a href="https://waze.com/ul?ll=${dest}&navigate=yes" target="_blank" rel="noopener">Waze</a>
      </div>`;
    li.addEventListener('click', (e) => {
      if (e.target.closest('a')) return;
      selectStation(s.id, true);
    });
    els.results.appendChild(li);
  }

  if (state.selectedId && markersById.has(state.selectedId)) highlightCard(state.selectedId, false);
}

function highlightCard(id, scroll) {
  els.results.querySelectorAll('.station.selected').forEach((n) => n.classList.remove('selected'));
  const card = els.results.querySelector(`[data-id="${id}"]`);
  if (card) {
    card.classList.add('selected');
    if (scroll) card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
}

function selectStation(id, fromList) {
  state.selectedId = id;
  highlightCard(id, !fromList);
  const marker = markersById.get(id);
  if (marker && fromList) {
    map.setView(marker.getLatLng(), Math.max(map.getZoom(), 14));
    marker.openPopup();
  }
}

/* ---------- Recherche ---------- */

async function search() {
  if (!state.origin) return;
  const fuel = els.fuel.value;
  const radius = Number(els.radius.value);
  const reqId = ++state.requestId;
  savePrefs();

  // Position et rayon sur la carte
  const ll = [state.origin.lat, state.origin.lon];
  if (originMarker) originMarker.setLatLng(ll); else originMarker = L.circleMarker(ll, {
    radius: 8, color: '#fff', weight: 3, fillColor: '#1a73e8', fillOpacity: 1,
  }).addTo(map).bindTooltip('Vous êtes ici');
  if (radiusCircle) radiusCircle.setLatLng(ll).setRadius(radius * 1000);
  else radiusCircle = L.circle(ll, { radius: radius * 1000, color: '#c62828', weight: 1, fillOpacity: 0.04, interactive: false }).addTo(map);
  map.fitBounds(radiusCircle.getBounds(), { padding: [10, 10] });

  setStatus(`Recherche des stations ${FUEL_LABELS[fuel]} dans un rayon de ${radius} km…`);
  try {
    const stations = await fetchStations(state.origin, fuel, radius);
    if (reqId !== state.requestId) return; // une recherche plus récente a été lancée
    state.stations = stations;
    state.selectedId = null;
    render();
    if (!stations.length) {
      setStatus(`Aucune station ${FUEL_LABELS[fuel]} trouvée dans un rayon de ${radius} km. Essayez un rayon plus grand.`);
    } else {
      const cheapest = Math.min(...stations.map((s) => s.price));
      setStatus(`${stations.length} station${stations.length > 1 ? 's' : ''} ${FUEL_LABELS[fuel]} · moins cher : ${fmtPrice(cheapest)} €/L · autour de ${state.origin.label}`);
    }
  } catch (err) {
    if (reqId !== state.requestId) return;
    console.error(err);
    setStatus('Impossible de récupérer les prix pour le moment. Réessayez dans quelques instants.', true);
  }
}

function setOrigin(origin) {
  state.origin = origin;
  search();
}

function setSort(sort, rerender = true) {
  state.sort = sort;
  els.sortButtons.forEach((b) => b.classList.toggle('active', b.dataset.sort === sort));
  if (rerender) { savePrefs(); render(); }
}

/* ---------- Géolocalisation ---------- */

function locate() {
  if (!navigator.geolocation) {
    setStatus('La géolocalisation n\'est pas disponible sur cet appareil.', true);
    return;
  }
  setStatus('Localisation en cours…');
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      els.address.value = '';
      setOrigin({ lat: pos.coords.latitude, lon: pos.coords.longitude, label: 'votre position' });
    },
    (err) => {
      const msg = err.code === err.PERMISSION_DENIED
        ? 'Accès à la position refusé. Saisissez une adresse à la place.'
        : 'Position introuvable. Saisissez une adresse à la place.';
      setStatus(msg, true);
    },
    { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 },
  );
}

/* ---------- Autocomplétion d'adresse ---------- */

let suggestionItems = [];
let activeIndex = -1;

async function geocode(q, limit = 5) {
  const params = new URLSearchParams({ q, limit, autocomplete: 1 });
  const res = await fetch(`${GEOCODE_API}?${params}`);
  if (!res.ok) throw new Error(`Géocodage : HTTP ${res.status}`);
  const data = await res.json();
  return data.features.map((f) => ({
    lat: f.geometry.coordinates[1],
    lon: f.geometry.coordinates[0],
    label: f.properties.label,
    context: f.properties.context,
  }));
}

function hideSuggestions() {
  els.suggestions.hidden = true;
  suggestionItems = [];
  activeIndex = -1;
}

function showSuggestions(items) {
  suggestionItems = items;
  activeIndex = -1;
  if (!items.length) return hideSuggestions();
  els.suggestions.innerHTML = items
    .map((it, i) => `<li data-i="${i}">${escapeHtml(it.label)} <small>${escapeHtml(it.context || '')}</small></li>`)
    .join('');
  els.suggestions.hidden = false;
}

function chooseSuggestion(item) {
  els.address.value = item.label;
  hideSuggestions();
  setOrigin(item);
}

const onAddressInput = debounce(async () => {
  const q = els.address.value.trim();
  if (q.length < 3) return hideSuggestions();
  try {
    const items = await geocode(q);
    if (els.address.value.trim() === q) showSuggestions(items);
  } catch (err) {
    console.error(err);
  }
}, 250);

els.address.addEventListener('input', onAddressInput);
els.address.addEventListener('keydown', (e) => {
  if (els.suggestions.hidden) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const n = suggestionItems.length;
    activeIndex = (activeIndex + (e.key === 'ArrowDown' ? 1 : -1) + n) % n;
    els.suggestions.querySelectorAll('li').forEach((li, i) => li.classList.toggle('active', i === activeIndex));
  } else if (e.key === 'Escape') {
    hideSuggestions();
  }
});
els.suggestions.addEventListener('mousedown', (e) => {
  const li = e.target.closest('li');
  if (li) { e.preventDefault(); chooseSuggestion(suggestionItems[Number(li.dataset.i)]); }
});
els.address.addEventListener('blur', () => setTimeout(hideSuggestions, 150));

els.form.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (activeIndex >= 0) return chooseSuggestion(suggestionItems[activeIndex]);
  if (suggestionItems.length) return chooseSuggestion(suggestionItems[0]);
  const q = els.address.value.trim();
  if (!q) return;
  try {
    const [first] = await geocode(q, 1);
    if (first) chooseSuggestion(first);
    else setStatus(`Adresse « ${q} » introuvable.`, true);
  } catch {
    setStatus('Le service d\'adresses ne répond pas. Réessayez ou utilisez votre position.', true);
  }
});

/* ---------- Autres contrôles ---------- */

els.locate.addEventListener('click', locate);
els.fuel.addEventListener('change', search);
els.radius.addEventListener('change', search);
for (const input of [els.litres, els.conso]) {
  input.addEventListener('input', debounce(() => { savePrefs(); render(); }, 200));
}
els.sortButtons.forEach((b) => b.addEventListener('click', () => setSort(b.dataset.sort)));
document.addEventListener('themechange', () => { if (state.stations.length) render(); });

/* ---------- Démarrage ---------- */

const prefs = loadPrefs();
const urlParams = new URLSearchParams(location.search);
const urlFuel = urlParams.get('carburant');
const urlRadius = urlParams.get('rayon');
if (urlFuel && FUEL_LABELS[urlFuel]) els.fuel.value = urlFuel;
if (urlRadius && [...els.radius.options].some((o) => o.value === urlRadius)) els.radius.value = urlRadius;

if (urlParams.get('q')) {
  // Lien partageable : ?q=Lyon&carburant=e10&rayon=20
  const q = urlParams.get('q');
  els.address.value = q;
  geocode(q, 1)
    .then(([first]) => (first ? chooseSuggestion(first) : setStatus(`Adresse « ${q} » introuvable.`, true)))
    .catch(() => setStatus('Le service d\'adresses ne répond pas.', true));
} else if (prefs.origin && typeof prefs.origin.lat === 'number') {
  if (prefs.origin.label !== 'votre position') els.address.value = prefs.origin.label;
  setOrigin(prefs.origin);
}
