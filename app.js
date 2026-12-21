'use strict';

const PRICES_API =
  'https://data.economie.gouv.fr/api/explore/v2.1/catalog/datasets/prix-des-carburants-en-france-flux-instantane-v2/records';
const GEOCODE_API = 'https://data.geopf.fr/geocodage/search';

const PAGE_SIZE = 100;      // max autorisé par l'API
const MAX_STATIONS = 1000;  // plafond pour les grands rayons en zone dense
const STALE_DAYS = 3;       // au-delà, le prix est signalé comme ancien
const MAX_AGE_DAYS = 30;    // au-delà, la station est ignorée (probablement fermée)
const ROAD_FACTOR = 1.3;
const LIST_STEP = 5;         // stations affichées dans la liste, puis « Voir plus » par 5    // vol d'oiseau → distance routière approximative

// Traduction : window.tr(fr, en, es) vient de i18n.js (français si ce fichier manque)
const tr = window.tr || ((fr) => fr);
const EN = window.LANG === 'en';
const LOCALE = { en: 'en-GB', es: 'es-ES' }[window.LANG] || 'fr-FR';

const FUEL_LABELS = { gazole: tr('Gazole', 'Diesel', 'Diésel'), e10: 'SP95-E10', sp95: 'SP95', sp98: 'SP98', e85: 'E85', gplc: tr('GPLc', 'LPG', 'GLP') };

// Outre-mer : absent du flux officiel des prix. Les stations viennent d'OpenStreetMap.
// bbox = [sud, ouest, nord, est] ; regulated = prix plafonnés chaque mois par arrêté préfectoral.
const TERRITORIES = [
  { code: '971', name: 'Guadeloupe', bbox: [15.8, -61.9, 16.55, -60.95], center: [16.2411, -61.5331], label: 'Pointe-à-Pitre', regulated: true, prefecture: 'https://www.guadeloupe.gouv.fr' },
  { code: '972', name: 'Martinique', bbox: [14.38, -61.25, 14.9, -60.8], center: [14.6037, -61.0731], label: 'Fort-de-France', regulated: true, prefecture: 'https://www.martinique.gouv.fr' },
  { code: '973', name: tr('Guyane', 'French Guiana', 'Guayana Francesa'), bbox: [2.1, -54.6, 5.8, -51.6], center: [4.9372, -52.326], label: 'Cayenne', regulated: true, prefecture: 'https://www.guyane.gouv.fr' },
  { code: '974', name: tr('La Réunion', 'Réunion', 'La Reunión'), bbox: [-21.4, 55.2, -20.85, 55.85], center: [-20.8823, 55.4504], label: 'Saint-Denis', regulated: true, prefecture: 'https://www.reunion.gouv.fr' },
  { code: '976', name: 'Mayotte', bbox: [-13.05, 44.95, -12.6, 45.35], center: [-12.7806, 45.2279], label: 'Mamoudzou', regulated: true, prefecture: 'https://www.mayotte.gouv.fr' },
  { code: '975', name: 'Saint-Pierre-et-Miquelon', bbox: [46.7, -56.45, 47.15, -56.1], center: [46.7811, -56.1764], label: 'Saint-Pierre', regulated: true, prefecture: 'https://www.saint-pierre-et-miquelon.gouv.fr' },
  { code: '977', name: 'Saint-Barthélemy', bbox: [17.86, -62.96, 17.97, -62.78], center: [17.8968, -62.8498], label: 'Gustavia', regulated: false },
  { code: '978', name: 'Saint-Martin', bbox: [18.04, -63.16, 18.13, -62.96], center: [18.0679, -63.0825], label: 'Marigot', regulated: false },
];

function territoryAt(pos) {
  return TERRITORIES.find(({ bbox: [s, w, n, e] }) => pos.lat >= s && pos.lat <= n && pos.lon >= w && pos.lon <= e) || null;
}

const $ = (sel) => document.querySelector(sel);
const els = {
  form: $('#search-form'), address: $('#address'), suggestions: $('#suggestions'),
  locate: $('#locate'), fuel: $('#fuel'), radius: $('#radius'),
  litres: $('#litres'), conso: $('#conso'),
  status: $('#status'), results: $('#results'), sortButtons: document.querySelectorAll('.sort button'),
  notice: $('#overseas-notice'),
  more: $('#more'),
};

const state = {
  origin: null,        // { lat, lon, label }
  stations: [],
  territory: null,
  visible: LIST_STEP,  // nombre de stations visibles dans la liste     // territoire d'outre-mer en cours, sinon null (métropole)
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
  setOrigin({ lat: e.latlng.lat, lon: e.latlng.lng, label: tr('Point choisi sur la carte', 'point picked on the map', 'punto elegido en el mapa') });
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

const dec = (txt) => (EN ? txt : txt.replace('.', ','));
const fmtPrice = (p) => dec(p.toFixed(3));
const fmtEuros = (v) => v.toLocaleString(LOCALE, { style: 'currency', currency: 'EUR' });
const fmtKm = (d) => (d < 1 ? `${Math.round(d * 1000)} m` : `${dec(d.toFixed(1))} km`);

function fmtAge(date) {
  const mins = (Date.now() - date.getTime()) / 60000;
  if (mins < 60) { const m = Math.max(1, Math.round(mins)); return tr(`il y a ${m} min`, `${m} min ago`, `hace ${m} min`); }
  const hours = mins / 60;
  if (hours < 24) { const h = Math.round(hours); return tr(`il y a ${h} h`, `${h} h ago`, `hace ${h} h`); }
  const days = Math.round(hours / 24);
  return tr(`il y a ${days} jour${days > 1 ? 's' : ''}`, `${days} day${days > 1 ? 's' : ''} ago`, `hace ${days} día${days > 1 ? 's' : ''}`);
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

// Stations d'outre-mer : liste OpenStreetMap enregistrée dans data/stations-outre-mer.js
// (voir scripts/maj-stations-outre-mer.py), filtrée ici par distance.
function overseasStations(origin, radiusKm) {
  return (window.STATIONS_OUTRE_MER || [])
    .map((s) => {
      const pos = { lat: s.lat, lon: s.lon };
      return {
        id: s.id, brand: s.marque, address: s.nom, city: s.adresse,
        pos, automate24: s.h24, distance: haversineKm(origin, pos),
      };
    })
    .filter((s) => s.distance <= radiusKm);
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

function clearStations() {
  els.more.hidden = true;
  stationLayer.clearLayers();
  markersById.clear();
  els.results.innerHTML = '';
}

function directionsLinks(pos) {
  const dest = `${pos.lat},${pos.lon}`;
  return `
      <div class="actions">
        <a href="https://www.google.com/maps/dir/?api=1&destination=${dest}" target="_blank" rel="noopener">Google Maps</a>
        <a href="https://waze.com/ul?ll=${dest}&navigate=yes" target="_blank" rel="noopener">Waze</a>
      </div>`;
}

function addListItem(s, html, className) {
  const li = document.createElement('li');
  li.className = className;
  li.dataset.id = s.id;
  li.innerHTML = html;
  li.addEventListener('click', (e) => {
    if (e.target.closest('a')) return;
    selectStation(s.id, true);
  });
  els.results.appendChild(li);
}

// Liste : seules les `state.visible` premières stations sont affichées, le bouton « Voir plus » montre les suivantes
function applyListLimit() {
  const items = [...els.results.children];
  items.forEach((li, i) => { li.hidden = i >= state.visible; });
  const remaining = items.length - Math.min(state.visible, items.length);
  els.more.hidden = remaining <= 0;
  els.more.textContent = tr(`Voir plus (${remaining} autre${remaining > 1 ? 's' : ''})`, `Show more (${remaining} more)`, `Ver más (${remaining} más)`);
}

els.more.addEventListener('click', () => {
  state.visible += LIST_STEP;
  applyListLimit();
});

// Outre-mer : pas de prix publiés, on classe par distance
function renderOverseas() {
  clearStations();
  const list = [...state.stations].sort((a, b) => a.distance - b.distance);
  list.forEach((s, i) => {
    const isNearest = i === 0;
    const pinText = escapeHtml((s.brand || '⛽').slice(0, 14));
    const icon = L.divIcon({
      className: '',
      html: `<div class="price-pin dom-pin${isNearest ? ' best' : ''}">${pinText}</div>`,
      iconSize: [80, 20],
      iconAnchor: [40, 10],
    });
    const marker = L.marker([s.pos.lat, s.pos.lon], { icon, zIndexOffset: isNearest ? 1000 : -i })
      .bindPopup(`<strong>${escapeHtml(s.address)}</strong>${s.city ? `<br>${escapeHtml(s.city)}` : ''}<br>${fmtKm(s.distance)}`)
      .on('click', () => selectStation(s.id, false));
    marker.addTo(stationLayer);
    markersById.set(s.id, marker);

    addListItem(s, `
      <div class="addr">${isNearest ? `<span class="badge">${tr('Plus proche', 'Nearest', 'Más cercana')}</span> ` : ''}${escapeHtml(s.address)}</div>
      <div class="city">${escapeHtml([s.brand && s.brand !== s.address ? s.brand : '', s.city].filter(Boolean).join(' · ') || ' ')}</div>
      <div class="meta">
        <span>📏 ${fmtKm(s.distance)}</span>
        ${s.automate24 ? '<span>🏧 24h/24</span>' : ''}
      </div>
      ${directionsLinks(s.pos)}`, `station dom${isNearest ? ' best' : ''}`);
  });
  applyListLimit();
  if (state.selectedId && markersById.has(state.selectedId)) highlightCard(state.selectedId, false);
}

function render() {
  if (state.territory) return renderOverseas();
  computeCosts();
  const list = sortedStations();
  clearStations();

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
    addListItem(s, `
      <div class="addr">${isBest ? '<span class="badge">Top</span> ' : ''}${escapeHtml(s.address)}</div>
      <div class="price" style="color:${color}">${fmtPrice(s.price)} €<small>${tr('par litre', 'per litre', 'por litro')}</small></div>
      <div class="city">${escapeHtml(s.city)}</div>
      <div class="meta">
        <span>📏 ${fmtKm(s.distance)}</span>
        ${litres ? `<span title="${tr(`Plein ${fmtEuros(s.fillCost)} + trajet aller-retour ${fmtEuros(s.tripCost)}`, `Fill-up ${fmtEuros(s.fillCost)} + round trip ${fmtEuros(s.tripCost)}`, `Depósito ${fmtEuros(s.fillCost)} + ida y vuelta ${fmtEuros(s.tripCost)}`)}">🧾 ${fmtEuros(s.totalCost)} ${tr('le plein + trajet', 'fill-up + trip', 'depósito + trayecto')}</span>` : ''}
        ${litres && saving >= 0.5 ? `<span>💰 −${fmtEuros(saving)} ${tr('vs. le pire', 'vs. the worst', 'vs. la peor')}</span>` : ''}
        ${s.updated ? `<span class="${s.ageDays > STALE_DAYS ? 'stale' : ''}">🕒 ${fmtAge(s.updated)}</span>` : ''}
        ${s.automate24 ? '<span>🏧 24h/24</span>' : ''}
      </div>
      ${directionsLinks(s.pos)}`, `station${isBest ? ' best' : ''}`);
  }

  applyListLimit();
  if (state.selectedId && markersById.has(state.selectedId)) highlightCard(state.selectedId, false);
}

function highlightCard(id, scroll) {
  els.results.querySelectorAll('.station.selected').forEach((n) => n.classList.remove('selected'));
  const card = els.results.querySelector(`[data-id="${id}"]`);
  if (card && card.hidden) {
    // Station choisie sur la carte mais pas encore affichée : on ouvre la liste jusqu'à elle
    const index = [...els.results.children].indexOf(card);
    state.visible = Math.ceil((index + 1) / LIST_STEP) * LIST_STEP;
    applyListLimit();
  }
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
  }).addTo(map).bindTooltip(tr('Vous êtes ici', 'You are here', 'Estás aquí'));
  if (radiusCircle) radiusCircle.setLatLng(ll).setRadius(radius * 1000);
  else radiusCircle = L.circle(ll, { radius: radius * 1000, color: '#c62828', weight: 1, fillOpacity: 0.04, interactive: false }).addTo(map);
  map.fitBounds(radiusCircle.getBounds(), { padding: [10, 10] });

  // Outre-mer : autre source de données, autre affichage
  const territory = territoryAt(state.origin);
  state.territory = territory;
  document.body.classList.toggle('overseas', !!territory);
  showOverseasNotice(territory);
  if (territory) return searchOverseas(territory, radius);

  setStatus(tr(`Recherche des stations ${FUEL_LABELS[fuel]} dans un rayon de ${radius} km…`, `Looking for ${FUEL_LABELS[fuel]} stations within ${radius} km…`, `Buscando gasolineras con ${FUEL_LABELS[fuel]} en un radio de ${radius} km…`));
  try {
    const stations = await fetchStations(state.origin, fuel, radius);
    if (reqId !== state.requestId) return; // une recherche plus récente a été lancée
    state.stations = stations;
    state.selectedId = null;
    state.visible = LIST_STEP;
    render();
    if (!stations.length) {
      setStatus(tr(`Aucune station ${FUEL_LABELS[fuel]} trouvée dans un rayon de ${radius} km. Essayez un rayon plus grand.`, `No ${FUEL_LABELS[fuel]} station found within ${radius} km. Try a larger radius.`, `No hay gasolineras con ${FUEL_LABELS[fuel]} en un radio de ${radius} km. Prueba con un radio mayor.`));
    } else {
      const cheapest = Math.min(...stations.map((s) => s.price));
      const n = stations.length;
      setStatus(tr(
        `${n} station${n > 1 ? 's' : ''} ${FUEL_LABELS[fuel]} · moins cher : ${fmtPrice(cheapest)} €/L · autour de ${state.origin.label}`,
        `${n} ${FUEL_LABELS[fuel]} station${n > 1 ? 's' : ''} · cheapest: €${fmtPrice(cheapest)}/L · around ${state.origin.label}`,
        `${n} gasolinera${n > 1 ? 's' : ''} ${FUEL_LABELS[fuel]} · la más barata: ${fmtPrice(cheapest)} €/L · cerca de ${state.origin.label}`,
      ));
    }
  } catch (err) {
    if (reqId !== state.requestId) return;
    console.error(err);
    setStatus(tr('Impossible de récupérer les prix pour le moment. Réessayez dans quelques instants.', 'Prices are unavailable right now. Please try again in a moment.', 'No se pueden obtener los precios ahora mismo. Inténtalo de nuevo en unos instantes.'), true);
  }
}

function searchOverseas(territory, radius) {
  const stations = overseasStations(state.origin, radius);
  state.stations = stations;
  state.selectedId = null;
  state.visible = LIST_STEP;
  render();
  const n = stations.length;
  const nearest = n ? fmtKm(Math.min(...stations.map((s) => s.distance))) : '';
  setStatus(n
    ? tr(`${n} station${n > 1 ? 's' : ''} · la plus proche à ${nearest} · autour de ${state.origin.label}`,
      `${n} station${n > 1 ? 's' : ''} · nearest ${nearest} away · around ${state.origin.label}`,
      `${n} gasolinera${n > 1 ? 's' : ''} · la más cercana a ${nearest} · cerca de ${state.origin.label}`)
    : tr(`Aucune station trouvée dans un rayon de ${radius} km. Essayez un rayon plus grand.`,
      `No station found within ${radius} km. Try a larger radius.`,
      `No hay gasolineras en un radio de ${radius} km. Prueba con un radio mayor.`));
}

function showOverseasNotice(territory) {
  if (!territory) { els.notice.hidden = true; return; }
  const name = escapeHtml(territory.name);
  const link = (txt) => `<a href="${territory.prefecture}" target="_blank" rel="noopener">${txt}</a>`;
  els.notice.innerHTML = territory.regulated
    ? tr(`<strong>🏝️ ${name} : prix réglementés.</strong>
       Les prix des carburants y sont plafonnés chaque mois par arrêté du préfet et sont en pratique
       les mêmes dans toutes les stations : <strong>la plus proche est donc la moins chère</strong>.
       Prix du mois sur le ${link('site de la préfecture')}.`,
      `<strong>🏝️ ${name}: regulated prices.</strong>
       Fuel prices here are capped every month by the prefect and are in practice
       the same at every station: <strong>so the nearest one is the cheapest</strong>.
       This month's prices are on the ${link('prefecture website')}.`,
      `<strong>🏝️ ${name}: precios regulados.</strong>
       Los precios del combustible están limitados cada mes por el prefecto y en la práctica
       son iguales en todas las gasolineras: <strong>así que la más cercana es la más barata</strong>.
       Los precios del mes están en la ${link('web de la prefectura')}.`)
    : tr(`<strong>🏝️ ${name}.</strong>
       Les prix des carburants de ce territoire ne sont pas publiés en open data : les stations sont
       classées par distance.`,
      `<strong>🏝️ ${name}.</strong>
       Fuel prices for this territory are not published as open data, so stations are
       sorted by distance.`,
      `<strong>🏝️ ${name}.</strong>
       Los precios del combustible de este territorio no se publican en datos abiertos, así que las
       gasolineras se ordenan por distancia.`);
  els.notice.hidden = false;
}

function setOrigin(origin) {
  state.origin = origin;
  search();
}

function setSort(sort, rerender = true) {
  state.sort = sort;
  els.sortButtons.forEach((b) => b.classList.toggle('active', b.dataset.sort === sort));
  if (rerender) { state.visible = LIST_STEP; savePrefs(); render(); }
}

/* ---------- Géolocalisation ---------- */

const MY_POSITION = tr('votre position', 'your location', 'tu ubicación');

function locate() {
  if (!navigator.geolocation) {
    setStatus(tr('La géolocalisation n\'est pas disponible sur cet appareil.', 'Location is not available on this device.', 'La geolocalización no está disponible en este dispositivo.'), true);
    return;
  }
  setStatus(tr('Localisation en cours…', 'Finding your location…', 'Buscando tu ubicación…'));
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      els.address.value = '';
      setOrigin({ lat: pos.coords.latitude, lon: pos.coords.longitude, label: MY_POSITION });
    },
    (err) => {
      const msg = err.code === err.PERMISSION_DENIED
        ? tr('Accès à la position refusé. Saisissez une adresse à la place.', 'Location access denied. Please enter an address instead.', 'Acceso a la ubicación denegado. Introduce una dirección.')
        : tr('Position introuvable. Saisissez une adresse à la place.', 'Location not found. Please enter an address instead.', 'Ubicación no encontrada. Introduce una dirección.');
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
    else setStatus(tr(`Adresse « ${q} » introuvable.`, `Address “${q}” not found.`, `Dirección «${q}» no encontrada.`), true);
  } catch {
    setStatus(tr('Le service d\'adresses ne répond pas. Réessayez ou utilisez votre position.', 'The address service is not responding. Try again or use your location.', 'El servicio de direcciones no responde. Inténtalo de nuevo o usa tu ubicación.'), true);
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

// Raccourcis vers chaque territoire d'outre-mer (centrés sur le chef-lieu),
// cachés derrière un bouton « Outre-mer » qui ouvre et ferme la liste
const overseasBox = $('#overseas-links');
const overseasToggle = document.createElement('button');
overseasToggle.type = 'button';
overseasToggle.className = 'overseas-toggle';
overseasToggle.textContent = tr('🌴 Outre-mer', '🌴 Overseas France', '🌴 Francia de ultramar');
overseasToggle.setAttribute('aria-expanded', 'false');
const setOverseasOpen = (open) => {
  overseasBox.classList.toggle('open', open);
  overseasToggle.setAttribute('aria-expanded', String(open));
};
overseasToggle.addEventListener('click', () => setOverseasOpen(!overseasBox.classList.contains('open')));
overseasBox.replaceChildren(overseasToggle);
for (const t of TERRITORIES) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'overseas-territory';
  b.textContent = t.name;
  b.addEventListener('click', () => {
    els.address.value = `${t.label}, ${t.name}`;
    setOrigin({ lat: t.center[0], lon: t.center[1], label: `${t.label} (${t.name})` });
    setOverseasOpen(false);
  });
  overseasBox.appendChild(b);
}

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
    .then(([first]) => (first ? chooseSuggestion(first) : setStatus(tr(`Adresse « ${q} » introuvable.`, `Address “${q}” not found.`, `Dirección «${q}» no encontrada.`), true)))
    .catch(() => setStatus(tr('Le service d\'adresses ne répond pas.', 'The address service is not responding.', 'El servicio de direcciones no responde.'), true));
} else if (prefs.origin && typeof prefs.origin.lat === 'number') {
  if (!['votre position', 'your location', 'tu ubicación'].includes(prefs.origin.label)) els.address.value = prefs.origin.label;
  setOrigin(prefs.origin);
}

/* ---------- Appli installable (téléphone / ordinateur) ---------- */

if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('sw.js').catch((err) => console.error('Service worker :', err));
}

/* ---------- Partager le site (QR code, lien, partage du téléphone) ---------- */

(() => {
  const SITE_URL = 'https://barouf-elarif.github.io/petrol-finder/';
  const topline = document.querySelector('.topline');
  if (!topline) return;

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'lang-btn share-btn';
  btn.textContent = tr('📲 Partager', '📲 Share', '📲 Compartir');
  btn.setAttribute('aria-haspopup', 'dialog');
  topline.prepend(btn);

  const panel = document.createElement('div');
  panel.className = 'share-panel';
  panel.hidden = true;
  panel.innerHTML = `
    <div class="share-card" role="dialog" aria-modal="true" aria-labelledby="share-title">
      <button type="button" class="share-close" aria-label="${tr('Fermer', 'Close', 'Cerrar')}">✕</button>
      <p id="share-title" class="share-title">${tr('Partager Petrol Finder', 'Share Petrol Finder', 'Compartir Petrol Finder')}</p>
      <div class="share-qr">
        <img src="qr-code.svg" alt="${tr('QR code du site', 'QR code of the site', 'Código QR del sitio')}" width="220" height="220">
        <img class="share-qr-logo" src="logo.svg?v=8" alt="">
      </div>
      <p class="share-hint">${tr('Scannez-le avec l\'appareil photo du téléphone', 'Scan it with your phone camera', 'Escanéalo con la cámara del móvil')}</p>
      <div class="share-link">
        <input type="text" readonly value="${SITE_URL}" aria-label="${tr('Lien du site', 'Site link', 'Enlace del sitio')}">
        <button type="button" class="btn share-copy">${tr('Copier', 'Copy', 'Copiar')}</button>
      </div>
      ${navigator.share ? `<button type="button" class="btn btn-ghost share-native">${tr('📤 Envoyer par message, WhatsApp…', '📤 Send by message, WhatsApp…', '📤 Enviar por mensaje, WhatsApp…')}</button>` : ''}
    </div>`;
  document.body.appendChild(panel);

  const open = (yes) => {
    panel.hidden = !yes;
    if (yes) panel.querySelector('.share-close').focus(); else btn.focus();
  };
  btn.addEventListener('click', () => open(true));
  panel.querySelector('.share-close').addEventListener('click', () => open(false));
  panel.addEventListener('click', (e) => { if (e.target === panel) open(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !panel.hidden) open(false); });
  // Lien direct vers le QR code : …/petrol-finder/#partager (pratique pour l'afficher en grand)
  if (location.hash === '#partager') panel.hidden = false;

  const copyBtn = panel.querySelector('.share-copy');
  const input = panel.querySelector('.share-link input');
  copyBtn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(SITE_URL);
    } catch {
      input.select();
      document.execCommand('copy');
    }
    copyBtn.textContent = tr('Copié ✓', 'Copied ✓', 'Copiado ✓');
    setTimeout(() => { copyBtn.textContent = tr('Copier', 'Copy', 'Copiar'); }, 2000);
  });

  panel.querySelector('.share-native')?.addEventListener('click', () => {
    navigator.share({
      title: 'Petrol Finder',
      text: tr('Le carburant le moins cher près de chez vous', 'The cheapest fuel near you', 'El combustible más barato cerca de ti'),
      url: SITE_URL,
    }).catch(() => { /* partage annulé */ });
  });

  // Même couleur que le bouton « Thème », quel que soit le thème choisi
  const summary = topline.querySelector('.theme-menu summary');
  const match = () => {
    if (!summary) return;
    const cs = getComputedStyle(summary);
    btn.style.color = cs.color;
    btn.style.borderColor = cs.borderColor;
  };
  match();
  document.addEventListener('themechange', match);

  // Tout en bas de la page : le même QR code, pour partager le site
  const footer = document.querySelector('footer.credits');
  if (footer) {
    const block = document.createElement('div');
    block.className = 'footer-qr';
    block.innerHTML = `
      <div class="share-qr footer-qr-code">
        <img src="qr-code.svg" alt="${tr('QR code du site', 'QR code of the site', 'Código QR del sitio')}" width="120" height="120">
        <img class="share-qr-logo" src="logo.svg?v=8" alt="">
      </div>
      <div>
        <p class="footer-qr-title">${tr('Partagez Petrol Finder', 'Share Petrol Finder', 'Comparte Petrol Finder')}</p>
        <p>${tr('Scannez ce QR code avec l\'appareil photo d\'un téléphone pour ouvrir le site.', 'Scan this QR code with a phone camera to open the site.', 'Escanea este código QR con la cámara de un móvil para abrir el sitio.')}</p>
        <a href="${SITE_URL}">${SITE_URL.replace('https://', '')}</a>
      </div>`;
    footer.appendChild(block);
  }
})();
