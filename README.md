# My-PWA

Raccolta personale di **Progressive Web App (PWA)** progettate per iPhone (iOS) con **massima privacy**: su GitHub viene ospitato esclusivamente il codice dell'interfaccia (vuoto), mentre tutti i dati personali vengono salvati **solo in locale sul dispositivo** (con possibilità di esportazione/importazione manuale per backup o trasferimento su altri dispositivi).

- **Sito pubblicato (GitHub Pages):** https://andek3vin.github.io/My-PWA/
- **Repository GitHub:** https://github.com/AndeK3vin/My-PWA

---

## Struttura delle cartelle

```text
My-PWA/
├── apps/                     # Una cartella indipendente per ogni singola PWA
│   └── test-pwa/             # PWA di prova per testare GitHub Pages, offline e salvataggio locale
│       ├── index.html        # Interfaccia e logica della PWA di test
│       ├── manifest.json     # Configurazione PWA (nome, icona, schermo intero)
│       ├── icon.svg          # Icona dell'app
│       └── sw.js             # Service Worker per la cache e il funzionamento offline
├── _installed_tools/         # [Solo locale, esclusa da Git] MinGit e Node.js portatili
├── index.html                # Pagina indice principale con i link a tutte le PWA
├── AGENTS.md                 # Regole permanenti valide per tutte le chat di questo progetto
├── .gitignore                # File e cartelle esclusi da GitHub (es. _installed_tools/)
├── DOWNLOADS_LOG.md          # Registro degli strumenti esterni scaricati in locale
└── README.md                 # Questa documentazione (sempre aggiornata)
```

---

## Elenco delle PWA

| App | Cartella | Link diretto (HTTPS) | Stato | Descrizione |
| :--- | :--- | :--- | :--- | :--- |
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

Tutte le regole operative, di privacy, stile e standard PWA (caricate automaticamente in ogni chat di questo workspace) sono raccolte nel file **`AGENTS.md`**. In sintesi:

1. **Ordine e pulizia:** struttura ordinata, codice pulito e ben indentato.
2. **README sempre aggiornato:** ogni nuova cartella o PWA va documentata qui e collegata in `index.html`.
3. **Isolamento per app:** ogni PWA vive in una propria sottocartella indipendente sotto `apps/<nome-app>/` e viene sviluppata in una chat dedicata.
4. **Privacy al 100% e backup:** nessun dato personale nel repository; export/import backup obbligatorio in ogni app.
5. **Standard iPhone-first e offline:** safe area iOS, tema chiaro/scuro, versionamento visibile + aggiornamento `sw.js`, zero dipendenze esterne a runtime.
