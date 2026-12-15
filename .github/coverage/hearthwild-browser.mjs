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
  await boards.waitFor({ state: "hidden" });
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
  await page.keyboard.press("Escape");
  await page.locator("#sound").uncheck();
  await page.locator("#sound").check();
  await page.locator("#sensitivity").fill("0.003");
  await page.locator("#resume").click();
  // A separate model instance tests rules without mutating the running game.
  const model = await page.evaluate(async () => {
    const { Game, HEIGHT, World, decodeSave, encodeSave, flightStep } = await import("/src/model.ts");
    const g = new Game();
    const duplicate = [];
    for (let y = 5; y <= 8; y++) duplicate.push(g.mine({ x: 20, y, z: 16 }));
    const craft = g.craft("boards");
    const p = { x: 20, y: 5, z: 20 };
    const blocked = g.place(p, "board", { x: 20.5, y: 5, z: 20.5 });
    const placed = g.place(p, "board", { x: 22.5, y: 5, z: 20.5 });
    const second = g.place(p, "board", { x: 22.5, y: 5, z: 20.5 });
    const saved = decodeSave(encodeSave(g, g.world.safeSpawn()));
    const w = new World();
    const flyer = { x: 20.5, y: HEIGHT - 5, z: 20.5 };
    const unobstructed = flightStep(w, flyer, 1, .1).y;
    w.set(20, flyer.y + 2, 20, "wood");
    return {
      duplicate, craft, blocked, placed, second, boards: g.inventory.board,
      saved: saved?.game.world.get(p.x, p.y, p.z), corrupt: decodeSave("{broken"),
      stopped: flightStep(w, flyer, 1, .1).y < unobstructed,
      invalid: flightStep(w, flyer, 1, 0).y === flyer.y,
    };
  });
  assert.deepEqual(model, {
    duplicate: [true, true, true, true], craft: true, blocked: false,
    placed: true, second: false, boards: 7, saved: "board", corrupt: null,
    stopped: true, invalid: true,
  });
  const slot = page.locator("#hotbar .selected");
  const beforeWheel = await slot.getAttribute("data-item");
  assert.ok(beforeWheel);
  await page.mouse.wheel(0, 80);
  await page.waitForFunction(before => document.querySelector("#hotbar .selected")?.getAttribute("data-item") !== before, beforeWheel);
  await page.mouse.wheel(0, -80);
  await page.waitForFunction(before => document.querySelector("#hotbar .selected")?.getAttribute("data-item") === before, beforeWheel);
  const view = page.locator("canvas").first();
  const box = await view.boundingBox();
  assert.ok(box);
  const x = box.x + box.width * .58, y = box.y + box.height * .44;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 36, y + 12, { steps: 3 });
  await page.mouse.up();
  assert.ok(await view.isVisible());
  const snapshots = [await page.evaluate(() => globalThis.__coverage__)];
  await page.reload();
  await page.getByText("Welcome back. Your glade remembers.").waitFor({ state: "visible" });
  await page.locator("#fallback").click();
  await page.keyboard.press("Escape");
  assert.ok(await page.locator("#creative").isChecked());
  await page.locator("#fresh").click();
  await page.locator("#confirmfresh").click();
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("#creative").isChecked(), false);
  await page.locator("#resume").click();
  snapshots.push(await page.evaluate(() => globalThis.__coverage__));

  // Exercise the real F/G key handlers from a save with level footing and
  // a wooden block in front of a stone backstop. The running app owns all edits.
  const fixture = await page.evaluate(async () => {
    const { Game, encodeSave } = await import("/src/model.ts");
    const g = new Game();
    const player = { x: 20.5, y: 10, z: 20.5 };
    for (let z = 16; z <= 21; z++) {
      for (let y = 10; y <= 12; y++) g.world.set(20, y, z, "air");
    }
    for (let x = 19; x <= 21; x++) for (let z = 19; z <= 22; z++) g.world.set(x, 9, z, "wood");
    g.inventory.wood = 4;
    g.world.set(20, 11, 18, "wood");
    g.world.set(20, 11, 16, "stone");
    return encodeSave(g, player);
  });
  await page.close();
  const key = "hearthwild.save.v1";
  // Pause before writing the fixture so unload from the first scenario
  // cannot overwrite the starting state of this separately isolated page.
  const play = await browser.newPage({ viewport: { width: 1024, height: 768 } });
  play.setDefaultTimeout(8000);
  play.on("pageerror", error => faults.push(error.message));
  await play.addInitScript(({key, fixture}) => localStorage.setItem(key, fixture), {key, fixture});
  await play.goto(origin);
  await play.getByText("Welcome back. Your glade remembers.").waitFor({ state: "visible" });
  await play.locator("#fallback").click();
  await play.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await play.keyboard.press("f");
  await play.waitForFunction(key => JSON.parse(localStorage.getItem(key)).inventory.wood === 5, key);
  // Gathering the stone backstop without a pick must leave it intact.
  await play.evaluate(() => new Promise(resolve => setTimeout(resolve, 250)));
  await play.keyboard.press("f");
  await play.getByText("Craft a stoneworker pick first.",{exact:true}).waitFor({state:"visible"});
  await play.evaluate(() => new Promise(resolve => setTimeout(resolve, 250)));
  await play.keyboard.press("2");
  await play.keyboard.press("g");
  await play.getByText("Cannot place here: occupied, outside the glade, or no blocks carried.",{exact:true}).waitFor({state:"visible"});
  // The game debounces gathering and placement for 220 ms.
  await play.evaluate(() => new Promise(resolve => setTimeout(resolve, 250)));
  await play.keyboard.press("1");
  await play.keyboard.press("g");
  await play.waitForFunction(key => {
    const save = JSON.parse(localStorage.getItem(key));
    return save.inventory.wood === 4 && save.edits.some(([cell, item]) => cell === "20,11,17" && item === "wood");
  }, key);
  await play.keyboard.press("e");
  const craftBoards = play.locator('[data-recipe="boards"]');
  await craftBoards.click();
  await play.waitForFunction(key => {
    const p = JSON.parse(localStorage.getItem(key));
    return p.inventory.wood === 0 && p.inventory.board === 8;
  }, key);
  await play.keyboard.press("e");
  const modelPosition = () => play.evaluate(key => JSON.parse(localStorage.getItem(key)).player, key);
  const renderedFrames = count => play.evaluate(count => new Promise(resolve => {
    const frame = () => --count === 0 ? resolve() : requestAnimationFrame(frame);
    requestAnimationFrame(frame);
  }), count);
  await play.keyboard.press("Escape");
  const moved = await modelPosition();
  await play.locator("#creative").check();
  await play.locator("#resume").click();
  await play.keyboard.down("Space");
  await renderedFrames(10);
  await play.keyboard.up("Space");
  await play.keyboard.press("Escape");
  const lifted = await modelPosition();
  assert.ok(lifted.y > moved.y + .02, `creative flight lifts the player: ${moved.y} to ${lifted.y}`);
  await play.locator("#resume").click();
  await play.keyboard.down("ControlLeft");
  await renderedFrames(6);
  await play.keyboard.up("ControlLeft");
  await play.keyboard.press("Escape");
  assert.ok((await modelPosition()).y < lifted.y - .02, "creative flight descends");
  snapshots.push(await play.evaluate(() => globalThis.__coverage__));
  await play.close();

  // A corrupt primary save should recover the last good backup.
  const restored = await browser.newPage();
  restored.on("pageerror", error => faults.push(error.message));
  await restored.addInitScript(({key, fixture}) => {
    localStorage.setItem(key, "{truncated");
    localStorage.setItem(key + ".backup", fixture);
  }, {key,fixture});
  await restored.goto(origin);
  await restored.getByText("Welcome back. Your glade remembers.").waitFor({state:"visible"});
  await restored.locator("#fallback").click();
  await restored.keyboard.press("e");
  assert.equal(await restored.locator('[data-recipe="boards"]').isDisabled(), false);

  // Storage failure must not prevent entering the world or opening crafting.
  const unsaved = await browser.newPage();
  unsaved.on("pageerror", error => faults.push(error.message));
  await unsaved.addInitScript(() => {
    for (const name of ["getItem","setItem"]) {
      Storage.prototype[name] = () => { throw new DOMException("Blocked for this fixture", "SecurityError"); };
    }
  });
  await unsaved.goto(origin);
  await unsaved.getByText("Storage unavailable. This visit cannot be saved.",{exact:true}).waitFor({state:"visible"});
  await unsaved.locator("#fallback").click();
  await unsaved.keyboard.press("e");
  await unsaved.getByText("Your pack & workbench",{exact:true}).waitFor({state:"visible"});
  snapshots.push(await unsaved.evaluate(() => globalThis.__coverage__));
  await unsaved.close();

  // A denied pointer lock should leave keyboard-only play available.
  const keyboardOnly = await browser.newPage();
  keyboardOnly.on("pageerror", error => faults.push(error.message));
  await keyboardOnly.addInitScript(() => {
    HTMLCanvasElement.prototype.requestPointerLock = () =>
      Promise.reject(new DOMException("Pointer lock denied for fixture", "NotAllowedError"));
  });
  await keyboardOnly.goto(origin);
  await keyboardOnly.locator("#start").click();
  await keyboardOnly.getByText("Mouse capture unavailable. Drag to look or use arrow keys.",{exact:true}).waitFor({state:"visible"});
  await keyboardOnly.evaluate(() => document.dispatchEvent(new Event("pointerlockerror")));
  await keyboardOnly.getByText("Use arrow keys or drag to look.",{exact:true}).waitFor({state:"visible"});
  await keyboardOnly.keyboard.press("Escape");
  await keyboardOnly.locator("#recover").click();
  await keyboardOnly.getByText("Back in a clear spot. Your pack is safe.",{exact:true}).waitFor({state:"visible"});
  await keyboardOnly.keyboard.press("e");
  await keyboardOnly.getByText("Your pack & workbench",{exact:true}).waitFor({state:"visible"});
  snapshots.push(await keyboardOnly.evaluate(() => globalThis.__coverage__));
  await keyboardOnly.close();
  // Verify legacy migration and malformed saves using the same authored
  // decoder that restores the browser profile.
  const recovery = await restored.evaluate(async () => {
    const { Game, World, decodeSave, encodeSave, flightStep } = await import("/src/model.ts");
    const g = new Game();
    const spawn = g.world.safeSpawn();
    g.inventory.board = 4;
    g.inventory.wood = 2;
    const crafted = g.craft("pick");
    const duplicate = g.craft("pick");
    const stone = g.mine({ x: 23, y: 5, z: 18 });
    const fuel = g.craft("glow");
    const placed = g.place({ x: 24, y: 5, z: 20 }, "glow", spawn);
    const raw = JSON.parse(encodeSave(g, spawn));
    const invalid = [
      { ...raw, inventory: { ...raw.inventory, glow: -1 } },
      { ...raw, edits: [...raw.edits, raw.edits[0]] },
      { ...raw, edits: [...raw.edits, ["0,0,0", "air"]] },
      { ...raw, edits: [...raw.edits, ["12,10", "wood"]] },
      { ...raw, placedGlow: 0 },
    ].map(save => decodeSave(JSON.stringify(save)) === null);
    const old = { ...raw, player: { x: 20.5, y: 0, z: 20.5 } };
    delete old.gatheredStone;
    delete old.creative;
    const migrated = decodeSave(JSON.stringify(old));
    const wall = new World();
    const flyer = { x: 20.5, y: 10, z: 20.5 };
    return {
      crafted, duplicate, stone, fuel, placed, invalid,
      safe: migrated?.player, spawn,
      creative: migrated?.game.creative,
      gatheredStone: migrated?.game.gatheredStone,
      glow: migrated?.game.inventory.glow,
      placedGlow: migrated?.game.placedGlow,
      invalidMotion: flightStep(wall, flyer, Infinity, .1),
      flyer,
    };
  });
  assert.deepEqual(recovery, {
    crafted: true, duplicate: false, stone: true, fuel: true, placed: true,
    invalid: [true, true, true, true, true], safe: recovery.spawn, spawn: recovery.spawn,
    creative: false, gatheredStone: true, glow: 1, placedGlow: 1,
    invalidMotion: recovery.flyer, flyer: recovery.flyer,
  });
  snapshots.push(await restored.evaluate(() => globalThis.__coverage__));
  await restored.close();

  // Menu, hotbar, and movement controls are tested through the real page.
  // Release held movement while paused, then resume; it must not get stuck.
  const controls = await browser.newPage({ viewport: { width: 1024, height: 768 } });
  controls.on("pageerror", error => faults.push(error.message));
  await controls.addInitScript(({key, fixture}) => localStorage.setItem(key, fixture), {key, fixture});
  await controls.goto(origin);
  await controls.locator("#fallback").click();
  const frame = () => controls.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
  const position = () => controls.evaluate(key => JSON.parse(localStorage.getItem(key)).player, key);
  await controls.locator('#hotbar [data-item="glow"]').click();
  assert.equal(await controls.locator("#hotbar .selected").getAttribute("data-item"), "glow");
  const packed = await controls.evaluate(key => JSON.parse(localStorage.getItem(key)), key);
  // Right-click is the non-lock placement gesture. The selected, empty slot
  // must not alter either the pack or the aimed-at block.
  await controls.locator("canvas").click({ button: "right", position: { x: 512, y: 350 } });
  await controls.getByText("Cannot place here: occupied, outside the glade, or no blocks carried.", { exact: true }).waitFor({ state: "visible" });
  const unchanged = await controls.evaluate(key => JSON.parse(localStorage.getItem(key)), key);
  assert.deepEqual(unchanged.edits, packed.edits);
  assert.deepEqual(unchanged.inventory, packed.inventory);
  await controls.locator("#craft").click();
  await controls.getByRole("heading", { name: "Your pack & workbench" }).waitFor({ state: "visible" });
  await controls.keyboard.press("Escape");
  await controls.locator("#modal").waitFor({ state: "hidden" });
  // The browser event is injected instead of switching the user's desktop.
  await controls.evaluate(() => {
    Object.defineProperty(document, "hidden", { value: true, configurable: true });
    try { document.dispatchEvent(new Event("visibilitychange")); }
    finally { delete document.hidden; }
  });
  await controls.getByRole("heading", { name: "A moment by the hearth." }).waitFor({ state: "visible" });
  await controls.locator("#resume").click();
  for (let i = 0; i < 4; i++) await frame();
  await controls.keyboard.down("Space");
  for (let i = 0; i < 5; i++) await frame();
  await controls.keyboard.up("Space");
  await controls.keyboard.press("Escape");
  await controls.locator("#resume").waitFor({ state: "visible" });
  const jumped = await position();
  assert.ok(jumped.y > 10.05, "a grounded Space press jumps");
  await controls.locator("#resume").click();
  await controls.keyboard.down("KeyW");
  for (let i = 0; i < 4; i++) await frame();
  await controls.evaluate(() => window.dispatchEvent(new Event("blur")));
  await controls.locator("#resume").waitFor({ state: "visible" });
  await controls.keyboard.up("KeyW");
  const before = await position();
  assert.ok(before.z < jumped.z - .02, "the held movement key moves forward before blur");
  await controls.locator("#resume").click();
  for (let i = 0; i < 5; i++) await frame();
  await controls.keyboard.press("Escape");
  const after = await position();
  assert.deepEqual({ x: after.x, z: after.z }, { x: before.x, z: before.z });
  // Walk along each axis on the level test clearing. The saved position
  // measures the actual player, not a synthetic callback or key counter.
  let last = after;
  for (const [code, axis, direction] of [["KeyA", "x", -1], ["KeyD", "x", 1], ["KeyS", "z", 1]]) {
    await controls.locator("#resume").click();
    if (code === "KeyS") await controls.keyboard.down("ShiftLeft");
    await controls.keyboard.down(code);
    for (let i = 0; i < 5; i++) await frame();
    await controls.keyboard.up(code);
    if (code === "KeyS") await controls.keyboard.up("ShiftLeft");
    await controls.keyboard.press("Escape");
    const next = await position();
    assert.ok((next[axis] - last[axis]) * direction > .02, code + " moves along the expected axis");
    last = next;
  }
  // Prove keyboard look changes the subsequent direction of movement.
  await controls.locator("#resume").click();
  await controls.keyboard.down("ArrowLeft");
  for (let i = 0; i < 8; i++) await frame();
  await controls.keyboard.up("ArrowLeft");
  await controls.keyboard.down("KeyW");
  for (let i = 0; i < 6; i++) await frame();
  await controls.keyboard.up("KeyW");
  await controls.keyboard.press("Escape");
  const turned = await position();
  assert.ok(turned.x < last.x - .01, "left look rotates the movement heading");
  assert.ok(turned.z < last.z - .02, "forward still advances after turning");
  snapshots.push(await controls.evaluate(() => globalThis.__coverage__));
  await controls.close();
  // An invalid primary with no usable backup starts a fresh world.
  const damaged = await browser.newPage();
  damaged.on("pageerror", error => faults.push(error.message));
  await damaged.addInitScript(key => localStorage.setItem(key, "{unfinished"), key);
  await damaged.goto(origin);
  await damaged.getByText("A damaged save was ignored. A fresh glade is ready.", { exact: true }).waitFor();
  snapshots.push(await damaged.evaluate(() => globalThis.__coverage__));
  await damaged.close();

  // Use the shipped touch controls and a separate, flat test clearing.
  const touch = await browser.newPage({ viewport: { width: 840, height: 650 }, hasTouch: true });
  touch.setDefaultTimeout(10000);
  touch.on("pageerror", error => faults.push(error.message));
  await touch.addInitScript(({key, fixture}) => {
    localStorage.setItem(key, fixture);
    HTMLCanvasElement.prototype.requestPointerLock = () => {
      throw new Error("Touch must not request pointer lock");
    };
  }, {key, fixture});
  await touch.goto(origin);
  await touch.locator("#start").tap();
  assert.equal(await touch.locator("#modal").isVisible(), false);
  const readTouchSave = () => touch.evaluate(key => JSON.parse(localStorage.getItem(key)), key);
  await touch.locator("#touch-mine").tap();
  await touch.waitForFunction(key => JSON.parse(localStorage.getItem(key)).inventory.wood === 5, key);
  await touch.evaluate(() => new Promise(resolve => setTimeout(resolve, 250)));
  await touch.locator("#touch-place").tap();
  await touch.waitForFunction(key => JSON.parse(localStorage.getItem(key)).inventory.wood === 4, key);
  const beforeTouch = await readTouchSave();
  const right = touch.locator('#touch [data-key="KeyD"]');
  const touchBox = await right.boundingBox();
  assert.ok(touchBox);
  const input = await touch.context().newCDPSession(touch);
  await input.send("Input.dispatchTouchEvent", {type: "touchStart", touchPoints: [{x:touchBox.x+touchBox.width/2,y:touchBox.y+touchBox.height/2}]});
  await touch.evaluate(() => new Promise(resolve => {
    let n = 5;
    const step = () => --n ? requestAnimationFrame(step) : resolve();
    requestAnimationFrame(step);
  }));
  await input.send("Input.dispatchTouchEvent", {type: "touchCancel", touchPoints: []});
  await input.detach();
  await touch.waitForFunction(({key, x}) => JSON.parse(localStorage.getItem(key)).player.x > x + .02, {key, x:beforeTouch.player.x}, { timeout: 12000 });
  const afterTouch = await readTouchSave();
  assert.ok(afterTouch.player.x > beforeTouch.player.x, "touch movement autosaves without leaving play");
  await touch.locator("#pause").tap();
  await touch.locator("#resume").tap();
  snapshots.push(await touch.evaluate(() => globalThis.__coverage__));
  await touch.close();

  // Above the world, the ray has no possible target. This is independent of
  // frame rate, key hold time and whether a prior resume has rendered yet.
  const sky = await browser.newPage({ viewport: { width: 840, height: 650 }, hasTouch: true });
  sky.setDefaultTimeout(10000);
  sky.on("pageerror", error => faults.push(error.message));
  await sky.addInitScript(({key, fixture}) => {
    const save = JSON.parse(fixture);
    save.creative = true;
    save.player.y = 23; // Above the test clearing and its five-block interaction reach.
    localStorage.setItem(key, JSON.stringify(save));
  }, {key, fixture});
  await sky.goto(origin);
  await sky.getByText("Welcome back. Your glade remembers.",{exact:true}).waitFor();
  await sky.locator("#fallback").tap();
  await sky.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await sky.locator("#target").textContent(),"");
  await sky.locator("#touch-mine").tap();
  await sky.getByText("Move closer and aim at a block.", {exact:true}).waitFor();
  snapshots.push(await sky.evaluate(() => globalThis.__coverage__));
  await sky.close();

  // Coverage follows the authored model through the same browser import.
  const lights = await browser.newPage();
  lights.on("pageerror", error => faults.push(error.message));
  await lights.goto(origin);
  const lit = await lights.evaluate(async () => {
    const { Game, World, HEIGHT, SIZE, decodeSave, encodeSave } = await import("/src/model.ts");
    const g = new Game();
    const empty = new World();
    empty.cells.clear();
    const spawn = empty.safeSpawn();
    g.pick = true;
    g.gatheredStone = true;
    for (let x = 5; x < 11; x++) g.world.set(x, 8, 5, "board");
    for (let x = 5; x < 18; x++) g.world.set(x, 9, 6, "glow");
    const raw = encodeSave(g, g.world.safeSpawn());
    const save = JSON.parse(raw);
    const invalid = [
      { ...save, edits: save.edits.concat([["05,8,5", "board"]]) },
      { ...save, placedBoards: save.placedBoards + 1 },
      { ...save, creative: "yes" },
      { ...save, gatheredStone: "yes" },
    ].every(data => decodeSave(JSON.stringify(data)) === null);
    const builder = new Game();
    const feet = { x:20.5, y:10, z:20.5 };
    const invalidPoint = builder.world.collides({...feet,x:NaN});
    builder.inventory.wood = 1;
    const outside = builder.place({x:SIZE,y:10,z:20}, "wood", feet);
    builder.creative = true;
    const build = builder.place({x:15,y:10,z:20}, "glow", feet);
    const remove = builder.mine({x:15,y:10,z:20});
    const meadow = builder.mine({x:20,y:4,z:20});
    return {
      spawn, expected:{x:20.5,y:HEIGHT+1,z:20.5}, invalid, raw,
      invalidPoint,outside,build,remove,meadow,inventory:builder.inventory,
      tooLong:decodeSave(" ".repeat(2_000_001))===null,
    };
  });
  assert.deepEqual(lit.spawn,lit.expected);
  assert.ok(lit.invalid && lit.invalidPoint && lit.tooLong);
  assert.equal(lit.outside,false);
  assert.ok(lit.build && lit.remove && lit.meadow);
  assert.equal(lit.inventory.wood,1);
  assert.equal(lit.inventory.glow,0);
  assert.equal(lit.inventory.dirt,0);
  snapshots.push(await lights.evaluate(() => globalThis.__coverage__));
  await lights.close();
  const litWorld = await browser.newPage();
  litWorld.setDefaultTimeout(8000);
  litWorld.on("pageerror", error => faults.push(error.message));
  await litWorld.addInitScript(({key, raw}) => localStorage.setItem(key, raw), {key, raw:lit.raw});
  await litWorld.goto(origin);
  await litWorld.locator("#fallback").click();
  await litWorld.getByText("The glade is yours.", {exact:true}).waitFor();
  await litWorld.keyboard.press("e");
  assert.equal(await litWorld.locator('[data-recipe="pick"]').isDisabled(), true);
  snapshots.push(await litWorld.evaluate(() => globalThis.__coverage__));
  await litWorld.close();
  // Emulate only the browser's pointer-lock boundary in a separate test page.
  // Real click/move events still go through the game, with no OS capture.
  const captured = await browser.newPage({viewport:{width:1000,height:740}});
  captured.setDefaultTimeout(8000);
  captured.on("pageerror", error => faults.push(error.message));
  await captured.addInitScript(({key,fixture}) => {
    localStorage.setItem(key,fixture);
    let lock = null;
    Object.defineProperty(document,"pointerLockElement",{configurable:true,get:()=>lock});
    document.exitPointerLock = () => {
      if (!lock) return;
      lock = null;
      document.dispatchEvent(new Event("pointerlockchange"));
    };
    let tried = false;
    HTMLCanvasElement.prototype.requestPointerLock = function () {
      if (!tried) { tried=true; throw new DOMException("Pointer lock unavailable", "NotSupportedError"); }
      lock=this;
    };
  }, {key,fixture});
  await captured.goto(origin);
  await captured.keyboard.press("Escape");
  await captured.keyboard.press("w");
  assert.ok(await captured.locator("#start").isVisible());
  const capturedCanvas = captured.locator("canvas").first();
  await capturedCanvas.dispatchEvent("pointerdown", {button:0});
  await capturedCanvas.dispatchEvent("pointermove", {movementX:5});
  const closedSlot = await captured.locator("#hotbar .selected").getAttribute("data-item");
  await captured.mouse.wheel(0,80);
  assert.equal(await captured.locator("#hotbar .selected").getAttribute("data-item"),closedSlot);
  await captured.locator("#start").click();
  await captured.getByText("Drag to look or use arrow keys.",{exact:true}).waitFor();
  await captured.evaluate(() => {
    const canvas=document.querySelector("canvas");
    Object.defineProperty(document,"pointerLockElement",{configurable:true,get:()=>canvas});
    document.exitPointerLock=()=>{
      Object.defineProperty(document,"pointerLockElement",{configurable:true,get:()=>null});
      document.dispatchEvent(new Event("pointerlockchange"));
    };
  });
  await capturedCanvas.click({position:{x:500,y:320}});
  await captured.waitForFunction(key => JSON.parse(localStorage.getItem(key)).inventory.wood===5,key);
  await capturedCanvas.dispatchEvent("pointermove", {movementX:0,movementY:0});
  await captured.evaluate(() => document.exitPointerLock());
  await captured.getByRole("heading",{name:"A moment by the hearth."}).waitFor();
  await captured.locator("#resume").click();
  await captured.evaluate(() => new Promise(resolve => setTimeout(resolve,250)));
  await capturedCanvas.click({position:{x:500,y:320}});
  const currentPack = await captured.evaluate(key => JSON.parse(localStorage.getItem(key)).inventory.wood, key);
  assert.equal(currentPack,5,"the desktop click cannot collect the stone without a pick");
  await captured.keyboard.down("KeyW");
  await captured.keyboard.down("KeyW");
  await captured.keyboard.up("KeyW");
  await captured.keyboard.down("ArrowRight");
  await captured.keyboard.down("ArrowDown");
  await captured.evaluate(() => new Promise(resolve => {
    let n=3;
    const f=()=>--n?requestAnimationFrame(f):resolve();
    requestAnimationFrame(f);
  }));
  await captured.keyboard.up("ArrowRight");
  await captured.keyboard.up("ArrowDown");
  await captured.keyboard.down("ArrowUp");
  await captured.evaluate(() => new Promise(resolve => {
    let n=3;
    const f=()=>--n?requestAnimationFrame(f):resolve();
    requestAnimationFrame(f);
  }));
  await captured.keyboard.up("ArrowUp");
  await captured.keyboard.press("Escape");
  snapshots.push(await captured.evaluate(() => globalThis.__coverage__));
  await captured.close();

  assert.deepEqual(faults, []);
  const raw = coverage.createCoverageMap({});
  for (const snapshot of snapshots) {
    assert.ok(snapshot);
    assert.deepEqual(Object.keys(snapshot).sort(), [...files].sort());
    raw.merge(snapshot);
  }
  const report = await maps.createSourceMapStore().transformCoverage(raw);
  assert.deepEqual(report.files().map(file => resolve(file)).sort(), [...files].sort());
  for (const file of report.files()) {
    const measured = report.fileCoverageFor(file);
    const summary = measured.toSummary().data;
    console.log("UNCOVERED LINES", file, JSON.stringify(measured.getUncoveredLines()));
    console.log("BRANCH GAPS", file, JSON.stringify(Object.entries(measured.b).filter(([, hits]) => hits.some(n => n === 0)).map(([id, hits]) => [measured.branchMap[id].loc?.start.line ?? measured.branchMap[id].locations[0]?.start.line ?? null, hits])));
    console.log("AUTHORED", file, JSON.stringify({lines: summary.lines, branches: summary.branches}));
  }
  const { lines, branches } = report.getCoverageSummary().data;
  console.log("AUTHORED TOTAL", JSON.stringify({ lines, branches }));
} finally {
  try { await browser?.close(); } finally { await server.close(); }
}
