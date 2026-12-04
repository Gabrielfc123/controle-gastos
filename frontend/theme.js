(() => {
  'use strict';

  const storageKey = 'controle-gastos.theme';
  const system = window.matchMedia('(prefers-color-scheme: dark)');
  const root = document.documentElement;
  const labels = { light: 'Claro', dark: 'Escuro', system: 'Automático' };
  const valid = value => Object.hasOwn(labels, value);
  let choice = 'system';
  let syncPicker = () => {};

  function sync() {
    const theme = choice === 'system' ? (system.matches ? 'dark' : 'light') : choice;
    if (theme !== root.dataset.theme) {
      root.dataset.theme = theme;
      window.dispatchEvent(new Event('app-themechange'));
    }
    document.querySelector('meta[name="theme-color"]').content = theme === 'dark' ? '#0e1321' : '#f3f5fa';
    syncPicker(theme);
  }

  try {
    const saved = localStorage.getItem(storageKey);
    if (valid(saved)) choice = saved;
  } catch {}
  sync();

  system.addEventListener('change', sync);
  document.addEventListener('DOMContentLoaded', () => {
    const picker = document.getElementById('nav-theme');
    if (!picker) return;
    const trigger = picker.querySelector('#nav-theme-button');
    const icon = picker.querySelector('#nav-theme-icon');
    const panel = picker.querySelector('#nav-theme-options');
    const options = [...panel.querySelectorAll('[data-theme-choice]')];

    function setOpen(open, returnFocus = false) {
      panel.hidden = !open;
      trigger.setAttribute('aria-expanded', String(open));
      if (open) options.find(option => option.dataset.themeChoice === choice).focus();
      if (returnFocus) trigger.focus();
    }

    syncPicker = theme => {
      icon.textContent = theme === 'dark' ? '☾' : '☀︎';
      trigger.setAttribute('aria-label', `Tema, ${labels[choice]}`);
      for (const option of options) {
        option.setAttribute('aria-pressed', String(option.dataset.themeChoice === choice));
      }
    };
    sync();

    trigger.addEventListener('click', () => setOpen(panel.hidden));
    for (const option of options) {
      option.addEventListener('click', () => {
        choice = option.dataset.themeChoice;
        try { localStorage.setItem(storageKey, choice); } catch {}
        sync();
        setOpen(false, true);
      });
    }
    picker.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || panel.hidden) return;
      event.preventDefault();
      setOpen(false, true);
    });
    picker.addEventListener('focusout', event => {
      if (!picker.contains(event.relatedTarget)) setOpen(false);
    });
    document.addEventListener('pointerdown', event => {
      if (!panel.hidden && !picker.contains(event.target)) setOpen(false);
    });
  });
  window.addEventListener('storage', event => {
    if (event.key !== storageKey && event.key !== null) return;
    choice = valid(event.newValue) ? event.newValue : 'system';
    sync();
  });
})();
