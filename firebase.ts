import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import { getFirestore, initializeFirestore } from 'firebase/firestore';

export const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyAmZed7ne1PqXyWR_R-Rn8GxPmP5v_afN8',
  authDomain: 'gen-lang-client-0138872939.firebaseapp.com',
  projectId: 'gen-lang-client-0138872939',
  storageBucket: 'gen-lang-client-0138872939.firebasestorage.app',
  messagingSenderId: '583387803762',
  appId: '1:583387803762:web:ec67048a9569e03f4692eb',
};

export const DATABASE_ID = 'ai-studio-android-tapcast-ef1644b3-fa79-44f8-a4ab-5af56ded2f9b';

export const app = getApps().length ? getApp() : initializeApp(FIREBASE_CONFIG);
export const auth = getAuth(app);

function initDb() {
  try {
    return initializeFirestore(
      app,
      {
        experimentalAutoDetectLongPolling: true,
        ignoreUndefinedProperties: true,
      },
      DATABASE_ID
    );
  } catch {
    return getFirestore(app, DATABASE_ID);
  }
}

export const db = initDb();

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

/**
 * Best-effort keepalive PATCH used during tab unload / pagehide so the browser
 * finishes ending an active broadcast even as the page tears down.
 */
export function keepalivePatchDocument(
  collectionPath: string,
  docId: string,
  idToken: string,
  fields: Record<string, { stringValue?: string; booleanValue?: boolean; integerValue?: string }>
): void {
  try {
    const fieldPaths = Object.keys(fields)
      .map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`)
      .join('&');
    const url = `https://firestore.googleapis.com/v1/projects/${FIREBASE_CONFIG.projectId}/databases/${DATABASE_ID}/documents/${collectionPath}/${encodeURIComponent(docId)}?${fieldPaths}`;
    void fetch(url, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ fields }),
      keepalive: true,
    });
  } catch {
    // Best-effort unload write; next session also cleans up stale streams.
  }
}
