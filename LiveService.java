package ph.matiwheels;
import android.app.*;
import android.os.*;
import android.location.*;
import android.content.*;
import android.content.pm.PackageManager;
import java.util.*;
import java.util.concurrent.*;
import java.io.*;
import java.net.*;
import org.json.*;

public class LiveService extends Service implements LocationListener {
 public static volatile String ride="",message="";
 static volatile boolean visible;
 static volatile String voiceRide="";
 static volatile float volume=1;
 static final ConcurrentHashMap<String,Integer> spoken=new ConcurrentHashMap<>();
 private android.speech.tts.TextToSpeech speech;
 private boolean ready;
 private void announce(JSONObject cue){
  if(ended||visible||!ready||!id.equals(voiceRide)||cue==null)return;
  int stage=cue.optInt("stage"),level=cue.optInt("level");
  String leg=id+":"+stage;
  if(level<=spoken.getOrDefault(leg,0)||level>3)return;
  String[] lines=stage==2?new String[]{"You are approaching the passenger pickup location.","Your passenger pickup point is approximately 200 meters ahead.","You have arrived at the pickup location."}:new String[]{"You are approaching your destination.","Your destination is approximately 200 meters ahead.","You have arrived at your destination."};
  Bundle options=new Bundle();options.putFloat(android.speech.tts.TextToSpeech.Engine.KEY_PARAM_VOLUME,volume);
  String line=lines[level-1];
  if(level==2&&cue.optDouble("meters")<155)line=line.replace("200",String.valueOf(Math.max(10,Math.round(cue.optDouble("meters")/10)*10)));
  if(speech.speak(line,android.speech.tts.TextToSpeech.QUEUE_ADD,options,leg)==0)spoken.put(leg,level);
 }
 private static volatile Location navigationFix;
 public static Location navigationLocation(String rideId){
  Location fix=navigationFix;
  if(rideId==null||!rideId.equals(ride)||fix==null)return null;
  long age=SystemClock.elapsedRealtimeNanos()-fix.getElapsedRealtimeNanos();
  if(age<0||age>24000000000L||!fix.hasAccuracy()||fix.getAccuracy()>100||!RideActions.inMati(fix.getLatitude(),fix.getLongitude()))return null;
  return new Location(fix);
 }
 private final Handler ui=new Handler(Looper.getMainLooper());
 private final ExecutorService calls=Executors.newSingleThreadExecutor();
 private String token="",sid="",id="";
 private LocationManager lm;
 private Location last,delivered;
 private boolean sending=false,started=false,ended=false;
 private long sentTime=0,success=0;
 private static LiveService active;
 private boolean flushRequested;
 // Called only on the main looper, after checking the session and ride.
 static long deliveredAt(boolean flush){
  LiveService service=active;
  if(service==null)return 0;
  if(flush&&service.last!=null&&service.last.getTime()>service.sentTime){
   service.flushRequested=true;
   if(!service.sending){service.ui.removeCallbacks(service.pulse);service.ui.post(service.pulse);}
  }
  return service.sentTime;
 }
 // Browser selectors need the matching host-only cookie. Never send other cookies.
 static void authorize(HttpURLConnection c,String key) throws IOException {
  c.setRequestProperty("Authorization","Bearer "+key);
  if(!key.matches("mw[pt]\\.[0-9a-f]{32}"))return;
  if(!Main.END.equals(c.getURL().toString()))throw new IOException("Wrong origin");
  String cookie=android.webkit.CookieManager.getInstance().getCookie(Main.END);
  String prefix="__Host-mw-"+key.substring(4)+"=";
  if(cookie!=null)for(String part:cookie.split(";")){
   String field=part.trim();
   if(field.startsWith(prefix)&&field.substring(prefix.length()).matches("[0-9a-f]{32}")){
    String gate=c.getRequestProperty("Cookie");
    c.setRequestProperty("Cookie",gate==null?field:gate+"; "+field);
    return;
   }
  }
  throw new IOException("Session expired");
 }
 private static volatile String owner="";
 static boolean owns(String key,String trip){return !trip.isEmpty()&&trip.equals(ride)&&key.equals(owner);}
 public IBinder onBind(Intent intent){return null;}
 public int onStartCommand(Intent intent,int flags,int startId){
  if(intent==null||"STOP".equals(intent.getAction())){stopSelf();return START_NOT_STICKY;}
  if(!id.isEmpty())return START_NOT_STICKY;
  token=intent.getStringExtra("key");id=intent.getStringExtra("ride");
  if(token==null||id==null||id.isEmpty()||checkSelfPermission("android.permission.ACCESS_FINE_LOCATION")!=PackageManager.PERMISSION_GRANTED){stopSelf();return START_NOT_STICKY;}
  sid=UUID.randomUUID().toString().replace("-","");
  NotificationManager nm=getSystemService(NotificationManager.class);
  nm.createNotificationChannel(new NotificationChannel("ride","MatiWheels GPS",NotificationManager.IMPORTANCE_LOW));
  PendingIntent stop=PendingIntent.getService(this,2,new Intent(this,LiveService.class).setAction("STOP"),PendingIntent.FLAG_IMMUTABLE);
  Notification alert=new Notification.Builder(this,"ride").setSmallIcon(getApplicationInfo().icon)
   .setContentTitle("MatiWheels · Live location").setContentText("Sharing GPS for your matched ride").setOngoing(true)
   .addAction(new Notification.Action.Builder(android.R.drawable.ic_delete,"Stop sharing",stop).build()).build();
  try{
   startForeground(17,alert);
   speech=new android.speech.tts.TextToSpeech(this,code->ui.post(()->{
    if(!ended&&code==0&&speech!=null)ready=speech.setLanguage(Locale.US)>=0;
   }));
   navigationFix=null;active=this;owner=token;ride=id;message="Waiting for GPS…";
   lm=getSystemService(LocationManager.class);
   boolean found=false;
   for(String provider:new String[]{"gps","network"})try{
    if(lm.isProviderEnabled(provider)){lm.requestLocationUpdates(provider,1000,0,this,Looper.getMainLooper());found=true;}
   }catch(Exception ignored){}
   if(!found){stopSelf();return START_NOT_STICKY;}
   success=SystemClock.elapsedRealtime();ui.post(pulse);
  }catch(Exception denied){stopSelf();}
  return START_NOT_STICKY;
 }
 private long lastGpsTime=0;
 private float lastGpsAccuracy=Float.MAX_VALUE;
 public void onLocationChanged(Location p){
  if(p==null)return;
  double lat=p.getLatitude(),lon=p.getLongitude();
  long now=System.currentTimeMillis(),at=p.getTime();
  if(!Double.isFinite(lat)||!Double.isFinite(lon)||!p.hasAccuracy()||!Float.isFinite(p.getAccuracy())||p.getAccuracy()<0||p.getAccuracy()>150)return;
  if(at<now-30000||at>now+5000)return;
  boolean isGps=LocationManager.GPS_PROVIDER.equals(p.getProvider());
  if(!isGps&&lastGpsTime>0&&at-lastGpsTime<12000&&p.getAccuracy()>=lastGpsAccuracy)return;
  if(last!=null){
   if(at<=last.getTime())return;
   double dt=Math.max(0.5,(at-last.getTime())/1000.0);
   float dist=p.distanceTo(last);
   double maxJump=Math.max(120.0,dt*45.0+p.getAccuracy()+last.getAccuracy()+40.0);
   if(dist>maxJump&&dt<12.0)return;
  }
  if(isGps){lastGpsTime=at;lastGpsAccuracy=p.getAccuracy();}
  last=new Location(p);navigationFix=new Location(p);
 }
 public void onStatusChanged(String p,int status,Bundle extras){}
 public void onProviderEnabled(String p){
  if(ended||lm==null||!("gps".equals(p)||"network".equals(p)))return;
  if(checkSelfPermission("android.permission.ACCESS_FINE_LOCATION")!=PackageManager.PERMISSION_GRANTED)return;
  try{lm.requestLocationUpdates(p,1000,0,this,Looper.getMainLooper());}catch(Exception ignored){}
 }
 public void onProviderDisabled(String p){}
 final Runnable pulse=new Runnable(){public void run(){
  if(ended)return;
  if(SystemClock.elapsedRealtime()-success>48000||checkSelfPermission("android.permission.ACCESS_FINE_LOCATION")!=0){stopSelf();return;}
  int nextDelay=8000;
  if(!sending){
   Location p=last;
   boolean moving=p!=null&&p.hasSpeed()&&p.getSpeed()>=1.5f;
   nextDelay=moving?3000:8000;
   boolean current=p!=null&&p.getTime()>sentTime&&System.currentTimeMillis()-p.getTime()<22000&&p.hasAccuracy()&&p.getAccuracy()<=100&&RideActions.inMati(p.getLatitude(),p.getLongitude());
   if(!flushRequested&&started&&current&&delivered!=null&&System.currentTimeMillis()-sentTime<15000
      &&(!p.hasSpeed()||p.getSpeed()<=1)&&p.getAccuracy()>=delivered.getAccuracy()*.6
      &&p.distanceTo(delivered)<5){
    ui.postDelayed(this,8000);
    return;
   }
   String op=!started?"liveStart":current?"liveFix":"liveCheck";
   if(!current&&(last==null||System.currentTimeMillis()-last.getTime()>22000||last.getTime()!=sentTime))message="Waiting for accurate GPS in Mati…";
   flushRequested=false;sending=true;
   calls.execute(()->{
    int code=post(op,p);
    ui.post(()->{
     if(ended)return;
     sending=false;
     if(code==401||code==403||code==409||(code==400&&!op.equals("liveFix"))){stopSelf();return;}
     if(code!=200){message=code==400?"Waiting for GPS…":"GPS update delayed";return;}
     started=true;success=SystemClock.elapsedRealtime();
     if(op.equals("liveFix")){delivered=p;sentTime=p.getTime();message="Sharing GPS ("+RideActions.gpsQuality(p.getAccuracy())+") · ±"+Math.round(p.getAccuracy())+" m";}
     if(flushRequested||op.equals("liveStart")){ui.removeCallbacks(pulse);ui.post(pulse);}
    });
   });
  }
  ui.postDelayed(this,nextDelay);
 }};
 int post(String op,Location p){
  HttpURLConnection c=null;
  try{
   JSONObject q=new JSONObject().put("op",op).put("sid",sid).put("id",id);
   if(op.equals("liveFix")){
    q.put("pos",new JSONArray().put(p.getLatitude()).put(p.getLongitude())).put("time",p.getTime()).put("accuracy",p.getAccuracy());
    // Match the server's optional motion bounds without treating a missing
    // speed sensor as stationary. Keep the native bearing quality check.
    boolean validSpeed=p.hasSpeed()&&Float.isFinite(p.getSpeed())&&p.getSpeed()>=0&&p.getSpeed()<=45;
    if(validSpeed)q.put("speed",p.getSpeed());
    boolean reliableBearing=p.hasBearing()&&(!p.hasSpeed()||validSpeed&&p.getSpeed()>=1.2f)
      &&(Build.VERSION.SDK_INT<26||!p.hasBearingAccuracy()||p.getBearingAccuracyDegrees()<=60f);
    if(reliableBearing&&Float.isFinite(p.getBearing())&&p.getBearing()>=0&&p.getBearing()<360)q.put("heading",p.getBearing());
   }
   c=PilotAccess.open(Main.END,null);c.setInstanceFollowRedirects(false);c.setConnectTimeout(8000);c.setReadTimeout(8000);c.setDoOutput(true);c.setRequestMethod("POST");
   c.setRequestProperty("Content-Type","application/json");authorize(c,token);
   try(OutputStream out=c.getOutputStream()){out.write(q.toString().getBytes("UTF-8"));}
   int result=PilotAccess.status(c,null);
   if(result==200&&op.equals("liveFix")){
    try(Scanner in=new Scanner(c.getInputStream(),"UTF-8")){
     JSONObject cue=new JSONObject(in.useDelimiter("\\A").next()).optJSONObject("cue");
     if(cue!=null&&System.currentTimeMillis()-p.getTime()<15000)ui.post(()->announce(cue));
    }
   }
   return result;
  }catch(Exception e){return 0;}finally{if(c!=null)c.disconnect();}
 }
 public void onDestroy(){
  if(speech!=null){speech.stop();speech.shutdown();}spoken.clear();voiceRide="";
  ended=true;active=null;owner="";ride="";message="";navigationFix=null;ui.removeCallbacksAndMessages(null);
  if(lm!=null)try{lm.removeUpdates(this);}catch(Exception ignored){}
  if(!sid.isEmpty())calls.execute(()->post("liveStop",null));
  calls.shutdown();stopForeground(STOP_FOREGROUND_REMOVE);super.onDestroy();
 }
}
