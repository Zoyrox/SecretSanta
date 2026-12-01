# Secret Santa

Sito per il Secret Santa di un gruppo di lavoro (da 3 a 12 persone), tutto in italiano e pensato prima per il telefono. I colleghi lo aprono da WhatsApp, inseriscono il codice personale, aprono un pacco regalo e scoprono a chi fare il regalo.

- Solo HTML, CSS e JavaScript (moduli ES), nessun framework e nessuna fase di build.
- SDK Firebase caricato da CDN. Hosting su GitHub Pages. Piano gratuito Firebase (Spark): Firestore e Authentication, nessuna Cloud Function.
- Due pagine: `index.html` per i partecipanti, `admin.html` per l'organizzatore.

## Come funziona, in breve

1. L'organizzatore entra in `admin.html` con Google, crea l'edizione e inserisce i partecipanti (nome e telefono).
2. Preme «Estrai». L'estrazione avviene nel suo browser; gli abbinamenti non vengono mai mostrati, nemmeno a lui, né scritti in console.
3. Per ogni persona preme «Invia su WhatsApp»: si apre WhatsApp con il messaggio già scritto (saluto, link, codice personale, avviso monouso) e lui preme Invia.
4. Il partecipante apre il link, scrive il codice, legge l'avviso, tocca «Scopri» e poi il pacco. Il codice viene consumato solo in quel momento.

## Sicurezza: cosa protegge cosa

La sicurezza dipende solo dalle regole Firestore (`firestore.rules`), non dal nascondere pagine o configurazione. La configurazione web di Firebase (`js/firebase-config.js`) non è un segreto.

- L'accesso admin è consentito solo all'account Google con email verificata uguale a quella scritta nelle regole. Un altro account vede «Account non autorizzato» e le regole gli negano ogni dato.
- Partecipanti, telefoni, codici da inviare e abbinamenti sono leggibili solo dall'admin.
- Ogni codice è un documento il cui ID è lo SHA-256 del codice. Il nome del destinatario è cifrato con AES-GCM, con chiave derivata dal codice (PBKDF2). Senza il codice il nome non si legge.
- Il partecipante può solo cambiare `used` da `false` a `true`, impostando `usedAt` all'ora del server. Può leggere il documento solo dopo averlo consumato ed entro 2 minuti. Quindi nessuno legge senza che il codice risulti usato, e un secondo utilizzo fallisce.
- Budget, data e luogo stanno in un documento separato (`events/<id casuale>`), leggibile conoscendone l'ID ma non elencabile.
- Gli abbinamenti salvati per l'admin (servono per «Nuovo codice») sono offuscati, non in chiaro nella console Firebase.

**Limite da conoscere.** Chi è proprietario del progetto Firebase può tecnicamente recuperare gli abbinamenti (ha accesso al database e quindi ai codici e ai dati offuscati). Va bene per l'uso previsto: l'uso normale del pannello non li rivela mai. Se vuoi giocare ad armi pari, non andare a guardare il database.

**Messaggi di errore.** Per le regole, un codice inesistente e uno già usato sono indistinguibili (altrimenti si potrebbe verificare l'esistenza dei codici). Il sito dice quindi «scritto male oppure già usato».

**Rileggere entro 2 minuti.** Se la rete cade dopo il consumo, il nome si può rileggere per 2 minuti con lo stesso codice. Dopo servono «Nuovo codice» dal pannello.

**Nulla sul dispositivo.** Il partecipante non salva il risultato (niente localStorage, sessionStorage, IndexedDB nostri). L'SDK Firebase tiene da solo un piccolo database «heartbeat» con la data dell'ultimo avvio: non contiene dati del gioco.

## Configurazione di Firebase (passo per passo)

1. Vai su <https://console.firebase.google.com> e crea un progetto (puoi disattivare Google Analytics).
2. **Firestore**: Compilazione → Firestore Database → Crea database. Scegli una regione europea (per esempio `eur3` o `europe-west`) e la modalità di produzione.
3. **Authentication**: Compilazione → Authentication → Inizia → Metodo di accesso → abilita **Google** e scegli un'email di assistenza.
4. **Domini autorizzati**: Authentication → Impostazioni → Domini autorizzati → Aggiungi dominio. Inserisci il dominio di GitHub Pages, per esempio `nomeutente.github.io` (solo il dominio, senza `/nome-repository`). `localhost` è già presente per le prove in locale.
5. **App web**: Impostazioni progetto (ingranaggio) → Le tue app → icona `</>` → registra l'app. Copia l'oggetto `firebaseConfig`.
6. Apri `js/firebase-config.js` e sostituisci i segnaposto `INSERISCI_...` con i valori copiati (`apiKey`, `authDomain`, `projectId`, `appId`).
7. **Regole**: Firestore Database → Regole. Incolla il contenuto di `firestore.rules` e **sostituisci `ADMIN_EMAIL_QUI` con la tua email Google** (resta solo nella console, non nel repository pubblico). Premi Pubblica.

## Pubblicazione su GitHub Pages

1. Fai il push del repository su GitHub (deve contenere `js/firebase-config.js` compilato: non è un segreto).
2. Repository → Settings → Pages → Source: «Deploy from a branch», branch `main`, cartella `/ (root)`.
3. Dopo un minuto il sito è su `https://nomeutente.github.io/nome-repository/`. L'admin è su `.../admin.html`.
4. Controlla che il dominio `nomeutente.github.io` sia tra i domini autorizzati di Authentication (passo 4 sopra).

Il repository non contiene nomi, numeri di telefono, la tua email o codici: tutto questo vive solo in Firestore.

## Uso (organizzatore)

1. Apri `admin.html` → «Accedi con Google».
2. «Nuova edizione»: nome, anno, budget, data, ora e luogo. Le edizioni sono archiviate per anno; quelle passate restano consultabili in sola lettura e non mostrano mai gli abbinamenti. Puoi copiare i partecipanti dall'edizione precedente.
3. Aggiungi i partecipanti (anche tu, se partecipi). Il numero viene normalizzato in formato internazionale (si aggiunge `+39` se manca) e ti viene mostrato per controllo prima di salvare.
4. Scegli se «Vieta scambi reciproci» (se A regala a B, B non regala ad A) e premi «Estrai». Servono almeno 3 persone.
5. Per ogni persona: «Invia su WhatsApp» (premi tu Invia). «Messaggio per il gruppo» apre WhatsApp con link e spiegazione, senza codici.
6. Nella lista vedi per ognuno se il codice è «non ancora usato» oppure «usato il … alle …». Non vedi mai l'abbinamento.
7. Se qualcuno perde il nome: «Nuovo codice» annulla il vecchio e ne crea uno che mostra lo stesso abbinamento, senza farlo vedere a te.
8. «Verifica estrazione» controlla, nel tuo browser, che ognuno regali a una persona diversa e riceva da una sola, che nessuno abbia estratto se stesso, che non ci siano scambi reciproci (se li avevi vietati) e che ogni codice mostrerà il nome giusto. Mostra solo l'esito, mai chi regala a chi.
9. «Ha estratto me?» è un'eccezione per te che partecipi: scegli chi sei tu e quale persona controllare, e ti dice solo sì o no (più se ha già aperto il codice). Se è sì, saprai chi ti fa il regalo; se è no, non scopri nulla di più. Non rivela nessun altro abbinamento, ma nulla ti impedisce di controllare più persone una dopo l'altra: usalo solo per il caso che ti interessa.
10. «Rifai estrazione» chiede conferma, ti dice quante persone hanno già aperto il codice, annulla tutti i vecchi codici ed estrae di nuovo.
11. Se aggiungi, rimuovi o rinomini qualcuno dopo l'estrazione, il pannello avvisa che va rifatta tutta e blocca l'invio dei codici finché non l'hai fatto. Cambiare solo il telefono non richiede di rifare.

## Personalizzare la scena della collega

I fotogrammi sono in `assets/`: A legge la lista (di spalle), B alza gli occhi, C lista a metà rotazione, D lista girata e vuota. Il nome è testo HTML sovrapposto al foglio, mai disegnato nell'immagine.

Tutto si regola con variabili CSS all'inizio di `css/partecipante.css`:

- `--fa-x`, `--fa-y`, `--fa-s` (e `--fb-…`, `--fc-…`, `--fd-…`): spostamento e scala di ogni fotogramma, per eliminare eventuali salti.
- `--nome-sinistra`, `--nome-alto`, `--nome-larghezza`, `--nome-altezza`: posizione del nome sul foglio.
- `--nome-dimensione-max`, `--nome-colore`, `--nome-font`: dimensione massima, colore e carattere.

Il nome si rimpicciolisce da solo, o va a capo, finché sta nel foglio. Con `prefers-reduced-motion` si salta direttamente alla scena finale con il nome. Se le immagini mancano compare una lista disegnata in CSS.

## Test (solo sviluppo)

Nella cartella `tests`:

```
npm install
npm run test:draw     # estrazione da 3 a 12 persone, con e senza divieto di reciproci; codici, cifratura, telefoni
npm run test:rules    # regole Firestore con l'emulatore (serve Java)
npm run test:e2e      # pagine vere nel browser contro gli emulatori Firestore e Auth
```

I test non servono per pubblicare il sito. `node_modules` non va nel repository.

## Cosa non è stato verificato

Dettagli sull'ultima verifica sono nella conversazione di consegna. In sintesi, non verificabili da qui: il caricamento dell'SDK dal CDN reale `gstatic.com` (nei test è sostituito da un bundle locale della stessa versione), il popup di accesso Google reale (nei test si usa un token finto dell'emulatore), il tuo progetto Firebase e GitHub Pages reali, l'apertura vera di WhatsApp su telefono, il carattere a mano «Caveat» da Google Fonts (nei test c'è un carattere di riserva) e la prova su telefoni fisici.
