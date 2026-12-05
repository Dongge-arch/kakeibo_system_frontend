// 2026-12-05 Codex: Home Server の公開モードと外部 API で Cookie の扱いを検証する。
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL("../src/api/client.ts", import.meta.url))],
  bundle: true,
  format: "esm",
  write: false,
  define: { "import.meta.env": "{}" }
});
const compiled = Buffer.from(outputFiles[0].contents).toString("base64");
const origin = "https://home.example.invalid";

for (const [name, apiBaseUrl, readOnlySnapshot, credentials] of [
  ["書込み可能な同一オリジン", origin, false, "same-origin"],
  ["閲覧専用の同一オリジン", origin, true, "same-origin"],
  ["別オリジン API", "https://api.example.invalid", false, "omit"]
]) {
  test(name, async (context) => {
    for (const [key, value] of Object.entries({
      window: { location: { origin }, __KAKEIBO_CONFIG__: { apiBaseUrl, readOnlySnapshot, apiKey: "fixture" } },
      localStorage: { getItem: () => null }
    })) {
      const saved = Object.getOwnPropertyDescriptor(globalThis, key);
      Object.defineProperty(globalThis, key, { configurable: true, value });
      context.after(() => saved ? Object.defineProperty(globalThis, key, saved) : delete globalThis[key]);
    }
    const fetch = context.mock.method(globalThis, "fetch", async () => Response.json({ userId: "fixture" }));
    const { api } = await import(`data:text/javascript;base64,${compiled}#${credentials}-${readOnlySnapshot}`);
    assert.equal((await api.auth.login("fixture@example.invalid", "fixture")).userId, "fixture");
    assert.equal(fetch.mock.callCount(), 1);
    const [url, options] = fetch.mock.calls[0].arguments;
    assert.equal(url, `${apiBaseUrl}/user/login`);
    assert.equal(options.credentials, credentials);
  });
}
