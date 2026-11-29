// Tip tracking: card and cash tips per shift, the Stats tips panel, payslip checks leaving out cash tips, CSV export.
import { test, expect, openApp } from "./fixtures/app.mjs";
import { readFileSync } from "node:fs";

test("card and cash tips are entered separately, both count towards pay, and are saved", async ({ page, problems }) => {
  await openApp(page, { seed: true });
  await page.click("[data-act=newShift]");
  await page.fill("#sh-tips", "12.50");
  await page.fill("#sh-cashtips", "7.25");
  await expect(page.locator("#sh-preview")).toContainText("Card tips");
  await expect(page.locator("#sh-preview")).toContainText("Cash tips");
  await page.click("#savebtn");
  const s = await page.evaluate(() => S.shifts.at(-1));
  expect([s.tips, s.cashTips]).toEqual([12.5, 7.25]);
  const pay = await page.evaluate(() => { const s = S.shifts.at(-1); return context().pay(s); });
  expect([pay.tips, pay.cashTips]).toEqual([19.75, 7.25]);
  expect(pay.base + pay.premium + pay.ot + pay.tips).toBeCloseTo(await page.evaluate(() => gross(context().pay(S.shifts.at(-1)))), 2);
  // Editing the shift shows both amounts again.
  await page.evaluate(() => openShift(S.shifts.at(-1)));
  await expect(page.locator("#sh-cashtips")).toHaveValue("7.25");
  await expect(page.locator("#sh-tips")).toHaveValue("12.5");
  expect(problems).toEqual([]);
});

test("old shifts with a single tips amount still count, as card tips", async ({ page }) => {
  await openApp(page, { seed: true });
  const pay = await page.evaluate(() => payShift({ start: Date.now() - 4 * 3600e3, end: Date.now(), breakMin: 0, rate: 10, tips: 5, jobId: S.jobs[0].id }));
  expect([pay.tips, pay.cashTips]).toEqual([5, 0]);
  const hol = await page.evaluate(() => payShift({ type: "holiday", start: Date.now() - 4 * 3600e3, end: Date.now(), breakMin: 0, rate: 10, tips: 5, cashTips: 3, jobId: S.jobs[0].id }));
  expect([hol.tips, hol.cashTips]).toEqual([0, 0]);
});

test("the Stats tab shows a tips panel with the split, per hour, per shift and best day", async ({ page, problems }) => {
  await openApp(page, { seed: true });
  await page.evaluate(() => { goTab("insights"); A.period({ dataset: { p: "year" } }); });
  const panel = page.locator("#tips-panel");
  await expect(panel).toBeVisible();
  const want = await page.evaluate(() => {
    const [a, b] = interval("year", UI.anchor);
    const t = context().total(S.shifts.filter((s) => s.start >= a && s.start < b));
    return { all: money(t.tips), cash: money(t.cashTips), card: money(r2(t.tips - t.cashTips)) };
  });
  await expect(panel).toContainText(want.all);
  await expect(panel).toContainText(`Cash ${want.cash}`);
  await expect(panel).toContainText(`Card ${want.card}`);
  await expect(panel).toContainText("Per hour worked");
  await expect(panel).toContainText("Best day for tips");
  // The seed only gives tips on Friday and Saturday evenings.
  await expect(panel).toContainText(/Friday|Saturday/);
  expect(problems).toEqual([]);
});

test("no tips in the period: no tips panel", async ({ page }) => {
  await openApp(page, { seed: true });
  await page.evaluate(() => { for (const s of S.shifts) { s.tips = 0; s.cashTips = 0; } save(); goTab("insights"); });
  await expect(page.locator("main.app > .stack")).toBeVisible();
  await expect(page.locator("#tips-panel")).toHaveCount(0);
});

test("payslip checks leave cash tips out, and say so", async ({ page }) => {
  await openApp(page, { seed: true });
  const r = await page.evaluate(() => {
    const day = startOfDay(Date.now()) - 2 * 86400e3;
    S.shifts = [{ id: "t1", jobId: S.jobs[0].id, start: day + 9 * 3600e3, end: day + 13 * 3600e3, breakMin: 0, rate: 10, extraPct: 0, tips: 6, cashTips: 20, notes: "" }];
    S.jobs[0].otOn = false; save();
    const t = context().total(S.shifts);
    return { exp: payslipExpected(t), gross: gross(t) };
  });
  expect(r.gross).toBeCloseTo(r.exp + 20, 2);
  await page.evaluate(() => { const d = toD(Date.now() - 7 * 86400e3), e = toD(Date.now()); UI.sheet = { kind: "payslip", data: { from: new Date(d).getTime(), to: new Date(e).getTime(), gross: String(payslipExpected(context().total(S.shifts))), net: "" } }; render(); });
  await expect(page.locator(".verdict")).toContainText("Matches to the penny");
  await expect(page.getByRole("dialog", { name: "Check a payslip" })).toContainText("cash tips, which never appear on a payslip");
});

test("the CSV export has a Cash tips column", async ({ page }) => {
  await openApp(page, { seed: true });
  const [dl] = await Promise.all([page.waitForEvent("download"), page.evaluate(() => exportCSV())]);
  const csv = readFileSync(await dl.path(), "utf8").split("\n");
  const head = csv[0].split(",");
  const i = head.indexOf("Cash tips");
  expect(i).toBe(head.indexOf("Tips") + 1);
  expect(csv.slice(1).some((row) => Number(row.split(",")[i]) > 0)).toBe(true);
});

test("tip averages only count jobs that got tips", async ({ page }) => {
  await openApp(page, { seed: true });
  await page.evaluate(() => { goTab("insights"); A.period({ dataset: { p: "month" } }); });
  const want = await page.evaluate(() => {
    const [a, b] = interval("month", UI.anchor);
    const l = S.shifts.filter((s) => s.start >= a && s.start < b && !isFuture(s) && s.jobId === S.jobs[1].id);
    const t = context().total(l);
    return { perHour: money(t.tips / t.hours), of: `of ${l.length}` };
  });
  await expect(page.locator("#tips-panel")).toContainText(want.perHour);
  await expect(page.locator("#tips-panel")).toContainText(want.of);
});
