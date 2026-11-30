// Caricamento dell'SDK Firebase da CDN (con import dinamico, così la versione sta in un solo punto).

import { firebaseConfig, FIREBASE_SDK } from "./firebase-config.js";

const base = `https://www.gstatic.com/firebasejs/${FIREBASE_SDK}`;

export const configurato = () => !/INSERISCI/.test(firebaseConfig.apiKey + firebaseConfig.projectId);

/** Per il partecipante: solo Firestore, senza accesso e senza salvare nulla sul dispositivo. */
export async function avviaFirestore() {
  const [{ initializeApp }, fs] = await Promise.all([
    import(`${base}/firebase-app.js`),
    import(`${base}/firebase-firestore.js`),
  ]);
  const app = initializeApp(firebaseConfig);
  return { db: fs.getFirestore(app), fs };
}

/** Per l'admin: Firestore e Authentication. */
export async function avviaAdmin() {
  const [{ initializeApp }, fs, au] = await Promise.all([
    import(`${base}/firebase-app.js`),
    import(`${base}/firebase-firestore.js`),
    import(`${base}/firebase-auth.js`),
  ]);
  const app = initializeApp(firebaseConfig);
  fs.setLogLevel("silent"); // niente messaggi in console
  return { db: fs.getFirestore(app), auth: au.getAuth(app), fs, au };
}
