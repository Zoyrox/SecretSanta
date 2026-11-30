// Configurazione web di Firebase.
//
// Sostituisci i valori segnaposto con quelli del tuo progetto
// (Console Firebase -> Impostazioni progetto -> Le tue app -> App web -> Configurazione SDK).
// Questi valori NON sono segreti: la sicurezza dipende dalle regole Firestore (firestore.rules).

export const firebaseConfig = {
  apiKey: "INSERISCI_API_KEY",
  authDomain: "INSERISCI_PROJECT_ID.firebaseapp.com",
  projectId: "INSERISCI_PROJECT_ID",
  appId: "INSERISCI_APP_ID",
};

// Versione dell'SDK Firebase caricato da CDN (usata da index.html e admin.html).
export const FIREBASE_SDK = "11.10.0";
