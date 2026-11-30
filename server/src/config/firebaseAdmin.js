import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { initializeApp, cert, getApps } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";

// Firebase Admin credentials, in order of preference:
//   1. FIREBASE_SERVICE_ACCOUNT_JSON  — the service-account JSON itself (good for containers/CI secrets)
//   2. FIREBASE_SERVICE_ACCOUNT_PATH  — path to the JSON file
//   3. server/firebase-service-account.json (the original default; gitignored)
// Without credentials the server still starts, but every Firebase token is rejected
// (fail closed). Tests and CI rely on this: they use the development token instead.

const DEFAULT_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../firebase-service-account.json");

const loadServiceAccount = () => {
  if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
    return JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
  }
  const file = process.env.FIREBASE_SERVICE_ACCOUNT_PATH || DEFAULT_PATH;
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : null;
};

const createAdminAuth = () => {
  const serviceAccount = loadServiceAccount();
  if (!serviceAccount) {
    console.warn("⚠️ Firebase Admin credentials not found: Firebase sign-in tokens will be rejected.");
    return {
      verifyIdToken: async () => {
        throw new Error("Firebase Admin is not configured on this server.");
      },
    };
  }
  const app = getApps().length ? getApps()[0] : initializeApp({ credential: cert(serviceAccount) });
  return getAuth(app);
};

const adminAuth = createAdminAuth();

export default adminAuth;
