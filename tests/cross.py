"""Disposable emulator only. Build in temporary directories and pair with WebKit."""
# Function-form wait predicates are compatible with the production CSP.

import os, shutil, tempfile, secrets, subprocess
from pathlib import Path
from playwright.sync_api import sync_playwright


def adb(*args):
    return subprocess.check_output(["adb", *args], text=True, timeout=240)


assert adb("shell", "getprop", "ro.kernel.qemu").strip() == "1"
assert adb("shell", "getprop", "sys.boot_completed").strip() == "1"
adb("reverse", "tcp:8765", "tcp:8765")
adb("shell", "input", "keyevent", "82")
adb("shell", "input", "keyevent", "KEYCODE_WAKEUP")
mobile = "09000" + str(secrets.randbelow(1000000)).zfill(6)
secret = secrets.token_hex(16)
url = "http://127.0.0.1:8765"
suffix = secrets.token_hex(3)
name = "Cross" + suffix


def package(role):
    return "ph.matiwheels.test" + suffix + "." + role


with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp)
    for f in ["build.sh", "LiveService.java", "PilotAccess.java", "RideActions.java", "Main.java"]:
        shutil.copy(f, root)
    for f in ["assets", "driver", "res"]:
        shutil.copytree(f, root / f)
    shutil.copytree("out/pages/mati", root / "assets/mati")
    build = root / "build.sh"
    build.write_text(
        build.read_text()
        .replace("ph.matiwheels.pilot.", package(""))
        .replace(
            'android:usesCleartextTraffic="false"',
            'android:networkSecurityConfig="@xml/test_transport"',
        )
    )
    (root / "res/xml").mkdir(exist_ok=True)
    (root / "res/xml/test_transport.xml").write_text(
        '<network-security-config><base-config cleartextTrafficPermitted="false"/><domain-config cleartextTrafficPermitted="true"><domain>127.0.0.1</domain></domain-config></network-security-config>'
    )
    for path in [root / "Main.java", root / "driver/Main.java"]:
        src = path.read_text()
        start = src.index("static final String END=")
        src = (
            src[:start]
            + 'static final String END="'
            + url
            + '/api/pilot"'
            + src[src.index(";", start) :]
        )
        hook = """
  // Check the actual launcher layout in each emulator package before signing in.
  if(root.getChildCount()!=5 ||
     !"MatiWheels".contentEquals(((TextView)root.getChildAt(0)).getText()) ||
     ((TextView)root.getChildAt(0)).getCompoundDrawables()[0]==null ||
     !"Ride or drive\\nin Mati City.".contentEquals(((TextView)root.getChildAt(1)).getText()) ||
     !"MatiWheels vehicle illustration".contentEquals(root.getChildAt(2).getContentDescription()) ||
     !"Slide to get started".contentEquals(root.getChildAt(3).getContentDescription()) ||
     !"Already have an account? Sign in".contentEquals(((TextView)root.getChildAt(4)).getText()))
    throw new AssertionError("Unexpected native welcome screen");
  if(!root.getChildAt(4).performClick()||!started)throw new AssertionError("Sign in unavailable");
  h.postDelayed(()->authenticate(RideActions.fields("role",driver?"driver":"passenger","op","signin","phone","MOBILE","password","PASSCODE"),new TextView(this)),500);
  h.postDelayed(new Runnable(){public void run(){
   h.postDelayed(this,1800);
   if(t==null||busy||!active)return;
   int s=t.optInt("s");
   if(s==2){
    JSONArray messages=t.optJSONArray("messages");
    if(messages==null||messages.length()==0)return;
    if(messages.length()==1){
     if(rides.unreadCount()==1&&"WebKit pickup".equals(messages.optJSONObject(0).optString("text"))){
      rides.change("message",RideActions.fields("id",t.optString("id"),"text","Android confirmed"),()->{});
     }
     return;
    }
    if(driver&&messages.length()<3)return;
   }
   if(t.has("live"))android.util.Log.i("MWPair","fix received DISPLAY");
   if(s==0&&t.optJSONArray("history").length()>(driver?1:0)){android.util.Log.i("MWPair","closed");return;}
   if(driver){
    if(s==0&&!t.optBoolean("online"))send("online",key);
    if(s==1)send("accept",key);
    if(s>=2&&s<=4)send("advance",key);
    if(s==5&&t.has("offered"))send("confirmPayment",key);
   }else{
    if(s==0)fleet("preview",RideActions.fields("a",0,"b",1,"n",1,"v",0),(data,img)->{
     if(data==null)return;
     JSONArray choices=data.optJSONArray("choices");
     for(int i=0;i<choices.length();i++){
      JSONObject car=choices.optJSONObject(i);
      if("DISPLAY".equals(car.optString("driver")))send("request",key,car.optString("ref"),0);
     }
    });
    if(s==5&&!t.has("offered"))send("offerPayment",key);
   }
  }},3000);
""".replace("MOBILE", mobile).replace("PASSCODE", secret).replace("DISPLAY", name)
        point = "  drawPage();\n }\n protected void onResume()"
        assert point in src
        path.write_text(
            src.replace(
                point, "  drawPage();\n" + hook + "\n }\n protected void onResume()"
            )
        )
    subprocess.run(
        ["bash", str(build)],
        check=True,
        stdout=subprocess.DEVNULL,
        env={
            k: v for k, v in os.environ.items() if k not in ("KEY", "MW_SIGN_PASSWORD")
        },
    )
    for role in ["Passenger", "Driver"]:
        print(
            adb(
                "install",
                "--no-incremental",
                str(root / "out" / ("MatiWheels-" + role + "-v0.14.apk")),
            )
        )

with sync_playwright() as pw:
    browser = pw.webkit.launch()
    ctx = browser.new_context(
        is_mobile=True,
        has_touch=True,
        viewport={"width": 390, "height": 844},
        geolocation={"latitude": 6.95, "longitude": 126.21, "accuracy": 15},
        permissions=["geolocation"],
    )
    ctx.route("https://tile.openstreetmap.org/**", lambda r: r.abort())
    ctx.route("https://tiles.openfreemap.org/**", lambda r: r.abort())

    def api(key, op, **q):
        resp = ctx.request.post(
            url + "/admin/placements",
            headers={"Authorization": "Bearer " + key},
            data=dict(op=op, **q),
        )
        assert resp.ok, (resp.status, op)
        return resp.json()

    def go(pg):
        pg.wait_for_function("""() => {
            const action = document.querySelector('#go')
            if (busy || action.disabled || action.hidden) return false
            action.click()
            return true
        }""")

    def chat(pg):
        pg.click("#dock [aria-label=Messages]")
        pg.fill("#sheet input", "WebKit pickup")
        pg.click("#sheet .primary")
        pg.get_by_text("Android confirmed", exact=False).wait_for()
        pg.click("#close")
        print("PASS WebKit to Android unread count and native reply", flush=True)

    def launch(role):
        print("Starting Android", role, flush=True)
        adb("shell", "am", "start", "-n", package(role) + "/ph.matiwheels.Main")

    def register(role):
        pg = ctx.new_page()
        pg.set_default_timeout(140000)
        pg.on("dialog", lambda d: d.accept())
        pg.goto(url + "/" + role + "/")
        if role == "driver":
            # The ride exchange needs an existing simulator driver. Public
            # registration is covered by central.py and cannot submit mock IDs.
            fixture = ctx.request.post(
                url + "/api/pilot",
                data=dict(op="signup", role="driver", phone=mobile,
                          name=name, password=secret, v=0),
            )
            assert fixture.ok, fixture.status
            pg.click("#existing")
            pg.fill("#mobile", mobile)
            pg.fill("#pass", secret)
            pg.click("#enter")
            return pg
        pg.locator("#begin").press("End")
        pg.locator("#display").wait_for(state="visible")
        for field, value in [
            ("mobile", mobile),
            ("display", name),
            ("pass", secret),
            ("repeat", secret),
        ]:
            pg.fill("#" + field, value)
        pg.click("#enter")
        return pg

    try:
        d = register("driver")
        d.get_by_text("Fill with sample data").click()
        for _ in range(4):
            d.click("#pending .next")
        d.check("#pending .agree input[type=checkbox]")
        d.click("#pending .next")
        d.wait_for_function("() => t.check.state==='pending'")
        key = api(os.environ["MW_ADMIN_KEY"], "unlock")["token"]
        driver = next(x for x in api(key, "list")["drivers"] if x["name"] == name)
        report = api(
            key, "verify", id=driver["id"], revision=driver["check"]["revision"]
        )
        total = report["totals"][0]
        d.evaluate("call('get')")
        d.wait_for_selector("#app")
        p = register("passenger")
        p.wait_for_selector("#app")
        d.bring_to_front()
        go(d)
        d.wait_for_function("() => t.online")
        launch("passenger")
        d.wait_for_function("() => t.trip?.s===1")
        go(d)
        d.wait_for_function("() => t.trip?.s===2")
        chat(d)
        d.bring_to_front()
        ctx.set_geolocation({"latitude": 6.9501, "longitude": 126.21, "accuracy": 15})
        d.click("#startGps")
        d.wait_for_function("() => sharing?.started")
        ctx.set_geolocation({"latitude": 6.9502, "longitude": 126.21, "accuracy": 15})
        d.wait_for_function("() => !!sharing?.sent")
        for _ in range(45):
            if "fix received " + name in adb("logcat", "-d", "-s", "MWPair:I"):
                break
            d.wait_for_timeout(800)
        else:
            raise AssertionError("Android did not see WebKit GPS")
        for stage in [3, 4, 5]:
            go(d)
            d.wait_for_function("() => t.trip?.s===" + str(stage))
        d.wait_for_function("() => !!t.trip.offered")
        go(d)
        d.wait_for_function("() => !t.trip")
        assert api(key, "list")["totals"][0] == total + 1
        print("PASS Android passenger to WebKit driver, GPS and settlement", flush=True)
        adb("shell", "am", "force-stop", package("passenger"))
        go(d)
        d.wait_for_function("() => !t.online")
        d.close()
        p.bring_to_front()
        p.evaluate("suggestions()")
        launch("driver")
        p.wait_for_function('() => homeList.some(c=>c.driver==="' + name + '")')
        p.evaluate('openChoice(0,homeList.find(c=>c.driver==="' + name + '").ref)')
        p.wait_for_function('() => confirmedCar?.driver==="' + name + '"')
        p.click("#rdBook")
        p.wait_for_function("() => t.trip?.s===2")
        chat(p)
        p.click("#dock [aria-label=Messages]")
        p.fill("#sheet input", "Continue ride")
        p.click("#sheet .primary")
        p.get_by_text("Continue ride", exact=False).wait_for()
        p.click("#close")
        p.wait_for_function("() => t.trip?.s===5")
        go(p)
        p.wait_for_function("() => !t.trip")
        report = api(key, "list")
        assert report["totals"][0] == total + 2
        assert (
            sum(
                w["reason"] == "Ride commission" and w["driver"] == driver["id"]
                for w in report["wallet"]
            )
            == 2
        )
        print("PASS WebKit passenger to Android driver and settlement", flush=True)
        api(key, "lock")
    except Exception:
        for pg in ctx.pages:
            print(pg.url, pg.evaluate("({stage:window.document.querySelector('#go')?.textContent, live:document.querySelector('#liveStatus')?.textContent})"))
        raise
    finally:
        browser.close()
        for role in ["driver", "passenger"]:
            adb("uninstall", package(role))
