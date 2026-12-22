'use strict';

// Thème : automatique (suit l'appareil), clair, sombre, Aurore boréale (ciel de nuit polaire, voiles vert, turquoise et violet) ou Aube éternelle (royaume doré de Ninjago). Le choix est gardé dans localStorage.
(() => {
  const KEY = 'petrol-finder:theme';
  const root = document.documentElement;
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  const menu = document.querySelector('.theme-menu');
  const buttons = document.querySelectorAll('[data-theme-choice]');

  const THEMES = ['light', 'dark', 'aurore', 'aube', 'jaune', 'bleu', 'printemps', 'abysses', 'craie', 'futuriste', 'noel', 'couchant', 'plage', 'yinyang'];
  // Thèmes à fond sombre (prix éclaircis pour rester lisibles)
  const SOMBRES = ['dark', 'aurore', 'abysses', 'futuriste'];
  const COULEUR_BARRE = { aurore: '#040a18', aube: '#f3bd62', jaune: '#5c4100', bleu: '#12263f', printemps: '#ffe3ef', abysses: '#0a3a52', craie: '#efe9fb', futuriste: '#070b18', noel: '#7a0f17', couchant: '#3d1a5b', plage: '#0b6e8a', yinyang: '#0d0d0d' };

  const stored = () => { try { return localStorage.getItem(KEY) || 'auto'; } catch { return 'auto'; } };

  function apply(choice) {
    if (THEMES.includes(choice)) root.dataset.theme = choice;
    else delete root.dataset.theme;
    buttons.forEach((b) => b.classList.toggle('active', b.dataset.themeChoice === choice));
    const dark = window.isDarkTheme();
    document.querySelector('meta[name="theme-color"]').content = COULEUR_BARRE[choice] || (dark ? '#1a090b' : '#3b0d12');
    document.dispatchEvent(new CustomEvent('themechange', { detail: { dark } }));
  }

  window.isDarkTheme = () => SOMBRES.includes(root.dataset.theme) || (!root.dataset.theme && media.matches);

  buttons.forEach((b) => b.addEventListener('click', () => {
    const choice = b.dataset.themeChoice;
    try { localStorage.setItem(KEY, choice); } catch { /* stockage indisponible */ }
    apply(choice);
    menu.open = false;
    setLabo(false);
  }));

  // Laboratoire : le flacon 🧪 en bas à droite ouvre et ferme le panneau
  const laboBtn = document.querySelector('.labo-btn');
  const laboPanel = document.querySelector('.labo-panel');
  function setLabo(open) {
    if (!laboPanel) return;
    laboPanel.hidden = !open;
    laboBtn.setAttribute('aria-expanded', String(open));
  }
  laboBtn?.addEventListener('click', (e) => { e.stopPropagation(); setLabo(laboPanel.hidden); });
  document.querySelector('.labo-close')?.addEventListener('click', () => setLabo(false));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setLabo(false); });
  document.addEventListener('click', (e) => {
    if (laboPanel && !laboPanel.hidden && !laboPanel.contains(e.target) && e.target !== laboBtn) setLabo(false);
  });

  // Ferme le menu quand on clique ailleurs
  document.addEventListener('click', (e) => { if (menu.open && !menu.contains(e.target)) menu.open = false; });

  media.addEventListener('change', () => { if (stored() === 'auto') apply('auto'); });

  apply(stored());
})();
