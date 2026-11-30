import User from "../models/User.js";
import adminAuth from "../config/firebaseAdmin.js";
import { parseAdminEmails } from "../utils/security.js";

// Admin emails come only from the ADMIN_EMAILS environment variable.
const ADMIN_EMAILS = parseAdminEmails(process.env.ADMIN_EMAILS);

const serializeUser = (user) => ({
  id: user._id,
  firebaseUid: user.firebaseUid,
  name: user.name,
  email: user.email,
  photoURL: user.photoURL,
  credits: user.credits,
  role: user.role,
});

// @desc    Exchange Firebase ID Token & sync MongoDB user
// @route   POST /api/auth/firebase-login
export const firebaseLogin = async (req, res) => {
  try {
    const { token } = req.body;

    if (!token) {
      return res.status(400).json({
        status: "fail",
        message: "Firebase token is required",
      });
    }

    let decoded;
    try {
      decoded = await adminAuth.verifyIdToken(token);
    } catch (err) {
      console.warn("Firebase login token rejected:", err.message);
      return res.status(401).json({
        status: "fail",
        message: "Your sign-in could not be verified. Please sign in again.",
      });
    }

    const uid = decoded.uid;
    const email = decoded.email?.toLowerCase();
    if (!email) {
      return res.status(400).json({
        status: "fail",
        message: "Your account has no email address. Please sign in with an email-based account.",
      });
    }

    // Firebase email/password accounts are unverified until the user confirms
    // their email. Unverified emails must not link to an existing account or
    // grant the admin role, otherwise anyone could claim someone else's email.
    const emailVerified = decoded.email_verified === true;
    const isAdminEmail = emailVerified && ADMIN_EMAILS.includes(email);

    const name = decoded.name || email.split("@")[0] || "User";
    const picture = decoded.picture || "";
    const provider =
      decoded.firebase?.sign_in_provider === "google.com"
        ? "google"
        : "password";

    const update = {
      $setOnInsert: { credits: 5, ...(isAdminEmail ? {} : { role: "user" }) },
      $set: {
        firebaseUid: uid,
        name,
        email,
        photoURL: picture,
        authProvider: provider,
        // Promote configured admins; never demote here (roles can also be set by scripts/makeAdmin.js).
        ...(isAdminEmail ? { role: "admin" } : {}),
      },
    };

    let user;
    try {
      user = await User.findOneAndUpdate(
        emailVerified ? { $or: [{ firebaseUid: uid }, { email }] } : { firebaseUid: uid },
        update,
        { new: true, upsert: true, runValidators: true }
      );
    } catch (err) {
      // Unverified email that already belongs to another account (unique email index).
      if (err.code === 11000) {
        return res.status(409).json({
          status: "fail",
          message:
            "An account with this email already exists. Sign in with Google, or verify your email address first.",
        });
      }
      throw err;
    }

    return res.status(200).json({ status: "success", user: serializeUser(user) });
  } catch (err) {
    console.error("Firebase login error:", err.message);
    return res.status(500).json({
      status: "fail",
      message: "Sign-in failed on the server. Please try again.",
    });
  }
};

// @desc    Get currently authenticated user details
// @route   GET /api/auth/me
export const getMe = async (req, res) => {
  try {
    if (!req.user) {
      return res.status(401).json({ status: "fail", message: "Not authenticated" });
    }

    return res.status(200).json({ status: "success", user: serializeUser(req.user) });
  } catch (err) {
    return res.status(500).json({ status: "error", message: err.message });
  }
};