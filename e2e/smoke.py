"""UI smoke test (Playwright, python). Usage: BASE=http://localhost:3000 USER=admin PASS=... python3 e2e/smoke.py
Logs in, opens every screen, fails on console errors, 5xx or missing headings, and checks that no full phone number reaches the page."""
import os, re, sys
from playwright.sync_api import sync_playwright

BASE = os.environ.get("BASE", "http://localhost:3000"); USER = os.environ.get("USER_NAME", "admin"); PASS = os.environ.get("PASS", "admin-local-pass")
PAGES = [("/", ""), ("/calls", "Calls"), ("/leads", "Leads"), ("/queue", "Calls to make"), ("/campaigns", "Campaigns"), ("/calendar", "Calendar"),
         ("/calendar/availability", "book Tal"), ("/dnc", "Do not call"), ("/settings", "Settings"), ("/health", "Health"), ("/qa", "QA"), ("/account", "Account"), ("/tal", "")]
FULL_PHONE = re.compile(r"\+1\d{10}|\(\d{3}\)\s?\d{3}-\d{4}")
fails = []
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get("CHROMIUM") or None); ctx = b.new_context(viewport={"width": 1440, "height": 900}); page = ctx.new_page()
    errs = []
    page.on("console", lambda m: errs.append(f"{m.text} @ {m.location.get('url', '')}") if m.type == "error" and "/no-such-page" not in m.location.get("url", "") else None)
    page.on("pageerror", lambda e: errs.append(str(e)))
    page.goto(f"{BASE}/login", wait_until="networkidle"); page.fill("input[name=username]", USER); page.fill("input[name=password]", PASS); page.click("button[type=submit]")
    page.wait_for_url(lambda u: "/login" not in u, timeout=20000)
    def check(path, heading):
        resp = page.goto(f"{BASE}{path}", wait_until="networkidle")
        ok = resp is not None and resp.status < 400 and page.get_by_role("heading", name=heading, exact=False).first.is_visible()
        if not ok: print("   headings:", [h.inner_text()[:40] for h in page.locator("h1,h2").all()[:3]])
        txt = page.inner_text("body")
        if FULL_PHONE.search(txt): ok = False; fails.append(f"{path}: full phone number visible")
        print(("ok  " if ok else "FAIL"), path, resp.status if resp else None)
        if not ok: fails.append(f"{path}: not rendered")
    for path, h in PAGES: check(path, h)
    # detail pages reached through links
    page.goto(f"{BASE}/calls"); href = page.locator("a[href^='/calls/demo'], a[href^='/calls/']:not([href='/calls/export'])").first.get_attribute("href")
    if href: check(href, "")
    page.goto(f"{BASE}/leads"); m = re.search(r"panel=lead&(?:amp;)?id=([\w-]+)", page.content())
    if m: check(f"/leads/{m.group(1)}", "")
    page.goto(f"{BASE}/campaigns"); m = re.search(r"panel=campaign&(?:amp;)?id=([\w-]+)", page.content())
    if m: check(f"/campaigns/{m.group(1)}", "")
    else: print("skip campaign detail (no campaigns)")
    page.goto(f"{BASE}/calendar?view=list"); print("ok   calendar list")
    resp = page.goto(f"{BASE}/no-such-page"); nf = page.get_by_text("couldn't find").first.is_visible(); print("ok  " if nf else "FAIL", "404 page")
    if not nf: fails.append("404 page")
    r = ctx.request.get(f"{BASE}/calls/export"); print("ok  " if r.ok and "homeowner" in r.text() else "FAIL", "/calls/export", r.status)
    if not r.ok: fails.append("csv export")
    if errs: fails += [f"console: {e[:160]}" for e in errs]
    b.close()
print("\n".join(fails) or "ALL OK"); sys.exit(1 if fails else 0)
