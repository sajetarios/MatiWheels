package ph.matiwheels;
import android.app.*;
import android.widget.LinearLayout;
import org.json.JSONObject;
public final class RideApplication extends Application implements Modes.Alerts {
 public void onCreate(){super.onCreate();Modes.alerts=this;}
 public void mount(Activity a,LinearLayout root,String key,String role,JSONObject state){RidePush.mount(a,root,key,role,state);}
 public void forget(Activity a){RidePush.forget(a);}
 public void register(Activity a,String key,String role){RidePush.register(a,key,role);}
}
