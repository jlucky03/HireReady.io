import dotenv from 'dotenv';
dotenv.config();

import express from 'express';
import mongoose from 'mongoose';
import cors from 'cors';

// Service Connections
import { connectRedis } from "./config/redis.js";
import { connectRabbitMQ } from "./config/rabbitmq.js";

// Routes
import authRoutes from './routes/authRoutes.js';
import interviewRoutes from './routes/interviewRoutes.js';
import resumeRoutes from './routes/resumeRoutes.js';
import paymentRoutes from './routes/paymentRoutes.js';
import healthRoutes from "./routes/healthRoutes.js";
import adminRoutes from "./routes/adminRoutes.js";
import prepRoutes from "./routes/prepRoutes.js";

// Middleware
import errorHandler from "./middleware/errorHandler.js";

const app = express();

// In production the API sits behind nginx (one proxy hop). Trusting exactly one hop
// makes req.ip the real client IP, which per-IP rate limits depend on.
if (process.env.NODE_ENV === "production") {
  app.set("trust proxy", 1);
}

// 1. DYNAMIC ALLOWED ORIGINS CONFIGURATION
const allowedOrigins = [
  "http://localhost:5173",
  "http://localhost:5174",
  "http://localhost:3000",
  "http://127.0.0.1:5173",
  "http://127.0.0.1:5174",
  ...(process.env.CLIENT_URL ? [process.env.CLIENT_URL.trim()] : []),
  ...(process.env.CORS_ORIGINS
    ? process.env.CORS_ORIGINS.split(",").map((origin) => origin.trim()).filter(Boolean)
    : []),
].filter(Boolean);

// 2. FAIL-SAFE CORS OPTIONS
const corsOptions = {
  origin: (origin, callback) => {
    // Allow server-to-server / non-browser requests (no origin header) or matched origins
    if (!origin || allowedOrigins.includes(origin)) {
      return callback(null, true);
    }
    // Fail gracefully without throwing errors or dumping stack traces into logs
    return callback(null, false);
  },
  credentials: true,
  methods: ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization", "X-Requested-With"],
  optionsSuccessStatus: 204, // 204 No Content for preflight OPTIONS responses
};

// 3. CORS & PREFLIGHT HANDLING (Must be attached before routes & body parsers)
app.use(cors(corsOptions));
app.options("*", cors(corsOptions));

// 4. HEADERS FOR GOOGLE OAUTH POPUPS & CROSS-ORIGIN ISOLATION
app.use((req, res, next) => {
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin-allow-popups");
  res.setHeader("Cross-Origin-Embedder-Policy", "unsafe-none");
  next();
});

// 5. GLOBAL BODY PARSER MIDDLEWARE (Placed after CORS handling)
app.use(express.json());

// 6. API ROUTE DEFINITIONS
app.use('/api/auth', authRoutes);
app.use('/api/interviews', interviewRoutes);
app.use('/api/resume', resumeRoutes);
app.use('/api/payments', paymentRoutes);
app.use("/api/health", healthRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/prep", prepRoutes);

// Root System Status Route
app.get('/', (req, res) => {
  res.status(200).send('HireReady Core System API is online...');
});

// 7. 404 CATCH-ALL ROUTE
app.use((req, res) => {
  res.status(404).json({
    status: "fail",
    message: `Route not found: ${req.originalUrl}`,
  });
});

// 8. GLOBAL ERROR HANDLER MIDDLEWARE
app.use(errorHandler);

// ASYNCHRONOUS SERVER BOOTSTRAP ROUTINE
const startServer = async () => {
  try {
    const MONGO_URI =
      process.env.MONGO_URI ||
      process.env.MONGODB_URI ||
      'mongodb://127.0.0.1:27017/HireReady';

    await mongoose.connect(MONGO_URI);
    console.log('🚀 Database connection established successfully!');

    await connectRedis();
    await connectRabbitMQ();

    const PORT = process.env.PORT || 5000;
    const server = app.listen(PORT, () => {
      console.log(`Server application running smoothly on port ${PORT}.`);
    });

    const gracefulShutdown = async (signal) => {
      console.log(`\n⚠️  ${signal} received. Closing connections...`);
      server.close(async () => {
        await mongoose.connection.close();
        console.log('🔒 MongoDB connection closed.');
        process.exit(0);
      });
    };

    process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
    process.on('SIGINT', () => gracefulShutdown('SIGINT'));

  } catch (error) {
    console.error('❌ System bootstrap failed:', error.message);
    process.exit(1);
  }
};

startServer();