# My-PWA

Raccolta personale di **Progressive Web App (PWA)** progettate per iPhone (iOS) con **massima privacy**: su GitHub viene ospitato esclusivamente il codice dell'interfaccia (vuoto), mentre tutti i dati personali vengono salvati **solo in locale sul dispositivo** (con possibilità di esportazione/importazione manuale per backup o trasferimento su altri dispositivi).

- **Sito pubblicato (GitHub Pages):** https://andek3vin.github.io/My-PWA/
- **Repository GitHub:** https://github.com/AndeK3vin/My-PWA

---

## Struttura delle cartelle

```text
My-PWA/
├── apps/                     # Una cartella indipendente per ogni singola PWA
│   ├── password-vault/       # PW Vault — gestore password personale cifrato (AES-256-GCM)
│   │   ├── index.html        # Interfaccia iPhone-first + CSP restrittiva
│   │   ├── styles.css        # Temi Apple-style (Monocromatico/Oro/Smeraldo/Indaco), Glass e animazioni
│   │   ├── app.js            # Logica applicativa, auto-lock, Trova, categorie con simboli/emoji, aspetto, backup
│   │   ├── brand-icons.js    # Libreria offline 55+ loghi SVG + processore loghi personalizzati
│   │   ├── crypto.js         # Motore crittografico puro (PBKDF2-SHA256 + AES-256-GCM + KEK/DEK + slot Face ID PRF)
│   │   ├── webauthn.js       # Modulo WebAuthn + estensione PRF per sblocco rapido con Face ID su iOS
│   │   ├── storage.js        # Persistenza cifrata su IndexedDB, preferenze aspetto e stato backup/lockout
│   │   ├── manifest.json     # Configurazione PWA (PW Vault, standalone, icone)
│   │   ├── sw.js             # Service Worker 100% offline (pw-vault-v1.10.1) con bypass cache HTTP e banner aggiornamento
│   │   ├── icon.svg          # Icona vettoriale Monocromatico Titanio
│   │   ├── icon-180.png      # Icona Apple Touch 180x180 predefinita per schermata Home iOS
│   │   ├── icon-512.png      # Icona PWA 512x512 predefinita
│   │   ├── icon-*-180.png    # Varianti icona app 180x180 (Monocromatico, Titanio & Oro, Smeraldo, Indaco)
│   │   └── tests/            # Suite di test automatici del motore crittografico (Node.js)
│   └── test-pwa/             # PWA di prova per testare GitHub Pages, offline e salvataggio locale
│       ├── index.html        # Interfaccia e logica della PWA di test
│       ├── manifest.json     # Configurazione PWA (nome, icona, schermo intero)
│       ├── icon.svg          # Icona dell'app
│       └── sw.js             # Service Worker per la cache e il funzionamento offline
├── _installed_tools/         # [Solo locale, esclusa da Git] MinGit e Node.js portatili
├── index.html                # Pagina indice principale con i link a tutte le PWA
├── AGENTS.md                 # [Solo locale, escluso da Git] Regole permanenti delle chat AI
├── .gitignore                # File e cartelle esclusi da GitHub (es. _installed_tools/)
├── DOWNLOADS_LOG.md          # Registro degli strumenti esterni scaricati in locale
└── README.md                 # Questa documentazione (sempre aggiornata)
```

---

## Elenco delle PWA

| App | Cartella | Link diretto (HTTPS) | Stato | Descrizione |
| :--- | :--- | :--- | :--- | :--- |
| **PW Vault** | `apps/password-vault/` | `https://andek3vin.github.io/My-PWA/apps/password-vault/` | Attiva (`v1.10.1`) | Gestore password personale cifrato in locale (`PBKDF2` + `AES-256-GCM`, `KEK/DEK`), con sblocco rapido Face ID, tema predefinito e nuova icona Monocromatico Titanio (con 4 palette, selettore indipendente **Icona app**, modalità Chiaro/Scuro/Auto, effetto Glass, animazioni e modali iOS Sheet con chiusura swipe-down configurabili in Aspetto & Stile), tipografia uniforme con titoli in evidenza e sottotitoli corsivi leggeri, dashboard categorie dinamiche (5 predefinite + nuove categorie personalizzabili con 24 simboli SVG o emoji iPhone posizionate automaticamente sotto), selettore categoria con simboli, 55+ loghi servizi offline in ordine alfabetico con rimozione rapida + loghi da foto cifrati, barra 50/50 `Tutte / Preferiti`, editor multi-account a riquadri, selettore email rapide, ricerca, duplicati, auto-distruzione locale opzionale e backup `.vault.json` completo. |
| **Test PWA** | `apps/test-pwa/` | `https://andek3vin.github.io/My-PWA/apps/test-pwa/` | Attiva (test) | App di prova per verificare pubblicazione HTTPS, installazione in Home e storage locale offline. |

*(Le prossime app — come la gestione password e la dieta — verranno aggiunte ognuna in una propria sottocartella dentro `apps/`.)*

---

## Come installare una PWA su iPhone

1. Apri **Safari** sul tuo iPhone e vai all'indirizzo HTTPS dell'app (oppure parti dall'indice `https://andek3vin.github.io/My-PWA/`).
2. Tocca il pulsante **Condividi** (icona quadrato con freccia verso l'alto) in basso.
3. Scorri e seleziona **Aggiungi alla schermata Home** → **Aggiungi**.
4. Da quel momento l'app apparirà come una normale icona nella Home e si aprirà a schermo intero, funzionando anche offline.

---

## Ambiente di sviluppo locale (PC Windows)

Gli strumenti necessari allo sviluppo sono installati in formato **portatile** in `_installed_tools/` (non modificano Windows e non vengono caricati su GitHub):
- **Git portatile:** `_installed_tools/git/cmd/git.exe`
- **Node.js LTS portatile:** `_installed_tools/node/node.exe`

Per tutti i dettagli su versioni, URL e rimozione, vedi `DOWNLOADS_LOG.md`.

---

## Regole del progetto

1. **Ordine e pulizia:** struttura ordinata, codice pulito e ben indentato.
2. **README sempre aggiornato:** ogni nuova cartella o PWA va documentata qui e collegata in `index.html`.
3. **Isolamento per app:** ogni PWA vive in una propria sottocartella indipendente sotto `apps/<nome-app>/` e viene sviluppata in una chat dedicata.
4. **Privacy al 100% e backup:** nessun dato personale nel r