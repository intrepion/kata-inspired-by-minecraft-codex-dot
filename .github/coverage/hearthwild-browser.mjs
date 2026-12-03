import assert from "node:assert/strict";
import { chromium } from "playwright";

import { resolve } from "node:path";
import { createServer } from "vite";
import instrument from "istanbul-lib-instrument";
import coverage from "istanbul-lib-coverage";
import maps from "istanbul-lib-source-maps";

const files = ["src/main.ts", "src/model.ts"].map(file => resolve(file));
const server = await createServer({
  configFile: false,
  server: { host: "127.0.0.1", port: 4280, strictPort: true, hmr: false },
  optimizeDeps: { include: ["three"] },
  plugins: [{
    name: "test-authored-hearthwild-coverage",
    enforce: "post",
    transform(code, id) {
      if (!files.includes(id)) return;
      const instrumenter = instrument.createInstrumenter({ esModules: true, produceSourceMap: true });
      const result = instrumenter.instrumentSync(code, id, this.getCombinedSourcemap());
      return { code: result, map: instrumenter.lastSourceMap() };
    },
  }],
});

let browser;
try {
  await server.listen();
  browser = await chromium.launch({
  headless: true,
  args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.setDefaultTimeout(8000);
  const faults = [];
  page.on("pageerror", error => faults.push(error.message));
  const origin = "http://127.0.0.1:4280/";
  const response = await page.goto(origin);
  assert.equal(response?.status(), 200);
  await page.locator("#fallback").click();
  await page.keyboard.press("e");
  const boards = page.locator('[data-recipe="boards"]');
  await boards.waitFor({ state: "visible" });
  assert.equal(await boards.isDisabled(), true);
  await page.keyboard.press("e");
  await boards.waitFor({ state: "detached" });
  await page.keyboard.press("Escape");
  await page.locator("#fresh").click();
  await page.locator("#cancel").click();
  await page.locator("#creative").check();
  await page.locator("#resume").click();
  await page.keyboard.press("4");
  assert.match(await page.locator("#hotbar .selected").innerText(), /∞/u);
  await page.keyboard.press("e");
  await page.getByText("Every block is ready.").waitFor({ state: "visible" });
  await page.keyboard.press("e");
  await page.keyboard.press("r");
  await page.getByText("Back in a clear spot. Your pack is safe.").waitFor({ state: "visible" });
  await page.setViewportSize({ width: 1024, height: 768 });
  assert.ok(await page.locator("canvas").isVisible());
  assert.deepEqual(faults, []);
  const raw = await page.evaluate(() => globalThis.__coverage__);
  assert.ok(raw);
  assert.deepEqual(Object.keys(raw).sort(), [...files].sort());
  const report = await maps.createSourceMapStore().transformCoverage(coverage.createCoverageMap(raw));
  assert.deepEqual(report.files().map(file => resolve(file)).sort(), [...files].sort());
  for (const file of report.files()) {
    const summary = report.fileCoverageFor(file).toSummary().data;
    console.log("AUTHORED", file, JSON.stringify({lines: summary.lines, branches: summary.branches}));
  }
  const { lines, branches } = report.getCoverageSummary().data;
  console.log("AUTHORED TOTAL", JSON.stringify({ lines, branches }));
} finally {
  try { await browser?.close(); } finally { await server.close(); }
}
