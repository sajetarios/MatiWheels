package ph.matiwheels;

import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.URL;

/** Tester builds use MatiWheels bearer authentication only. */
final class PilotAccess {
    PilotAccess(Main owner) {}
    void showIfNeeded() {}
    void clear() {}
    void close() {}

    static HttpURLConnection open(String address, PilotAccess ui) throws IOException {
        if (!Main.END.equals(address) && !(Main.END + "/photo").equals(address))
            throw new IOException("Invalid pilot endpoint.");
        HttpURLConnection c = (HttpURLConnection)new URL(address).openConnection();
        c.setInstanceFollowRedirects(false);
        return c;
    }

    static int status(HttpURLConnection c, PilotAccess ui) throws IOException {
        int code = c.getResponseCode();
        String mime = c.getContentType();
        if ((code >= 300 && code < 400) || mime == null ||
            !"application/json".equalsIgnoreCase(mime.split(";", 2)[0].trim()))
            throw new IOException("Pilot unavailable. Refresh before trying again.");
        return code;
    }
}
