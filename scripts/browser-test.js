#!/usr/bin/env node
// Loads every example in a real, headless Chrome with a throwaway profile. Fails
// if one is rejected, if its service worker does not start, or if one of its
// pages or its worker throws. Run it with: npm run test:browser
//
// It talks to Chrome over the DevTools protocol, so it needs no dependency. Set
// CHROME_PATH if Chrome is not installed in the usual place.
"use strict";

const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: sleep } = require("node:timers/promises");

const SETTLE_MS = 1000; // Time a page gets to run its scripts and fail.
const PARALLEL_EXAMPLES = 4; // More than this saturates a small machine.
const COMMAND_TIMEOUT_MS = 15000;

const root = path.resolve(process.argv[2] ?? path.join(__dirname, ".."));
const errors = [];

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    "/usr/bin/google-chrome",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  ];
  const found = candidates.find((file) => file && fs.existsSync(file));
  if (!found) {
    throw new Error("Chrome not found. Set CHROME_PATH to its executable.");
  }
  return found;
}

// A minimal DevTools client. Messages are JSON separated by null characters, sent
// through pipe 3 and received through pipe 4. Chrome only allows loading unpacked
// extensions over a pipe, not over a debugging port.
function connect(chrome) {
  const pending = new Map();
  const exceptions = new Map(); // sessionId -> messages
  let buffer = "";
  let lastId = 0;

  chrome.stdio[4].setEncoding("utf8").on("data", (chunk) => {
    const messages = (buffer + chunk).split("\0");
    buffer = messages.pop();
    for (const message of messages.map((text) => JSON.parse(text))) {
      if (message.method === "Runtime.exceptionThrown") {
        const { exception, text } = message.params.exceptionDetails;
        exceptions.get(message.sessionId)?.push(exception?.description ?? text);
      }
      const request = pending.get(message.id);
      if (request) {
        pending.delete(message.id);
        clearTimeout(request.timer);
        if (message.error) {
          request.reject(new Error(message.error.message));
        } else {
          request.resolve(message.result);
        }
      }
    }
  });

  function send(method, params = {}, sessionId = undefined) {
    return new Promise((resolve, reject) => {
      const id = ++lastId;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`${method} timed out`));
      }, COMMAND_TIMEOUT_MS);
      pending.set(id, { resolve, reject, timer });
      chrome.stdio[3].write(`${JSON.stringify({ id, method, params, sessionId })}\0`);
    });
  }

  // Returns what the target throws, including anything from before attaching:
  // Runtime.enable replays it.
  async function collectExceptions(targetId) {
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
    const thrown = [];
    exceptions.set(sessionId, thrown);
    await send("Runtime.enable", {}, sessionId);
    await sleep(SETTLE_MS);
    return thrown;
  }

  return { send, collectExceptions };
}

async function testExample({ send, collectExceptions }, example) {
  const dir = path.join(root, example);
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"));
  const { id } = await send("Extensions.loadUnpacked", { path: dir });
  const origin = `chrome-extension://${id}/`;

  async function testWorker() {
    // The worker is only listed once it has started, which takes a moment.
    let worker;
    for (let attempt = 0; attempt < 20 && !worker; attempt += 1) {
      await sleep(250);
      const { targetInfos } = await send("Target.getTargets");
      worker = targetInfos.find(
        ({ type, url }) => type === "service_worker" && url.startsWith(origin)
      );
    }
    if (!worker) {
      errors.push(`${example}: the service worker did not start`);
      return;
    }
    for (const text of await collectExceptions(worker.targetId)) {
      errors.push(`${example}: service worker: ${text}`);
    }
  }

  async function testPage(page) {
    const { targetId } = await send("Target.createTarget", { url: origin + page });
    for (const text of await collectExceptions(targetId)) {
      errors.push(`${example}: ${page}: ${text}`);
    }
    await send("Target.closeTarget", { targetId });
  }

  const pages = fs.readdirSync(dir).filter((file) => file.endsWith(".html"));
  await Promise.all([...pages.map(testPage), ...(manifest.background ? [testWorker()] : [])]);
  return pages.length;
}

async function main() {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "browser-test-"));
  const chrome = spawn(
    findChrome(),
    [
      "--headless=new",
      "--remote-debugging-pipe",
      "--enable-unsafe-extension-debugging",
      `--user-data-dir=${profile}`,
      "--no-first-run",
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] }
  );
  const exited = new Promise((resolve) => chrome.once("close", resolve));

  try {
    const client = connect(chrome);
    const examples = fs
      .readdirSync(root)
      .filter((name) => fs.existsSync(path.join(root, name, "manifest.json")));

    let total = 0;
    const queue = [...examples];
    async function runQueue() {
      while (queue.length > 0) {
        const example = queue.shift();
        try {
          // Not "total += await ...": that reads total before waiting, and the
          // other queues would have changed it by the time it is written back.
          const opened = await testExample(client, example);
          total += opened;
        } catch (error) {
          errors.push(`${example}: ${error.message}`);
        }
      }
    }
    await Promise.all(Array.from({ length: PARALLEL_EXAMPLES }, runQueue));

    for (const error of errors) {
      console.error(`error    ${error}`);
    }
    console.log(`\n${examples.length} examples loaded, ${total} pages opened, ${errors.length} errors.`);
    if (examples.length === 0) {
      throw new Error(`No examples found in ${root}`);
    }
    await client.send("Browser.close").catch(() => {});
  } finally {
    // Browser.close is the clean way out; kill() covers a browser that hangs.
    await Promise.race([exited, sleep(5000, undefined, { ref: false })]);
    chrome.kill();
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
  process.exitCode = errors.length > 0 ? 1 : 0;
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
