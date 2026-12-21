package ph.matiwheels;

import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.location.Location;
import android.net.Uri;
import android.os.*;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import androidx.webkit.*;
import com.google.firebase.messaging.FirebaseMessaging;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

public final class HybridActivity extends Activity {
 private static final String ORIGIN=BuildConfig.PILOT_API.substring(0,BuildConfig.PILOT_API.indexOf("/api/"));
 private static final String FINE="android.permission.ACCESS_FINE_LOCATION",COARSE="android.permission.ACCESS_COARSE_LOCATION",NOTIFY="android.permission.POST_NOTIFICATIONS";
 private WebView page;
 private NativeUpdate updater;
 private AndroidBiometric biometric;
 boolean updateForeground(){
  return visible&&!isFinishing()&&!isDestroyed()&&hasWindowFocus()&&trusted()
   &&picker==null&&permissionResult==null&&(biometric==null||!biometric.active())&&pendingRide.isEmpty()&&LiveService.ride.isEmpty();
 }
 void whenIdle(Runnable action){
  if(!updateForeground())return;
  int epoch=generation;
  page.evaluateJavascript("window.mwAndroid?.canUpdate?.() === true",value->{
   if(epoch==generation&&"true".equals(value)&&updateForeground())action.run();
  });
 }
 private ValueCallback<Uri[]> picker;
 private Runnable permissionResult,afterResume;
 private volatile String account="";
 private String pendingRide="";
 private volatile int generation;
 private boolean visible,openInbox;
 private boolean granted(String p){return checkSelfPermission(p)==PackageManager.PERMISSION_GRANTED;}
 private boolean alertsAllowed(){return (Build.VERSION.SDK_INT<33||granted(NOTIFY))&&getSystemService(NotificationManager.class).areNotificationsEnabled();}
 private boolean portal(Uri u){
  if(u==null||!"https".equals(u.getScheme())||!Uri.parse(ORIGIN).getEncodedAuthority().equals(u.getEncodedAuthority()))return false;
  String path=u.getEncodedPath();
  return "/".equals(path)||"/passenger/".equals(path)||"/driver/".equals(path)||"/join/".equals(path)||"/test-access".equals(path)&&BuildConfig.DEBUG;
 }
 private boolean trusted(){return page!=null&&page.getUrl()!=null&&portal(Uri.parse(page.getUrl()));}
 private void permissions(String[] names,Runnable callback){
  if(permissionResult!=null||!visible){callback.run();return;}
  permissionResult=callback;
  requestPermissions(names,73);
 }
 public void onRequestPermissionsResult(int code,String[] names,int[] results){
  super.onRequestPermissionsResult(code,names,results);
  if(code==73&&permissionResult!=null){
   Runnable next=permissionResult;permissionResult=null;
   if(visible)next.run();else afterResume=next;
  }
 }
 public void onCreate(Bundle state){
  super.onCreate(state);
  updater=new NativeUpdate(this);
  biometric=new AndroidBiometric(this,ORIGIN);
  openInbox="ph.matiwheels.OPEN_ALERT".equals(getIntent().getAction());
  page=new WebView(this);
  // API 26/27 have no separate data directory. Rely on HTTPS origin isolation
  // for cookies/storage and discard obsolete HTTP resources on native upgrade.
  if(!BuildConfig.DEBUG){
   SharedPreferences web=getSharedPreferences("mw-official-web",MODE_PRIVATE);
   if(web.getInt("code",0)!=BuildConfig.VERSION_CODE){
    page.clearCache(true);
    web.edit().putInt("code",BuildConfig.VERSION_CODE).apply();
   }
  }
  FrameLayout root=new FrameLayout(this);
  root.setOnApplyWindowInsetsListener((v,i)->{
   v.setPadding(i.getSystemWindowInsetLeft(),i.getSystemWindowInsetTop(),i.getSystemWindowInsetRight(),i.getSystemWindowInsetBottom());return i;
  });
  root.addView(page);setContentView(root);
  WebSettings settings=page.getSettings();
  settings.setUserAgentString(settings.getUserAgentString()+" MatiWheels/"+BuildConfig.VERSION_CODE);
  settings.setJavaScriptEnabled(true);settings.setDomStorageEnabled(true);
  settings.setAllowFileAccess(false);settings.setAllowContentAccess(false);
  settings.setGeolocationEnabled(true);settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
  CookieManager.getInstance().setAcceptThirdPartyCookies(page,false);
  if(WebViewFeature.isFeatureSupported(WebViewFeature.WEB_AUTHENTICATION)){
   try{WebSettingsCompat.setWebAuthenticationSupport(settings,WebSettingsCompat.WEB_AUTHENTICATION_SUPPORT_FOR_APP);}catch(RuntimeException ignored){}
  }
  if(!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)){
   new AlertDialog.Builder(this).setMessage("Update Android System WebView or Chrome to open MatiWheels.").setCancelable(false).setPositiveButton("Close",(d,w)->finish()).show();return;
  }
  WebViewCompat.addWebMessageListener(page,"MatiAndroid",Collections.singleton(ORIGIN),
   (view,msg,source,main,reply)->{
    if(!main||!trusted()||msg.getType()!=WebMessageCompat.TYPE_STRING)return;
    try{
     String raw=msg.getData();
     if(raw==null||raw.length()>4096)return;
     handle(new JSONObject(raw),reply);
    }catch(Exception ignored){}
   });
  page.setWebViewClient(new WebViewClient(){
   public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest r){
    Uri u=r.getUrl();
    if(!r.isForMainFrame())return true;
    if(portal(u))return false;
    if(r.hasGesture()&&("tel".equals(u.getScheme())||"sms".equals(u.getScheme())||"https".equals(u.getScheme()))){
     try{startActivity(new Intent("tel".equals(u.getScheme())?Intent.ACTION_DIAL:Intent.ACTION_VIEW,u));}catch(ActivityNotFoundException ignored){}
    }
    return true;
   }
   public void onPageStarted(WebView v,String url,Bitmap icon){
    generation++;
    if(!portal(Uri.parse(url)))v.stopLoading();
   }
   public void onPageFinished(WebView v,String url){CookieManager.getInstance().flush();}
   public void onReceivedError(WebView v,WebResourceRequest req,WebResourceError err){
    if(req.isForMainFrame()&&!isFinishing()&&!isDestroyed())
     new AlertDialog.Builder(HybridActivity.this).setMessage("MatiWheels could not connect. Check your internet connection.")
      .setPositiveButton("Retry",(d,w)->v.loadUrl(ORIGIN+"/")).setNegativeButton("Close",(d,w)->finish()).show();
   }
  });
  page.setWebChromeClient(new WebChromeClient(){
   public void onGeolocationPermissionsShowPrompt(String origin,GeolocationPermissions.Callback callback){
    int requestPage=generation;
    Runnable answer=()->callback.invoke(origin,requestPage==generation&&visible&&trusted()&&(ORIGIN.equals(origin)||(ORIGIN+"/").equals(origin))&&(granted(FINE)||granted(COARSE)),false);
    if(!trusted()||!(ORIGIN.equals(origin)||(ORIGIN+"/").equals(origin))||granted(COARSE))answer.run();
    else permissions(new String[]{COARSE,FINE},answer);
   }
   public boolean onShowFileChooser(WebView v,ValueCallback<Uri[]> next,FileChooserParams params){
    if(!trusted()||picker!=null)return false;
    picker=next;
    try{startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("image/*"),75);}
    catch(Exception e){picker=null;next.onReceiveValue(null);}
    return true;
   }
  });
  page.loadUrl(ORIGIN+"/");
 }
 protected void onActivityResult(int code,int result,Intent data){
  super.onActivityResult(code,result,data);
  if(code==75&&picker!=null){
   Uri uri=result==RESULT_OK&&data!=null?data.getData():null;
   picker.onReceiveValue(trusted()&&uri!=null&&"content".equals(uri.getScheme())?new Uri[]{uri}:null);picker=null;
  }
 }
 private void answer(JavaScriptReplyProxy port,int seq,String error,JSONObject result){
  answer(port,seq,error,"",result);
 }
 private void answer(JavaScriptReplyProxy port,int seq,String error,String code,JSONObject result){
  try{
   JSONObject out=new JSONObject().put("seq",seq).put("error",error).put("result",result);
   if(code!=null&&!code.isEmpty())out.put("code",code);
   port.postMessage(out.toString());
  }catch(Exception ignored){}
 }
 private void stopRide(){stopService(new Intent(this,ShiftService.class));pendingRide="";stopService(new Intent(this,LiveService.class));}
 private void handle(JSONObject q,JavaScriptReplyProxy port)throws Exception{
  int seq=q.getInt("seq"),epoch=generation;
  String op=q.getString("op"),key=q.optString("key",""),role=q.getString("role"),id=q.optString("ride");
  if(!("passenger".equals(role)||"driver".equals(role)))return;
  if(op.equals("bioStatus")){
   JSONObject st=new JSONObject().put("available",biometric.available()).put("enrolled",biometric.hasEnrolled());
   answer(port,seq,"",st);return;
  }
  if(op.equals("bioGet")){
   if(!visible||!trusted()){answer(port,seq,"Open MatiWheels to verify.","unavailable",null);return;}
   String challenge=q.optString("challenge",""),rpId=q.optString("rpId",""),targetRole=q.optString("targetRole","auto");
   List<String> allow=new ArrayList<>();
   JSONArray arr=q.optJSONArray("allowCredentials");
   if(arr!=null){for(int i=0;i<Math.min(arr.length(),16);i++){String c=arr.optString(i,"");if(!c.isEmpty())allow.add(c);}}
   biometric.authenticate(targetRole,challenge,rpId,allow,new AndroidBiometric.Callback(){
    public void onSuccess(JSONObject cred){if(epoch==generation)answer(port,seq,"",cred);}
    public void onError(String code,String msg){if(epoch==generation)answer(port,seq,msg,code,null);}
   });
   return;
  }
  if(!key.matches("mw[pt]\\.[a-f0-9]{32}"))return;
  String fingerprint=RidePush.fingerprint(key);
  SharedPreferences prefs=RidePush.prefs(this);
  JSONObject result=new JSONObject();
  if(op.equals("bind")){
   if(!fingerprint.equals(prefs.getString("session",fingerprint)))RidePush.forget(this);
   if((!account.isEmpty()&&!account.equals(key))||(!LiveService.ride.isEmpty()&&!LiveService.owns(key,LiveService.ride)))stopRide();
   account=key;result.put("shifts",true);result.put("biometric",biometric.available());
   CookieManager.getInstance().flush();
  }else if(!key.equals(account)){answer(port,seq,"Sign in again.",result);return;}
  else if(op.equals("bioCreate")){
   if(!visible||!trusted()){answer(port,seq,"Open MatiWheels to set up biometrics.","unavailable",null);return;}
   String challenge=q.optString("challenge",""),rpId=q.optString("rpId",""),label=q.optString("label","");
   biometric.create(role,challenge,rpId,label,new AndroidBiometric.Callback(){
    public void onSuccess(JSONObject cred){if(epoch==generation&&key.equals(account))answer(port,seq,"",cred);}
    public void onError(String code,String msg){if(epoch==generation&&key.equals(account))answer(port,seq,msg,code,null);}
   });
   return;
  }else if(op.equals("bioRemove")){
   biometric.remove(q.optString("credId",""));
  }else if(op.equals("logout")){
   generation++;account="";stopRide();RidePush.forget(this);
  }else if(op.equals("pushOff")){stopService(new Intent(this,ShiftService.class));RidePush.forget(this);}
  else if(role.equals("driver")&&op.equals("shiftOff"))stopService(new Intent(this,ShiftService.class));
  else if(role.equals("driver")&&op.equals("shiftOn")){
   if(visible&&granted(FINE)&&alertsAllowed()&&LiveService.ride.isEmpty()&&trusted()&&"/driver/".equals(Uri.parse(page.getUrl()).getPath())){
    try{startForegroundService(new Intent(this,ShiftService.class).putExtra("key",key));}
    catch(RuntimeException e){answer(port,seq,"Background GPS unavailable.",null);return;}
   }
  }
  else if(op.equals("pushStatus")){
   result.put("enabled",alertsAllowed()&&prefs.contains("secret")&&fingerprint.equals(prefs.getString("session","")));
   result.put("renew",alertsAllowed()&&prefs.getBoolean("renew",false));
   result.put("open",openInbox);openInbox=false;
  }else if(op.equals("pushOn")){
   Runnable enroll=()->{
    if(epoch!=generation||!account.equals(key)||!alertsAllowed()){answer(port,seq,"Allow notifications in Android settings.",null);return;}
    try{
     FirebaseMessaging.getInstance().getToken().addOnSuccessListener(this,token->new Thread(()->{
      try{
       if(epoch!=generation||!account.equals(key))return;
       JSONObject data=RidePush.post(new JSONObject().put("op","alertRegister").put("role",role).put("channel","android").put("subscription",token),key);
       String secret=data.getString("secret");
       runOnUiThread(()->{
        if(epoch!=generation||!account.equals(key))return;
        prefs.edit().putString("secret",secret).putString("session",fingerprint).remove("renew").apply();
        answer(port,seq,"",result);
       });
      }catch(Exception e){runOnUiThread(()->answer(port,seq,"Android notifications are unavailable.",null));}
     }).start()).addOnFailureListener(this,e->answer(port,seq,"Check Google Play services.",null));
    }catch(Exception e){answer(port,seq,"Notifications are unavailable on this build.",null);}
   };
   if(Build.VERSION.SDK_INT>=33&&!granted(NOTIFY))permissions(new String[]{NOTIFY},enroll);else enroll.run();
   return;
  }else if("driver".equals(role)&&id.matches("[a-f0-9]{32}")){
   if(op.equals("start")){
    if(!visible||!pendingRide.isEmpty()||!LiveService.ride.isEmpty()){answer(port,seq,"Check your current GPS session.",null);return;}
    pendingRide=id;
    Runnable start=()->{
     if(epoch!=generation||!key.equals(account)||!pendingRide.equals(id)||!visible||!granted(FINE)||!alertsAllowed()){
      pendingRide="";answer(port,seq,"Allow precise location and notifications while the app is open.",null);return;
     }
     try{
      startForegroundService(new Intent(this,LiveService.class).putExtra("key",key).putExtra("ride",id));
      answer(port,seq,"",result);
     }catch(Exception e){answer(port,seq,"Could not start GPS.",null);}
     pendingRide="";
    };
    if(!granted(FINE)||!alertsAllowed())permissions(Build.VERSION.SDK_INT>=33?new String[]{COARSE,FINE,NOTIFY}:new String[]{COARSE,FINE},start);
    else start.run();
    return;
   }else if(op.equals("stop")){if(id.equals(pendingRide)||LiveService.owns(key,id)||LiveService.ride.isEmpty())stopRide();}
   else if(op.equals("fix")||op.equals("flush")){
    boolean active=LiveService.owns(key,id);
    result.put("active",active);
    if(active){
     result.put("message",LiveService.message).put("sent",LiveService.deliveredAt(op.equals("flush")));
     Location loc=LiveService.navigationLocation(id);
     if(loc!=null){
      result.put("lat",loc.getLatitude()).put("lon",loc.getLongitude()).put("time",loc.getTime()).put("accuracy",loc.getAccuracy());
      boolean reliableBearing=loc.hasBearing()&&(!loc.hasSpeed()||loc.getSpeed()>=1.2f)&&(Build.VERSION.SDK_INT<26||!loc.hasBearingAccuracy()||loc.getBearingAccuracyDegrees()<=60f);
      if(reliableBearing)result.put("heading",loc.getBearing());
      if(loc.hasSpeed())result.put("speed",loc.getSpeed());
     }
    }
   }else return;
  }else return;
  answer(port,seq,"",result);
 }
 protected void onNewIntent(Intent i){super.onNewIntent(i);if("ph.matiwheels.OPEN_ALERT".equals(i.getAction())){
  openInbox=true;if(trusted())page.evaluateJavascript("window.mwAlerts?.refreshNative?.()",null);
 }}
 private boolean stopped;
 protected void onStop(){stopped=true;super.onStop();}
 protected void onResume(){
  super.onResume();visible=true;updater.resume();LiveService.visible=true;
  if(page!=null)page.onResume();
  if(afterResume!=null){Runnable next=afterResume;afterResume=null;next.run();}
  else if(stopped&&trusted()&&permissionResult==null){
   page.evaluateJavascript("window.dispatchEvent(new Event('mwPassengerResume'))",null);
  }
  stopped=false;
 }
 protected void onPause(){visible=false;updater.pause();LiveService.visible=false;if(page!=null)page.onPause();CookieManager.getInstance().flush();super.onPause();}
 public void onBackPressed(){if(page.canGoBack())page.goBack();else moveTaskToBack(true);}
 protected void onDestroy(){generation++;if(biometric!=null)biometric.cancel();if(isFinishing())stopRide();if(picker!=null)picker.onReceiveValue(null);if(page!=null){page.destroy();page=null;}super.onDestroy();}
}
