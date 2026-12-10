---
description: Regole permanenti del progetto My-PWA valide per tutte le chat di questo workspace.
---

# Regole del Progetto `My-PWA`

Queste regole si applicano automaticamente a **tutte le chat** aperte in questo workspace.

---

## 1. Stile di comunicazione e approccio

1. **Diretto e sincero:** di' sempre la verità tecnica senza edulcorare rischi, limiti o alternative migliori.
2. **Dritto al punto:** evita complimenti gratuiti, applausi, formule di circostanza o testo riempitivo.
3. **Approccio didattico:** spiega sempre in modo chiaro *cosa* fanno i file e i blocchi di codice che creiamo e *perché* scegliamo una determinata architettura, così che l'utente possa imparare e decidere consapevolmente la direzione del progetto.

---

## 2. Organizzazione del progetto e documentazione

4. **Ordine e pulizia:** mantieni la struttura delle cartelle ordinata, il codice ben indentato, pulito e leggibile.
5. **`README.md` sempre aggiornato:** a ogni aggiunta o modifica rilevante (nuova cartella, nuova PWA, cambio strutturale), aggiorna `README.md` in modo che chiunque possa comprendere l'intero sistema e la funzione di ogni cartella semplicemente leggendolo.
6. **Una cartella indipendente per ogni PWA:** ogni PWA vive in una propria sottocartella isolata dentro `apps/<nome-app>/` (con proprio `index.html`, `manifest.json`, icona e `sw.js`) e va aggiunta come collegamento nella pagina indice principale (`index.html`).
7. **Una chat per ogni app:** lo sviluppo di ogni singola PWA avviene in una chat dedicata; evitare modifiche non richieste ad altre app presenti in `apps/`.

---

## 3. Privacy, sicurezza e standard PWA (iPhone-first)

8. **Zero dati personali nel repository:** non inserire mai password reali, dati sanitari/alimentari personali o chiavi nei file del progetto o nei commit Git. Per i test usare esclusivamente dati fittizi.
9. **Backup Export / Import obbligatorio:** ogni PWA che gestisce dati locali deve includere fin da subito una funzione di esportazione e importazione backup (cifrato per le app con dati sensibili), compatibile con altri telefoni e PC, per proteggersi da eventuali pulizie della memoria di Safari.
10. **Versionamento e aggiornamento cache (`sw.js`):** mostrare sempre il numero di versione nell'interfaccia dell'app (es. `v1.0.0`) e incrementare `CACHE_NAME` nel Service Worker (`sw.js`) a ogni modifica pubblicata, così l'iPhone scarica sempre la versione aggiornata.
11. **Design iPhone-first e 100% offline:** rispettare le *safe area* di iOS (Dynamic Island e barra Home), supportare tema chiaro/scuro automatico (`prefers-color-scheme`), garantire funzionamento completo offline e non caricare script/librerie da CDN esterne a runtime (zero tracciamento e zero dipendenza dalla rete).

---

## 4. Strumenti locali e Git

12. **Strumenti portatili in `_installed_tools/`:** usare esclusivamente gli eseguibili portatili presenti nel progetto (`_installed_tools/git/cmd/git.exe` e `_installed_tools/node/node.exe`), senza installare software a livello di sistema operativo salvo richiesta esplicita. Registrare sempre qualsiasi nuovo download in `DOWNLOADS_LOG.md` e mantenere `_installed_tools/` in `.gitignore`.
