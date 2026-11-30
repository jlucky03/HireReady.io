import { auth } from "../firebase";

export const API_BASE_URL =
  import.meta.env.VITE_API_URL || "";

export const apiUrl = (path) => `${API_BASE_URL}${path}`;

// Firebase keeps the ID token cached and silently refreshes it before it
// expires (tokens last 1 hour), so asking for it on every request is cheap.
export const getAuthToken = async (forceRefresh = false) => {
  const currentUser = auth.currentUser;
  if (!currentUser) return null;
  try {
    return await currentUser.getIdToken(forceRefresh);
  } catch (err) {
    console.warn("Could not get a Firebase ID token:", err.message);
    return null;
  }
};

/**
 * fetch() for authenticated API calls. Adds a fresh Firebase token and, if the
 * server still says 401 (e.g. token revoked/clock skew), forces one refresh and retries.
 */
export const authFetch = async (path, options = {}) => {
  const send = async (forceRefresh) => {
    const headers = new Headers(options.headers || {});
    const token = await getAuthToken(forceRefresh);
    if (token) headers.set("Authorization", `Bearer ${token}`);
    return fetch(apiUrl(path), { ...options, headers });
  };

  const response = await send(false);
  if (response.status === 401 && auth.currentUser) return send(true);
  return response;
};
