package ph.matiwheels;

import android.app.*;
import android.content.*;
import android.os.*;
import android.widget.*;
import com.google.firebase.messaging.FirebaseMessaging;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;
import java.net.HttpURLConnection;
import java.io.*;
import java.util.Scanner;
import org.json.*;

// No login credentials are stored on disk. A ticket can resolve only one
// alert on the device registered to the still-authorized app session.
public final class RidePush extends FirebaseMessagingService {
 static SharedPreferences prefs(Context c){return c.getSharedPreferences("ride-alerts",MODE_PRIVATE);}
 static JSONObject post(JSONObject body,String key) throws Exception {
  HttpURLConnection c=PilotAccess.open(Main.END,null);
  try{
   c.setInstanceFollowRedirects(false);c.setConnectTimeout(4000);c.setReadTimeout(5000);
   c.setDoOutput(true);c.setRequestMethod("POST");
   c.setRequestProperty("Content-Type","application/json");
   if(key!=null)c.setRequestProperty("Authorization","Bearer "+key);
   try(OutputStream out=c.getOutputStream()){out.write(body.toString().getBytes("UTF-8"));}
   if(c.getResponseCode()!=200)throw new IOException();
   try(Scanner in=new Scanner(c.getInputStream(),"UTF-8")){return new JSONObject(in.useDelimiter("\\A").next());}
  }finally{c.disconnect();}
 }
 static String fingerprint(String session){
  try{return android.util.Base64.encodeToString(java.security.MessageDigest.getInstance("SHA-256").digest(session.getBytes("UTF-8")),android.util.Base64.NO_WRAP);}
  catch(Exception e){throw new IllegalStateException(e);}
 }
 static void forget(Context c){
  prefs(c).edit().clear().apply();
  c.getSystemService(NotificationManager.class).cancelAll();
 }
 static void toast(Activity a,String text){a.runOnUiThread(()->Toast.makeText(a,text,Toast.LENGTH_LONG).show());}
 static void register(Activity a,String key,String role){
  if(Build.VERSION.SDK_INT>=33&&a.checkSelfPermission("android.permission.POST_NOTIFICATIONS")!=0){
   a.requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"},71);return;
  }
  try{
   FirebaseMessaging.getInstance().getToken().addOnSuccessListener(a,token->new Thread(()->{
    try{
     JSONObject data=post(new JSONObject().put("op","alertRegister").put("role",role).put("channel","android").put("subscription",token),key);
     if(a.isDestroyed())return;
     prefs(a).edit().putString("secret",data.getString("secret")).putString("session",fingerprint(key)).remove("renew").apply();
     toast(a,"Ride notifications enabled.");
    }catch(Exception e){toast(a,"Could not enable alerts. Check connection and retry.");}
   }).start()).addOnFailureListener(a,e->toast(a,"Check Google Play services and retry."));
  }catch(IllegalStateException e){toast(a,"Push is not configured on this build.");}
 }
 static void inbox(Activity a,String key,String role,String op,boolean mute){
  new Thread(()->{
   try{
    JSONObject q=new JSONObject().put("op",op).put("channel","android").put("role",role).put("event",JSONObject.NULL).put("muted",mute);
    JSONObject result=post(q,key);
    if(!op.equals("alerts")){
     if(op.equals("alertRemove"))forget(a);
     if(op.equals("alertPartnerCheck"))toast(a,"Test alert queued. Check your partner’s phone.");
     if(op.equals("alertDeviceCheck"))toast(a,"Lock this phone. Check for an alert in 5–6 minutes.");
     inbox(a,key,role,"alerts",false);return;
    }
    JSONArray list=result.getJSONArray("items");int unread=0;
    StringBuilder lines=new StringBuilder();
    for(int i=0;i<list.length();i++){
     JSONObject row=list.getJSONObject(i);
     if(row.optInt("seen")==0){unread++;lines.append("● ");}
     lines.append(row.getString("title")).append("\n").append(row.getString("body")).append("\n\n");
    }
    String title="Notifications · "+unread+" unread";
    a.runOnUiThread(()->{
     if(a.isFinishing()||a.isDestroyed())return;
     boolean subscribed=result.optBoolean("registered")&&prefs(a).contains("secret"),muted=result.optBoolean("muted");
     java.util.ArrayList<String> labels=new java.util.ArrayList<>(), ops=new java.util.ArrayList<>();
     labels.add("Mark all read");ops.add("alertRead");
     labels.add("Delete read");ops.add("alertDeleteRead");
     labels.add(muted?"Unmute updates":"Mute routine updates");ops.add("alertMute");
     if(result.optBoolean("deviceCheckEnabled")){labels.add("Test in 5 minutes");ops.add("alertDeviceCheck");}
     if(result.optBoolean("partnerCheckEnabled")){labels.add("Test partner alert");ops.add("alertPartnerCheck");}
     new AlertDialog.Builder(a).setTitle(title).setMessage("Ride details can appear on your lock screen.\n\n"+lines)
      .setPositiveButton(subscribed?"Disable push":"Enable push",(d,w)->{if(subscribed)inbox(a,key,role,"alertRemove",false);else register(a,key,role);})
      .setNeutralButton("Options",(d,w)->new AlertDialog.Builder(a).setItems(labels.toArray(new String[0]),(x,i)->inbox(a,key,role,ops.get(i),!muted)).show())
      .setNegativeButton("Close",null).show();
    });
   }catch(Exception e){toast(a,"Could not load notifications.");}
  }).start();
 }
 static void mount(Activity a,LinearLayout root,String key,String role,JSONObject state){
  SharedPreferences store=prefs(a);
  String current=fingerprint(key);
  if(!current.equals(store.getString("session",current)))forget(a);
  if(!state.optBoolean("alertsAvailable"))return;
  if(store.getBoolean("renew",false)){
   store.edit().remove("renew").apply();
   if(Build.VERSION.SDK_INT<33||a.checkSelfPermission("android.permission.POST_NOTIFICATIONS")==0)register(a,key,role);
  }
  Button b=new Button(a);b.setText("🔔");b.setContentDescription("Notifications");b.setAllCaps(false);
  b.setOnClickListener(v->inbox(a,key,role,"alerts",false));root.addView(b);
  long remaining=state.optLong("offerUntil")-System.currentTimeMillis();
  if(state.optInt("s")==1&&remaining>0){
   new CountDownTimer(remaining,1000){
    public void onTick(long ms){if(!b.isAttachedToWindow()&&a.isDestroyed())cancel();else b.setText("Notifications · "+((ms+999)/1000)+"s left");}
    public void onFinish(){b.setText("Notifications · Offer ended");}
   }.start();
  }
 }
 @Override public void onNewToken(String token){
  // Do not persist a bearer token to renew a subscription unattended.
  if(prefs(this).contains("secret"))prefs(this).edit().remove("secret").putBoolean("renew",true).apply();
 }
 @Override public void onMessageReceived(RemoteMessage message){
  try{
   String secret=prefs(this).getString("secret","");
   if(secret.isEmpty())return;
   JSONObject a=post(new JSONObject().put("op","resolveTicket").put("secret",secret).put("ticket",message.getData().get("ticket")),null);
   long ttl=a.getLong("expires")-System.currentTimeMillis();
   if(ttl<=0||!secret.equals(prefs(this).getString("secret","")))return;
   NotificationManager nm=getSystemService(NotificationManager.class);
   NotificationChannel ch=new NotificationChannel("ride-events","Ride alerts",NotificationManager.IMPORTANCE_HIGH);
   ch.enableVibration(true);nm.createNotificationChannel(ch);
   String body=a.getString("body")+(a.isNull("location")?"":" · "+a.optString("location"));
   Notification.Builder n=new Notification.Builder(this,"ride-events").setSmallIcon(getApplicationInfo().icon)
     .setStyle(new Notification.BigTextStyle().bigText(body)).setContentTitle(a.getString("title")).setContentText(body)
     .setAutoCancel(true).setVisibility(Notification.VISIBILITY_PRIVATE).setTimeoutAfter(ttl)
     .setContentIntent(tap(a,"open"));
   if("offer".equals(a.optString("kind"))){
    n.setWhen(a.getLong("expires")).setUsesChronometer(true).setChronometerCountDown(true);
    for(String action:new String[]{"Accept","Decline"})n.addAction(new Notification.Action.Builder(0,action,tap(a,action)).build());
   }
   nm.notify("near".equals(a.optString("kind"))?"near-"+a.optString("target"):a.getString("event"),1,n.build());
  }catch(Exception e){android.util.Log.w("MatiWheels","Alert expired or unavailable");}
 }
 PendingIntent tap(JSONObject a,String action){
  Intent i=new Intent(this,Main.class).setFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP|Intent.FLAG_ACTIVITY_SINGLE_TOP)
   .putExtra("alertTarget",a.optString("target")).putExtra("alertIntent",action);
  return PendingIntent.getActivity(this,(a.optString("event")+action).hashCode(),i,PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);
 }
}
