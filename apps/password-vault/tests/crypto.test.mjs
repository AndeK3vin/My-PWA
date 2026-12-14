import test from 'node:test';
import assert from 'node:assert/strict';
import {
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
  createEmptyVaultData,
  normalizeIcon,
  normalizeCategoryMeta,
  computeDashboardCategoryLayout,
  DEFAULT_CATEGORIES,
  DEFAULT_PBKDF2_ITERATIONS,
} from '../crypto.js';
import { BRAND_ICONS, suggestBrandIconForTitle } from '../brand-icons.js';

// Nei test rapidi usiamo 100.000 iterazioni (minimo consentito) per veloci verifiche,
// ma testiamo anche il default reale a 600.000 iterazioni.
const FAST_OPTS = { iterations: 100000 };

test('creazione, cifratura e sblocco con default 600.000 iterazioni', async () => {
  const initial = createEmptyVaultData();
  initial.entries.push({
    id: 'entry-1',
    title: 'Email Test',
    category: 'Email',
    username: 'utente@esempio.test',
    password: 'PasswordFittizia!123',
    url: 'https://esempio.test',
    notes: 'Nota di test',
    favorite: true,
    customFields: [{ id: 'cf-1', label: 'PIN', value: '9999', secret: true }],
    createdAt: '2026-01-01T10:00:00.000Z',
    updatedAt: '2026-01-01T10:00:00.000Z',
  });

  const { envelope, dekKey } = await createEncryptedVault('Master-Test-2026!', initial);
  assert.equal(envelope.kdf.iterations, DEFAULT_PBKDF2_ITERATIONS);
  assert.equal(dekKey.extractable, false, 'La DEK in RAM deve avere extractable: false');

  // Nessun dato in chiaro presente nel JSON serializzato
  const serialized = serializeEnvelope(envelope);
  assert.equal(serialized.includes('Email Test'), false);
  assert.equal(serialized.includes('PasswordFittizia!123'), false);
  assert.equal(serialized.includes('utente@esempio.test'), false);
  assert.equal(serialized.includes('9999'), false);

  const parsed = parseAndValidateEnvelope(serialized);
  const unlocked = await unlockVault(parsed, 'Master-Test-2026!');
  assert.equal(unlocked.dekKey.extractable, false);
  assert.equal(unlocked.data.entries.length, 1);
  assert.equal(unlocked.data.entries[0].title, 'Email Test');
  assert.equal(unlocked.data.entries[0].accounts[0].email, 'utente@esempio.test');
  assert.equal(unlocked.data.entries[0].accounts[0].customFields[0].value, '9999');
});

test('Master Password errata rifiutata con errore INVALID_PASSWORD', async () => {
  const { envelope } = await createEncryptedVault('PasswordCorretta#1', createEmptyVaultData(), FAST_OPTS);

  await assert.rejects(
    () => unlockVault(envelope, 'PasswordSbagliata#1'),
    (err) => err.code === 'INVALID_PASSWORD'
  );
});

test('manomissione di 1 bit del ciphertext rilevata da AES-GCM', async () => {
  const { envelope } = await createEncryptedVault('PasswordCorretta#1', createEmptyVaultData(), FAST_OPTS);
  const tampered = structuredClone(envelope);
  const firstChar = tampered.cipher.ciphertext[0];
  tampered.cipher.ciphertext = (firstChar === 'A' ? 'B' : 'A') + tampered.cipher.ciphertext.slice(1);

  await assert.rejects(
    () => unlockVault(tampered, 'PasswordCorretta#1'),
    (err) => err.code === 'CORRUPTED_DATA'
  );
});

test('salvataggio successivo genera sempre un nuovo IV casuale', async () => {
  const { envelope, dekKey, data } = await createEncryptedVault('Master#2026', createEmptyVaultData(), FAST_OPTS);
  data.entries.push({
    id: 'entry-2',
    title: 'Banca Test',
    category: 'Banche',
    username: 'mario',
    password: 'SecretValue456',
    url: '',
    notes: '',
    favorite: false,
    customFields: [],
    createdAt: '2026-01-02T10:00:00.000Z',
    updatedAt: '2026-01-02T10:00:00.000Z',
  });

  const updatedEnvelope = await encryptVaultPayload(envelope, dekKey, data);
  assert.notEqual(updatedEnvelope.cipher.iv, envelope.cipher.iv, 'Ogni salvataggio deve generare un nuovo IV');

  const unlocked = await unlockVault(updatedEnvelope, 'Master#2026');
  assert.equal(unlocked.data.entries.length, 1);
  assert.equal(unlocked.data.entries[0].title, 'Banca Test');
});

test('cambio Master Password ruota salt, DEK e invalida la vecchia password', async () => {
  const initial = createEmptyVaultData();
  initial.entries.push({
    id: 'e-1',
    title: 'Account Test',
    category: 'Lavoro',
    username: 'dev',
    password: 'abc',
    url: '',
    notes: '',
    favorite: false,
    customFields: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  });

  const { envelope } = await createEncryptedVault('VecchiaMaster!1', initial, FAST_OPTS);
  const rotated = await changeMasterPassword(envelope, 'VecchiaMaster!1', 'NuovaMaster!2', FAST_OPTS);

  assert.notEqual(rotated.envelope.kdf.salt, envelope.kdf.salt);

  await assert.rejects(
    () => unlockVault(rotated.envelope, 'VecchiaMaster!1'),
    (err) => err.code === 'INVALID_PASSWORD'
  );

  const unlocked = await unlockVault(rotated.envelope, 'NuovaMaster!2');
  assert.equal(unlocked.data.entries[0].title, 'Account Test');
});

test('mergeVaultData unisce voci per id e mantiene la più recente', () => {
  const current = {
    schemaVersion: 1,
    categories: ['Email', 'Altro'],
    entries: [
      {
        id: 'same-older',
        title: 'Vecchia',
        category: 'Email',
        username: 'a',
        password: 'p1',
        updatedAt: '2026-01-01T10:00:00.000Z',
      },
      {
        id: 'same-newer',
        title: 'Locale più recente',
        category: 'Email',
        username: 'b',
        password: 'p2',
        updatedAt: '2026-02-01T10:00:00.000Z',
      },
    ],
  };

  const imported = {
    schemaVersion: 1,
    categories: ['Email', 'Casa', 'Altro'],
    entries: [
      {
        id: 'same-older',
        title: 'Aggiornata da backup',
        category: 'Casa',
        username: 'a',
        password: 'p1-new',
        updatedAt: '2026-03-01T10:00:00.000Z',
      },
      {
        id: 'same-newer',
        title: 'Backup vecchio',
        category: 'Email',
        username: 'b',
        password: 'p2-old',
        updatedAt: '2026-01-15T10:00:00.000Z',
      },
      {
        id: 'only-in-backup',
        title: 'Nuova da backup',
        category: 'Casa',
        username: 'c',
        password: 'p3',
        updatedAt: '2026-03-01T10:00:00.000Z',
      },
    ],
  };

  const { data, stats } = mergeVaultData(current, imported);
  assert.deepEqual(stats, {
    added: 1,
    updated: 1,
    unchanged: 1,
    categoriesAdded: 1,
    quickEmailsAdded: 0,
    settingsApplied: false,
  });
  assert.equal(data.entries.length, 3);
  assert.equal(data.categories.includes('Casa'), true);
  assert.equal(data.categories.includes('Mail'), true);
  assert.equal(data.categories.includes('Varie'), true);

  const byId = new Map(data.entries.map((e) => [e.id, e]));
  assert.equal(byId.get('same-older').title, 'Aggiornata da backup');
  assert.equal(byId.get('same-newer').title, 'Locale più recente');
  assert.equal(byId.get('only-in-backup').title, 'Nuova da backup');
});

import {
  calculateLockoutDelaySeconds,
  evaluateBackupReminder,
  buildBackupFileName,
  sanitizeSettings,
  shouldAutoWipeVault,
  DEFAULT_SETTINGS,
} from '../storage.js';

test('findDuplicatePasswords segnala solo password non vuote condivise', () => {
  const duplicates = findDuplicatePasswords([
    { id: '1', title: 'Sito A', password: 'uguale' },
    { id: '2', title: 'Sito B', password: 'uguale' },
    { id: '3', title: 'Sito C', password: 'unica' },
    { id: '4', title: 'Sito D', password: '' },
    { id: '5', title: 'Sito E', password: '' },
  ]);

  assert.equal(duplicates.size, 1);
  assert.equal(duplicates.get('uguale').length, 2);
});

test('ritardo progressivo scatta ogni 3 errori e raddoppia fino al tetto', () => {
  const settings = { ...DEFAULT_SETTINGS, failedAttemptsThreshold: 3, baseDelaySeconds: 5 };
  assert.equal(calculateLockoutDelaySeconds(1, settings), 0);
  assert.equal(calculateLockoutDelaySeconds(2, settings), 0);
  assert.equal(calculateLockoutDelaySeconds(3, settings), 5);
  assert.equal(calculateLockoutDelaySeconds(4, settings), 0);
  assert.equal(calculateLockoutDelaySeconds(6, settings), 10);
  assert.equal(calculateLockoutDelaySeconds(9, settings), 20);
  assert.equal(calculateLockoutDelaySeconds(30, settings), 300);
});

test('promemoria backup rileva modifiche pendenti e scadenza in giorni', () => {
  const settings = { ...DEFAULT_SETTINGS, backupReminderDays: 10 };
  const now = Date.parse('2026-06-20T12:00:00.000Z');

  const pending = evaluateBackupReminder(
    { lastBackupAt: '2026-06-19T12:00:00.000Z', pendingChangesCount: 2 },
    settings,
    5,
    now
  );
  assert.equal(pending.needed, true);

  const fresh = evaluateBackupReminder(
    { lastBackupAt: '2026-06-15T12:00:00.000Z', pendingChangesCount: 0 },
    settings,
    5,
    now
  );
  assert.equal(fresh.needed, false);

  const stale = evaluateBackupReminder(
    { lastBackupAt: '2026-06-01T12:00:00.000Z', pendingChangesCount: 0 },
    settings,
    5,
    now
  );
  assert.equal(stale.needed, true);
});

test('retrocompatibilità v1.0.0: payload senza settings si apre senza perdere dati', async () => {
  const legacyV1Data = {
    schemaVersion: 1,
    categories: ['Email', 'Altro'],
    entries: [
      {
        id: 'legacy-1',
        title: 'Vecchio Account',
        category: 'Email',
        username: 'legacy@test.local',
        password: 'OldPassword123',
        url: '',
        notes: 'Creato in v1.0.0',
        favorite: true,
        customFields: [],
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ],
  };

  const { envelope } = await createEncryptedVault('LegacyMaster!1', legacyV1Data, FAST_OPTS);
  const unlocked = await unlockVault(envelope, 'LegacyMaster!1');
  assert.equal(unlocked.data.entries.length, 1);
  assert.equal(unlocked.data.entries[0].title, 'Vecchio Account');
  assert.equal(unlocked.data.settings, null);
});

test('clone completo v1.1.0: impostazioni cifrate nel backup e ripristinate al 100%', async () => {
  const customSettings = {
    ...DEFAULT_SETTINGS,
    backgroundLockSeconds: 45,
    inactivityLockMinutes: 5,
    failedAttemptsThreshold: 4,
    baseDelaySeconds: 10,
    backupReminderDays: 7,
    backupFilePrefix: 'mio-vault-personale',
    backupFolderNote: 'SynologyDrive / Sicurezza',
  };
  const data = createEmptyVaultData(customSettings);
  const { envelope } = await createEncryptedVault('CloneMaster!2', data, FAST_OPTS);

  const serialized = serializeEnvelope(envelope);
  assert.equal(serialized.includes('SynologyDrive'), false, 'Le note cartella devono restare cifrate');
  assert.equal(serialized.includes('mio-vault-personale'), false);

  const unlocked = await unlockVault(parseAndValidateEnvelope(serialized), 'CloneMaster!2');
  assert.deepEqual(unlocked.data.settings, customSettings);
});

test('mergeVaultData rispetta opzione applyImportedSettings', () => {
  const current = createEmptyVaultData({ ...DEFAULT_SETTINGS, backgroundLockSeconds: 30 });
  const imported = createEmptyVaultData({ ...DEFAULT_SETTINGS, backgroundLockSeconds: 90 });

  const keepLocal = mergeVaultData(current, imported, { applyImportedSettings: false });
  assert.equal(keepLocal.stats.settingsApplied, false);
  assert.equal(keepLocal.data.settings.backgroundLockSeconds, 30);

  const takeImported = mergeVaultData(current, imported, { applyImportedSettings: true });
  assert.equal(takeImported.stats.settingsApplied, true);
  assert.equal(takeImported.data.settings.backgroundLockSeconds, 90);
});

test('buildBackupFileName sanitizza prefisso e aggiunge data YYYY-MM-DD', () => {
  const date = new Date('2026-12-12T10:00:00.000Z');
  assert.equal(
    buildBackupFileName({ backupFilePrefix: 'Mio Vault / Casa!' }, date),
    'Mio-Vault-Casa-2026-12-12.vault.json'
  );
  assert.equal(
    buildBackupFileName({ backupFilePrefix: '   ' }, date),
    'pw-vault-backup-2026-12-12.vault.json'
  );
});

test('slot Face ID (WebAuthn PRF): aggiunta, sblocco, segreto errato, rimozione e cambio Master Password', async () => {
  const initial = createEmptyVaultData();
  initial.entries.push({
    id: 'faceid-entry',
    title: 'Account Biometrico',
    category: 'Banche',
    username: 'user',
    password: 'SecretBioPassword!',
    updatedAt: '2026-12-12T00:00:00.000Z',
  });

  const { envelope } = await createEncryptedVault('MasterBio!2026', initial, FAST_OPTS);
  const prfSecret = globalThis.crypto.getRandomValues(new Uint8Array(32));
  const wrongPrfSecret = globalThis.crypto.getRandomValues(new Uint8Array(32));

  // Aggiunta slot Face ID con Master Password errata deve fallire
  await assert.rejects(
    () =>
      addFaceIdKeySlot(envelope, 'MasterErrata!', {
        credentialIdBase64: 'Y3JlZC1pZA==',
        rpId: 'andek3vin.github.io',
        prfSaltBase64: 'c2FsdA==',
        prfSecretBytes: prfSecret,
      }),
    (err) => err.code === 'INVALID_PASSWORD'
  );

  // Aggiunta slot Face ID con Master Password corretta
  const withFaceId = await addFaceIdKeySlot(envelope, 'MasterBio!2026', {
    credentialIdBase64: 'Y3JlZC1pZA==',
    rpId: 'andek3vin.github.io',
    prfSaltBase64: 'c2FsdA==',
    prfSecretBytes: prfSecret,
  });

  assert.ok(getFaceIdSlot(withFaceId, 'andek3vin.github.io'));
  assert.equal(getFaceIdSlot(withFaceId, 'altro-host.example'), null);

  // Sblocco tramite PRF secret corretto
  const unlockedByPrf = await unlockVaultWithPrfSecret(withFaceId, prfSecret, 'andek3vin.github.io');
  assert.equal(unlockedByPrf.dekKey.extractable, false);
  assert.equal(unlockedByPrf.data.entries[0].accounts[0].password, 'SecretBioPassword!');

  // Sblocco tramite Master Password continua a funzionare identico
  const unlockedByMaster = await unlockVault(withFaceId, 'MasterBio!2026');
  assert.equal(unlockedByMaster.data.entries[0].accounts[0].password, 'SecretBioPassword!');

  // Segreto PRF errato rifiutato
  await assert.rejects(
    () => unlockVaultWithPrfSecret(withFaceId, wrongPrfSecret, 'andek3vin.github.io'),
    (err) => err.code === 'INVALID_PASSWORD'
  );

  // Cambio Master Password ruota la DEK e rimuove il vecchio slot Face ID
  const rotated = await changeMasterPassword(withFaceId, 'MasterBio!2026', 'NuovaMasterBio!2027', FAST_OPTS);
  assert.equal(getFaceIdSlot(rotated.envelope, 'andek3vin.github.io'), null);

  // Rimozione manuale dello slot Face ID lascia funzionante la Master Password
  const withoutFaceId = removeFaceIdKeySlot(withFaceId, 'andek3vin.github.io');
  assert.equal(getFaceIdSlot(withoutFaceId, 'andek3vin.github.io'), null);
  const unlockedAfterRemove = await unlockVault(withoutFaceId, 'MasterBio!2026');
  assert.equal(unlockedAfterRemove.data.entries[0].title, 'Account Biometrico');
});

test('auto-distruzione locale: disattiva di default, scatta alla soglia, clamp minimo 5 e retrocompatibile', () => {
  assert.equal(DEFAULT_SETTINGS.autoWipeEnabled, false);
  assert.equal(shouldAutoWipeVault(100, DEFAULT_SETTINGS), false);

  const enabled = { ...DEFAULT_SETTINGS, autoWipeEnabled: true, autoWipeMaxAttempts: 10 };
  assert.equal(shouldAutoWipeVault(9, enabled), false);
  assert.equal(shouldAutoWipeVault(10, enabled), true);

  // Clamp minimo a 5 tentativi per evitare cancellazioni accidentali
  const clamped = sanitizeSettings({ autoWipeEnabled: true, autoWipeMaxAttempts: 2 });
  assert.equal(clamped.autoWipeMaxAttempts, 5);

  // Retrocompatibilità con settings precedenti prive dei campi autoWipe
  const legacy = sanitizeSettings({ backgroundLockSeconds: 45 });
  assert.equal(legacy.autoWipeEnabled, false);
  assert.equal(legacy.autoWipeMaxAttempts, 10);
});

test('migrazione v1/v2 -> v3: separa email da username con ID account deterministico', async () => {
  const legacyData = {
    schemaVersion: 2,
    categories: ['Email', 'Lavoro', 'Altro'],
    entries: [
      {
        id: 'old-mail',
        title: 'Gmail Vecchio',
        category: 'Email',
        username: 'mario@esempio.test',
        password: 'pw1',
        updatedAt: '2026-02-01T10:00:00.000Z',
      },
      {
        id: 'old-user',
        title: 'Router Casa',
        category: 'Lavoro',
        username: 'admin',
        password: 'pw2',
        updatedAt: '2026-02-01T10:00:00.000Z',
      },
    ],
  };

  const { envelope } = await createEncryptedVault('Migrate!1', legacyData, FAST_OPTS);
  const unlocked = await unlockVault(envelope, 'Migrate!1');

  const mailEntry = unlocked.data.entries.find((e) => e.id === 'old-mail');
  assert.equal(mailEntry.accounts.length, 1);
  assert.equal(mailEntry.accounts[0].id, 'old-mail-acc-1');
  assert.equal(mailEntry.accounts[0].email, 'mario@esempio.test');
  assert.equal(mailEntry.accounts[0].username, '');

  const userEntry = unlocked.data.entries.find((e) => e.id === 'old-user');
  assert.equal(userEntry.accounts.length, 1);
  assert.equal(userEntry.accounts[0].id, 'old-user-acc-1');
  assert.equal(userEntry.accounts[0].email, '');
  assert.equal(userEntry.accounts[0].username, 'admin');
});

test('multi-account: merge granulare per singolo account e rilevamento duplicati', () => {
  const current = {
    schemaVersion: 3,
    categories: ['Email', 'Altro'],
    entries: [
      {
        id: 'gmail-svc',
        title: 'Gmail',
        category: 'Email',
        updatedAt: '2026-05-01T10:00:00.000Z',
        accounts: [
          {
            id: 'acc-1',
            label: 'Personale',
            email: 'p@esempio.test',
            password: 'same-password',
            updatedAt: '2026-06-10T10:00:00.000Z',
          },
          {
            id: 'acc-2',
            label: 'Lavoro',
            email: 'l@esempio.test',
            password: 'old-work-pw',
            updatedAt: '2026-05-01T10:00:00.000Z',
          },
        ],
      },
    ],
  };

  const imported = {
    schemaVersion: 3,
    categories: ['Email', 'Altro'],
    entries: [
      {
        id: 'gmail-svc',
        title: 'Gmail',
        category: 'Email',
        updatedAt: '2026-06-05T10:00:00.000Z',
        accounts: [
          {
            id: 'acc-1',
            label: 'Personale Vecchio',
            email: 'p@esempio.test',
            password: 'old-personal-pw',
            updatedAt: '2026-05-01T10:00:00.000Z',
          },
          {
            id: 'acc-2',
            label: 'Lavoro Aggiornato',
            email: 'l@esempio.test',
            password: 'same-password',
            updatedAt: '2026-06-11T10:00:00.000Z',
          },
          {
            id: 'acc-3',
            label: 'Secondaria',
            email: 's@esempio.test',
            password: 'unique-pw',
            updatedAt: '2026-06-11T10:00:00.000Z',
          },
        ],
      },
    ],
  };

  const { data, stats } = mergeVaultData(current, imported);
  assert.equal(stats.updated, 1);
  assert.equal(data.entries[0].accounts.length, 3);

  const accById = new Map(data.entries[0].accounts.map((a) => [a.id, a]));
  assert.equal(accById.get('acc-1').label, 'Personale');
  assert.equal(accById.get('acc-2').label, 'Lavoro Aggiornato');
  assert.equal(accById.get('acc-3').label, 'Secondaria');

  const dups = findDuplicatePasswords(data.entries);
  assert.equal(dups.size, 1);
  assert.equal(dups.get('same-password').length, 2);
});

test('quickEmails cifrate nel backup e unite senza duplicati case-insensitive', async () => {
  const dataA = createEmptyVaultData();
  dataA.quickEmails = ['Nome@Esempio.test', 'lavoro@esempio.test'];

  const { envelope } = await createEncryptedVault('QuickMail!1', dataA, FAST_OPTS);
  const serialized = serializeEnvelope(envelope);
  assert.equal(serialized.includes('Nome@Esempio.test'), false);

  const unlocked = await unlockVault(parseAndValidateEnvelope(serialized), 'QuickMail!1');
  assert.deepEqual(unlocked.data.quickEmails, ['Nome@Esempio.test', 'lavoro@esempio.test']);

  const dataB = createEmptyVaultData();
  dataB.quickEmails = ['nome@esempio.test', 'terza@esempio.test'];
  const merged = mergeVaultData(unlocked.data, dataB);
  assert.equal(merged.stats.quickEmailsAdded, 1);
  assert.deepEqual(merged.data.quickEmails, [
    'Nome@Esempio.test',
    'lavoro@esempio.test',
    'terza@esempio.test',
  ]);
});

test('migrazione v3 -> v4: mappa categorie predefinite e preserva categorie usate o custom', async () => {
  const legacyV3 = {
    schemaVersion: 3,
    categories: ['Email', 'Banche', 'Lavoro', 'Social', 'Altro', 'Università'],
    entries: [
      {
        id: 'v3-1',
        title: 'Gmail',
        category: 'Email',
        accounts: [{ id: 'a1', email: 'a@esempio.test', password: 'p1' }],
      },
      {
        id: 'v3-2',
        title: 'Intesa',
        category: 'Banche',
        accounts: [{ id: 'a2', username: 'user', password: 'p2' }],
      },
      {
        id: 'v3-3',
        title: 'Portineria',
        category: 'Altro',
        accounts: [{ id: 'a3', password: 'p3' }],
      },
      {
        id: 'v3-4',
        title: 'Portale Ateneo',
        category: 'Università',
        accounts: [{ id: 'a4', username: 'studente', password: 'p4' }],
      },
      {
        id: 'v3-5',
        title: 'Ufficio',
        category: 'Lavoro',
        accounts: [{ id: 'a5', username: 'dev', password: 'p5' }],
      },
    ],
  };

  const { envelope } = await createEncryptedVault('MigrateV4!1', legacyV3, FAST_OPTS);
  const unlocked = await unlockVault(envelope, 'MigrateV4!1');

  assert.equal(unlocked.data.categories.includes('Importanti'), true);
  assert.equal(unlocked.data.categories.includes('Mail'), true);
  assert.equal(unlocked.data.categories.includes('Gaming'), true);
  assert.equal(unlocked.data.categories.includes('Finanza'), true);
  assert.equal(unlocked.data.categories.includes('Varie'), true);
  assert.equal(unlocked.data.categories.includes('Università'), true);
  // 'Social' era vuota e viene rimossa, mentre 'Lavoro' aveva una voce quindi resta preservata
  assert.equal(unlocked.data.categories.includes('Social'), false);
  assert.equal(unlocked.data.categories.includes('Lavoro'), true);

  const byId = new Map(unlocked.data.entries.map((e) => [e.id, e]));
  assert.equal(byId.get('v3-1').category, 'Mail');
  assert.equal(byId.get('v3-2').category, 'Finanza');
  assert.equal(byId.get('v3-3').category, 'Varie');
  assert.equal(byId.get('v3-4').category, 'Università');
  assert.equal(byId.get('v3-5').category, 'Lavoro');
});

test('loghi servizio (preset e custom cifrato): salvataggio, sanitizzazione sicura e persistenza nel backup', async () => {
  const sampleCustomDataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

  const data = createEmptyVaultData();
  data.entries.push(
    {
      id: 'logo-1',
      title: 'Gmail',
      category: 'Mail',
      icon: { type: 'preset', key: 'gmail' },
      accounts: [{ id: 'a1', email: 'test@gmail.com', password: 'p1' }],
    },
    {
      id: 'logo-2',
      title: 'Banca Locale',
      category: 'Finanza',
      icon: { type: 'custom', dataUrl: sampleCustomDataUrl },
      accounts: [{ id: 'a2', username: 'mario', password: 'p2' }],
    }
  );

  const { envelope } = await createEncryptedVault('LogoMaster!1', data, FAST_OPTS);
  const serialized = serializeEnvelope(envelope);
  assert.equal(serialized.includes('iVBORw0KGgo'), false, 'Il logo personalizzato deve essere cifrato nel backup');

  const unlocked = await unlockVault(parseAndValidateEnvelope(serialized), 'LogoMaster!1');
  assert.deepEqual(unlocked.data.entries[0].icon, { type: 'preset', key: 'gmail' });
  assert.deepEqual(unlocked.data.entries[1].icon, { type: 'custom', dataUrl: sampleCustomDataUrl });

  // Sanitizzazione: blocca URL esterni, javascript: e SVG data-URL
  assert.equal(normalizeIcon({ type: 'custom', dataUrl: 'https://evil.test/logo.png' }), null);
  assert.equal(normalizeIcon({ type: 'custom', dataUrl: 'javascript:alert(1)' }), null);
  assert.equal(normalizeIcon({ type: 'custom', dataUrl: 'data:image/svg+xml;base64,PHN2Zz4=' }), null);
  assert.equal(normalizeIcon({ type: 'custom', dataUrl: 'data:image/png;base64,' + 'A'.repeat(85000) }), null);
});

test('brand-icons: almeno 50 servizi offline e riconoscimento automatico dal titolo', () => {
  assert.equal(BRAND_ICONS.length >= 50, true);
  assert.equal(suggestBrandIconForTitle('Gmail'), 'gmail');
  assert.equal(suggestBrandIconForTitle('Steam'), 'steam');
  assert.equal(suggestBrandIconForTitle('PlayStation Network'), 'playstation');
  assert.equal(suggestBrandIconForTitle('PayPal'), 'paypal');
  assert.equal(suggestBrandIconForTitle('Intesa Sanpaolo'), 'intesa');
  assert.equal(suggestBrandIconForTitle('Servizio Inventato XYZ'), null);
});

test('impostazioni Aspetto & Stile: default, retrocompatibilità legacy, sanitizzazione e backup cifrato', async () => {
  assert.equal(DEFAULT_SETTINGS.themePalette, 'monochrome');
  assert.equal(DEFAULT_SETTINGS.themeMode, 'auto');
  assert.equal(DEFAULT_SETTINGS.appIconStyle, 'auto');
  assert.equal(DEFAULT_SETTINGS.uiGlass, true);
  assert.equal(DEFAULT_SETTINGS.uiAnimations, true);
  assert.equal(DEFAULT_SETTINGS.uiTileStagger, true);
  assert.equal(DEFAULT_SETTINGS.uiSheetModals, true);

  // Retrocompatibilità con impostazioni legacy prive dei campi aspetto
  const fromLegacy = sanitizeSettings({ backgroundLockSeconds: 45, backupReminderDays: 7 });
  assert.equal(fromLegacy.backgroundLockSeconds, 45);
  assert.equal(fromLegacy.themePalette, 'monochrome');
  assert.equal(fromLegacy.themeMode, 'auto');
  assert.equal(fromLegacy.appIconStyle, 'auto');
  assert.equal(fromLegacy.uiGlass, true);
  assert.equal(fromLegacy.uiAnimations, true);
  assert.equal(fromLegacy.uiTileStagger, true);
  assert.equal(fromLegacy.uiSheetModals, true);

  // Fallback sicuro per valori non validi
  const sanitized = sanitizeSettings({
    themePalette: 'invalid-theme',
    themeMode: 'sepia',
    appIconStyle: 'blue-legacy',
    uiGlass: false,
    uiAnimations: false,
    uiTileStagger: false,
    uiSheetModals: false,
  });
  assert.equal(sanitized.themePalette, 'monochrome');
  assert.equal(sanitized.themeMode, 'auto');
  assert.equal(sanitized.appIconStyle, 'auto');
  assert.equal(sanitized.uiGlass, false);
  assert.equal(sanitized.uiAnimations, false);
  assert.equal(sanitized.uiTileStagger, false);
  assert.equal(sanitized.uiSheetModals, false);

  // Round-trip cifrato nel payload .vault.json
  const customSettings = sanitizeSettings({
    themePalette: 'titanium-gold',
    themeMode: 'dark',
    appIconStyle: 'titanium-gold',
    uiGlass: false,
    uiAnimations: true,
    uiTileStagger: false,
    uiSheetModals: true,
  });
  const vaultData = createEmptyVaultData(customSettings);
  const { envelope } = await createEncryptedVault('ThemeMaster!1', vaultData, FAST_OPTS);
  const unlocked = await unlockVault(parseAndValidateEnvelope(serializeEnvelope(envelope)), 'ThemeMaster!1');
  const restored = sanitizeSettings(unlocked.data.settings);
  assert.equal(restored.themePalette, 'titanium-gold');
  assert.equal(restored.themeMode, 'dark');
  assert.equal(restored.appIconStyle, 'titanium-gold');
  assert.equal(restored.uiGlass, false);
  assert.equal(restored.uiAnimations, true);
  assert.equal(restored.uiTileStagger, false);
  assert.equal(restored.uiSheetModals, true);
});

test('layout griglia dashboard: categorie aggiunte sotto le predefinite e adattamento Varie', () => {
  // 0 aggiunte -> Varie rettangolare a tutta larghezza
  const layout0 = computeDashboardCategoryLayout(DEFAULT_CATEGORIES);
  assert.deepEqual(
    layout0.map((x) => [x.name, x.spanFull]),
    [
      ['Importanti', false],
      ['Mail', false],
      ['Gaming', false],
      ['Finanza', false],
      ['Varie', true],
    ]
  );

  // 1 aggiunta -> Varie diventa quadrato e la nuova è di fianco
  const layout1 = computeDashboardCategoryLayout([...DEFAULT_CATEGORIES, 'Viaggi']);
  assert.deepEqual(
    layout1.map((x) => [x.name, x.spanFull]),
    [
      ['Importanti', false],
      ['Mail', false],
      ['Gaming', false],
      ['Finanza', false],
      ['Varie', false],
      ['Viaggi', false],
    ]
  );

  // 2 aggiunte (anche passate in ordine sparso) -> predefinite prima, Varie torna rettangolare, le 2 custom sotto
  const layout2 = computeDashboardCategoryLayout(['Lavoro', ...DEFAULT_CATEGORIES, 'Viaggi']);
  assert.deepEqual(
    layout2.map((x) => [x.name, x.spanFull]),
    [
      ['Importanti', false],
      ['Mail', false],
      ['Gaming', false],
      ['Finanza', false],
      ['Varie', true],
      ['Lavoro', false],
      ['Viaggi', false],
    ]
  );

  // 3 aggiunte -> Varie quadrato con C1, poi C2+C3 sotto (zero spazi vuoti)
  const layout3 = computeDashboardCategoryLayout([...DEFAULT_CATEGORIES, 'C1', 'C2', 'C3']);
  assert.equal(layout3.every((x) => !x.spanFull), true);
  assert.deepEqual(
    layout3.slice(4).map((x) => x.name),
    ['Varie', 'C1', 'C2', 'C3']
  );

  // Caso con una predefinita rimossa (4 predefinite + 1 custom -> l'unica custom prende tutta la riga finale)
  const layout4B = computeDashboardCategoryLayout(['Importanti', 'Mail', 'Gaming', 'Varie', 'Extra']);
  assert.deepEqual(
    layout4B.map((x) => [x.name, x.spanFull]),
    [
      ['Importanti', false],
      ['Mail', false],
      ['Gaming', false],
      ['Varie', false],
      ['Extra', true],
    ]
  );
});

test('categoryMeta (simboli SVG, emoji iPhone, colori): sanitizzazione, cifratura e merge backup', async () => {
  const cleaned = normalizeCategoryMeta({
    Viaggi: { iconType: 'emoji', iconValue: '✈️', color: '#06B6D4' },
    Lavoro: { iconType: 'svg', iconValue: 'briefcase', color: '#EC4899' },
    Invalida: { iconType: 'svg', iconValue: '<script>', color: 'red' },
    Bandiera: { iconType: 'emoji', iconValue: '🇮🇹', color: '#14b8a6' },
  });

  assert.deepEqual(cleaned.Viaggi, { iconType: 'emoji', iconValue: '✈️', color: '#06b6d4' });
  assert.deepEqual(cleaned.Lavoro, { iconType: 'svg', iconValue: 'briefcase', color: '#ec4899' });
  assert.deepEqual(cleaned.Bandiera, { iconType: 'emoji', iconValue: '🇮🇹', color: '#14b8a6' });
  assert.equal(cleaned.Invalida, undefined);

  const data = createEmptyVaultData();
  data.categories.push('Viaggi', 'Lavoro');
  data.categoryMeta = cleaned;

  const { envelope } = await createEncryptedVault('CatMeta!1', data, FAST_OPTS);
  const serialized = serializeEnvelope(envelope);
  assert.equal(serialized.includes('Viaggi'), false);
  assert.equal(serialized.includes('briefcase'), false);

  const unlocked = await unlockVault(parseAndValidateEnvelope(serialized), 'CatMeta!1');
  assert.deepEqual(unlocked.data.categoryMeta.Viaggi, {
    iconType: 'emoji',
    iconValue: '✈️',
    color: '#06b6d4',
  });
  assert.deepEqual(unlocked.data.categoryMeta.Lavoro, {
    iconType: 'svg',
    iconValue: 'briefcase',
    color: '#ec4899',
  });
  // Categoria non presente in categories viene esclusa dal meta pulito
  assert.equal(unlocked.data.categoryMeta.Bandiera, undefined);

  // Merge: preserva lo stile locale esistente e importa quello delle nuove categorie
  const localBase = createEmptyVaultData();
  localBase.categories.push('Viaggi');
  localBase.categoryMeta = {
    Viaggi: { iconType: 'svg', iconValue: 'plane', color: '#14b8a6' },
  };
  const merged = mergeVaultData(localBase, unlocked.data);
  assert.deepEqual(merged.data.categoryMeta.Viaggi, {
    iconType: 'svg',
    iconValue: 'plane',
    color: '#14b8a6',
  });
  assert.deepEqual(merged.data.categoryMeta.Lavoro, {
    iconType: 'svg',
    iconValue: 'briefcase',
    color: '#ec4899',
  });
});

test('logo fit (contain/cover) e campi comuni del servizio (commonFields): normalizzazione, cifratura e merge', async () => {
  const sampleDataUrl =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

  assert.deepEqual(normalizeIcon({ type: 'custom', dataUrl: sampleDataUrl, fit: 'cover' }), {
    type: 'custom',
    dataUrl: sampleDataUrl,
    fit: 'cover',
  });
  assert.deepEqual(normalizeIcon({ type: 'custom', dataUrl: sampleDataUrl, fit: 'contain' }), {
    type: 'custom',
    dataUrl: sampleDataUrl,
    fit: 'contain',
  });
  // fit non valido viene ignorato mantenendo retrocompatibilità
  assert.deepEqual(normalizeIcon({ type: 'custom', dataUrl: sampleDataUrl, fit: 'stretch' }), {
    type: 'custom',
    dataUrl: sampleDataUrl,
  });

  const data = createEmptyVaultData();
  data.entries.push({
    id: 'svc-common-1',
    title: 'Google Workspace',
    category: 'Mail',
    icon: { type: 'custom', dataUrl: sampleDataUrl, fit: 'cover' },
    commonFields: [
      { id: 'cf-c1', label: 'Codice azienda', value: 'AZ-90210', secret: false },
      { id: 'cf-c2', label: 'PIN amministratore', value: '4455', secret: true },
    ],
    accounts: [
      { id: 'acc-1', label: 'Admin', email: 'admin@esempio.test', password: 'p1', updatedAt: '2026-06-01T10:00:00.000Z' },
      { id: 'acc-2', label: 'Team', email: 'team@esempio.test', password: 'p2', updatedAt: '2026-06-01T10:00:00.000Z' },
    ],
    updatedAt: '2026-06-01T10:00:00.000Z',
  });

  const { envelope } = await createEncryptedVault('Common!2026', data, FAST_OPTS);
  const serialized = serializeEnvelope(envelope);
  assert.equal(serialized.includes('AZ-90210'), false);

  const unlocked = await unlockVault(parseAndValidateEnvelope(serialized), 'Common!2026');
  const restored = unlocked.data.entries[0];
  assert.equal(restored.icon.fit, 'cover');
  assert.equal(restored.commonFields.length, 2);
  assert.equal(restored.commonFields[0].label, 'Codice azienda');
  assert.equal(restored.commonFields[0].value, 'AZ-90210');
  assert.equal(restored.commonFields[1].secret, true);

  // Retrocompatibilità voce legacy senza commonFields
  const legacyData = createEmptyVaultData();
  legacyData.entries.push({
    id: 'svc-legacy',
    title: 'Vecchio Sito',
    category: 'Varie',
    accounts: [{ id: 'acc-l1', email: 'old@esempio.test', password: 'p0', updatedAt: '2026-01-01T10:00:00.000Z' }],
    updatedAt: '2026-01-01T10:00:00.000Z',
  });
  const merged = mergeVaultData(legacyData, unlocked.data);
  const byId = new Map(merged.data.entries.map((e) => [e.id, e]));
  assert.deepEqual(byId.get('svc-legacy').commonFields, []);
  assert.equal(byId.get('svc-common-1').commonFields.length, 2);
});
