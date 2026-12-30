/**
 * Firebase App Check (reCAPTCHA Enterprise).
 * Aktif hanya bila CONFIG.FIREBASE_APPCHECK_SITE_KEY diisi.
 */
import { CONFIG } from './config.js';

let appCheckPromise = null;

export function withAppCheck(app) {
  const siteKey = String(CONFIG.FIREBASE_APPCHECK_SITE_KEY || '').trim();
  if (!siteKey) return Promise.resolve(app);
  if (!appCheckPromise) {
    const ver = CONFIG.FIREBASE_SDK_VERSION || '10.14.1';
    appCheckPromise = import(`https://www.gstatic.com/firebasejs/${ver}/firebase-app-check.js`)
      .then((mod) => {
        mod.initializeAppCheck(app, {
          provider: new mod.ReCaptchaEnterpriseProvider(siteKey),
          isTokenAutoRefreshEnabled: true
        });
      })
      .catch((err) => {
        appCheckPromise = null;
        console.warn('App Check gagal dimuat:', err);
      });
  }
  return appCheckPromise.then(() => app);
}
