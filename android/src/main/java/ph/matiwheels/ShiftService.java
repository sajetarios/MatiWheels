package ph.matiwheels;

import android.app.*;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.location.*;
import android.os.*;
import java.io.*;
import java.net.HttpURLConnection;
import java.util.Scanner;
import java.util.concurrent.*;
import org.json.*;

// Separate from passenger-visible, matched-trip LiveService.
public final class ShiftService extends Service implements LocationListener {
 private final Handler ui=new Handler(Looper.getMainLooper());
 private final ExecutorService io=Executors.newSingleThreadExecutor();
 private final Runnable expire=this::stopSelf;
 private LocationManager locations;
 private String key;
 private long sent;
 private boolean pending;
 private volatile boolean ended;
 public IBinder onBind(Intent intent){return null;}
 public int onStartCommand(Intent intent,int flags,int id){
  String next=intent==null?null:intent.getStringExtra("key");
  if(next==null||checkSelfPermission("android.permission.ACCESS_FINE_LOCATION")!=PackageManager.PERMISSION_GRANTED){
   stopSelf();return START_NOT_STICKY;
  }
  ui.removeCallbacks(expire);
  ui.postDelayed(expire,3600000L);
  if(key!=null){
   if(!key.equals(next))stopSelf();
   return START_NOT_STICKY;
  }
  key=next;
  NotificationManager nm=getSystemService(NotificationManager.class);
  nm.createNotificationChannel(new NotificationChannel("shift","Driver availability",NotificationManager.IMPORTANCE_LOW));
  PendingIntent open=PendingIntent.getActivity(this,0,new Intent(this,HybridActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),PendingIntent.FLAG_IMMUTABLE);
  try{
   startForeground(28,new Notification.Builder(this,"shift").setSmallIcon(getApplicationInfo().icon)
    .setContentTitle("MatiWheels · Online").setContentText("Updating your location for nearby requests. Open to go offline.")
    .setContentIntent(open).setOngoing(true).build());
   locations=getSystemService(LocationManager.class);
   locations.requestLocationUpdates(LocationManager.GPS_PROVIDER,15000,0,this,Looper.getMainLooper());
  }catch(RuntimeException e){stopSelf();}
  return START_NOT_STICKY;
 }
 public void onLocationChanged(Location fix){
  long now=SystemClock.elapsedRealtime();
  if(ended||pending||LiveService.visible||now-sent<15000||!fix.hasAccuracy()||fix.getAccuracy()>100||
     now-fix.getElapsedRealtimeNanos()/1000000>25000)return;
  if(!getSystemService(NotificationManager.class).areNotificationsEnabled()){stopSelf();return;}
  sent=now;pending=true;
  io.execute(()->{
   boolean stop=upload(fix);
   ui.post(()->{pending=false;if(stop&&!ended)stopSelf();});
  });
 }
 private boolean upload(Location fix){
  HttpURLConnection c=null;
  try{
   if(ended)return true;
   JSONObject pos=new JSONObject().put("pos",new JSONArray().put(fix.getLatitude()).put(fix.getLongitude()))
    .put("time",fix.getTime()).put("accuracy",fix.getAccuracy());
   if(fix.hasSpeed())pos.put("speed",fix.getSpeed());
   JSONObject request=new JSONObject().put("role","driver").put("op","shiftFix").put("matchingFix",pos);
   c=PilotAccess.open(Main.END,null);
   c.setInstanceFollowRedirects(false);c.setConnectTimeout(6000);c.setReadTimeout(6000);
   c.setRequestMethod("POST");c.setDoOutput(true);c.setRequestProperty("Content-Type","application/json");
   LiveService.authorize(c,key);
   try(OutputStream out=c.getOutputStream()){out.write(request.toString().getBytes("UTF-8"));}
   int code=c.getResponseCode();
   if(code!=200)return code==401||code==403||code==404;
   try(Scanner input=new Scanner(c.getInputStream(),"UTF-8")){
    return new JSONObject(input.useDelimiter("\\A").next()).optBoolean("stop",true);
   }
  }catch(Exception ignored){return false;}finally{if(c!=null)c.disconnect();}
 }
 public void onProviderEnabled(String provider){}
 public void onProviderDisabled(String provider){stopSelf();}
 public void onStatusChanged(String provider,int status,Bundle extras){}
 public void onDestroy(){
  ended=true;ui.removeCallbacksAndMessages(null);
  if(locations!=null)locations.removeUpdates(this);
  io.shutdownNow();stopForeground(STOP_FOREGROUND_REMOVE);super.onDestroy();
 }
}
