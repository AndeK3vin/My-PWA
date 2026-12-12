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
} from './crypto.js';

import {
  isWebAuthnAvailable,
  isPlatformBiometricsAvailable,
  registerFaceIdPrf,
  authenticateFaceIdPrf,
} from './webauthn.js';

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

const APP_VERSION = 'v1.4.0';
const PROTECTED_CATEGORY = 'Altro';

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
  editorMode: 'new-entry', // 'new-entry' | 'edit-account' | 'add-account'
  editingEntryId: null,
  editingAccountId: null,
  searchQuery: '',
  activeFilter: 'ALL', // 'ALL' | 'FAVORITES' | 'DUPLICATES' | <nome categoria>

  hiddenAtMs: null,
  inactivityTimerId: null,
  lockoutIntervalId: null,
  toastTimerId: null,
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

function showView(name) {
  state.currentView = name;
  for (const [key, el] of Object.entries(views)) {
    el.classList.toggle('hidden', key !== name);
  }
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function showToast(message) {
  const el = $('toast');
  el.textContent = message;
  el.classList.remove('hidden');
  clearTimeout(state.toastTimerId);
  state.toastTimerId = setTimeout(() => {
    el.classList.add('hidden');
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

async function copyToClipboard(text, label = 'Testo') {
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
  state.editingAccountId = null;
  state.hiddenAtMs = null;

  clearTimeout(state.inactivityTimerId);
  state.inactivityTimerId = null;

  $('entries-list').replaceChildren();
  $('detail-fields').replaceChildren();
  $('custom-fields-list').replaceChildren();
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
        p.className = 'muted small-text';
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
      p.className = 'muted small-text';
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
    } else {
      state.vaultData.settings = { ...state.settings };
    }
    state.lockout = await resetLockoutState();
    $('unlock-password').value = '';
    $('unlock-password').type = 'password';

    resetInactivityTimer();
    renderMainView();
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

  const banner = $('backup-banner');
  if (reminder.needed) {
    $('backup-banner-msg').textContent = reminder.message;
    banner.classList.remove('hidden');
  } else {
    banner.classList.add('hidden');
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
 * Rendering vista principale (Lista, Trova, Categorie, Duplicati)
 * ========================================================= */

function getDuplicateMap() {
  if (!state.vaultData) return new Map();
  return findDuplicatePasswords(state.vaultData.entries);
}

function renderMainView() {
  if (!isUnlocked()) return;
  updateBackupIndicators();
  renderCategoryChips();
  renderEntriesList();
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
  return entry.accounts.map((a, idx) => getAccountDisplayLabel(a, idx)).join(' · ');
}

function renderCategoryChips() {
  const container = $('category-chips');
  container.replaceChildren();

  const entries = state.vaultData.entries;
  const duplicatesMap = getDuplicateMap();
  const duplicateEntryIds = new Set();
  for (const list of duplicatesMap.values()) {
    for (const item of list) duplicateEntryIds.add(item.entryId);
  }

  const favCount = entries.filter((e) => e.favorite).length;

  const chips = [
    { key: 'ALL', label: `Tutte (${entries.length})` },
    { key: 'FAVORITES', label: `★ Preferiti (${favCount})` },
  ];

  if (duplicateEntryIds.size > 0) {
    chips.push({
      key: 'DUPLICATES',
      label: `⚠ Duplicate (${duplicateEntryIds.size})`,
      warning: true,
    });
  } else if (state.activeFilter === 'DUPLICATES') {
    state.activeFilter = 'ALL';
  }

  for (const cat of state.vaultData.categories) {
    const count = entries.filter((e) => e.category === cat).length;
    chips.push({ key: cat, label: `${cat} (${count})` });
  }

  for (const item of chips) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'chip';
    if (item.warning) btn.classList.add('chip-warning');
    if (state.activeFilter === item.key) btn.classList.add('active');
    btn.textContent = item.label;
    btn.addEventListener('click', () => {
      state.activeFilter = item.key;
      renderCategoryChips();
      renderEntriesList();
    });
    container.appendChild(btn);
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

  return entry.accounts.some((acc) => accountMatchesSearch(acc, q));
}

function renderEntriesList() {
  const listEl = $('entries-list');
  const emptyEl = $('empty-state');
  const summaryEl = $('list-summary');
  listEl.replaceChildren();

  const duplicatesMap = getDuplicateMap();
  const query = state.searchQuery.trim();

  let filtered = state.vaultData.entries.filter((entry) => {
    if (state.activeFilter === 'FAVORITES' && !entry.favorite) return false;
    if (state.activeFilter === 'DUPLICATES') {
      if (!entry.accounts.some((a) => a.password && duplicatesMap.has(a.password))) return false;
    } else if (state.activeFilter !== 'ALL' && state.activeFilter !== 'FAVORITES') {
      if (entry.category !== state.activeFilter) return false;
    }
    return entryMatchesSearch(entry, query);
  });

  filtered.sort((a, b) => {
    if (a.favorite !== b.favorite) return a.favorite ? -1 : 1;
    return a.title.localeCompare(b.title, 'it', { sensitivity: 'base' });
  });

  const total = state.vaultData.entries.length;
  summaryEl.textContent =
    filtered.length === total
      ? `${total} ${total === 1 ? 'voce salvata' : 'voci salvate'}`
      : `${filtered.length} di ${total} voci visualizzate`;

  if (filtered.length === 0) {
    emptyEl.classList.remove('hidden');
    if (total === 0) {
      $('empty-state-title').textContent = 'Nessuna password salvata';
      $('empty-state-desc').textContent = 'Tocca "+ Nuova" in alto per aggiungere la tua prima voce.';
    } else {
      $('empty-state-title').textContent = 'Nessun risultato trovato';
      $('empty-state-desc').textContent = query
        ? `Nessuna voce corrisponde a "${query}".`
        : 'Nessuna voce in questa categoria.';
    }
    return;
  }

  emptyEl.classList.add('hidden');

  for (const entry of filtered) {
    const isDuplicate = entry.accounts.some((a) => a.password && duplicatesMap.has(a.password));
    const qLower = query.toLowerCase();

    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'entry-card';
    card.addEventListener('click', () => {
      let preferredAccId = null;
      if (qLower) {
        const matched = entry.accounts.find((acc) => accountMatchesSearch(acc, qLower));
        if (matched) preferredAccId = matched.id;
      }
      openDetailView(entry.id, preferredAccId);
    });

    const avatar = document.createElement('div');
    avatar.className = 'entry-avatar';
    avatar.textContent = (entry.title[0] || '?').toUpperCase();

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

    const meta = document.createElement('div');
    meta.className = 'entry-meta';

    const catTag = document.createElement('span');
    catTag.className = 'tag';
    catTag.textContent = entry.category;
    meta.appendChild(catTag);

    if (entry.accounts.length > 1) {
      const accTag = document.createElement('span');
      accTag.className = 'tag tag-accent';
      accTag.textContent = `${entry.accounts.length} account`;
      meta.appendChild(accTag);
    }

    if (isDuplicate) {
      const dupTag = document.createElement('span');
      dupTag.className = 'tag tag-warning';
      dupTag.textContent = '⚠ Password duplicata';
      meta.appendChild(dupTag);
    }

    body.appendChild(meta);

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
      copyBtn.addEventListener('click', () => copyToClipboard(value, label));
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

  // Barra multi-account (pillole switch rapido + aggiungi account)
  const accountsBar = $('detail-accounts-bar');
  accountsBar.replaceChildren();
  if (entry.accounts.length > 1) {
    entry.accounts.forEach((acc, idx) => {
      const pill = document.createElement('button');
      pill.type = 'button';
      pill.className = 'account-pill';
      if (acc.id === account.id) pill.classList.add('active');
      pill.textContent = getAccountDisplayLabel(acc, idx);
      pill.addEventListener('click', () => openDetailView(entry.id, acc.id));
      accountsBar.appendChild(pill);
    });
  }

  const addAccBtn = document.createElement('button');
  addAccBtn.type = 'button';
  addAccBtn.className = 'account-pill-add';
  addAccBtn.textContent =
    entry.accounts.length > 1 ? '+ Account' : '+ Aggiungi altro account a questo servizio';
  addAccBtn.addEventListener('click', () => openEditorView('add-account', entry.id));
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

  const fieldsContainer = $('detail-fields');
  fieldsContainer.replaceChildren();

  if (account.label) {
    fieldsContainer.appendChild(
      createDetailRow({ label: 'Titolo / Etichetta account', value: account.label })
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
 * Editor (Aggiungi / Modifica voce + Multi-account + Email rapide)
 * ========================================================= */

function renderQuickEmailChips() {
  const bar = $('quick-emails-bar');
  bar.replaceChildren();
  const emails = state.vaultData?.quickEmails || [];
  if (emails.length === 0) {
    bar.classList.add('hidden');
    return;
  }

  const currentLower = $('entry-email').value.trim().toLowerCase();
  bar.classList.remove('hidden');

  for (const email of emails) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'quick-email-chip';
    if (currentLower && email.toLowerCase() === currentLower) {
      chip.classList.add('active');
    }
    chip.textContent = email;
    chip.addEventListener('click', () => {
      $('entry-email').value = email;
      renderQuickEmailChips();
      updateSaveQuickEmailButton();
    });
    bar.appendChild(chip);
  }
}

function updateSaveQuickEmailButton() {
  const btn = $('btn-save-quick-email');
  const val = $('entry-email').value.trim();
  const emails = state.vaultData?.quickEmails || [];
  const alreadySaved = emails.some((e) => e.toLowerCase() === val.toLowerCase());
  const canOffer = val.includes('@') && val.length >= 5 && !alreadySaved;
  btn.classList.toggle('hidden', !canOffer);
}

function populateCategorySelect(selectedCategory) {
  const select = $('entry-category');
  select.replaceChildren();
  for (const cat of state.vaultData.categories) {
    const opt = document.createElement('option');
    opt.value = cat;
    opt.textContent = cat;
    select.appendChild(opt);
  }
  if (selectedCategory && state.vaultData.categories.includes(selectedCategory)) {
    select.value = selectedCategory;
  }
}

function addCustomFieldRow(field = { id: generateId(), label: '', value: '', secret: false }) {
  const container = $('custom-fields-list');
  const card = document.createElement('div');
  card.className = 'custom-field-card';
  card.dataset.fieldId = field.id || generateId();

  const topRow = document.createElement('div');
  topRow.className = 'custom-field-top';

  const labelInput = document.createElement('input');
  labelInput.type = 'text';
  labelInput.className = 'cf-label';
  labelInput.placeholder = 'Nome campo (es. PIN, Codice cliente)';
  labelInput.value = field.label || '';

  const removeBtn = document.createElement('button');
  removeBtn.type = 'button';
  removeBtn.className = 'btn-icon';
  removeBtn.textContent = '✕';
  removeBtn.setAttribute('aria-label', 'Rimuovi campo');
  removeBtn.addEventListener('click', () => card.remove());

  topRow.append(labelInput, removeBtn);

  const valueInput = document.createElement('input');
  valueInput.type = 'text';
  valueInput.className = 'cf-value';
  valueInput.placeholder = 'Valore';
  valueInput.autocorrect = 'off';
  valueInput.autocapitalize = 'off';
  valueInput.spellcheck = false;
  valueInput.value = field.value || '';

  const secretLabel = document.createElement('label');
  secretLabel.className = 'checkbox-row';
  const secretCheckbox = document.createElement('input');
  secretCheckbox.type = 'checkbox';
  secretCheckbox.className = 'cf-secret';
  secretCheckbox.checked = Boolean(field.secret);
  const secretText = document.createElement('span');
  secretText.textContent = 'Nascondi come campo segreto';
  secretLabel.append(secretCheckbox, secretText);

  card.append(topRow, valueInput, secretLabel);
  container.appendChild(card);
}

function openEditorView(mode = 'new-entry', entryId = null, accountId = null) {
  state.editorMode = mode;
  state.editingEntryId = entryId;
  state.editingAccountId = accountId;

  $('editor-error').classList.add('hidden');
  $('quick-cat-row').classList.add('hidden');
  $('quick-cat-input').value = '';
  $('custom-fields-list').replaceChildren();
  $('entry-password').type = 'password';

  const serviceFields = $('editor-service-fields');
  const serviceBanner = $('editor-service-banner');
  const titleInput = $('entry-title');

  if (mode === 'add-account') {
    const entry = state.vaultData.entries.find((e) => e.id === entryId);
    if (!entry) return;
    $('editor-heading').textContent = 'Nuovo account';
    serviceFields.classList.add('hidden');
    titleInput.required = false;
    serviceBanner.textContent = `Aggiungi un altro account a "${entry.title}" (${entry.category})`;
    serviceBanner.classList.remove('hidden');

    $('entry-account-label').value = '';
    $('entry-email').value = '';
    $('entry-username').value = '';
    $('entry-password').value = '';
    $('entry-notes').value = '';
  } else if (mode === 'edit-account') {
    const entry = state.vaultData.entries.find((e) => e.id === entryId);
    if (!entry) return;
    const account =
      entry.accounts.find((a) => a.id === accountId) || entry.accounts[0];
    if (!account) return;
    state.editingAccountId = account.id;

    $('editor-heading').textContent =
      entry.accounts.length > 1 ? 'Modifica account' : 'Modifica voce';
    serviceFields.classList.remove('hidden');
    serviceBanner.classList.add('hidden');
    titleInput.required = true;

    titleInput.value = entry.title;
    populateCategorySelect(entry.category);
    $('entry-favorite').checked = entry.favorite;
    $('entry-url').value = entry.url;

    $('entry-account-label').value = account.label;
    $('entry-email').value = account.email;
    $('entry-username').value = account.username;
    $('entry-password').value = account.password;
    $('entry-notes').value = account.notes;
    for (const cf of account.customFields) {
      addCustomFieldRow(cf);
    }
  } else {
    $('editor-heading').textContent = 'Nuova voce';
    serviceFields.classList.remove('hidden');
    serviceBanner.classList.add('hidden');
    titleInput.required = true;

    titleInput.value = '';
    const defaultCat =
      state.activeFilter !== 'ALL' &&
      state.activeFilter !== 'FAVORITES' &&
      state.activeFilter !== 'DUPLICATES' &&
      state.vaultData.categories.includes(state.activeFilter)
        ? state.activeFilter
        : state.vaultData.categories[0] || PROTECTED_CATEGORY;
    populateCategorySelect(defaultCat);
    $('entry-favorite').checked = false;
    $('entry-url').value = '';

    $('entry-account-label').value = '';
    $('entry-email').value = '';
    $('entry-username').value = '';
    $('entry-password').value = '';
    $('entry-notes').value = '';
  }

  renderQuickEmailChips();
  updateSaveQuickEmailButton();
  showView('editor');
}

async function saveEditorEntry() {
  const mode = state.editorMode;
  const title = $('entry-title').value.trim();
  const accountLabel = $('entry-account-label').value.trim();
  const email = $('entry-email').value.trim();
  const username = $('entry-username').value.trim();
  const password = $('entry-password').value;
  const notes = $('entry-notes').value;

  const errorEl = $('editor-error');
  errorEl.classList.add('hidden');

  if (mode !== 'add-account' && !title) {
    errorEl.textContent = 'Il campo Titolo / Servizio è obbligatorio.';
    errorEl.classList.remove('hidden');
    return;
  }

  const customFields = [];
  for (const card of $('custom-fields-list').querySelectorAll('.custom-field-card')) {
    const label = card.querySelector('.cf-label').value.trim();
    const value = card.querySelector('.cf-value').value;
    const secret = card.querySelector('.cf-secret').checked;
    if (label || value) {
      customFields.push({
        id: card.dataset.fieldId || generateId(),
        label: label || 'Campo extra',
        value,
        secret,
      });
    }
  }

  if (
    mode === 'add-account' &&
    !accountLabel &&
    !email &&
    !username &&
    !password &&
    !notes.trim() &&
    customFields.length === 0
  ) {
    errorEl.textContent = 'Compila almeno un campo per aggiungere il nuovo account.';
    errorEl.classList.remove('hidden');
    return;
  }

  const now = new Date().toISOString();
  let targetEntryId = state.editingEntryId;
  let targetAccountId = state.editingAccountId;

  if (mode === 'add-account') {
    const entry = state.vaultData.entries.find((e) => e.id === state.editingEntryId);
    if (!entry) return;
    const newAcc = normalizeAccount({
      id: generateId(),
      label: accountLabel,
      email,
      username,
      password,
      notes,
      customFields,
      createdAt: now,
      updatedAt: now,
    });
    entry.accounts.push(newAcc);
    entry.updatedAt = now;
    targetEntryId = entry.id;
    targetAccountId = newAcc.id;
  } else if (mode === 'edit-account') {
    const idx = state.vaultData.entries.findIndex((e) => e.id === state.editingEntryId);
    if (idx === -1) return;
    const existing = state.vaultData.entries[idx];
    const accIdx = existing.accounts.findIndex((a) => a.id === state.editingAccountId);
    const oldAcc = accIdx !== -1 ? existing.accounts[accIdx] : existing.accounts[0];
    const updatedAcc = normalizeAccount({
      ...oldAcc,
      label: accountLabel,
      email,
      username,
      password,
      notes,
      customFields,
      updatedAt: now,
    });
    const nextAccounts = [...existing.accounts];
    if (accIdx !== -1) {
      nextAccounts[accIdx] = updatedAcc;
    } else {
      nextAccounts.push(updatedAcc);
    }

    state.vaultData.entries[idx] = normalizeEntry({
      ...existing,
      title,
      category: $('entry-category').value,
      favorite: $('entry-favorite').checked,
      url: $('entry-url').value.trim(),
      accounts: nextAccounts,
      updatedAt: now,
    });
    targetEntryId = existing.id;
    targetAccountId = updatedAcc.id;
  } else {
    const newAcc = normalizeAccount({
      id: generateId(),
      label: accountLabel,
      email,
      username,
      password,
      notes,
      customFields,
      createdAt: now,
      updatedAt: now,
    });
    const newEntry = normalizeEntry({
      id: generateId(),
      title,
      category: $('entry-category').value,
      favorite: $('entry-favorite').checked,
      url: $('entry-url').value.trim(),
      accounts: [newAcc],
      createdAt: now,
      updatedAt: now,
    });
    state.vaultData.entries.push(newEntry);
    targetEntryId = newEntry.id;
    targetAccountId = newAcc.id;
  }

  state.selectedEntryId = targetEntryId;
  state.selectedAccountId = targetAccountId;

  await persistVaultChanges(true);
  showToast(
    mode === 'edit-account'
      ? 'Modifiche salvate'
      : mode === 'add-account'
        ? 'Nuovo account aggiunto'
        : 'Nuova voce salvata'
  );
  renderMainView();
  openDetailView(targetEntryId, targetAccountId);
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

  for (const cat of state.vaultData.categories) {
    const pill = document.createElement('span');
    pill.className = 'cat-pill';

    const label = document.createElement('span');
    label.textContent = cat;
    pill.appendChild(label);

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
      p.className = 'muted small-text';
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
          for (const entry of state.vaultData.entries) {
            if (entry.category === categoryName) {
              entry.category = PROTECTED_CATEGORY;
              entry.updatedAt = new Date().toISOString();
            }
          }
          if (state.activeFilter === categoryName) {
            state.activeFilter = 'ALL';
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
      desc.className = 'muted small-text';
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
        sMerge.className = 'muted small-text';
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
        sReplace.className = 'muted small-text';
        sReplace.textContent = 'Sovrascrive completamente tutte le voci attualmente presenti su questo dispositivo.';
        tReplace.append(bReplace, sReplace);
        optReplace.append(rReplace, tReplace);

        group.append(optMerge, optReplace);
        body.appendChild(group);

        const settingsOpt = document.createElement('label');
        settingsOpt.className = 'checkbox-row';
        const settingsCheck = document.createElement('input');
        settingsCheck.id = 'modal-import-settings';
        settingsCheck.type = 'checkbox';
        settingsCheck.checked = true;
        const settingsTxt = document.createElement('span');
        settingsTxt.textContent = 'Applica anche le impostazioni del backup (timer, errori, promemoria)';
        settingsOpt.append(settingsCheck, settingsTxt);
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
              }
              state.vaultData.settings = { ...state.settings };
              await saveEncryptedVault(state.envelope);
              state.backupStatus = await markBackupExported();
              await resetLockoutState();
              closeModal();
              resetInactivityTimer();
              renderMainView();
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
                }
                await persistVaultChanges(false);
                state.backupStatus = await markBackupExported();
                updateBackupIndicators();
                resetInactivityTimer();
                closeModal();
                renderMainView();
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
                  resetInactivityTimer();
                }
                await persistVaultChanges(true);
                closeModal();
                renderMainView();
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
 * Modale generica
 * ========================================================= */

function openModal({ title, buildBody, actions }) {
  $('modal-title').textContent = title;
  const body = $('modal-body');
  const actionsEl = $('modal-actions');
  body.replaceChildren();
  actionsEl.replaceChildren();

  buildBody(body);

  for (const act of actions) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = act.className || 'btn btn-secondary';
    btn.textContent = act.label;
    btn.addEventListener('click', () => act.onClick(btn));
    actionsEl.appendChild(btn);
  }

  $('modal-backdrop').classList.remove('hidden');
}

function closeModal() {
  $('modal-backdrop').classList.add('hidden');
  $('modal-body').replaceChildren();
  $('modal-actions').replaceChildren();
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
      renderMainView();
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
      } else {
        // Migrazione non distruttiva da v1.0.0: mantiene le impostazioni locali correnti
        state.vaultData.settings = { ...state.settings };
      }
      state.lockout = await resetLockoutState();
      $('unlock-password').value = '';
      $('unlock-password').type = 'password';

      resetInactivityTimer();
      renderMainView();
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
              p.className = 'muted small-text';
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
  $('btn-add-entry').addEventListener('click', () => openEditorView('new-entry'));
  $('btn-open-settings').addEventListener('click', openSettingsView);
  $('btn-lock-now').addEventListener('click', () => lockVault('Vault bloccato'));
  $('banner-export-btn').addEventListener('click', exportBackupFile);

  // Barra Trova
  const searchInput = $('search-input');
  const searchClear = $('search-clear');
  searchInput.addEventListener('input', () => {
    state.searchQuery = searchInput.value;
    searchClear.classList.toggle('hidden', state.searchQuery.length === 0);
    renderEntriesList();
  });
  searchClear.addEventListener('click', () => {
    searchInput.value = '';
    state.searchQuery = '';
    searchClear.classList.add('hidden');
    renderEntriesList();
    searchInput.focus();
  });

  // Vista Dettaglio
  $('detail-back').addEventListener('click', () => {
    renderMainView();
    showView('main');
  });

  $('detail-edit-btn').addEventListener('click', () => {
    if (state.selectedEntryId) {
      openEditorView('edit-account', state.selectedEntryId, state.selectedAccountId);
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
          p.className = 'muted small-text';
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
        p.className = 'muted small-text';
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
        p.className = 'muted small-text';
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
  $('editor-cancel').addEventListener('click', () => {
    if (state.editingEntryId) {
      openDetailView(state.editingEntryId, state.editingAccountId || state.selectedAccountId);
    } else {
      renderMainView();
      showView('main');
    }
  });

  $('entry-email').addEventListener('input', () => {
    renderQuickEmailChips();
    updateSaveQuickEmailButton();
  });

  $('btn-save-quick-email').addEventListener('click', async () => {
    const email = $('entry-email').value.trim();
    if (!email || !email.includes('@')) return;
    if (!state.vaultData.quickEmails.some((e) => e.toLowerCase() === email.toLowerCase())) {
      state.vaultData.quickEmails.push(email);
      await persistVaultChanges(true);
      renderQuickEmailChips();
      updateSaveQuickEmailButton();
      showToast('Email salvata tra le rapide');
    }
  });

  $('editor-save-top').addEventListener('click', () => {
    $('editor-form').requestSubmit();
  });

  $('editor-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    await saveEditorEntry();
  });

  $('btn-add-custom-field').addEventListener('click', () => addCustomFieldRow());

  $('btn-quick-add-cat').addEventListener('click', () => {
    const row = $('quick-cat-row');
    row.classList.toggle('hidden');
    if (!row.classList.contains('hidden')) {
      $('quick-cat-input').focus();
    }
  });

  $('quick-cat-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      $('quick-cat-confirm').click();
    }
  });

  $('quick-cat-confirm').addEventListener('click', async () => {
    const name = $('quick-cat-input').value.trim();
    if (!name) return;
    if (!state.vaultData.categories.includes(name)) {
      state.vaultData.categories.push(name);
      await persistVaultChanges(true);
    }
    populateCategorySelect(name);
    $('quick-cat-input').value = '';
    $('quick-cat-row').classList.add('hidden');
    showToast(`Categoria "${name}" aggiunta`);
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

  $('settings-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    state.settings = await saveSettings({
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

  $('btn-add-category').addEventListener('click', async () => {
    const input = $('new-category-input');
    const name = input.value.trim();
    if (!name) return;
    if (state.vaultData.categories.includes(name)) {
      showToast('Categoria già esistente');
      return;
    }
    state.vaultData.categories.push(name);
    await persistVaultChanges(true);
    input.value = '';
    renderSettingsCategories();
    showToast(`Categoria "${name}" aggiunta`);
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
        p.className = 'muted small-text';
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
        p.className = 'muted small-text';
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

  // Chiusura modale cliccando sullo sfondo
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

    if (state.envelope) {
      showView('lock');
      updateFaceIdLockUI();
      updateLockoutUI();
    } else {
      showView('setup');
    }
  } catch {
    showView('setup');
    showToast('Errore di accesso allo storage locale');
  }
}

init();
