// Task 6: a photo of the niche gives an estimate; the design changes only after the customer confirms.
const { test, expect, axeViolations } = require("./fixtures");

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

test("תמונה, הצעה לעריכה, ושינוי רק אחרי אישור", async ({ page }) => {
  // The estimate itself comes from Claude; here it is fixed, and the server side is covered by pytest.
  await page.route("**/agent/wall-photo", (route) => route.fulfill({ json: {
    estimate: { width_cm: 200, height_cm: 250, depth_cm: 60 }, material: null, materials: {}, reason: "הערכה לדוגמה", notice: "" } }));
  await page.goto("/designer.html?category=wardrobe");
  await page.locator("#panel h1").waitFor();
  const width = page.getByLabel("רוחב", { exact: true });
  await expect(width).toHaveValue("240");
  await page.locator("#wall-file").setInputFiles({ name: "wall.png", mimeType: "image/png", buffer: PNG });
  await page.getByRole("button", { name: "ניתוח התמונה" }).click();
  await expect(page.locator(".photo-proposal")).toContainText("הערכה בלבד");
  await expect(width).toHaveValue("240");
  expect(await axeViolations(page)).toEqual([]);
  // A correction survives the chat redrawing itself (here: collapsing and opening it).
  await page.locator('.photo-proposal input[name="width_cm"]').fill("210");
  await page.locator("#chat [data-collapse]").click();
  await page.locator("#chat [data-expand]").click();
  await expect(page.locator('.photo-proposal input[name="width_cm"]')).toHaveValue("210");
  await page.getByRole("button", { name: "אישור ושינוי העיצוב" }).click();
  await expect(width).toHaveValue("210");
});
