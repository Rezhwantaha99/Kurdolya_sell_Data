/* Service Worker بۆ ئاگادارکردنەوە (Push) - دەبێت لە ڕووتی سایتەکە بێت */
importScripts("https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js");
importScripts("https://www.gstatic.com/firebasejs/10.14.1/firebase-messaging-compat.js");

firebase.initializeApp({
  apiKey: "AIzaSyBw7KESs5Ui7-63QssCeMEj4vyRx1uCe7Q",
  authDomain: "oil-yard.firebaseapp.com",
  projectId: "oil-yard",
  storageBucket: "oil-yard.firebasestorage.app",
  messagingSenderId: "122373673621",
  appId: "1:122373673621:web:d9a2f52db1cf84a65e819c"
});

const messaging = firebase.messaging();

/* کاتێک سایتەکە داخراوە یان لە پشتەوەیە */
messaging.onBackgroundMessage(payload => {
  const d = payload.data || {};
  return self.registration.showNotification(d.title || "قیستەکان", {
    body: d.body || "",
    tag: d.tag || undefined,
    dir: "rtl",
    lang: "ckb",
    requireInteraction: true,
    data: { url: d.url || "/" }
  });
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "/";
  event.waitUntil(
    clients.matchAll({ type: "window", includeUncontrolled: true }).then(list => {
      for(const c of list){ if("focus" in c) return c.focus(); }
      return clients.openWindow(url);
    })
  );
});
