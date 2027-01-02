// Task 14: the approved boards laid out on raw sheets, with kerf and waste.
const { test, expect, axeViolations, loginAsAdmin, API } = require("./fixtures");

test("פריסת לוחות להזמנה מאושרת: כל לוח ממוקם, ופחת מוצג", async ({ page }) => {
  const json = async (res) => { expect(res.ok(), await res.text()).toBeTruthy(); return res.json(); };
  const auth = (token) => ({ headers: { Authorization: `Bearer ${token}` } });
  const me = await json(await page.request.post(`${API}/api/v1/auth/register`,
    { data: { name: "לקוח לדוגמה", phone: "050-1234567", password: "secret-pass-1", email: `nesting-${Date.now()}@example.com` } }));
  const conf = await json(await page.request.post(`${API}/api/v1/configurations`, { data: { category: "wardrobe" }, ...auth(me.token) }));
  const order = await json(await page.request.post(`${API}/api/v1/configurations/${conf.id}/submit`,
    { data: { expected_version: conf.version }, ...auth(me.token) }));
  const admin = await json(await page.request.post(`${API}/api/v1/auth/login`,
    { data: { email: process.env.E2E_ADMIN_EMAIL, password: process.env.E2E_ADMIN_PASSWORD } }));
  await json(await page.request.post(`${API}/api/v1/admin/orders/${order.id}/review`, { data: {}, ...auth(admin.token) }));

  await loginAsAdmin(page);
  await page.goto(`/admin.html?order=${order.id}&cutlist=1`);
  await page.getByRole("button", { name: "חשב פריסה" }).click();
  await expect(page.locator(".nest-result")).toContainText("לוחות בפריסה");
  await expect(page.locator(".nest-diagram").first()).toBeVisible();
  const cut = await json(await page.request.get(`${API}/api/v1/admin/orders/${order.id}/cutlist`, auth(admin.token)));
  // A board that does not fit the sheet is listed as such, never dropped.
  const placed = await page.locator(".nest-sheet tbody tr").count();
  const unplaced = await page.locator(".nest-result .alert li").allTextContents();
  console.log("UNPLACED", unplaced.map((t) => t.replace(/\s+/g, " ")).join(" | "));
  expect(placed + unplaced.length).toBe(cut.board_count);
  expect(await axeViolations(page)).toEqual([]);
});
