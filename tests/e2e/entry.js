// Solo per i test: impacchetta l'SDK Firebase in un unico file e lo collega agli emulatori.
import * as app from "firebase/app";
import * as fs from "firebase/firestore";
import * as au from "firebase/auth";

export * from "firebase/app";
export * from "firebase/firestore";
export * from "firebase/auth";

export const getFirestore = (a) => {
  const db = fs.getFirestore(a);
  try { fs.connectFirestoreEmulator(db, "127.0.0.1", 8080); } catch { /* già collegato */ }
  return db;
};
export const getAuth = (a) => {
  const x = au.getAuth(a);
  try { au.connectAuthEmulator(x, "http://127.0.0.1:9099", { disableWarnings: true }); } catch { /* già collegato */ }
  return x;
};
// Il popup di Google non è automatizzabile: nei test si entra con un token finto dell'emulatore.
export const signInWithPopup = (auth) =>
  au.signInWithCredential(auth, au.GoogleAuthProvider.credential(JSON.stringify({ sub: "u-" + window.__EMAIL__, email: window.__EMAIL__, email_verified: true })));
export const setLogLevel = fs.setLogLevel; // nome presente sia in app che in firestore: lo si disambigua
