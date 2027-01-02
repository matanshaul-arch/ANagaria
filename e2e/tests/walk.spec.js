// Task 19: walking inside a walk-in closet.
const { test, expect, axeViolations } = require("./fixtures");

const button = (page) => page.locator("#walk-btn");
const stage = (page) => page.locator(".stage");

async function open(page, category = "walkin") {
  await page.goto(`/designer.html?category=${category}`);
  await page.locator("#panel h1").waitFor({ state: "attached" })  /* a closed sheet on a phone */;
}
async function enter(page) {
  await button(page).click();
  await expect(button(page)).toHaveText("יציאה מהחדר");
}
const shot = async (page, name) => { if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/${name}.png` }); };

test("הכניסה מוצעת רק בחדר ארונות", async ({ page }) => {
  await open(page, "wardrobe");
  await expect(button(page)).toBeHidden();
  await open(page);
  await expect(button(page)).toBeVisible();
  await expect(page.locator("#walk-pad")).toBeHidden();
});

test("נכנסים, מסתובבים במקלדת, ו-Escape מחזיר בדיוק למבט הקודם", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page);
  const canvas = page.locator(".stage canvas");
  const before = await canvas.screenshot();
  await shot(page, "outside");
  await enter(page);
  await expect(stage(page)).toBeFocused();
  await expect(page.locator("#sr-live")).toHaveText(/נכנסתם לחדר הארונות/);
  await expect(page.locator("#walk-look")).toHaveText(/קיר 1, תא/);
  await shot(page, "inside");
  for (let i = 0; i < 6; i++) await page.keyboard.press("ArrowLeft");
  await expect(page.locator("#walk-look")).toHaveText(/קיר 2, תא/);
  await expect(page.locator("#sr-live")).toHaveText(/קיר 2, תא/);
  await shot(page, "inside-left");
  await page.keyboard.press("Escape");
  await expect(button(page)).toHaveText("כניסה פנימה");
  await expect(button(page)).toBeFocused();
  await expect(page.locator("#walk-pad")).toBeHidden();
  await page.mouse.move(0, 0);
  await button(page).blur();
  await expect.poll(async () => Buffer.compare(await canvas.screenshot(), before)).toBe(0);
});

test("כפתורי התנועה: בעכבר ובמקלדת, גדולים מספיק למגע", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page);
  await enter(page);
  const pad = page.locator("#walk-pad button");
  await expect(pad).toHaveCount(6);
  for (const b of await pad.all()) {
    const box = await b.boundingBox();
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  }
  const look = page.locator("#walk-look"), left = page.getByRole("button", { name: "פנייה שמאלה" });
  await expect(look).toHaveText(/קיר 1/);
  for (let i = 0; i < 3; i++) await left.click();
  await left.focus();
  for (let i = 0; i < 3; i++) await page.keyboard.press("Enter");
  await expect(look).toHaveText(/קיר 2/);
});

test("לחיצה ארוכה ממשיכה לנוע ונעצרת בשחרור, בעכבר וב-Enter", async ({ page }) => {
  await open(page);
  await enter(page);
  await page.locator("#magic-btn").click();  // the candles move, and this test compares pictures
  const look = page.locator("#walk-look"), left = page.getByRole("button", { name: "פנייה שמאלה" });
  const canvas = page.locator(".stage canvas");
  await expect(look).toHaveText(/קיר 1/);
  await left.hover();
  await page.mouse.down();  // the first press after entering also moves the focus to the button
  await page.waitForTimeout(1100);
  await page.mouse.up();
  await expect(look).toHaveText(/קיר 2/);
  await left.focus();
  for (let i = 0; i < 20; i++) await page.keyboard.down("Enter");  // the repeats of a held key
  await page.keyboard.up("Enter");
  await page.waitForTimeout(500);
  const stopped = await canvas.screenshot();
  await page.waitForTimeout(400);
  expect(Buffer.compare(await canvas.screenshot(), stopped)).toBe(0);
});

test("כניסה באמצע ההרכבה: הדלתות נסגרות באמת", async ({ page }) => {
  await open(page);
  for (let i = 0; i < 2; i++) await page.locator('[data-act="next"]').click();
  await page.locator('[data-act="doors"][data-v="hinged"]').click();
  await expect(page.locator('[data-act="doors"][data-v="hinged"]')).toHaveAttribute("aria-pressed", "true");
  await page.locator("#build-btn").click();
  await enter(page);
  await expect(page.locator("#doors-btn")).toHaveText("פתיחת דלתות");
  await expect(page.locator("#build-stage")).toBeHidden();
  await page.waitForTimeout(1200);
  await shot(page, "after-build");
});

test("גרירה מסובבת את המבט ולא בוחרת תא, לחיצה בוחרת", async ({ page }) => {
  await open(page);
  await enter(page);
  await expect(page.locator("#walk-look")).toHaveText(/קיר 1/);
  const box = await page.locator(".stage canvas").boundingBox(), x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 200, y, { steps: 5 });
  await page.mouse.up();
  await expect(page.locator("#panel h1")).not.toHaveText("פנים");
  await page.mouse.click(x, y);
  await expect(page.locator("#panel h1")).toHaveText("פנים");
  await expect(button(page)).toHaveText("יציאה מהחדר");
});

test("חדר בצורת U עם דלתות: הן נסגרות בכניסה, נפתחות ביציאה, והמעבר הצר לא מאפשר כניסה", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page);
  await page.locator('[data-act="walls"][data-v="3"]').click();
  await page.locator('[data-dim="width"][data-wall="0"]').fill("300");
  await page.locator('[data-dim="width"][data-wall="0"]').press("Tab");
  await expect(page.locator("#describe-body")).toContainText("300");
  await enter(page);
  await shot(page, "u-open");
  await page.locator("#light-btn").click();
  await shot(page, "u-night");
  await page.keyboard.press("Escape");
  await page.locator('#stepper [data-step="1"]').click();
  for (let i = 0; i < 2; i++) await page.locator('[data-act="next"]').click();
  await page.locator('[data-act="doors"][data-v="hinged"]').click();
  await expect(page.locator('[data-act="doors"][data-v="hinged"]')).toHaveAttribute("aria-pressed", "true");
  await enter(page);
  await expect(page.locator("#doors-btn")).toHaveText("פתיחת דלתות");
  await shot(page, "u-doors");
  await page.keyboard.press("Escape");
  await expect(page.locator("#doors-btn")).toHaveText("סגירת דלתות");
  await page.locator('#stepper [data-step="1"]').click();
  await page.locator('[data-dim="width"][data-wall="0"]').fill("160");
  await page.locator('[data-dim="width"][data-wall="0"]').press("Tab");
  await expect(page.locator("#describe-body")).toContainText("160");
  await button(page).click();
  await expect(page.locator(".toast")).toContainText("צר מדי");
  await expect(button(page)).toHaveText("כניסה פנימה");
});

test("שינוי שמבטל את החדר מוציא החוצה", async ({ page }) => {
  await open(page);
  await enter(page);
  await page.locator('[data-act="category"][data-v="wardrobe"]').click();
  await expect(button(page)).toBeHidden();
  await expect(page.locator("#walk-pad")).toBeHidden();
  await expect(stage(page)).not.toHaveClass(/walking/);
});

test("המצלמה לא עוברת דרך קירות, לא בהליכה, לא בגלילה ולא בלחיצה על הרצפה", async ({ page }) => {
  test.setTimeout(60_000);
  await open(page);
  const problems = await page.evaluate(async () => {
    const { Viewer } = await import("/js/viewer3d.js");
    const box = document.createElement("div");
    box.style.cssText = "position:fixed;inset:0;width:400px;height:300px";
    document.body.append(box);
    const viewer = new Viewer(box, { onCellClick() {} });
    viewer.setMaterials([{ code: "oak", color: "#c89b6d", edge: "#8a6238" }]);
    const c = { panel: 18, drawer_height: 200, hang_height: 1000, sliding_panel_max: 1000 };
    const wall = { width: 2400, cells: [1, 2, 3].map(() => ({ kind: "shelves", shelves: 3, drawers: 0 })) };
    const data = { category: "walkin", height: 2400, depth: 600, material: "oak", handle: "bar", mirror: false, doors: "none", walls: [wall, wall, wall] };
    viewer.update(data, c);
    const out = [], reasons = [], saved = viewer.camera.position.toArray().join(), wait = (ms) => new Promise((r) => setTimeout(r, ms));
    if (!viewer.enterWalk({ onExit: (r) => reasons.push(r) })) out.push("no entry");
    await wait(1100);
    if (Math.abs(viewer.camera.position.y - 1.6) > 0.001) out.push(`eye height ${viewer.camera.position.y}`);
    const check = (name) => {
      const { x, z } = viewer.camera.position;
      if (x < 0.849 || x > 1.551 || z < 0.849) out.push(`${name}: ${x}, ${z}`);
    };
    const start = viewer.camera.position.z;
    viewer.walkPress("forward", true);
    for (let i = 0; i < 30; i++) { await wait(100); check("walk"); }
    viewer.walkRelease();
    if (start - viewer.camera.position.z < 0.5) out.push("did not walk");
    const stopped = viewer.camera.position.z;
    viewer.renderer.domElement.dispatchEvent(new WheelEvent("wheel", { deltaY: -900, cancelable: true }));
    viewer.walk.goal = { x: 5, z: -5 };
    for (let i = 0; i < 10; i++) { await wait(100); check("wheel and floor"); }
    if (viewer.camera.position.z > stopped + 0.05) out.push("moved back");
    viewer.exitWalk();
    if (viewer.camera.position.toArray().join() !== saved) out.push("camera not restored");
    if (viewer.camera.fov !== 35 || !viewer.controls.enabled || viewer.floor.visible) out.push("view not restored");
    if (reasons.join() !== "exit") out.push(reasons.join());
    viewer.setEnchanted(false);
    const still = () => { const s = viewer.snapshot(300, 300); return s.toDataURL?.() ?? s; };
    const plain = still();
    viewer.setEnchanted(true);
    viewer.enterWalk({ onExit() {} });
    await wait(1100);
    if (!viewer.hall?.group.visible) out.push("hall not shown inside");
    viewer.exitWalk();
    if (viewer.hall.group.visible || viewer.hemi.color.getHex() !== 0xffffff) out.push("hall left behind");
    if (still() !== plain) out.push("share image changed");
    return out;
  });
  expect(problems).toEqual([]);
});

test("רקע קסום: מוצג רק בפנים, נכבה במקלדת, נזכר, ולא מופיע בתצוגת הקווים", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page);
  const magic = page.locator("#magic-btn"), canvas = page.locator(".stage canvas");
  await expect(magic).toBeHidden();
  await enter(page);
  await expect(magic).toHaveAttribute("aria-pressed", "true");
  await expect(stage(page)).toHaveClass(/enchanted/);
  for (let i = 0; i < 6; i++) await page.keyboard.press("PageUp");
  await page.waitForTimeout(500);
  await shot(page, "magic-up");
  const on = await canvas.screenshot();
  await magic.focus();
  await page.keyboard.press("Enter");
  await expect(magic).toHaveAttribute("aria-pressed", "false");
  await expect(stage(page)).not.toHaveClass(/enchanted/);
  await expect.poll(async () => Buffer.compare(await canvas.screenshot(), on)).not.toBe(0);
  await page.reload();
  await page.locator("#panel h1").waitFor({ state: "attached" })  /* a closed sheet on a phone */;
  await enter(page);
  await expect(magic).toHaveAttribute("aria-pressed", "false");
  await magic.click();
  await page.locator('[data-mode="lines"]').click();
  await expect(magic).toBeDisabled();
  await expect(stage(page)).not.toHaveClass(/enchanted/);
  await page.locator('[data-mode="wood"]').click();
  await expect(stage(page)).toHaveClass(/enchanted/);
  await magic.focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Shift+Tab");
  const ring = await magic.evaluate((el) => { const s = getComputedStyle(el); return [s.outlineColor, s.boxShadow]; });
  expect(ring[0]).toBe("rgb(31, 29, 26)");  // dark ring, light ring around it
  expect(ring[1]).toContain("rgb(255, 255, 255)");
  await shot(page, "magic-focus");
  await page.keyboard.press("Escape");
  await expect(magic).toBeHidden();
  await expect(button(page)).toBeFocused();  // not lost with the hidden button
  await expect(stage(page)).not.toHaveClass(/enchanted/);
});

test("בטאבלט החדר תופס את כל המסך", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page);
  await enter(page);
  expect((await stage(page).boundingBox()).width).toBe(1024);
  await shot(page, "tablet");
  await page.keyboard.press("Escape");
  await expect(page.locator("#panel")).toBeVisible();
  await expect(button(page)).toBeFocused();
});

for (const colorScheme of ["light", "dark"]) {
  test(`axe: בתוך החדר (${colorScheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await open(page);
    await enter(page);
    await expect(page.locator("#walk-look")).toBeVisible();
    await shot(page, `axe-${colorScheme}`);
    expect(await axeViolations(page)).toEqual([]);
  });
}

test("במסך טלפון כפתורי התנועה נראים ולא מוסתרים", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page);
  await enter(page);
  const forward = page.getByRole("button", { name: "קדימה" });
  expect((await stage(page).boundingBox()).width).toBe(390);  // the room takes the whole screen
  await shot(page, "phone");
  await forward.click();
  await page.getByRole("button", { name: "יציאה מהחדר" }).click();
  await expect(page.locator("#walk-pad")).toBeHidden();
});
