const { onDocumentCreated } = require('firebase-functions/v2/firestore');
const admin = require('firebase-admin');

admin.initializeApp();

exports.notifyOnNewSignal = onDocumentCreated('signals/{signalId}', async (event) => {
  const snap = event.data;
  if (!snap) return;

  const data = snap.data() || {};
  const ticker = String(data.Ticker || data.YahooSymbol || 'SAHAM').toUpperCase();
  const entry = data.Entry ? `Entry: ${data.Entry}` : '';
  const tp = data.TP ? `TP: ${data.TP}` : '';
  const sl = data.SL ? `SL: ${data.SL}` : '';
  const detailParts = [entry, tp, sl].filter(Boolean).join(' • ');

  const tokensSnap = await admin.firestore()
    .collection('fcm_tokens')
    .where('enabled', '==', true)
    .get();

  if (tokensSnap.empty) return;

  const tokens = [];
  tokensSnap.forEach((doc) => {
    const t = doc.data()?.token;
    if (t) tokens.push(t);
  });

  if (tokens.length === 0) return;

  // Data-only: notifikasi ditampilkan oleh service worker (mencegah dobel)
  const message = {
    data: {
      title: `Sinyal Baru: ${ticker}`,
      body: detailParts || 'Sinyal baru telah ditambahkan. Buka terminal untuk detailnya.',
      signalId: event.params.signalId,
      ticker,
      url: './'
    },
    webpush: { headers: { Urgency: 'high' } }
  };

  const invalidCodes = [
    'messaging/invalid-registration-token',
    'messaging/registration-token-not-registered'
  ];
  const tokensCol = admin.firestore().collection('fcm_tokens');

  // Batas sendEachForMulticast: 500 token per panggilan
  for (let i = 0; i < tokens.length; i += 500) {
    const batch = tokens.slice(i, i + 500);
    const response = await admin.messaging().sendEachForMulticast({ ...message, tokens: batch });

    // Bersihkan token yang sudah tidak valid / kedaluwarsa
    await Promise.all(
      response.responses.map((res, idx) =>
        !res.success && invalidCodes.includes(res.error?.code) ? tokensCol.doc(batch[idx]).delete() : null
      )
    );
  }
});
