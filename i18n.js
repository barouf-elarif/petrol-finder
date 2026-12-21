'use strict';

// Langue du site : français (par défaut), anglais ou espagnol.
// Le site s'ouvre toujours en français, quelle que soit la langue du téléphone ; une autre langue
// seulement si on la choisit dans le menu (choix gardé dans localStorage) ou avec ?lang=en / ?lang=es.
// Le texte fixe de la page est traduit ici ; les messages générés par app.js passent par window.tr(fr, en, es).
(() => {
  const KEY = 'petrol-finder:lang';
  const LANGS = ['fr', 'en', 'es'];
  const fromUrl = new URLSearchParams(location.search).get('lang');
  let lang;
  try {
    if (LANGS.includes(fromUrl)) localStorage.setItem(KEY, fromUrl);
    lang = localStorage.getItem(KEY);
  } catch { /* stockage indisponible */ }
  if (!LANGS.includes(lang)) lang = LANGS.includes(fromUrl) ? fromUrl : 'fr';

  window.LANG = lang;
  window.tr = (fr, en, es) => (lang === 'en' ? en : lang === 'es' ? (es ?? en) : fr);

  // Texte fixe de index.html → [anglais, espagnol]
  const T = {
    'Thème': ['Theme', 'Tema'],
    '💻 Automatique': ['💻 Automatic', '💻 Automático'],
    '☀️ Clair': ['☀️ Light', '☀️ Claro'],
    '🌙 Sombre': ['🌙 Dark', '🌙 Oscuro'],
    '🌌 Aurore boréale': ['🌌 Northern lights', '🌌 Aurora boreal'],
    '🌄 Aube éternelle': ['🌄 Eternal dawn', '🌄 Alba eterna'],
    '⛽ Prix officiels · mis à jour en continu': ['⛽ Official prices · updated continuously', '⛽ Precios oficiales · actualizados continuamente'],
    'Le carburant le moins cher près de chez vous': ['The cheapest fuel near you', 'El combustible más barato cerca de ti'],
    'Adresse, ville ou code postal': ['Address, town or postcode', 'Dirección, ciudad o código postal'],
    'Adresse': ['Address', 'Dirección'],
    'Rechercher': ['Search', 'Buscar'],
    'Utiliser ma position': ['Use my location', 'Usar mi ubicación'],
    '📍 Ma position': ['📍 My location', '📍 Mi ubicación'],
    'Outre-mer': ['Overseas France', 'Francia de ultramar'],
    'Filtres': ['Filters', 'Filtros'],
    'Carburant': ['Fuel', 'Combustible'],
    'Gazole': ['Diesel', 'Diésel'],
    'GPLc': ['LPG', 'GLP'],
    'Rayon': ['Radius', 'Radio'],
    'Plein': ['Fill-up', 'Depósito'],
    'Conso.': ['Consumption', 'Consumo'],
    'Carte': ['Map', 'Mapa'],
    'Carte des stations': ['Station map', 'Mapa de gasolineras'],
    'Stations': ['Stations', 'Gasolineras'],
    'Indiquez une adresse ou utilisez votre position.': ['Enter an address or use your location.', 'Introduce una dirección o usa tu ubicación.'],
    'Trier par': ['Sort by', 'Ordenar por'],
    'Prix du plein + carburant consommé pour l\'aller-retour': ['Fill-up price + fuel burned on the round trip', 'Precio del depósito + combustible gastado en ida y vuelta'],
    'Meilleur plan': ['Best deal', 'Mejor opción'],
    'Prix': ['Price', 'Precio'],
    'Distance': ['Distance', 'Distancia'],
    'Voir plus': ['Show more', 'Ver más'],
    'Prix :': ['Prices:', 'Precios:'],
    '· Adresses et carte :': ['· Addresses and map:', '· Direcciones y mapa:'],
    '· Distances à vol d\'oiseau.': ['· Straight-line distances.', '· Distancias en línea recta.'],
    "Petrol Finder est gratuit et sans pub, fait par un lycéen. S'il vous a fait économiser à la pompe, un don m'aide à le garder à jour et à l'améliorer.": ["Petrol Finder is free and ad-free, made by a high school student. If it saved you money at the pump, a donation helps me keep it up to date and improve it.", 'Petrol Finder es gratis y sin anuncios, hecho por un estudiante de bachillerato. Si te ha ahorrado dinero en la gasolinera, una donación me ayuda a mantenerlo al día y mejorarlo.'],
    '💙 Faire un don (PayPal)': ['💙 Donate (PayPal)', '💙 Donar (PayPal)'],
  };
  const pick = (fr) => (T[fr] ? tr(fr, T[fr][0], T[fr][1]) : null);

  function translatePage() {
    document.documentElement.lang = lang;
    document.title = tr(document.title, 'Petrol Finder — the cheapest fuel near you', 'Petrol Finder — el combustible más barato cerca de ti');
    const desc = document.querySelector('meta[name="description"]');
    if (desc) {
      desc.content = tr(desc.content,
        'Find the cheapest and nearest petrol station in France, with official real-time prices.',
        'Encuentra la gasolinera más barata y cercana en Francia, con precios oficiales en tiempo real.');
    }
    if (lang === 'fr') return;

    // Textes : on ne touche qu'aux nœuds de texte, pour garder les liens, champs et icônes en place
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.nodeValue.trim();
      const t = pick(text);
      if (t) node.nodeValue = node.nodeValue.replace(text, t);
    }
    for (const attr of ['placeholder', 'title', 'aria-label']) {
      document.querySelectorAll(`[${attr}]`).forEach((el) => {
        const t = pick(el.getAttribute(attr));
        if (t) el.setAttribute(attr, t);
      });
    }
  }

  // Menu des langues (FR / EN / ES) à côté du menu des thèmes : changer de langue recharge la page
  function addSwitch() {
    const topline = document.querySelector('.topline');
    if (!topline) return;
    const select = document.createElement('select');
    select.className = 'lang-btn';
    select.setAttribute('aria-label', tr('Langue', 'Language', 'Idioma'));
    for (const [code, label] of [['fr', '🇫🇷 FR'], ['en', '🇬🇧 EN'], ['es', '🇪🇸 ES']]) {
      const o = document.createElement('option');
      o.value = code;
      o.textContent = label;
      o.selected = code === lang;
      select.appendChild(o);
    }
    select.addEventListener('change', () => {
      try { localStorage.setItem(KEY, select.value); } catch { /* stockage indisponible */ }
      const url = new URL(location.href);
      url.searchParams.set('lang', select.value);
      location.replace(url);
    });
    topline.prepend(select);

    // Même couleur que le bouton « Thème », quel que soit le thème choisi
    const summary = topline.querySelector('.theme-menu summary');
    const match = () => {
      if (!summary) return;
      const cs = getComputedStyle(summary);
      select.style.color = cs.color;
      select.style.borderColor = cs.borderColor;
    };
    match();
    document.addEventListener('themechange', match);
  }

  translatePage();
  addSwitch();
})();
