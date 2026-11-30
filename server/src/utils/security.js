import crypto from "crypto";

// Constant-time string comparison (e.g. payment signatures), so response timing
// does not reveal how many leading characters matched.
export const safeEqual = (expected, received) => {
  const a = Buffer.from(String(expected ?? ""), "utf8");
  const b = Buffer.from(String(received ?? ""), "utf8");
  return a.length === b.length && a.length > 0 && crypto.timingSafeEqual(a, b);
};

// Makes user text safe to use inside a MongoDB $regex (treated literally).
export const escapeRegex = (text) =>
  String(text ?? "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Admin emails come only from configuration, never from code or client input.
export const parseAdminEmails = (value) =>
  String(value ?? "")
    .split(",")
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);
