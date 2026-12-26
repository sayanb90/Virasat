/**
 * The public website (site/): static pages behind a strict policy (no
 * scripts, nothing from anyone else: deploy/nginx/legacrypt.conf), whose
 * company details are filled in by deploy/publish-site.sh.
 */

import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { priceFor, type Market, type PlanKey } from "@/lib/billing/plans";
import { WARNING_DAYS } from "@/lib/handover/release";
import { COOLING_OFF_DAYS, LONE_CONFIRMATION_DAYS } from "@/lib/handover/limits";

const ROOT = path.join(__dirname, "../..");
const SITE = path.join(ROOT, "site");
const PUBLISH = path.join(ROOT, "deploy/publish-site.sh");
const DETAILS = path.join(ROOT, "deploy/site-details.txt");

const PAGES = ["/", "/pricing/", "/privacy/", "/terms/", "/refunds/", "/delete-account/", "/contact/"];
const fileOf = (page: string) => path.join(SITE, page, "index.html");
const html = Object.fromEntries(PAGES.map((p) => [p, existsSync(fileOf(p)) ? readFileSync(fileOf(p), "utf8") : ""]));
/** What a reader sees, on one line. */
const words = (page: string) =>
  html[page].replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const linksOf = (page: string) => [...html[page].matchAll(/\bhref="([^"]*)"/g)].map((m) => m[1]);

describe("the website's pages", () => {
  test("every page exists, and there is no page this test does not know", () => {
    for (const p of PAGES) assert.ok(existsSync(fileOf(p)), `site${p}index.html is missing`);
    const found = (readdirSync(SITE, { recursive: true }) as string[]).filter((f) => f.endsWith(".html"));
    assert.deepEqual(found.map((f) => `/${f.replace(/index\.html$/, "")}`).sort(), [...PAGES].sort());
  });

  test("each has its own title, one heading, and a summary at the top of the policies", () => {
    assert.equal(new Set(PAGES.map((p) => /<title>(.*?)<\/title>/.exec(html[p])?.[1])).size, PAGES.length);
    for (const p of PAGES) assert.equal(html[p].match(/<h1[ >]/g)?.length, 1, p);
    for (const p of PAGES.slice(1)) assert.match(html[p], /<h2>In short<\/h2>/, p);
  });

  test("every page has the same footer, which links to all the others", () => {
    const footer = (p: string) => /<footer>[\s\S]*<\/footer>/.exec(html[p])?.[0];
    for (const p of PAGES) assert.equal(footer(p), footer("/"), `the footer of ${p} differs`);
    for (const p of PAGES.slice(1)) assert.ok(footer("/")!.includes(`href="${p}"`), `the footer does not link to ${p}`);
  });

  test("every link goes to something that exists", () => {
    for (const p of PAGES) {
      for (const href of linksOf(p)) {
        if (/^(mailto|tel):/.test(href)) continue;
        const [target, id] = href.split("#");
        const to = target || p;
        assert.match(to, /^\//, `${p} links to ${href}: only our own pages, from the root`);
        const file = to.endsWith("/") ? fileOf(to) : path.join(SITE, to);
        assert.ok(existsSync(file), `${p} links to ${href}, which does not exist`);
        if (id !== undefined) assert.ok(html[to].includes(`id="${id}"`), `${p} links to ${href}, which has no such place`);
      }
    }
  });

  test("no script, no inline style, and nothing from anyone else: the server's policy would block it", () => {
    for (const p of PAGES) {
      assert.doesNotMatch(html[p], /<(script|iframe|object|embed|form|style|base|img)\b/i, p);
      assert.doesNotMatch(html[p], /\s(on\w+|style|src|srcset|action)=/i, p);
      assert.doesNotMatch(html[p].replace(/xmlns="[^"]*"/g, ""), /(https?:)?\/\/\w/, p);
    }
    assert.doesNotMatch(readFileSync(path.join(SITE, "site.css"), "utf8"), /url\(|@import|@font-face/);
  });

  test("the sitemap lists every page, and robots.txt points to it", () => {
    const sitemap = readFileSync(path.join(SITE, "sitemap.xml"), "utf8");
    const listed = [...sitemap.matchAll(/<loc>https:\/\/legacrypt\.tensortlabs\.com(.*?)<\/loc>/g)].map((m) => m[1]);
    assert.deepEqual(listed.sort(), [...PAGES].sort());
    assert.match(readFileSync(path.join(SITE, "robots.txt"), "utf8"), /^Sitemap: https:\/\/legacrypt\.tensortlabs\.com\/sitemap\.xml$/m);
  });
});

describe("what the pages promise is what the code does", () => {
  /** 2000 -> "20", 25960 -> "259.60", 250000 -> "2,500". */
  const amount = (minor: number) =>
    (minor / 100).toLocaleString("en-US", { minimumFractionDigits: minor % 100 ? 2 : 0, maximumFractionDigits: 2 });

  test("the prices are those of lib/billing/plans.ts, and no other amount is shown", () => {
    const section = (id: string) => /<ul[\s\S]*?<\/ul>/.exec(html["/pricing/"].split(`<h2 id="${id}">`)[1])![0];
    const cards = (id: string) =>
      [...section(id).matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) => m[1].replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").replace(/\s+/g, " "));
    const check = (id: string, market: Market, sign: string) => {
      (["monthly", "yearly", "lifetime"] as PlanKey[]).forEach((plan, i) => {
        const price = priceFor(market, plan);
        const want = [`${sign}${amount(price.net)}`, ...(price.gst ? [`${price.gstPercent}%`, `${sign}${amount(price.total)}`] : [])];
        assert.deepEqual(cards(id)[i].match(/(?:Rs |\$)[\d,.]*\d|\d+%/g), want, `${market} ${plan}`);
      });
      assert.equal(cards(id).length, 3);
    };
    check("india", "india", "Rs ");
    check("elsewhere", "international", "$");
    // Only on this page, so a price can never be changed in one place and not another.
    for (const p of PAGES) if (p !== "/pricing/") assert.doesNotMatch(words(p), /(Rs ?|₹|\$)\d/, p);
  });

  test("the handover's days are those of lib/handover", () => {
    const later = WARNING_DAYS.slice(1);
    const days = `${later.slice(0, -1).join(", ")} and ${later.at(-1)}`;
    assert.ok(words("/terms/").includes(`We write when the ${COOLING_OFF_DAYS} days start and on days ${days}.`));
    assert.ok(words("/privacy/").includes(`for the ${COOLING_OFF_DAYS} days of waiting`));
    assert.ok(words("/privacy/").includes(`we delete their piece after ${LONE_CONFIRMATION_DAYS} days`));
  });
});

describe("the company's details (deploy/publish-site.sh)", () => {
  const work = mkdtempSync(path.join(tmpdir(), "legacrypt-site-"));
  after(() => rmSync(work, { recursive: true, force: true }));

  /** The details file with every blank filled, whatever has been filled in already. */
  const filled = (over: Record<string, string> = {}) =>
    readFileSync(DETAILS, "utf8").replace(/^([A-Z_]+)=.*$/gm, (_, key: string) => `${key}=${over[key] ?? `Example ${key}`}`);
  const publish = (details: string, target: string) => {
    const file = path.join(work, "details.txt");
    writeFileSync(file, details);
    const run = spawnSync("sh", [PUBLISH, target], { encoding: "utf8", env: { ...process.env, SITE_DETAILS: file } });
    return { code: run.status, says: run.stdout + run.stderr };
  };

  test("each detail is written in one place: the pages hold no address, number or name of their own", () => {
    const keys = [...readFileSync(DETAILS, "utf8").matchAll(/^([A-Z_]+)=/gm)].map((m) => m[1]);
    assert.equal(new Set(keys).size, keys.length, "a detail is listed twice");
    const used = new Set(PAGES.flatMap((p) => [...html[p].matchAll(/\[\[([A-Z_]+)\]\]/g)].map((m) => m[1])));
    used.delete("CONTACT_PHONE_DIGITS"); // made from CONTACT_PHONE
    assert.deepEqual([...used].sort(), keys.sort());
    for (const p of PAGES) assert.doesNotMatch(html[p], /[\w.+-]+@[\w-]+\.\w/, `${p} has an email address written into it`);
  });

  test("while any detail is blank it refuses, names it, and leaves the website as it was", () => {
    const target = path.join(work, "live");
    mkdirSync(target);
    writeFileSync(path.join(target, "index.html"), "the old site");
    for (const blank of ["", "   "]) {
      const { code, says } = publish(filled({ GRIEVANCE_OFFICER: blank }), target);
      assert.equal(code, 1);
      assert.match(says, /NOT PUBLISHED/);
      assert.match(says, /GRIEVANCE_OFFICER/);
      assert.doesNotMatch(says, /COMPANY_NAME/);
    }
    assert.equal(publish(filled({ LAW_CITY: "" }), "--check").code, 1);
    assert.deepEqual(readdirSync(target), ["index.html"]);
    assert.equal(readFileSync(path.join(target, "index.html"), "utf8"), "the old site");
  });

  test("a detail the pages ask for and the file does not have also stops it", () => {
    const { code, says } = publish(filled().replace(/^GSTIN=.*$/m, ""), "--check");
    assert.equal(code, 1);
    assert.match(says, /GSTIN/);
  });

  test("with every detail it publishes every file, with the details in the pages", () => {
    const target = path.join(work, "new");
    const { code, says } = publish(
      filled({ COMPANY_NAME: "Shah & Sons <Test> \\ | Ltd", CONTACT_EMAIL: "help@example.com", CONTACT_PHONE: "+91 98000 00000" }),
      target
    );
    assert.equal(code, 0, says);
    assert.deepEqual(
      (readdirSync(target, { recursive: true }) as string[]).sort(),
      (readdirSync(SITE, { recursive: true }) as string[]).sort()
    );
    const contact = readFileSync(path.join(target, "contact/index.html"), "utf8");
    assert.ok(contact.includes("Shah &amp; Sons &lt;Test&gt; \\ | Ltd"));
    assert.ok(contact.includes('<a href="mailto:help@example.com">help@example.com</a>'));
    assert.ok(contact.includes('<a href="tel:+919800000000">+91 98000 00000</a>'));
    for (const p of PAGES) assert.doesNotMatch(readFileSync(path.join(target, p, "index.html"), "utf8"), /\[\[|\]\]/, p);
  });
});
