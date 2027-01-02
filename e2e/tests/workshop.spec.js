// Task 35: a drawing for each of the four order statuses, carrying the same information as text.
const { test, expect, axeViolations, API } = require("./fixtures");

let n = 0;

/** A customer with one submitted order, signed in on this page. */
async function submittedOrder(page) {
  const json = async (res) => { expect(res.ok(), await res.text()).toBeTruthy(); return res.json(); };
  const me = await json(await page.request.post(`${API}/api/v1/auth/register`,
    { data: { name: "לקוח לדוגמה", phone: "050-1234567", password: "secret-pass-1", email: `workshop-${Date.now()}-${++n}@example.com` } }));
  const headers = { Authorization: `Bearer ${me.token}` };
  const conf = await json(await page.request.post(`${API}/api/v1/configurations`, { data: { category: "wardrobe" }, headers }));
  const order = await json(await page.request.post(`${API}/api/v1/configurations/${conf.id}/submit`, { data: { expected_version: conf.version }, headers }));
  await page.addInitScript(([t, u]) => { localStorage.setItem("token", t); localStorage.setItem("user", u); }, [me.token, JSON.stringify(me.user)]);
  return order.id;
}

async function approve(page, id) {
  const admin = await (await page.request.post(`${API}/api/v1/auth/login`,
    { data: { email: process.env.E2E_ADMIN_EMAIL, password: process.env.E2E_ADMIN_PASSWORD } })).json();
  const res = await page.request.post(`${API}/api/v1/admin/orders/${id}/review`, { data: {}, headers: { Authorization: `Bearer ${admin.token}` } });
  expect(res.ok(), await res.text()).toBeTruthy();
}

async function expectScene(page, status, caption, step, alt, drawn) {
  const figure = page.locator(".workshop");
  await expect(figure).toHaveAttribute("data-status", status);
  await expect(figure.locator("figcaption strong")).toHaveText(caption);
  await expect(figure.getByRole("img")).toHaveAccessibleName(alt);
  await expect(figure.locator(drawn).first()).toBeAttached();
  await expect(page.locator('.statusbar [aria-current="step"]')).toHaveText(step);
  expect(await axeViolations(page)).toEqual([]);
}

test("ציור לכל אחד מארבעת הסטטוסים, וקורא מסך מקבל את אותו מידע", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });  // endless candles would keep the axe helper waiting
  const id = await submittedOrder(page);
  await page.goto(`/account.html?order=${id}`);
  await expectScene(page, "SUBMITTED", "בבדיקת הנגר", "בבדיקת הנגר", /זכוכית מגדלת/, ".ws-lens");
  await page.screenshot({ path: "test-results/workshop-1-submitted.png", fullPage: true });

  await approve(page, id);
  await page.reload();
  await expectScene(page, "PAYMENT_PENDING", "מחכה לתשלום", "תשלום", /חותם שעווה/, 'circle[fill="#9d2b23"]');
  await page.screenshot({ path: "test-results/workshop-3-payment.png", fullPage: true });

  await page.getByRole("link", { name: "מעבר לתשלום" }).click();
  await page.getByRole("button", { name: "תשלום מוצלח" }).click();
  await expectScene(page, "PAID", "שולם, עבר לייצור", "בייצור", /כתוב שולם/, ".ws-stamp");
  await expect(page.locator(".workshop svg text")).toHaveText("שולם");
  await page.screenshot({ path: "test-results/workshop-4-paid.png", fullPage: true });

  // The revised state needs a carpenter who changed the design; the page only reads the status, so it is set here.
  await page.route(`**/api/v1/orders/${id}`, async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, json: { ...(await res.json()), status: "REVISION_PENDING_CUSTOMER" } });
  });
  await page.reload();
  await expectScene(page, "REVISION_PENDING_CUSTOMER", "ממתין לאישורכם", "ממתין לאישורכם", /עט נוצה/, ".ws-quill");
  await page.screenshot({ path: "test-results/workshop-2-revision.png", fullPage: true });
});

test("כיבוי הקסם נשמר, והציור נכנס למסך טלפון", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const id = await submittedOrder(page);
  await page.goto(`/account.html?order=${id}`);
  const magic = page.getByRole("button", { name: "קסם" });
  await expect(magic).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".ws-magic").first()).toBeVisible();
  const motion = (part) => page.locator(part).first().evaluate((el) => getComputedStyle(el).animationName);
  expect(await motion(".ws-lens")).toBe("ws-peer");
  await magic.click();
  for (const group of await page.locator(".ws-magic").all()) await expect(group).toBeHidden();
  expect(await motion(".ws-lens")).toBe("none");
  await magic.click();
  for (const group of await page.locator(".ws-magic").all()) await expect(group).toBeVisible();
  await magic.click();
  await page.reload();
  await expect(magic).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator(".ws-magic").first()).toBeHidden();
  await expect(page.locator(".workshop").getByRole("img")).toBeVisible();
  const box = await page.locator(".workshop").boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(375);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
});

test("הפחתת תנועה, במכשיר או בתפריט הנגישות, עוצרת את הסדנה", async ({ page }) => {
  const id = await submittedOrder(page);
  const motion = () => page.locator(".ws-candle").first().evaluate((el) => getComputedStyle(el).animationName);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/account.html?order=${id}`);
  await expect(page.locator(".workshop")).toBeVisible();
  expect(await motion()).toBe("none");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  expect(await motion()).toBe("ws-float");
  await page.evaluate(() => localStorage.setItem("a11y", JSON.stringify({ calm: true })));
  await page.reload();
  await expect(page.locator(".workshop")).toBeVisible();
  expect(await motion()).toBe("none");
});
