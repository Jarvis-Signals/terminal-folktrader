import { CONFIG } from './config.js';

const DEFAULT_SDK_VERSION = '10.14.1';
const DEFAULT_COL = 'screener_snapshot';

let fbAppPromise = null;
let firestoreSdkPromise = null;
let activeSnapUnsub = null;
let activeCfgUnsub = null;

export function getScreenerCollectionName() {
  const raw = String(CONFIG.FIREBASE_SCREENER_COLLECTION || DEFAULT_COL).trim();
  return raw || DEFAULT_COL;
}

export function isScreenerFirebaseConfigured() {
  const c = CONFIG.FIREBASE_CONFIG;
  return Boolean(c && c.apiKey && c.projectId && c.appId);
}

function getSdkVersion() {
  return String(CONFIG.FIREBASE_SDK_VERSION || DEFAULT_SDK_VERSION).trim() || DEFAULT_SDK_VERSION;
}

async function ensureApp() {
  if (!isScreenerFirebaseConfigured()) {
    throw new Error('Konfigurasi Firebase belum lengkap di js/config.js');
  }
  if (!fbAppPromise) {
    const v = getSdkVersion();
    fbAppPromise = import(`https://www.gstatic.com/firebasejs/${v}/firebase-app.js`).then((mod) => {
      const existing = mod.getApps().find((a) => a.name === '[DEFAULT]');
      return existing || mod.initializeApp(CONFIG.FIREBASE_CONFIG);
    });
  }
  return fbAppPromise;
}

async function ensureFirestore() {
  const app = await ensureApp();
  if (!firestoreSdkPromise) {
    const v = getSdkVersion();
    firestoreSdkPromise = import(`https://www.gstatic.com/firebasejs/${v}/firebase-firestore.js`).then((sdk) => ({
      sdk,
      db: sdk.getFirestore(app)
    }));
  }
  return firestoreSdkPromise;
}

export async function subscribeScreenerSnapshot(docId, onData, onError) {
  if (!isScreenerFirebaseConfigured()) return null;
  const { sdk, db } = await ensureFirestore();
  if (typeof activeSnapUnsub === 'function') {
    activeSnapUnsub();
    activeSnapUnsub = null;
  }
  const ref = sdk.doc(db, getScreenerCollectionName(), String(docId));
  activeSnapUnsub = sdk.onSnapshot(
    ref,
    (snap) => {
      onData(snap.exists() ? snap.data() : null);
    },
    (err) => {
      if (typeof onError === 'function') onError(err);
    }
  );
  return activeSnapUnsub;
}

export async function subscribeUniverseConfig(onData, onError) {
  if (!isScreenerFirebaseConfigured()) return null;
  const { sdk, db } = await ensureFirestore();
  if (typeof activeCfgUnsub === 'function') {
    activeCfgUnsub();
    activeCfgUnsub = null;
  }
  const ref = sdk.doc(db, getScreenerCollectionName(), 'universe_config');
  activeCfgUnsub = sdk.onSnapshot(
    ref,
    (snap) => {
      onData(snap.exists() ? snap.data() : null);
    },
    (err) => {
      if (typeof onError === 'function') onError(err);
    }
  );
  return activeCfgUnsub;
}
