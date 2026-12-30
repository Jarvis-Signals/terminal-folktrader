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

function maskAdminEmail(email) {
  const raw = String(email || '').trim();
  if (!raw || !raw.includes('@')) return 'admin';
  const [local, domain] = raw.split('@');
  const safeLocal = local.length <= 2
    ? `${local.slice(0, 1)}***`
    : `${local.slice(0, 2)}***`;
  const dotIdx = domain.lastIndexOf('.');
  const safeDomain = dotIdx > 0
    ? `${domain.slice(0, 1)}***${domain.slice(dotIdx)}`
    : `${domain.slice(0, 1)}***`;
  return `${safeLocal}@${safeDomain}`;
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

export async function signInGlobalIdeasAdmin(email, password) {
  const { sdk, auth } = await ensureAuth();
  const cred = await sdk.signInWithEmailAndPassword(auth, email, password);
  cachedUser = cred.user || null;
  return cachedUser;
}

export async function signOutGlobalIdeasAdmin() {
  const { sdk, auth } = await ensureAuth();
  await sdk.signOut(auth);
  cachedUser = null;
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

export async function createGlobalIdea(payload) {
  const { sdk, db } = await ensureFirestore();
  const now = Date.now();
  const colRef = sdk.collection(db, getGlobalIdeasCollectionName());
  const status = normalizeIdeaStatus(payload.status);
  const isClosed = status !== 'Active';
  const autoTrack = Boolean(payload.autoTrack) && String(payload.bias || 'Neutral') !== 'Neutral';
  const yahooSymbol = String(payload.yahooSymbol || '').trim().toUpperCase();
  const docData = {
    title: String(payload.title || '').trim(),
    description: String(payload.description || '').trim(),
    category: String(payload.category || 'Crypto'),
    ticker: String(payload.ticker || '').trim().toUpperCase(),
    bias: String(payload.bias || 'Neutral'),
    entry: String(payload.entry || '').trim(),
    tp: String(payload.tp || '').trim(),
    sl: String(payload.sl || '').trim(),
    status,
    outcomePrice: isClosed ? String(payload.outcomePrice || '').trim() : '',
    outcomeNote: isClosed ? String(payload.outcomeNote || '').trim() : '',
    outcomeSource: isClosed
      ? (payload.outcomeSource === 'auto_confirmed' ? 'auto_confirmed' : 'manual')
      : '',
    closedAtMs: isClosed ? (normalizeNullableMs(payload.closedAtMs) || now) : null,
    autoTrack,
    yahooSymbol,
    autoCheckFromMs: autoTrack ? (normalizeNullableMs(payload.autoCheckFromMs) || now) : null,
    imageDataUrl: typeof payload.imageDataUrl === 'string' ? payload.imageDataUrl : '',
    imageMeta: payload.imageMeta || null,
    createdAtMs: now,
    updatedAtMs: now,
    authorEmail: maskAdminEmail(cachedUser?.email)
  };
  const ref = await sdk.addDoc(colRef, docData);
  return { id: ref.id, ...docData };
}

export async function updateGlobalIdea(id, payload) {
  const { sdk, db } = await ensureFirestore();
  const ref = sdk.doc(db, getGlobalIdeasCollectionName(), String(id));
  const now = Date.now();
  const status = normalizeIdeaStatus(payload.status);
  const isClosed = status !== 'Active';
  const autoTrack = Boolean(payload.autoTrack) && String(payload.bias || 'Neutral') !== 'Neutral';
  const yahooSymbol = String(payload.yahooSymbol || '').trim().toUpperCase();
  const docData = {
    title: String(payload.title || '').trim(),
    description: String(payload.description || '').trim(),
    category: String(payload.category || 'Crypto'),
    ticker: String(payload.ticker || '').trim().toUpperCase(),
    bias: String(payload.bias || 'Neutral'),
    entry: String(payload.entry || '').trim(),
    tp: String(payload.tp || '').trim(),
    sl: String(payload.sl || '').trim(),
    status,
    outcomePrice: isClosed ? String(payload.outcomePrice || '').trim() : '',
    outcomeNote: isClosed ? String(payload.outcomeNote || '').trim() : '',
    outcomeSource: isClosed
      ? (payload.outcomeSource === 'auto_confirmed' ? 'auto_confirmed' : 'manual')
      : '',
    closedAtMs: isClosed ? (normalizeNullableMs(payload.closedAtMs) || now) : null,
    autoTrack,
    yahooSymbol,
    autoCheckFromMs: autoTrack ? (normalizeNullableMs(payload.autoCheckFromMs) || now) : null,
    imageDataUrl: typeof payload.imageDataUrl === 'string' ? payload.imageDataUrl : '',
    imageMeta: payload.imageMeta || null,
    updatedAtMs: now
  };
  await sdk.updateDoc(ref, docData);
  return { id: String(id), ...docData };
}

export async function updateGlobalIdeaOutcome(id, patch = {}) {
  const { sdk, db } = await ensureFirestore();
  const ref = sdk.doc(db, getGlobalIdeasCollectionName(), String(id));
  const now = Date.now();
  const status = normalizeIdeaStatus(patch.status);
  const isClosed = status !== 'Active';
  const docData = {
    status,
    outcomePrice: isClosed ? String(patch.outcomePrice || '').trim() : '',
    outcomeNote: isClosed ? String(patch.outcomeNote || '').trim() : '',
    outcomeSource: isClosed
      ? (patch.outcomeSource === 'auto_confirmed' ? 'auto_confirmed' : 'manual')
      : '',
    closedAtMs: isClosed ? (normalizeNullableMs(patch.closedAtMs) || now) : null,
    updatedAtMs: now
  };
  await sdk.updateDoc(ref, docData);
  return { id: String(id), ...docData };
}

export async function deleteGlobalIdea(id) {
  const { sdk, db } = await ensureFirestore();
  const ref = sdk.doc(db, getGlobalIdeasCollectionName(), String(id));
  const updates = await sdk.getDocs(sdk.collection(ref, 'updates'));
  const refs = [...updates.docs.map((d) => d.ref), ref];
  for (let i = 0; i < refs.length; i += 500) {
    const batch = sdk.writeBatch(db);
    refs.slice(i, i + 500).forEach((r) => batch.delete(r));
    await batch.commit();
  }
}
