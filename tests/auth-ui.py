"""Browser UI & UX regression tests for MatiWheels Authentication, Account Recovery,
Passkeys fallback, Security & Login settings, Light/Dark modes, and Super Admin Account Recovery.

Runs against built static Pages output (out/official and out/pages) with strict CSP.
"""

import importlib.util
import json
import os
import sys
from functools import partial
from http.server import ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
OFFICIAL = ROOT / "out/official"
PAGES = ROOT / "out/pages"

spec = importlib.util.spec_from_file_location(
    "admin_routing_fixtures", Path(__file__).with_name("admin-routing.py")
)
fixtures = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fixtures)


def serve_dir(directory: Path):
    server = ThreadingHTTPServer(
        ("127.0.0.1", 0), partial(fixtures.PagesHandler, directory=str(directory))
    )
    Thread(target=server.serve_forever, daemon=True).start()
    return server, f"http://127.0.0.1:{server.server_port}"


def check_no_overflow(page, width, label):
    overflow = page.evaluate(
        "() => document.documentElement.scrollWidth - window.innerWidth"
    )
    assert overflow <= 1, f"Horizontal overflow {overflow}px on {label} at width={width}"


ACCESS_SIZES = [(320,568), (375,667), (430,751), (568,320), (844,390),
                (768,1024), (1024,768), (820,1180), (1180,820), (390,844)]


def check_access_layout(page, profile=False):
    button = page.locator("#mwProfiles .mwConfirm" if profile else "#enter")
    for w, h in ACCESS_SIZES:
        page.set_viewport_size(dict(width=w, height=h))
        page.evaluate("""() => {
            window.scrollTo(0,0)
            const dialog = document.querySelector('#mwProfiles')
            if (dialog) dialog.scrollTop = 0
        }""")
        check_no_overflow(page, w, "profile" if profile else "login")
        box = button.bounding_box()
        assert box["width"] >= min(w - 48, 350), (w,h,box)
        assert 0 <= box["y"] and box["y"]+box["height"] <= h+1, (w,h,box)
        assert 44 <= box["height"] <= 50, (w,h,box)
        if profile:
            rows = page.locator("#mwProfiles label")
            assert rows.first.bounding_box()["height"] >= 44
            assert rows.last.bounding_box()["y"] + rows.last.bounding_box()["height"] <= box["y"]
        else:
            assert page.locator("#accountTitle").evaluate("el=>parseFloat(getComputedStyle(el).fontSize)<=33")


def check_keyboard(page, selector):
    field = page.locator(selector)
    for w, h, visible in [(320,568,280), (375,667,320), (844,390,175), (768,1024,490)]:
        page.set_viewport_size(dict(width=w, height=h))
        field.focus()
        # Simulate WebKit reducing visual height while leaving the layout viewport intact.
        page.evaluate("""height => {
            Object.defineProperty(visualViewport, 'height', {configurable:true, value:height})
            visualViewport.dispatchEvent(new Event('resize'))
        }""", visible)
        expect(page.locator("#login.mwKeyboard")).to_have_count(1)
        page.evaluate("() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done())))")
        box = field.bounding_box()
        button = page.locator("#enter").bounding_box()
        bottom = button["y"] + button["height"]
        assert box["y"] >= 0 and box["y"] + box["height"] <= visible, (w,h,box)
        if bottom - box["y"] + 16 <= visible:
            assert bottom <= visible, (w,h,box,button)
        check_no_overflow(page,w,selector)
        page.evaluate("""() => {
            delete visualViewport.height
            document.activeElement.blur()
            visualViewport.dispatchEvent(new Event('resize'))
        }""")
        expect(page.locator("#login.mwKeyboard")).to_have_count(0)
    page.set_viewport_size(dict(width=390,height=844))
    page.evaluate("window.scrollTo(0,0)")


def exercise_portal_auth_and_security(browser, engine, origin, color_scheme, width, disable_passkey=False):
    context = browser.new_context(
        viewport={"width": width, "height": 844},
        color_scheme=color_scheme,
        is_mobile=width < 768,
        has_touch=width < 768,
        service_workers="block",
    )
    context.add_init_script(
        """window.cspViolations = [];
        addEventListener('securitypolicyviolation', e => window.cspViolations.push(e.effectiveDirective));"""
    )
    if disable_passkey:
        context.add_init_script("delete window.PublicKeyCredential;")

    errors = []
    api_calls = []
    page = context.new_page()
    page.on("pageerror", lambda err: errors.append(str(err)))

    mock_state = {
        "role": "passenger",
        "name": "Maria Santos",
        "approved": True,
        "online": False,
        "vehicle": 0,
        "balance": 0,
        "currentRate": 10,
        "history": [],
        "trip": None,
        "maskedMobile": "0917 ••• 0101",
        "emailStatus": "unverified",
        "maskedEmail": "ma•••a@example.test",
        "passkeyCount": 0,
        "productionMode": True,
        "service": False,
    }
    mock_security = {
        "role": "passenger",
        "maskedMobile": "0917 ••• 0101",
        "email": {
            "status": "unverified",
            "maskedEmail": "ma•••a@example.test",
            "verifiedAt": None,
            "pendingMaskedEmail": "",
            "securityNotify": True,
        },
        "passkeys": [],
        "recoveryCode": {"configured": False, "expiresAt": None},
        "sessions": [
            {
                "id": "aaaaaaaaaaaaaaaa",
                "current": True,
                "method": "password",
                "deviceLabel": "iPhone (Safari)",
                "trusted": True,
                "createdAt": 1797500000000,
                "lastSeenAt": 1797500100000,
                "expiresAt": 1800000000000,
            },
            {
                "id": "bbbbbbbbbbbbbbbb",
                "current": False,
                "method": "passkey",
                "deviceLabel": "Android (Chrome)",
                "trusted": False,
                "createdAt": 1797400000000,
                "lastSeenAt": 1797450000000,
                "expiresAt": 1797900000000,
            },
        ],
        "activity": [
            {
                "id": "act1",
                "event": "signin_password",
                "method": "password",
                "deviceLabel": "iPhone (Safari)",
                "status": "ok",
                "createdAt": 1797500000000,
            }
        ],
        "recoveryRequest": None,
    }

    def handle_api(route):
        body = route.request.post_data_json
        op = body.get("op")
        api_calls.append(body)
        if op == "forgotPasswordRequest":
            route.fulfill(json={
                "requested": True,
                "cooldownSeconds": 60,
                "message": "If this account has a verified email address on file, a 6-digit verification code has been sent. Check your inbox and spam folder.",
            })
        elif op == "forgotPasswordReset":
            assert body.get("code") == "654321"
            route.fulfill(json={"reset": True})
        elif op == "adminRecoverySubmit":
            route.fulfill(json={
                "submitted": True,
                "referenceNo": "MWR-20261221-A1B2C3",
                "message": "Your account recovery request has been submitted for MatiWheels Super Admin identity verification.",
            })
        elif op == "signin":
            if not body.get("choice"):
                route.fulfill(json={"chooseMode": True})
                return
            assert body["choice"] == "passenger"
            route.fulfill(json={
                "token": "mwp." + "a" * 32,
                "role": "passenger",
                "name": "Maria Santos",
                "emailStatus": mock_state["emailStatus"],
                "maskedEmail": mock_state["maskedEmail"],
            })
        elif op == "get":
            route.fulfill(json=mock_state)
        elif op == "securitySummary":
            route.fulfill(json=mock_security)
        elif op == "emailSendOtp":
            route.fulfill(json={"sent": True, "cooldownSeconds": 60, "maskedEmail": "ma•••a@example.test", "message": "6-digit verification code sent to ma•••a@example.test."})
        elif op == "emailVerifyOtp":
            mock_state["emailStatus"] = "verified"
            mock_security["email"]["status"] = "verified"
            mock_security["email"]["verifiedAt"] = 1797500500000
            route.fulfill(json={"verified": True, "maskedEmail": "ma•••a@example.test"})
        elif op == "revokeSession":
            mock_security["sessions"] = [s for s in mock_security["sessions"] if s["id"] != body.get("sessionId")]
            route.fulfill(json={"revoked": True})
        elif op == "securityPrefs":
            mock_security["email"]["securityNotify"] = bool(body.get("securityNotify"))
            route.fulfill(json={"securityNotify": mock_security["email"]["securityNotify"]})
        elif op == "alerts":
            route.fulfill(json={"alerts": [], "unread": 0})
        elif op == "drivers":
            route.fulfill(json={"drivers": [], "favoritePolicy": {"maxFavorites": 10}})
        elif op == "partnerSpot":
            route.fulfill(json={"label": ""})
        else:
            route.fulfill(json={"ok": True})

    context.route(origin + "/api/app", handle_api)
    context.route(origin + "/api/pilot", handle_api)

    resp = page.goto(origin + "/")
    assert resp.status == 200
    assert "publickey-credentials-get=(self)" in resp.headers.get("permissions-policy", "")
    page.locator("#enter").wait_for()
    check_no_overflow(page, width, f"signin-{color_scheme}")

    expect(page.locator("#enter")).to_have_text("Continue")
    expect(page.locator("#pass")).to_be_hidden()
    expect(page.locator("#signinProfile")).to_be_hidden()
    expect(page.locator("#mwIsland")).to_be_visible()
    if width == 390:
        check_access_layout(page)
        check_keyboard(page, "#mobile")
    assert 44 <= page.locator("#enter").bounding_box()["height"] <= 50
    page.locator("#mwLegal button").first.click()
    expect(page.locator("#accountTerms")).to_be_visible()
    page.locator("#mwLegal button").first.click()
    page.locator("#mobile").fill("123")
    page.locator("#enter").click()
    expect(page.locator("#authError")).to_contain_text("Philippine")
    page.locator("#mobile").fill("+63 917 555 0101")
    page.locator("#enter").click()
    expect(page.locator("#forgotPasswordBtn")).to_be_visible()
    if width == 390:
        check_keyboard(page, "#pass")
    expect(page.locator("#mobile")).to_have_value("09175550101")
    page.locator("#mwEditNumber").click()
    expect(page.locator("#pass")).to_be_hidden()
    assert not any(a["op"] == "signin" for a in api_calls)
    browser_has_pk = page.evaluate("() => typeof window.PublicKeyCredential === 'function' && !!navigator.credentials")
    if disable_passkey or not browser_has_pk:
        expect(page.locator("#passkeySigninBtn")).to_have_count(0)
        expect(page.locator(".mwPasskeyFallbackNote")).to_be_visible()
    else:
        expect(page.locator("#passkeySigninBtn")).to_be_visible()

    # Switch to Create account -> email field, password strength meter, confirm password visibility toggle
    page.locator("#switchAuth").click()
    expect(page.locator("#signupEmail")).to_be_visible()
    expect(page.locator("#signupEmail")).to_have_attribute("required", "")
    page.locator("#pass").fill("short")
    expect(page.locator("#passStrength")).to_be_visible()
    expect(page.locator("#passStrength")).to_contain_text("Too short")
    page.locator("#pass").fill("dahican sunrise coconut harbor 2026")
    expect(page.locator("#passStrength")).to_contain_text("Strong")
    check_no_overflow(page, width, f"signup-{color_scheme}")

    page.locator("#accountRole").select_option("driver")
    expect(page.locator("#driverStart")).to_be_visible()
    expect(page.locator("#registrationInfo")).to_be_hidden()
    consent = page.locator("#driverConsent")
    assert not consent.evaluate("el => el.checkValidity()")
    consent.check()
    page.locator("#driverStart a").first.click()
    expect(page.locator("#accountTerms")).to_be_visible()
    check_no_overflow(page, width, "driver-signup")
    page.locator("#accountRole").select_option("passenger")
    expect(consent).to_be_disabled()
    expect(consent).not_to_be_checked()
    expect(page.locator("#registrationInfo")).to_be_visible()

    # Switch back to Sign in & exercise Forgot Password modal (Email OTP + Admin help tabs)
    page.locator("#switchAuth").click()
    page.locator("#mobile").fill("9175550101")
    page.locator("#enter").click()
    page.locator("#forgotPasswordBtn").click()
    modal = page.locator("dialog.mwAuthModal")
    expect(modal).to_be_visible()
    check_no_overflow(page, width, f"recovery-modal-{color_scheme}")

    modal.locator('input[type="tel"]').fill("0917 555 0101")
    modal.get_by_role("button", name="Send 6-digit verification code").click()
    otp_input = modal.locator("input.mwOtpInput")
    expect(otp_input).to_be_visible()
    expect(otp_input).to_have_attribute("autocomplete", "one-time-code")
    expect(otp_input).to_have_attribute("inputmode", "numeric")
    otp_input.fill("654321")
    pw_inputs = modal.locator('input[type="password"]')
    pw_inputs.nth(0).fill("new strong matiao sunrise pass 2026")
    pw_inputs.nth(1).fill("new strong matiao sunrise pass 2026")
    modal.get_by_role("button", name="Reset password").click()
    expect(modal).to_contain_text("Your password has been updated")

    # Switch to Admin Help tab and verify reference number display
    modal.get_by_role("tab", name="Admin Help").click()
    modal.locator('input[type="tel"]').fill("0917 555 0101")
    modal.get_by_role("button", name="Submit recovery request").click()
    expect(modal).to_contain_text("MWR-20261221-A1B2C3")
    modal.locator(".mwModalClose").click()
    expect(modal).to_have_count(0)

    # Sign in and verify non-blocking email reminder banner + Profile + Security & Login sheet
    page.locator("#mwEditNumber").click()
    page.locator("#mobile").fill("09175550101")
    page.locator("#enter").click()
    page.locator("#pass").fill("new strong matiao sunrise pass 2026")
    page.locator("#enter").click()
    chooser = page.locator("#mwProfiles")
    expect(chooser).to_be_visible()
    if width == 390:
        check_access_layout(page, profile=True)
    chooser.locator("label").last.click()
    expect(chooser.locator(".mwConfirm")).to_have_text("Continue as driver")
    chooser.locator(".mwTop button").click()
    expect(chooser).to_have_count(0)
    page.locator("#enter").click()
    chooser.locator("label").first.click()
    chooser.locator(".mwConfirm").click()
    page.locator("#app:not([hidden])").wait_for()
    expect(page.locator("#emailReminderBanner")).to_be_visible()
    expect(page.locator("#emailReminderBanner")).to_contain_text("Verify your email address")
    check_no_overflow(page, width, f"portal-banner-{color_scheme}")

    # Open Security & Login from the reminder banner
    page.locator("#emailReminderBanner .mwRemPrimary").click()
    sheet = page.locator("#sheet[open]")
    expect(sheet).to_be_visible()
    expect(sheet).to_contain_text("Account & Recovery Email")
    expect(sheet).to_contain_text("Passkeys · Face ID & Fingerprint")
    expect(sheet).to_contain_text("Change Password")
    expect(sheet).to_contain_text("Backup Recovery Code")
    expect(sheet).to_contain_text("Active Sessions")
    expect(sheet.get_by_role("button", name="Sign out of all devices", exact=True)).to_have_count(1)
    expect(sheet).to_contain_text("Routine sign-ins and sign-outs stay quiet")
    expect(sheet).to_contain_text("Recent Login Activity")
    expect(sheet).to_contain_text("Security Notifications & Assistance")

    # Verify email OTP right inside Security & Login
    sheet.locator("input.mwOtpInput").fill("123456")
    sheet.get_by_role("button", name="Confirm & verify email").click()
    expect(sheet).to_contain_text("Email verified")

    # Revoke secondary device session
    sheet.get_by_role("button", name="Sign out", exact=True).click()
    expect(sheet).not_to_contain_text("Android (Chrome)")
    check_no_overflow(page, width, f"security-sheet-{color_scheme}")

    page.locator("#sheet #close").click()
    assert not errors, f"Page errors ({engine} {color_scheme} {width}): {errors}"
    assert not page.evaluate("window.cspViolations"), page.evaluate("window.cspViolations")
    context.close()
    print(f"{engine} {color_scheme} {width}px (passkey={'off' if disable_passkey else 'on'}) Portal Auth UI PASS", flush=True)


def exercise_pending_driver_security_modal(browser, engine, origin):
    """Unapproved driver screen hides #app, so #pendingSecurityBtn must open a visible top-level modal."""
    context = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, service_workers="block")
    errors = []
    page = context.new_page()
    page.on("pageerror", lambda err: errors.append(str(err)))

    def handle_api(route):
        op = route.request.post_data_json.get("op")
        if op == "signin":
            route.fulfill(json={"token": "mwp." + "d" * 32, "role": "driver", "name": "Pending Driver", "emailStatus": "missing"})
        elif op == "get":
            route.fulfill(json={
                "role": "driver", "name": "Pending Driver", "approved": False, "online": False,
                "vehicle": 2, "balance": 0, "currentRate": 10, "history": [], "trip": None,
                "check": {"state": "registered", "revision": 1},
                "emailStatus": "missing", "maskedEmail": "", "maskedMobile": "0917 ••• 7777",
            })
        elif op == "securitySummary":
            route.fulfill(json={
                "role": "driver", "maskedMobile": "0917 ••• 7777",
                "email": {"status": "missing", "maskedEmail": "", "securityNotify": True},
                "passkeys": [], "recoveryCode": {"configured": False},
                "sessions": [{"id": "dddddddddddddddd", "current": True, "method": "password", "deviceLabel": "Android (Chrome)", "trusted": False}],
                "activity": [], "recoveryRequest": None,
            })
        else:
            route.fulfill(json={"alerts": [], "unread": 0})

    context.route(origin + "/api/app", handle_api)
    page.goto(origin + "/driver/")
    page.locator("#mobile").fill("09177777777")
    page.locator("#enter").click()
    page.locator("#pass").fill("driver pending review passphrase 1")
    page.locator("#enter").click()
    page.locator("#pendingSecurityBtn").wait_for()
    page.locator("#pendingSecurityBtn").click()
    sec_modal = page.locator("dialog.mwAuthModal.mwSecModal")
    expect(sec_modal).to_be_visible()
    expect(sec_modal).to_contain_text("Account & Recovery Email")
    expect(sec_modal).to_contain_text("0917 ••• 7777")
    check_no_overflow(page, 390, "pending-driver-security-modal")
    assert not errors, errors
    context.close()
    print(f"{engine} pending-driver Security & Login modal PASS", flush=True)


def exercise_super_admin_recovery_workflow(browser, engine, origin):
    """Verify full Super Admin Account Recovery identity check -> key reauth approval -> token banner."""
    context = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, service_workers="block")
    errors = []
    page = context.new_page()
    page.on("pageerror", lambda err: errors.append(str(err)))
    page.on("dialog", lambda d: d.accept())

    req_item = {
        "id": "f" * 32,
        "referenceNo": "MWR-20261221-998877",
        "owner": "1".zfill(32),
        "accountName": "Dante Morales",
        "role": "driver",
        "mobile": "0921 333 4444",
        "maskedPhone": "0921 ••• 4444",
        "accountDisabled": False,
        "accountVerificationStatus": "Verified driver (approved)",
        "emailVerified": True,
        "maskedEmail": "da•••t@example.test",
        "identityStatus": "unverified",
        "identityMethod": "",
        "identityEvidenceNote": "",
        "status": "pending",
        "userReason": "Lost phone and email password",
        "adminRemarks": "",
        "createdAt": 1797500000000,
        "updatedAt": 1797500000000,
    }
    email_usage = {
        "provider": "Resend (Free tier · $0/mo)",
        "configured": True,
        "sender": "security@matiwheels.com",
        "state": "critical",
        "threshold": 85,
        "byPurpose": [{"kind":"otp_password_reset","total":2125}],
        "utcDay": "2026-12-21",
        "utcMonth": "2026-12",
        "providerLimits": {"daily": 100, "monthly": 3000},
        "hardLimits": {"daily": 85, "monthly": 2500},
        "daily": {"sent": 4, "failed": 0, "quotaBlocked": 0, "limit": 85, "remaining": 81, "percent": 5},
        "monthly": {"sent": 2125, "failed": 1, "quotaBlocked": 0, "limit": 2500, "remaining": 375, "percent": 85},
        "verifiedEmails": 18,
        "pendingEmails": 3,
        "recent": [{"id": "e1", "provider": "resend", "kind": "otp_password_reset", "status": "sent", "provider_id": "re_1234567890", "error_code": None, "created_at": 1797500000000}],
    }

    def api(route):
        body = route.request.post_data_json
        op = body["op"]
        if op == "unlock":
            route.fulfill(json={"token": fixtures.SESSION})
        elif op == "list":
            rep = fixtures.report(fixtures.usage())
            rep["emailUsage"] = email_usage
            rep["recoveryPending"] = 1 if req_item["status"] == "pending" else 0
            route.fulfill(json=rep)
        elif op == "safetyCount":
            route.fulfill(json={"count": 0})
        elif op == "recoveryList":
            route.fulfill(json={"requests": [req_item], "history": [], "emailUsage": email_usage, "generatedAt": 1797500000000})
        elif op == "recoveryVerify":
            req_item["identityStatus"] = body["identityStatus"]
            req_item["identityMethod"] = body["identityMethod"]
            req_item["identityEvidenceNote"] = body["note"]
            route.fulfill(json={"requests": [req_item], "history": [], "emailUsage": email_usage, "generatedAt": 1797500100000})
        elif op == "recoveryApprove":
            assert body["adminKeyConfirm"] == fixtures.UNLOCK
            req_item["status"] = "approved"
            req_item["adminRemarks"] = body["remarks"]
            req_item["tokenExpiresAt"] = 1797501900000
            route.fulfill(json={
                "requests": [req_item], "history": [], "emailUsage": email_usage, "generatedAt": 1797500200000,
                "issuedToken": {"requestId": req_item["id"], "referenceNo": req_item["referenceNo"], "recoveryToken": "MWRT-ABCDEF1234567890ABCDEF1234567890", "expiresAt": 1797501900000},
            })
        else:
            route.fulfill(json={"ok": True})

    context.route(origin + "/admin/placements", api)
    page.goto(origin + "/admin/")
    page.locator("#key").fill(fixtures.UNLOCK)
    page.get_by_role("button", name="Unlock", exact=True).click()
    page.locator("#admin-section").wait_for()
    page.locator("#admin-section").select_option("Account Recovery")

    panel = page.locator(".recEmailPanel")
    expect(panel).to_contain_text("4 / 85 sent")
    expect(panel).to_contain_text("85% of a safety limit reached")
    panel.get_by_text("Sent this month by purpose (UTC)", exact=True).click()
    expect(panel.locator("[data-disclosure=rec-purpose] tr").filter(has_text="otp password reset")).to_contain_text("2125")
    expect(page.locator(".recCard")).to_contain_text("MWR-20261221-998877")

    # Approve button must start disabled before identity verification
    page.get_by_text("2. Approve & issue one-time recovery token").click()
    expect(page.get_by_role("button", name="Approve & revoke sessions")).to_be_disabled()

    # Step 1: Verify identity
    page.get_by_text("1. Record identity verification").click()
    verify_form = page.locator('[data-disclosure^="rec-verify-"]')
    verify_form.locator('input[type="text"]').fill("LTO license video match")
    verify_form.locator("textarea").fill("Verified identity with LTO license and driver selfie.")
    verify_form.get_by_role("button", name="Save identity check").click()
    expect(page.locator(".recCard")).to_contain_text("Identity: verified")

    # Step 2: Approve with Super Admin key reauth -> shows one-time token banner
    approve_form = page.locator('[data-disclosure^="rec-approve-"]')
    if approve_form.get_attribute("open") is None:
        approve_form.locator("summary").click()
    expect(approve_form.get_by_role("button", name="Approve & revoke sessions")).to_be_enabled()
    approve_form.locator('input[type="text"]').fill("Approved after verified video call")
    approve_form.locator('input[type="password"]').fill(fixtures.UNLOCK)
    approve_form.get_by_role("button", name="Approve & revoke sessions").click()

    expect(page.locator(".recTokenBanner")).to_be_visible()
    expect(page.locator(".recTokenCode")).to_have_text("MWRT-ABCDEF1234567890ABCDEF1234567890")
    check_no_overflow(page, 390, "admin-account-recovery-approved")
    assert not errors, errors
    context.close()
    print(f"{engine} Super Admin Account Recovery workflow PASS", flush=True)


def exercise_owner_dashboard(browser, engine, origin):
    page = browser.new_page(viewport={'width': 375, 'height': 812})
    page.set_default_timeout(6000)
    page.route('**/*', lambda r: r.continue_() if r.request.url.startswith(origin + '/') else r.abort())
    page.goto(origin + '/?signup=1')
    expect(page.locator('#accountRole')).to_be_visible()
    page.get_by_role('link', name='Register as a rental owner').click()
    expect(page.locator('#enter')).to_have_text('Create rental owner account')
    expect(page.locator('#accountRole')).to_be_hidden()
    check_no_overflow(page, 375, 'owner signup')
    page.locator('#switchAuth').click()
    expect(page.locator('#accountTitle')).to_have_text('Rental owner sign in')
    page.locator('#switchAuth').click()
    expect(page.locator('#accountRole')).to_be_hidden()
    page.evaluate("""() => {
        const booking={id:'a',model:'Vios',rate:1500,partner:'Alex',area:'Mati',state:'pending',hosting:1,start:'2099-01-02',end:'2099-01-03'};
        const fixture={today:'2099-01-01',host:{state:'approved',name:'Mati Cars',kind:'company',area:'Mati',description:'Local'},
          cars:[{...booking,mine:1,gearbox:'Automatic',seats:5,published:1,windows:[['2099-01-01','2099-01-10']],busy:[['2099-01-06','2099-01-07']]}],
          bookings:[booking,{...booking,hosting:0,partner:'Personal rental',id:'b'},
          {...booking,id:'c',start:'2099-01-06',end:'2099-01-07',state:'confirmed'}, {...booking,id:'d',state:'declined'}]};
        fleetAPI=async()=>structuredClone(fixture);
        show('login',false);show('app',true);
        openRentals('owner');
    }""")
    panel = page.locator('#sheet')
    expect(panel.get_by_text('+ Add car',exact=True)).to_be_visible()
    def go(label):
        panel.get_by_role('button',name=label,exact=True).click()
    go('Requests')
    expect(panel.get_by_text('Confirm reservation',exact=True)).to_have_count(1)
    expect(panel).not_to_contain_text('Personal rental')
    go('Confirmed')
    expect(panel).to_contain_text('Hosting · confirmed')
    go('History')
    expect(panel).to_contain_text('Hosting · declined')
    go('Availability')
    expect(panel).to_contain_text('· Available')
    panel.get_by_label('Availability calendar').fill('2099-01-07')
    expect(panel).to_contain_text('· Reserved')
    go('Fleet listings')
    go('+ Add car')
    car=panel.locator('.vehicleForm')
    features=car.get_by_label('Selected and custom features')
    features.fill('Roof rack')
    go('Bluetooth')
    go('Sunroof')
    go('Bluetooth')
    expect(features).to_have_value('Roof rack, Sunroof')
    expect(car.locator('.listingPreview')).to_contain_text('Sunroof')
    expect(car.locator('.listingPreview')).not_to_contain_text('Bluetooth')
    features.fill('A'*179)
    go('Bluetooth')
    expect(features).to_have_value('A'*179)
    expect(car.locator('.featureHint')).to_contain_text('180 characters')
    features.fill('Bluetooth, roof rack')
    car.get_by_label('Vehicle description').fill('Comfortable seating for five.')
    expect(car.locator('.listingPreview')).to_contain_text('Comfortable seating for five.')
    for w,h in [(320,568),(390,430),(430,932),(844,390),(1280,800)]:
        page.set_viewport_size(dict(width=w,height=h))
        assert panel.evaluate('el=>el.scrollWidth<=el.clientWidth+1')
    page.set_viewport_size(dict(width=390,height=844))
    go('← Back')
    go('Business profile')
    expect(panel.get_by_text('Edit public profile')).to_be_visible()
    go('Edit public profile')
    expect(panel.get_by_label('Public company name')).to_have_value('Mati Cars')
    go('Back')
    page.evaluate("""() => {
        window.applications=[];
        fleetAPI=async(op,payload)=>{
          if(payload.action==='apply') applications.push(payload);
          return {today:'2099-01-01',cars:[],bookings:[],host:applications.length?{...applications[0],state:'pending'}:null};
        };
    }""")
    go('My fleet')
    go('Apply as an owner')
    form=panel.locator('.ownerApplication')
    expect(form.get_by_role('radio',name='Company')).to_be_checked()
    form.get_by_role('radio',name='Individual').check()
    form.get_by_label('Public display name').fill('Mati Test')
    form.get_by_label('Service area').fill('Dahican')
    go('SUVs')
    go('SUVs')
    go('With driver')
    expect(form.locator('textarea')).to_have_value('SUVs, With driver')
    form.locator('textarea').fill('Local cars\nDaily pickup')
    expect(form).to_contain_text('23 / 200 characters')
    consent=form.get_by_role('checkbox')
    for width,height in [(320,568),(390,844),(430,932),(844,390)]:
        page.set_viewport_size(dict(width=width,height=height))
        consent.scroll_into_view_if_needed()
        box=consent.bounding_box()
        assert abs(box['height']-box['width'])<2 and box['width']>=20, box
        assert panel.evaluate('el=>el.scrollWidth<=el.clientWidth+1')
        panel.evaluate('el=>el.scrollTop=el.scrollHeight')
        for title in ('Review profile','Back'):
            target=form.get_by_role('button',name=title,exact=True)
            target.click(trial=True)
            bounds=target.bounding_box()
            assert bounds['y']+bounds['height']<=height-5, bounds
    page.set_viewport_size(dict(width=390,height=844))
    go('Review profile')
    assert page.evaluate('applications.length')==0
    expect(consent).to_be_visible()
    consent.check()
    go('Review profile')
    expect(form.locator('section')).to_contain_text('Local cars Daily pickup')
    assert page.evaluate('applications.length')==0
    go('Edit')
    expect(form.get_by_label('Public display name')).to_have_value('Mati Test')
    expect(consent).to_be_checked()
    go('Review profile')
    for width,height in [(320,568),(390,844),(430,932),(844,390)]:
        page.set_viewport_size(dict(width=width,height=height))
        assert panel.evaluate('el=>el.scrollWidth<=el.clientWidth+1')
        for title in ('Submit for review','Edit'):
            form.get_by_role('button',name=title,exact=True).click(trial=True)
    go('Submit for review')
    expect(panel).to_contain_text('Application received')
    assert page.evaluate('applications')==[dict(action='apply',kind='individual',name='Mati Test',area='Dahican',description='Local cars Daily pickup',publicConsent=True,revision=0)]
    page.evaluate("applications[0].state='approved'; fleetAPI=async()=>({today:'2099-01-01',cars:[],bookings:[],host:applications[0]})")
    go('Check status')
    expect(panel.get_by_role('button',name='Availability',exact=True)).to_have_count(0)
    go('+ Add your first car')
    expect(panel.locator('.vehicleForm')).to_be_visible()
    page.close()
    print(engine, 'rental owner screens passed', flush=True)


def main():
    off_srv, off_origin = serve_dir(OFFICIAL)
    pg_srv, pg_origin = serve_dir(PAGES)
    try:
        with sync_playwright() as pw:
            for engine in sys.argv[1:] or ["chromium", "webkit"]:
                binary = os.environ.get("MW_CHROME" if engine == "chromium" else "MW_WEBKIT")
                browser = getattr(pw, engine).launch(**({"executable_path": binary} if binary else {}))
                try:
                    exercise_owner_dashboard(browser, engine, off_origin)
                    exercise_portal_auth_and_security(browser, engine, off_origin, "light", 390, disable_passkey=False)
                    exercise_portal_auth_and_security(browser, engine, off_origin, "dark", 390, disable_passkey=True)
                    exercise_portal_auth_and_security(browser, engine, off_origin, "dark", 1280, disable_passkey=False)
                    exercise_pending_driver_security_modal(browser, engine, off_origin)
                    exercise_super_admin_recovery_workflow(browser, engine, pg_origin)
                finally:
                    browser.close()
    finally:
        off_srv.shutdown()
        pg_srv.shutdown()


if __name__ == "__main__":
    main()
