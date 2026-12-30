// Kirim notifikasi uji ke SATU perangkat tanpa membuat sinyal publik.
// GOOGLE_APPLICATION_CREDENTIALS=/path/serviceAccount.json node test-push.js [token]
// Tanpa argumen: memakai token yang paling baru terdaftar.
const admin = require('firebase-admin');

admin.initializeApp();

(async () => {
  let token = process.argv[2];
  if (!token) {
    const snap = await admin.firestore().collection('fcm_tokens').orderBy('updatedAt', 'desc').limit(1).get();
    token = snap.docs[0]?.id;
  }
  if (!token) throw new Error('Belum ada token. Klik tombol lonceng di aplikasi dulu.');
  const id = await admin.messaging().send({
    token,
    data: { title: 'Tes Notifikasi', body: 'Push berfungsi.', url: './' },
    webpush: { headers: { Urgency: 'high' } }
  });
  console.log('Terkirim:', id);
})().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
