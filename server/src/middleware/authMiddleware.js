import adminAuth from "../config/firebaseAdmin.js";
import User from "../models/User.js";

export const protect = async (req, res, next) => {
  try {
    let token;

    if (
      req.headers.authorization &&
      req.headers.authorization.startsWith("Bearer")
    ) {
      token = req.headers.authorization.split(" ")[1];
    }

    if (!token || token === "null" || token === "undefined") {
      return res.status(401).json({
        status: "fail",
        message: "Not authorized. Token missing or invalid.",
      });
    }

    // Verify token with Firebase Admin SDK
    let decodedToken;
    try {
      // Opt-in local unauth: requires BOTH an explicit development environment
      // and explicit opt-in. Unset/production/any other NODE_ENV fails closed.
      const allowLocal =
        process.env.NODE_ENV === 'development' &&
        process.env.ALLOW_LOCAL_UNAUTH === 'true';
      if (allowLocal && token === 'dev-test-token-12345') {
        const devEmail = process.env.DEV_TEST_USER_EMAIL || null;
        let devUser = null;

        if (devEmail) devUser = await User.findOne({ email: devEmail.toLowerCase() });
        if (!devUser) devUser = await User.findOne();

        // If no user exists, create a temporary dev user with ample credits
        if (!devUser) {
          devUser = await User.create({
            name: 'Local Dev',
            email: 'local+dev@localhost',
            credits: 999,
            firebaseUid: `local-dev-${Date.now()}`,
          });
        }

        req.user = devUser;
        return next();
      }

      decodedToken = await adminAuth.verifyIdToken(token);
    } catch (firebaseErr) {
      const errMsg = firebaseErr.message || "";

      // Distinguish expired / revoked tokens from key-mismatch errors
      const isExpiredOrKeyMismatch =
        errMsg.includes("expired") ||
        errMsg.includes("kid") ||
        errMsg.includes("public key") ||
        firebaseErr.code === "auth/id-token-expired" ||
        firebaseErr.code === "auth/argument-error";

      console.warn(
        `Auth token verification failed [${isExpiredOrKeyMismatch ? "expired/key-mismatch" : "unknown"}]:`,
        errMsg
      );

      return res.status(401).json({
        status: "fail",
        message: isExpiredOrKeyMismatch
          ? "Session expired, please log in again."
          : "Invalid authentication token. Please re-authenticate.",
      });
    }

    // Find user in MongoDB by firebaseUid
    const user = await User.findOne({ firebaseUid: decodedToken.uid });

    if (!user) {
      return res.status(401).json({
        status: "fail",
        message: "User account not found in database.",
      });
    }

    // Attach user profile to request object
    req.user = user;
    next();
  } catch (err) {
    console.error("Auth middleware unexpected error:", err.message);
    return res.status(401).json({
      status: "fail",
      message: "Session expired, please log in again.",
    });
  }
};
