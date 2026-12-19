package ph.matiwheels;

import android.app.AlertDialog;
import android.webkit.CookieManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;

/** Interactive Access login for the private origin. Never follow redirects on native API calls. */
final class PilotAccess {
    static final String ORIGIN = "https://private-pilot.invalid";
    static final String TEAM = ""; // substituted in private builds only
    static final String API = ORIGIN + "/api/pilot";
    private static final String LANDING = ORIGIN + "/Leaflet-LICENSE.txt";
    private final Main activity;
    private AlertDialog prompt;
    private boolean renewed;
    private static volatile boolean expired;

    PilotAccess(Main owner) { activity = owner; }

    static boolean allowed(String address, String team) {
        try {
            URI u = URI.create(address);
            return "https".equals(u.getScheme()) && u.getUserInfo() == null &&
                (ORIGIN.equals("https://" + u.getRawAuthority()) ||
                 (!team.isEmpty() && team.equals(u.getRawAuthority())));
        } catch (RuntimeException e) { return false; }
    }

    // Only the app's own Access session may accompany a same-origin API call.
    static String sessionFor(String address, String cookies) {
        if ((!API.equals(address) && !(API + "/photo").equals(address)) || cookies == null)
            return null;
        for (String part : cookies.split(";")) {
            String value = part.trim();
            if (value.matches("CF_Authorization=[A-Za-z0-9._~-]+")) return value;
        }
        return null;
    }

    private static String session(String address) {
        return sessionFor(address, CookieManager.getInstance().getCookie(address));
    }

    static HttpURLConnection open(String address, PilotAccess ui) throws IOException {
        HttpURLConnection c = (HttpURLConnection)new URL(address).openConnection();
        c.setInstanceFollowRedirects(false);
        if (!API.equals(Main.END)) return c;
        if (!API.equals(address) && !(API + "/photo").equals(address))
            throw new IOException("Invalid pilot endpoint.");
        String cookie = session(address);
        if (expired || cookie == null) {
            expire(ui);
            throw new IOException("Verify your pilot access, then try again.");
        }
        c.setRequestProperty("Cookie", cookie);
        return c;
    }

    static int status(HttpURLConnection c, PilotAccess ui) throws IOException {
        int code = c.getResponseCode();
        if (API.equals(Main.END) && ((code >= 300 && code < 400) ||
            ((code == 401 || code == 403 || code == 200) &&
             !String.valueOf(c.getContentType()).startsWith("application/json")))) {
            expire(ui);
            throw new IOException("Access expired. Verify access and refresh before retrying.");
        }
        return code;
    }

    // WebView supplies only a ride id and a resource. The session stays native.
    android.webkit.WebResourceResponse navigation(android.net.Uri uri, String session, String role) {
        HttpURLConnection c = null;
        try {
            String ride = uri.getQueryParameter("id"), resource = uri.getQueryParameter("resource");
            if (ride == null || ride.length()>64 || resource == null || resource.length()>1800 ||
                session == null || session.length()!=64) throw new IOException();
            org.json.JSONObject body = new org.json.JSONObject().put("op","navigationMap")
                .put("role",role).put("id",ride).put("resource",resource);
            c = open(Main.END,this);
            c.setConnectTimeout(9000); c.setReadTimeout(10000);
            c.setRequestMethod("POST"); c.setDoOutput(true);
            c.setRequestProperty("Content-Type","application/json");
            c.setRequestProperty("Authorization","Bearer "+session);
            try (java.io.OutputStream out=c.getOutputStream()) { out.write(body.toString().getBytes("UTF-8")); }
            String kind=c.getHeaderField("X-MW-Map-Resource");
            if (c.getResponseCode()!=200 || !java.util.Arrays.asList("map","flow","asset").contains(kind))
                throw new IOException();
            java.util.Map<String,String> headers=new java.util.HashMap<>();
            headers.put("Cache-Control","no-store"); headers.put("X-MW-Map-Resource",kind);
            try (java.io.InputStream in=c.getInputStream(); java.io.ByteArrayOutputStream bytes=new java.io.ByteArrayOutputStream()) {
                byte[] block=new byte[8192]; int n;
                while ((n=in.read(block))!=-1) {
                    if (bytes.size()+n>4000000) throw new IOException();
                    bytes.write(block,0,n);
                }
                return new android.webkit.WebResourceResponse(c.getContentType().split(";")[0],null,
                    200,"OK",headers,new java.io.ByteArrayInputStream(bytes.toByteArray()));
            }
        } catch (Exception unavailable) {
            return new android.webkit.WebResourceResponse("text/plain","UTF-8",503,"Unavailable",
                java.util.Collections.emptyMap(),new java.io.ByteArrayInputStream(new byte[0]));
        } finally { if (c!=null) c.disconnect(); }
    }

    private static void expire(PilotAccess ui) {
        expired = true;
        if (ui != null) ui.activity.runOnUiThread(() -> ui.showIfNeeded());
    }

    void showIfNeeded() {
        if (!API.equals(Main.END) || !activity.active || activity.isFinishing() ||
            activity.isDestroyed() || prompt != null || (!expired && session(API) != null)) return;
        renewed = false;
        final WebView login = new WebView(activity);
        WebSettings settings = login.getSettings();
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        settings.setDomStorageEnabled(true);
        settings.setJavaScriptEnabled(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(login, false);
        // No JavaScript bridge, native bearer, passwords, or automatic POST retries.
        login.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                return !allowed(req.getUrl().toString(), TEAM);
            }
            @Override public void onPageFinished(WebView view, String url) {
                if (prompt == null || !LANDING.equals(url) || session(API) == null) return;
                expired = false;
                renewed = true;
                close();
            }
        });
        prompt = new AlertDialog.Builder(activity)
            .setTitle("MatiWheels · Private pilot")
            .setView(login)
            .setNegativeButton("Cancel", null)
            .setPositiveButton("Reload", null).create();
        prompt.setOnDismissListener(dialog -> {
            prompt = null;
            login.stopLoading();
            login.setWebViewClient(null);
            login.destroy();
            if (renewed && !activity.isDestroyed()) activity.toast("Access verified. Continue in MatiWheels.");
        });
        prompt.show();
        prompt.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> login.loadUrl(LANDING));
        login.loadUrl(LANDING);
    }

    void clear() {
        if (!API.equals(Main.END)) return;
        expired = true;
        CookieManager.getInstance().removeAllCookies(null);
    }

    void close() { if (prompt != null) prompt.dismiss(); }
}
