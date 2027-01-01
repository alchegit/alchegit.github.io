import assert from "node:assert/strict";
import { chromium } from "playwright";

const root = process.env.STORYHEAVEN_TEST_ROOT || "http://127.0.0.1:4173";
const apiPattern = "https://harvard-museum-nails-mission.trycloudflare.com/**";
const browser = await chromium.launch({ headless: true });

try {
  for (const viewport of [
    { name: "desktop", width: 1440, height: 1000 },
    { name: "mobile", width: 390, height: 844 }
  ]) {
    const context = await browser.newContext({ viewport });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "share", { value: async data => { window.lastShare = data; } });
      if (!localStorage.getItem("storyheaven.reading-history.v1")) localStorage.setItem("storyheaven.reading-history.v1", JSON.stringify([{
        storyId: "seed-last-platform",
        title: "8초를 싣는 막차",
        coverPath: "/storyheaven/assets/covers/last-platform.webp",
        genre: "현대판타지 · 미스터리",
        episodeNo: 1,
        episodeTitle: "반납되지 않은 8초",
        progress: .42,
        updatedAt: new Date().toISOString()
      }]));
      window.supabase = { createClient: () => ({ auth: {
        getSession: async () => ({ data: { session: null } }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
        signInWithOAuth: async () => ({}),
        signOut: async () => ({})
      } }) };
    });
    await page.route("https://cdn.jsdelivr.net/**", (route) => route.abort());
    await page.route(apiPattern, (route) => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "test_offline" }) }));

    await page.goto(`${root}/storyheaven/`, { waitUntil: "networkidle" });
    for (const selector of ["[data-continue-reading]", "#editorial", "#browse"]) {
      assert.ok(await page.locator(selector).isHidden(),selector);
    }
    assert.doesNotMatch(await page.locator("body").innerText(),/8초를 싣는 막차/);
    assert.equal(await page.evaluate(()=>Boolean(window.StoryHeavenSeeds)),false);
    const search=page.getByRole("searchbox",{name:"선택형 소설 검색"});
    const books=page.locator(".choice-library>div:visible");
    await search.fill("막차");
    assert.equal(await books.count(),0);
    await search.fill("무협");
    assert.equal(await books.count(),1);
    assert.match(await books.innerText(),/고수님/);
    await search.fill("검 성");
    assert.match(await books.innerText(),/등대/);
    await search.fill("");
    await page.getByRole("button",{name:"단편 완결",exact:true}).click();
    assert.equal(await books.count(),1);
    await page.getByRole("button",{name:"연재 중",exact:true}).click();
    assert.equal(await books.count(),3);
    const homeLayout = await page.evaluate(() => ({ viewport: innerWidth, documentWidth: document.documentElement.scrollWidth }));
    assert.equal(homeLayout.documentWidth, homeLayout.viewport, `${viewport.name} home horizontal overflow`);
    await page.locator("#cases").evaluate(el=>el.scrollIntoView({behavior:"instant"}));
    await page.screenshot({ path: `test-results/storyheaven-smart-home-${viewport.name}.png`, fullPage: false });

    await page.goto(`${root}/storyheaven/story/?id=seed-last-platform`, { waitUntil: "networkidle" });
    await page.locator("[data-error]").waitFor();
    assert.ok(await page.locator("[data-detail]").isHidden());
    await page.goto(root+"/storyheaven/play/?id=market&episode=1&from=knife");
    await page.locator("#actions>button").first().click();
    await page.getByRole("button",{name:"작품 공유"}).click();
    assert.equal(await page.evaluate(()=>window.lastShare.url),root+"/storyheaven/play/market/v1/");
    for(const id of ["hunter","market","beacon","office-0900"]){
      const url=root+"/storyheaven/play/"+id+"/v1/";
      await page.goto(url);
      const meta=key=>page.locator('meta[property="og:'+key+'"]').getAttribute('content');
      assert.equal(await meta("url"),url.replace(root,"https://alchegit.github.io"));
      assert.match(await meta("image"),/^https:\/\/alchegit\.github\.io\/storyheaven\/play\//);
      assert.ok(await meta("description"));
    }
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("storyheaven.reading-history.v1") || "[]")[0]);
    assert.equal(saved.storyId, "seed-last-platform", `${viewport.name} saved story id`);
    assert.equal(saved.episodeNo, 1, `${viewport.name} saved episode number`);
    assert.equal(saved.progress,.42);
    const storyLayout = await page.evaluate(() => ({ viewport: innerWidth, documentWidth: document.documentElement.scrollWidth }));
    assert.equal(storyLayout.documentWidth, storyLayout.viewport, `${viewport.name} reader horizontal overflow`);
    assert.deepEqual(errors, [], `${viewport.name} page errors`);
    await page.screenshot({ path: `test-results/storyheaven-smart-reading-${viewport.name}.png`, fullPage: false });
    await context.close();
  }
  console.log("StoryHeaven smart reading checks passed");
} finally {
  await browser.close();
}
