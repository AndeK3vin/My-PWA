/**
 * PW Vault — Modulo crittografico puro (Web Crypto API, zero dipendenze esterne).
 *
 * Architettura:
 * - KDF: PBKDF2-HMAC-SHA256 (600.000 iterazioni di default, salt casuale 16 byte) -> KEK (AES-256-GCM)
 * - Key wrapping: la KEK cifra una DEK casuale a 256 bit (AES-256-GCM + AAD) dentro `keySlots`
 *   (struttura predisposta per aggiungere in futuro un secondo slot, es. Face ID / WebAuthn PRF).
 * - Payload: i dati del vault (JSON) sono cifrati con la DEK (AES-256-GCM + AAD + IV casuale 12 byte
 *   rigenerato a ogni salvataggio).
 * - Sessione: la DEK restituita in RAM ha `extractable: false`.
 */

export const VAULT_APP_ID = 'pw-vault';
export const VAULT_FORMAT_VERSION = 1;
export const VAULT_SCHEMA_VERSION = 4;
export const DEFAULT_PBKDF2_ITERATIONS = 600000;
export const MIN_PBKDF2_ITERATIONS = 100000;
export const PASSWORD_SLOT_TYPE = 'pbkdf2-aes-gcm';
export const PRF_SLOT_TYPE = 'webauthn-prf-aes-gcm';

export const DEFAULT_CATEGORIES = [
  'Importanti',
  'Mail',
  'Gaming',
  'Finanza',
  'Varie',
];

const LEGACY_CATEGORY_MAP = {
  Email: 'Mail',
  Banche: 'Finanza',
  Altro: 'Varie',
};
const LEGACY_UNUSED_DEFAULTS = new Set(['Lavoro', 'Social', 'Acquisti', 'Dispositivi & Wi-Fi']);

const SALT_BYTE_LENGTH = 16;
const IV_BYTE_LENGTH = 12;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

const AAD_DEK_WRAP = textEncoder.encode(`${VAULT_APP_ID}:v${VAULT_FORMAT_VERSION}:dek`);
const AAD_DEK_WRAP_PRF = textEncoder.encode(`${VAULT_APP_ID}:v${VAULT_FORMAT_VERSION}:dek:webauthn-prf`);
const HKDF_INFO_PRF = textEncoder.encode(`${VAULT_APP_ID}:v${VAULT_FORMAT_VERSION}:hkdf:webauthn-prf`);
const AAD_PAYLOAD = textEncoder.encode(`${VAULT_APP_ID}:v${VAULT_FORMAT_VERSION}:payload`);

export class VaultCryptoError extends Error {
  /**
   * @param {string} message
   * @param {'INVALID_PASSWORD' | 'INVALID_FORMAT' | 'UNSUPPORTED_VERSION' | 'CORRUPTED_DATA'} code
   */
  constructor(message, code) {
    super(message);
    this.name = 'VaultCryptoError';
    this.code = code;
  }
}

function getCrypto() {
  if (!globalThis.crypto || !globalThis.crypto.subtle) {
    throw new Error('Web Crypto API non disponibile (richiede contesto sicuro HTTPS o localhost).');
  }
  return globalThis.crypto;
}

export function generateId() {
  const cryptoApi = getCrypto();
  if (typeof cryptoApi.randomUUID === 'function') {
    return cryptoApi.randomUUID();
  }
  const bytes = cryptoApi.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function bytesToBase64(bytes) {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode.apply(null, chunk);
  }
  return btoa(binary);
}

export function base64ToBytes(base64) {
  if (typeof base64 !== 'string' || base64.length === 0) {
    throw new VaultCryptoError('Dati Base64 mancanti o non validi.', 'INVALID_FORMAT');
  }
  try {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    throw new VaultCryptoError('Codifica Base64 non valida.', 'INVALID_FORMAT');
  }
}

function randomBytes(length) {
  return getCrypto().getRandomValues(new Uint8Array(length));
}

async function deriveKekFromPassword(masterPassword, saltBytes, iterations) {
  const cryptoApi = getCrypto();
  const passwordBytes = textEncoder.encode(masterPassword);
  const baseKey = await cryptoApi.subtle.importKey(
    'raw',
    passwordBytes,
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );

  // Azzeriamo best-effort il buffer temporaneo dei byte della password
  passwordBytes.fill(0);

  return cryptoApi.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: saltBytes,
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['wrapKey', 'unwrapKey']
  );
}

async function deriveKekFromPrfSecret(prfSecretBytes, hkdfSaltBytes) {
  const cryptoApi = getCrypto();
  const secretCopy = new Uint8Array(prfSecretBytes);
  const ikm = await cryptoApi.subtle.importKey('raw', secretCopy, { name: 'HKDF' }, false, [
    'deriveKey',
  ]);
  secretCopy.fill(0);

  return cryptoApi.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: hkdfSaltBytes,
      info: HKDF_INFO_PRF,
    },
    ikm,
    { name: 'AES-GCM', length: 256 },
    false,
    ['wrapKey', 'unwrapKey']
  );
}

export function createEmptyVaultData(settings = null) {
  return {
    schemaVersion: VAULT_SCHEMA_VERSION,
    categories: [...DEFAULT_CATEGORIES],
    categoryMeta: {},
    quickEmails: [],
    entries: [],
    settings: settings && typeof settings === 'object' ? { ...settings } : null,
  };
}

export function normalizeCategoryMeta(rawMeta) {
  if (!rawMeta || typeof rawMeta !== 'object') return {};
  const result = {};
  for (const [rawName, rawVal] of Object.entries(rawMeta)) {
    const name = String(rawName ?? '').trim();
    if (!name || !rawVal || typeof rawVal !== 'object') continue;

    let iconType = null;
    let iconValue = null;
    if (rawVal.iconType === 'svg') {
      const candidate = String(rawVal.iconValue ?? '').trim();
      if (/^[a-z0-9-]{1,32}$/.test(candidate)) {
        iconType = 'svg';
        iconValue = candidate;
      }
    } else if (rawVal.iconType === 'emoji') {
      const candidate = String(rawVal.iconValue ?? '').trim();
      if (candidate && candidate.length <= 16) {
        iconType = 'emoji';
        iconValue = candidate;
      }
    }

    const rawColor = typeof rawVal.color === 'string' ? rawVal.color.trim() : '';
    const color = /^#[0-9a-fA-F]{6}$/.test(rawColor) ? rawColor.toLowerCase() : null;

    if ((iconType && iconValue) || color) {
      result[name] = { iconType, iconValue, color };
    }
  }
  return result;
}

const PREDEFINED_CATEGORY_SET = new Set(DEFAULT_CATEGORIES);

/**
 * Ordina le categorie (predefinite prima, personalizzate sotto) e calcola
 * quale riquadro (es. `Varie`) debba espandersi a tutta larghezza nella griglia a 2 colonne.
 */
export function computeDashboardCategoryLayout(categories) {
  const unique = [];
  const seen = new Set();
  if (Array.isArray(categories)) {
    for (const raw of categories) {
      const clean = String(raw ?? '').trim();
      if (clean && !seen.has(clean)) {
        seen.add(clean);
        unique.push(clean);
      }
    }
  }

  const predefined = DEFAULT_CATEGORIES.filter((cat) => seen.has(cat));
  const custom = unique.filter((cat) => !PREDEFINED_CATEGORY_SET.has(cat));
  const ordered = [...predefined, ...custom];

  const b = predefined.length;
  const c = custom.length;
  let spanFullIndex = -1;
  if (b > 0 && b % 2 === 1) {
    spanFullIndex = c % 2 === 0 ? b - 1 : -1;
  } else if (c % 2 === 1) {
    spanFullIndex = ordered.length - 1;
  }

  return ordered.map((name, index) => ({
    name,
    isPredefined: PREDEFINED_CATEGORY_SET.has(name),
    spanFull: index === spanFullIndex,
  }));
}

export function normalizeQuickEmails(rawList) {
  if (!Array.isArray(rawList)) return [];
  const seen = new Set();
  const result = [];
  for (const item of rawList) {
    const clean = String(item ?? '').trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(clean);
    }
  }
  return result;
}

function normalizeCustomFieldsList(rawList) {
  if (!Array.isArray(rawList)) return [];
  return rawList
    .filter((f) => f && typeof f === 'object')
    .map((f) => ({
      id: typeof f.id === 'string' && f.id.trim() ? f.id : generateId(),
      label: String(f.label ?? '').trim(),
      value: String(f.value ?? ''),
      secret: Boolean(f.secret),
    }))
    .filter((f) => f.label.length > 0 || f.value.length > 0);
}

export function normalizeAccount(raw, fallbackId = null) {
  const now = new Date().toISOString();
  const customFields = normalizeCustomFieldsList(raw?.customFields);

  return {
    id: typeof raw?.id === 'string' && raw.id.trim() ? raw.id : fallbackId || generateId(),
    label: String(raw?.label ?? '').trim(),
    email: String(raw?.email ?? '').trim(),
    username: String(raw?.username ?? ''),
    password: String(raw?.password ?? ''),
    notes: String(raw?.notes ?? ''),
    customFields,
    createdAt: typeof raw?.createdAt === 'string' && raw.createdAt ? raw.createdAt : now,
    updatedAt: typeof raw?.updatedAt === 'string' && raw.updatedAt ? raw.updatedAt : now,
  };
}

export function normalizeIcon(rawIcon) {
  if (!rawIcon || typeof rawIcon !== 'object') return null;

  if (rawIcon.type === 'preset') {
    const key = String(rawIcon.key ?? '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '')
      .slice(0, 40);
    return key ? { type: 'preset', key } : null;
  }

  if (rawIcon.type === 'custom') {
    const dataUrl = typeof rawIcon.dataUrl === 'string' ? rawIcon.dataUrl : '';
    const isAllowedMime =
      dataUrl.startsWith('data:image/png;base64,') ||
      dataUrl.startsWith('data:image/webp;base64,') ||
      dataUrl.startsWith('data:image/jpeg;base64,');
    if (isAllowedMime && dataUrl.length <= 80000) {
      if (rawIcon.fit === 'cover' || rawIcon.fit === 'contain') {
        return { type: 'custom', dataUrl, fit: rawIcon.fit };
      }
      return { type: 'custom', dataUrl };
    }
    return null;
  }

  return null;
}

export function normalizeEntry(raw) {
  const now = new Date().toISOString();
  const id = typeof raw?.id === 'string' && raw.id.trim() ? raw.id : generateId();
  const createdAt = typeof raw?.createdAt === 'string' && raw.createdAt ? raw.createdAt : now;
  const updatedAt = typeof raw?.updatedAt === 'string' && raw.updatedAt ? raw.updatedAt : now;

  let accounts;
  if (Array.isArray(raw?.accounts) && raw.accounts.length > 0) {
    accounts = raw.accounts.map((acc, idx) => normalizeAccount(acc, `${id}-acc-${idx + 1}`));
  } else {
    // Migrazione automatica e retrocompatibile da schema v1/v2 (voce piatta -> multi-account)
    let migratedEmail = String(raw?.email ?? '').trim();
    let migratedUsername = String(raw?.username ?? '');
    if (raw?.email === undefined && typeof raw?.username === 'string' && raw.username.trim().includes('@')) {
      migratedEmail = raw.username.trim();
      migratedUsername = '';
    }
    accounts = [
      normalizeAccount(
        {
          id: `${id}-acc-1`,
          label: '',
          email: migratedEmail,
          username: migratedUsername,
          password: raw?.password ?? '',
          notes: raw?.notes ?? '',
          customFields: raw?.customFields,
          createdAt,
          updatedAt,
        },
        `${id}-acc-1`
      ),
    ];
  }

  return {
    id,
    title: String(raw?.title ?? '').trim(),
    category: String(raw?.category ?? 'Varie').trim() || 'Varie',
    url: String(raw?.url ?? '').trim(),
    favorite: Boolean(raw?.favorite),
    icon: normalizeIcon(raw?.icon),
    commonFields: normalizeCustomFieldsList(raw?.commonFields),
    accounts,
    createdAt,
    updatedAt,
  };
}

export function normalizeVaultData(raw) {
  if (!raw || typeof raw !== 'object') {
    return createEmptyVaultData();
  }

  const isLegacySchema = typeof raw.schemaVersion !== 'number' || raw.schemaVersion < 4;
  const entries = Array.isArray(raw.entries) ? raw.entries.map(normalizeEntry) : [];

  if (isLegacySchema) {
    for (const entry of entries) {
      if (LEGACY_CATEGORY_MAP[entry.category]) {
        entry.category = LEGACY_CATEGORY_MAP[entry.category];
      }
    }
  }

  const categorySet = new Set();
  if (isLegacySchema) {
    for (const defCat of DEFAULT_CATEGORIES) {
      categorySet.add(defCat);
    }
    if (Array.isArray(raw.categories)) {
      for (const cat of raw.categories) {
        const clean = String(cat ?? '').trim();
        if (!clean) continue;
        const mapped = LEGACY_CATEGORY_MAP[clean] || clean;
        if (!LEGACY_UNUSED_DEFAULTS.has(mapped)) {
          categorySet.add(mapped);
        }
      }
    }
  } else {
    const sourceCategories =
      Array.isArray(raw.categories) && raw.categories.length > 0
        ? raw.categories
        : DEFAULT_CATEGORIES;
    for (const cat of sourceCategories) {
      const clean = String(cat ?? '').trim();
      if (clean) categorySet.add(clean);
    }
    if (!categorySet.has('Varie')) {
      categorySet.add('Varie');
    }
  }

  for (const entry of entries) {
    if (entry.category && !categorySet.has(entry.category)) {
      categorySet.add(entry.category);
    }
  }

  const rawCategoryMeta = normalizeCategoryMeta(raw.categoryMeta);
  const categoryMeta = {};
  for (const [cat, meta] of Object.entries(rawCategoryMeta)) {
    if (categorySet.has(cat)) {
      categoryMeta[cat] = meta;
    }
  }

  return {
    schemaVersion: VAULT_SCHEMA_VERSION,
    categories: Array.from(categorySet),
    categoryMeta,
    quickEmails: normalizeQuickEmails(raw.quickEmails),
    entries,
    // Retrocompatibile con schema v1 (dove `settings` non era presente nel payload cifrato)
    settings: raw.settings && typeof raw.settings === 'object' ? { ...raw.settings } : null,
  };
}

export function validateEnvelopeStructure(envelope) {
  if (!envelope || typeof envelope !== 'object') {
    throw new VaultCryptoError('Il file non contiene un oggetto vault valido.', 'INVALID_FORMAT');
  }
  if (envelope.app !== VAULT_APP_ID) {
    throw new VaultCryptoError('Questo file non appartiene a PW Vault.', 'INVALID_FORMAT');
  }
  if (envelope.formatVersion !== VAULT_FORMAT_VERSION) {
    throw new VaultCryptoError(
      `Versione formato non supportata: ${String(envelope.formatVersion)}.`,
      'UNSUPPORTED_VERSION'
    );
  }

  const { kdf, keySlots, cipher } = envelope;
  if (
    !kdf ||
    kdf.algorithm !== 'PBKDF2' ||
    kdf.hash !== 'SHA-256' ||
    typeof kdf.iterations !== 'number' ||
    !Number.isInteger(kdf.iterations) ||
    kdf.iterations < MIN_PBKDF2_ITERATIONS ||
    typeof kdf.salt !== 'string'
  ) {
    throw new VaultCryptoError('Parametri KDF mancanti o non validi.', 'INVALID_FORMAT');
  }

  if (!Array.isArray(keySlots) || keySlots.length === 0) {
    throw new VaultCryptoError('Nessuno slot chiave presente nel vault.', 'INVALID_FORMAT');
  }

  const passwordSlot = keySlots.find((s) => s && s.type === 'pbkdf2-aes-gcm');
  if (!passwordSlot || typeof passwordSlot.iv !== 'string' || typeof passwordSlot.wrappedDek !== 'string') {
    throw new VaultCryptoError('Slot Master Password mancante o non valido.', 'INVALID_FORMAT');
  }

  if (
    !cipher ||
    cipher.algorithm !== 'AES-256-GCM' ||
    typeof cipher.iv !== 'string' ||
    typeof cipher.ciphertext !== 'string'
  ) {
    throw new VaultCryptoError('Blocco cifrato mancante o non valido.', 'INVALID_FORMAT');
  }

  return passwordSlot;
}

/**
 * Crea un nuovo vault cifrato (nuovo salt, nuova DEK, nuova KEK, nuovi IV).
 * Restituisce l'envelope salvabile su disco/backup e la DEK non estraibile in RAM.
 */
export async function createEncryptedVault(masterPassword, vaultData = createEmptyVaultData(), options = {}) {
  if (typeof masterPassword !== 'string' || masterPassword.length === 0) {
    throw new VaultCryptoError('La Master Password non può essere vuota.', 'INVALID_PASSWORD');
  }

  const cryptoApi = getCrypto();
  const iterations =
    typeof options.iterations === 'number' && options.iterations >= MIN_PBKDF2_ITERATIONS
      ? options.iterations
      : DEFAULT_PBKDF2_ITERATIONS;

  const saltBytes = randomBytes(SALT_BYTE_LENGTH);
  const wrapIv = randomBytes(IV_BYTE_LENGTH);
  const payloadIv = randomBytes(IV_BYTE_LENGTH);

  const kek = await deriveKekFromPassword(masterPassword, saltBytes, iterations);

  // Generiamo DEK estraibile solo per il tempo necessario al wrapping
  const tempDek = await cryptoApi.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt']
  );

  const wrappedDekBuffer = await cryptoApi.subtle.wrapKey('raw', tempDek, kek, {
    name: 'AES-GCM',
    iv: wrapIv,
    additionalData: AAD_DEK_WRAP,
  });

  // Otteniamo subito una DEK di sessione con extractable: false per la RAM
  const sessionDek = await cryptoApi.subtle.unwrapKey(
    'raw',
    wrappedDekBuffer,
    kek,
    {
      name: 'AES-GCM',
      iv: wrapIv,
      additionalData: AAD_DEK_WRAP,
    },
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );

  const normalized = normalizeVaultData(vaultData);
  const plaintextBytes = textEncoder.encode(JSON.stringify(normalized));
  const ciphertextBuffer = await cryptoApi.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv: payloadIv,
      additionalData: AAD_PAYLOAD,
    },
    sessionDek,
    plaintextBytes
  );
  plaintextBytes.fill(0);

  const envelope = {
    app: VAULT_APP_ID,
    formatVersion: VAULT_FORMAT_VERSION,
    kdf: {
      algorithm: 'PBKDF2',
      hash: 'SHA-256',
      iterations,
      salt: bytesToBase64(saltBytes),
    },
    keySlots: [
      {
        id: 'master-password',
        type: 'pbkdf2-aes-gcm',
        iv: bytesToBase64(wrapIv),
        wrappedDek: bytesToBase64(new Uint8Array(wrappedDekBuffer)),
      },
    ],
    cipher: {
      algorithm: 'AES-256-GCM',
      iv: bytesToBase64(payloadIv),
      ciphertext: bytesToBase64(new Uint8Array(ciphertextBuffer)),
    },
    updatedAt: new Date().toISOString(),
  };

  return { envelope, dekKey: sessionDek, data: normalized };
}

/**
 * Sblocca un vault cifrato verificando la Master Password tramite AES-GCM unwrapKey.
 */
export async function unlockVault(envelope, masterPassword) {
  if (typeof masterPassword !== 'string' || masterPassword.length === 0) {
    throw new VaultCryptoError('Inserisci la Master Password.', 'INVALID_PASSWORD');
  }

  const passwordSlot = validateEnvelopeStructure(envelope);
  const cryptoApi = getCrypto();

  const saltBytes = base64ToBytes(envelope.kdf.salt);
  const wrapIv = base64ToBytes(passwordSlot.iv);
  const wrappedDekBytes = base64ToBytes(passwordSlot.wrappedDek);
  const payloadIv = base64ToBytes(envelope.cipher.iv);
  const ciphertextBytes = base64ToBytes(envelope.cipher.ciphertext);

  const kek = await deriveKekFromPassword(masterPassword, saltBytes, envelope.kdf.iterations);

  let dekKey;
  try {
    dekKey = await cryptoApi.subtle.unwrapKey(
      'raw',
      wrappedDekBytes,
      kek,
      {
        name: 'AES-GCM',
        iv: wrapIv,
        additionalData: AAD_DEK_WRAP,
      },
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  } catch {
    throw new VaultCryptoError('Master Password non valida.', 'INVALID_PASSWORD');
  }

  let plaintextBuffer;
  try {
    plaintextBuffer = await cryptoApi.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: payloadIv,
        additionalData: AAD_PAYLOAD,
      },
      dekKey,
      ciphertextBytes
    );
  } catch {
    throw new VaultCryptoError(
      'Il contenuto del vault risulta corrotto o manomesso.',
      'CORRUPTED_DATA'
    );
  }

  const plaintextBytes = new Uint8Array(plaintextBuffer);
  let parsed;
  try {
    parsed = JSON.parse(textDecoder.decode(plaintextBytes));
  } catch {
    throw new VaultCryptoError('I dati decifrati non sono un JSON valido.', 'CORRUPTED_DATA');
  } finally {
    plaintextBytes.fill(0);
  }

  return {
    data: normalizeVaultData(parsed),
    dekKey,
  };
}

/**
 * Ri-cifra i dati aggiornati del vault con la DEK di sessione e un NUOVO IV casuale.
 */
export async function encryptVaultPayload(currentEnvelope, dekKey, vaultData) {
  validateEnvelopeStructure(currentEnvelope);
  const cryptoApi = getCrypto();

  const normalized = normalizeVaultData(vaultData);
  const payloadIv = randomBytes(IV_BYTE_LENGTH);
  const plaintextBytes = textEncoder.encode(JSON.stringify(normalized));

  const ciphertextBuffer = await cryptoApi.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv: payloadIv,
      additionalData: AAD_PAYLOAD,
    },
    dekKey,
    plaintextBytes
  );
  plaintextBytes.fill(0);

  return {
    ...currentEnvelope,
    cipher: {
      algorithm: 'AES-256-GCM',
      iv: bytesToBase64(payloadIv),
      ciphertext: bytesToBase64(new Uint8Array(ciphertextBuffer)),
    },
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Cambia la Master Password: verifica quella attuale, poi ruota salt, KEK, DEK e IV.
 * Ruotando la DEK, eventuali vecchi slot Face ID vengono rimossi per sicurezza.
 */
export async function changeMasterPassword(envelope, currentPassword, newPassword, options = {}) {
  const { data } = await unlockVault(envelope, currentPassword);
  return createEncryptedVault(newPassword, data, options);
}

/**
 * Restituisce lo slot Face ID (WebAuthn PRF) eventualmente configurato per l'host corrente.
 */
export function getFaceIdSlot(envelope, rpId = null) {
  if (!envelope || !Array.isArray(envelope.keySlots)) return null;
  return (
    envelope.keySlots.find(
      (s) =>
        s &&
        s.type === PRF_SLOT_TYPE &&
        typeof s.credentialId === 'string' &&
        typeof s.prfSalt === 'string' &&
        typeof s.hkdfSalt === 'string' &&
        typeof s.iv === 'string' &&
        typeof s.wrappedDek === 'string' &&
        (rpId === null || s.rpId === rpId)
    ) || null
  );
}

/**
 * Aggiunge (o sostituisce) uno slot chiave Face ID (WebAuthn PRF) per la stessa DEK del vault.
 * Richiede la Master Password per verificare l'identità e ri-avvolgere la DEK.
 */
export async function addFaceIdKeySlot(
  envelope,
  masterPassword,
  { credentialIdBase64, rpId, prfSaltBase64, prfSecretBytes }
) {
  if (typeof masterPassword !== 'string' || masterPassword.length === 0) {
    throw new VaultCryptoError('Inserisci la Master Password.', 'INVALID_PASSWORD');
  }
  if (!(prfSecretBytes instanceof Uint8Array) || prfSecretBytes.length < 16) {
    throw new VaultCryptoError('Segreto PRF non valido.', 'INVALID_FORMAT');
  }

  const passwordSlot = validateEnvelopeStructure(envelope);
  const cryptoApi = getCrypto();

  const saltBytes = base64ToBytes(envelope.kdf.salt);
  const wrapIv = base64ToBytes(passwordSlot.iv);
  const wrappedDekBytes = base64ToBytes(passwordSlot.wrappedDek);

  const masterKek = await deriveKekFromPassword(masterPassword, saltBytes, envelope.kdf.iterations);

  let tempDek;
  try {
    tempDek = await cryptoApi.subtle.unwrapKey(
      'raw',
      wrappedDekBytes,
      masterKek,
      {
        name: 'AES-GCM',
        iv: wrapIv,
        additionalData: AAD_DEK_WRAP,
      },
      { name: 'AES-GCM', length: 256 },
      true,
      ['encrypt', 'decrypt']
    );
  } catch {
    throw new VaultCryptoError('Master Password non valida.', 'INVALID_PASSWORD');
  }

  const hkdfSalt = randomBytes(SALT_BYTE_LENGTH);
  const prfWrapIv = randomBytes(IV_BYTE_LENGTH);
  const prfKek = await deriveKekFromPrfSecret(prfSecretBytes, hkdfSalt);

  const prfWrappedDek = await cryptoApi.subtle.wrapKey('raw', tempDek, prfKek, {
    name: 'AES-GCM',
    iv: prfWrapIv,
    additionalData: AAD_DEK_WRAP_PRF,
  });

  const otherSlots = envelope.keySlots.filter(
    (s) => !(s && s.type === PRF_SLOT_TYPE && s.rpId === rpId)
  );

  const newSlot = {
    id: `face-id-${rpId}`,
    type: PRF_SLOT_TYPE,
    rpId,
    credentialId: credentialIdBase64,
    prfSalt: prfSaltBase64,
    hkdfSalt: bytesToBase64(hkdfSalt),
    iv: bytesToBase64(prfWrapIv),
    wrappedDek: bytesToBase64(new Uint8Array(prfWrappedDek)),
    createdAt: new Date().toISOString(),
  };

  return {
    ...envelope,
    keySlots: [...otherSlots, newSlot],
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Rimuove lo slot Face ID (per un dato rpId o tutti gli slot PRF se rpId è null).
 */
export function removeFaceIdKeySlot(envelope, rpId = null) {
  validateEnvelopeStructure(envelope);
  const filtered = envelope.keySlots.filter(
    (s) => !(s && s.type === PRF_SLOT_TYPE && (rpId === null || s.rpId === rpId))
  );
  return {
    ...envelope,
    keySlots: filtered,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Sblocca il vault tramite il segreto restituito da Face ID (WebAuthn PRF).
 * Restituisce i dati decifrati e la DEK non estraibile in RAM.
 */
export async function unlockVaultWithPrfSecret(envelope, prfSecretBytes, rpId = null) {
  validateEnvelopeStructure(envelope);
  const prfSlot = getFaceIdSlot(envelope, rpId);
  if (!prfSlot) {
    throw new VaultCryptoError('Face ID non risulta configurato per questo vault.', 'INVALID_FORMAT');
  }
  if (!(prfSecretBytes instanceof Uint8Array) || prfSecretBytes.length < 16) {
    throw new VaultCryptoError('Verifica Face ID non valida.', 'INVALID_PASSWORD');
  }

  const cryptoApi = getCrypto();
  const hkdfSalt = base64ToBytes(prfSlot.hkdfSalt);
  const prfWrapIv = base64ToBytes(prfSlot.iv);
  const wrappedDekBytes = base64ToBytes(prfSlot.wrappedDek);
  const payloadIv = base64ToBytes(envelope.cipher.iv);
  const ciphertextBytes = base64ToBytes(envelope.cipher.ciphertext);

  const prfKek = await deriveKekFromPrfSecret(prfSecretBytes, hkdfSalt);

  let dekKey;
  try {
    dekKey = await cryptoApi.subtle.unwrapKey(
      'raw',
      wrappedDekBytes,
      prfKek,
      {
        name: 'AES-GCM',
        iv: prfWrapIv,
        additionalData: AAD_DEK_WRAP_PRF,
      },
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  } catch {
    throw new VaultCryptoError(
      'Impossibile sbloccare con Face ID. Usa la Master Password.',
      'INVALID_PASSWORD'
    );
  }

  let plaintextBuffer;
  try {
    plaintextBuffer = await cryptoApi.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: payloadIv,
        additionalData: AAD_PAYLOAD,
      },
      dekKey,
      ciphertextBytes
    );
  } catch {
    throw new VaultCryptoError(
      'Il contenuto del vault risulta corrotto o manomesso.',
      'CORRUPTED_DATA'
    );
  }

  const plaintextBytes = new Uint8Array(plaintextBuffer);
  let parsed;
  try {
    parsed = JSON.parse(textDecoder.decode(plaintextBytes));
  } catch {
    throw new VaultCryptoError('I dati decifrati non sono un JSON valido.', 'CORRUPTED_DATA');
  } finally {
    plaintextBytes.fill(0);
  }

  return {
    data: normalizeVaultData(parsed),
    dekKey,
  };
}

/**
 * Serializza l'envelope cifrato in formato JSON leggibile per il file `.vault.json`.
 */
export function serializeEnvelope(envelope) {
  validateEnvelopeStructure(envelope);
  return JSON.stringify(envelope, null, 2);
}

/**
 * Analizza e valida il testo di un file `.vault.json`.
 */
export function parseAndValidateEnvelope(jsonText) {
  if (typeof jsonText !== 'string' || !jsonText.trim()) {
    throw new VaultCryptoError('Il file selezionato è vuoto.', 'INVALID_FORMAT');
  }
  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new VaultCryptoError('Il file selezionato non è un JSON valido.', 'INVALID_FORMAT');
  }
  validateEnvelopeStructure(parsed);
  return parsed;
}

/**
 * Unisce (Merge) un vault importato in quello corrente:
 * - Le voci presenti solo nel backup vengono aggiunte.
 * - Per le voci con lo stesso `id`, vince quella con `updatedAt` più recente.
 * - Le categorie vengono unite senza duplicati.
 */
export function mergeVaultData(currentData, importedData, options = {}) {
  const base = normalizeVaultData(currentData);
  const incoming = normalizeVaultData(importedData);
  const applyImportedSettings = Boolean(options.applyImportedSettings);

  const categorySet = new Set(base.categories);
  let categoriesAdded = 0;
  for (const cat of incoming.categories) {
    if (!categorySet.has(cat)) {
      categorySet.add(cat);
      categoriesAdded += 1;
    }
  }

  const quickEmailsList = [...base.quickEmails];
  const quickEmailKeys = new Set(quickEmailsList.map((e) => e.toLowerCase()));
  let quickEmailsAdded = 0;
  for (const email of incoming.quickEmails) {
    const key = email.toLowerCase();
    if (!quickEmailKeys.has(key)) {
      quickEmailKeys.add(key);
      quickEmailsList.push(email);
      quickEmailsAdded += 1;
    }
  }

  const entryMap = new Map();
  for (const entry of base.entries) {
    entryMap.set(entry.id, entry);
  }

  let added = 0;
  let updated = 0;
  let unchanged = 0;

  for (const incEntry of incoming.entries) {
    const existing = entryMap.get(incEntry.id);
    if (!existing) {
      entryMap.set(incEntry.id, incEntry);
      added += 1;
    } else {
      const existingTime = Date.parse(existing.updatedAt) || 0;
      const incomingTime = Date.parse(incEntry.updatedAt) || 0;
      const metaChanged = incomingTime > existingTime;

      // Merge granulare per singolo account dentro lo stesso servizio
      const accMap = new Map(existing.accounts.map((a) => [a.id, a]));
      let accountsChanged = false;
      for (const incAcc of incEntry.accounts) {
        const curAcc = accMap.get(incAcc.id);
        if (!curAcc) {
          accMap.set(incAcc.id, incAcc);
          accountsChanged = true;
        } else {
          const curAccTime = Date.parse(curAcc.updatedAt) || 0;
          const incAccTime = Date.parse(incAcc.updatedAt) || 0;
          if (incAccTime > curAccTime) {
            accMap.set(incAcc.id, incAcc);
            accountsChanged = true;
          }
        }
      }

      if (metaChanged || accountsChanged) {
        const mergedAccounts = Array.from(accMap.values());
        let maxTime = Math.max(existingTime, incomingTime);
        let latestUpdatedAt =
          incomingTime > existingTime ? incEntry.updatedAt : existing.updatedAt;
        for (const acc of mergedAccounts) {
          const t = Date.parse(acc.updatedAt) || 0;
          if (t > maxTime) {
            maxTime = t;
            latestUpdatedAt = acc.updatedAt;
          }
        }

        const metaSource = metaChanged ? incEntry : existing;
        entryMap.set(incEntry.id, {
          ...metaSource,
          accounts: mergedAccounts,
          updatedAt: latestUpdatedAt,
        });
        updated += 1;
      } else {
        unchanged += 1;
      }
    }
  }

  const mergedCategoryMeta = { ...base.categoryMeta };
  for (const [cat, meta] of Object.entries(incoming.categoryMeta || {})) {
    if (!mergedCategoryMeta[cat]) {
      mergedCategoryMeta[cat] = { ...meta };
    }
  }

  const mergedSettings =
    applyImportedSettings && incoming.settings
      ? { ...incoming.settings }
      : base.settings
        ? { ...base.settings }
        : null;

  const merged = normalizeVaultData({
    schemaVersion: VAULT_SCHEMA_VERSION,
    categories: Array.from(categorySet),
    categoryMeta: mergedCategoryMeta,
    quickEmails: quickEmailsList,
    entries: Array.from(entryMap.values()),
    settings: mergedSettings,
  });

  return {
    data: merged,
    stats: {
      added,
      updated,
      unchanged,
      categoriesAdded,
      quickEmailsAdded,
      settingsApplied: Boolean(applyImportedSettings && incoming.settings),
    },
  };
}

/**
 * Individua le password non vuote riutilizzate in 2 o più account/voci.
 * Restituisce una Map: password -> array di { entryId, entryTitle, accountId, accountLabel, accountIndex }.
 */
export function findDuplicatePasswords(entries) {
  const byPassword = new Map();
  for (const entry of entries) {
    if (!entry) continue;
    if (Array.isArray(entry.accounts)) {
      entry.accounts.forEach((account, accountIndex) => {
        if (!account || typeof account.password !== 'string' || account.password.length === 0) {
          return;
        }
        const list = byPassword.get(account.password) || [];
        list.push({
          entryId: entry.id,
          entryTitle: entry.title,
          accountId: account.id,
          accountLabel: account.label || '',
          accountIndex,
        });
        byPassword.set(account.password, list);
      });
    } else if (typeof entry.password === 'string' && entry.password.length > 0) {
      const list = byPassword.get(entry.password) || [];
      list.push({
        entryId: entry.id,
        entryTitle: entry.title,
        accountId: entry.id,
        accountLabel: '',
        accountIndex: 0,
      });
      byPassword.set(entry.password, list);
    }
  }

  const duplicates = new Map();
  for (const [pwd, list] of byPassword.entries()) {
    if (list.length > 1) {
      duplicates.set(pwd, list);
    }
  }
  return duplicates;
}
