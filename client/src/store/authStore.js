import { create } from "zustand";
import { apiUrl } from "../config/api";

export const useAuthStore = create((set) => ({
  user: null,
  firebaseUser: null,
  loading: true,

  setUser: (user) => set({ user }),
  setFirebaseUser: (firebaseUser) => set({ firebaseUser }),
  setLoading: (loading) => set({ loading }),

  fetchMe: async (token) => {
    try {
      set({ loading: true });
      const authToken = token || localStorage.getItem("token");

      if (!authToken || authToken === "null" || authToken === "undefined") {
        set({ user: null, loading: false });
        return null;
      }

      const res = await fetch(apiUrl("/api/auth/me"), {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${authToken}`,
        },
      });

      if (!res.ok) {
        if (res.status === 401) {
          localStorage.removeItem("token");
        }
        set({ user: null, loading: false });
        return null;
      }

      const data = await res.json();
      const fetchedUser = data.user || data;

      set({ user: fetchedUser, loading: false });
      return fetchedUser;
    } catch (err) {
      console.error("fetchMe error:", err);
      set({ user: null, loading: false });
      return null;
    }
  },

  logoutStore: () => {
    localStorage.clear();
    sessionStorage.clear();
    set({
      user: null,
      firebaseUser: null,
      loading: false,
    });
  },
}));