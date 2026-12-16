'use strict';

// Thème : automatique (suit l'appareil), clair, sombre, Éclipse (noir et rouge) ou Aurore (son inverse, blanc et rouge). Le choix est gardé dans localStorage.
(() => {
  const KEY = 'petrol-finder:theme';
  const root = document.documentElement;
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  const menu = document.querySelector('.theme-menu');
  const buttons = document.querySelectorAll('[data-theme-choice]');

  const THEMES = ['light', 'dark', 'eclipse', 'aurore'];
  const COULEUR_BARRE = { eclipse: '#000000', aurore: '#ffffff' };

  const stored = () => { try { return localStorage.getItem(KEY) || 'auto'; } catch { return 'auto'; } };

  function apply(choice) {
    if (THEMES.includes(choice)) root.dataset.theme = choice;
    else delete root.dataset.theme;
    buttons.forEach((b) => b.classList.toggle('active', b.dataset.themeChoice === choice));
    const dark = window.isDarkTheme();
    document.querySelector('meta[name="theme-color"]').content = COULEUR_BARRE[choice] || (dark ? '#1a090b' : '#3b0d12');
    document.dispatchEvent(new CustomEvent('themechange', { detail: { dark } }));
  }

  window.isDarkTheme = () => root.dataset.theme === 'dark' || root.dataset.theme === 'eclipse' || (!root.dataset.theme && media.matches);

  buttons.forEach((b) => b.addEventListener('click', () => {
    const choice = b.dataset.themeChoice;
    try { localStorage.setItem(KEY, choice); } catch { /* stockage indisponible */ }
    apply(choice);
    menu.open = false;
  }));

  // Ferme le menu quand on clique ailleurs
  document.addEventListener('click', (e) => { if (menu.open && !menu.contains(e.target)) menu.open = false; });

  media.addEventListener('change', () => { if (stored() === 'auto') apply('auto'); });

  apply(stored());
})();
