// Schritt 2 der ANLEITUNG: hier die Werte aus Firebase einsetzen.
// Diese Werte sind nicht geheim (stehen in jeder Web-App). Geschützt wird über den Schlüssel in euren Links + Firestore-Regeln.
export const FIREBASE = {
  apiKey: 'AIzaSyANg1i2G-7gVTrk0RE7MUMBltBHtXRgyjE',
  authDomain: 'kalender-46167.firebaseapp.com',
  projectId: 'kalender-46167',
  appId: '1:288668527335:web:dd4d9d9a153d7ae2bc9042',
};

// Schritt 4: Adresse des Cloudflare-Workers, z. B. 'https://wir-zwei-push.DEINNAME.workers.dev' (ohne / am Schluss).
// Leer lassen = App läuft ohne Push.
export const WORKER_URL = 'https://wir-zwei-push.asdfghjkl-fuchs.workers.dev';

// Öffentlicher Push-Schlüssel (passt zum geheimen Schlüssel in worker/GEHEIM-vapid.txt).
export const VAPID_PUBLIC = 'BDYQ0eNDvMEy9WftCbcR72lyle-jgLf17JpTERZDxq2FDN2xups6ZcAkDhxdEHz0YzJMTnD9v5SvRHpU6JGco7E';
