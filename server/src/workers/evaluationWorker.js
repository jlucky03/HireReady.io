import dotenv from "dotenv";
dotenv.config();

import mongoose from "mongoose";
// The same evaluator as the direct (no-queue) path, so results never depend on which path ran.
import { evaluateInterview } from "../services/evaluateInterview.js";
import {
  connectRabbitMQ,
  AI_EVALUATION_QUEUE,
} from "../config/rabbitmq.js";
import Interview from "../models/Interview.js";

// Same resolution as server.js, so the worker and the API always use the same database.
const MONGO_URI =
  process.env.MONGO_URI ||
  process.env.MONGODB_URI ||
  "mongodb://127.0.0.1:27017/HireReady";

// Evaluate one job at a time per worker (LLM calls are slow and rate-limited).
const WORKER_PREFETCH = 1;

// Registers the queue consumer on a (new) channel. Called after every
// RabbitMQ (re)connection, so the worker recovers by itself after an outage.
const subscribe = async (channel) => {
  await channel.prefetch(WORKER_PREFETCH);
  console.log("👷 Evaluation worker waiting for jobs...");

  await channel.consume(
      AI_EVALUATION_QUEUE,
      async (msg) => {
        if (!msg) return;

        let payload = null;

        try {
          payload = JSON.parse(msg.content.toString());

          if (!payload?.interviewId) {
            throw new Error("Missing interviewId in RabbitMQ payload");
          }

          console.log("📩 Job received:", payload);

          await evaluateInterview(payload.interviewId);

          channel.ack(msg);
        } catch (err) {
          console.error("❌ Job failed:", err.message);

          try {
            if (
              payload?.interviewId &&
              mongoose.isValidObjectId(payload.interviewId)
            ) {
              // Only an in-flight evaluation can fail; never overwrite a completed one.
              await Interview.updateOne(
                { _id: payload.interviewId, status: "evaluating" },
                {
                  $set: {
                    status: "failed",
                    isFinished: false,
                    overallFeedback:
                      "Evaluation failed due to a background processing error. Please retry later.",
                  },
                }
              );
            }
          } catch (dbErr) {
            console.error("❌ Failed to mark interview failed:", dbErr.message);
          }

          // no requeue => RabbitMQ sends message to DLQ if queue DLQ config is correct
          channel.nack(msg, false, false);
        }
      },
      { noAck: false }
    );
};

const startWorker = async () => {
  try {
    await mongoose.connect(MONGO_URI);
    console.log("✅ Worker MongoDB connected");
  } catch (err) {
    console.error("❌ Worker could not connect to MongoDB:", err.message);
    process.exit(1);
  }

  // Keeps retrying in the background if RabbitMQ is down; subscribes on every reconnect.
  const connected = await connectRabbitMQ({ onReady: subscribe });
  if (!connected) {
    console.warn("⚠️ Worker waiting for RabbitMQ. It will start processing jobs once connected.");
  }
};

startWorker();