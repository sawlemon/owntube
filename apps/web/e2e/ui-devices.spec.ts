import { expect, type Locator, type Page, test } from "@playwright/test";

/**
 * UI checks run on every device in playwright.devices.config.ts (Mac, iPad,
 * iPhone, Android; portrait and landscape). Each test signs up a throwaway
 * account, so the target needs open registration and a working gateway.
 */

const CARD = "article.ot-video-card:not(.ot-video-card--short)";

async function signUp(page: Page) {
  await page.goto("/register");
  const email = `e2e-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.test`;
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[type="password"]').first().fill("e2e-password-123");
  await page.getByRole("button", { name: /create account/i }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/register"), {
    timeout: 30_000,
  });
  // A new account's Home is empty: follow a few channels so the
  // Subscriptions block fills with real cards.
  for (const channelId of SEED_CHANNELS) {
    const res = await page.request.post("/api/trpc/subscriptions.add", {
      data: { json: { channelId } },
    });
    expect(res.ok(), await res.text()).toBeTruthy();
  }
}

/** Kurzgesagt, Veritasium, MKBHD: frequent uploads, always available. */
const SEED_CHANNELS = [
  "UCsXVk37bltHxD1rDPwtNM8Q",
  "UCHnyfMqiRRG1u-2MsSQLbXA",
  "UCBJycsmduvYEL83R_U4JriQ",
];

/** Home cards that carry the ⋯ menu (real videos, not skeletons or shorts). */
async function homeCards(page: Page): Promise<Locator> {
  await page.goto("/");
  const cards = page.locator(CARD).filter({
    has: page.getByRole("button", { name: "Video options" }),
  });
  await expect(cards.first()).toBeVisible({ timeout: 60_000 });
  return cards;
}

async function videoIdOf(card: Locator): Promise<string> {
  const href = await card
    .locator('a[href*="/watch?v="]')
    .first()
    .getAttribute("href");
  const id = href && new URL(href, "http://x").searchParams.get("v");
  if (!id) throw new Error(`no video id in card link ${href}`);
  return id;
}

async function markWatched(page: Page, videoId: string) {
  const res = await page.request.post("/api/trpc/subscriptions.markWatched", {
    data: { json: { videoId } },
  });
  expect(res.ok(), await res.text()).toBeTruthy();
}

/** The open action surface: the popover menu, or the bottom sheet on phones. */
function actionSurface(page: Page): Locator {
  return page
    .locator('[role="menu"], [role="dialog"]')
    .filter({ visible: true })
    .first();
}

/**
 * The surface is fully on screen, painted at full opacity and not covered:
 * hit-testing the middle of every item lands inside the surface itself.
 */
async function expectUnobstructed(surface: Locator) {
  await expect(surface).toBeVisible();
  // The phone sheet slides up: measure once it has come to rest.
  await expect
    .poll(
      async () =>
        surface.evaluate(
          (el) =>
            new Promise<boolean>((resolve) => {
              const a = el.getBoundingClientRect().top;
              requestAnimationFrame(() =>
                requestAnimationFrame(() =>
                  resolve(Math.abs(el.getBoundingClientRect().top - a) < 0.5),
                ),
              );
            }),
        ),
      { timeout: 5_000 },
    )
    .toBe(true);
  const report = await surface.evaluate((el) => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const r = el.getBoundingClientRect();
    let opacity = 1;
    for (let n: Element | null = el; n; n = n.parentElement) {
      opacity *= Number.parseFloat(getComputedStyle(n).opacity || "1");
    }
    const items = [
      ...el.querySelectorAll<HTMLElement>('[role="menuitem"], button'),
    ]
      .filter((b) => b.offsetParent !== null)
      .map((b) => {
        const br = b.getBoundingClientRect();
        // Only what's in the surface's own visible box (it may scroll).
        const y = Math.min(
          Math.max(br.top + br.height / 2, r.top + 1),
          r.bottom - 1,
        );
        const x = br.left + Math.min(br.width / 2, 24);
        const hit = document.elementFromPoint(x, y);
        return {
          label: (b.getAttribute("aria-label") || b.textContent || "")
            .trim()
            .slice(0, 40),
          covered: !(hit && el.contains(hit)),
          by:
            hit && !el.contains(hit)
              ? `${hit.tagName}.${String(hit.className).slice(0, 60)}`
              : "",
        };
      });
    return {
      box: [r.left, r.top, r.right, r.bottom].map(Math.round),
      viewport: [vw, vh],
      offscreen:
        r.left < -1 || r.top < -1 || r.right > vw + 1 || r.bottom > vh + 1,
      opacity,
      covered: items.filter((i) => i.covered),
      itemCount: items.length,
    };
  });
  expect(report.itemCount, "surface has items").toBeGreaterThan(0);
  expect(report.offscreen, `on screen ${JSON.stringify(report)}`).toBe(false);
  expect(report.opacity, `opacity ${JSON.stringify(report)}`).toBeGreaterThan(
    0.99,
  );
  expect(report.covered, `covered items ${JSON.stringify(report)}`).toEqual([]);
}

async function expectNoHorizontalOverflow(page: Page, where: string) {
  const o = await page.evaluate(() => ({
    sw: document.documentElement.scrollWidth,
    vw: window.innerWidth,
  }));
  expect(
    o.sw,
    `${where}: page wider than viewport ${JSON.stringify(o)}`,
  ).toBeLessThanOrEqual(o.vw + 1);
}

function trackErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (e) => {
    // WebKit reports a fetch it aborted because the page navigated away as
    // an uncaught error ("… due to access control checks."); not an app error.
    if (/due to access control checks/.test(e.message)) return;
    errors.push(e.message);
  });
  return errors;
}

/** The watch page's player (not a card preview) is playing within 45 s. */
async function expectWatchPlaying(page: Page) {
  await page.waitForURL(/\/watch\?v=/, { timeout: 30_000 });
  const state = async () =>
    page.evaluate(() =>
      [...document.querySelectorAll("video:not([data-ot-preview])")].map(
        (el) => {
          const v = el as HTMLVideoElement;
          return {
            paused: v.paused,
            t: Math.round(v.currentTime * 10) / 10,
            ready: v.readyState,
            err: v.error?.code ?? null,
            muted: v.muted,
          };
        },
      ),
    );
  await expect
    .poll(async () => (await state()).some((v) => !v.paused && v.t > 0.3), {
      timeout: 45_000,
      message: "the watch player is playing",
    })
    .toBe(true)
    .catch(async (e) => {
      throw new Error(
        `${e.message}\nvideo state: ${JSON.stringify(await state())} url: ${page.url()}`,
      );
    });
}

test.describe("video card menu", () => {
  test("opens above the cards after it, on a watched (dimmed) card", async ({
    page,
  }) => {
    const errors = trackErrors(page);
    await signUp(page);
    let cards = await homeCards(page);
    const id = await videoIdOf(cards.first());
    await markWatched(page, id);
    cards = await homeCards(page);
    const card = cards
      .filter({ has: page.locator(`a[href*="v=${id}"]`) })
      .first();
    await expect(card).toHaveAttribute("data-watched", "");
    await card.getByRole("button", { name: "Video options" }).click();
    await expectUnobstructed(actionSurface(page));
    await page.keyboard.press("Escape");
    await expect(page.locator('[role="menu"]')).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("stays on screen when its card is at the bottom of the viewport", async ({
    page,
  }) => {
    await signUp(page);
    const cards = await homeCards(page);
    const trigger = cards.nth(1).getByRole("button", { name: "Video options" });
    await trigger.scrollIntoViewIfNeeded();
    // Put the ⋯ 48px above the bottom edge: the menu has to open upwards.
    await trigger.evaluate((el) => {
      const r = el.getBoundingClientRect();
      window.scrollBy(0, r.bottom - (window.innerHeight - 48));
    });
    await page.waitForTimeout(200);
    await trigger.click();
    await expectUnobstructed(actionSurface(page));
  });

  test("Like applies and closes the menu", async ({ page }) => {
    await signUp(page);
    const cards = await homeCards(page);
    const trigger = cards
      .first()
      .getByRole("button", { name: "Video options" });
    await trigger.click();
    // Popover or phone sheet: Like is a list item in both and closes either.
    await actionSurface(page)
      .getByRole("menuitem", { name: /^Like$/ })
      .click();
    await expect(
      page.locator('[role="menu"], [role="dialog"]').filter({ visible: true }),
    ).toHaveCount(0);
    await trigger.click();
    await expect(
      actionSurface(page).getByRole("menuitem", { name: /^Liked$/ }),
    ).toBeVisible();
  });
});

test.describe("watch", () => {
  test("opening a video from Home starts playing it", async ({ page }) => {
    const errors = trackErrors(page);
    await signUp(page);
    const cards = await homeCards(page);
    const card = cards
      .filter({ hasNot: page.locator("[data-watched]") })
      .first();
    await card.locator("h2").click();
    await expectWatchPlaying(page);
    expect(errors).toEqual([]);
  });

  test("clicking a thumbnail while its hover preview plays opens it playing", async ({
    page,
    hasTouch,
  }) => {
    test.skip(hasTouch, "hover previews are a pointer-only affordance");
    const errors = trackErrors(page);
    await signUp(page);
    const cards = await homeCards(page);
    const card = cards
      .filter({ hasNot: page.locator("[data-watched]") })
      .first();
    const thumb = card.locator('a[href*="/watch?v="]').first();
    await thumb.hover();
    // Wait for the preview to actually play a little: that's when a click
    // carries its position over as ?t=.
    await expect
      .poll(
        () =>
          card
            .locator("video[data-ot-preview]")
            .evaluate((v: HTMLVideoElement) => v.currentTime)
            .catch(() => 0),
        { timeout: 30_000, message: "hover preview plays" },
      )
      .toBeGreaterThan(1.2);
    await thumb.click();
    await page.waitForURL(/\/watch\?.*t=\d+/, { timeout: 30_000 });
    await expectWatchPlaying(page);
    expect(errors).toEqual([]);
  });

  test("a watch link opened without a click plays with sound or waits for Play, never muted", async ({
    page,
    context,
  }) => {
    const errors = trackErrors(page);
    await signUp(page);
    const cards = await homeCards(page);
    const href = await cards
      .filter({ hasNot: page.locator("[data-watched]") })
      .first()
      .locator('a[href*="/watch?v="]')
      .first()
      .getAttribute("href");
    // A fresh tab has had no gesture: the browser may refuse unmuted
    // autoplay. Ordinary Watch must then wait paused at the saved volume,
    // never force-mute or offer a separate unmute.
    const tab = await context.newPage();
    tab.on("pageerror", (e) => {
      if (!/due to access control checks/.test(e.message))
        errors.push(e.message);
    });
    await tab.goto(href ?? "/");
    await tab.waitForURL(/\/watch\?v=/, { timeout: 30_000 });
    const watch = tab.locator("video:not([data-ot-preview])").first();
    await expect(watch).toBeAttached({ timeout: 45_000 });
    // Give the single sound-on autoplay attempt time to land (or be refused).
    await tab.waitForTimeout(3_000);
    const before = await watch.evaluate((v: HTMLVideoElement) => ({
      muted: v.muted,
      paused: v.paused,
      ready: v.readyState,
    }));
    expect(before.muted).toBe(false);
    await expect(
      tab.getByRole("button", { name: "Unmute", exact: true }),
    ).toHaveCount(0);
    if (before.paused) {
      // Refused: the real Play surface (a fresh gesture) starts it with
      // sound at the saved level, still unmuted.
      await tab
        .locator("[data-tap-surface]")
        .first()
        .click({ timeout: 15_000 });
      await expect
        .poll(
          () =>
            watch.evaluate((v: HTMLVideoElement) => ({
              muted: v.muted,
              paused: v.paused,
              t: v.currentTime,
            })),
          { timeout: 45_000, message: "explicit Play starts the watch video" },
        )
        .toMatchObject({ muted: false, paused: false });
    } else {
      // Allowed: it is already playing with sound.
      await expect
        .poll(() => watch.evaluate((v: HTMLVideoElement) => v.currentTime), {
          timeout: 45_000,
        })
        .toBeGreaterThan(0.3);
    }
    expect(errors).toEqual([]);
  });

  test("watch page menu is unobstructed and the page fits, both orientations", async ({
    page,
  }) => {
    await signUp(page);
    const cards = await homeCards(page);
    await expectNoHorizontalOverflow(page, "home");
    await cards.first().locator("h2").click();
    await page.waitForURL(/\/watch\?v=/, { timeout: 30_000 });
    const more = page.getByRole("button", { name: "Video options" }).first();
    await expect(more).toBeVisible({ timeout: 30_000 });
    await expectNoHorizontalOverflow(page, "watch");
    await more.click();
    await expectUnobstructed(actionSurface(page));
    await page.keyboard.press("Escape");
    const vp = page.viewportSize();
    if (vp) {
      await page.setViewportSize({ width: vp.height, height: vp.width });
      await page.waitForTimeout(400);
      await expectNoHorizontalOverflow(page, "watch rotated");
      await page.goto("/");
      await expect(page.locator(CARD).first()).toBeVisible({ timeout: 60_000 });
      await expectNoHorizontalOverflow(page, "home rotated");
    }
  });
});
