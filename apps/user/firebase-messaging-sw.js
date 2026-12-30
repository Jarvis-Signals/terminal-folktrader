importScripts('https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/10.14.1/firebase-messaging-compat.js');

firebase.initializeApp({
  apiKey: 'AIzaSyBm_K0E5H9IDV5kH1OURvQR76gKnZWuU6k',
  authDomain: 'dti-folk-trader-72ee9.firebaseapp.com',
  projectId: 'dti-folk-trader-72ee9',
  storageBucket: 'dti-folk-trader-72ee9.firebasestorage.app',
  messagingSenderId: '924855890349',
  appId: '1:924855890349:web:7bee9a8edda940650cb124'
});

const messaging = firebase.messaging();

messaging.onBackgroundMessage((payload) => {
  const title = payload.notification?.title || 'Sinyal Baru!';
  const options = {
    body: payload.notification?.body || 'Cek detail sinyal terbaru di Terminal.',
    icon: './icon-192.png',
    data: {
      url: payload.data?.url || './',
      signalId: payload.data?.signalId || ''
    }
  };
  self.registration.showNotification(title, options);
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = event.notification.data?.url || './';
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if (client.url.includes(targetUrl) && 'focus' in client) {
          return client.focus();
        }
      }
      if (clients.openWindow) return clients.openWindow(targetUrl);
    })
  );
});
