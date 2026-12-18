// PaySplit end-to-end walkthrough recorder (live backend). Temporary: deleted after the run.
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import fs from "node:fs";

const SP = "/tmp/claude-1000/s/614270401513/scratchpad/walk";
const DRY = !!process.env.DRY; // screenshots only, no video
fs.mkdirSync(SP, { recursive: true });
const st = JSON.parse(fs.readFileSync("/tmp/claude-1000/s/614270401513/scratchpad/explore/state.json", "utf8"));
const ADMIN = st.admin;
const START = process.env.START || "";
const EMAIL = START ? JSON.parse(fs.readFileSync(`${SP}/run.json`, "utf8")).email : `delivered+paysplitdemo${Date.now() % 1e7}@resend.dev`;
const PW = "DemoPass#2026";
if (!START) fs.writeFileSync(`${SP}/run.json`, JSON.stringify({ email: EMAIL }));
const BACK = "/home/joshuasco/projects/pay_split/backend";
const helper = (...a) =>
  execFileSync(`${BACK}/.venv/bin/python`, ["/tmp/claude-1000/s/614270401513/scratchpad/demo_db.py", ...a], { cwd: BACK, env: { ...process.env, PYTHONPATH: BACK } }).toString().trim();
const W = 1440, H = 900;
const B = "http://localhost:3000";

const browser = await chromium.launch({ channel: "chrome", args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });

// Warm up every route so dev-mode compiles don't show as spinners in the video.
{
  const c = await browser.newContext(); const p = await c.newPage();
  for (const r of ["/", "/kyc", "/dashboard", "/destinations", "/split-rules", "/transactions", "/profile", "/admin/login", "/admin", "/admin/users"]) {
    await p.goto(B + r, { timeout: 120000 }).catch(() => {}); await p.waitForTimeout(1500);
  }
  await c.close();
  console.log("warm");
}

const ctx = await browser.newContext({
  viewport: { width: W, height: H }, permissions: ["camera"],
  ...(DRY ? {} : { recordVideo: { dir: SP, size: { width: W, height: H } } }),
});
await ctx.addInitScript(() => {
  const css = `nextjs-portal{display:none!important}
  #__cap{position:fixed;inset:auto;margin:0;border:0;overflow:visible;left:50%;bottom:22px;transform:translateX(-50%);z-index:2147483647;max-width:78vw;background:rgba(16,24,40,.88);color:#fff;font:500 17px/1.4 Inter,system-ui,sans-serif;padding:11px 22px;border-radius:12px;box-shadow:0 8px 24px rgba(0,0,0,.25);text-align:center;pointer-events:none;transition:opacity .25s}
  #__cap b{color:#7cc8fb;font-weight:600}
  #__cur{position:fixed;inset:auto;padding:0;overflow:visible;z-index:2147483647;width:22px;height:22px;margin:-11px 0 0 -11px;border-radius:50%;background:rgba(51,167,245,.35);border:2px solid #33A7F5;pointer-events:none;transition:transform .12s}
  #__cur.down{transform:scale(.6);background:rgba(51,167,245,.7)}`;
  let layer = -1;
  const ensure = () => {
    if (!document.body) return;
    try { sessionStorage.getItem("x"); } catch { return; }
    if (!document.getElementById("__sty")) { const s = document.createElement("style"); s.id = "__sty"; s.textContent = css; document.head.appendChild(s); }
    if (!document.getElementById("__cap")) { const d = document.createElement("div"); d.id = "__cap"; d.popover = "manual"; document.body.appendChild(d); layer = -1; }
    if (!document.getElementById("__cur")) { const d = document.createElement("div"); d.id = "__cur"; const p = JSON.parse(sessionStorage.getItem("__curpos") || "[720,450]"); d.style.left = p[0] + "px"; d.style.top = p[1] + "px"; d.popover = "manual"; document.body.appendChild(d); layer = -1; }
    const open = document.querySelectorAll("dialog[open]").length;
    if (open !== layer) { layer = open; for (const id of ["__cap", "__cur"]) { const el = document.getElementById(id); try { if (el.matches(":popover-open")) el.hidePopover(); el.showPopover(); } catch {} } }
    const cap = document.getElementById("__cap"); const t = sessionStorage.getItem("__cap") || "";
    if (cap.dataset.t !== t) { cap.innerHTML = t; cap.dataset.t = t; cap.style.opacity = t ? "1" : "0"; }
  };
  setInterval(ensure, 100);
  document.addEventListener("DOMContentLoaded", ensure);
  addEventListener("mousemove", (e) => { const c = document.getElementById("__cur"); if (c) { c.style.left = e.clientX + "px"; c.style.top = e.clientY + "px"; } try { sessionStorage.setItem("__curpos", JSON.stringify([e.clientX, e.clientY])); } catch {} }, true);
  addEventListener("mousedown", () => document.getElementById("__cur")?.classList.add("down"), true);
  addEventListener("mouseup", () => document.getElementById("__cur")?.classList.remove("down"), true);
});
const page = await ctx.newPage();
page.setDefaultTimeout(45000);
page.on("pageerror", (e) => console.log("PAGEERROR", e.message.slice(0, 200)));

let n = 0;
const wait = (ms) => page.waitForTimeout(ms);
const shot = async (name) => { if (DRY) await page.screenshot({ path: `${SP}/${String(++n).padStart(2, "0")}_${name}.png` }); };
const cap = async (html, ms = 0) => { await page.evaluate((t) => sessionStorage.setItem("__cap", t), html); if (ms) await wait(ms); };
let mx = W / 2, my = H / 2;
const moveTo = async (loc) => {
  await loc.scrollIntoViewIfNeeded(); const b = await loc.boundingBox(); if (!b) return;
  const x = b.x + b.width / 2, y = b.y + b.height / 2;
  const steps = Math.max(8, Math.min(30, Math.round(Math.hypot(x - mx, y - my) / 25)));
  await page.mouse.move(x, y, { steps }); mx = x; my = y; await wait(250);
};
const click = async (loc) => { await moveTo(loc); await loc.click(); await wait(500); };
const type = async (loc, text, delay = 55) => { await click(loc); await loc.fill(""); await loc.pressSequentially(text, { delay }); await wait(300); };
const select = async (loc, opt) => { await moveTo(loc); await loc.selectOption(opt); await wait(600); };
const btn = (name, exact = true) => page.getByRole("button", { name, exact });
const api = (frag) => page.waitForResponse((r) => r.url().includes(frag) && r.request().method() === "GET", { timeout: 90000 }).then(() => wait(900)).catch(() => {});
const scrollBy = async (dy) => { await page.mouse.wheel(0, dy); await wait(900); };

try {
  if (START) {
    const r = await fetch("http://localhost:8000/api/v1/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: EMAIL, password: PW }) });
    const j = await r.json();
    await page.goto(B + "/"); await page.evaluate((t) => { localStorage.setItem("ps_cust_access", t.a); localStorage.setItem("ps_cust_refresh", t.r); }, { a: j.access_token, r: j.refresh_token });
  }
  if (!START) {
  // 1. Landing
  await page.goto(B + "/"); await page.waitForLoadState("networkidle").catch(() => {});
  await cap("<b>PaySplit</b> · automated salary partitioning: end-to-end walkthrough on the live sandbox backend", 3500);
  await shot("landing");
  await cap("<b>1 · Registration</b> · a new customer creates an account", 1200);
  await click(btn("Get Started"));
  await type(page.locator("#signup-first"), "Ada");
  await type(page.locator("#signup-last"), "Okafor");
  await type(page.locator("#signup-email"), EMAIL, 25);
  await type(page.locator("#signup-password"), PW);
  await type(page.locator("#signup-confirm-password"), PW);
  await shot("signup");
  await click(page.locator("form button[type=submit]").first());
  await page.getByText(/check your email/i).waitFor({ timeout: 60000 });
  await cap("<b>Email verification</b> · a 6-digit code is emailed (sandbox test inbox)", 2500);
  await shot("otp");
  const code = helper("otp", EMAIL, "email_verify");
  await click(page.getByLabel("Digit 1 of 6"));
  await page.getByLabel("Digit 1 of 6").pressSequentially(code, { delay: 220 });
  await wait(600);
  await click(btn("Verify email"));
  await page.getByText(/Welcome to PaySplit/).waitFor();
  await cap("Account verified · next: identity verification (KYC), then the setup checklist", 3200);
  await shot("welcome");
  await click(btn("Continue to KYC"));

  // 2. KYC
  await page.locator("#kyc-phone").waitFor();
  await cap("<b>2 · KYC · Profile Basics</b> · country and a phone number validated for that country", 1500);
  await select(page.locator("#kyc-country"), "Nigeria");
  await type(page.locator("#kyc-phone"), "08031234567", 80);
  await shot("kyc1");
  await click(btn("Continue"));
  await page.getByText("Select Verification Region").waitFor();
  await cap("<b>KYC · Identity</b> · Nigeria BVN/NIN checked with Dojah (sandbox test NIN)", 1800);
  await click(btn("National ID (NIN)"));
  await type(page.locator("#kyc-ng-num"), "70123456789", 80);
  await shot("kyc2");
  await click(btn("Verify NIN"));
  await page.getByText("Biometric Liveness Verification").waitFor({ timeout: 90000 });
  await cap("<b>KYC · Biometric liveness</b> · selfie capture (the recorder uses Chrome's simulated camera)", 2000);
  await click(btn("Open Camera"));
  await btn("Take shot").waitFor({ timeout: 30000 }); await wait(2500);
  await shot("kyc3");
  await click(btn("Take shot"));
  await page.getByText("Identity Approved").waitFor({ timeout: 120000 });
  await wait(800);
  await cap("<b>Identity approved</b> · a dedicated Monnify salary account (reserved account) is provisioned automatically", 4200);
  await shot("approved");
  await click(btn("Continue to Setup Checklist"));

  // 3. Setup checklist
  await page.locator("#setup-employer").waitFor();
  await cap("<b>3 · Setup checklist · Income</b> · employer, monthly salary and expected payday", 1500);
  await type(page.locator("#setup-employer"), "Talent Nation Ltd");
  await type(page.locator("#setup-salary"), "850000", 90);
  await select(page.locator("#setup-payday"), "28");
  await shot("setup1");
  await click(btn("Next"));
  await page.locator("#setup-wname").waitFor();
  await cap("<b>Setup · First wallet</b> · an internal savings pocket", 1200);
  await type(page.locator("#setup-wname"), "Rent & Housing");
  await select(page.locator("#setup-wcat"), { label: "Rent" }).catch(async () => select(page.locator("#setup-wcat"), { index: 1 }));
  await type(page.locator("#setup-wtarget"), "1500000", 80);
  await select(page.locator("#setup-wcolor"), { label: "Orange" }).catch(() => {});
  await shot("setup2");
  await click(btn("Next"));
  await page.locator("#setup-bname").waitFor();
  await cap("<b>Setup · First beneficiary</b> · type to filter the bank list, then the account name is looked up with Monnify", 1500);
  await type(page.locator("#setup-bname"), "sterl", 160);
  await wait(900);
  await click(page.getByRole("option", { name: /Sterling Bank/i }).first());
  await type(page.locator("#setup-bacct"), "0068687503", 90);
  await page.locator("#setup-bacct-status").getByText(/[A-Z]{3,} [A-Z]{3,}/).waitFor({ timeout: 45000 });
  await wait(1500);
  await select(page.locator("#setup-bcat"), { index: 1 }).catch(() => {});
  await type(page.locator("#setup-bnarration"), "Monthly family support");
  await shot("setup3");
  await click(btn("Create Split Rule"));
  await page.locator("#setup-rname").waitFor();
  await cap("<b>Setup · First split rule</b> · move a fixed amount into the Rent wallet on every payday", 1500);
  await type(page.locator("#setup-rname"), "Rent savings");
  await select(page.locator("#setup-rdest"), { index: 1 });
  await click(page.getByRole("radio", { name: /Fix Amount/ }));
  await type(page.locator('input[aria-labelledby="setup-alloc-label"]'), "150000", 90);
  await shot("setup4");
  const d1 = api("/api/v1/dashboard");
  await click(btn("Complete Setup & Launch Dashboard"));
  await page.waitForURL(/dashboard/, { timeout: 60000 }).catch(() => {});
  await d1;
  await cap("<b>4 · Dashboard</b> · salary account details, wallets and rules at a glance", 4000);
  await shot("dashboard");
  await scrollBy(500); await scrollBy(500); await wait(800); await scrollBy(-1000);

  // 5. Destinations
  const d2 = api("/api/v1/destinations/wallets");
  await click(page.getByRole("link", { name: "Destination", exact: true }));
  await page.waitForURL(/destinations/); await d2;
  await cap("<b>5 · Destinations</b> · wallets (internal pockets) and beneficiaries (external bank accounts)", 2200);
  await shot("destinations");
  await click(btn("Create Wallet"));
  await page.locator("#dest-wname").waitFor();
  await type(page.locator("#dest-wname"), "Emergency Fund");
  await select(page.locator("#dest-wcat"), { label: "Emergency" });
  await type(page.locator("#dest-wtarget"), "500000", 80);
  await click(btn("Save"));
  await page.getByText("Emergency Fund").first().waitFor({ timeout: 90000 }); await wait(1200);
  await cap("New wallet created", 1500);
  await click(btn("Beneficiary"));
  await wait(1500);
  await cap("Beneficiary saved during setup · account number masked", 2500);
  await shot("beneficiaries");

  // 6. Split rules
  const d3 = api("/api/v1/splits/rules");
  await click(page.getByRole("link", { name: "Split Rules", exact: true }));
  await page.waitForURL(/split-rules/); await d3;
  await cap("<b>6 · Split rules</b> · add a percentage rule that pays the beneficiary", 1500);
  await click(btn("Add New Rule"));
  await page.locator("#rule-name").waitFor();
  await type(page.locator("#rule-name"), "Family support");
  await select(page.locator("#rule-priority"), "2").catch(() => {});
  await click(page.getByText("Send to Beneficiary").first());
  await select(page.locator("#rule-dest-id"), { index: 1 });
  await click(btn("Percentage (%)"));
  await type(page.getByLabel("Rule allocation amount or percentage"), "10", 120);
  await shot("rule");
  await click(btn("Activate Split Rule"));
  await page.locator("tr", { hasText: "Family support" }).waitFor({ timeout: 90000 }); await wait(1200);
  await cap("Rules run in priority order · allocation progress against the monthly salary", 3500);
  await shot("rules");

  }
  // 7. Admin test pay-in
  await cap("<b>7 · Admin portal</b> · an admin opens a test salary pay-in for this customer", 1500);
  await page.goto(B + "/admin/login"); await page.locator("#adm-email").waitFor();
  await type(page.locator("#adm-email"), ADMIN.email, 30);
  await type(page.locator("#adm-pw"), ADMIN.pw, 20);
  await click(btn("Confirm"));
  await page.waitForURL(/\/admin$/); await wait(3500);
  await cap("<b>Admin overview</b> · platform users, KYC and money movement", 3000);
  await shot("admin");
  await click(page.getByRole("link", { name: "Manage Users" }));
  await page.waitForURL(/admin\/users/); await wait(2500);
  const row = page.locator("tr", { hasText: EMAIL });
  await row.waitFor({ timeout: 30000 }).catch(() => {});
  await click(row.getByRole("button", { name: "Pay salary" }));
  await page.locator("#pay-amt").waitFor();
  await type(page.locator("#pay-amt"), "850000", 80);
  await type(page.locator("#pay-sender"), "Talent Nation Payroll").catch(() => {});
  await shot("pay1");
  await click(btn("Continue"));
  await page.getByText(/Transfer this amount/).waitFor();
  await cap("<b>Awaiting payment</b> · send this amount to the customer's reserved account with Monnify's sandbox bank simulator", 4000);
  await shot("pay2");
  await cap("Sandbox transfer sent · Monnify's signed webhook (HMAC-SHA512) confirms the credit", 500);
  console.log("webhook:", helper("webhook", EMAIL, "850000"));
  await page.getByText(/Test pay-in received/).waitFor({ timeout: 60000 });
  await cap("<b>Pay-in confirmed</b> · the salary split ran with the same engine as a real salary", 4000);
  await shot("pay3");
  await click(page.getByRole("dialog").getByRole("button", { name: /close|done/i }).first()).catch(() => page.keyboard.press("Escape"));
  await wait(1500);

  // 8. Customer sees the result
  await cap("<b>8 · Back as the customer</b> · salary received and split automatically", 1000);
  const d4 = api("/api/v1/dashboard");
  await page.goto(B + "/dashboard"); await d4; await wait(1200);
  await cap("<b>Dashboard</b> · salary received and split across wallets and beneficiaries; the remainder stays available to spend", 4500);
  await shot("dash2");
  await scrollBy(600); await wait(1500); await scrollBy(-600);
  await click(page.getByRole("button", { name: /notification/i }).first()).catch(() => {});
  await wait(2500); await shot("notifs");
  await page.keyboard.press("Escape"); await wait(500);
  const d5 = api("/api/v1/transactions");
  await click(page.getByRole("link", { name: "Transactions", exact: true }));
  await page.waitForURL(/transactions/); await d5;
  await cap("<b>Transactions</b> · salary credit and every allocation, with CSV and PDF statements", 4500);
  await shot("tx");
  const d6 = api("/api/v1/splits/executions");
  await click(page.getByRole("link", { name: "Split Rules", exact: true }));
  await page.waitForURL(/split-rules/); await d6;
  await cap("<b>Split execution</b> · recorded per payday and per rule", 2500);
  await scrollBy(600); await wait(2500); await shot("exec"); await scrollBy(-600);
  const d7 = api("/api/v1/notifications/preferences");
  await page.goto(B + "/profile"); await d7;
  await cap("<b>Profile</b> · personal details, salary source, notification preferences and security", 4000);
  await shot("profile");
  await scrollBy(600); await wait(1500); await scrollBy(-600);
  const d8 = api("/api/v1/dashboard");
  await page.goto(B + "/dashboard"); await d8;
  await cap("End of walkthrough · registration → KYC → setup → destinations → rules → salary pay-in → automated split", 4500);
} catch (e) {
  console.log("ERR", e.message.slice(0, 700));
  await page.screenshot({ path: `${SP}/error.png` });
}
const video = page.video();
await ctx.close();
if (video) console.log("VIDEO", await video.path());
await browser.close();
