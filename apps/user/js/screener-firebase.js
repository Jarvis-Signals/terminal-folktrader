import { CONFIG } from './config.js';
import { withAppCheck } from './firebase-appcheck.js';

const DEFAULT_SDK_VERSION = '10.14.1';
const DEFAULT_COL = 'screener_snapshot';

let fbAppPromise = null;
let firestoreSdkPromise = null;
let activeSnapUnsub = null;
let snapSubGen = 0; // generation counter untuk subscribeScreenerSnapshot
let activeCfgUnsub = null;
let cfgSubGen = 0;  // generation counter untuk subscribeUniverseConfig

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
      return withAppCheck(existing || mod.initializeApp(CONFIG.FIREBASE_CONFIG));
    }).catch((err) => {
      fbAppPromise = null;
      throw err;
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
    })).catch((err) => {
      firestoreSdkPromise = null;
      throw err;
    });
  }
  return firestoreSdkPromise;
}

export function unsubscribeScreenerSnapshot() {
  snapSubGen++;
  if (typeof activeSnapUnsub === 'function') {
    try {
      activeSnapUnsub();
    } catch {
      // Abaikan error unsubscribe
    }
  }
  activeSnapUnsub = null;
}

export async function subscribeScreenerSnapshot(docId, onData, onError) {
  if (!isScreenerFirebaseConfigured()) return null;
  unsubscribeScreenerSnapshot();
  const gen = ++snapSubGen;
  const { sdk, db } = await ensureFirestore();

  if (gen !== snapSubGen) return null;

  const ref = sdk.doc(db, getScreenerCollectionName(), String(docId));
  const unsub = sdk.onSnapshot(
    ref,
    (snap) => {
      if (gen !== snapSubGen) return;
      onData(snap.exists() ? snap.data() : null);
    },
    (err) => {
      if (gen !== snapSubGen) return;
      if (typeof onError === 'function') onError(err);
    }
  );
  activeSnapUnsub = unsub;
  return unsub;
}

export function unsubscribeUniverseConfig() {
  cfgSubGen++;
  if (typeof activeCfgUnsub === 'function') {
    try {
      activeCfgUnsub();
    } catch {
      // Abaikan error unsubscribe
    }
  }
  activeCfgUnsub = null;
}

export async function subscribeUniverseConfig(onData, onError) {
  if (!isScreenerFirebaseConfigured()) return null;
  unsubscribeUniverseConfig();
  const gen = ++cfgSubGen;
  const { sdk, db } = await ensureFirestore();

  if (gen !== cfgSubGen) return null;

  const ref = sdk.doc(db, getScreenerCollectionName(), 'universe_config');
  const unsub = sdk.onSnapshot(
    ref,
    (snap) => {
      if (gen !== cfgSubGen) return;
      onData(snap.exists() ? snap.data() : null);
    },
    (err) => {
      if (gen !== cfgSubGen) return;
      if (typeof onError === 'function') onError(err);
    }
  );
  activeCfgUnsub = unsub;
  return unsub;
}
