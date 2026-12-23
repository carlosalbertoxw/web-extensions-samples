// Tests for the validator: each one writes a tiny broken extension to a temporary
// folder and checks that the problem is reported. Run them with: npm test
"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const MANIFEST = { manifest_version: 3, name: "Sample", version: "1.0.0", description: "A sample." };

// Runs the validator over a single example made of the given files.
function validate(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "validate-test-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  for (const [name, content] of Object.entries(files)) {
    const file = path.join(root, "sample", name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof content === "string" ? content : JSON.stringify(content));
  }
  const run = spawnSync(process.execPath, [path.join(__dirname, "validate.js"), root], {
    encoding: "utf8",
  });
  return { status: run.status, errors: run.stderr };
}

test("accepts a correct example", (t) => {
  const { status, errors } = validate(t, {
    "manifest.json": { ...MANIFEST, permissions: ["storage"] },
    "popup.js": "chrome.storage.local.get();",
  });
  assert.equal(errors, "");
  assert.equal(status, 0);
});

test("ignores APIs that are only mentioned in comments", (t) => {
  const { status } = validate(t, {
    "manifest.json": MANIFEST,
    "popup.js": "// See chrome.storage.\nconsole.log(1);",
  });
  assert.equal(status, 0);
});

const L10N = { ...MANIFEST, name: "__MSG_name__", default_locale: "en" };

const BROKEN = {
  "an API used without its permission": [
    { "manifest.json": MANIFEST, "popup.js": "chrome.storage.local.get();" },
    /does not declare the "storage" permission/,
  ],
  "an invalid manifest": [{ "manifest.json": "{ bad" }, /manifest\.json is not valid JSON/],
  "a file that does not exist": [
    { "manifest.json": { ...MANIFEST, action: { default_popup: "popup.html" } } },
    /references "popup\.html", which does not exist/,
  ],
  "an inline script": [
    { "manifest.json": MANIFEST, "popup.html": "<script>alert(1)</script>" },
    /inline <script>/,
  ],
  "a syntax error": [{ "manifest.json": MANIFEST, "popup.js": "const = 1;" }, /SyntaxError/],
  "a syntax error in a module": [
    { "manifest.json": MANIFEST, "popup.js": "export const = 1;" },
    /SyntaxError/,
  ],
  "action.onClicked together with a popup": [
    {
      "manifest.json": { ...MANIFEST, action: { default_popup: "popup.html" } },
      "popup.html": "",
      "background.js": "chrome.action.onClicked.addListener(() => {});",
    },
    /never fires while a default_popup is set/,
  ],
  "an invalid default locale": [
    { "manifest.json": L10N, "_locales/en/messages.json": "{ bad" },
    /_locales\/en\/messages\.json is not valid JSON/,
  ],
  "a missing translation": [
    {
      "manifest.json": L10N,
      "_locales/en/messages.json": { name: { message: "Sample" } },
      "_locales/es/messages.json": {},
    },
    /_locales\/es\/messages\.json is missing the key "name"/,
  ],
};

for (const [problem, [files, expected]] of Object.entries(BROKEN)) {
  test(`reports ${problem}`, (t) => {
    const { status, errors } = validate(t, files);
    assert.match(errors, expected);
    assert.equal(status, 1);
  });
}
