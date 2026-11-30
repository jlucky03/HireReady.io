import { create } from "zustand";
import { apiUrl, authFetch, getAuthToken } from "../config/api";

export const useAuthStore = create((set) => ({
  user: null,
  firebaseUser: null,
  loading: true,
  authError: "",

  setUser: (user) => set({ user }),
  setFirebaseUser: (firebaseUser) => set({ firebaseUser }),
  setLoading: (loading) => set({ loading }),

  /**
   * After Firebase sign-in: create or update the user in our database and load
   * their profile. This is what makes brand-new accounts usable.
   */
  syncUser: async () => {
    set({ loading: true, authError: "" });
    try {
      const token = await getAuthToken();
      if (!token) {
        set({ user: null, loading: false });
        return null;
      }

      const res = await fetch(apiUrl("/api/auth/firebase-login"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok || !data.user) {
        set({
          user: null,
          loading: false,
          authError: data.message || "Sign-in failed. Please try again.",
        });
        return null;
      }

      set({ user: data.user, loading: false });
      return data.user;
    } catch (err) {
      console.error("syncUser error:", err);
      set({
        user: null,
        loading: false,
        authError: "Could not reach the server. Please check your connection and try again.",
      });
      return null;
    }
  },

  // Re-read the profile (e.g. credits) without showing the loading screen.
  fetchMe: async () => {
    try {
      const res = await authFetch("/api/auth/me");
      if (!res.ok) return null;
      const data = await res.json();
      const fetchedUser = data.user || data;
      set({ user: fetchedUser });
      return fetchedUser;
    } catch (err) {
      console.error("fetchMe error:", err);
      return null;
    }
  },

  // authError is kept on purpose: it explains to the user why they were signed out.
  logoutStore: () => {
    try {
      localStorage.clear();
      sessionStorage.clear();
    } catch {
      // storage unavailable
    }
    set({
      user: null,
      firebaseUser: null,
      loading: false,
    });
  },
}));
