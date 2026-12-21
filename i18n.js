'use strict';

// Langue du site : français (par défaut) ou anglais.
// Choix gardé dans localStorage, forçable avec ?lang=en / ?lang=fr ; sinon français.
// Le texte fixe de la page est traduit ici ; les messages générés par app.js passent par window.tr(fr, en).
(() => {
  const KEY = 'petrol-finder:lang';
  const fromUrl = new URLSearchParams(location.search).get('lang');
  let lang;
  try {
    if (fromUrl === 'fr' || fromUrl === 'en') localStorage.setItem(KEY, fromUrl);
    lang = localStorage.getItem(KEY);
  } catch { /* stockage indisponible */ }
  // Français par défaut, quelle que soit la langue du téléphone : l'anglais seulement si on le choisit
  if (lang !== 'fr' && lang !== 'en') lang = fromUrl === 'en' ? 'en' : 'fr';

  window.LANG = lang;
  window.tr = (fr, en) => (lang === 'en' ? en : fr);

  // Texte fixe de index.html → anglais
  const EN = {
    'Thème': 'Theme',
    '💻 Automatique': '💻 Automatic',
    '☀️ Clair': '☀️ Light',
    '🌙 Sombre': '🌙 Dark',
    '🌌 Aurore boréale': '🌌 Northern lights',
    '🌄 Aube éternelle': '🌄 Eternal dawn',
    '⛽ Prix officiels · mis à jour en continu': '⛽ Official prices · updated continuously',
    'Le carburant le moins cher près de chez vous': 'The cheapest fuel near you',
    'Adresse, ville ou code postal': 'Address, town or postcode',
    'Adresse': 'Address',
    'Rechercher': 'Search',
    'Utiliser ma position': 'Use my location',
    '📍 Ma position': '📍 My location',
    'Outre-mer': 'Overseas France',
    'Filtres': 'Filters',
    'Carburant': 'Fuel',
    'Gazole': 'Diesel',
    'GPLc': 'LPG',
    'Rayon': 'Radius',
    'Plein': 'Fill-up',
    'Conso.': 'Consumption',
    'Carte': 'Map',
    'Carte des stations': 'Station map',
    'Stations': 'Stations',
    'Indiquez une adresse ou utilisez votre position.': 'Enter an address or use your location.',
    'Trier par': 'Sort by',
    'Prix du plein + carburant consommé pour l\'aller-retour': 'Fill-up price + fuel burned on the round trip',
    'Meilleur plan': 'Best deal',
    'Prix': 'Price',
    'Distance': 'Distance',
    'Voir plus': 'Show more',
    'Prix :': 'Prices:',
    '· Adresses et carte :': '· Addresses and map:',
    '· Distances à vol d\'oiseau.': '· Straight-line distances.',
    "Petrol Finder est gratuit et sans pub, fait par un lycéen. S'il vous a fait économiser à la pompe, un don m'aide à le garder à jour et à l'améliorer.": "Petrol Finder is free and ad-free, made by a high school student. If it saved you money at the pump, a donation helps me keep it up to date and improve it.",
    '💙 Faire un don (PayPal)': '💙 Donate (PayPal)',
  };

  function translatePage() {
    document.documentElement.lang = lang;
    document.title = tr(document.title, 'Petrol Finder — the cheapest fuel near you');
    const desc = document.querySelector('meta[name="description"]');
    if (desc) desc.content = tr(desc.content, 'Find the cheapest and nearest petrol station in France, with official real-time prices.');
    if (lang !== 'en') return;

    // Textes : on ne touche qu'aux nœuds de texte, pour garder les liens, champs et icônes en place
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.nodeValue.trim();
      if (EN[text]) node.nodeValue = node.nodeValue.replace(text, EN[text]);
    }
    for (const attr of ['placeholder', 'title', 'aria-label']) {
      document.querySelectorAll(`[${attr}]`).forEach((el) => {
        const v = el.getAttribute(attr);
        if (EN[v]) el.setAttribute(attr, EN[v]);
      });
    }
  }

  // Bouton FR / EN à côté du menu des thèmes : il affiche l'autre langue et recharge la page
  function addSwitch() {
    const topline = document.querySelector('.topline');
    if (!topline) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'lang-btn';
    btn.textContent = lang === 'en' ? '🇫🇷 FR' : '🇬🇧 EN';
    btn.title = lang === 'en' ? 'Passer en français' : 'Switch to English';
    btn.lang = lang === 'en' ? 'fr' : 'en';
    btn.addEventListener('click', () => {
      try { localStorage.setItem(KEY, lang === 'en' ? 'fr' : 'en'); } catch { /* stockage indisponible */ }
      const url = new URL(location.href);
      url.searchParams.delete('lang');
      location.replace(url);
    });
    topline.prepend(btn);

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
  }

  translatePage();
  addSwitch();
})();
