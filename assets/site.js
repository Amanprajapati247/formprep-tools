/**
 * Shared site UI helpers: theme toggle, mobile navigation, current year,
 * quick-action preset chips, and drag-and-drop file binding.
 */

const THEME_STORAGE_KEY = 'formprep_theme';

function applyTheme(theme) {
  if (theme === 'dark') {
    document.documentElement.setAttribute('data-theme', 'dark');
  } else {
    document.documentElement.removeAttribute('data-theme');
  }
}

function initThemeToggle() {
  let saved = 'light';
  try {
    saved = localStorage.getItem(THEME_STORAGE_KEY) || 'light';
  } catch {
    saved = 'light';
  }
  applyTheme(saved);

  const navWrap = document.querySelector('.nav-wrap');
  if (!navWrap) return;

  let controls = navWrap.querySelector('.nav-controls');
  const menuBtn = navWrap.querySelector('[data-nav-toggle]');
  if (!controls) {
    controls = document.createElement('div');
    controls.className = 'nav-controls';
    navWrap.appendChild(controls);
    if (menuBtn) {
      controls.appendChild(menuBtn);
    }
  }

  let btn = controls.querySelector('[data-theme-toggle]');
  if (!btn) {
    btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'theme-toggle';
    btn.setAttribute('data-theme-toggle', 'true');
    btn.setAttribute('aria-label', 'Toggle dark or light studio theme');
    if (menuBtn) {
      controls.insertBefore(btn, menuBtn);
    } else {
      controls.appendChild(btn);
    }
  }

  const syncLabel = (t) => {
    btn.textContent = t === 'dark' ? 'Light Mode' : 'Dark Mode';
  };
  syncLabel(saved);

  btn.addEventListener('click', () => {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    syncLabel(next);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors in private mode
    }
  });
}

function initQuickChips() {
  document.querySelectorAll('[data-chip-group]').forEach((group) => {
    const chips = Array.from(group.querySelectorAll('[data-chip-set]'));
    chips.forEach((chip) => {
      chip.addEventListener('click', () => {
        chips.forEach((c) => c.classList.remove('is-active'));
        chip.classList.add('is-active');

        try {
          const updates = JSON.parse(chip.getAttribute('data-chip-set') || '{}');
          Object.entries(updates).forEach(([selector, val]) => {
            const target = document.querySelector(selector);
            if (!target) return;
            target.value = String(val);
            target.dispatchEvent(new Event('input', { bubbles: true }));
            target.dispatchEvent(new Event('change', { bubbles: true }));
          });
        } catch {
          // Ignore malformed JSON attribute
        }

        const clickSelector = chip.getAttribute('data-chip-click');
        if (clickSelector) {
          const actionBtn = document.querySelector(clickSelector);
          if (actionBtn && !actionBtn.disabled) {
            actionBtn.click();
          }
        }
      });
    });
  });
}

export function initSiteChrome() {
  initThemeToggle();
  initQuickChips();

  const toggleBtn = document.querySelector('[data-nav-toggle]');
  const nav = document.querySelector('[data-site-nav]');

  if (toggleBtn && nav) {
    toggleBtn.addEventListener('click', () => {
      const open = nav.classList.toggle('is-open');
      toggleBtn.setAttribute('aria-expanded', String(open));
    });
  }

  document.querySelectorAll('[data-current-year]').forEach((el) => {
    el.textContent = String(new Date().getFullYear());
  });
}

/**
 * Attaches click, keyboard, and drag-and-drop selection to a .dropzone wrapper.
 */
export function bindDropzone(dropzoneEl, inputEl, onFiles) {
  if (!dropzoneEl || !inputEl) return;

  dropzoneEl.addEventListener('click', (event) => {
    if (event.target !== inputEl) {
      inputEl.click();
    }
  });

  dropzoneEl.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      inputEl.click();
    }
  });

  inputEl.addEventListener('change', () => {
    if (inputEl.files && inputEl.files.length > 0) {
      onFiles(Array.from(inputEl.files));
      inputEl.value = '';
    }
  });

  ['dragenter', 'dragover'].forEach((evt) => {
    dropzoneEl.addEventListener(evt, (event) => {
      event.preventDefault();
      dropzoneEl.classList.add('is-dragover');
    });
  });

  ['dragleave', 'drop'].forEach((evt) => {
    dropzoneEl.addEventListener(evt, (event) => {
      event.preventDefault();
      dropzoneEl.classList.remove('is-dragover');
    });
  });

  dropzoneEl.addEventListener('drop', (event) => {
    const files = Array.from(event.dataTransfer?.files || []);
    if (files.length > 0) {
      onFiles(files);
    }
  });
}

export function downloadBytesOrBlob(dataOrBlob, mimeType, filename) {
  const blob = dataOrBlob instanceof Blob ? dataOrBlob : new Blob([dataOrBlob], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

initSiteChrome();
