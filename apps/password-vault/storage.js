/**
 * PW Vault — Modulo persistenza locale (IndexedDB).
 *
 * Salva su disco ESCLUSIVAMENTE:
 * 1) Store `vault`: il blocco cifrato (envelope). Zero dati personali in chiaro.
 * 2) Store `meta`: preferenze non sensibili (timer auto-lock, ritardo errori, stato promemoria backup).
 */

const DB_NAME = 'pw-vault-db';
const DB_VERSION = 1;
const STORE_VAULT = 'vault';
const STORE_META = 'meta';
const PRIMARY_VAULT_KEY = 'primary';

export const VALID_THEME_PALETTES = [
  'monochrome',
  'titanium-gold',
  'obsidian-emerald',
  'graphite-indigo',
];

export const VALID_THEME_MODES = ['auto', 'dark', 'light'];

export const VALID_APP_ICON_STYLES = [
  'auto',
  'monochrome',
  'titanium-gold',
  'obsidian-emerald',
  'graphite-indigo',
];

export const DEFAULT_SETTINGS = {
  backgroundLockSeconds: 30,
  inactivityLockMinutes: 2,
  failedAttemptsThreshold: 3,
  baseDelaySeconds: 5,
  backupReminderDays: 14,
  backupFilePrefix: 'pw-vault-backup',
  backupFolderNote: '',
  autoWipeEnabled: false,
  autoWipeMaxAttempts: 10,
  themePalette: 'monochrome',
  themeMode: 'auto',
  appIconStyle: 'auto',
  uiGlass: true,
  uiAnimations: true,
  uiTileStagger: true,
  uiSheetModals: true,
};

export const DEFAULT_BACKUP_STATUS = {
  lastBackupAt: null,
  pendingChangesCount: 0,
};

export const DEFAULT_LOCKOUT_STATE = {
  failedAttempts: 0,
  lockedUntil: 0,
};

let dbPromise = null;

function openDatabase() {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_VAULT)) {
        db.createObjectStore(STORE_VAULT);
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META);
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      dbPromise = null;
      reject(request.error || new Error('Impossibile aprire IndexedDB.'));
    };
  });

  return dbPromise;
}

async function idbGet(storeName, key) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const req = store.get(key);
    req.onsuccess = () => resolve(req.result ?? null);
    req.onerror = () => reject(req.error);
  });
}

async function idbPut(storeName, key, value) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const req = store.put(value, key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

async function idbClearAll() {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_VAULT, STORE_META], 'readwrite');
    tx.objectStore(STORE_VAULT).clear();
    tx.objectStore(STORE_META).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function clampInt(value, min, max, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.round(num)));
}

export function sanitizeFilePrefix(raw) {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return cleaned || DEFAULT_SETTINGS.backupFilePrefix;
}

export function buildBackupFileName(settings = DEFAULT_SETTINGS, date = new Date()) {
  const prefix = sanitizeFilePrefix(settings?.backupFilePrefix);
  const datePart = date.toISOString().slice(0, 10);
  return `${prefix}-${datePart}.vault.json`;
}

export function sanitizeSettings(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    backgroundLockSeconds: clampInt(
      src.backgroundLockSeconds,
      0,
      600,
      DEFAULT_SETTINGS.backgroundLockSeconds
    ),
    inactivityLockMinutes: clampInt(
      src.inactivityLockMinutes,
      1,
      60,
      DEFAULT_SETTINGS.inactivityLockMinutes
    ),
    failedAttemptsThreshold: clampInt(
      src.failedAttemptsThreshold,
      1,
      10,
      DEFAULT_SETTINGS.failedAttemptsThreshold
    ),
    baseDelaySeconds: clampInt(
      src.baseDelaySeconds,
      1,
      120,
      DEFAULT_SETTINGS.baseDelaySeconds
    ),
    backupReminderDays: clampInt(
      src.backupReminderDays,
      1,
      365,
      DEFAULT_SETTINGS.backupReminderDays
    ),
    backupFilePrefix: sanitizeFilePrefix(src.backupFilePrefix),
    backupFolderNote: String(src.backupFolderNote ?? '').trim().slice(0, 120),
    autoWipeEnabled: Boolean(src.autoWipeEnabled),
    autoWipeMaxAttempts: clampInt(
      src.autoWipeMaxAttempts,
      5,
      50,
      DEFAULT_SETTINGS.autoWipeMaxAttempts
    ),
    themePalette: VALID_THEME_PALETTES.includes(src.themePalette)
      ? src.themePalette
      : DEFAULT_SETTINGS.themePalette,
    themeMode: VALID_THEME_MODES.includes(src.themeMode)
      ? src.themeMode
      : DEFAULT_SETTINGS.themeMode,
    appIconStyle: VALID_APP_ICON_STYLES.includes(src.appIconStyle)
      ? src.appIconStyle
      : DEFAULT_SETTINGS.appIconStyle,
    uiGlass: src.uiGlass === undefined ? DEFAULT_SETTINGS.uiGlass : Boolean(src.uiGlass),
    uiAnimations:
      src.uiAnimations === undefined ? DEFAULT_SETTINGS.uiAnimations : Boolean(src.uiAnimations),
    uiTileStagger:
      src.uiTileStagger === undefined
        ? DEFAULT_SETTINGS.uiTileStagger
        : Boolean(src.uiTileStagger),
    uiSheetModals:
      src.uiSheetModals === undefined
        ? DEFAULT_SETTINGS.uiSheetModals
        : Boolean(src.uiSheetModals),
  };
}

/**
 * Restituisce true se l'auto-distruzione locale è attiva e la soglia di errori consecutivi è stata raggiunta.
 */
export function shouldAutoWipeVault(failedAttempts, settings = DEFAULT_SETTINGS) {
  const clean = sanitizeSettings(settings);
  if (!clean.autoWipeEnabled) return false;
  return failedAttempts >= clean.autoWipeMaxAttempts;
}

/**
 * Calcola il ritardo progressivo in secondi dopo un tentativo errato.
 * Scatta ogni `failedAttemptsThreshold` errori consecutivi (es. 3, 6, 9...)
 * raddoppiando il ritardo base, con un tetto massimo di 300 secondi (5 minuti).
 */
export function calculateLockoutDelaySeconds(failedAttempts, settings = DEFAULT_SETTINGS) {
  const clean = sanitizeSettings(settings);
  if (failedAttempts <= 0) return 0;
  if (failedAttempts % clean.failedAttemptsThreshold !== 0) return 0;

  const tier = Math.floor(failedAttempts / clean.failedAttemptsThreshold) - 1;
  const delay = clean.baseDelaySeconds * Math.pow(2, tier);
  return Math.min(300, delay);
}

/**
 * Determina se mostrare il promemoria di backup in base alle modifiche pendenti
 * o ai giorni trascorsi dall'ultimo backup manuale.
 */
export function evaluateBackupReminder(backupStatus, settings, entriesCount, nowMs = Date.now()) {
  const status = backupStatus || DEFAULT_BACKUP_STATUS;
  const cleanSettings = sanitizeSettings(settings);
  const pending = Number(status.pendingChangesCount) || 0;

  if (pending > 0) {
    return {
      needed: true,
      severity: 'warning',
      message:
        pending === 1
          ? 'Hai 1 modifica non ancora salvata in un backup esterno.'
          : `Hai ${pending} modifiche non ancora salvate in un backup esterno.`,
    };
  }

  if (entriesCount > 0 && !status.lastBackupAt) {
    return {
      needed: true,
      severity: 'warning',
      message: 'Non hai ancora scaricato nessun backup del tuo vault.',
    };
  }

  if (entriesCount > 0 && status.lastBackupAt) {
    const lastMs = Date.parse(status.lastBackupAt);
    if (Number.isFinite(lastMs)) {
      const daysElapsed = Math.floor((nowMs - lastMs) / (1000 * 60 * 60 * 24));
      if (daysElapsed >= cleanSettings.backupReminderDays) {
        return {
          needed: true,
          severity: 'info',
          message: `Ultimo backup eseguito ${daysElapsed} giorni fa. Consigliato un nuovo backup.`,
        };
      }
    }
  }

  return { needed: false, severity: 'ok', message: null };
}

export async function loadEncryptedVault() {
  return idbGet(STORE_VAULT, PRIMARY_VAULT_KEY);
}

export async function saveEncryptedVault(envelope) {
  await idbPut(STORE_VAULT, PRIMARY_VAULT_KEY, envelope);
}

export async function loadSettings() {
  const stored = await idbGet(STORE_META, 'settings');
  return sanitizeSettings(stored);
}

export async function saveSettings(partial) {
  const current = await loadSettings();
  const next = sanitizeSettings({ ...current, ...partial });
  await idbPut(STORE_META, 'settings', next);
  return next;
}

export async function loadBackupStatus() {
  const stored = await idbGet(STORE_META, 'backupStatus');
  if (!stored || typeof stored !== 'object') {
    return { ...DEFAULT_BACKUP_STATUS };
  }
  return {
    lastBackupAt: typeof stored.lastBackupAt === 'string' ? stored.lastBackupAt : null,
    pendingChangesCount: Number(stored.pendingChangesCount) || 0,
  };
}

export async function saveBackupStatus(status) {
  const next = {
    lastBackupAt: typeof status?.lastBackupAt === 'string' ? status.lastBackupAt : null,
    pendingChangesCount: Math.max(0, Number(status?.pendingChangesCount) || 0),
  };
  await idbPut(STORE_META, 'backupStatus', next);
  return next;
}

export async function incrementPendingChanges(by = 1) {
  const current = await loadBackupStatus();
  return saveBackupStatus({
    ...current,
    pendingChangesCount: current.pendingChangesCount + by,
  });
}

export async function markBackupExported() {
  return saveBackupStatus({
    lastBackupAt: new Date().toISOString(),
    pendingChangesCount: 0,
  });
}

export async function loadLockoutState() {
  const stored = await idbGet(STORE_META, 'lockout');
  if (!stored || typeof stored !== 'object') {
    return { ...DEFAULT_LOCKOUT_STATE };
  }
  return {
    failedAttempts: Math.max(0, Number(stored.failedAttempts) || 0),
    lockedUntil: Math.max(0, Number(stored.lockedUntil) || 0),
  };
}

export async function saveLockoutState(state) {
  const next = {
    failedAttempts: Math.max(0, Number(state?.failedAttempts) || 0),
    lockedUntil: Math.max(0, Number(state?.lockedUntil) || 0),
  };
  await idbPut(STORE_META, 'lockout', next);
  return next;
}

export async function resetLockoutState() {
  return saveLockoutState(DEFAULT_LOCKOUT_STATE);
}

export async function wipeLocalStorage() {
  await idbClearAll();
}

export async function requestPersistentStorage() {
  try {
    if (navigator.storage && typeof navigator.storage.persist === 'function') {
      return await navigator.storage.persist();
    }
  } catch {
    // Non critico: alcuni browser/contesti non supportano persist()
  }
  return false;
}
