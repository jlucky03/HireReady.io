import User from "../models/User.js";
import adminAuth from "../config/firebaseAdmin.js";

const ADMIN_EMAILS = [
  "sanodiyalucky@gmail.com",
  "sanodiyalockey@gmail.com",
  ...(process.env.ADMIN_EMAILS
    ? process.env.ADMIN_EMAILS.split(",").map((e) => e.trim().toLowerCase())
    : []),
].filter(Boolean);

const getRoleFromEmail = (email) => {
  const userEmail = email?.toLowerCase();
  return userEmail && ADMIN_EMAILS.includes(userEmail) ? "admin" : "user";
};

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

    const decoded = await adminAuth.verifyIdToken(token);

    const uid = decoded.uid;
    const email = decoded.email;
    const name = decoded.name || email?.split("@")[0] || "User";
    const picture = decoded.picture || "";
    const provider =
      decoded.firebase?.sign_in_provider === "google.com"
        ? "google"
        : "password";

    const role = getRoleFromEmail(email);

    // Atomic upsert updates the role to 'admin' whenever an admin email logs in
    const user = await User.findOneAndUpdate(
      { $or: [{ firebaseUid: uid }, { email }] },
      {
        $setOnInsert: { credits: 5 },
        $set: {
          firebaseUid: uid,
          name,
          email,
          photoURL: picture,
          authProvider: provider,
          role,
        },
      },
      { new: true, upsert: true, runValidators: true }
    );

    return res.status(200).json({
      status: "success",
      user: {
        id: user._id,
        firebaseUid: user.firebaseUid,
        name: user.name,
        email: user.email,
        photoURL: user.photoURL,
        credits: user.credits,
        role: user.role,
      },
    });
  } catch (err) {
    console.error("Firebase login error:", err.message);
    return res.status(401).json({
      status: "fail",
      message: err.message || "Authentication failed",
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

    return res.status(200).json({
      status: "success",
      user: {
        id: req.user._id,
        firebaseUid: req.user.firebaseUid,
        name: req.user.name,
        email: req.user.email,
        photoURL: req.user.photoURL,
        credits: req.user.credits,
        role: req.user.role,
      },
    });
  } catch (err) {
    return res.status(500).json({ status: "error", message: err.message });
  }
};