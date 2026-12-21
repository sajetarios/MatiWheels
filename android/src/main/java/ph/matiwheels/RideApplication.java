package ph.matiwheels;
import android.app.*;
import android.widget.LinearLayout;
import org.json.JSONObject;
public final class RideApplication extends Application implements Modes.Alerts {
 // Before providers or background services can open the WebView cookie jar.
 // Keep this suffix stable across all official releases and session renewals.
 @Override protected void attachBaseContext(android.content.Context base) {
  super.attachBaseContext(base);
  if (!BuildConfig.DEBUG && android.os.Build.VERSION.SDK_INT >= 28)
   android.webkit.WebView.setDataDirectorySuffix("mw_official");
 }
 public void onCreate(){super.onCreate();Modes.alerts=this;}
 public void mount(Activity a,LinearLayout root,String key,String role,JSONObject state){RidePush.mount(a,root,key,role,state);}
 public void forget(Activity a){RidePush.forget(a);}
 public void register(Activity a,String key,String role){RidePush.register(a,key,role);}
}
