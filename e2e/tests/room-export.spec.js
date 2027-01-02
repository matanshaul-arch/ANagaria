// Task 2: the wardrobe as a file for a room, and an honest message where AR is not available.
const fs = require("fs");
const { test, expect, openTools } = require("./fixtures");

test("ייצוא GLB ו-USDZ, והודעה בדפדפן בלי AR", async ({ page }) => {
  await page.goto("/designer.html?category=wardrobe");
  await expect(page.locator(".stage canvas")).toBeVisible();
  await page.locator("#panel h1").waitFor();
  await openTools(page);
  for (const [format, magic] of [["glb", "glTF"], ["usdz", "PK"]]) {
    const [download] = await Promise.all([page.waitForEvent("download"), page.locator(`#export-${format}`).click()]);
    expect(download.suggestedFilename()).toBe(`wardrobe.${format}`);
    const bytes = fs.readFileSync(await download.path());
    expect(bytes.subarray(0, magic.length).toString()).toBe(magic);
    expect(bytes.length).toBeGreaterThan(5000);
  }
  await page.locator("#ar-start").click();
  await expect(page.locator("#ar-status")).toContainText("אינו תומך");
});
