#!/usr/bin/env node
/**
 * CEPHALON VEYL Rich Presence.
 *
 * Sets the "Listening to Cephalon Veyl" activity on the Discord account signed in to
 * the Discord desktop app on this computer. It talks to the local Discord IPC
 * socket directly, so it needs no build tools, no SDK and no bot token.
 *
 *   node presence/presence.mjs            keep the presence live
 *   node presence/presence.mjs --test     set it for five seconds, then clear
 *   node presence/presence.mjs --clear    remove the presence
 *
 * Settings live in presence/config.json.
 */
import net from "node:net";
import crypto from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_CONFIG_PATH = path.join(HERE, "config.json");

const OP = { HANDSHAKE: 0, FRAME: 1, CLOSE: 2, PING: 3, PONG: 4 };

const DEFAULTS = {
  clientId: "1579898887999725610",
  type: 2,
  details: "Monitoring the Origin System",
  state: "Please disregard the screaming. Everything is fine.",
  largeImage: "veyl",
  largeText: "Cephalon Veyl",
  buttonLabel: "Access Orbiter",
  buttonUrl: "https://ordis-bot.c0def4ce.workers.dev/",
  showElapsed: true,
  refreshSeconds: 60,
  reconnectSeconds: 15
};

const args = new Set(process.argv.slice(2));

function log(message) {
  console.log(`[veyl-presence] ${message}`);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function configPath() {
  const index = process.argv.indexOf("--config");
  if (index !== -1 && process.argv[index + 1]) return path.resolve(process.argv[index + 1]);
  return process.env.CEPHALON_VEYL_PRESENCE_CONFIG || DEFAULT_CONFIG_PATH;
}

function loadConfig() {
  const file = configPath();
  let stored = {};
  if (existsSync(file)) {
    try {
      stored = JSON.parse(readFileSync(file, "utf8"));
    } catch (error) {
      throw new Error(`presence/config.json is not valid JSON: ${error.message}`);
    }
  } else if (file === DEFAULT_CONFIG_PATH) {
    log("No presence/config.json found, using built-in defaults.");
  }

  const config = { ...DEFAULTS, ...stored };

  if (!/^\d{17,20}$/.test(String(config.clientId))) {
    throw new Error("clientId must be the 17-20 digit application ID.");
  }
  const type = Number(config.type);
  if (!Number.isInteger(type) || type < 0 || type > 5) {
    throw new Error("type must be an activity type from 0 to 5 (2 is Listening).");
  }
  config.type = type;
  if (config.details && String(config.details).length > 128) {
    throw new Error("details must be 128 characters or fewer.");
  }
  if (config.state && String(config.state).length > 128) {
    throw new Error("state must be 128 characters or fewer.");
  }
  if (config.buttonLabel) {
    if (String(config.buttonLabel).length > 32) {
      throw new Error("buttonLabel must be 32 characters or fewer.");
    }
    if (!/^https?:\/\//i.test(String(config.buttonUrl || ""))) {
      throw new Error("buttonUrl must start with http:// or https://.");
    }
  }
  config.refreshSeconds = Math.max(15, Number(config.refreshSeconds) || 60);
  config.reconnectSeconds = Math.max(5, Number(config.reconnectSeconds) || 15);
  return config;
}

function buildActivity(config, startedAt) {
  const activity = { type: config.type };
  if (config.details) activity.details = String(config.details);
  if (config.state) activity.state = String(config.state);
  if (config.showElapsed) activity.timestamps = { start: startedAt };
  if (config.largeImage) {
    activity.assets = { large_image: String(config.largeImage) };
    if (config.largeText) activity.assets.large_text = String(config.largeText);
  }
  if (config.buttonLabel && config.buttonUrl) {
    activity.buttons = [{ label: String(config.buttonLabel), url: String(config.buttonUrl) }];
  }
  return activity;
}

function encodeFrame(op, payload) {
  const body = Buffer.from(JSON.stringify(payload), "utf8");
  const frame = Buffer.alloc(8 + body.length);
  frame.writeInt32LE(op, 0);
  frame.writeInt32LE(body.length, 4);
  body.copy(frame, 8);
  return frame;
}

class FrameReader {
  constructor(onFrame) {
    this.onFrame = onFrame;
    this.buffer = Buffer.alloc(0);
  }

  push(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    while (this.buffer.length >= 8) {
      const op = this.buffer.readInt32LE(0);
      const length = this.buffer.readInt32LE(4);
      if (this.buffer.length < 8 + length) break;
      const body = this.buffer.subarray(8, 8 + length).toString("utf8");
      this.buffer = this.buffer.subarray(8 + length);
      let message = {};
      try {
        message = JSON.parse(body);
      } catch {
        // Discord sent something that is not JSON; ignore it.
      }
      this.onFrame(op, message);
    }
  }
}

class RpcClient {
  constructor(socket, clientId) {
    this.socket = socket;
    this.pending = new Map();
    this.ready = deferred();
    this.closed = deferred();
    this.done = false;
    this.reader = new FrameReader((op, message) => this.handleFrame(op, message));

    socket.setNoDelay?.(true);
    socket.on("data", (chunk) => this.reader.push(chunk));
    socket.on("close", () => this.finish("Discord closed the connection."));
    socket.on("error", (error) => this.finish(error.message));

    this.send(OP.HANDSHAKE, { v: 1, client_id: String(clientId) });
  }

  send(op, payload) {
    if (this.socket.destroyed) return;
    this.socket.write(encodeFrame(op, payload));
  }

  handleFrame(op, message) {
    if (op === OP.PING) {
      this.send(OP.PONG, message);
      return;
    }
    if (op === OP.CLOSE) {
      this.finish(message.message || "Discord closed the connection.");
      try {
        this.socket.end();
      } catch {
        // already gone
      }
      return;
    }
    if (op === OP.PONG) return;

    if (message.cmd === "DISPATCH" && message.evt === "READY") {
      this.ready.resolve(message.data || {});
      return;
    }

    if (message.nonce && this.pending.has(message.nonce)) {
      const entry = this.pending.get(message.nonce);
      this.pending.delete(message.nonce);
      clearTimeout(entry.timer);
      if (message.evt === "ERROR") {
        entry.reject(new Error(message.data?.message || "Discord rejected the request."));
      } else {
        entry.resolve(message.data ?? null);
      }
      return;
    }

    if (message.evt === "ERROR") {
      log(`Discord reported: ${message.data?.message || "unknown error"}`);
    }
  }

  request(cmd, requestArgs) {
    const nonce = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(nonce);
        reject(new Error("Discord did not answer the request."));
      }, 10000);
      timer.unref?.();
      this.pending.set(nonce, { resolve, reject, timer });
      this.send(OP.FRAME, { cmd, args: requestArgs, nonce });
    });
  }

  setActivity(activity) {
    return this.request("SET_ACTIVITY", { pid: process.pid, activity });
  }

  close() {
    try {
      this.socket.end();
    } catch {
      // already closed
    }
  }

  finish(reason) {
    if (this.done) return;
    this.done = true;
    this.ready.reject(new Error(reason));
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(new Error(reason));
    }
    this.pending.clear();
    this.closed.resolve(reason);
  }
}

function connectToPipe(index) {
  return new Promise((resolve, reject) => {
    const pipe = `\\\\.\\pipe\\discord-ipc-${index}`;
    const socket = net.createConnection(pipe);
    const onError = (error) => {
      socket.destroy();
      reject(error);
    };
    socket.once("error", onError);
    socket.once("connect", () => {
      socket.off("error", onError);
      resolve(socket);
    });
  });
}

async function connectToDiscord() {
  for (let index = 0; index < 10; index++) {
    try {
      return await connectToPipe(index);
    } catch {
      // try the next Discord client
    }
  }
  throw new Error("Discord desktop is not running, or its IPC pipe is unavailable.");
}

let activeClient = null;
let stopping = false;

function shutdown() {
  if (stopping) return;
  stopping = true;
  const client = activeClient;
  if (!client) {
    process.exit(0);
  }
  client
    .setActivity(null)
    .catch(() => {})
    .finally(() => {
      client.close();
      process.exit(0);
    });
  setTimeout(() => process.exit(0), 1500).unref();
}

async function run(config) {
  const startedAt = Date.now();
  let failures = 0;

  while (!stopping) {
    let client;
    try {
      const socket = await connectToDiscord();
      client = new RpcClient(socket, config.clientId);
      activeClient = client;
      await client.ready.promise;
      await client.setActivity(buildActivity(config, startedAt));
      failures = 0;
      log('Presence is live. Your profile should say "Listening to Cephalon Veyl".');

      const refresh = setInterval(() => {
        client
          .setActivity(buildActivity(config, startedAt))
          .catch((error) => log(`Could not refresh the presence: ${error.message}`));
      }, config.refreshSeconds * 1000);
      refresh.unref?.();

      const reason = await client.closed.promise;
      clearInterval(refresh);
      activeClient = null;
      if (stopping) break;
      log(`${reason} Reconnecting in ${config.reconnectSeconds}s.`);
    } catch (error) {
      if (client) client.close();
      activeClient = null;
      if (stopping) break;
      failures += 1;
      log(failures === 1 ? `${error.message} Waiting for Discord.` : "Still waiting for Discord.");
    }

    await sleep(config.reconnectSeconds * 1000);
  }
}

async function test(config) {
  let client;
  try {
    const socket = await connectToDiscord();
    client = new RpcClient(socket, config.clientId);
    await client.ready.promise;
    await client.setActivity(buildActivity(config, Date.now()));
    log('Discord accepted the presence. It should show "Listening to Cephalon Veyl" for five seconds.');
    await sleep(5000);
    await client.setActivity(null).catch(() => {});
    log("Test presence cleared.");
  } catch (error) {
    log(`Test failed: ${error.message}`);
    process.exitCode = 1;
  } finally {
    client?.close();
    await sleep(250);
  }
}

async function clear(config) {
  let client;
  try {
    const socket = await connectToDiscord();
    client = new RpcClient(socket, config.clientId);
    await client.ready.promise;
    await client.setActivity(null);
    log("Presence cleared for this account.");
  } catch (error) {
    log(`Could not clear the presence: ${error.message}`);
    process.exitCode = 1;
  } finally {
    client?.close();
    await sleep(250);
  }
}

async function main() {
  if (args.has("--help") || args.has("-h")) {
    console.log(`CEPHALON VEYL Rich Presence

Usage:
  node presence/presence.mjs             keep the presence live
  node presence/presence.mjs --test      show it for five seconds
  node presence/presence.mjs --clear     remove the presence
  node presence/presence.mjs --config X  use another config file

The Discord desktop app must be running on this computer.`);
    return;
  }

  let config;
  try {
    config = loadConfig();
  } catch (error) {
    log(error.message);
    process.exitCode = 1;
    return;
  }

  if (args.has("--clear")) {
    await clear(config);
    return;
  }
  if (args.has("--test")) {
    await test(config);
    return;
  }

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
  await run(config);
}

main().catch((error) => {
  log(error.message);
  process.exitCode = 1;
});
