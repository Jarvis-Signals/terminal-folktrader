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

  const message = {
    tokens,
    notification: {
      title: `Sinyal Baru: ${ticker}`,
      body: detailParts || 'Sinyal baru telah ditambahkan. Buka terminal untuk detailnya.'
    },
    data: {
      signalId: event.params.signalId,
      ticker,
      url: './'
    }
  };

  const response = await admin.messaging().sendEachForMulticast(message);

  // Bersihkan token yang sudah tidak valid / kedaluwarsa
  const deletePromises = [];
  response.responses.forEach((res, idx) => {
    if (!res.success) {
      const code = res.error?.code;
      if (
        code === 'messaging/invalid-registration-token' ||
        code === 'messaging/registration-token-not-registered'
      ) {
        deletePromises.push(
          admin.firestore().collection('fcm_tokens').doc(tokens[idx]).delete()
        );
      }
    }
  });

  if (deletePromises.length > 0) {
    await Promise.all(deletePromises);
  }
});
