import assert from "node:assert/strict";
import { chromium } from "playwright";
import { fileURLToPath } from "node:url";

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  let status = 503;
  await page.addInitScript(() => {
    const session = { access_token: "fixture", user: { id: "user" } };
    window.supabase = { createClient: () => ({ auth: {
      getSession: async () => ({ data: { session } }), onAuthStateChange() {}
    } }) };
  });
  await page.route("**/*", async route => {
    const { hostname, pathname } = new URL(route.request().url());
    if (hostname === "local.test") {
      const path = fileURLToPath(new URL(".." + pathname, import.meta.url));
      return route.fulfill({ path: pathname.endsWith("/") ? path + "index.html" : path });
    }
    if (pathname.endsWith("/profile")) return route.fulfill({ json: { profile: { nickname: "Neo" } } });
    if (!pathname.endsWith("/schedules")) return route.abort();
    return route.fulfill({ status, json: status === 200
      ? { enabled: true, databasePasswordDays: 15, schedules: [], queue: {} }
      : { error: status === 403 ? "admin_account_required" : "account_lookup_unavailable" } });
  });
  await page.goto("https://local.test/storyheaven/operator/serial/");
  await page.locator("[data-access-retry]").waitFor();
  assert.match(await page.locator("[data-access-gate]").innerText(), /계정 정보를 읽지 못했습니다/u);
  status = 200;
  await page.locator("[data-access-retry]").click();
  await page.locator("[data-serial-dashboard]").waitFor();
  assert.match(await page.locator("[data-db-warning]").innerText(), /15일/u);
  status = 403;
  await page.reload();
  await page.getByRole("heading", { name: "접근 권한 없음" }).waitFor();
  assert.ok(await page.locator("[data-serial-dashboard]").isHidden());
  console.log("Serial access checks passed");
} finally {
  await browser.close();
}
