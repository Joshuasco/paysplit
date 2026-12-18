import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import fs from "node:fs";

const SP = "/tmp/claude-1000/s/614270401513/scratchpad/explore";
fs.mkdirSync(SP, { recursive: true });
const state = JSON.parse(fs.existsSync(`${SP}/state.json`) ? fs.readFileSync(`${SP}/state.json`, "utf8") : "{}");
const save = () => fs.writeFileSync(`${SP}/state.json`, JSON.stringify(state));
const helper = (...a) => execFileSync("/home/joshuasco/projects/pay_split/backend/.venv/bin/python", ["/tmp/claude-1000/s/614270401513/scratchpad/demo_db.py", ...a], { cwd: "/home/joshuasco/projects/pay_split/backend", env: { ...process.env, PYTHONPATH: "/home/joshuasco/projects/pay_split/backend" } }).toString().trim();

const browser = await chromium.launch({ channel: "chrome", args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ["camera"] });
if (process.env.LOGIN) { const r = await fetch("http://localhost:8000/api/v1/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: state.email, password: "DemoPass#2026" }) }); const j = await r.json(); console.log("login", r.status); state.tokens = { a: j.access_token, r: j.refresh_token }; save(); }
if (state.tokens) await ctx.addInitScript((t) => { localStorage.setItem("ps_cust_access", t.a); localStorage.setItem("ps_cust_refresh", t.r); }, state.tokens);
await ctx.addInitScript(() => { const add = () => { if (!document.getElementById("__hide_dev")) { const st = document.createElement("style"); st.id = "__hide_dev"; st.textContent = "nextjs-portal{display:none!important}"; (document.head || document.documentElement).appendChild(st); } }; document.addEventListener("DOMContentLoaded", add); setInterval(add, 300); });
const page = await ctx.newPage();
page.on("console", (m) => m.type() === "error" && console.log("CONSOLE", m.text().slice(0, 200)));
let n = 0;
const shot = async (name) => { await page.waitForTimeout(800); await page.screenshot({ path: `${SP}/${String(++n).padStart(2, "0")}_${name}.png` }); };
const dump = async () => console.log("BUTTONS:", (await page.locator("button:visible, a:visible").allInnerTexts()).map((s) => s.trim()).filter(Boolean).join(" | "));
const keepTokens = async () => { state.tokens = await page.evaluate(() => ({ a: localStorage.getItem("ps_cust_access"), r: localStorage.getItem("ps_cust_refresh") })); save(); };

const phase = process.env.PHASE;
try {
  if (phase === "signup") {
    state.email = `delivered+paysplitdemo${Date.now() % 1e7}@resend.dev`; save();
    await page.goto("http://localhost:3000/");
    await shot("landing");
    await page.getByRole("button", { name: /get started/i }).first().click();
    await shot("signup_modal"); await dump();
    await page.fill("#signup-first", "Ada"); await page.fill("#signup-last", "Okafor");
    await page.fill("#signup-email", state.email);
    await page.fill("#signup-password", "DemoPass#2026"); await page.fill("#signup-confirm-password", "DemoPass#2026");
    await shot("signup_filled"); await dump();
    await page.locator("form button[type=submit]").first().click();
    await page.getByText(/check your email/i).waitFor({ timeout: 30000 });
    await shot("otp"); await dump();
    const code = helper("otp", state.email, "email_verify"); console.log("OTP ok", code.length);
    await page.getByLabel("Digit 1 of 6").pressSequentially(code, { delay: 120 });
    await page.getByRole("button", { name: /verify email/i }).click();
    await page.waitForURL(/kyc|dashboard/, { timeout: 20000 });
    await shot("after_verify"); await dump(); await keepTokens();
  } else if (phase === "kyc") {
    await page.goto("http://localhost:3000/kyc"); await page.waitForTimeout(2500);
    if (await page.locator("#kyc-phone").isVisible()) {
      await page.selectOption("#kyc-country", "Nigeria"); await page.fill("#kyc-phone", "08031234567");
      await page.getByRole("button", { name: "Continue", exact: true }).click();
    }
    await page.getByText("Select Verification Region").waitFor({ timeout: 30000 }); await shot("kyc2");
    await page.getByRole("button", { name: "National ID (NIN)" }).click();
    await page.fill("#kyc-ng-num", "70123456789"); await shot("kyc2_filled");
    await page.getByRole("button", { name: "Verify NIN" }).click();
    await page.getByText("Biometric Liveness Verification").waitFor({ timeout: 60000 }); await shot("kyc3"); await dump();
    await page.getByRole("button", { name: /camera/i }).first().click();
    await page.getByRole("button", { name: "Take shot" }).waitFor({ timeout: 20000 }); await page.waitForTimeout(1500); await shot("kyc3_cam");
    await page.getByRole("button", { name: "Take shot" }).click(); await shot("kyc3_taken");
    await page.getByRole("button", { name: "Submit Liveness Verification" }).click();
    await page.getByText("Identity Approved").waitFor({ timeout: 90000 }); await page.waitForTimeout(1500); await shot("kyc_approved"); await dump();
    await page.getByRole("button", { name: "Continue to Setup Checklist" }).click(); await shot("setup1"); await dump();
  } else {
    await page.goto(`http://localhost:3000/${phase}`);
    await page.waitForTimeout(3000);
    await shot(phase.replace(/\//g, "_")); await dump();
  }
} catch (e) { console.log("ERR", e.message.slice(0, 500)); await shot("error"); }
await browser.close();
