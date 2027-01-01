import { CONFIG } from './config.js';
import { withAppCheck } from './firebase-appcheck.js';

const DEFAULT_SDK_VERSION = '10.14.1';
const DEFAULT_COL = 'global_ideas';

let fbAppPromise = null;
let firestoreSdkPromise = null;
let authSdkPromise = null;
let activeUnsub = null;
let subGen = 0; // generation counter untuk subscribeGlobalIdeas
let activeAuthUnsub = null;
let cachedUser = null;

export function getGlobalIdeasCollectionName() {
  const raw = String(CONFIG.FIREBASE_GLOBAL_IDEAS_COLLECTION || DEFAULT_COL).trim();
  return raw || DEFAULT_COL;
}

export function isGlobalFirebaseConfigured() {
  const c = CONFIG.FIREBASE_CONFIG;
  return Boolean(c && c.apiKey && c.projectId && c.appId);
}


function getSdkVersion() {
  return String(CONFIG.FIREBASE_SDK_VERSION || DEFAULT_SDK_VERSION).trim() || DEFAULT_SDK_VERSION;
}

async function ensureApp() {
  if (!isGlobalFirebaseConfigured()) {
    throw new Error('Konfigurasi Firebase belum lengkap di js/config.js');
  }
  if (!fbAppPromise) {
    const v = getSdkVersion();
    fbAppPromise = import(`https://www.gstatic.com/firebasejs/${v}/firebase-app.js`).then((mod) => {
      const existing = mod.getApps().find((a) => a.name === '[DEFAULT]');
      return withAppCheck(existing || mod.initializeApp(CONFIG.FIREBASE_CONFIG));
    }).catch((err) => {
      fbAppPromise = null; // gagal: boleh dicoba lagi
      throw err;
    });
  }
  return fbAppPromise;
}

export async function ensureFirestore() {
  const app = await ensureApp();
  if (!firestoreSdkPromise) {
    const v = getSdkVersion();
    firestoreSdkPromise = import(`https://www.gstatic.com/firebasejs/${v}/firebase-firestore.js`).then((sdk) => ({
      sdk,
      db: sdk.getFirestore(app)
    })).catch((err) => {
      firestoreSdkPromise = null; // gagal: boleh dicoba lagi
      throw err;
    });
  }
  return firestoreSdkPromise;
}

async function ensureAuth() {
  const app = await ensureApp();
  if (!authSdkPromise) {
    const v = getSdkVersion();
    authSdkPromise = import(`https://www.gstatic.com/firebasejs/${v}/firebase-auth.js`).then((sdk) => ({
      sdk,
      auth: sdk.getAuth(app)
    })).catch((err) => {
      authSdkPromise = null; // gagal: boleh dicoba lagi
      throw err;
    });
  }
  return authSdkPromise;
}

export function getGlobalIdeasUser() {
  return cachedUser;
}

export async function initGlobalIdeasAuth(onChange) {
  if (!isGlobalFirebaseConfigured()) return null;
  const { sdk, auth } = await ensureAuth();
  if (typeof activeAuthUnsub === 'function') {
    activeAuthUnsub();
    activeAuthUnsub = null;
  }
  cachedUser = auth.currentUser || null;
  activeAuthUnsub = sdk.onAuthStateChanged(auth, (user) => {
    cachedUser = user || null;
    if (typeof onChange === 'function') onChange(cachedUser);
  });
  return activeAuthUnsub;
}


const VALID_IDEA_STATUSES = new Set(['Active', 'Target Hit', 'Stoploss Hit', 'BE', 'Invalid']);

export function normalizeIdeaStatus(raw) {
  const s = String(raw || '').trim();
  return VALID_IDEA_STATUSES.has(s) ? s : 'Active';
}

function normalizeNullableMs(val) {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function mapDocToIdea(docSnap) {
  const d = docSnap.data() || {};
  const status = normalizeIdeaStatus(d.status);
  return {
    id: docSnap.id,
    title: String(d.title || '').trim(),
    description: String(d.description || ''),
    category: String(d.category || 'Crypto'),
    ticker: String(d.ticker || '').trim().toUpperCase(),
    bias: String(d.bias || 'Neutral'),
    entry: d.entry !== undefined && d.entry !== null ? String(d.entry).trim() : '',
    tp: d.tp !== undefined && d.tp !== null ? String(d.tp).trim() : '',
    sl: d.sl !== undefined && d.sl !== null ? String(d.sl).trim() : '',
    status,
    outcomePrice: d.outcomePrice !== undefined && d.outcomePrice !== null ? String(d.outcomePrice).trim() : '',
    outcomeNote: d.outcomeNote !== undefined && d.outcomeNote !== null ? String(d.outcomeNote) : '',
    outcomeSource: d.outcomeSource === 'auto_confirmed' || d.outcomeSource === 'manual' ? d.outcomeSource : '',
    closedAtMs: normalizeNullableMs(d.closedAtMs),
    autoTrack: Boolean(d.autoTrack),
    yahooSymbol: String(d.yahooSymbol || '').trim().toUpperCase(),
    autoCheckFromMs: normalizeNullableMs(d.autoCheckFromMs),
    imageDataUrl: typeof d.imageDataUrl === 'string' ? d.imageDataUrl : '',
    imageMeta: d.imageMeta || null,
    createdAtMs: Number.isFinite(Number(d.createdAtMs)) ? Number(d.createdAtMs) : Date.now(),
    updatedAtMs: Number.isFinite(Number(d.updatedAtMs)) ? Number(d.updatedAtMs) : Number(d.createdAtMs) || Date.now(),
    authorEmail: String(d.authorEmail || '')
  };
}

export async function fetchGlobalIdeas() {
  const { sdk, db } = await ensureFirestore();
  const colRef = sdk.collection(db, getGlobalIdeasCollectionName());
  const q = sdk.query(colRef, sdk.orderBy('createdAtMs', 'desc'));
  const snap = await sdk.getDocs(q);
  return snap.docs.map(mapDocToIdea);
}

export async function subscribeGlobalIdeas(onRows, onError) {
  unsubscribeGlobalIdeas();
  const gen = ++subGen;
  const { sdk, db } = await ensureFirestore();

  if (gen !== subGen) return null;

  const colRef = sdk.collection(db, getGlobalIdeasCollectionName());
  const q = sdk.query(colRef, sdk.orderBy('createdAtMs', 'desc'));
  const unsub = sdk.onSnapshot(
    q,
    (snap) => {
      if (gen !== subGen) return;
      const rows = snap.docs.map(mapDocToIdea);
      if (typeof onRows === 'function') onRows(rows);
    },
    (err) => {
      if (gen !== subGen) return;
      if (typeof onError === 'function') onError(err);
    }
  );
  activeUnsub = unsub;
  return unsub;
}

export function unsubscribeGlobalIdeas() {
  subGen++;
  if (typeof activeUnsub === 'function') {
    try {
      activeUnsub();
    } catch {
      // Abaikan error unsubscribe
    }
    activeUnsub = null;
  }
}

