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

self.addEventListener('install', () => self.skipWaiting());

messaging.onBackgroundMessage(({ data = {}, notification }) =>
  notification ? undefined : self.registration.showNotification(data.title || 'Sinyal Baru!', {
    body: data.body || 'Cek detail sinyal terbaru di Terminal.',
    icon: './icons/icon-192.png',
    tag: data.signalId || undefined,
    data: { url: data.url || './' }
  })
);

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = new URL(event.notification.data?.url || './', self.location.href).href;
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      const open = windowClients.find((c) => c.url.startsWith(targetUrl));
      return open ? open.focus() : clients.openWindow(targetUrl);
    })
  );
});
