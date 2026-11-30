import mongoose from "mongoose";
import dotenv from "dotenv";
import User from "../src/models/User.js";

dotenv.config();

const targetEmail = process.argv[2];
const MONGO_URI = process.env.MONGO_URI || "mongodb://localhost:27017/HireReady";

if (!targetEmail) {
  console.error("Usage: node scripts/makeAdmin.js <email>");
  process.exit(1);
}

async function makeAdmin() {
  try {
    console.log(`Connecting to MongoDB at ${MONGO_URI}...`);
    await mongoose.connect(MONGO_URI);

    const user = await User.findOne({ email: targetEmail.toLowerCase() });

    if (!user) {
      console.log(`❌ User with email "${targetEmail}" not found in database.`);
      console.log(`Note: ask the user to sign in once, then run this script again. (Addresses listed in the ADMIN_EMAILS environment variable become admin on sign-in if their email is verified.)`);
      process.exit(0);
    }

    user.role = "admin";
    await user.save();

    console.log(`✅ Successfully updated role for "${user.email}" (ID: ${user._id}) to "admin"!`);
    process.exit(0);
  } catch (err) {
    console.error("❌ Error updating user role:", err.message);
    process.exit(1);
  }
}

makeAdmin();
