import amqp from "amqplib";

let connection = null;
let channel = null;
let reconnectTimer = null;
let onReadyHandler = null;

const MIN_RECONNECT_DELAY_MS = 1_000;
const MAX_RECONNECT_DELAY_MS = 30_000;
let reconnectDelay = MIN_RECONNECT_DELAY_MS;

export const AI_EVALUATION_QUEUE = "ai-evaluation-queue";
export const AI_EVALUATION_DLQ = "ai-evaluation-dlq";

const rabbitUrl = () => process.env.RABBITMQ_URL || "amqp://localhost:5672";

// Retry with exponential backoff (1s, 2s, 4s ... max 30s). Only one timer at a time.
const scheduleReconnect = () => {
  if (reconnectTimer) return;
  const delay = reconnectDelay;
  reconnectDelay = Math.min(reconnectDelay * 2, MAX_RECONNECT_DELAY_MS);
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connectRabbitMQ();
  }, delay);
  console.warn(`⚠️ RabbitMQ unavailable. Retrying in ${Math.round(delay / 1000)}s.`);
};

const handleConnectionLost = () => {
  channel = null;
  connection = null;
  scheduleReconnect();
};

/**
 * Connects (or reconnects) to RabbitMQ. Never throws: if the broker is down the
 * app keeps running (the API evaluates directly) and reconnects in the background.
 *
 * @param {{ onReady?: (channel) => Promise<void> | void }} [options]
 *   onReady runs after EVERY successful (re)connection — the worker uses it to
 *   re-subscribe to the queue.
 * @returns {Promise<boolean>} true if connected now
 */
export const connectRabbitMQ = async ({ onReady } = {}) => {
  if (onReady) onReadyHandler = onReady;
  if (channel) return true;

  try {
    const conn = await amqp.connect(rabbitUrl());
    conn.on("error", (err) => console.warn("RabbitMQ connection error:", err.message));
    conn.on("close", () => {
      if (connection !== conn) return;
      console.warn("RabbitMQ connection closed.");
      handleConnectionLost();
    });

    const ch = await conn.createChannel();
    ch.on("error", (err) => console.warn("RabbitMQ channel error:", err.message));
    ch.on("close", () => {
      if (channel !== ch) return;
      // A closed channel on an open connection is unusable: reset the connection.
      channel = null;
      conn.close().catch(() => {});
    });

    await ch.assertQueue(AI_EVALUATION_DLQ, { durable: true });
    await ch.assertQueue(AI_EVALUATION_QUEUE, {
      durable: true,
      arguments: {
        "x-dead-letter-exchange": "",
        "x-dead-letter-routing-key": AI_EVALUATION_DLQ,
      },
    });

    connection = conn;
    channel = ch;
    reconnectDelay = MIN_RECONNECT_DELAY_MS;
    console.log("✅ RabbitMQ connected");

    if (onReadyHandler) await onReadyHandler(ch);
    return true;
  } catch (err) {
    console.warn("RabbitMQ connect failed:", err.message);
    handleConnectionLost();
    return false;
  }
};

export const getRabbitChannel = () => channel;

export const publishEvaluationJob = async (payload) => {
  if (!payload?.interviewId) {
    console.warn("Invalid evaluation job payload");
    return false;
  }

  if (!channel) {
    console.warn("RabbitMQ unavailable. Skipping queue publish.");
    return false;
  }

  try {
    const sent = channel.sendToQueue(
      AI_EVALUATION_QUEUE,
      Buffer.from(JSON.stringify(payload)),
      { persistent: true }
    );

    // false only means "write buffer full, slow down" — the message is still queued,
    // so report success (returning false would also trigger a duplicate direct evaluation).
    if (!sent) console.warn("RabbitMQ write buffer is full; message queued anyway.");
    return true;
  } catch (err) {
    console.warn("RabbitMQ publish failed:", err.message);
    return false;
  }
};
