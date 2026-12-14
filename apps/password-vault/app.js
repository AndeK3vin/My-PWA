import {
  createEmptyVaultData,
  createEncryptedVault,
  unlockVault,
  encryptVaultPayload,
  changeMasterPassword,
  getFaceIdSlot,
  addFaceIdKeySlot,
  removeFaceIdKeySlot,
  unlockVaultWithPrfSecret,
  serializeEnvelope,
  parseAndValidateEnvelope,
  mergeVaultData,
  findDuplicatePasswords,
  generateId,
  normalizeEntry,
  normalizeAccount,
  DEFAULT_CATEGORIES,
  computeDashboardCategoryLayout,
  normalizeCategoryMeta,
} from './crypto.js';

import {
  isWebAuthnAvailable,
  isPlatformBiometricsAvailable,
  registerFaceIdPrf,
  authenticateFaceIdPrf,
} from './webauthn.js';

import {
  BRAND_ICONS,
  getBrandIconByKey,
  suggestBrandIconForTitle,
  createBrandSvgElement,
  renderEntryAvatar,
  processLogoImageFile,
  trimTransparentBoundsDataUrl,
} from './brand-icons.js';

import {
  DEFAULT_SETTINGS,
  loadEncryptedVault,
  saveEncryptedVault,
  loadSettings,
  saveSettings,
  loadBackupStatus,
  incrementPendingChanges,
  markBackupExported,
  loadLockoutState,
  saveLockoutState,
  resetLockoutState,
  wipeLocalStorage,
  requestPersistentStorage,
  calculateLockoutDelaySeconds,
  evaluateBackupReminder,
  buildBackupFileName,
  shouldAutoWipeVault,
} from './storage.js';

const APP_VERSION = 'v1.11.1';
const PROTECTED_CATEGORY = 'Varie';
const PREDEFINED_CATEGORY_SET = new Set(DEFAULT_CATEGORIES);

const APP_ICON_THEMES = {
  monochrome: {
    bgStart: '#2c2c30',
    bgEnd: '#0d0d0f',
    lock: '#f5f5f7',
    keyhole: '#151517',
    png: './icon-monochrome-180.png',
  },
  'titanium-gold': {
    bgStart: '#29241c',
    bgEnd: '#12100b',
    lock: '#e2be62',
    keyhole: '#1a1610',
    png: './icon-titanium-gold-180.png',
  },
  'obsidian-emerald': {
    bgStart: '#102d24',
    bgEnd: '#071611',
    lock: '#34d399',
    keyhole: '#0a1e18',
    png: './icon-obsidian-emerald-180.png',
  },
  'graphite-indigo': {
    bgStart: '#211c3a',
    bgEnd: '#0e0b1c',
    lock: '#a78bfa',
    keyhole: '#151129',
    png: './icon-graphite-indigo-180.png',
  },
};

let appIconGradSeq = 0;

const THEME_META_BG = {
  monochrome: { light: '#f5f5f7', dark: '#000000' },
  'titanium-gold': { light: '#f6f5f1', dark: '#0b0b0d' },
  'obsidian-emerald': { light: '#f3f6f5', dark: '#090d0c' },
  'graphite-indigo': { light: '#f5f5fa', dark: '#0a0a0f' },
};

const systemDarkQuery =
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-color-scheme: dark)')
    : null;

const copyFeedbackTimers = new WeakMap();

// Stato applicativo (i dati decifrati e la DEK vivono SOLO qui in RAM e vengono azzerati al blocco)
const state = {
  envelope: null,
  dekKey: null,
  vaultData: null,
  settings: { ...DEFAULT_SETTINGS },
  backupStatus: { lastBackupAt: null, pendingChangesCount: 0 },
  lockout: { failedAttempts: 0, lockedUntil: 0 },

  currentView: 'loading',
  selectedEntryId: null,
  selectedAccountId: null,
  editingEntryId: null,
  editorMultiAccount: false,
  editorCommonFields: [],
  editorDraftAccounts: [],
  editorInitialSnapshot: '',
  editorIcon: null,
  editorIconManuallySet: false,
  pendingCustomLogoCallback: null,
  searchQuery: '',
  activeFilter: 'DASHBOARD', // 'DASHBOARD' | 'ALL' | 'FAVORITES' | 'DUPLICATES' | 'EMAIL' | <nome categoria>
  activeEmailFilter: null,

  hiddenAtMs: null,
  inactivityTimerId: null,
  lockoutIntervalId: null,
  toastTimerId: null,
  isModalOpen: false,
  modalScrollLockY: 0,
  pendingImportContext: null, // 'setup' | 'unlocked'
  swRegistration: null,
  waitingWorker: null,
  reloadingForUpdate: false,
};

// Riferimenti DOM
const $ = (id) => document.getElementById(id);

const views = {
  loading: $('view-loading'),
  setup: $('view-setup'),
  lock: $('view-lock'),
  main: $('view-main'),
  detail: $('view-detail'),
  editor: $('view-editor'),
  settings: $('view-settings'),
};

function isUnlocked() {
  return Boolean(state.dekKey && state.vaultData);
}

function resolveColorScheme(mode = state.settings?.themeMode) {
  if (mode === 'dark' || mode === 'light') return mode;
  return systemDarkQuery?.matches ? 'dark' : 'light';
}

function resolveAppIconStyle(settings = state.settings) {
  const s = settings || DEFAULT_SETTINGS;
  if (s.appIconStyle && s.appIconStyle !== 'auto' && APP_ICON_THEMES[s.appIconStyle]) {
    return s.appIconStyle;
  }
  return APP_ICON_THEMES[s.themePalette] ? s.themePalette : 'monochrome';
}

function createAppIconSvg(styleKey) {
  const t = APP_ICON_THEMES[styleKey] || APP_ICON_THEMES.monochrome;
  const gradId = `app-icon-grad-${++appIconGradSeq}`;

  const svg = createSvgElement('svg', {
    viewBox: '0 0 512 512',
    'aria-hidden': 'true',
  });

  const defs = createSvgElement('defs');
  const grad = createSvgElement('linearGradient', {
    id: gradId,
    x1: '0%',
    y1: '0%',
    x2: '100%',
    y2: '100%',
  });
  grad.append(
    createSvgElement('stop', { offset: '0%', 'stop-color': t.bgStart }),
    createSvgElement('stop', { offset: '100%', 'stop-color': t.bgEnd })
  );
  defs.appendChild(grad);

  svg.append(
    defs,
    createSvgElement('rect', { width: '512', height: '512', fill: `url(#${gradId})` }),
    createSvgElement('path', {
      d: 'M176 232v-48c0-44.2 35.8-80 80-80s80 35.8 80 80v48',
      fill: 'none',
      stroke: t.lock,
      'stroke-width': '34',
      'stroke-linecap': 'round',
    }),
    createSvgElement('rect', {
      x: '132',
      y: '224',
      width: '248',
      height: '184',
      rx: '34',
      fill: t.lock,
    }),
    createSvgElement('circle', { cx: '256', cy: '304', r: '24', fill: t.keyhole }),
    createSvgElement('rect', {
      x: '245',
      y: '314',
      width: '22',
      height: '46',
      rx: '11',
      fill: t.keyhole,
    })
  );

  return svg;
}

function buildAppIconDataUrl(styleKey) {
  const t = APP_ICON_THEMES[styleKey] || APP_ICON_THEMES.monochrome;
  const raw = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><defs><linearGradient id="g" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="${t.bgStart}"/><stop offset="100%" stop-color="${t.bgEnd}"/></linearGradient></defs><rect width="512" height="512" rx="112" fill="url(#g)"/><path d="M176 232v-48c0-44.2 35.8-80 80-80s80 35.8 80 80v48" fill="none" stroke="${t.lock}" stroke-width="34" stroke-linecap="round"/><rect x="132" y="224" width="248" height="184" rx="34" fill="${t.lock}"/><circle cx="256" cy="304" r="24" fill="${t.keyhole}"/><rect x="245" y="314" width="22" height="46" rx="11" fill="${t.keyhole}"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(raw)}`;
}

function renderAppEmblems(styleKey) {
  const resolved = APP_ICON_THEMES[styleKey] ? styleKey : 'monochrome';
  const theme = APP_ICON_THEMES[resolved];

  document.querySelectorAll('.app-emblem').forEach((el) => {
    el.replaceChildren(createAppIconSvg(resolved));
  });

  const favicon = $('link-favicon');
  if (favicon) {
    favicon.href = buildAppIconDataUrl(resolved);
  }
  const appleIcon = $('link-apple-touch-icon');
  if (appleIcon && theme.png) {
    appleIcon.href = theme.png;
  }
}

function renderAppearanceSettingsUI() {
  const s = state.settings || DEFAULT_SETTINGS;

  document.querySelectorAll('#theme-palette-grid .theme-swatch-btn').forEach((btn) => {
    const active = btn.dataset.palette === s.themePalette;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  });

  const resolvedThemeIcon = APP_ICON_THEMES[s.themePalette] ? s.themePalette : 'monochrome';
  document.querySelectorAll('#app-icon-grid .app-icon-btn').forEach((btn) => {
    const styleChoice = btn.dataset.iconStyle;
    const active = styleChoice === (s.appIconStyle || 'auto');
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    const mini = btn.querySelector('.app-icon-mini');
    if (mini) {
      const previewStyle = styleChoice === 'auto' ? resolvedThemeIcon : styleChoice;
      mini.replaceChildren(createAppIconSvg(previewStyle));
    }
  });

  document.querySelectorAll('#theme-mode-control .segmented-btn').forEach((btn) => {
    const active = btn.dataset.mode === s.themeMode;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  });

  const glassEl = $('set-ui-glass');
  const animEl = $('set-ui-animations');
  const staggerEl = $('set-ui-tile-stagger');
  const sheetEl = $('set-ui-sheet-modals');
  if (glassEl) glassEl.checked = Boolean(s.uiGlass);
  if (animEl) animEl.checked = Boolean(s.uiAnimations);
  if (staggerEl) {
    staggerEl.checked = Boolean(s.uiTileStagger);
    staggerEl.disabled = !s.uiAnimations;
    const row = staggerEl.closest('.settings-toggle-row');
    if (row) row.classList.toggle('is-disabled', !s.uiAnimations);
  }
  if (sheetEl) sheetEl.checked = Boolean(s.uiSheetModals);
}

function applyAppearancePreferences(settings = state.settings) {
  const s = settings || DEFAULT_SETTINGS;
  const root = document.documentElement;
  const resolved = resolveColorScheme(s.themeMode);

  root.dataset.theme = s.themePalette || 'monochrome';
  root.dataset.colorScheme = s.themeMode || 'auto';
  root.dataset.resolvedScheme = resolved;
  root.dataset.glass = s.uiGlass ? 'on' : 'off';
  root.dataset.animations = s.uiAnimations ? 'on' : 'off';
  root.dataset.stagger = s.uiTileStagger ? 'on' : 'off';
  root.dataset.sheetModals = s.uiSheetModals ? 'on' : 'off';

  const bgPalette = THEME_META_BG[root.dataset.theme] || THEME_META_BG.monochrome;
  const lightMeta = $('meta-theme-color-light');
  const darkMeta = $('meta-theme-color-dark');
  if (lightMeta) {
    lightMeta.content = resolved === 'dark' && s.themeMode === 'dark' ? bgPalette.dark : bgPalette.light;
  }
  if (darkMeta) {
    darkMeta.content = resolved === 'light' && s.themeMode === 'light' ? bgPalette.light : bgPalette.dark;
  }

  renderAppEmblems(resolveAppIconStyle(s));
  renderAppearanceSettingsUI();
}

async function updateAppearanceSetting(patch) {
  state.settings = await saveSettings({ ...state.settings, ...patch });
  applyAppearancePreferences(state.settings);
  if (isUnlocked()) {
    await persistVaultChanges(false);
  }
}

function showView(name) {
  const viewChanged = state.currentView !== name;
  state.currentView = name;
  for (const [key, el] of Object.entries(views)) {
    const isTarget = key === name;
    el.classList.toggle('hidden', !isTarget);
    if (isTarget) {
      if (viewChanged && state.settings?.uiAnimations) {
        el.classList.remove('view-enter');
        void el.offsetWidth;
        el.classList.add('view-enter');
      } else if (!state.settings?.uiAnimations) {
        el.classList.remove('view-enter');
      }
    }
  }
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function showToast(message) {
  const el = $('toast');
  el.textContent = message;
  el.setAttribute('aria-hidden', 'false');
  el.classList.add('is-visible');
  clearTimeout(state.toastTimerId);
  state.toastTimerId = setTimeout(() => {
    el.classList.remove('is-visible');
    el.setAttribute('aria-hidden', 'true');
  }, 2600);
}

function formatDateTime(isoString) {
  if (!isoString) return 'Mai';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return 'Data non valida';
  return date.toLocaleString('it-IT', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function isSafeHttpUrl(url) {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

async function copyToClipboard(text, label = 'Testo', triggerBtn = null) {
  if (!text) return;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    if (triggerBtn) {
      const prevTimer = copyFeedbackTimers.get(triggerBtn);
      if (prevTimer) clearTimeout(prevTimer);
      if (!triggerBtn.dataset.origLabel) {
        triggerBtn.dataset.origLabel = triggerBtn.textContent;
      }
      triggerBtn.textContent = '✓ Copiato';
      triggerBtn.classList.add('btn-copied');
      const timerId = setTimeout(() => {
        triggerBtn.textContent = triggerBtn.dataset.origLabel || 'Copia';
        triggerBtn.classList.remove('btn-copied');
        copyFeedbackTimers.delete(triggerBtn);
      }, 1200);
      copyFeedbackTimers.set(triggerBtn, timerId);
    }
    showToast(`${label} copiato negli appunti`);
  } catch {
    showToast('Impossibile copiare automaticamente');
  }
}

/* =========================================================
 * Gestione sicurezza sessione, auto-lock e Privacy Shield
 * ========================================================= */

function lockVault(reasonMessage = null) {
  // Azzeriamo subito i riferimenti sensibili in RAM e puliamo il DOM
  state.dekKey = null;
  state.vaultData = null;
  state.selectedEntryId = null;
  state.selectedAccountId = null;
  state.editingEntryId = null;
  state.editorMultiAccount = false;
  state.editorCommonFields = [];
  state.editorDraftAccounts = [];
  state.editorInitialSnapshot = '';
  state.editorIcon = null;
  state.editorIconManuallySet = false;
  state.pendingCustomLogoCallback = null;
  state.searchQuery = '';
  state.activeFilter = 'DASHBOARD';
  state.activeEmailFilter = null;
  state.hiddenAtMs = null;

  clearTimeout(state.inactivityTimerId);
  state.inactivityTimerId = null;

  $('entries-list').replaceChildren();
  $('categories-grid').replaceChildren();
  $('dashboard-duplicates-pill').textContent = '';
  $('dashboard-duplicates-pill').classList.add('hidden');
  $('detail-title').textContent = '';
  $('detail-category').textContent = '';
  $('detail-updated').textContent = '';
  $('detail-avatar').replaceChildren();
  $('detail-accounts-bar').replaceChildren();
  $('detail-duplicate-box').textContent = '';
  $('detail-duplicate-box').classList.add('hidden');
  $('detail-common-fields').replaceChildren();
  $('detail-common-card').classList.add('hidden');
  $('detail-fields').replaceChildren();
  $('entry-title').value = '';
  $('entry-url').value = '';
  $('editor-logo-preview').replaceChildren();
  $('editor-common-fields-list').replaceChildren();
  $('editor-common-fields-section').classList.add('hidden');
  $('editor-accounts-container').replaceChildren();
  $('settings-categories-list').replaceChildren();
  $('settings-quick-emails-list').replaceChildren();
  $('new-category-input').value = '';
  $('new-quick-email-input').value = '';
  $('search-input').value = '';
  $('search-clear').classList.add('hidden');
  $('unlock-password').value = '';
  $('unlock-password').type = 'password';
  $('unlock-error').classList.add('hidden');
  closeModal();

  if (state.envelope) {
    showView('lock');
    updateFaceIdLockUI();
    updateLockoutUI();
    if (reasonMessage) {
      showToast(reasonMessage);
    }
  } else {
    showView('setup');
  }
}

function resetInactivityTimer() {
  clearTimeout(state.inactivityTimerId);
  if (!isUnlocked()) return;

  const ms = state.settings.inactivityLockMinutes * 60 * 1000;
  state.inactivityTimerId = setTimeout(() => {
    if (isUnlocked()) {
      lockVault('Vault bloccato per inattività');
    }
  }, ms);
}

function handleVisibilityChange() {
  const shield = $('privacy-shield');
  if (document.hidden) {
    if (isUnlocked()) {
      shield.classList.remove('hidden');
      state.hiddenAtMs = Date.now();
      if (state.settings.backgroundLockSeconds === 0) {
        lockVault();
      }
    }
  } else {
    if (isUnlocked() && state.hiddenAtMs !== null) {
      const elapsedSec = (Date.now() - state.hiddenAtMs) / 1000;
      state.hiddenAtMs = null;
      if (elapsedSec >= state.settings.backgroundLockSeconds) {
        lockVault('Vault bloccato al rientro');
      } else {
        resetInactivityTimer();
      }
    }
    shield.classList.add('hidden');
    if (state.swRegistration) {
      state.swRegistration.update().catch(() => {});
    }
  }
}

function setupSessionListeners() {
  document.addEventListener('visibilitychange', handleVisibilityChange);
  window.addEventListener('pagehide', () => {
    if (isUnlocked()) {
      $('privacy-shield').classList.remove('hidden');
      state.hiddenAtMs = Date.now();
      if (state.settings.backgroundLockSeconds === 0) {
        lockVault();
      }
    }
  });
  window.addEventListener('focus', () => {
    if (!document.hidden) {
      $('privacy-shield').classList.add('hidden');
    }
  });

  const activityEvents = ['pointerdown', 'keydown', 'touchstart', 'scroll'];
  for (const ev of activityEvents) {
    window.addEventListener(ev, () => {
      if (isUnlocked()) resetInactivityTimer();
    }, { passive: true });
  }
}

/* =========================================================
 * Gestione ritardo progressivo su tentativi errati
 * ========================================================= */

function updateLockoutUI() {
  clearInterval(state.lockoutIntervalId);
  const banner = $('lockout-banner');
  const submitBtn = $('unlock-submit');
  const faceIdBtn = $('btn-unlock-faceid');
  const input = $('unlock-password');

  const tick = () => {
    const remainingMs = state.lockout.lockedUntil - Date.now();
    if (remainingMs > 0) {
      const secs = Math.ceil(remainingMs / 1000);
      banner.textContent = `Troppi tentativi errati. Attendi ${secs} secondi prima di riprovare.`;
      banner.classList.remove('hidden');
      submitBtn.disabled = true;
      faceIdBtn.disabled = true;
      input.disabled = true;
    } else {
      banner.classList.add('hidden');
      submitBtn.disabled = false;
      faceIdBtn.disabled = false;
      input.disabled = false;
      clearInterval(state.lockoutIntervalId);
    }
  };

  tick();
  if (state.lockout.lockedUntil > Date.now()) {
    state.lockoutIntervalId = setInterval(tick, 300);
  }
}

function getCurrentRpId() {
  return window.location.hostname;
}

function updateFaceIdLockUI() {
  const box = $('faceid-unlock-box');
  const slot = getFaceIdSlot(state.envelope, getCurrentRpId());
  const canUse = Boolean(slot && isWebAuthnAvailable());
  box.classList.toggle('hidden', !canUse);
}

async function renderFaceIdSettingsUI() {
  const statusEl = $('faceid-status-text');
  const enableBtn = $('btn-enable-faceid');
  const disableBtn = $('btn-disable-faceid');

  const rpId = getCurrentRpId();
  const slot = getFaceIdSlot(state.envelope, rpId);
  const webAuthnReady = isWebAuthnAvailable();

  if (!webAuthnReady) {
    statusEl.textContent =
      'Stato: Non disponibile (richiede un browser moderno con supporto WebAuthn su HTTPS).';
    enableBtn.classList.add('hidden');
    disableBtn.classList.add('hidden');
    return;
  }

  if (slot) {
    statusEl.textContent = `Stato: Attivo su questo dominio (${rpId}) dal ${formatDateTime(slot.createdAt)}.`;
    enableBtn.classList.add('hidden');
    disableBtn.classList.remove('hidden');
    return;
  }

  const platformBio = await isPlatformBiometricsAvailable();
  statusEl.textContent = platformBio
    ? 'Stato: Non attivo. Puoi attivarlo ora per sbloccare PW Vault con Face ID.'
    : 'Stato: Non attivo (biometria di piattaforma non rilevata, ma puoi comunque provare l’attivazione).';
  enableBtn.classList.remove('hidden');
  disableBtn.classList.add('hidden');
}

function openEnableFaceIdModal() {
  const rpId = getCurrentRpId();

  const finalizeWithPrfSecret = async (masterPassword, prfData, errEl, btn, defaultLabel) => {
    try {
      const updated = await addFaceIdKeySlot(state.envelope, masterPassword, prfData);
      state.envelope = updated;
      await saveEncryptedVault(state.envelope);
      closeModal();
      await renderFaceIdSettingsUI();
      showToast('Face ID attivato con successo');
    } catch (err) {
      errEl.textContent = err.message || 'Errore durante il salvataggio dello slot Face ID.';
      errEl.classList.remove('hidden');
      btn.disabled = false;
      btn.textContent = defaultLabel;
    } finally {
      if (prfData?.prfSecretBytes instanceof Uint8Array) {
        prfData.prfSecretBytes.fill(0);
      }
    }
  };

  const openSecondStepModal = (masterPassword, meta) => {
    openModal({
      title: 'Completa attivazione Face ID',
      buildBody: (body) => {
        const p = document.createElement('p');
        p.className = 'item-subtitle';
        p.textContent =
          'Passkey creata correttamente. Tocca il pulsante qui sotto per un secondo Face ID e collegarla alla tua cassaforte.';
        const errEl = document.createElement('p');
        errEl.id = 'modal-faceid-step2-err';
        errEl.className = 'error-text hidden';
        body.append(p, errEl);
      },
      actions: [
        { label: 'Annulla', className: 'btn btn-secondary', onClick: closeModal },
        {
          label: 'Conferma Face ID',
          className: 'btn btn-primary',
          onClick: async (btn) => {
            const errEl = $('modal-faceid-step2-err');
            errEl.classList.add('hidden');
            btn.disabled = true;
            btn.textContent = 'Verifica Face ID…';

            try {
              // Chiamata diretta nel click handler per mantenere valida la user-gesture su iOS Safari
              const prfSecretBytes = await authenticateFaceIdPrf(meta);
              await finalizeWithPrfSecret(
                masterPassword,
                { ...meta, prfSecretBytes },
                errEl,
                btn,
                'Conferma Face ID'
              );
            } catch (err) {
              errEl.textContent = err.message || 'Verifica Face ID non riuscita.';
              errEl.classList.remove('hidden');
              btn.disabled = false;
              btn.textContent = 'Conferma Face ID';
            }
          },
        },
      ],
    });
  };

  openModal({
    title: 'Attiva sblocco con Face ID',
    buildBody: (body) => {
      const p = document.createElement('p');
      p.className = 'item-subtitle';
      p.textContent =
        'Inserisci la tua Master Password per autorizzare il collegamento della cassaforte a Face ID su questo dispositivo.';

      const field = document.createElement('label');
      field.className = 'field';
      const span = document.createElement('span');
      span.textContent = 'Master Password attuale';
      const input = document.createElement('input');
      input.id = 'modal-faceid-mp';
      input.type = 'password';
      input.autocomplete = 'current-password';
      input.placeholder = 'Master Password';
      field.append(span, input);

      const errEl = document.createElement('p');
      errEl.id = 'modal-faceid-err';
      errEl.className = 'error-text hidden';

      body.append(p, field, errEl);
    },
    actions: [
      { label: 'Annulla', className: 'btn btn-secondary', onClick: closeModal },
      {
        label: 'Continua con Face ID',
        className: 'btn btn-primary',
        onClick: async (btn) => {
          const masterPassword = $('modal-faceid-mp').value;
          const errEl = $('modal-faceid-err');
          errEl.classList.add('hidden');

          if (!masterPassword) {
            errEl.textContent = 'Inserisci la Master Password attuale.';
            errEl.classList.remove('hidden');
            return;
          }

          btn.disabled = true;
          btn.textContent = 'Attesa Face ID…';

          try {
            // Chiamata WebAuthn immediata (zero await prima) per rispettare la user-gesture di Safari iOS
            const prfData = await registerFaceIdPrf(rpId);
            await finalizeWithPrfSecret(
              masterPassword,
              prfData,
              errEl,
              btn,
              'Continua con Face ID'
            );
          } catch (err) {
            if (err && err.code === 'NEEDS_SECOND_STEP' && err.meta) {
              openSecondStepModal(masterPassword, err.meta);
              return;
            }
            errEl.textContent = err.message || 'Impossibile attivare Face ID.';
            errEl.classList.remove('hidden');
            btn.disabled = false;
            btn.textContent = 'Continua con Face ID';
          }
        },
      },
    ],
  });
}

async function handleFaceIdUnlock() {
  if (state.lockout.lockedUntil > Date.now()) {
    updateLockoutUI();
    return;
  }

  const rpId = getCurrentRpId();
  const slot = getFaceIdSlot(state.envelope, rpId);
  if (!slot) {
    updateFaceIdLockUI();
    return;
  }

  const errEl = $('unlock-error');
  const btn = $('btn-unlock-faceid');
  errEl.classList.add('hidden');
  btn.disabled = true;
  btn.textContent = 'Verifica Face ID…';

  let prfSecretBytes = null;
  try {
    prfSecretBytes = await authenticateFaceIdPrf({
      credentialIdBase64: slot.credentialId,
      rpId: slot.rpId,
      prfSaltBase64: slot.prfSalt,
    });

    const unlocked = await unlockVaultWithPrfSecret(state.envelope, prfSecretBytes, rpId);
    state.dekKey = unlocked.dekKey;
    state.vaultData = unlocked.data;
    if (unlocked.data.settings) {
      state.settings = await saveSettings(unlocked.data.settings);
      applyAppearancePreferences(state.settings);
    } else {
      state.vaultData.settings = { ...state.settings };
    }
    state.lockout = await resetLockoutState();
    $('unlock-password').value = '';
    $('unlock-password').type = 'password';

    resetInactivityTimer();
    renderMainView({ animateStagger: true });
    showView('main');
  } catch (err) {
    errEl.textContent = err.message || 'Impossibile sbloccare con Face ID. Usa la Master Password.';
    errEl.classList.remove('hidden');
  } finally {
    if (prfSecretBytes instanceof Uint8Array) {
      prfSecretBytes.fill(0);
    }
    if (state.lockout.lockedUntil <= Date.now()) {
      btn.disabled = false;
    }
    btn.textContent = 'Sblocca con Face ID';
  }
}

/* =========================================================
 * Persistenza dati cifrati + stato backup
 * ========================================================= */

async function persistVaultChanges(markModified = true) {
  state.vaultData.settings = { ...state.settings };
  state.envelope = await encryptVaultPayload(state.envelope, state.dekKey, state.vaultData);
  await saveEncryptedVault(state.envelope);
  if (markModified) {
    state.backupStatus = await incrementPendingChanges(1);
  }
  updateBackupIndicators();
}

function updateBackupIndicators() {
  const entriesCount = state.vaultData ? state.vaultData.entries.length : 0;
  const reminder = evaluateBackupReminder(state.backupStatus, state.settings, entriesCount);

  $('settings-badge').classList.toggle('hidden', !reminder.needed);

  const settingsReminderEl = $('settings-backup-reminder');
  if (reminder.needed) {
    settingsReminderEl.textContent = reminder.message;
    settingsReminderEl.classList.remove('hidden');
  } else {
    settingsReminderEl.classList.add('hidden');
  }

  const statusText = state.backupStatus.lastBackupAt
    ? `Ultimo backup esportato: ${formatDateTime(state.backupStatus.lastBackupAt)} · Modifiche non esportate: ${state.backupStatus.pendingChangesCount}`
    : `Nessun backup ancora esportato · Modifiche pendenti: ${state.backupStatus.pendingChangesCount}`;
  $('settings-backup-status').textContent = statusText;

  const folderHint = $('settings-backup-folder-hint');
  if (state.settings.backupFolderNote) {
    folderHint.textContent = `Promemoria cartella: ${state.settings.backupFolderNote}`;
    folderHint.classList.remove('hidden');
  } else {
    folderHint.classList.add('hidden');
  }
}

/* =========================================================
 * Rendering vista principale (Dashboard Categorie, Tutte/Preferiti, Trova)
 * ========================================================= */

const CATEGORY_VISUALS = {
  Importanti: {
    icon: 'crown',
    color: '#d4a017',
    bg: 'rgba(212, 160, 23, 0.14)',
    border: 'rgba(212, 160, 23, 0.38)',
    glow: 'rgba(212, 160, 23, 0.34)',
  },
  Mail: {
    icon: 'mail',
    color: '#0ea5e9',
    bg: 'rgba(14, 165, 233, 0.14)',
    border: 'rgba(14, 165, 233, 0.36)',
    glow: 'rgba(14, 165, 233, 0.32)',
  },
  Gaming: {
    icon: 'gamepad',
    color: '#ff6b00',
    bg: 'rgba(255, 107, 0, 0.15)',
    border: 'rgba(255, 107, 0, 0.42)',
    glow: 'rgba(255, 107, 0, 0.36)',
  },
  Finanza: {
    icon: 'euro',
    color: '#8b5cf6',
    bg: 'rgba(139, 92, 246, 0.15)',
    border: 'rgba(139, 92, 246, 0.38)',
    glow: 'rgba(139, 92, 246, 0.34)',
  },
  Varie: {
    icon: 'grid',
    color: '#22c55e',
    bg: 'rgba(34, 197, 94, 0.14)',
    border: 'rgba(34, 197, 94, 0.36)',
    glow: 'rgba(34, 197, 94, 0.32)',
  },
};

const DEFAULT_CATEGORY_VISUAL = {
  icon: 'folder',
  color: '#14b8a6',
  bg: 'rgba(20, 184, 166, 0.14)',
  border: 'rgba(20, 184, 166, 0.35)',
  glow: 'rgba(20, 184, 166, 0.3)',
};

const CATEGORY_CUSTOM_COLORS = [
  '#14b8a6',
  '#ec4899',
  '#6366f1',
  '#06b6d4',
  '#f59e0b',
  '#ef4444',
  '#84cc16',
  '#64748b',
];

const CATEGORY_PRESET_ICONS = [
  { key: 'folder', label: 'Cartella' },
  { key: 'briefcase', label: 'Lavoro' },
  { key: 'home', label: 'Casa' },
  { key: 'shopping-bag', label: 'Acquisti' },
  { key: 'heart', label: 'Salute' },
  { key: 'graduation', label: 'Studio' },
  { key: 'plane', label: 'Viaggi' },
  { key: 'car', label: 'Auto' },
  { key: 'music', label: 'Musica' },
  { key: 'tv', label: 'Streaming' },
  { key: 'cloud', label: 'Cloud' },
  { key: 'code', label: 'Sviluppo' },
  { key: 'shield', label: 'Sicurezza' },
  { key: 'key', label: 'Chiavi' },
  { key: 'globe', label: 'Web' },
  { key: 'phone', label: 'Telefono' },
  { key: 'camera', label: 'Foto' },
  { key: 'book', label: 'Documenti' },
  { key: 'bolt', label: 'Utenze' },
  { key: 'star', label: 'Preferiti' },
  { key: 'gift', label: 'Regali' },
  { key: 'users', label: 'Famiglia' },
  { key: 'credit-card', label: 'Carte' },
  { key: 'lock', label: 'Privato' },
];

const CATEGORY_QUICK_EMOJIS = [
  '💼', '🏠', '🛒', '❤️', '🎓',
  '✈️', '🚗', '🎵', '🎬', '☁️',
  '💻', '🛡️', '🔑', '🌐', '📱',
  '📷', '📚', '⚡', '⭐', '👨‍👩‍👧',
];

function hexToRgb(hex) {
  const match = /^#([0-9a-fA-F]{6})$/.exec(String(hex || '').trim());
  if (!match) return { r: 20, g: 184, b: 166 };
  const int = parseInt(match[1], 16);
  return { r: (int >> 16) & 255, g: (int >> 8) & 255, b: int & 255 };
}

function buildVisualFromHex(hex) {
  const clean = /^#[0-9a-fA-F]{6}$/.test(String(hex || '')) ? hex.toLowerCase() : '#14b8a6';
  const { r, g, b } = hexToRgb(clean);
  return {
    color: clean,
    bg: `rgba(${r}, ${g}, ${b}, 0.14)`,
    border: `rgba(${r}, ${g}, ${b}, 0.36)`,
    glow: `rgba(${r}, ${g}, ${b}, 0.32)`,
  };
}

function getDeterministicColorForName(name) {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  return CATEGORY_CUSTOM_COLORS[hash % CATEGORY_CUSTOM_COLORS.length];
}

function extractLatestGrapheme(value) {
  const clean = String(value ?? '').replace(/\s+/g, '');
  if (!clean) return '';
  let segments;
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    const seg = new Intl.Segmenter('it', { granularity: 'grapheme' });
    segments = Array.from(seg.segment(clean), (s) => s.segment);
  } else {
    segments = Array.from(clean);
  }
  if (segments.length === 0) return '';
  const picked = segments[segments.length - 1];
  return picked.length <= 16 ? picked : picked.slice(0, 16);
}

function getCategoryVisual(categoryName) {
  const base = CATEGORY_VISUALS[categoryName];
  const meta = state.vaultData?.categoryMeta?.[categoryName];

  const colorVisual = meta?.color
    ? buildVisualFromHex(meta.color)
    : base
      ? { color: base.color, bg: base.bg, border: base.border, glow: base.glow }
      : buildVisualFromHex(getDeterministicColorForName(String(categoryName || 'Varie')));

  const iconType =
    meta?.iconType && meta?.iconValue ? meta.iconType : 'svg';
  const iconValue =
    meta?.iconType && meta?.iconValue
      ? meta.iconValue
      : base?.icon || DEFAULT_CATEGORY_VISUAL.icon;

  return {
    ...colorVisual,
    iconType,
    iconValue,
    icon: iconValue,
  };
}

function createSvgElement(tag, attrs = {}) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

function createCategorySvgIcon(iconKey) {
  const svg = createSvgElement('svg', {
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '2.1',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
  });

  if (iconKey === 'crown') {
    svg.append(
      createSvgElement('path', { d: 'M3 18h18l-1.5-10-4.5 4-3-6-3 6-4.5-4z' }),
      createSvgElement('path', { d: 'M5 21h14' })
    );
  } else if (iconKey === 'mail') {
    svg.append(
      createSvgElement('rect', { x: '3', y: '5', width: '18', height: '14', rx: '2.5' }),
      createSvgElement('path', { d: 'M3.5 7l8.5 6 8.5-6' })
    );
  } else if (iconKey === 'gamepad') {
    svg.append(
      createSvgElement('rect', { x: '2.5', y: '7', width: '19', height: '11', rx: '5.5' }),
      createSvgElement('path', { d: 'M6.5 12.5h4M8.5 10.5v4' }),
      createSvgElement('circle', { cx: '15.5', cy: '11', r: '1', fill: 'currentColor', stroke: 'none' }),
      createSvgElement('circle', { cx: '17.5', cy: '13.5', r: '1', fill: 'currentColor', stroke: 'none' })
    );
  } else if (iconKey === 'euro') {
    svg.append(
      createSvgElement('path', { d: 'M17 6.5a6 6 0 1 0 0 11' }),
      createSvgElement('path', { d: 'M4.5 10.5h8.5M4.5 13.5h7.5' })
    );
  } else if (iconKey === 'grid') {
    svg.append(
      createSvgElement('rect', { x: '3.5', y: '3.5', width: '7', height: '7', rx: '2' }),
      createSvgElement('rect', { x: '13.5', y: '3.5', width: '7', height: '7', rx: '2' }),
      createSvgElement('rect', { x: '3.5', y: '13.5', width: '7', height: '7', rx: '2' }),
      createSvgElement('rect', { x: '13.5', y: '13.5', width: '7', height: '7', rx: '2' })
    );
  } else if (iconKey === 'briefcase') {
    svg.append(
      createSvgElement('rect', { x: '3', y: '7', width: '18', height: '13', rx: '2' }),
      createSvgElement('path', { d: 'M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2' }),
      createSvgElement('path', { d: 'M3 12h18' })
    );
  } else if (iconKey === 'home') {
    svg.append(
      createSvgElement('path', { d: 'M3 11l9-7 9 7' }),
      createSvgElement('path', { d: 'M5 10v10h14V10' }),
      createSvgElement('path', { d: 'M10 20v-5h4v5' })
    );
  } else if (iconKey === 'shopping-bag') {
    svg.append(
      createSvgElement('path', { d: 'M6 8h12l1 12H5z' }),
      createSvgElement('path', { d: 'M9 8V6a3 3 0 0 1 6 0v2' })
    );
  } else if (iconKey === 'heart') {
    svg.append(
      createSvgElement('path', {
        d: 'M12 20s-7-4.5-8.5-9A5 5 0 0 1 12 6.5 5 5 0 0 1 20.5 11C19 15.5 12 20 12 20z',
      })
    );
  } else if (iconKey === 'graduation') {
    svg.append(
      createSvgElement('path', { d: 'M2 10l10-5 10 5-10 5z' }),
      createSvgElement('path', { d: 'M6 12v5c0 1.7 2.7 3 6 3s6-1.3 6-3v-5' })
    );
  } else if (iconKey === 'plane') {
    svg.append(
      createSvgElement('path', {
        d: 'M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5z',
      })
    );
  } else if (iconKey === 'car') {
    svg.append(
      createSvgElement('path', { d: 'M5 11l2-5h10l2 5v6H5z' }),
      createSvgElement('path', { d: 'M3 13h18M7 17v2M17 17v2' }),
      createSvgElement('circle', { cx: '7.5', cy: '14.5', r: '1', fill: 'currentColor', stroke: 'none' }),
      createSvgElement('circle', { cx: '16.5', cy: '14.5', r: '1', fill: 'currentColor', stroke: 'none' })
    );
  } else if (iconKey === 'music') {
    svg.append(
      createSvgElement('path', { d: 'M9 18V6l11-2v12' }),
      createSvgElement('circle', { cx: '6.5', cy: '18', r: '2.5' }),
      createSvgElement('circle', { cx: '17.5', cy: '16', r: '2.5' })
    );
  } else if (iconKey === 'tv') {
    svg.append(
      createSvgElement('rect', { x: '3', y: '6', width: '18', height: '12', rx: '2' }),
      createSvgElement('path', { d: 'M8 21h8M12 18v3' })
    );
  } else if (iconKey === 'cloud') {
    svg.append(
      createSvgElement('path', {
        d: 'M7 18h10a4 4 0 0 0 .8-7.9A5.5 5.5 0 0 0 7.2 8.5 4.2 4.2 0 0 0 7 18z',
      })
    );
  } else if (iconKey === 'code') {
    svg.append(
      createSvgElement('path', { d: 'M8 8l-5 4 5 4M16 8l5 4-5 4M13.5 6l-3 12' })
    );
  } else if (iconKey === 'shield') {
    svg.append(
      createSvgElement('path', { d: 'M12 3l7.5 3v6c0 4.5-3.2 8-7.5 9-4.3-1-7.5-4.5-7.5-9V6z' })
    );
  } else if (iconKey === 'key') {
    svg.append(
      createSvgElement('circle', { cx: '8', cy: '14', r: '4' }),
      createSvgElement('path', { d: 'M11 11l8.5-6.5M17 6.5l2 2M14.5 8.5l2 2' })
    );
  } else if (iconKey === 'globe') {
    svg.append(
      createSvgElement('circle', { cx: '12', cy: '12', r: '9' }),
      createSvgElement('path', { d: 'M3.5 12h17M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18' })
    );
  } else if (iconKey === 'phone') {
    svg.append(
      createSvgElement('rect', { x: '7', y: '2.5', width: '10', height: '19', rx: '2.5' }),
      createSvgElement('path', { d: 'M11 18.5h2' })
    );
  } else if (iconKey === 'camera') {
    svg.append(
      createSvgElement('path', { d: 'M4 8h3l1.5-2.5h7L17 8h3a1.5 1.5 0 0 1 1.5 1.5v9A1.5 1.5 0 0 1 20 20H4a1.5 1.5 0 0 1-1.5-1.5v-9A1.5 1.5 0 0 1 4 8z' }),
      createSvgElement('circle', { cx: '12', cy: '13.5', r: '3.2' })
    );
  } else if (iconKey === 'book') {
    svg.append(
      createSvgElement('path', { d: 'M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21z' }),
      createSvgElement('path', { d: 'M4 5.5V21M8 7h8' })
    );
  } else if (iconKey === 'bolt') {
    svg.append(
      createSvgElement('path', { d: 'M13 2L4.5 13.5H11l-1 8.5 9.5-12H13z' })
    );
  } else if (iconKey === 'star') {
    svg.append(
      createSvgElement('path', {
        d: 'M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.2l-5.6 3 1.1-6.2L3 9.6l6.2-.9z',
      })
    );
  } else if (iconKey === 'gift') {
    svg.append(
      createSvgElement('rect', { x: '3.5', y: '8', width: '17', height: '4', rx: '1' }),
      createSvgElement('path', { d: 'M5 12v8.5h14V12M12 8v12.5' }),
      createSvgElement('path', { d: 'M12 8c-2.5 0-4-1.2-4-2.8S9.5 3 11 4.5 12 8 12 8zm0 0c2.5 0 4-1.2 4-2.8S14.5 3 13 4.5 12 8 12 8z' })
    );
  } else if (iconKey === 'users') {
    svg.append(
      createSvgElement('circle', { cx: '9', cy: '8', r: '3' }),
      createSvgElement('path', { d: 'M3.5 19.5c0-3 2.5-5 5.5-5s5.5 2 5.5 5' }),
      createSvgElement('circle', { cx: '16.5', cy: '9.5', r: '2.3' }),
      createSvgElement('path', { d: 'M16.5 14.5c2.2 0 4 1.4 4 4' })
    );
  } else if (iconKey === 'credit-card') {
    svg.append(
      createSvgElement('rect', { x: '2.5', y: '5.5', width: '19', height: '13', rx: '2.2' }),
      createSvgElement('path', { d: 'M2.5 10h19M6.5 15h4' })
    );
  } else if (iconKey === 'lock') {
    svg.append(
      createSvgElement('rect', { x: '5', y: '11', width: '14', height: '9.5', rx: '2' }),
      createSvgElement('path', { d: 'M8 11V7.5a4 4 0 0 1 8 0V11' })
    );
  } else {
    svg.append(
      createSvgElement('path', {
        d: 'M3 7.5A2.5 2.5 0 0 1 5.5 5H9l2 2.5h7.5A2.5 2.5 0 0 1 21 10v7.5A2.5 2.5 0 0 1 18.5 20h-13A2.5 2.5 0 0 1 3 17.5z',
      })
    );
  }

  return svg;
}

function createCategorySymbolElement(visual) {
  if (visual?.iconType === 'emoji' && visual.iconValue) {
    const span = document.createElement('span');
    span.className = 'category-emoji-symbol';
    span.textContent = visual.iconValue;
    return span;
  }
  return createCategorySvgIcon(visual?.iconValue || visual?.icon || 'folder');
}

function getDuplicateMap() {
  if (!state.vaultData) return new Map();
  return findDuplicatePasswords(state.vaultData.entries);
}

function renderMainView({ animateStagger = false } = {}) {
  if (!isUnlocked()) return;
  updateBackupIndicators();
  renderDualTabs();

  const showList = state.activeFilter !== 'DASHBOARD' || state.searchQuery.trim().length > 0;
  $('home-dashboard').classList.toggle('hidden', showList);
  $('home-list-section').classList.toggle('hidden', !showList);

  if (showList) {
    renderEntriesList();
  } else {
    renderCategoriesGrid(animateStagger);
  }
}

function getAccountDisplayLabel(account, index) {
  return account.label || account.email || account.username || `Account ${index + 1}`;
}

function getEntryAccountSummary(entry) {
  if (!entry.accounts || entry.accounts.length === 0) return '';
  if (entry.accounts.length === 1) {
    const a = entry.accounts[0];
    if (a.email && a.username) return `${a.email} · ${a.username}`;
    return a.email || a.username || a.label || '';
  }
  return `${entry.accounts.length} account · ${entry.accounts.map((a, idx) => getAccountDisplayLabel(a, idx)).join(' · ')}`;
}

function renderDualTabs() {
  const entries = state.vaultData.entries;
  const favCount = entries.filter((e) => e.favorite).length;

  $('tab-all-count').textContent = String(entries.length);
  $('tab-fav-count').textContent = String(favCount);

  const allActive = state.activeFilter === 'ALL';
  const favActive = state.activeFilter === 'FAVORITES';
  const emailActive = state.activeFilter === 'EMAIL' && Boolean(state.activeEmailFilter);
  $('tab-all').classList.toggle('active', allActive);
  $('tab-all').setAttribute('aria-selected', allActive ? 'true' : 'false');
  $('tab-favorites').classList.toggle('active', favActive);
  $('tab-favorites').setAttribute('aria-selected', favActive ? 'true' : 'false');
  const emailFilterBtn = $('btn-filter-email');
  if (emailFilterBtn) {
    emailFilterBtn.classList.toggle('active', emailActive);
    emailFilterBtn.setAttribute('aria-pressed', emailActive ? 'true' : 'false');
  }
}

function renderCategoriesGrid(animateStagger = false) {
  const grid = $('categories-grid');
  grid.replaceChildren();

  const entries = state.vaultData.entries;
  const layout = computeDashboardCategoryLayout(state.vaultData.categories);
  const useStagger = Boolean(
    animateStagger && state.settings?.uiAnimations && state.settings?.uiTileStagger
  );

  layout.forEach(({ name: cat, spanFull }, idx) => {
    // Conta i servizi (se un servizio ha più account conta come 1)
    const count = entries.filter((e) => e.category === cat).length;
    const visual = getCategoryVisual(cat);

    const tile = document.createElement('button');
    tile.type = 'button';
    tile.className = 'category-tile';
    if (useStagger) {
      tile.classList.add('tile-stagger');
      tile.style.setProperty('--tile-index', String(idx));
    }
    if (spanFull) {
      tile.classList.add('span-full');
    }

    tile.style.setProperty('--tile-color', visual.color);
    tile.style.setProperty('--tile-bg', visual.bg);
    tile.style.setProperty('--tile-border', visual.border);
    tile.style.setProperty('--tile-glow', visual.glow);

    tile.addEventListener('click', () => {
      state.activeFilter = cat;
      state.activeEmailFilter = null;
      renderMainView();
    });

    const top = document.createElement('div');
    top.className = 'tile-top';

    const iconCircle = document.createElement('div');
    iconCircle.className = 'tile-icon-circle';
    iconCircle.appendChild(createCategorySymbolElement(visual));

    const countEl = document.createElement('span');
    countEl.className = 'tile-count';
    countEl.textContent = String(count);

    top.append(iconCircle, countEl);

    const nameEl = document.createElement('div');
    nameEl.className = 'tile-name';
    nameEl.textContent = cat;

    tile.append(top, nameEl);
    grid.appendChild(tile);
  });

  // Riga discreta per eventuali password duplicate
  const duplicatesMap = getDuplicateMap();
  const duplicateEntryIds = new Set();
  for (const list of duplicatesMap.values()) {
    for (const item of list) duplicateEntryIds.add(item.entryId);
  }

  const dupBtn = $('dashboard-duplicates-pill');
  if (duplicateEntryIds.size > 0) {
    const n = duplicateEntryIds.size;
    dupBtn.textContent = `⚠ ${n} ${n === 1 ? 'servizio con password duplicata' : 'servizi con password duplicata'} ›`;
    dupBtn.classList.remove('hidden');
  } else {
    dupBtn.classList.add('hidden');
    if (state.activeFilter === 'DUPLICATES') {
      state.activeFilter = 'DASHBOARD';
    }
  }
}

function accountMatchesSearch(account, q) {
  if (
    account.label.toLowerCase().includes(q) ||
    account.email.toLowerCase().includes(q) ||
    account.username.toLowerCase().includes(q) ||
    account.notes.toLowerCase().includes(q)
  ) {
    return true;
  }
  return account.customFields.some(
    (f) => f.label.toLowerCase().includes(q) || (!f.secret && f.value.toLowerCase().includes(q))
  );
}

function entryMatchesSearch(entry, query) {
  if (!query) return true;
  const q = query.toLowerCase();
  const inBase =
    entry.title.toLowerCase().includes(q) ||
    entry.category.toLowerCase().includes(q) ||
    entry.url.toLowerCase().includes(q);
  if (inBase) return true;

  if (
    Array.isArray(entry.commonFields) &&
    entry.commonFields.some(
      (f) => f.label.toLowerCase().includes(q) || (!f.secret && f.value.toLowerCase().includes(q))
    )
  ) {
    return true;
  }

  return entry.accounts.some((acc) => accountMatchesSearch(acc, q));
}

function collectUsedEmails(entries) {
  const byEmail = new Map();
  for (const entry of entries || []) {
    for (const acc of entry.accounts || []) {
      const clean = String(acc.email || '').trim();
      if (!clean) continue;
      const key = clean.toLowerCase();
      let bucket = byEmail.get(key);
      if (!bucket) {
        bucket = { email: clean, serviceIds: new Set(), accountCount: 0 };
        byEmail.set(key, bucket);
      }
      bucket.serviceIds.add(entry.id);
      bucket.accountCount += 1;
    }
  }
  return Array.from(byEmail.values()).sort((a, b) => {
    const diff = b.serviceIds.size - a.serviceIds.size;
    if (diff !== 0) return diff;
    return a.email.localeCompare(b.email, 'it', { sensitivity: 'base' });
  });
}

function openEmailFilterModal() {
  const items = collectUsedEmails(state.vaultData?.entries || []);

  openModal({
    title: 'Filtra per email usata',
    buildBody: (body) => {
      body.classList.add('modal-body-scroll');

      if (items.length === 0) {
        const empty = document.createElement('p');
        empty.className = 'item-subtitle';
        empty.textContent = 'Non hai ancora salvato nessun account con un indirizzo email.';
        body.appendChild(empty);
        return;
      }

      const desc = document.createElement('p');
      desc.className = 'item-subtitle';
      desc.textContent = 'Seleziona un indirizzo per vedere tutti i servizi e gli account collegati';
      body.appendChild(desc);

      let searchInput = null;
      if (items.length > 6) {
        searchInput = document.createElement('input');
        searchInput.type = 'search';
        searchInput.placeholder = 'Cerca indirizzo email…';
        searchInput.autocorrect = 'off';
        searchInput.autocapitalize = 'off';
        searchInput.spellcheck = false;
        body.appendChild(searchInput);
      }

      const list = document.createElement('div');
      list.className = 'quick-email-picker-list';
      body.appendChild(list);

      const activeLower = (state.activeEmailFilter || '').toLowerCase();

      const renderList = () => {
        list.replaceChildren();
        const q = searchInput ? searchInput.value.trim().toLowerCase() : '';
        const visible = q ? items.filter((item) => item.email.toLowerCase().includes(q)) : items;

        if (visible.length === 0) {
          const none = document.createElement('p');
          none.className = 'item-subtitle';
          none.textContent = `Nessuna email corrisponde a "${searchInput.value.trim()}".`;
          list.appendChild(none);
          return;
        }

        for (const item of visible) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'email-filter-option';
          if (state.activeFilter === 'EMAIL' && item.email.toLowerCase() === activeLower) {
            btn.classList.add('active');
          }

          const addr = document.createElement('span');
          addr.className = 'email-filter-addr';
          addr.textContent = item.email;

          const count = document.createElement('span');
          count.className = 'email-filter-count';
          const sCount = item.serviceIds.size;
          count.textContent = `${sCount} ${sCount === 1 ? 'servizio' : 'servizi'}`;

          btn.append(addr, count);
          btn.addEventListener('click', () => {
            state.activeFilter = 'EMAIL';
            state.activeEmailFilter = item.email;
            closeModal();
            renderMainView();
          });
          list.appendChild(btn);
        }
      };

      if (searchInput) {
        searchInput.addEventListener('input', renderList);
      }
      renderList();
    },
    actions: [
      ...(state.activeFilter === 'EMAIL' && state.activeEmailFilter
        ? [
            {
              label: 'Rimuovi filtro',
              className: 'btn btn-danger-outline',
              onClick: () => {
                state.activeEmailFilter = null;
                state.activeFilter = 'DASHBOARD';
                closeModal();
                renderMainView({ animateStagger: true });
              },
            },
          ]
        : []),
      { label: 'Chiudi', className: 'btn btn-secondary', onClick: closeModal },
    ],
  });
}

function renderEntriesList() {
  const listEl = $('entries-list');
  const emptyEl = $('empty-state');
  const summaryEl = $('list-summary');
  const titleBarEl = $('list-context-title');
  listEl.replaceChildren();

  const duplicatesMap = getDuplicateMap();
  const query = state.searchQuery.trim();
  const emailFilterLower =
    state.activeFilter === 'EMAIL' && state.activeEmailFilter
      ? state.activeEmailFilter.trim().toLowerCase()
      : '';

  if (state.activeFilter === 'DASHBOARD' && query) {
    titleBarEl.textContent = 'Risultati ricerca';
  } else if (state.activeFilter === 'ALL') {
    titleBarEl.textContent = 'Tutte';
  } else if (state.activeFilter === 'FAVORITES') {
    titleBarEl.textContent = 'Preferiti';
  } else if (state.activeFilter === 'DUPLICATES') {
    titleBarEl.textContent = 'Password duplicate';
  } else if (state.activeFilter === 'EMAIL' && state.activeEmailFilter) {
    titleBarEl.textContent = `✉ ${state.activeEmailFilter}`;
  } else {
    titleBarEl.textContent = state.activeFilter;
  }

  let filtered = state.vaultData.entries.filter((entry) => {
    if (state.activeFilter === 'FAVORITES' && !entry.favorite) return false;
    if (state.activeFilter === 'EMAIL') {
      if (!emailFilterLower) return false;
      const hasEmail = entry.accounts.some(
        (a) => String(a.email || '').trim().toLowerCase() === emailFilterLower
      );
      if (!hasEmail) return false;
    } else if (state.activeFilter === 'DUPLICATES') {
      if (!entry.accounts.some((a) => a.password && duplicatesMap.has(a.password))) return false;
    } else if (
      state.activeFilter !== 'ALL' &&
      state.activeFilter !== 'FAVORITES' &&
      state.activeFilter !== 'DASHBOARD'
    ) {
      if (entry.category !== state.activeFilter) return false;
    }
    return entryMatchesSearch(entry, query);
  });

  // Ordine alfabetico puro per titolo del servizio
  filtered.sort((a, b) => a.title.localeCompare(b.title, 'it', { sensitivity: 'base' }));

  const total = state.vaultData.entries.length;
  summaryEl.textContent = `${filtered.length} ${filtered.length === 1 ? 'servizio' : 'servizi'}`;

  if (filtered.length === 0) {
    listEl.classList.add('hidden');
    emptyEl.classList.remove('hidden');
    if (total === 0) {
      $('empty-state-title').textContent = 'Nessuna password salvata';
      $('empty-state-desc').textContent = 'Tocca "+ Nuova" in alto per aggiungere la tua prima voce.';
    } else {
      $('empty-state-title').textContent = 'Nessun risultato';
      $('empty-state-desc').textContent = query
        ? `Nessuna voce corrisponde a "${query}".`
        : 'Nessuna voce presente in questa vista.';
    }
    return;
  }

  listEl.classList.remove('hidden');
  emptyEl.classList.add('hidden');

  const showingSingleCategory =
    state.activeFilter !== 'ALL' &&
    state.activeFilter !== 'FAVORITES' &&
    state.activeFilter !== 'DUPLICATES' &&
    state.activeFilter !== 'EMAIL' &&
    state.activeFilter !== 'DASHBOARD';

  for (const entry of filtered) {
    const isDuplicate = entry.accounts.some((a) => a.password && duplicatesMap.has(a.password));
    const qLower = query.toLowerCase();
    const visual = getCategoryVisual(entry.category);

    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'entry-card';
    card.addEventListener('click', () => {
      let preferredAccId = null;
      if (emailFilterLower) {
        const matchedEmail = entry.accounts.find(
          (acc) => String(acc.email || '').trim().toLowerCase() === emailFilterLower
        );
        if (matchedEmail) preferredAccId = matchedEmail.id;
      } else if (qLower) {
        const matched = entry.accounts.find((acc) => accountMatchesSearch(acc, qLower));
        if (matched) preferredAccId = matched.id;
      }
      openDetailView(entry.id, preferredAccId);
    });

    const avatar = document.createElement('div');
    avatar.className = 'entry-avatar';
    renderEntryAvatar(avatar, entry, visual);

    const body = document.createElement('div');
    body.className = 'entry-body';

    const topRow = document.createElement('div');
    topRow.className = 'entry-top-row';

    const titleEl = document.createElement('span');
    titleEl.className = 'entry-title';
    titleEl.textContent = entry.title || '(Senza titolo)';
    topRow.appendChild(titleEl);

    if (entry.favorite) {
      const star = document.createElement('span');
      star.className = 'star-mark';
      star.textContent = '★';
      star.setAttribute('aria-label', 'Preferito');
      topRow.appendChild(star);
    }

    body.appendChild(topRow);

    const summaryText = getEntryAccountSummary(entry);
    if (summaryText) {
      const userEl = document.createElement('div');
      userEl.className = 'entry-user';
      userEl.textContent = summaryText;
      body.appendChild(userEl);
    }

    if (!showingSingleCategory || isDuplicate) {
      const meta = document.createElement('div');
      meta.className = 'entry-meta';

      if (!showingSingleCategory) {
        const catTag = document.createElement('span');
        catTag.className = 'tag';
        catTag.textContent = entry.category;
        meta.appendChild(catTag);
      }

      if (isDuplicate) {
        const dupTag = document.createElement('span');
        dupTag.className = 'tag tag-warning';
        dupTag.textContent = '⚠ Duplicata';
        meta.appendChild(dupTag);
      }

      if (meta.childElementCount > 0) {
        body.appendChild(meta);
      }
    }

    const chevron = document.createElement('span');
    chevron.className = 'entry-chevron';
    chevron.textContent = '›';
    chevron.setAttribute('aria-hidden', 'true');

    card.append(avatar, body, chevron);
    listEl.appendChild(card);
  }
}

/* =========================================================
 * Vista Dettaglio voce
 * ========================================================= */

function createDetailRow({ label, value, secret = false, copyable = false, isUrl = false, isNotes = false }) {
  const row = document.createElement('div');
  row.className = 'detail-row';

  const labelEl = document.createElement('div');
  labelEl.className = 'detail-label';
  labelEl.textContent = label;
  row.appendChild(labelEl);

  const valueRow = document.createElement('div');
  valueRow.className = 'detail-value-row';

  let revealed = !secret;
  let valueEl;

  if (isUrl && isSafeHttpUrl(value)) {
    valueEl = document.createElement('a');
    valueEl.className = 'detail-value detail-link';
    valueEl.href = value;
    valueEl.target = '_blank';
    valueEl.rel = 'noopener noreferrer';
    valueEl.textContent = value;
  } else {
    valueEl = document.createElement('div');
    valueEl.className = 'detail-value';
    if (secret) valueEl.classList.add('mono');
    if (isNotes) valueEl.classList.add('notes');
    valueEl.textContent = secret ? '••••••••••••' : value;
  }

  valueRow.appendChild(valueEl);

  if (secret || copyable) {
    const actions = document.createElement('div');
    actions.className = 'detail-actions';

    if (secret) {
      const toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = 'btn-icon';
      toggleBtn.textContent = '👁';
      toggleBtn.setAttribute('aria-label', `Mostra o nascondi ${label}`);
      toggleBtn.addEventListener('click', () => {
        revealed = !revealed;
        valueEl.textContent = revealed ? value : '••••••••••••';
        toggleBtn.textContent = revealed ? '🙈' : '👁';
      });
      actions.appendChild(toggleBtn);
    }

    if (copyable) {
      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'btn btn-secondary btn-compact';
      copyBtn.textContent = 'Copia';
      copyBtn.addEventListener('click', () => copyToClipboard(value, label, copyBtn));
      actions.appendChild(copyBtn);
    }

    valueRow.appendChild(actions);
  }

  row.appendChild(valueRow);
  return row;
}

function openDetailView(entryId, preferredAccountId = null) {
  const entry = state.vaultData.entries.find((e) => e.id === entryId);
  if (!entry || !entry.accounts || entry.accounts.length === 0) return;

  let account = null;
  if (preferredAccountId) {
    account = entry.accounts.find((a) => a.id === preferredAccountId) || null;
  }
  if (!account && state.selectedEntryId === entryId && state.selectedAccountId) {
    account = entry.accounts.find((a) => a.id === state.selectedAccountId) || null;
  }
  if (!account) {
    account = entry.accounts[0];
  }

  state.selectedEntryId = entryId;
  state.selectedAccountId = account.id;

  $('detail-title').textContent = entry.title;
  $('detail-category').textContent = entry.category;
  $('detail-updated').textContent = `Aggiornata il ${formatDateTime(account.updatedAt)}`;
  $('detail-fav-btn').textContent = entry.favorite ? '★' : '☆';
  renderEntryAvatar($('detail-avatar'), entry, getCategoryVisual(entry.category));

  // Barra multi-account (pillole switch rapido + aggiungi account)
  const accountsBar = $('detail-accounts-bar');
  accountsBar.replaceChildren();
  if (entry.accounts.length > 1) {
    entry.accounts.forEach((acc, idx) => {
      const pill = document.createElement('button');
      pill.type = 'button';
      pill.className = 'account-pill';
      if (acc.id === account.id) pill.classList.add('active');
      const shortName = acc.label || acc.email || acc.username;
      pill.textContent = shortName ? `#${idx + 1} · ${shortName}` : `Account #${idx + 1}`;
      pill.addEventListener('click', () => openDetailView(entry.id, acc.id));
      accountsBar.appendChild(pill);
    });
  }

  const addAccBtn = document.createElement('button');
  addAccBtn.type = 'button';
  addAccBtn.className = 'account-pill-add';
  addAccBtn.textContent =
    entry.accounts.length > 1 ? '+ Account' : '+ Aggiungi altro account a questo servizio';
  addAccBtn.addEventListener('click', () => openEditorView(entry.id, { appendNewAccount: true }));
  accountsBar.appendChild(addAccBtn);

  // Controllo password duplicata sull'account selezionato
  const dupBox = $('detail-duplicate-box');
  const duplicatesMap = getDuplicateMap();
  const shared = account.password ? duplicatesMap.get(account.password) : null;
  if (shared && shared.length > 1) {
    const others = shared
      .filter((item) => !(item.entryId === entry.id && item.accountId === account.id))
      .map((item) =>
        item.accountLabel ? `${item.entryTitle} (${item.accountLabel})` : item.entryTitle
      );
    if (others.length > 0) {
      dupBox.textContent = `Attenzione: questa password è usata anche in: ${others.join(', ')}.`;
      dupBox.classList.remove('hidden');
    } else {
      dupBox.classList.add('hidden');
    }
  } else {
    dupBox.classList.add('hidden');
  }

  const commonCard = $('detail-common-card');
  const commonList = $('detail-common-fields');
  commonList.replaceChildren();
  const commonFields = Array.isArray(entry.commonFields) ? entry.commonFields : [];
  if (commonFields.length > 0) {
    for (const cf of commonFields) {
      commonList.appendChild(
        createDetailRow({
          label: cf.label || 'Campo comune',
          value: cf.value,
          secret: cf.secret,
          copyable: Boolean(cf.value),
        })
      );
    }
    commonCard.classList.remove('hidden');
  } else {
    commonCard.classList.add('hidden');
  }

  const fieldsContainer = $('detail-fields');
  fieldsContainer.replaceChildren();

  if (account.label) {
    fieldsContainer.appendChild(
      createDetailRow({ label: 'Etichetta account', value: account.label })
    );
  }

  if (account.email) {
    fieldsContainer.appendChild(
      createDetailRow({ label: 'Email', value: account.email, copyable: true })
    );
  }

  if (account.username) {
    fieldsContainer.appendChild(
      createDetailRow({ label: 'Username', value: account.username, copyable: true })
    );
  }

  if (account.password) {
    fieldsContainer.appendChild(
      createDetailRow({ label: 'Password', value: account.password, secret: true, copyable: true })
    );
  }

  if (entry.url) {
    fieldsContainer.appendChild(
      createDetailRow({ label: 'URL', value: entry.url, isUrl: true, copyable: true })
    );
  }

  if (account.notes) {
    fieldsContainer.appendChild(
      createDetailRow({ label: 'Note', value: account.notes, isNotes: true })
    );
  }

  for (const cf of account.customFields) {
    fieldsContainer.appendChild(
      createDetailRow({
        label: cf.label || 'Campo personalizzato',
        value: cf.value,
        secret: cf.secret,
        copyable: Boolean(cf.value),
      })
    );
  }

  if (fieldsContainer.childElementCount === 0) {
    const p = document.createElement('p');
    p.className = 'muted small-text';
    p.textContent = 'Nessun dettaglio salvato in questo account.';
    fieldsContainer.appendChild(p);
  }

  const hasMultipleAccounts = entry.accounts.length > 1;
  $('detail-delete-btn').textContent = hasMultipleAccounts
    ? 'Elimina questo account'
    : 'Elimina voce';
  const delServiceBtn = $('detail-delete-service-btn');
  delServiceBtn.classList.toggle('hidden', !hasMultipleAccounts);
  if (hasMultipleAccounts) {
    delServiceBtn.textContent = `Elimina intero servizio (${entry.accounts.length} account)`;
  }

  showView('detail');
}

/* =========================================================
 * Editor (Servizio + Account multipli a riquadri + Picker Email rapide)
 * ========================================================= */

function createEmptyDraftAccount(templateFields = []) {
  const now = new Date().toISOString();
  return {
    id: generateId(),
    label: '',
    email: '',
    username: '',
    password: '',
    notes: '',
    createdAt: now,
    updatedAt: now,
    customFields: templateFields.map((tf) => ({
      id: generateId(),
      fieldKey: tf.fieldKey || generateId(),
      label: tf.label || '',
      value: '',
      secret: Boolean(tf.secret),
    })),
  };
}

function setEditorCategory(selectedCategory) {
  const categories = state.vaultData?.categories || DEFAULT_CATEGORIES;
  const cat =
    selectedCategory && categories.includes(selectedCategory)
      ? selectedCategory
      : categories.includes('Importanti')
        ? 'Importanti'
        : categories[0] || PROTECTED_CATEGORY;

  $('entry-category').value = cat;
  $('editor-cat-name').textContent = cat;

  const badge = $('editor-cat-badge');
  const visual = getCategoryVisual(cat);
  badge.replaceChildren();
  badge.style.background = visual.color;
  badge.appendChild(createCategorySymbolElement(visual));
}

function openCategoryPickerModal() {
  const layout = computeDashboardCategoryLayout(state.vaultData.categories);
  const currentCat = $('entry-category').value;

  openModal({
    title: 'Scegli categoria',
    buildBody: (body) => {
      body.classList.add('modal-body-scroll');

      const list = document.createElement('div');
      list.className = 'category-picker-list';

      for (const { name: cat } of layout) {
        const visual = getCategoryVisual(cat);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'category-picker-option';
        if (cat === currentCat) btn.classList.add('active');

        const badge = document.createElement('span');
        badge.className = 'cat-badge-sm';
        badge.style.background = visual.color;
        badge.appendChild(createCategorySymbolElement(visual));

        const nameEl = document.createElement('span');
        nameEl.className = 'category-picker-option-name';
        nameEl.textContent = cat;

        btn.append(badge, nameEl);

        if (cat === currentCat) {
          const check = document.createElement('span');
          check.className = 'category-picker-check';
          check.textContent = '✓';
          btn.appendChild(check);
        }

        btn.addEventListener('click', () => {
          setEditorCategory(cat);
          renderEditorLogoPreview();
          closeModal();
        });

        list.appendChild(btn);
      }

      body.appendChild(list);
    },
    actions: [
      {
        label: '+ Nuova categoria',
        className: 'btn btn-secondary',
        onClick: () => {
          openCategoryEditorModal({
            onSaved: (createdName) => {
              setEditorCategory(createdName);
              renderEditorLogoPreview();
            },
          });
        },
      },
      { label: 'Chiudi', className: 'btn btn-primary', onClick: closeModal },
    ],
  });
}

function openCategoryEditorModal({ initialName = '', editingCategory = null, onSaved = null } = {}) {
  const isEditing = Boolean(editingCategory);
  const existingVisual = isEditing ? getCategoryVisual(editingCategory) : null;

  let draftIconType = existingVisual ? existingVisual.iconType : 'svg';
  let draftIconValue = existingVisual ? existingVisual.iconValue : 'folder';
  let draftColor = existingVisual
    ? existingVisual.color
    : CATEGORY_CUSTOM_COLORS[(state.vaultData?.categories?.length || 0) % CATEGORY_CUSTOM_COLORS.length];

  openModal({
    title: isEditing ? 'Personalizza categoria' : 'Nuova categoria',
    buildBody: (body) => {
      body.classList.add('modal-body-scroll');

      // Anteprima live
      const previewBox = document.createElement('div');
      previewBox.className = 'cat-editor-preview';
      const previewBadge = document.createElement('div');
      previewBadge.className = 'cat-preview-badge-lg';
      const previewText = document.createElement('div');
      previewText.className = 'field-heading';
      const previewTitle = document.createElement('span');
      previewTitle.className = 'field-title';
      const previewSub = document.createElement('span');
      previewSub.className = 'item-subtitle';
      previewSub.textContent = 'Anteprima nella dashboard e nell\'editor';
      previewText.append(previewTitle, previewSub);
      previewBox.append(previewBadge, previewText);
      body.appendChild(previewBox);

      // Nome categoria
      const nameField = document.createElement('label');
      nameField.className = 'field';
      const nameHeading = document.createElement('div');
      nameHeading.className = 'field-heading';
      const nameTitle = document.createElement('span');
      nameTitle.className = 'field-title';
      nameTitle.textContent = 'Nome categoria';
      nameHeading.appendChild(nameTitle);
      if (isEditing) {
        const nameSub = document.createElement('span');
        nameSub.className = 'item-subtitle';
        nameSub.textContent = 'Scegli un nuovo simbolo o colore per questa categoria';
        nameHeading.appendChild(nameSub);
      }

      const nameInput = document.createElement('input');
      nameInput.id = 'modal-cat-name-input';
      nameInput.type = 'text';
      nameInput.maxLength = 36;
      nameInput.placeholder = 'es. Viaggi, Streaming, Scuola…';
      nameInput.value = isEditing ? editingCategory : initialName;
      nameInput.disabled = isEditing;
      nameField.append(nameHeading, nameInput);
      body.appendChild(nameField);

      // Colore categoria
      const colorField = document.createElement('div');
      colorField.className = 'field';
      const colorTitle = document.createElement('span');
      colorTitle.className = 'field-title';
      colorTitle.textContent = 'Colore';
      const colorRow = document.createElement('div');
      colorRow.className = 'cat-color-row';
      colorField.append(colorTitle, colorRow);
      body.appendChild(colorField);

      // Switch Simboli / Emoji iPhone
      const symbolField = document.createElement('div');
      symbolField.className = 'field';
      const symbolHeading = document.createElement('div');
      symbolHeading.className = 'field-heading';
      const symbolTitle = document.createElement('span');
      symbolTitle.className = 'field-title';
      symbolTitle.textContent = 'Simbolo o Emoji iPhone';
      const symbolSub = document.createElement('span');
      symbolSub.className = 'item-subtitle';
      symbolSub.textContent = 'Scegli dalla libreria oppure usa qualsiasi emoticon della tastiera';
      symbolHeading.append(symbolTitle, symbolSub);

      const modeControl = document.createElement('div');
      modeControl.className = 'segmented-control cat-symbol-tabs';
      const btnTabSvg = document.createElement('button');
      btnTabSvg.type = 'button';
      btnTabSvg.className = 'segmented-btn';
      btnTabSvg.textContent = 'Simboli';
      const btnTabEmoji = document.createElement('button');
      btnTabEmoji.type = 'button';
      btnTabEmoji.className = 'segmented-btn';
      btnTabEmoji.textContent = 'Emoji iPhone';
      modeControl.append(btnTabSvg, btnTabEmoji);

      const svgGrid = document.createElement('div');
      svgGrid.className = 'cat-symbol-grid';

      const emojiPane = document.createElement('div');
      emojiPane.className = 'stack-sm';
      const emojiInputRow = document.createElement('div');
      emojiInputRow.className = 'cat-emoji-input-row';
      const emojiInput = document.createElement('input');
      emojiInput.type = 'text';
      emojiInput.className = 'cat-emoji-input';
      emojiInput.placeholder = 'Tocca e scegli emoji da tastiera 😊';
      emojiInput.autocomplete = 'off';
      emojiInput.autocorrect = 'off';
      emojiInput.autocapitalize = 'off';
      emojiInput.spellcheck = false;
      if (draftIconType === 'emoji') {
        emojiInput.value = draftIconValue;
      }
      emojiInputRow.appendChild(emojiInput);

      const emojiGrid = document.createElement('div');
      emojiGrid.className = 'cat-symbol-grid';

      emojiPane.append(emojiInputRow, emojiGrid);
      symbolField.append(symbolHeading, modeControl, svgGrid, emojiPane);
      body.appendChild(symbolField);

      const errEl = document.createElement('p');
      errEl.id = 'modal-cat-err';
      errEl.className = 'error-text hidden';
      body.appendChild(errEl);

      let activeTab = draftIconType === 'emoji' ? 'emoji' : 'svg';

      const refreshUI = () => {
        previewTitle.textContent = (nameInput.value || '').trim() || 'Nuova categoria';
        previewBadge.replaceChildren();
        previewBadge.style.background = draftColor;
        previewBadge.appendChild(
          createCategorySymbolElement({ iconType: draftIconType, iconValue: draftIconValue })
        );

        colorRow.replaceChildren();
        for (const hex of CATEGORY_CUSTOM_COLORS) {
          const dot = document.createElement('button');
          dot.type = 'button';
          dot.className = 'cat-color-dot';
          if (draftColor.toLowerCase() === hex.toLowerCase()) dot.classList.add('active');
          dot.style.background = hex;
          dot.setAttribute('aria-label', `Colore ${hex}`);
          dot.addEventListener('click', () => {
            draftColor = hex;
            refreshUI();
          });
          colorRow.appendChild(dot);
        }

        btnTabSvg.classList.toggle('active', activeTab === 'svg');
        btnTabEmoji.classList.toggle('active', activeTab === 'emoji');
        svgGrid.classList.toggle('hidden', activeTab !== 'svg');
        emojiPane.classList.toggle('hidden', activeTab !== 'emoji');

        svgGrid.replaceChildren();
        for (const item of CATEGORY_PRESET_ICONS) {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'cat-symbol-btn';
          if (draftIconType === 'svg' && draftIconValue === item.key) b.classList.add('active');
          b.setAttribute('aria-label', item.label);
          b.title = item.label;
          b.appendChild(createCategorySvgIcon(item.key));
          b.addEventListener('click', () => {
            draftIconType = 'svg';
            draftIconValue = item.key;
            refreshUI();
          });
          svgGrid.appendChild(b);
        }

        emojiGrid.replaceChildren();
        for (const em of CATEGORY_QUICK_EMOJIS) {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'cat-symbol-btn is-emoji';
          if (draftIconType === 'emoji' && draftIconValue === em) b.classList.add('active');
          b.textContent = em;
          b.setAttribute('aria-label', `Emoji ${em}`);
          b.addEventListener('click', () => {
            draftIconType = 'emoji';
            draftIconValue = em;
            emojiInput.value = em;
            refreshUI();
          });
          emojiGrid.appendChild(b);
        }
      };

      nameInput.addEventListener('input', () => {
        previewTitle.textContent = nameInput.value.trim() || 'Nuova categoria';
      });

      btnTabSvg.addEventListener('click', () => {
        activeTab = 'svg';
        if (draftIconType !== 'svg') {
          draftIconType = 'svg';
          draftIconValue = 'folder';
        }
        refreshUI();
      });

      btnTabEmoji.addEventListener('click', () => {
        activeTab = 'emoji';
        if (draftIconType !== 'emoji') {
          draftIconType = 'emoji';
          draftIconValue = emojiInput.value.trim() || CATEGORY_QUICK_EMOJIS[0];
          emojiInput.value = draftIconValue;
        }
        refreshUI();
      });

      emojiInput.addEventListener('input', () => {
        const picked = extractLatestGrapheme(emojiInput.value);
        if (picked) {
          draftIconType = 'emoji';
          draftIconValue = picked;
          emojiInput.value = picked;
          refreshUI();
        }
      });

      refreshUI();
      if (!isEditing && !initialName) {
        setTimeout(() => nameInput.focus(), 50);
      }
    },
    actions: [
      { label: 'Annulla', className: 'btn btn-secondary', onClick: closeModal },
      {
        label: isEditing ? 'Salva' : 'Crea categoria',
        className: 'btn btn-primary',
        onClick: async () => {
          const name = isEditing ? editingCategory : $('modal-cat-name-input').value.trim();
          const errEl = $('modal-cat-err');
          errEl.classList.add('hidden');

          if (!name) {
            errEl.textContent = 'Inserisci il nome della categoria.';
            errEl.classList.remove('hidden');
            return;
          }

          if (!isEditing) {
            const exists = state.vaultData.categories.some(
              (c) => c.toLowerCase() === name.toLowerCase()
            );
            if (exists) {
              errEl.textContent = 'Esiste già una categoria con questo nome.';
              errEl.classList.remove('hidden');
              return;
            }
            state.vaultData.categories.push(name);
          }

          const currentMeta = normalizeCategoryMeta(state.vaultData.categoryMeta);
          currentMeta[name] = {
            iconType: draftIconType,
            iconValue: draftIconValue,
            color: draftColor,
          };
          state.vaultData.categoryMeta = normalizeCategoryMeta(currentMeta);

          await persistVaultChanges(true);
          closeModal();
          if (typeof onSaved === 'function') {
            onSaved(name);
          }
          showToast(
            isEditing ? `Categoria "${name}" aggiornata` : `Categoria "${name}" aggiunta`
          );
        },
      },
    ],
  });
}

function renderEditorLogoPreview() {
  const preview = $('editor-logo-preview');
  const label = $('editor-logo-label');
  const suggestBtn = $('btn-apply-suggested-logo');
  const chooseBtn = $('btn-choose-logo');
  const removeBtn = $('btn-remove-logo');
  const fitBar = $('editor-logo-fit-bar');
  const btnFitContain = $('btn-logo-fit-contain');
  const btnFitCover = $('btn-logo-fit-cover');

  const title = $('entry-title').value;
  const url = $('entry-url').value;
  const cat = $('entry-category').value;

  renderEntryAvatar(preview, { title, icon: state.editorIcon }, getCategoryVisual(cat));

  if (state.editorIcon?.type === 'preset') {
    const brand = getBrandIconByKey(state.editorIcon.key);
    label.textContent = brand ? `Logo: ${brand.name}` : 'Logo predefinito';
    suggestBtn.classList.add('hidden');
    chooseBtn.textContent = 'Cambia logo';
    removeBtn.classList.remove('hidden');
    fitBar.classList.add('hidden');
  } else if (state.editorIcon?.type === 'custom') {
    label.textContent = 'Logo personalizzato (salvato nel vault)';
    suggestBtn.classList.add('hidden');
    chooseBtn.textContent = 'Cambia logo';
    removeBtn.classList.remove('hidden');
    fitBar.classList.remove('hidden');
    const isCover = state.editorIcon.fit === 'cover';
    btnFitContain.classList.toggle('active', !isCover);
    btnFitContain.setAttribute('aria-pressed', !isCover ? 'true' : 'false');
    btnFitCover.classList.toggle('active', isCover);
    btnFitCover.setAttribute('aria-pressed', isCover ? 'true' : 'false');
  } else {
    label.textContent = 'Iniziale predefinita';
    chooseBtn.textContent = 'Scegli logo';
    removeBtn.classList.add('hidden');
    fitBar.classList.add('hidden');
    const suggestedKey = suggestBrandIconForTitle(title, url);
    const suggestedBrand = suggestedKey ? getBrandIconByKey(suggestedKey) : null;
    if (suggestedBrand) {
      suggestBtn.textContent = `✨ Usa logo ${suggestedBrand.name}`;
      suggestBtn.dataset.brandKey = suggestedBrand.key;
      suggestBtn.classList.remove('hidden');
    } else {
      suggestBtn.classList.add('hidden');
    }
  }
}

async function setEditorCustomLogoFit(nextFit) {
  if (state.editorIcon?.type !== 'custom') return;
  let dataUrl = state.editorIcon.dataUrl;
  // Se proviene da un vecchio salvataggio senza `fit`, rimuoviamo eventuali bande trasparenti per Riempi
  if (nextFit === 'cover' && !state.editorIcon.fit) {
    dataUrl = await trimTransparentBoundsDataUrl(dataUrl);
  }
  state.editorIcon = { type: 'custom', dataUrl, fit: nextFit };
  renderEditorLogoPreview();
}

function openLogoPickerModal() {
  openModal({
    title: 'Scegli logo del servizio',
    buildBody: (body) => {
      body.classList.add('modal-body-scroll');

      const actionsRow = document.createElement('div');
      actionsRow.className = 'logo-picker-actions';

      const uploadBtn = document.createElement('button');
      uploadBtn.type = 'button';
      uploadBtn.className = 'btn btn-secondary btn-compact';
      uploadBtn.textContent = '📷 Carica da Foto / File';

      const resetBtn = document.createElement('button');
      resetBtn.type = 'button';
      resetBtn.className = state.editorIcon
        ? 'btn btn-danger-outline btn-compact'
        : 'btn btn-secondary btn-compact';
      resetBtn.textContent = '✕ Rimuovi logo';
      resetBtn.addEventListener('click', () => {
        state.editorIcon = null;
        state.editorIconManuallySet = true;
        renderEditorLogoPreview();
        closeModal();
        showToast('Logo rimosso (verrà usata l\'iniziale)');
      });

      actionsRow.append(uploadBtn, resetBtn);
      body.appendChild(actionsRow);

      // Pannello anteprima foto personalizzata
      const customPanel = document.createElement('div');
      customPanel.id = 'modal-custom-logo-panel';
      customPanel.className = 'custom-logo-preview-box hidden';

      const customHeading = document.createElement('div');
      customHeading.className = 'field-heading';
      const customTitle = document.createElement('span');
      customTitle.className = 'field-title';
      customTitle.textContent = 'Anteprima logo caricato';
      const customSub = document.createElement('span');
      customSub.className = 'item-subtitle';
      customSub.textContent = 'Salvato cifrato nel vault e incluso nei backup';
      customHeading.append(customTitle, customSub);

      const samplesRow = document.createElement('div');
      samplesRow.className = 'custom-logo-preview-samples';

      const colLg = document.createElement('div');
      colLg.className = 'preview-sample-col';
      const boxLg = document.createElement('div');
      boxLg.className = 'preview-sample-lg';
      const txtLg = document.createElement('span');
      txtLg.textContent = 'Scheda';
      colLg.append(boxLg, txtLg);

      const colSm = document.createElement('div');
      colSm.className = 'preview-sample-col';
      const boxSm = document.createElement('div');
      boxSm.className = 'preview-sample-sm';
      const txtSm = document.createElement('span');
      txtSm.textContent = 'Lista';
      colSm.append(boxSm, txtSm);

      samplesRow.append(colLg, colSm);

      const fitRow = document.createElement('div');
      fitRow.className = 'input-row';
      const btnContain = document.createElement('button');
      btnContain.type = 'button';
      btnContain.className = 'btn btn-primary btn-compact';
      btnContain.textContent = 'Adatta intero';
      const btnCover = document.createElement('button');
      btnCover.type = 'button';
      btnCover.className = 'btn btn-secondary btn-compact';
      btnCover.textContent = 'Riempi';
      fitRow.append(btnContain, btnCover);

      const confirmRow = document.createElement('div');
      confirmRow.className = 'input-row';
      const btnConfirmCustom = document.createElement('button');
      btnConfirmCustom.type = 'button';
      btnConfirmCustom.className = 'btn btn-primary btn-compact';
      btnConfirmCustom.textContent = 'Usa questo logo';
      const btnCancelCustom = document.createElement('button');
      btnCancelCustom.type = 'button';
      btnCancelCustom.className = 'btn btn-secondary btn-compact';
      btnCancelCustom.textContent = 'Annulla foto';
      confirmRow.append(btnConfirmCustom, btnCancelCustom);

      customPanel.append(customHeading, samplesRow, fitRow, confirmRow);
      body.appendChild(customPanel);

      let selectedFile = null;
      let fitMode = 'contain';
      let processedDataUrl = '';

      const updateCustomPreviewFit = () => {
        if (!processedDataUrl) return;
        btnContain.className =
          fitMode === 'contain' ? 'btn btn-primary btn-compact' : 'btn btn-secondary btn-compact';
        btnCover.className =
          fitMode === 'cover' ? 'btn btn-primary btn-compact' : 'btn btn-secondary btn-compact';
        const customObj = { type: 'custom', dataUrl: processedDataUrl, fit: fitMode };
        renderEntryAvatar(boxLg, { icon: customObj });
        renderEntryAvatar(boxSm, { icon: customObj });
        customPanel.classList.remove('hidden');
      };

      const loadSelectedCustomFile = async () => {
        if (!selectedFile) return;
        try {
          processedDataUrl = await processLogoImageFile(selectedFile, 128);
          updateCustomPreviewFit();
        } catch (err) {
          showToast(err.message || 'Errore nel caricamento immagine');
        }
      };

      btnContain.addEventListener('click', () => {
        fitMode = 'contain';
        updateCustomPreviewFit();
      });

      btnCover.addEventListener('click', () => {
        fitMode = 'cover';
        updateCustomPreviewFit();
      });

      btnConfirmCustom.addEventListener('click', () => {
        if (!processedDataUrl) return;
        state.editorIcon = { type: 'custom', dataUrl: processedDataUrl, fit: fitMode };
        state.editorIconManuallySet = true;
        renderEditorLogoPreview();
        closeModal();
        showToast('Logo personalizzato pronto — verrà salvato cifrato nel vault');
      });

      btnCancelCustom.addEventListener('click', () => {
        selectedFile = null;
        processedDataUrl = '';
        customPanel.classList.add('hidden');
      });

      uploadBtn.addEventListener('click', () => {
        state.pendingCustomLogoCallback = (file) => {
          selectedFile = file;
          fitMode = 'contain';
          loadSelectedCustomFile();
        };
        const input = $('logo-file-input');
        input.value = '';
        input.click();
      });

      // Ricerca tra i loghi predefiniti
      const searchInput = document.createElement('input');
      searchInput.type = 'text';
      searchInput.placeholder = 'Cerca tra i loghi (es. Gmail, Steam, Banca…)';
      searchInput.autocorrect = 'off';
      searchInput.autocapitalize = 'off';
      searchInput.spellcheck = false;
      body.appendChild(searchInput);

      const grid = document.createElement('div');
      grid.className = 'logo-picker-grid';
      body.appendChild(grid);

      const renderGrid = () => {
        grid.replaceChildren();
        const q = searchInput.value.trim().toLowerCase();
        const items = BRAND_ICONS.filter((b) => {
          if (!q) return true;
          return (
            b.name.toLowerCase().includes(q) ||
            b.group.toLowerCase().includes(q) ||
            b.keywords.some((kw) => kw.includes(q))
          );
        });
        items.sort((a, b) => a.name.localeCompare(b.name, 'it', { sensitivity: 'base' }));

        if (items.length === 0) {
          const emptyP = document.createElement('p');
          emptyP.className = 'muted small-text';
          emptyP.style.gridColumn = '1 / -1';
          emptyP.textContent = 'Nessun logo trovato. Puoi caricarne uno da Foto / File.';
          grid.appendChild(emptyP);
          return;
        }

        const activeKey =
          state.editorIcon?.type === 'preset' ? state.editorIcon.key : null;

        for (const brand of items) {
          const itemBtn = document.createElement('button');
          itemBtn.type = 'button';
          itemBtn.className = 'logo-picker-item';
          if (activeKey === brand.key) itemBtn.classList.add('active');

          const badge = document.createElement('div');
          badge.className = 'logo-picker-badge';
          badge.style.background = brand.bg;
          badge.style.color = brand.fg;
          if (brand.bg === '#ffffff') {
            badge.style.border = '1px solid var(--border)';
          }
          badge.appendChild(createBrandSvgElement(brand));

          const nameEl = document.createElement('span');
          nameEl.className = 'logo-picker-name';
          nameEl.textContent = brand.name;

          itemBtn.append(badge, nameEl);
          itemBtn.addEventListener('click', () => {
            state.editorIcon = { type: 'preset', key: brand.key };
            state.editorIconManuallySet = true;
            renderEditorLogoPreview();
            closeModal();
          });

          grid.appendChild(itemBtn);
        }
      };

      searchInput.addEventListener('input', renderGrid);
      renderGrid();
    },
    actions: [{ label: 'Chiudi', className: 'btn btn-secondary', onClick: closeModal }],
  });
}

function openQuickEmailPickerModal(accountDraft, onSelected) {
  openModal({
    title: 'Scegli email rapida',
    buildBody: (body) => {
      const emails = state.vaultData?.quickEmails || [];
      if (emails.length > 0) {
        const list = document.createElement('div');
        list.className = 'quick-email-picker-list';
        const curLower = (accountDraft.email || '').trim().toLowerCase();

        for (const email of emails) {
          const optBtn = document.createElement('button');
          optBtn.type = 'button';
          optBtn.className = 'quick-email-option';
          if (curLower && email.toLowerCase() === curLower) {
            optBtn.classList.add('active');
          }
          optBtn.textContent = email;
          optBtn.addEventListener('click', () => {
            accountDraft.email = email;
            onSelected(email);
            closeModal();
          });
          list.appendChild(optBtn);
        }
        body.appendChild(list);
      } else {
        const emptyMsg = document.createElement('p');
        emptyMsg.className = 'muted small-text';
        emptyMsg.textContent = 'Non hai ancora salvato email rapide.';
        body.appendChild(emptyMsg);
      }

      const addSection = document.createElement('div');
      addSection.className = 'custom-fields-section';
      const addLabel = document.createElement('span');
      addLabel.className = 'small-text';
      addLabel.textContent = 'Aggiungi al volo e usa subito:';

      const row = document.createElement('div');
      row.className = 'input-row';
      const newInput = document.createElement('input');
      newInput.type = 'email';
      newInput.autocorrect = 'off';
      newInput.autocapitalize = 'off';
      newInput.spellcheck = false;
      newInput.placeholder = 'es. nuova@gmail.com';

      const useBtn = document.createElement('button');
      useBtn.type = 'button';
      useBtn.className = 'btn btn-primary btn-compact';
      useBtn.textContent = 'Aggiungi e usa';
      useBtn.addEventListener('click', async () => {
        const clean = newInput.value.trim();
        if (!clean || !clean.includes('@')) {
          showToast('Inserisci un indirizzo email valido');
          return;
        }
        if (!state.vaultData.quickEmails.some((e) => e.toLowerCase() === clean.toLowerCase())) {
          state.vaultData.quickEmails.push(clean);
          await persistVaultChanges(true);
        }
        accountDraft.email = clean;
        onSelected(clean);
        closeModal();
        showToast('Email salvata tra le rapide');
      });

      newInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          useBtn.click();
        }
      });

      row.append(newInput, useBtn);
      addSection.append(addLabel, row);
      body.appendChild(addSection);
    },
    actions: [{ label: 'Chiudi', className: 'btn btn-secondary', onClick: closeModal }],
  });
}

function renderEditorAccounts(focusTarget = null) {
  const container = $('editor-accounts-container');
  container.replaceChildren();

  const isMulti = state.editorMultiAccount;
  const dividerSpan = $('editor-accounts-divider').querySelector('span');
  if (dividerSpan) {
    dividerSpan.textContent = isMulti ? 'Account del servizio' : 'Credenziali';
  }

  const toggleBtn = $('btn-toggle-multi-account');
  const toggleHint = $('multi-account-hint');
  if (isMulti) {
    toggleBtn.textContent = `Attivo (${state.editorDraftAccounts.length})`;
    toggleBtn.disabled = true;
    toggleHint.textContent = 'Ogni account è separato qui sotto nel proprio riquadro';
  } else {
    toggleBtn.textContent = 'Account multipli';
    toggleBtn.disabled = false;
    toggleHint.textContent = 'Attiva se hai più account su questo servizio';
  }

  const addAnotherBtn = $('btn-add-another-account');
  addAnotherBtn.classList.toggle('hidden', !isMulti);
  if (isMulti) {
    addAnotherBtn.textContent = `+ Aggiungi account (Account #${state.editorDraftAccounts.length + 1})`;
  }

  let focusElement = null;

  state.editorDraftAccounts.forEach((acc, idx) => {
    const card = document.createElement('section');
    card.className = 'account-editor-card';
    if (isMulti) card.classList.add('is-multi');

    if (isMulti) {
      const header = document.createElement('div');
      header.className = 'account-card-header';

      const badge = document.createElement('span');
      badge.className = 'account-badge';
      badge.textContent = `Account #${idx + 1}`;
      header.appendChild(badge);

      if (state.editorDraftAccounts.length > 1) {
        const removeAccBtn = document.createElement('button');
        removeAccBtn.type = 'button';
        removeAccBtn.className = 'btn-text';
        removeAccBtn.style.color = 'var(--danger)';
        removeAccBtn.textContent = 'Rimuovi';
        removeAccBtn.addEventListener('click', () => {
          state.editorDraftAccounts.splice(idx, 1);
          if (state.editorDraftAccounts.length === 1 && !state.editorDraftAccounts[0].label) {
            state.editorMultiAccount = false;
          }
          renderEditorAccounts();
        });
        header.appendChild(removeAccBtn);
      }

      card.appendChild(header);

      // 1° campo dell'account: Etichetta account
      const labelField = document.createElement('label');
      labelField.className = 'field';
      const labelSpan = document.createElement('span');
      labelSpan.textContent = 'Etichetta account';
      const labelInput = document.createElement('input');
      labelInput.type = 'text';
      labelInput.placeholder = `es. Personale, Lavoro, Account ${idx + 1}`;
      labelInput.value = acc.label;
      labelInput.addEventListener('input', () => {
        acc.label = labelInput.value;
      });
      labelField.append(labelSpan, labelInput);
      card.appendChild(labelField);
    }

    // Campo Email + pulsante Rapide ▾ + salvataggio veloce
    const emailField = document.createElement('div');
    emailField.className = 'field';
    const emailSpan = document.createElement('span');
    emailSpan.textContent = 'Email';

    const emailRow = document.createElement('div');
    emailRow.className = 'input-row';
    const emailInput = document.createElement('input');
    emailInput.type = 'email';
    emailInput.autocorrect = 'off';
    emailInput.autocapitalize = 'off';
    emailInput.spellcheck = false;
    emailInput.placeholder = 'nome@esempio.it';
    emailInput.value = acc.email;

    const saveQuickBtn = document.createElement('button');
    saveQuickBtn.type = 'button';
    saveQuickBtn.className = 'btn-inline-link hidden';
    saveQuickBtn.textContent = '+ Salva questa email tra le rapide';

    const updateSaveQuickBtn = () => {
      const val = emailInput.value.trim();
      const emails = state.vaultData?.quickEmails || [];
      const already = emails.some((e) => e.toLowerCase() === val.toLowerCase());
      saveQuickBtn.classList.toggle('hidden', !(val.includes('@') && val.length >= 5 && !already));
    };

    emailInput.addEventListener('input', () => {
      acc.email = emailInput.value;
      updateSaveQuickBtn();
    });

    saveQuickBtn.addEventListener('click', async () => {
      const clean = emailInput.value.trim();
      if (!clean || !clean.includes('@')) return;
      if (!state.vaultData.quickEmails.some((e) => e.toLowerCase() === clean.toLowerCase())) {
        state.vaultData.quickEmails.push(clean);
        await persistVaultChanges(true);
        updateSaveQuickBtn();
        showToast('Email salvata tra le rapide');
      }
    });

    const quickPickerBtn = document.createElement('button');
    quickPickerBtn.type = 'button';
    quickPickerBtn.className = 'btn btn-secondary btn-compact';
    quickPickerBtn.textContent = 'Rapide ▾';
    quickPickerBtn.addEventListener('click', () => {
      openQuickEmailPickerModal(acc, (chosen) => {
        emailInput.value = chosen;
        updateSaveQuickBtn();
      });
    });

    emailRow.append(emailInput, quickPickerBtn);
    emailField.append(emailSpan, emailRow, saveQuickBtn);
    updateSaveQuickBtn();
    card.appendChild(emailField);

    // Campo Username
    const userField = document.createElement('label');
    userField.className = 'field';
    const userSpan = document.createElement('span');
    userSpan.textContent = 'Username';
    const userInput = document.createElement('input');
    userInput.type = 'text';
    userInput.autocorrect = 'off';
    userInput.autocapitalize = 'off';
    userInput.spellcheck = false;
    userInput.placeholder = 'es. nomeutente o codice cliente';
    userInput.value = acc.username;
    userInput.addEventListener('input', () => {
      acc.username = userInput.value;
    });
    userField.append(userSpan, userInput);
    card.appendChild(userField);

    // Campo Password
    const pwdField = document.createElement('label');
    pwdField.className = 'field';
    const pwdSpan = document.createElement('span');
    pwdSpan.textContent = 'Password';
    const pwdRow = document.createElement('div');
    pwdRow.className = 'input-row';
    const pwdInput = document.createElement('input');
    pwdInput.type = 'password';
    pwdInput.autocomplete = 'new-password';
    pwdInput.autocorrect = 'off';
    pwdInput.autocapitalize = 'off';
    pwdInput.spellcheck = false;
    pwdInput.placeholder = 'Inserisci la password';
    pwdInput.value = acc.password;
    pwdInput.addEventListener('input', () => {
      acc.password = pwdInput.value;
    });

    const pwdVisBtn = document.createElement('button');
    pwdVisBtn.type = 'button';
    pwdVisBtn.className = 'btn-icon';
    pwdVisBtn.textContent = '👁';
    pwdVisBtn.setAttribute('aria-label', 'Mostra o nascondi password');
    pwdVisBtn.addEventListener('click', () => {
      const showing = pwdInput.type === 'text';
      pwdInput.type = showing ? 'password' : 'text';
      pwdVisBtn.textContent = showing ? '👁' : '🙈';
    });

    pwdRow.append(pwdInput, pwdVisBtn);
    pwdField.append(pwdSpan, pwdRow);
    card.appendChild(pwdField);

    // Campo Note
    const notesField = document.createElement('label');
    notesField.className = 'field';
    const notesSpan = document.createElement('span');
    notesSpan.textContent = 'Note';
    const notesInput = document.createElement('textarea');
    notesInput.rows = 3;
    notesInput.placeholder = 'Annotazioni libere, dettagli account…';
    notesInput.value = acc.notes;
    notesInput.addEventListener('input', () => {
      acc.notes = notesInput.value;
    });
    notesField.append(notesSpan, notesInput);
    card.appendChild(notesField);

    // Sezione Campi personalizzati (sincronizzati tra tutti gli account!)
    const cfSection = document.createElement('div');
    cfSection.className = 'custom-fields-section';

    const cfHeader = document.createElement('div');
    cfHeader.className = 'section-row';
    const cfTitle = document.createElement('strong');
    cfTitle.textContent = 'Campi personalizzati';
    const cfAddBtn = document.createElement('button');
    cfAddBtn.type = 'button';
    cfAddBtn.className = 'btn btn-secondary btn-compact';
    cfAddBtn.textContent = '+ Aggiungi campo';
    cfAddBtn.addEventListener('click', () => {
      const fieldKey = generateId();
      for (const draft of state.editorDraftAccounts) {
        draft.customFields.push({
          id: generateId(),
          fieldKey,
          label: '',
          value: '',
          secret: false,
        });
      }
      renderEditorAccounts({ accountIndex: idx, fieldKey });
    });
    cfHeader.append(cfTitle, cfAddBtn);

    const cfHelp = document.createElement('p');
    cfHelp.className = 'item-subtitle';
    cfHelp.textContent = isMulti
      ? 'I campi aggiunti qui compaiono automaticamente in tutti gli account di questo servizio (ognuno con il proprio valore).'
      : 'Aggiungi tutti i campi extra che vuoi (es. PIN, Codice cliente, Domanda di sicurezza).';

    const cfList = document.createElement('div');
    cfList.className = 'stack-sm';

    acc.customFields.forEach((cf, cfIdx) => {
      const cfCard = document.createElement('div');
      cfCard.className = 'custom-field-card';

      const topRow = document.createElement('div');
      topRow.className = 'custom-field-top';

      const cfLabelInput = document.createElement('input');
      cfLabelInput.type = 'text';
      cfLabelInput.className = 'cf-label';
      cfLabelInput.dataset.fieldKey = cf.fieldKey;
      cfLabelInput.placeholder = 'Nome campo (es. PIN, Codice cliente)';
      cfLabelInput.value = cf.label || '';
      cfLabelInput.addEventListener('input', () => {
        cf.label = cfLabelInput.value;
        // Sincronizza il nome del campo sugli altri account senza ricostruire il DOM
        for (const other of state.editorDraftAccounts) {
          if (other === acc) continue;
          for (const otherCf of other.customFields) {
            if (otherCf.fieldKey === cf.fieldKey) {
              otherCf.label = cf.label;
            }
          }
        }
        container
          .querySelectorAll(`input.cf-label[data-field-key="${cf.fieldKey}"]`)
          .forEach((el) => {
            if (el !== cfLabelInput) el.value = cf.label;
          });
      });

      if (
        focusTarget &&
        focusTarget.accountIndex === idx &&
        focusTarget.fieldKey === cf.fieldKey
      ) {
        focusElement = cfLabelInput;
      }

      const cfRemoveBtn = document.createElement('button');
      cfRemoveBtn.type = 'button';
      cfRemoveBtn.className = 'btn-icon';
      cfRemoveBtn.textContent = '✕';
      cfRemoveBtn.setAttribute('aria-label', 'Rimuovi campo');
      cfRemoveBtn.addEventListener('click', () => {
        acc.customFields.splice(cfIdx, 1);
        // Rimuove lo stesso campo dagli altri account solo se lì il valore è ancora vuoto
        for (const other of state.editorDraftAccounts) {
          if (other === acc) continue;
          other.customFields = other.customFields.filter(
            (otherCf) => !(otherCf.fieldKey === cf.fieldKey && !String(otherCf.value || '').trim())
          );
        }
        renderEditorAccounts();
      });

      topRow.append(cfLabelInput, cfRemoveBtn);

      const cfValueInput = document.createElement('input');
      cfValueInput.type = 'text';
      cfValueInput.className = 'cf-value';
      cfValueInput.placeholder = 'Valore';
      cfValueInput.autocorrect = 'off';
      cfValueInput.autocapitalize = 'off';
      cfValueInput.spellcheck = false;
      cfValueInput.value = cf.value || '';
      cfValueInput.addEventListener('input', () => {
        cf.value = cfValueInput.value;
      });

      const secretLabel = document.createElement('label');
      secretLabel.className = 'checkbox-row toggle-row-clean';
      const secretCheckbox = document.createElement('input');
      secretCheckbox.type = 'checkbox';
      secretCheckbox.className = 'cf-secret';
      secretCheckbox.dataset.fieldKey = cf.fieldKey;
      secretCheckbox.checked = Boolean(cf.secret);
      secretCheckbox.addEventListener('change', () => {
        cf.secret = secretCheckbox.checked;
        for (const other of state.editorDraftAccounts) {
          if (other === acc) continue;
          for (const otherCf of other.customFields) {
            if (otherCf.fieldKey === cf.fieldKey) {
              otherCf.secret = cf.secret;
            }
          }
        }
        container
          .querySelectorAll(`input.cf-secret[data-field-key="${cf.fieldKey}"]`)
          .forEach((el) => {
            if (el !== secretCheckbox) el.checked = cf.secret;
          });
      });

      const secretTextWrap = document.createElement('span');
      secretTextWrap.className = 'toggle-text';
      const secretStrong = document.createElement('strong');
      secretStrong.textContent = 'Campo segreto';
      const secretSub = document.createElement('small');
      secretSub.className = 'item-subtitle';
      secretSub.textContent = 'Oscura il valore con puntini nella scheda dettaglio';
      secretTextWrap.append(secretStrong, secretSub);
      secretLabel.append(secretTextWrap, secretCheckbox);

      cfCard.append(topRow, cfValueInput, secretLabel);
      cfList.appendChild(cfCard);
    });

    cfSection.append(cfHeader, cfHelp, cfList);
    card.appendChild(cfSection);
    container.appendChild(card);
  });

  if (focusElement) {
    focusElement.focus();
  }
}

function buildDraftAccountsFromEntry(entry) {
  const keyByLabel = new Map();
  return entry.accounts.map((acc) => ({
    id: acc.id,
    label: acc.label || '',
    email: acc.email || '',
    username: acc.username || '',
    password: acc.password || '',
    notes: acc.notes || '',
    createdAt: acc.createdAt,
    updatedAt: acc.updatedAt,
    customFields: (acc.customFields || []).map((cf) => {
      const labelKey = (cf.label || '').trim().toLowerCase();
      let fieldKey;
      if (labelKey) {
        if (!keyByLabel.has(labelKey)) keyByLabel.set(labelKey, generateId());
        fieldKey = keyByLabel.get(labelKey);
      } else {
        fieldKey = generateId();
      }
      return {
        id: cf.id || generateId(),
        fieldKey,
        label: cf.label || '',
        value: cf.value || '',
        secret: Boolean(cf.secret),
      };
    }),
  }));
}

function renderEditorCommonFields(focusFieldId = null) {
  const section = $('editor-common-fields-section');
  const list = $('editor-common-fields-list');
  list.replaceChildren();

  const shouldShow = state.editorMultiAccount || state.editorCommonFields.length > 0;
  section.classList.toggle('hidden', !shouldShow);
  if (!shouldShow) return;

  let focusEl = null;

  state.editorCommonFields.forEach((cf, cfIdx) => {
    const cfCard = document.createElement('div');
    cfCard.className = 'custom-field-card';

    const topRow = document.createElement('div');
    topRow.className = 'custom-field-top';

    const cfLabelInput = document.createElement('input');
    cfLabelInput.type = 'text';
    cfLabelInput.placeholder = 'Nome campo comune (es. Codice cliente)';
    cfLabelInput.value = cf.label || '';
    cfLabelInput.addEventListener('input', () => {
      cf.label = cfLabelInput.value;
    });

    if (focusFieldId && cf.id === focusFieldId) {
      focusEl = cfLabelInput;
    }

    const cfRemoveBtn = document.createElement('button');
    cfRemoveBtn.type = 'button';
    cfRemoveBtn.className = 'btn-icon';
    cfRemoveBtn.textContent = '✕';
    cfRemoveBtn.setAttribute('aria-label', 'Rimuovi campo comune');
    cfRemoveBtn.addEventListener('click', () => {
      state.editorCommonFields.splice(cfIdx, 1);
      renderEditorCommonFields();
    });

    topRow.append(cfLabelInput, cfRemoveBtn);

    const cfValueInput = document.createElement('input');
    cfValueInput.type = 'text';
    cfValueInput.className = 'cf-value';
    cfValueInput.placeholder = 'Valore condiviso';
    cfValueInput.autocorrect = 'off';
    cfValueInput.autocapitalize = 'off';
    cfValueInput.spellcheck = false;
    cfValueInput.value = cf.value || '';
    cfValueInput.addEventListener('input', () => {
      cf.value = cfValueInput.value;
    });

    const secretLabel = document.createElement('label');
    secretLabel.className = 'checkbox-row toggle-row-clean';
    const secretCheckbox = document.createElement('input');
    secretCheckbox.type = 'checkbox';
    secretCheckbox.checked = Boolean(cf.secret);
    secretCheckbox.addEventListener('change', () => {
      cf.secret = secretCheckbox.checked;
    });

    const secretWrap = document.createElement('span');
    secretWrap.className = 'toggle-text';
    const secretStrong = document.createElement('strong');
    secretStrong.textContent = 'Campo segreto';
    const secretSub = document.createElement('small');
    secretSub.className = 'item-subtitle';
    secretSub.textContent = 'Oscura il valore con puntini nella scheda dettaglio';
    secretWrap.append(secretStrong, secretSub);
    secretLabel.append(secretWrap, secretCheckbox);

    cfCard.append(topRow, cfValueInput, secretLabel);
    list.appendChild(cfCard);
  });

  if (focusEl) {
    focusEl.focus();
  }
}

function getEditorStateSnapshot() {
  return JSON.stringify({
    title: $('entry-title').value,
    category: $('entry-category').value,
    url: $('entry-url').value,
    favorite: $('entry-favorite').checked,
    icon: state.editorIcon,
    multiAccount: state.editorMultiAccount,
    commonFields: state.editorCommonFields,
    accounts: state.editorDraftAccounts,
  });
}

function isEditorDirty() {
  if (!state.editorInitialSnapshot) return false;
  return getEditorStateSnapshot() !== state.editorInitialSnapshot;
}

function exitEditorToPreviousView() {
  if (state.editingEntryId) {
    openDetailView(state.editingEntryId, state.selectedAccountId);
  } else {
    renderMainView();
    showView('main');
  }
}

function requestEditorCancel() {
  if (!isEditorDirty()) {
    exitEditorToPreviousView();
    return;
  }

  openModal({
    title: 'Modifiche non salvate',
    buildBody: (body) => {
      const p = document.createElement('p');
      p.className = 'item-subtitle';
      p.textContent = 'Hai delle modifiche non ancora salvate in questa voce. Vuoi uscire senza salvare?';
      body.appendChild(p);
    },
    actions: [
      { label: 'Continua a modificare', className: 'btn btn-secondary', onClick: closeModal },
      {
        label: 'Scarta modifiche',
        className: 'btn btn-danger',
        onClick: () => {
          closeModal();
          exitEditorToPreviousView();
        },
      },
    ],
  });
}

function openEditorView(entryId = null, options = {}) {
  state.editingEntryId = entryId;
  $('editor-error').classList.add('hidden');
  $('entry-title').required = true;

  if (entryId) {
    const entry = state.vaultData.entries.find((e) => e.id === entryId);
    if (!entry) return;

    $('editor-heading').textContent = 'Modifica voce';
    $('entry-title').value = entry.title;
    setEditorCategory(entry.category);
    $('entry-favorite').checked = entry.favorite;
    $('entry-url').value = entry.url;
    state.editorIcon = entry.icon ? { ...entry.icon } : null;
    state.editorIconManuallySet = Boolean(entry.icon);
    state.editorCommonFields = (entry.commonFields || []).map((cf) => ({
      id: cf.id || generateId(),
      label: cf.label || '',
      value: cf.value || '',
      secret: Boolean(cf.secret),
    }));

    state.editorDraftAccounts = buildDraftAccountsFromEntry(entry);
    if (options.appendNewAccount) {
      state.editorMultiAccount = true;
      state.editorDraftAccounts.push(
        createEmptyDraftAccount(state.editorDraftAccounts[0]?.customFields || [])
      );
    } else {
      state.editorMultiAccount =
        entry.accounts.length > 1 || Boolean(entry.accounts[0]?.label);
    }
  } else {
    $('editor-heading').textContent = 'Nuova voce';
    $('entry-title').value = '';
    const defaultCat =
      state.activeFilter !== 'DASHBOARD' &&
      state.activeFilter !== 'ALL' &&
      state.activeFilter !== 'FAVORITES' &&
      state.activeFilter !== 'DUPLICATES' &&
      state.activeFilter !== 'EMAIL' &&
      state.vaultData.categories.includes(state.activeFilter)
        ? state.activeFilter
        : state.vaultData.categories.includes('Importanti')
          ? 'Importanti'
          : state.vaultData.categories[0] || PROTECTED_CATEGORY;
    setEditorCategory(defaultCat);
    $('entry-favorite').checked = false;
    $('entry-url').value = '';
    state.editorIcon = null;
    state.editorIconManuallySet = false;
    state.editorCommonFields = [];

    state.editorMultiAccount = false;
    state.editorDraftAccounts = [createEmptyDraftAccount([])];
  }

  renderEditorLogoPreview();
  renderEditorCommonFields();
  renderEditorAccounts();
  state.editorInitialSnapshot = getEditorStateSnapshot();
  showView('editor');

  if (options.appendNewAccount) {
    const cards = $('editor-accounts-container').querySelectorAll('.account-editor-card');
    const lastCard = cards[cards.length - 1];
    if (lastCard) {
      lastCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }
}

async function saveEditorEntry() {
  const title = $('entry-title').value.trim();
  const errorEl = $('editor-error');
  errorEl.classList.add('hidden');

  if (!title) {
    errorEl.textContent = 'Il campo Titolo / Servizio è obbligatorio.';
    errorEl.classList.remove('hidden');
    return;
  }

  const now = new Date().toISOString();
  const isEditing = Boolean(state.editingEntryId);

  const normalizedDrafts = state.editorDraftAccounts.map((draft) => {
    const cleanCustomFields = (draft.customFields || [])
      .filter((f) => String(f.label || '').trim() || String(f.value || ''))
      .map((f) => ({
        id: f.id || generateId(),
        label: String(f.label || '').trim() || 'Campo extra',
        value: String(f.value || ''),
        secret: Boolean(f.secret),
      }));

    return normalizeAccount({
      id: draft.id || generateId(),
      label: state.editorMultiAccount ? String(draft.label || '').trim() : '',
      email: String(draft.email || '').trim(),
      username: String(draft.username || '').trim(),
      password: String(draft.password || ''),
      notes: String(draft.notes || ''),
      customFields: cleanCustomFields,
      createdAt: draft.createdAt || now,
      updatedAt: now,
    });
  });

  // Se in multi-account ci sono riquadri lasciati completamente vuoti accanto ad altri compilati, li escludiamo
  const nonEmpty = normalizedDrafts.filter(
    (a) =>
      a.label ||
      a.email ||
      a.username ||
      a.password ||
      a.notes.trim() ||
      a.customFields.length > 0
  );
  const finalAccounts = nonEmpty.length > 0 ? nonEmpty : [normalizedDrafts[0]];

  const cleanCommonFields = state.editorCommonFields
    .filter((f) => String(f.label || '').trim() || String(f.value || ''))
    .map((f) => ({
      id: f.id || generateId(),
      label: String(f.label || '').trim() || 'Campo comune',
      value: String(f.value || ''),
      secret: Boolean(f.secret),
    }));

  let targetEntryId;
  if (isEditing) {
    const idx = state.vaultData.entries.findIndex((e) => e.id === state.editingEntryId);
    if (idx === -1) return;
    const existing = state.vaultData.entries[idx];
    state.vaultData.entries[idx] = normalizeEntry({
      ...existing,
      title,
      category: $('entry-category').value,
      favorite: $('entry-favorite').checked,
      url: $('entry-url').value.trim(),
      icon: state.editorIcon,
      commonFields: cleanCommonFields,
      accounts: finalAccounts,
      updatedAt: now,
    });
    targetEntryId = existing.id;
  } else {
    const newEntry = normalizeEntry({
      id: generateId(),
      title,
      category: $('entry-category').value,
      favorite: $('entry-favorite').checked,
      url: $('entry-url').value.trim(),
      icon: state.editorIcon,
      commonFields: cleanCommonFields,
      accounts: finalAccounts,
      createdAt: now,
      updatedAt: now,
    });
    state.vaultData.entries.push(newEntry);
    targetEntryId = newEntry.id;
  }

  const keepAccount =
    state.selectedEntryId === targetEntryId &&
    finalAccounts.some((a) => a.id === state.selectedAccountId)
      ? state.selectedAccountId
      : finalAccounts[0].id;

  state.selectedEntryId = targetEntryId;
  state.selectedAccountId = keepAccount;

  await persistVaultChanges(true);
  showToast(isEditing ? 'Voce aggiornata' : 'Nuova voce salvata');
  renderMainView();
  openDetailView(targetEntryId, keepAccount);
}

/* =========================================================
 * Impostazioni, Categorie, Export/Import Backup
 * ========================================================= */

function syncAutoWipeSettingsUI() {
  const enabled = $('set-autowipe-enabled').checked;
  $('set-autowipe-max').disabled = !enabled;
  $('autowipe-backup-warning').classList.toggle(
    'hidden',
    !(enabled && !state.backupStatus.lastBackupAt)
  );
}

function openSettingsView() {
  if (!isUnlocked()) return;
  updateBackupIndicators();

  $('set-bg-lock').value = state.settings.backgroundLockSeconds;
  $('set-inactivity-lock').value = state.settings.inactivityLockMinutes;
  $('set-failed-threshold').value = state.settings.failedAttemptsThreshold;
  $('set-base-delay').value = state.settings.baseDelaySeconds;
  $('set-reminder-days').value = state.settings.backupReminderDays;
  $('set-backup-prefix').value = state.settings.backupFilePrefix;
  $('set-backup-folder-note').value = state.settings.backupFolderNote;
  $('set-autowipe-enabled').checked = Boolean(state.settings.autoWipeEnabled);
  $('set-autowipe-max').value = state.settings.autoWipeMaxAttempts;
  syncAutoWipeSettingsUI();

  $('mp-current').value = '';
  $('mp-new').value = '';
  $('mp-confirm').value = '';
  $('mp-error').classList.add('hidden');

  renderAppearanceSettingsUI();
  renderSettingsCategories();
  renderSettingsQuickEmails();
  renderFaceIdSettingsUI();
  showView('settings');
}

function renderSettingsQuickEmails() {
  const container = $('settings-quick-emails-list');
  container.replaceChildren();
  const emails = state.vaultData.quickEmails || [];

  if (emails.length === 0) {
    const p = document.createElement('p');
    p.className = 'muted small-text';
    p.textContent = 'Nessuna email rapida salvata.';
    container.appendChild(p);
    return;
  }

  for (const email of emails) {
    const pill = document.createElement('span');
    pill.className = 'cat-pill';

    const label = document.createElement('span');
    label.textContent = email;
    pill.appendChild(label);

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'cat-remove-btn';
    btn.textContent = '✕';
    btn.setAttribute('aria-label', `Rimuovi email rapida ${email}`);
    btn.addEventListener('click', async () => {
      state.vaultData.quickEmails = state.vaultData.quickEmails.filter(
        (e) => e.toLowerCase() !== email.toLowerCase()
      );
      await persistVaultChanges(true);
      renderSettingsQuickEmails();
      showToast('Email rapida rimossa');
    });
    pill.appendChild(btn);

    container.appendChild(pill);
  }
}

function renderSettingsCategories() {
  const container = $('settings-categories-list');
  container.replaceChildren();
  const layout = computeDashboardCategoryLayout(state.vaultData.categories);

  for (const { name: cat, isPredefined } of layout) {
    const visual = getCategoryVisual(cat);
    const pill = document.createElement('span');
    pill.className = 'cat-pill';

    const badge = document.createElement('span');
    badge.className = 'cat-pill-badge';
    badge.style.background = visual.color;
    badge.appendChild(createCategorySymbolElement(visual));

    const label = document.createElement('span');
    label.textContent = cat;

    if (isPredefined) {
      const mainWrap = document.createElement('span');
      mainWrap.className = 'cat-pill-main';
      mainWrap.append(badge, label);
      pill.appendChild(mainWrap);
    } else {
      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'cat-pill-edit-btn';
      editBtn.title = `Personalizza ${cat}`;
      editBtn.setAttribute('aria-label', `Personalizza simbolo e colore per ${cat}`);
      editBtn.append(badge, label);
      editBtn.addEventListener('click', () => {
        openCategoryEditorModal({
          editingCategory: cat,
          onSaved: () => renderSettingsCategories(),
        });
      });
      pill.appendChild(editBtn);
    }

    if (cat !== PROTECTED_CATEGORY) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cat-remove-btn';
      btn.textContent = '✕';
      btn.setAttribute('aria-label', `Rimuovi categoria ${cat}`);
      btn.addEventListener('click', () => confirmRemoveCategory(cat));
      pill.appendChild(btn);
    }

    container.appendChild(pill);
  }
}

function confirmRemoveCategory(categoryName) {
  openModal({
    title: `Rimuovere "${categoryName}"?`,
    buildBody: (body) => {
      const p = document.createElement('p');
      p.className = 'item-subtitle';
      p.textContent = `Le voci attualmente in "${categoryName}" verranno spostate in "${PROTECTED_CATEGORY}".`;
      body.appendChild(p);
    },
    actions: [
      { label: 'Annulla', className: 'btn btn-secondary', onClick: closeModal },
      {
        label: 'Rimuovi',
        className: 'btn btn-danger',
        onClick: async () => {
          state.vaultData.categories = state.vaultData.categories.filter((c) => c !== categoryName);
          if (state.vaultData.categoryMeta && state.vaultData.categoryMeta[categoryName]) {
            delete state.vaultData.categoryMeta[categoryName];
          }
          for (const entry of state.vaultData.entries) {
            if (entry.category === categoryName) {
              entry.category = PROTECTED_CATEGORY;
              entry.updatedAt = new Date().toISOString();
            }
          }
          if (state.activeFilter === categoryName) {
            state.activeFilter = 'DASHBOARD';
          }
          await persistVaultChanges(true);
          closeModal();
          renderSettingsCategories();
          showToast(`Categoria "${categoryName}" rimossa`);
        },
      },
    ],
  });
}

async function exportBackupFile() {
  if (!state.envelope) return;

  // Garantisce che il file esportato sia sempre un clone completo (voci + categorie + impostazioni aggiornate)
  if (isUnlocked()) {
    state.vaultData.settings = { ...state.settings };
    state.envelope = await encryptVaultPayload(state.envelope, state.dekKey, state.vaultData);
    await saveEncryptedVault(state.envelope);
  }

  const json = serializeEnvelope(state.envelope);
  const fileName = buildBackupFileName(state.settings);
  const blob = new Blob([json], { type: 'application/json' });

  // Su iOS / dispositivi con Web Share API per file, apre il foglio nativo "Salva su File / iCloud Drive"
  try {
    const file = new File([blob], fileName, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({
        files: [file],
        title: 'Backup PW Vault',
      });
      state.backupStatus = await markBackupExported();
      updateBackupIndicators();
      showToast('Backup cifrato esportato');
      return;
    }
  } catch (err) {
    if (err && err.name === 'AbortError') {
      showToast('Esportazione annullata');
      return;
    }
    // Se navigator.share fallisce per altro motivo, passiamo al download classico
  }

  // Download classico (PC Windows/Mac o browser senza share file)
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);

  state.backupStatus = await markBackupExported();
  updateBackupIndicators();
  showToast(`File ${fileName} scaricato`);
}

function triggerImportPicker(context) {
  state.pendingImportContext = context;
  const input = $('import-file-input');
  input.value = '';
  input.click();
}

async function handleImportFileSelected(file) {
  let envelope;
  try {
    const text = await file.text();
    envelope = parseAndValidateEnvelope(text);
  } catch (err) {
    showToast(err.message || 'File di backup non valido');
    return;
  }

  const fromSetup = state.pendingImportContext === 'setup';

  openModal({
    title: fromSetup ? 'Ripristina da backup' : 'Importa backup cifrato',
    buildBody: (body) => {
      const desc = document.createElement('p');
      desc.className = 'item-subtitle';
      desc.textContent = fromSetup
        ? `Inserisci la Master Password del file "${file.name}" per importare il vault su questo dispositivo.`
        : `Inserisci la Master Password del file "${file.name}" e scegli come importare le voci.`;
      body.appendChild(desc);

      const field = document.createElement('label');
      field.className = 'field';
      const span = document.createElement('span');
      span.textContent = 'Master Password del backup';
      const pwdInput = document.createElement('input');
      pwdInput.id = 'modal-import-pwd';
      pwdInput.type = 'password';
      pwdInput.autocomplete = 'off';
      pwdInput.placeholder = 'Master Password';
      field.append(span, pwdInput);
      body.appendChild(field);

      if (!fromSetup) {
        const group = document.createElement('div');
        group.className = 'radio-group';

        const optMerge = document.createElement('label');
        optMerge.className = 'radio-option';
        const rMerge = document.createElement('input');
        rMerge.type = 'radio';
        rMerge.name = 'import-mode';
        rMerge.value = 'merge';
        rMerge.checked = true;
        const tMerge = document.createElement('div');
        const bMerge = document.createElement('strong');
        bMerge.textContent = 'Unisci (Merge) — consigliato';
        const sMerge = document.createElement('p');
        sMerge.className = 'item-subtitle';
        sMerge.textContent = 'Aggiunge le voci mancanti e aggiorna solo quelle modificate più di recente.';
        tMerge.append(bMerge, sMerge);
        optMerge.append(rMerge, tMerge);

        const optReplace = document.createElement('label');
        optReplace.className = 'radio-option';
        const rReplace = document.createElement('input');
        rReplace.type = 'radio';
        rReplace.name = 'import-mode';
        rReplace.value = 'replace';
        const tReplace = document.createElement('div');
        const bReplace = document.createElement('strong');
        bReplace.textContent = 'Sostituisci tutto';
        const sReplace = document.createElement('p');
        sReplace.className = 'item-subtitle';
        sReplace.textContent = 'Sovrascrive completamente tutte le voci attualmente presenti su questo dispositivo.';
        tReplace.append(bReplace, sReplace);
        optReplace.append(rReplace, tReplace);

        group.append(optMerge, optReplace);
        body.appendChild(group);

        const settingsOpt = document.createElement('label');
        settingsOpt.className = 'checkbox-row toggle-row-clean';
        const settingsCheck = document.createElement('input');
        settingsCheck.id = 'modal-import-settings';
        settingsCheck.type = 'checkbox';
        settingsCheck.checked = true;
        const settingsWrap = document.createElement('span');
        settingsWrap.className = 'toggle-text';
        const settingsStrong = document.createElement('strong');
        settingsStrong.textContent = 'Applica impostazioni del backup';
        const settingsSub = document.createElement('small');
        settingsSub.className = 'item-subtitle';
        settingsSub.textContent = 'Include timer, errori, promemoria e stile visivo';
        settingsWrap.append(settingsStrong, settingsSub);
        settingsOpt.append(settingsWrap, settingsCheck);
        body.appendChild(settingsOpt);
      }

      const errEl = document.createElement('p');
      errEl.id = 'modal-import-err';
      errEl.className = 'error-text hidden';
      body.appendChild(errEl);
    },
    actions: [
      { label: 'Annulla', className: 'btn btn-secondary', onClick: closeModal },
      {
        label: fromSetup ? 'Ripristina' : 'Importa',
        className: 'btn btn-primary',
        onClick: async (btn) => {
          const pwd = $('modal-import-pwd').value;
          const errEl = $('modal-import-err');
          errEl.classList.add('hidden');
          if (!pwd) {
            errEl.textContent = 'Inserisci la Master Password del backup.';
            errEl.classList.remove('hidden');
            return;
          }

          btn.disabled = true;
          btn.textContent = 'Decifratura…';

          try {
            const unlocked = await unlockVault(envelope, pwd);

            if (fromSetup) {
              state.envelope = envelope;
              state.dekKey = unlocked.dekKey;
              state.vaultData = unlocked.data;
              if (unlocked.data.settings) {
                state.settings = await saveSettings(unlocked.data.settings);
                applyAppearancePreferences(state.settings);
              }
              state.vaultData.settings = { ...state.settings };
              await saveEncryptedVault(state.envelope);
              state.backupStatus = await markBackupExported();
              await resetLockoutState();
              closeModal();
              resetInactivityTimer();
              renderMainView({ animateStagger: true });
              showView('main');
              showToast(
                unlocked.data.settings
                  ? `Clone ripristinato (${state.vaultData.entries.length} voci + impostazioni)`
                  : `Vault ripristinato (${state.vaultData.entries.length} voci)`
              );
            } else {
              const modeRadio = document.querySelector('input[name="import-mode"]:checked');
              const mode = modeRadio ? modeRadio.value : 'merge';
              const applySettingsEl = $('modal-import-settings');
              const applyImportedSettings = applySettingsEl ? applySettingsEl.checked : true;

              if (mode === 'replace') {
                state.vaultData = unlocked.data;
                if (unlocked.data.settings) {
                  state.settings = await saveSettings(unlocked.data.settings);
                  applyAppearancePreferences(state.settings);
                }
                await persistVaultChanges(false);
                state.backupStatus = await markBackupExported();
                updateBackupIndicators();
                resetInactivityTimer();
                closeModal();
                renderMainView({ animateStagger: true });
                showView('main');
                showToast(
                  unlocked.data.settings
                    ? `Vault sostituito (${state.vaultData.entries.length} voci + impostazioni)`
                    : `Vault sostituito (${state.vaultData.entries.length} voci)`
                );
              } else {
                const result = mergeVaultData(state.vaultData, unlocked.data, {
                  applyImportedSettings,
                });
                state.vaultData = result.data;
                if (result.stats.settingsApplied && result.data.settings) {
                  state.settings = await saveSettings(result.data.settings);
                  applyAppearancePreferences(state.settings);
                  resetInactivityTimer();
                }
                await persistVaultChanges(true);
                closeModal();
                renderMainView({ animateStagger: true });
                showView('main');
                const extra = result.stats.settingsApplied ? ' + impostazioni' : '';
                showToast(
                  `Merge completato: +${result.stats.added} nuove, ${result.stats.updated} aggiornate${extra}`
                );
              }
            }
          } catch (err) {
            errEl.textContent = err.message || 'Errore durante la decifratura del backup.';
            errEl.classList.remove('hidden');
            btn.disabled = false;
            btn.textContent = fromSetup ? 'Ripristina' : 'Importa';
          }
        },
      },
    ],
  });
}

/* =========================================================
 * Modale generica + blocco scroll pagina + swipe-down iOS Sheet
 * ========================================================= */

function isSheetModalActive() {
  return (
    document.documentElement.dataset.sheetModals === 'on' &&
    typeof window !== 'undefined' &&
    window.innerWidth <= 680
  );
}

function openModal({ title, buildBody, actions }) {
  const backdrop = $('modal-backdrop');
  const card = backdrop.querySelector('.modal-card');

  if (!state.isModalOpen) {
    state.modalScrollLockY = window.scrollY || window.pageYOffset || 0;
    document.body.style.top = `-${state.modalScrollLockY}px`;
    document.body.classList.add('modal-open');
    state.isModalOpen = true;
  }

  if (card) {
    card.style.transform = '';
    card.style.transition = '';
    card.style.opacity = '';
    card.style.animation = '';
  }
  backdrop.style.background = '';

  $('modal-title').textContent = title;
  const body = $('modal-body');
  const actionsEl = $('modal-actions');
  body.classList.remove('modal-body-scroll');
  body.replaceChildren();
  actionsEl.replaceChildren();

  buildBody(body);
  body.scrollTop = 0;

  for (const act of actions) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = act.className || 'btn btn-secondary';
    btn.textContent = act.label;
    btn.addEventListener('click', () => act.onClick(btn));
    actionsEl.appendChild(btn);
  }

  backdrop.classList.remove('hidden');
}

function closeModal() {
  state.pendingCustomLogoCallback = null;
  const backdrop = $('modal-backdrop');
  const card = backdrop.querySelector('.modal-card');
  if (card) {
    card.style.transform = '';
    card.style.transition = '';
    card.style.opacity = '';
    card.style.animation = '';
  }
  backdrop.style.background = '';
  backdrop.classList.add('hidden');
  const body = $('modal-body');
  body.classList.remove('modal-body-scroll');
  body.replaceChildren();
  $('modal-actions').replaceChildren();

  if (state.isModalOpen) {
    state.isModalOpen = false;
    document.body.classList.remove('modal-open');
    document.body.style.top = '';
    window.scrollTo({ top: state.modalScrollLockY, behavior: 'instant' });
  }
}

function setupModalTouchBehavior() {
  const backdrop = $('modal-backdrop');
  const card = backdrop.querySelector('.modal-card');
  const grip = $('modal-sheet-grip');
  const titleEl = $('modal-title');
  if (!backdrop || !card) return;

  // Blocca ogni scroll sullo sfondo scuro attorno al foglio
  backdrop.addEventListener(
    'touchmove',
    (e) => {
      if (!e.target.closest('.modal-body-scroll')) {
        e.preventDefault();
      }
    },
    { passive: false }
  );

  let active = false;
  let dragging = false;
  let fromHeader = false;
  let inScrollBody = false;
  let startY = 0;
  let startX = 0;
  let lastClientY = 0;
  let startScrollTop = 0;
  let dragOriginY = 0;
  let dragStartTime = 0;
  let currentSheetDy = 0;

  card.addEventListener(
    'touchstart',
    (e) => {
      if (e.touches.length !== 1) {
        active = false;
        return;
      }
      const touch = e.touches[0];
      const tag = e.target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
        // Consente interazione normale sui campi di testo pur restando dentro il modal
        inScrollBody = Boolean(e.target.closest('.modal-body-scroll'));
        fromHeader = false;
        active = true;
      } else {
        fromHeader = Boolean(
          (grip && grip.contains(e.target)) || (titleEl && titleEl.contains(e.target))
        );
        inScrollBody = Boolean(e.target.closest('.modal-body-scroll'));
        active = true;
      }

      const scrollBody = $('modal-body');
      startY = touch.clientY;
      startX = touch.clientX;
      lastClientY = touch.clientY;
      startScrollTop = scrollBody ? scrollBody.scrollTop : 0;
      dragging = false;
      dragOriginY = touch.clientY;
      dragStartTime = 0;
      currentSheetDy = 0;
    },
    { passive: true }
  );

  card.addEventListener(
    'touchmove',
    (e) => {
      if (!active || e.touches.length !== 1) return;
      const touch = e.touches[0];
      const totalDy = touch.clientY - startY;
      const totalDx = touch.clientX - startX;
      const stepDy = touch.clientY - lastClientY;
      lastClientY = touch.clientY;

      const scrollBody = $('modal-body');
      const sheetActive = isSheetModalActive();

      if (
        !dragging &&
        sheetActive &&
        (fromHeader || (inScrollBody && startScrollTop <= 2 && scrollBody && scrollBody.scrollTop <= 0)) &&
        totalDy > 8 &&
        Math.abs(totalDy) > Math.abs(totalDx)
      ) {
        dragging = true;
        dragOriginY = touch.clientY;
        dragStartTime = Date.now();
        card.style.animation = 'none';
        card.style.transition = 'none';
      }

      if (dragging) {
        e.preventDefault();
        currentSheetDy = Math.max(0, touch.clientY - dragOriginY);
        card.style.transform = `translateY(${currentSheetDy}px)`;
        const bgAlpha = Math.max(0.08, 0.52 * (1 - currentSheetDy / 360));
        backdrop.style.background = `rgba(0, 0, 0, ${bgAlpha.toFixed(3)})`;
        return;
      }

      if (inScrollBody && scrollBody) {
        const canScroll = scrollBody.scrollHeight > scrollBody.clientHeight + 1;
        const atTop = scrollBody.scrollTop <= 0;
        const atBottom =
          scrollBody.scrollTop + scrollBody.clientHeight >= scrollBody.scrollHeight - 1;

        if (!canScroll || (atTop && stepDy > 0) || (atBottom && stepDy < 0)) {
          e.preventDefault();
        }
        return;
      }

      e.preventDefault();
    },
    { passive: false }
  );

  const finishDrag = () => {
    if (!active) return;
    active = false;
    if (!dragging) return;
    dragging = false;

    const elapsed = Math.max(1, Date.now() - dragStartTime);
    const velocity = currentSheetDy / elapsed;
    const shouldClose = currentSheetDy > 85 || (velocity > 0.45 && currentSheetDy > 30);

    if (shouldClose) {
      card.style.transition =
        'transform 170ms cubic-bezier(0.22, 1, 0.36, 1), opacity 170ms ease';
      card.style.transform = 'translateY(100%)';
      card.style.opacity = '0';
      backdrop.style.background = 'rgba(0, 0, 0, 0)';
      setTimeout(() => {
        if (!backdrop.classList.contains('hidden')) {
          closeModal();
        }
      }, 160);
    } else {
      card.style.transition = 'transform 200ms cubic-bezier(0.22, 1, 0.36, 1)';
      card.style.transform = 'translateY(0)';
      backdrop.style.background = '';
    }
  };

  card.addEventListener('touchend', finishDrag, { passive: true });
  card.addEventListener('touchcancel', finishDrag, { passive: true });
}

function setupEdgeSwipeBack() {
  const indicator = $('edge-back-indicator');
  let active = false;
  let swiping = false;
  let startX = 0;
  let startY = 0;
  let swipeOriginX = 0;
  let swipeStartTime = 0;
  let lastDragDx = 0;
  let activeViewEl = null;

  const canSwipeBackCurrentView = () => {
    if (state.isModalOpen) return false;
    const shield = $('privacy-shield');
    if (shield && !shield.classList.contains('hidden')) return false;

    if (
      state.currentView === 'detail' ||
      state.currentView === 'settings' ||
      state.currentView === 'editor'
    ) {
      return true;
    }
    if (state.currentView === 'main') {
      const listSec = $('home-list-section');
      return Boolean(listSec && !listSec.classList.contains('hidden'));
    }
    return false;
  };

  const resetVisuals = () => {
    if (indicator) {
      indicator.style.transition = 'transform 180ms ease, opacity 180ms ease';
      indicator.style.opacity = '0';
      indicator.style.transform = 'translate(-54px, -50%) scale(0.8)';
      indicator.classList.remove('is-ready');
    }
    if (activeViewEl) {
      const el = activeViewEl;
      el.style.transition = 'transform 180ms cubic-bezier(0.22, 1, 0.36, 1)';
      el.style.transform = '';
      setTimeout(() => {
        el.style.transition = '';
      }, 190);
    }
  };

  document.addEventListener(
    'touchstart',
    (e) => {
      if (e.touches.length !== 1 || !canSwipeBackCurrentView()) {
        active = false;
        return;
      }
      const touch = e.touches[0];
      if (touch.clientX > 28) {
        active = false;
        return;
      }
      active = true;
      swiping = false;
      startX = touch.clientX;
      startY = touch.clientY;
      swipeOriginX = touch.clientX;
      swipeStartTime = 0;
      lastDragDx = 0;
      activeViewEl = views[state.currentView] || null;
    },
    { passive: true }
  );

  document.addEventListener(
    'touchmove',
    (e) => {
      if (!active || e.touches.length !== 1) return;
      const touch = e.touches[0];
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;

      if (!swiping) {
        if (dx < -4 || (Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > 10)) {
          active = false;
          return;
        }
        if (dx > 12 && dx > Math.abs(dy) * 1.4) {
          swiping = true;
          swipeOriginX = touch.clientX;
          swipeStartTime = Date.now();
        } else {
          return;
        }
      }

      e.preventDefault();
      lastDragDx = Math.max(0, touch.clientX - swipeOriginX);
      const progress = Math.min(1, lastDragDx / 75);

      if (activeViewEl && state.settings?.uiAnimations !== false) {
        activeViewEl.style.transition = 'none';
        activeViewEl.style.transform = `translateX(${Math.min(lastDragDx * 0.22, 38)}px)`;
      }

      if (indicator) {
        const tx = -54 + progress * 56;
        indicator.style.transition = 'none';
        indicator.style.opacity = String(Math.min(1, progress * 1.1));
        indicator.style.transform = `translate(${tx}px, -50%) scale(${0.8 + progress * 0.2})`;
        indicator.classList.toggle('is-ready', lastDragDx >= 75);
      }
    },
    { passive: false }
  );

  const finishSwipe = () => {
    if (!active) return;
    active = false;
    if (!swiping) {
      activeViewEl = null;
      return;
    }
    swiping = false;

    const elapsed = Math.max(1, Date.now() - swipeStartTime);
    const velocity = lastDragDx / elapsed;
    const triggered = lastDragDx >= 75 || (velocity > 0.45 && lastDragDx > 42);

    resetVisuals();
    activeViewEl = null;

    if (!triggered) return;

    if (state.currentView === 'detail' || state.currentView === 'settings') {
      renderMainView();
      showView('main');
    } else if (state.currentView === 'editor') {
      requestEditorCancel();
    } else if (state.currentView === 'main') {
      state.activeFilter = 'DASHBOARD';
      state.activeEmailFilter = null;
      state.searchQuery = '';
      $('search-input').value = '';
      $('search-clear').classList.add('hidden');
      renderMainView({ animateStagger: true });
    }
  };

  document.addEventListener('touchend', finishSwipe, { passive: true });
  document.addEventListener('touchcancel', finishSwipe, { passive: true });
}

/* =========================================================
 * Collegamento eventi DOM
 * ========================================================= */

function bindEvents() {
  // Toggle visibilità campi password statici
  document.querySelectorAll('.toggle-vis').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = $(btn.dataset.target);
      if (!target) return;
      const showing = target.type === 'text';
      target.type = showing ? 'password' : 'text';
      btn.textContent = showing ? '👁' : '🙈';
    });
  });

  // Setup iniziale
  $('setup-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const pwd = $('setup-password').value;
    const confirm = $('setup-confirm').value;
    const errEl = $('setup-error');
    const submitBtn = $('setup-submit');
    errEl.classList.add('hidden');

    if (pwd.length < 8) {
      errEl.textContent = 'La Master Password deve avere almeno 8 caratteri.';
      errEl.classList.remove('hidden');
      return;
    }
    if (pwd !== confirm) {
      errEl.textContent = 'Le due Master Password non coincidono.';
      errEl.classList.remove('hidden');
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = 'Creazione cifrata…';

    try {
      const created = await createEncryptedVault(pwd, createEmptyVaultData(state.settings));
      state.envelope = created.envelope;
      state.dekKey = created.dekKey;
      state.vaultData = created.data;
      await saveEncryptedVault(state.envelope);
      await requestPersistentStorage();

      $('setup-password').value = '';
      $('setup-confirm').value = '';
      resetInactivityTimer();
      renderMainView({ animateStagger: true });
      showView('main');
      showToast('Cassaforte creata con successo');
    } catch (err) {
      errEl.textContent = err.message || 'Errore nella creazione del vault.';
      errEl.classList.remove('hidden');
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Crea cassaforte cifrata';
    }
  });

  $('setup-import-btn').addEventListener('click', () => triggerImportPicker('setup'));

  // Sblocco Face ID
  $('btn-unlock-faceid').addEventListener('click', handleFaceIdUnlock);

  // Sblocco / Login
  $('unlock-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (state.lockout.lockedUntil > Date.now()) {
      updateLockoutUI();
      return;
    }

    const pwd = $('unlock-password').value;
    const errEl = $('unlock-error');
    const submitBtn = $('unlock-submit');
    errEl.classList.add('hidden');

    submitBtn.disabled = true;
    submitBtn.textContent = 'Verifica in corso…';

    try {
      const unlocked = await unlockVault(state.envelope, pwd);
      state.dekKey = unlocked.dekKey;
      state.vaultData = unlocked.data;
      if (unlocked.data.settings) {
        state.settings = await saveSettings(unlocked.data.settings);
        applyAppearancePreferences(state.settings);
      } else {
        // Migrazione non distruttiva da v1.0.0: mantiene le impostazioni locali correnti
        state.vaultData.settings = { ...state.settings };
      }
      state.lockout = await resetLockoutState();
      $('unlock-password').value = '';
      $('unlock-password').type = 'password';

      resetInactivityTimer();
      renderMainView({ animateStagger: true });
      showView('main');
    } catch (err) {
      if (err.code === 'INVALID_PASSWORD') {
        const nextFailed = state.lockout.failedAttempts + 1;

        if (shouldAutoWipeVault(nextFailed, state.settings)) {
          const maxAttempts = state.settings.autoWipeMaxAttempts;
          clearInterval(state.lockoutIntervalId);
          await wipeLocalStorage();
          state.envelope = null;
          state.dekKey = null;
          state.vaultData = null;
          state.backupStatus = { lastBackupAt: null, pendingChangesCount: 0 };
          state.lockout = { failedAttempts: 0, lockedUntil: 0 };
          $('unlock-password').value = '';
          $('unlock-password').type = 'password';
          $('unlock-error').classList.add('hidden');
          $('lockout-banner').classList.add('hidden');
          showView('setup');
          openModal({
            title: 'Archivio locale eliminato',
            buildBody: (body) => {
              const p = document.createElement('p');
              p.className = 'item-subtitle';
              p.textContent = `Sono stati raggiunti ${maxAttempts} errori consecutivi di Master Password. Per sicurezza, il vault locale su questo dispositivo è stato cancellato. Puoi ripristinarlo importando il tuo file di backup .vault.json.`;
              body.appendChild(p);
            },
            actions: [{ label: 'OK', className: 'btn btn-primary', onClick: closeModal }],
          });
          return;
        }

        const delaySec = calculateLockoutDelaySeconds(nextFailed, state.settings);
        const lockedUntil = delaySec > 0 ? Date.now() + delaySec * 1000 : 0;
        state.lockout = await saveLockoutState({ failedAttempts: nextFailed, lockedUntil });

        const threshold = state.settings.failedAttemptsThreshold;
        const mod = nextFailed % threshold;
        let msg =
          delaySec > 0
            ? `Master Password errata (${nextFailed} errori). Blocco temporaneo di ${delaySec}s.`
            : `Master Password non valida (tentativo ${mod}/${threshold} prima del ritardo).`;

        if (state.settings.autoWipeEnabled) {
          const remainingBeforeWipe = Math.max(1, state.settings.autoWipeMaxAttempts - nextFailed);
          msg += ` · Rimangono ${remainingBeforeWipe} ${remainingBeforeWipe === 1 ? 'tentativo' : 'tentativi'} prima dell'auto-distruzione locale.`;
        }

        errEl.textContent = msg;
        errEl.classList.remove('hidden');
        updateLockoutUI();
      } else {
        errEl.textContent = err.message || 'Impossibile aprire il vault.';
        errEl.classList.remove('hidden');
      }
      $('unlock-password').select();
    } finally {
      if (state.lockout.lockedUntil <= Date.now()) {
        submitBtn.disabled = false;
      }
      submitBtn.textContent = 'Sblocca';
    }
  });

  // Header principale
  $('btn-add-entry').addEventListener('click', () => openEditorView(null));
  $('btn-open-settings').addEventListener('click', openSettingsView);
  $('btn-lock-now').addEventListener('click', () => lockVault('Vault bloccato'));

  // Barra 50% / 50% (Tutte / Preferiti) + navigazione Dashboard
  $('tab-all').addEventListener('click', () => {
    const returningHome = state.activeFilter === 'ALL';
    state.activeEmailFilter = null;
    state.activeFilter = returningHome ? 'DASHBOARD' : 'ALL';
    renderMainView({ animateStagger: returningHome });
  });

  $('tab-favorites').addEventListener('click', () => {
    const returningHome = state.activeFilter === 'FAVORITES';
    state.activeEmailFilter = null;
    state.activeFilter = returningHome ? 'DASHBOARD' : 'FAVORITES';
    renderMainView({ animateStagger: returningHome });
  });

  $('btn-back-dashboard').addEventListener('click', () => {
    state.activeFilter = 'DASHBOARD';
    state.activeEmailFilter = null;
    state.searchQuery = '';
    $('search-input').value = '';
    $('search-clear').classList.add('hidden');
    renderMainView({ animateStagger: true });
  });

  $('dashboard-duplicates-pill').addEventListener('click', () => {
    state.activeEmailFilter = null;
    state.activeFilter = 'DUPLICATES';
    renderMainView();
  });

  $('btn-filter-email').addEventListener('click', openEmailFilterModal);

  $('btn-dashboard-add-cat').addEventListener('click', () => {
    openCategoryEditorModal({
      onSaved: () => {
        renderMainView({ animateStagger: true });
      },
    });
  });

  // Barra Trova
  const searchInput = $('search-input');
  const searchClear = $('search-clear');
  searchInput.addEventListener('input', () => {
    state.searchQuery = searchInput.value;
    searchClear.classList.toggle('hidden', state.searchQuery.length === 0);
    renderMainView();
  });
  searchClear.addEventListener('click', () => {
    searchInput.value = '';
    state.searchQuery = '';
    searchClear.classList.add('hidden');
    renderMainView();
    searchInput.focus();
  });

  // Vista Dettaglio
  $('detail-back').addEventListener('click', () => {
    renderMainView();
    showView('main');
  });

  $('detail-edit-btn').addEventListener('click', () => {
    if (state.selectedEntryId) {
      openEditorView(state.selectedEntryId);
    }
  });

  $('detail-fav-btn').addEventListener('click', async () => {
    const entry = state.vaultData.entries.find((e) => e.id === state.selectedEntryId);
    if (!entry) return;
    entry.favorite = !entry.favorite;
    entry.updatedAt = new Date().toISOString();
    $('detail-fav-btn').textContent = entry.favorite ? '★' : '☆';
    await persistVaultChanges(true);
    showToast(entry.favorite ? 'Aggiunto ai preferiti' : 'Rimosso dai preferiti');
  });

  $('detail-delete-btn').addEventListener('click', () => {
    const entry = state.vaultData.entries.find((e) => e.id === state.selectedEntryId);
    if (!entry) return;

    if (entry.accounts.length > 1) {
      const idx = entry.accounts.findIndex((a) => a.id === state.selectedAccountId);
      const account = idx !== -1 ? entry.accounts[idx] : entry.accounts[0];
      const accName = getAccountDisplayLabel(account, Math.max(0, idx));
      openModal({
        title: `Eliminare l'account "${accName}"?`,
        buildBody: (body) => {
          const p = document.createElement('p');
          p.className = 'item-subtitle';
          p.textContent = `Verrà rimosso solo questo account da "${entry.title}". Gli altri account resteranno intatti.`;
          body.appendChild(p);
        },
        actions: [
          { label: 'Annulla', className: 'btn btn-secondary', onClick: closeModal },
          {
            label: 'Elimina account',
            className: 'btn btn-danger',
            onClick: async () => {
              entry.accounts = entry.accounts.filter((a) => a.id !== account.id);
              entry.updatedAt = new Date().toISOString();
              await persistVaultChanges(true);
              closeModal();
              openDetailView(entry.id, entry.accounts[0].id);
              showToast('Account eliminato');
            },
          },
        ],
      });
      return;
    }

    openModal({
      title: `Eliminare "${entry.title}"?`,
      buildBody: (body) => {
        const p = document.createElement('p');
        p.className = 'item-subtitle';
        p.textContent = 'Questa voce verrà eliminata dal vault locale (se hai un backup precedente resterà comunque lì).';
        body.appendChild(p);
      },
      actions: [
        { label: 'Annulla', className: 'btn btn-secondary', onClick: closeModal },
        {
          label: 'Elimina',
          className: 'btn btn-danger',
          onClick: async () => {
            state.vaultData.entries = state.vaultData.entries.filter((e) => e.id !== entry.id);
            await persistVaultChanges(true);
            closeModal();
            renderMainView();
            showView('main');
            showToast('Voce eliminata');
          },
        },
      ],
    });
  });

  $('detail-delete-service-btn').addEventListener('click', () => {
    const entry = state.vaultData.entries.find((e) => e.id === state.selectedEntryId);
    if (!entry) return;
    openModal({
      title: `Eliminare tutto "${entry.title}"?`,
      buildBody: (body) => {
        const p = document.createElement('p');
        p.className = 'item-subtitle';
        p.textContent = `Verranno eliminati tutti i ${entry.accounts.length} account salvati per questo servizio.`;
        body.appendChild(p);
      },
      actions: [
        { label: 'Annulla', className: 'btn btn-secondary', onClick: closeModal },
        {
          label: 'Elimina servizio',
          className: 'btn btn-danger',
          onClick: async () => {
            state.vaultData.entries = state.vaultData.entries.filter((e) => e.id !== entry.id);
            await persistVaultChanges(true);
            closeModal();
            renderMainView();
            showView('main');
            showToast('Servizio eliminato');
          },
        },
      ],
    });
  });

  // Vista Editor
  $('editor-cancel').addEventListener('click', requestEditorCancel);

  $('btn-toggle-multi-account').addEventListener('click', () => {
    if (state.editorMultiAccount) return;
    state.editorMultiAccount = true;
    if (state.editorDraftAccounts.length < 2) {
      state.editorDraftAccounts.push(
        createEmptyDraftAccount(state.editorDraftAccounts[0]?.customFields || [])
      );
    }
    renderEditorCommonFields();
    renderEditorAccounts();
    const cards = $('editor-accounts-container').querySelectorAll('.account-editor-card');
    if (cards[1]) {
      cards[1].scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  });

  $('btn-add-common-field').addEventListener('click', () => {
    const newId = generateId();
    state.editorCommonFields.push({
      id: newId,
      label: '',
      value: '',
      secret: false,
    });
    renderEditorCommonFields(newId);
  });

  $('btn-logo-fit-contain').addEventListener('click', () => setEditorCustomLogoFit('contain'));
  $('btn-logo-fit-cover').addEventListener('click', () => setEditorCustomLogoFit('cover'));

  $('btn-add-another-account').addEventListener('click', () => {
    state.editorDraftAccounts.push(
      createEmptyDraftAccount(state.editorDraftAccounts[0]?.customFields || [])
    );
    renderEditorAccounts();
    const cards = $('editor-accounts-container').querySelectorAll('.account-editor-card');
    const lastCard = cards[cards.length - 1];
    if (lastCard) {
      lastCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  });

  $('editor-save-top').addEventListener('click', () => {
    $('editor-form').requestSubmit();
  });

  $('editor-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    await saveEditorEntry();
  });

  $('entry-title').addEventListener('input', renderEditorLogoPreview);
  $('entry-url').addEventListener('input', renderEditorLogoPreview);
  $('entry-category').addEventListener('change', renderEditorLogoPreview);
  $('btn-choose-logo').addEventListener('click', openLogoPickerModal);
  $('btn-remove-logo').addEventListener('click', () => {
    state.editorIcon = null;
    state.editorIconManuallySet = true;
    renderEditorLogoPreview();
    showToast('Logo rimosso (verrà usata l\'iniziale)');
  });

  $('btn-apply-suggested-logo').addEventListener('click', () => {
    const key = $('btn-apply-suggested-logo').dataset.brandKey;
    if (!key) return;
    state.editorIcon = { type: 'preset', key };
    state.editorIconManuallySet = true;
    renderEditorLogoPreview();
    showToast('Logo applicato');
  });

  $('logo-file-input').addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (file && typeof state.pendingCustomLogoCallback === 'function') {
      state.pendingCustomLogoCallback(file);
    }
  });

  $('btn-choose-category').addEventListener('click', openCategoryPickerModal);

  $('btn-quick-add-cat').addEventListener('click', () => {
    openCategoryEditorModal({
      onSaved: (createdName) => {
        setEditorCategory(createdName);
        renderEditorLogoPreview();
      },
    });
  });

  // Vista Impostazioni
  $('settings-back').addEventListener('click', () => {
    renderMainView();
    showView('main');
  });

  $('btn-export-backup').addEventListener('click', exportBackupFile);
  $('btn-import-backup').addEventListener('click', () => triggerImportPicker('unlocked'));

  $('import-file-input').addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (file) handleImportFileSelected(file);
  });

  $('set-autowipe-enabled').addEventListener('change', syncAutoWipeSettingsUI);

  // Controlli Aspetto & Stile (salvataggio immediato)
  document.querySelectorAll('#theme-palette-grid .theme-swatch-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      updateAppearanceSetting({ themePalette: btn.dataset.palette });
    });
  });

  document.querySelectorAll('#app-icon-grid .app-icon-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      updateAppearanceSetting({ appIconStyle: btn.dataset.iconStyle });
    });
  });

  document.querySelectorAll('#theme-mode-control .segmented-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      updateAppearanceSetting({ themeMode: btn.dataset.mode });
    });
  });

  $('set-ui-glass').addEventListener('change', (e) => {
    updateAppearanceSetting({ uiGlass: e.target.checked });
  });
  $('set-ui-animations').addEventListener('change', (e) => {
    updateAppearanceSetting({ uiAnimations: e.target.checked });
  });
  $('set-ui-tile-stagger').addEventListener('change', (e) => {
    updateAppearanceSetting({ uiTileStagger: e.target.checked });
  });
  $('set-ui-sheet-modals').addEventListener('change', (e) => {
    updateAppearanceSetting({ uiSheetModals: e.target.checked });
  });

  if (systemDarkQuery && typeof systemDarkQuery.addEventListener === 'function') {
    systemDarkQuery.addEventListener('change', () => {
      if (state.settings?.themeMode === 'auto') {
        applyAppearancePreferences(state.settings);
      }
    });
  }

  $('settings-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    state.settings = await saveSettings({
      ...state.settings,
      backgroundLockSeconds: $('set-bg-lock').value,
      inactivityLockMinutes: $('set-inactivity-lock').value,
      failedAttemptsThreshold: $('set-failed-threshold').value,
      baseDelaySeconds: $('set-base-delay').value,
      backupReminderDays: $('set-reminder-days').value,
      backupFilePrefix: $('set-backup-prefix').value,
      backupFolderNote: $('set-backup-folder-note').value,
      autoWipeEnabled: $('set-autowipe-enabled').checked,
      autoWipeMaxAttempts: $('set-autowipe-max').value,
    });
    syncAutoWipeSettingsUI();
    if (isUnlocked()) {
      await persistVaultChanges(true);
    }
    resetInactivityTimer();
    updateBackupIndicators();
    showToast('Preferenze salvate (incluse nel prossimo backup)');
  });

  $('new-category-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      $('btn-add-category').click();
    }
  });

  $('btn-add-category').addEventListener('click', () => {
    const input = $('new-category-input');
    const prefill = input.value.trim();
    if (prefill && state.vaultData.categories.some((c) => c.toLowerCase() === prefill.toLowerCase())) {
      showToast('Categoria già esistente');
      return;
    }
    openCategoryEditorModal({
      initialName: prefill,
      onSaved: () => {
        input.value = '';
        renderSettingsCategories();
      },
    });
  });

  $('new-quick-email-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      $('btn-add-quick-email').click();
    }
  });

  $('btn-add-quick-email').addEventListener('click', async () => {
    const input = $('new-quick-email-input');
    const email = input.value.trim();
    if (!email || !email.includes('@')) {
      showToast('Inserisci un indirizzo email valido');
      return;
    }
    if (state.vaultData.quickEmails.some((e) => e.toLowerCase() === email.toLowerCase())) {
      showToast('Email rapida già salvata');
      return;
    }
    state.vaultData.quickEmails.push(email);
    await persistVaultChanges(true);
    input.value = '';
    renderSettingsQuickEmails();
    showToast('Email rapida aggiunta');
  });

  $('btn-enable-faceid').addEventListener('click', openEnableFaceIdModal);

  $('btn-disable-faceid').addEventListener('click', () => {
    openModal({
      title: 'Disattivare Face ID?',
      buildBody: (body) => {
        const p = document.createElement('p');
        p.className = 'item-subtitle';
        p.textContent =
          'Lo sblocco con Face ID verrà rimosso da questo dispositivo. Potrai comunque accedere sempre con la tua Master Password e riattivarlo quando vuoi.';
        body.appendChild(p);
      },
      actions: [
        { label: 'Annulla', className: 'btn btn-secondary', onClick: closeModal },
        {
          label: 'Disattiva',
          className: 'btn btn-danger',
          onClick: async () => {
            state.envelope = removeFaceIdKeySlot(state.envelope, getCurrentRpId());
            await saveEncryptedVault(state.envelope);
            closeModal();
            await renderFaceIdSettingsUI();
            showToast('Face ID disattivato');
          },
        },
      ],
    });
  });

  $('change-mp-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const cur = $('mp-current').value;
    const next = $('mp-new').value;
    const conf = $('mp-confirm').value;
    const errEl = $('mp-error');
    const btn = $('mp-submit');
    errEl.classList.add('hidden');

    if (next.length < 8) {
      errEl.textContent = 'La nuova Master Password deve avere almeno 8 caratteri.';
      errEl.classList.remove('hidden');
      return;
    }
    if (next !== conf) {
      errEl.textContent = 'Le due nuove Master Password non coincidono.';
      errEl.classList.remove('hidden');
      return;
    }

    btn.disabled = true;
    btn.textContent = 'Ricifratura vault…';

    try {
      const hadFaceId = Boolean(getFaceIdSlot(state.envelope, getCurrentRpId()));
      const rotated = await changeMasterPassword(state.envelope, cur, next);
      state.envelope = rotated.envelope;
      state.dekKey = rotated.dekKey;
      state.vaultData = rotated.data;
      await saveEncryptedVault(state.envelope);
      state.backupStatus = await incrementPendingChanges(1);
      updateBackupIndicators();
      await renderFaceIdSettingsUI();

      $('mp-current').value = '';
      $('mp-new').value = '';
      $('mp-confirm').value = '';
      showToast(
        hadFaceId
          ? 'Master Password aggiornata — riattiva Face ID e fai un backup'
          : 'Master Password aggiornata — esporta un nuovo backup'
      );
    } catch (err) {
      errEl.textContent = err.message || 'Errore durante il cambio Master Password.';
      errEl.classList.remove('hidden');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Aggiorna Master Password';
    }
  });

  $('btn-wipe-vault').addEventListener('click', () => {
    openModal({
      title: 'Eliminare il vault locale?',
      buildBody: (body) => {
        const p = document.createElement('p');
        p.className = 'item-subtitle';
        p.textContent =
          'Tutti i dati salvati su questo dispositivo verranno cancellati definitivamente. Digita ELIMINA per confermare.';
        const input = document.createElement('input');
        input.id = 'modal-wipe-confirm';
        input.type = 'text';
        input.placeholder = 'Digita ELIMINA';
        input.autocorrect = 'off';
        input.spellcheck = false;
        body.append(p, input);
      },
      actions: [
        { label: 'Annulla', className: 'btn btn-secondary', onClick: closeModal },
        {
          label: 'Elimina definitivamente',
          className: 'btn btn-danger',
          onClick: async () => {
            if ($('modal-wipe-confirm').value.trim().toUpperCase() !== 'ELIMINA') {
              showToast('Digita ELIMINA per confermare');
              return;
            }
            await wipeLocalStorage();
            state.envelope = null;
            state.dekKey = null;
            state.vaultData = null;
            state.backupStatus = { lastBackupAt: null, pendingChangesCount: 0 };
            state.lockout = { failedAttempts: 0, lockedUntil: 0 };
            closeModal();
            showView('setup');
            showToast('Vault locale eliminato');
          },
        },
      ],
    });
  });

  // Chiusura modale cliccando sullo sfondo + blocco scroll & swipe-down + edge swipe-back
  setupModalTouchBehavior();
  setupEdgeSwipeBack();
  $('modal-backdrop').addEventListener('click', (e) => {
    if (e.target === $('modal-backdrop')) {
      closeModal();
    }
  });

  // Controllo manuale aggiornamenti
  $('btn-check-update').addEventListener('click', async () => {
    const btn = $('btn-check-update');
    if (!state.swRegistration) {
      showToast('Service Worker non attivo in questo contesto');
      return;
    }
    btn.disabled = true;
    btn.textContent = 'Controllo in corso…';
    try {
      await state.swRegistration.update();
      if (state.swRegistration.waiting) {
        showUpdateBanner(state.swRegistration.waiting);
        showToast('Nuova versione trovata!');
      } else if (state.swRegistration.installing) {
        showToast('Download nuova versione in corso…');
      } else {
        showToast(`Hai già l'ultima versione (${APP_VERSION})`);
      }
    } catch {
      showToast('Impossibile controllare ora (sei offline?)');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Controlla aggiornamenti';
    }
  });

  // Banner aggiornamento Service Worker
  $('btn-apply-update').addEventListener('click', () => {
    if (state.waitingWorker) {
      $('btn-apply-update').disabled = true;
      $('btn-apply-update').textContent = 'Aggiornamento…';
      state.waitingWorker.postMessage({ type: 'SKIP_WAITING' });
      // Fallback di sicurezza su Safari iOS nel caso controllerchange ritardi
      setTimeout(() => {
        if (!state.reloadingForUpdate) {
          state.reloadingForUpdate = true;
          window.location.reload();
        }
      }, 1800);
    } else {
      window.location.reload();
    }
  });

  $('btn-dismiss-update').addEventListener('click', () => {
    $('update-banner').classList.add('hidden');
  });
}

/* =========================================================
 * Registrazione Service Worker + Banner Aggiornamento + Avvio
 * ========================================================= */

function showUpdateBanner(worker) {
  state.waitingWorker = worker;
  $('btn-apply-update').disabled = false;
  $('btn-apply-update').textContent = 'Aggiorna';
  $('update-banner').classList.remove('hidden');
}

async function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (state.reloadingForUpdate) return;
    state.reloadingForUpdate = true;
    window.location.reload();
  });

  try {
    const reg = await navigator.serviceWorker.register('./sw.js', {
      scope: './',
      updateViaCache: 'none',
    });
    state.swRegistration = reg;

    if (reg.waiting && navigator.serviceWorker.controller) {
      showUpdateBanner(reg.waiting);
    }

    reg.addEventListener('updatefound', () => {
      const installing = reg.installing;
      if (!installing) return;
      installing.addEventListener('statechange', () => {
        if (installing.state === 'installed' && navigator.serviceWorker.controller) {
          showUpdateBanner(installing);
        }
      });
    });
  } catch {
    // Non bloccante in ambienti locali senza SW
  }
}

async function init() {
  document.querySelectorAll('.app-version').forEach((el) => {
    el.textContent = APP_VERSION;
  });

  bindEvents();
  setupSessionListeners();
  registerServiceWorker();

  try {
    const [envelope, settings, backupStatus, lockout] = await Promise.all([
      loadEncryptedVault(),
      loadSettings(),
      loadBackupStatus(),
      loadLockoutState(),
    ]);

    state.envelope = envelope;
    state.settings = settings;
    state.backupStatus = backupStatus;
    state.lockout = lockout;
    applyAppearancePreferences(state.settings);

    if (state.envelope) {
      showView('lock');
      updateFaceIdLockUI();
      updateLockoutUI();
    } else {
      showView('setup');
    }
  } catch {
    applyAppearancePreferences(DEFAULT_SETTINGS);
    showView('setup');
    showToast('Errore di accesso allo storage locale');
  }
}

init();
