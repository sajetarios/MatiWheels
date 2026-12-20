package ph.matiwheels;

import android.app.AlertDialog;
import android.content.*;
import android.content.pm.*;
import android.net.Uri;
import android.os.*;
import android.provider.Settings;
import android.widget.Toast;
import androidx.core.content.FileProvider;
import java.io.*;
import java.net.URL;
import java.util.Arrays;
import java.util.concurrent.Executors;
import java.util.concurrent.ExecutorService;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONObject;

/** Direct-distribution channel. No package, URL or installer intent comes from JavaScript. */
final class NativeUpdate {
 private static final String RELEASES="https://github.com/sajetarios/MatiWheels/releases/";
 private static final ExecutorService IO=Executors.newSingleThreadExecutor();
 private final HybridActivity host;
 private final Handler main=new Handler(Looper.getMainLooper());
 private final Runnable poll=this::check;
 private final SharedPreferences state;
 private boolean running,waitingForSettings;
 private AlertDialog prompt;
 private File ready;
 private int code;
 private String version;

 NativeUpdate(HybridActivity host){
  this.host=host;
  state=host.getSharedPreferences("androidUpdates",Context.MODE_PRIVATE);
 }
 void resume(){
  if(BuildConfig.DEBUG)return;
  main.removeCallbacks(poll);
  main.postDelayed(poll,2000);
 }
 void pause(){
  main.removeCallbacks(poll);
  if(prompt!=null)prompt.dismiss();
 }
 private void check(){
  main.postDelayed(poll,15000);
  if(running||prompt!=null||!host.updateForeground())return;
  if(ready!=null&&!ready.isFile()){ready=null;state.edit().remove("check").apply();}
  if(ready!=null){
   if(state.getInt("laterCode",0)==code&&recent("later",21600000))return;
   host.whenIdle(this::offer);
   return;
  }
  if(recent("check",3600000)||recent("attempt",300000))return;
  running=true;
  state.edit().putLong("attempt",System.currentTimeMillis()).apply();
  IO.execute(()->{
   try{
    File file=download();
    main.post(()->{
     ready=file;
     state.edit().putLong("check",file==null?System.currentTimeMillis():0).remove("attempt").apply();
     if(file!=null)host.whenIdle(this::offer);
    });
   }catch(Exception ignored){ /* Keep the existing version and retry on a later poll. */ }
   finally{main.post(()->running=false);}
  });
 }
 private boolean recent(String key,long interval){
  long age=System.currentTimeMillis()-state.getLong(key,0);
  return age>=0&&age<interval;
 }
 private static void fetch(String path,OutputStream out,int limit)throws Exception{
  URL url=new URL(RELEASES+path);
  for(int i=0;i<5;i++){
   if(!UpdatePolicy.allowed(url))throw new IOException();
   HttpsURLConnection c=(HttpsURLConnection)url.openConnection();
   try{
    c.setInstanceFollowRedirects(false);
    c.setConnectTimeout(10000);c.setReadTimeout(20000);c.setUseCaches(false);
    int status=c.getResponseCode();
    if(status==301||status==302||status==303||status==307||status==308){
     url=new URL(url,c.getHeaderField("Location"));continue;
    }
    if(status!=200||c.getContentLengthLong()>limit)throw new IOException();
    try(InputStream in=c.getInputStream()){UpdatePolicy.copy(in,out,limit);}
    return;
   }finally{c.disconnect();}
  }
  throw new IOException();
 }
 private File download()throws Exception{
  ByteArrayOutputStream bytes=new ByteArrayOutputStream();
  fetch("latest/download/android.json",bytes,4096);
  JSONObject meta=new JSONObject(bytes.toString("UTF-8"));
  code=meta.getInt("code");version=meta.getString("version");
  String digest=meta.getString("sha256");
  int size=meta.getInt("size");
  File dir=new File(host.getCacheDir(),"verified-update");
  File apk=new File(dir,"MatiWheels.apk");
  if(code<=BuildConfig.VERSION_CODE){apk.delete();return null;}
  if(!UpdatePolicy.valid(code,version,digest,size,BuildConfig.VERSION_CODE))throw new IOException();
  if(!dir.isDirectory()&&!dir.mkdirs())throw new IOException();
  if(!UpdatePolicy.matches(apk,size,digest)){
   File tmp=new File(host.getCacheDir(),"native-download.apk");
   try{
    try(OutputStream out=new FileOutputStream(tmp)){
     fetch("download/android-v"+version+"/MatiWheels-v"+version+".apk",out,size);
    }
    if(!UpdatePolicy.matches(tmp,size,digest))throw new IOException();
    verify(tmp);
    if(!tmp.renameTo(apk))throw new IOException();
   }finally{tmp.delete();}
  }else verify(apk);
  return apk;
 }
 @SuppressWarnings("deprecation")
 private void verify(File file)throws Exception{
  PackageManager pm=host.getPackageManager();
  int flags=Build.VERSION.SDK_INT>=28?PackageManager.GET_SIGNING_CERTIFICATES:PackageManager.GET_SIGNATURES;
  PackageInfo local=pm.getPackageInfo(host.getPackageName(),flags);
  PackageInfo next=pm.getPackageArchiveInfo(file.getAbsolutePath(),flags);
  if(next==null||!local.packageName.equals(next.packageName)||!version.equals(next.versionName)
     ||(Build.VERSION.SDK_INT>=28?next.getLongVersionCode():next.versionCode)!=code
     ||next.applicationInfo==null||next.applicationInfo.minSdkVersion>Build.VERSION.SDK_INT
     ||(next.applicationInfo.flags&ApplicationInfo.FLAG_DEBUGGABLE)!=0)throw new IOException();
  Signature[] current=Build.VERSION.SDK_INT>=28?local.signingInfo.getApkContentsSigners():local.signatures;
  Signature[] candidate=Build.VERSION.SDK_INT>=28?next.signingInfo.getApkContentsSigners():next.signatures;
  if(current==null||current.length!=1||!Arrays.equals(current,candidate))throw new IOException();
 }
 private void later(){
  state.edit().putInt("laterCode",code).putLong("later",System.currentTimeMillis()).apply();
 }
 private void offer(){
  if(prompt!=null||ready==null||!host.updateForeground())return;
  boolean allowed=host.getPackageManager().canRequestPackageInstalls();
  if(waitingForSettings){
   waitingForSettings=false;
   if(!allowed){later();return;}
   install();return;
  }
  prompt=new AlertDialog.Builder(host).setTitle("MatiWheels "+version+" is ready")
   .setMessage(allowed?"Android will ask you to confirm the update. The app will close during installation.":
     "To update, allow MatiWheels to install apps from this source in Android settings. Return here to confirm installation.")
   .setNegativeButton("Later",(d,w)->later()).setOnCancelListener(d->later())
   .setPositiveButton(allowed?"Update":"Open settings",(d,w)->main.postDelayed(()->host.whenIdle(this::install),400))
   .setOnDismissListener(d->prompt=null).show();
 }
 private void install(){
  if(!host.updateForeground()||ready==null)return;
  try{
   if(!host.getPackageManager().canRequestPackageInstalls()){
    waitingForSettings=true;
    host.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,Uri.parse("package:"+host.getPackageName())));
    return;
   }
   Uri file=FileProvider.getUriForFile(host,host.getPackageName()+".updates",ready);
   host.startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(file,"application/vnd.android.package-archive")
    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
   later();
  }catch(RuntimeException e){
   waitingForSettings=false;later();
   Toast.makeText(host,"Android could not start the update. We'll try again later.",Toast.LENGTH_LONG).show();
  }
 }
}
