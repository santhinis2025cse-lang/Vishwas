const admin = require('firebase-admin');

/**
 * Initialize Firebase Admin SDK.
 * Reads credentials from FIREBASE_SERVICE_ACCOUNT env var (JSON string)
 * or falls back to GOOGLE_APPLICATION_CREDENTIALS file path.
 */
function initFirebase() {
  if (admin.apps.length > 0) return; // already initialised

  const bucket = process.env.FIREBASE_STORAGE_BUCKET;
  const serviceAccountEnv = process.env.FIREBASE_SERVICE_ACCOUNT;

  let credential;

  if (serviceAccountEnv) {
    try {
      const parsed = JSON.parse(serviceAccountEnv);
      credential = admin.credential.cert(parsed);
    } catch (err) {
      throw new Error(
        'FIREBASE_SERVICE_ACCOUNT env var is set but is not valid JSON. ' + err.message
      );
    }
  } else if (process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    // ADC — picks up the file path automatically
    credential = admin.credential.applicationDefault();
  } else {
    console.warn(
      '[Firebase] No credentials found — running in mock/dev mode. ' +
      'Set FIREBASE_SERVICE_ACCOUNT or GOOGLE_APPLICATION_CREDENTIALS.'
    );
    // Use a minimal mock so the rest of the app can still start
    return;
  }

  admin.initializeApp({
    credential,
    storageBucket: bucket,
  });

  console.log('[Firebase] Admin SDK initialised. Bucket:', bucket || '(none)');
}

initFirebase();

// Export lazily so callers can require this module once and always get the
// properly-initialised instances.
function getDb() {
  if (admin.apps.length === 0) return createMockFirestore();
  return admin.firestore();
}

function getBucket() {
  if (admin.apps.length === 0) return createMockBucket();
  return admin.storage().bucket();
}

// ──────────────────────────────────────────────────────────────────────────────
// In-memory mocks (used when Firebase is not configured)
// ──────────────────────────────────────────────────────────────────────────────
const _store = {};

function createMockFirestore() {
  return {
    collection(name) {
      if (!_store[name]) _store[name] = {};
      return {
        doc(id) {
          const docId = id || require('uuid').v4();
          return {
            id: docId,
            set(data) { _store[name][docId] = { ...data }; return Promise.resolve(); },
            update(data) {
              _store[name][docId] = { ...(_store[name][docId] || {}), ...data };
              return Promise.resolve();
            },
            get() {
              const d = _store[name][docId];
              return Promise.resolve({
                exists: !!d,
                id: docId,
                data: () => d,
              });
            },
          };
        },
        where(field, op, value) {
          return {
            get() {
              const docs = Object.entries(_store[name] || {})
                .filter(([, d]) => {
                  if (op === '==') return d[field] === value;
                  if (op === '<') return d[field] < value;
                  if (op === '>') return d[field] > value;
                  return true;
                })
                .map(([docId, d]) => ({ id: docId, data: () => d, exists: true }));
              return Promise.resolve({ docs, empty: docs.length === 0 });
            },
            where(f2, op2, v2) {
              return { get() { return Promise.resolve({ docs: [], empty: true }); } };
            },
          };
        },
        add(data) {
          const docId = require('uuid').v4();
          _store[name][docId] = { ...data };
          return Promise.resolve({ id: docId });
        },
      };
    },
    FieldValue: {
      serverTimestamp: () => new Date().toISOString(),
    },
  };
}

function createMockBucket() {
  return {
    file(name) {
      return {
        save(_buf, _opts) { return Promise.resolve(); },
        getSignedUrl(_opts) {
          return Promise.resolve([`https://mock-storage/${name}`]);
        },
        makePublic() { return Promise.resolve(); },
      };
    },
  };
}

module.exports = { getDb, getBucket, admin };
