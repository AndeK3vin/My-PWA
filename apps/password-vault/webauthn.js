/**
 * PW Vault — Modulo WebAuthn + estensione PRF (Face ID / Touch ID / Windows Hello).
 *
 * Usa le Passkey di piattaforma (Secure Enclave su iPhone) con estensione crittografica `prf`
 * per derivare un segreto a 256 bit senza mai salvare alcuna chiave utilizzabile in chiaro.
 */

import { bytesToBase64, base64ToBytes } from './crypto.js';

export class WebAuthnPrfError extends Error {
  /**
   * @param {string} message
   * @param {'UNSUPPORTED' | 'PRF_UNSUPPORTED' | 'CANCELLED' | 'NEEDS_SECOND_STEP' | 'FAILED'} code
   * @param {object} [meta]
   */
  constructor(message, code, meta = null) {
    super(message);
    this.name = 'WebAuthnPrfError';
    this.code = code;
    this.meta = meta;
  }
}

export function isWebAuthnAvailable() {
  return Boolean(
    typeof window !== 'undefined' &&
      window.isSecureContext &&
      window.PublicKeyCredential &&
      navigator.credentials &&
      typeof navigator.credentials.create === 'function' &&
      typeof navigator.credentials.get === 'function'
  );
}

export async function isPlatformBiometricsAvailable() {
  if (!isWebAuthnAvailable()) return false;
  try {
    if (typeof window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAsync === 'function') {
      return await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAsync();
    }
    if (typeof window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable === 'function') {
      return await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
    }
  } catch {
    // Fallback
  }
  return true;
}

function randomBytes(length) {
  return window.crypto.getRandomValues(new Uint8Array(length));
}

function extractPrfFirstBytes(credential) {
  if (!credential || typeof credential.getClientExtensionResults !== 'function') {
    return { enabled: false, bytes: null };
  }
  const ext = credential.getClientExtensionResults();
  const prf = ext && ext.prf ? ext.prf : null;
  const first = prf && prf.results && prf.results.first ? prf.results.first : null;

  if (first) {
    const view =
      first instanceof Uint8Array
        ? new Uint8Array(first)
        : ArrayBuffer.isView(first)
          ? new Uint8Array(first.buffer, first.byteOffset, first.byteLength)
          : new Uint8Array(first);
    if (view.byteLength >= 16) {
      return { enabled: true, bytes: new Uint8Array(view) };
    }
  }

  return {
    enabled: Boolean(prf && prf.enabled),
    bytes: null,
  };
}

/**
 * Crea una Passkey di piattaforma (Face ID su iPhone) con estensione PRF.
 * Nota iOS Safari: `create()` può restituire subito `results.first` oppure solo `prf.enabled: true`.
 * Nel secondo caso lancia `NEEDS_SECOND_STEP` con i metadati già pronti così l'UI chiede
 * un secondo tocco utente pulito per `authenticateFaceIdPrf()` (evitando scadenza user-gesture su iOS).
 */
export async function registerFaceIdPrf(rpId = window.location.hostname) {
  if (!isWebAuthnAvailable()) {
    throw new WebAuthnPrfError(
      'Face ID / WebAuthn non è disponibile in questo browser o contesto.',
      'UNSUPPORTED'
    );
  }

  const challenge = randomBytes(32);
  const userId = randomBytes(16);
  const prfSalt = randomBytes(32);
  const prfSaltBase64 = bytesToBase64(prfSalt);

  let credential;
  try {
    credential = await navigator.credentials.create({
      publicKey: {
        rp: {
          name: 'PW Vault',
          id: rpId,
        },
        user: {
          id: userId,
          name: 'pw-vault-local',
          displayName: 'PW Vault (Face ID)',
        },
        challenge,
        pubKeyCredParams: [
          { type: 'public-key', alg: -7 },   // ES256
          { type: 'public-key', alg: -257 }, // RS256
        ],
        authenticatorSelection: {
          authenticatorAttachment: 'platform',
          residentKey: 'required',
          userVerification: 'required',
        },
        timeout: 60000,
        attestation: 'none',
        extensions: {
          prf: {
            eval: {
              first: prfSalt,
            },
          },
        },
      },
    });
  } catch (err) {
    if (err && (err.name === 'NotAllowedError' || err.name === 'AbortError')) {
      throw new WebAuthnPrfError('Operazione Face ID annullata.', 'CANCELLED');
    }
    throw new WebAuthnPrfError(
      `Impossibile registrare Face ID: ${err?.message || 'errore sconosciuto'}.`,
      'FAILED'
    );
  }

  if (!credential || !credential.rawId) {
    throw new WebAuthnPrfError('Credenziale Face ID non restituita dal dispositivo.', 'FAILED');
  }

  const credentialIdBase64 = bytesToBase64(new Uint8Array(credential.rawId));
  const { enabled, bytes } = extractPrfFirstBytes(credential);

  if (bytes) {
    return {
      credentialIdBase64,
      rpId,
      prfSaltBase64,
      prfSecretBytes: bytes,
    };
  }

  // Se il browser non ha restituito `results.first` in create(), segnaliamo lo step 2 (get())
  // con un tocco utente pulito, così Safari iOS non blocca la chiamata per user-gesture scaduta.
  if (enabled) {
    throw new WebAuthnPrfError(
      'Passkey creata. Conferma con un secondo Face ID per collegarla alla cassaforte.',
      'NEEDS_SECOND_STEP',
      { credentialIdBase64, rpId, prfSaltBase64 }
    );
  }

  // Alcuni WebKit omettono `prf.enabled` in create() ma supportano comunque eval in get():
  // offriamo lo step 2 per verificarlo sul campo in modo definitivo.
  throw new WebAuthnPrfError(
    'Passkey creata. Tocca per completare la verifica Face ID.',
    'NEEDS_SECOND_STEP',
    { credentialIdBase64, rpId, prfSaltBase64 }
  );
}

/**
 * Richiede Face ID (WebAuthn get + PRF) e restituisce il segreto crittografico a 256 bit.
 */
export async function authenticateFaceIdPrf({ credentialIdBase64, rpId, prfSaltBase64 }) {
  if (!isWebAuthnAvailable()) {
    throw new WebAuthnPrfError('Face ID / WebAuthn non disponibile.', 'UNSUPPORTED');
  }

  const challenge = randomBytes(32);
  const credentialIdBytes = base64ToBytes(credentialIdBase64);
  const prfSaltBytes = base64ToBytes(prfSaltBase64);

  let assertion;
  try {
    assertion = await navigator.credentials.get({
      publicKey: {
        challenge,
        rpId,
        userVerification: 'required',
        timeout: 60000,
        allowCredentials: [
          {
            type: 'public-key',
            id: credentialIdBytes,
            transports: ['internal'],
          },
        ],
        extensions: {
          prf: {
            eval: {
              first: prfSaltBytes,
            },
          },
        },
      },
    });
  } catch (err) {
    if (err && (err.name === 'NotAllowedError' || err.name === 'AbortError')) {
      throw new WebAuthnPrfError('Verifica Face ID annullata.', 'CANCELLED');
    }
    throw new WebAuthnPrfError(
      `Verifica Face ID non riuscita: ${err?.message || 'errore sconosciuto'}.`,
      'FAILED'
    );
  }

  const { bytes } = extractPrfFirstBytes(assertion);
  if (!bytes) {
    throw new WebAuthnPrfError(
      'Questo browser o versione di iOS non supporta la derivazione chiave Face ID (WebAuthn PRF) in questa modalità. Puoi continuare a usare normalmente la Master Password.',
      'PRF_UNSUPPORTED'
    );
  }

  return bytes;
}
