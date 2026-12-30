import { CONFIG } from './config.js';
import { ensureFirebaseApp, loadFirestoreSdk } from './firebase-client.js';

const DEFAULT_SDK_VERSION = '10.14.1';
const DEFAULT_TOKENS_COL = 'fcm_tokens';

function getSdkVersion() {
  return String(CONFIG.FIREBASE_SDK_VERSION || DEFAULT_SDK_VERSION).trim() || DEFAULT_SDK_VERSION;
}

function getTokensCollectionName() {
  return String(CONFIG.FIREBASE_FCM_TOKENS_COLLECTION || DEFAULT_TOKENS_COL).trim() || DEFAULT_TOKENS_COL;
}

export async function enableNewSignalPushNotifications(onForegroundMessage) {
  if (!('Notification' in window) || !('serviceWorker' in navigator)) {
    return { ok: false, error: 'Browser tidak mendukung push notification.' };
  }

  const vapidKey = String(CONFIG.FIREBASE_VAPID_KEY || '').trim();
  if (!vapidKey || /GANTI_|PASTE_/i.test(vapidKey)) {
    return { ok: false, error: 'FIREBASE_VAPID_KEY belum diisi di config.js.' };
  }

  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    return { ok: false, error: 'Izin notifikasi ditolak oleh pengguna.' };
  }

  const swReg = await navigator.serviceWorker.register('./firebase-messaging-sw.js');
  const app = await ensureFirebaseApp();
  const ver = getSdkVersion();
  const messagingMod = await import(`https://www.gstatic.com/firebasejs/${ver}/firebase-messaging.js`);
  const messaging = messagingMod.getMessaging(app);

  const token = await messagingMod.getToken(messaging, {
    vapidKey,
    serviceWorkerRegistration: swReg
  });

  if (!token) {
    return { ok: false, error: 'Gagal mendapatkan FCM token.' };
  }

  const { db, fs } = await loadFirestoreSdk();
  const tokenRef = fs.doc(db, getTokensCollectionName(), token);
  await fs.setDoc(
    tokenRef,
    {
      token,
      enabled: true,
      userAgent: String(navigator.userAgent || '').slice(0, 120),
      updatedAt: Date.now()
    },
    { merge: true }
  );

  if (typeof onForegroundMessage === 'function') {
    messagingMod.onMessage(messaging, (payload) => {
      onForegroundMessage(payload);
    });
  }

  return { ok: true, token };
}
