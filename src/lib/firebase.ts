import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import {
  getFirestore,
  collection,
  doc,
  getDocs,
  getDoc,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  onSnapshot,
  writeBatch
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

// Initialize Firebase App (singleton — reused by both Firestore and Firebase Auth)
const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);

// Preserve the provisioned Firestore database ID even when firebase-applet-config.json is refreshed by OAuth setup
const configuredDbId =
  (firebaseConfig as { firestoreDatabaseId?: string }).firestoreDatabaseId ||
  'ai-studio-guardio35bpm-c58c6212-c161-4b84-911a-86e9f9a26a7c';

export const firestore = configuredDbId
  ? getFirestore(app, configuredDbId)
  : getFirestore(app);

export const auth = getAuth(app);

export {
  collection,
  doc,
  getDocs,
  getDoc,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  onSnapshot,
  writeBatch
};

export default app;
