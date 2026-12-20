package ph.matiwheels;
import android.app.*;
import android.webkit.*;
import android.location.*;
import android.os.*;
import android.view.*;
import android.widget.*;
import android.graphics.*;
import android.graphics.drawable.GradientDrawable;
import android.content.*;
import java.io.*;
import java.net.*;
import java.util.*;
import org.json.*;

public class Main extends Activity {
 static final String END="https://matiwheels-pilot.pages.dev/api/pilot";
 String[] places={"Mati Baywalk","Mati Public Market","City Hall","Bus Terminal","Dahican Beach","DOrSU"};
 static final String[] cars={"Car","Motorcycle","Pedicab"}, stages={"Ready","Requested","Accepted","At pickup","On trip","Payment","Settled"};
 static final String[] actions={"Find a ride","Accept ride","Arrive at pickup","Start trip","Finish trip","Confirm cash","New trip"};
 static final int[][] xy={{40,67},{20,36},{37,49},{13,22},{90,76},{68,40}};
 int lime=0xffebff68,dark=0xff101112,card=0xff242528,muted=0xffbcbfc3,white=Color.WHITE;
 final PilotAccess access=new PilotAccess(this);
 final RideActions rides=new RideActions(this);
 boolean driver,busy,active;
 volatile String key="",alias="";
 JSONObject t;
 int a=0,b=1,v=2,n=1;
 Handler h=new Handler(Looper.getMainLooper());
 LinearLayout root;
 TextView sync;
 long lastPoll=-60000,lastTouch=SystemClock.elapsedRealtime();
 @Override public void onUserInteraction(){super.onUserInteraction();lastTouch=SystemClock.elapsedRealtime();}
 Runnable polling=new Runnable(){public void run(){
  if(!active)return;
  long now=SystemClock.elapsedRealtime();
  if(enrollment==null&&!busy&&key.length()>0&&t!=null&&!t.optBoolean("register")){
   boolean urgent=t.optInt("s")>0||t.optBoolean("online")||t.optInt("approved")==0;
   if(now-lastPoll>=(urgent?5000:now-lastTouch>=60000?30000:10000)){
    lastPoll=now;
    send("get",key);
   }
  }
  h.postDelayed(this,1000);
 }};
 int dp(int x){return Math.round(getResources().getDisplayMetrics().density*x);}
 protected void onNewIntent(Intent i){super.onNewIntent(i);Modes.tap(i);if(t!=null&&!busy)send("get",key);}
 public void onCreate(Bundle state){
  super.onCreate(state);Modes.tap(getIntent());
  loadLocations();
  driver=false;if(!driver)v=0;
  scroll=new ScrollView(this);
  LinearLayout frame=new LinearLayout(this);frame.setOrientation(LinearLayout.VERTICAL);frame.setBackgroundColor(dark);
  frame.addView(scroll,new LinearLayout.LayoutParams(-1,0,1));
  dock=new LinearLayout(this);frame.addView(dock);dock.setBackground(round(card,28));
  ((LinearLayout.LayoutParams)dock.getLayoutParams()).setMargins(dp(12),dp(4),dp(12),dp(8));
  frame.setOnApplyWindowInsetsListener((view,i)->{view.setPadding(i.getSystemWindowInsetLeft(),i.getSystemWindowInsetTop(),i.getSystemWindowInsetRight(),i.getSystemWindowInsetBottom());return i;});
  root=new LinearLayout(this);root.setOrientation(LinearLayout.VERTICAL);root.setPadding(dp(14),dp(10),dp(14),dp(22));scroll.addView(root);setContentView(frame);
  JSONObject handoff=Modes.take(this);
  if(handoff!=null){
   started=true;
   mode=handoff.optBoolean("signup")?"signup":"signin";
   key=handoff.optString("token");modeProof=handoff.optString("proof");
   if(!key.isEmpty())h.post(()->send("get",key));
  }
  drawPage();
 }
 protected void onResume(){super.onResume();active=true;access.showIfNeeded();if(editable()&&rideDialog==null&&directory==null)drawPage();if(pendingStart)beginLive();h.post(refreshLive);h.removeCallbacks(polling);lastPoll=-60000;h.post(polling);}
 protected void onPause(){active=false;h.removeCallbacks(refreshLive);stopGps();h.removeCallbacks(polling);super.onPause();}
 TextView text(LinearLayout host,String value,int size,int color,boolean bold){
  TextView e=new TextView(this);e.setText(value);e.setTextSize(size);e.setTextColor(color);e.setGravity(Gravity.CENTER_VERTICAL);
  if(bold)e.setTypeface(Typeface.DEFAULT_BOLD);e.setPadding(0,dp(5),0,dp(5));host.addView(e);return e;
 }
 LinearLayout row(){LinearLayout r=new LinearLayout(this);root.addView(r);return r;}
 TextView button(LinearLayout parent,String label,boolean on,View.OnClickListener listener){
  TextView x=text(parent,label,15,on?dark:white,true);x.setGravity(Gravity.CENTER);x.setMinHeight(dp(50));x.setPadding(dp(5),dp(10),dp(5),dp(10));
  GradientDrawable g=new GradientDrawable();g.setColor(on?lime:card);g.setCornerRadius(dp(25));x.setBackground(g);
  LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(parent==root?-1:0,-2,parent==root?0:1);
  lp.setMargins(dp(2),dp(5),dp(2),dp(5));x.setLayoutParams(lp);x.setOnClickListener(listener);return x;
 }
 void loadLocations(){
  try(Scanner file=new Scanner(getAssets().open("locations.js"),"UTF-8")){
   String source=file.useDelimiter("\\A").next();
   JSONArray rows=RideActions.parseLocations(source);
   String[] labels=new String[rows.length()];
   double[][] coords=new double[rows.length()][2];
   for(int i=0;i<rows.length();i++){
    JSONArray row=rows.getJSONArray(i);
    labels[i]=row.getString(0);
    coords[i][0]=row.getDouble(1);
    coords[i][1]=row.getDouble(2);
   }
   places=labels;stops=coords;
  }catch(IOException|JSONException e){toast("Only the original locations are available.");}
 }
 String placeName(int index){
  return index>=0&&index<places.length?places[index]:"Mati location #"+index;
 }
 String destName(JSONObject ride){
  if(ride==null)return placeName(b);
  JSONArray dp=ride.optJSONArray("destPin");
  if(dp!=null&&dp.length()==2)return "Destination pin ("+dp.optDouble(0)+", "+dp.optDouble(1)+")";
  return placeName(ride.optInt("b"));
 }
 double estimatedKm(){
  if(draft!=null)return distance(draft,b);
  if(a<xy.length&&b<xy.length)return Math.hypot(xy[a][0]-xy[b][0],xy[a][1]-xy[b][1])/12;
  return Math.hypot((stops[a][0]-stops[b][0])*111,(stops[a][1]-stops[b][1])*110.4)*1.25;
 }
 void choose(boolean pickup){
  EditText search=new EditText(this);
  search.setHint("Search Mati locations");
  search.setSingleLine(true);
  ArrayAdapter<String> items=new ArrayAdapter<>(this,android.R.layout.simple_list_item_1,new ArrayList<>(Arrays.asList(places)));
  search.addTextChangedListener(new android.text.TextWatcher(){
   public void beforeTextChanged(CharSequence s,int start,int count,int after){}
   public void onTextChanged(CharSequence s,int start,int before,int count){items.getFilter().filter(s);}
   public void afterTextChanged(android.text.Editable s){}
  });
  new AlertDialog.Builder(this).setCustomTitle(search).setAdapter(items,(d,index)->{
   int i=Arrays.asList(places).indexOf(items.getItem(index));
   if(i<0)return;
   if(pickup){stopGps();draft=null;a=i;}else b=i;drawPage();
  }).setNegativeButton("Cancel",null).show();
 }
 void toast(String m){Toast.makeText(this,m,Toast.LENGTH_SHORT).show();}
 LinearLayout dock;
 ScrollView scroll;
 boolean expanded;
 final String[] art={"sedan","scooter","cab"};
 final LinkedHashMap<String,int[]> saved=new LinkedHashMap<>();
 GradientDrawable round(int c,int r){
  GradientDrawable g=new GradientDrawable();g.setCornerRadius(dp(r));g.setColor(c);return g;
 }
 android.graphics.drawable.Drawable icon(String name,int tint,int w,int height){
  android.graphics.drawable.Drawable x=getDrawable(getResources().getIdentifier(name,"drawable",getPackageName())).mutate();
  if(tint!=0)x.setTint(tint);x.setBounds(0,0,dp(w),dp(height));return x;
 }
 ImageView photo(int v){
  if(!driver&&v==0)return sedan();
  if(!driver&&v==2){ImageView cab=new ImageView(this);cab.setImageResource(getResources().getIdentifier("pedicab","drawable",getPackageName()));cab.setScaleType(ImageView.ScaleType.FIT_CENTER);return cab;}
  ImageView image=new ImageView(this);image.setImageDrawable(icon(art[v],0,120,66));image.setScaleType(ImageView.ScaleType.FIT_CENTER);return image;
 }
 LinearLayout panel(){
  LinearLayout c=row();c.setOrientation(LinearLayout.VERTICAL);c.setBackground(round(card,18));c.setPadding(dp(14),dp(10),dp(14),dp(10));
  LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(-1,-2);lp.setMargins(0,dp(8),0,dp(7));c.setLayoutParams(lp);return c;
 }
 void field(LinearLayout form,String label,String value,boolean pickup){
  LinearLayout r=new LinearLayout(this);r.setOrientation(LinearLayout.VERTICAL);form.addView(r);
  text(r,label,12,muted,false);text(r,value+"   ⌄",16,white,true);r.setOnClickListener(x->choose(pickup));
 }
 String money(double m){return String.format(Locale.US,"₱%,.2f",m);}
 final String[] methods={"Cash","GCash","Maya","QRPh"};
 int methodIndex=0;
 double fee(JSONObject j){return j.has("feeCents")?j.optInt("feeCents")/100.0:j.optDouble("fare",0)*j.optInt("rate",10)/100.0;}
 double net(boolean today){
  double sum=0;JSONArray list=t.optJSONArray("history");long now=(System.currentTimeMillis()+28800000L)/86400000L;
  for(int i=0;i<list.length();i++){
   JSONObject j=list.optJSONObject(i);
   if(j.optInt("s")==6&&(!today||(j.optLong("updated")+28800000L)/86400000L==now))sum+=j.optDouble("fare",0)-fee(j);
  }
  return sum;
 }
 void showPayment(int stage){
  if(stage==0){
   if(driver)return;
   text(root,"Payment   ·   Test only",16,white,true);
   LinearLayout options=row();
   for(int i=0;i<methods.length;i++){
    final int selected=i;
    String ml=methods[i].equals("Cash")||methods[i].equals("QRPh")?methods[i]:methods[i]+" QR";
    button(options,ml,methodIndex==i,x->{methodIndex=selected;drawPage();}).setTextSize(13);
   }
   return;
  }
  String method=t.optString("method","Cash");
  String mLabel=method.equals("Cash")||method.equals("QRPh")?method:method+" QR";
  text(root,mLabel+"   ·   Test only",16,lime,true);
  if(stage!=5)return;
  LinearLayout panel=panel();
  String ride=t.optString("id"),ref=ride.substring(0,Math.min(8,ride.length()));
  String amount=money(t.optDouble("fare",0));
  text(panel,amount+"   ·   Ride "+ref,17,white,true);
  JSONArray qr=t.optJSONArray("qr");
  if(qr!=null&&qr.length()>=33&&qr.length()<=85){
   final int n=qr.length(),edge=n+8;
   Bitmap bitmap=Bitmap.createBitmap(edge*8,edge*8,Bitmap.Config.ARGB_8888);
   Canvas canvas=new Canvas(bitmap);canvas.drawColor(Color.WHITE);Paint paint=new Paint();paint.setColor(Color.BLACK);
   for(int y=0;y<n;y++){
    String line=qr.optString(y);
    for(int x=0;x<Math.min(line.length(),n);x++)if(line.charAt(x)=='1')canvas.drawRect((x+4)*8,(y+4)*8,(x+5)*8,(y+5)*8,paint);
   }
   ImageView image=new ImageView(this);image.setImageBitmap(bitmap);image.setContentDescription("Test receipt QR");panel.addView(image,-1,dp(235));
   text(panel,"Sample QR only. Compare the ride reference. No transfer or wallet app is needed.",14,muted,false);
  }else text(panel,"Simulate the handoff. Do not exchange money.",14,muted,false);
  boolean offered=t.optLong("offered")>0;
  if(offered!=driver){text(panel,driver?"Waiting for passenger":"Waiting for driver confirmation",16,lime,true);return;}
  String label=driver?"Confirm test receipt":"Mark test payment sent";
  button(root,label,true,x->new AlertDialog.Builder(this).setTitle(label+"?").setMessage(method+" · "+amount+" · "+ref+"\nNo real money will move.").setNegativeButton("Cancel",null).setPositiveButton("Confirm",(dialog,k)->{
   if(t!=null&&ride.equals(t.optString("id"))&&t.optInt("s")==5)send(driver?"confirmPayment":"offerPayment",key);
  }).show());
 }
 double gross(boolean today){
  double sum=0;JSONArray list=t.optJSONArray("history");long now=(System.currentTimeMillis()+28800000L)/86400000L;
  for(int i=0;i<list.length();i++){JSONObject j=list.optJSONObject(i);if(j.optInt("s")==6&&(!today||(j.optLong("updated")+28800000L)/86400000L==now))sum+=j.optDouble("fare",0);}
  return sum;
 }
 void earningsCard(){
  LinearLayout c=panel(),top=new LinearLayout(this),left=new LinearLayout(this);left.setOrientation(LinearLayout.VERTICAL);
  c.addView(top);top.addView(left,new LinearLayout.LayoutParams(0,-2,1));text(left,"Today’s test earnings",12,muted,false);text(left,money(net(true)),23,white,true);
  ImageView image=photo(t.optInt("vehicle"));image.setBackground(round(lime,14));top.addView(image,dp(118),dp(70));
  text(c,cars[t.optInt("vehicle")]+"   ·   Last 10 rides",13,muted,false);
  text(c,"Test credit   "+money(t.optLong("balance")/100.0),14,lime,true);
 }
 void progress(int stage){
  LinearLayout bar=row();String[] labels={"Request","Accept","Pickup","Trip","Payment","Settled"};
  for(int j=0;j<6;j++){
   TextView step=text(bar,(j+1<stage?"✓":j+1==stage?"●":"○")+"\n"+labels[j],10,j<stage?lime:muted,true);
   step.setGravity(Gravity.CENTER);step.setLayoutParams(new LinearLayout.LayoutParams(0,-2,1));
  }
 }
 void recall(){
  if(saved.isEmpty()){toast("Save a landmark route from Home first");return;}
  final String[] names=saved.keySet().toArray(new String[0]);
  new AlertDialog.Builder(this).setTitle("Saved for this session").setItems(names,(dialog,i)->{
   if(t==null||t.optInt("s")!=0||!saved.containsKey(names[i])){toast("Finish the current ride first");return;}
   int[] route=saved.get(names[i]);stopGps();draft=null;a=route[0];b=route[1];v=route[2];n=route[3];drawPage();
  }).setNeutralButton("Clear saved routes",(dialog,i)->saved.clear()).setNegativeButton("Done",null).show();
 }
 void navigation(){
  dock.removeAllViews();dock.setVisibility(View.VISIBLE);
  String[] labels=driver?new String[]{"Drive","Earnings","Messages","Wallet","Profile"}:new String[]{"Home","History","Messages","Saved","Profile"};
  String[] icons=driver?new String[]{"car","chart","chat","wallet","user"}:new String[]{"home","clock","chat","heart","user"};
  for(int i=0;i<labels.length;i++){
   final int j=i;
   int count=j==2?rides.unreadCount():0;boolean unread=count>0;
   TextView item=button(dock,labels[i],i==0,x->{
    if(t==null)return;
    if(j==0){scroll.smoothScrollTo(0,0);return;}
    if(j==1){history();return;}
    if(j==2){rides.messages();return;}
    if(j==4){profileSheet();return;}
    new AlertDialog.Builder(this).setTitle("Saved").setItems(new String[]{"Previous & preferred drivers","Saved routes"},(d,k)->{
     if(k==1)recall();else if(editable())previous();else toast("Finish this ride first.");
    }).show();
   });
   if(unread)item.setText("Messages "+Math.min(99,count));
   item.setContentDescription(unread?"Messages, "+count+" unread":labels[i]);
   item.setPadding(0,dp(6),0,dp(6));
   item.setSingleLine(true);item.setTextSize(11);
   item.setAutoSizeTextTypeUniformWithConfiguration(8,11,1,android.util.TypedValue.COMPLEX_UNIT_SP);
   item.setCompoundDrawables(null,icon("mw_"+icons[i],i==0?dark:unread?lime:white,21,21),null,null);
   item.setCompoundDrawablePadding(dp(3));
   if(unread){item.setBackground(round(0xff414b24,24));item.setTextColor(lime);}
  }
 }

 String mode="signin";
 EditText field(LinearLayout host,String caption,String hint,int type){
  TextView label=text(host,caption,13,dark,true);
  label.setPadding(dp(6),dp(9),0,dp(5));
  FrameLayout box=new FrameLayout(this);host.addView(box,-1,-2);
  EditText input=new EditText(this);
  input.setSingleLine();input.setInputType(type);input.setTextColor(dark);input.setHintTextColor(0xff686d68);input.setHint(hint);input.setTextSize(16);
  GradientDrawable border=round(white,16);border.setStroke(dp(1),0xffd3d6d3);
  input.setBackground(border);input.setPadding(dp(14),dp(14),dp(type==129?65:12),dp(14));input.setSaveEnabled(false);
  input.setContentDescription(caption);box.addView(input,-1,dp(56));
  if(type==129){
   TextView show=new TextView(this);show.setText("Show");show.setTextColor(dark);show.setGravity(Gravity.CENTER);show.setTextSize(13);
   box.addView(show,new FrameLayout.LayoutParams(dp(62),dp(56),Gravity.END));
   show.setOnClickListener(x->{
    int pos=input.getSelectionStart();boolean hidden=input.getTransformationMethod()!=null;
    input.setTransformationMethod(hidden?null:android.text.method.PasswordTransformationMethod.getInstance());
    if(pos>=0)input.setSelection(pos);show.setText(hidden?"Hide":"Show");
   });
  }
  return input;
 }
 void switchAuth(String next){if(!busy){mode=next;drawPage();scroll.scrollTo(0,0);}}
 void authForm(){
  boolean create=!mode.equals("signin"),link=mode.equals("link");
  String title=link?"Link profile":create?"Sign up":"Sign in";
  LinearLayout form=panel();
  form.setBackground(round(white,32));form.setPadding(dp(19),dp(24),dp(19),dp(24));
  TextView roleLabel=text(form,create?(driver?"DRIVER":"PASSENGER"):"PASSENGER & DRIVER",13,0xff575e59,true);roleLabel.setGravity(Gravity.CENTER);
  TextView heading=text(form,link?"Link your profile":create?"Create an account":"Welcome back",26,dark,true);
  heading.setGravity(Gravity.CENTER);heading.setPadding(0,0,0,dp(20));
  if(create&&!link){
   TextView other=button(form,driver?"I want to ride instead":"I want to drive instead",false,x->{
    if(!busy)Modes.open(this,RideActions.fields("signup",true));
   });
   other.setLayoutParams(new LinearLayout.LayoutParams(-1,dp(48)));
  }
  EditText name=create?field(form,"Display name","Name for your rides",97):null;
  EditText mobile=field(form,"Mobile number","09XX XXX XXXX",3);
  mobile.setAutofillHints(View.AUTOFILL_HINT_USERNAME);
  EditText pass=field(form,"Password",create?"15–128 characters":"Enter your password",129);
  pass.setAutofillHints(create?"newPassword":View.AUTOFILL_HINT_PASSWORD);
  EditText repeat=create?field(form,"Confirm password","Repeat your password",129):null;
  EditText old=link?field(form,"Previous pilot code","One-time account link",129):null;
  if(link){old.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);text(form,"Keep your profile and rides. Your old code will be retired.",13,Color.DKGRAY,false);}
  TextView error=text(form,"",14,0xff992c14,false);
  TextView submit=button(form,title,true,x->{
   if(busy)return;
   String password=pass.getText().toString();
   if(create&&!password.equals(repeat.getText().toString())){error.setText("Passwords do not match.");return;}
   if(password.trim().length()<15||password.length()>128){error.setText("Use 15–128 characters for your password.");return;}
   try{
    JSONObject payload=new JSONObject().put("op",mode).put("role",!create?"auto":driver?"driver":"passenger").put("phone",mobile.getText().toString()).put("password",password);
    if(create)payload.put("name",name.getText().toString().trim()).put("v",0);
    if(link)payload.put("previous",old.getText().toString().trim().toLowerCase(Locale.ROOT));
    authenticate(payload,error);
   }catch(Exception ex){error.setText("Check your details.");}
  });
  submit.setLayoutParams(new LinearLayout.LayoutParams(-1,dp(55)));
  submit.setBackground(round(lime,16));
  TextView toggle=button(form,create?"Already have an account?  Sign in":"New to MatiWheels?  Create account",false,x->switchAuth(create?"signin":"signup"));
  plain(toggle);
  TextView help=button(form,"Account help  ⌄",false,x->{
   AlertDialog.Builder info=new AlertDialog.Builder(this,android.R.style.Theme_Material_Light_Dialog_Alert).setTitle("Account help").setMessage("Test rides only. Use your own number and a unique test password. No SMS verification.").setPositiveButton("Done",null);

   info.show();
  });plain(help);help.setTextSize(13);
 }
 void plain(TextView item){
  item.setLayoutParams(new LinearLayout.LayoutParams(-1,-2));item.setBackgroundColor(Color.TRANSPARENT);item.setTextColor(Color.DKGRAY);item.setTextSize(14);
 }
 void authenticate(JSONObject payload,TextView error){
  final boolean switching="switchMode".equals(payload.optString("op"));
  final String current=key;
  busy=true;error.setText("Connecting…");
  new Thread(()->{
   HttpURLConnection c=null;
   try{
    c=PilotAccess.open(END,access);
    if(switching)c.setRequestProperty("Authorization","Bearer "+current);
    c.setRequestMethod("POST");c.setRequestProperty("Content-Type","application/json");c.setConnectTimeout(9000);c.setReadTimeout(18000);c.setInstanceFollowRedirects(false);c.setDoOutput(true);
    try(OutputStream out=c.getOutputStream()){out.write(payload.toString().getBytes("UTF-8"));}
    int status=PilotAccess.status(c,access);
    String data;try(Scanner in=new Scanner(status==200?c.getInputStream():c.getErrorStream(),"UTF-8")){data=in.useDelimiter("\\A").next();}
    JSONObject result=new JSONObject(data);String session=result.optString("token");
    runOnUiThread(()->{
     busy=false;if(isDestroyed())return;
     if(status==200&&result.optBoolean("chooseMode")){
      Modes.choose(this,payload,q->authenticate(q,error));return;
     }
     if(status!=200||!session.matches("[a-f0-9]{64}")){
      String problem=result.optString("error","Please try signing in again.");
      if(switching)toast(problem);error.setText(problem);return;
     }
     if(result.optString("role",driver?"driver":"passenger").equals(driver?"passenger":"driver")){
      stopGps();stopLive();key="";t=null;Modes.open(this,result);return;
     }
     modeProof=result.optString("proof");
     mode="signin";key=session;error.setText("Opening profile…");send("get",key);
    });
   }catch(Exception ex){runOnUiThread(()->{busy=false;if(!isDestroyed())error.setText("Unable to connect. Try signing in again.");});}
   finally{if(c!=null)c.disconnect();}
  }).start();
 }

 String vehicleSummary(JSONObject car){
  return car.optString("color")+" "+car.optString("model")+" · "+car.optInt("year")+" · "+car.optInt("seats")+" seat"+(car.optInt("seats")==1?"":"s")+"\n"+car.optString("number");
 }
 String sampleDate(long time){
  java.text.SimpleDateFormat fmt=new java.text.SimpleDateFormat("MMM d, yyyy",Locale.US);
  fmt.setTimeZone(TimeZone.getTimeZone("Asia/Manila"));
  return fmt.format(new Date(time));
 }
 Dialog enrollment;
 void openApplication(JSONObject check){
  if(busy||enrollment!=null||t==null||t.optBoolean("online")||t.optInt("s")!=0){toast("Go offline and finish any active ride first.");return;}
  final int rev=check.optInt("revision");
  final String session=key;
  final Dialog dialog=new Dialog(this,android.R.style.Theme_Material_NoActionBar);
  enrollment=dialog;
  LinearLayout host=new LinearLayout(this);host.setOrientation(LinearLayout.VERTICAL);host.setBackgroundColor(dark);
  host.setOnApplyWindowInsetsListener((v,insets)->{v.setPadding(insets.getSystemWindowInsetLeft(),insets.getSystemWindowInsetTop(),insets.getSystemWindowInsetRight(),insets.getSystemWindowInsetBottom());return insets;});
  TextView heading=text(host,"   MatiWheels    /    Driver application",17,lime,true);heading.setMinHeight(dp(48));Wordmark.apply(heading);
  final WebView editor=new WebView(this);
  host.addView(editor,new LinearLayout.LayoutParams(-1,0,1));editor.setBackgroundColor(dark);
  dialog.setContentView(host);
  dialog.getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
  dialog.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
  WebSettings settings=editor.getSettings();settings.setJavaScriptEnabled(true);settings.setBlockNetworkLoads(true);settings.setAllowContentAccess(false);settings.setAllowFileAccess(false);settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
  editor.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
  editor.setWebViewClient(new WebViewClient(){
   public boolean shouldOverrideUrlLoading(WebView vw,WebResourceRequest r){return true;}
  });
  dialog.setOnDismissListener(d->{editor.removeJavascriptInterface("ApplicationHost");host.removeView(editor);editor.destroy();enrollment=null;if(active&&!busy&&t!=null)send("get",key);});
  editor.addJavascriptInterface(new Object(){
   @JavascriptInterface public void close(){runOnUiThread(()->{if(enrollment==dialog&&!busy)dialog.dismiss();});}
   @JavascriptInterface public void post(String message){
    runOnUiThread(()->{
     if(enrollment!=dialog||busy||!session.equals(key))return;
     try{
      JSONObject data=new JSONObject(message);
      String op=data.getString("op");
      if(!(op.equals("submitCheck")||op.equals("saveApplication"))||data.getInt("revision")!=rev||message.length()>4096)throw new Exception();
      data.put("role","driver");
      busy=true;dialog.setCancelable(false);
      new Thread(()->{
       HttpURLConnection c=null;String issue="";
       try{
        c=PilotAccess.open(END,access);c.setRequestMethod("POST");c.setRequestProperty("Content-Type","application/json");c.setRequestProperty("Authorization","Bearer "+session);
        c.setConnectTimeout(9000);c.setReadTimeout(15000);c.setInstanceFollowRedirects(false);c.setDoOutput(true);
        try(OutputStream out=c.getOutputStream()){out.write(data.toString().getBytes("UTF-8"));}
        int status=PilotAccess.status(c,access);
        try(Scanner reader=new Scanner(status==200?c.getInputStream():c.getErrorStream(),"UTF-8")){
         JSONObject reply=new JSONObject(reader.useDelimiter("\\A").next());
         if(status!=200)issue=reply.optString("error","Please refresh and try again.");
        }
       }catch(Exception ex){issue="Connection interrupted. Reopen the application to check its status.";}
       finally{if(c!=null)c.disconnect();}
       final String error=issue;
       runOnUiThread(()->{
        busy=false;if(isDestroyed()||enrollment!=dialog)return;dialog.setCancelable(true);
        if(error.isEmpty()&&op.equals("submitCheck")){toast("Application submitted");dialog.dismiss();}
        else editor.evaluateJavascript("finishForm("+JSONObject.quote(error)+")",null);
       });
      }).start();
     }catch(Exception e){editor.evaluateJavascript("finishForm('Please check the form.')",null);}
    });
   }
  },"ApplicationHost");
  try(Scanner file=new Scanner(getAssets().open("application.html"),"UTF-8")){
   String html=file.useDelimiter("\\A").next();
   String initial=android.util.Base64.encodeToString(check.toString().getBytes("UTF-8"),android.util.Base64.NO_WRAP);
   dialog.show();
   editor.loadDataWithBaseURL("https://form.mati.invalid/",html.replace("__CHECK__",initial).replace("__TYPE__",String.valueOf(t.optInt("vehicle"))),"text/html","utf-8",null);
  }catch(Exception ex){dialog.dismiss();enrollment=null;toast("Could not open application.");}
 }
 void verification(){
  JSONObject check=t.optJSONObject("check");
  if(check==null){text(root,"Waiting for approval",22,white,true);return;}
  String state=check.optString("state");
  boolean pending=state.equals("pending");
  text(root,pending?"Under review":state.equals("rejected")?"Application declined":state.equals("correction")?"Changes requested":state.equals("expired")?"Renew verification":"Driver verification",26,white,true);
  if(!check.isNull("note"))text(root,check.optString("note"),16,lime,true);
  LinearLayout form=panel();
  text(form,"PILOT  /  SAMPLE ONLY",13,lime,true);
  JSONObject car=check.optJSONObject("vehicle");
  form.addView(photo(t.optInt("vehicle")),dp(155),dp(85));
  if(car!=null){
   text(form,vehicleSummary(car),16,white,true);
   JSONArray docs=check.optJSONArray("documents");
   if(docs!=null)for(int i=0;i<docs.length();i++){
    JSONObject d=docs.optJSONObject(i);text(form,d.optString("label")+"\n"+d.optString("code"),14,muted,false);
   }
   text(form,"Expires "+sampleDate(check.optLong("expires")),13,white,false);
  }
  text(form,pending?"Super Admin must approve your driver and vehicle samples before you go online.":"Enter your own fictional details in five steps. Sample autofill is optional. No real uploads.",15,white,false);
  button(root,pending?"Check status":check.has("draft")?"Resume application":check.has("fields")?"Edit application":"Start application",true,x->{if(pending)send("get",key);else openApplication(check);});
 }
 String modeProof="";
 void changeMode(){
  if(t==null||busy)return;
  if(t.optInt("s")>0){toast("Finish your ride before switching.");return;}
  Modes.change(this,driver,modeProof,payload->{if(!busy&&t!=null)authenticate(payload,sync);});
 }
 boolean started=false;
 ImageView sedan(){
  ImageView img=new ImageView(this);
  img.setImageResource(getResources().getIdentifier("cityride","drawable",getPackageName()));
  img.setScaleType(ImageView.ScaleType.FIT_CENTER);return img;
 }
 void welcome(){
  new WelcomeScreen(this,root,icon("mw_brand",0xffebff68,42,25),sedan().getDrawable(),
    ()->{if(!busy&&!started){started=true;switchAuth("signup");}},
    ()->{if(!busy&&!started){started=true;switchAuth("signin");}});
 }
 int favoriteRide=-1;
 Dialog rideDialog;
 int previewTicket;
 int homeTicket;
 Dialog directory;
 JSONObject route(int kind,int count,String ref){
  return RideActions.fields("a",a,"b",b,"v",kind,"n",count,"pin",draft,"target",ref);
 }
 void pickupConfirm(Dialog dialog,int kind,int count,String target,String name,int ticket){
  if(ticket!=previewTicket||!editable())return;
  if(busy){toast("Syncing. Try again shortly.");return;}
  final JSONObject request=route(kind,count,target);
  final int payment=methodIndex;
  new AlertDialog.Builder(this).setTitle("Check road fare")
   .setMessage("Use TomTom to calculate road distance and travel time for this pickup and destination?")
   .setNegativeButton("Back",null).setPositiveButton("Check fare",(d,j)->{
    if(ticket!=previewTicket||!dialog.isShowing()||busy||!editable())return;
    try{request.put("consent",true);}catch(Exception e){return;}
    fleet("fareQuote",request,(data,pic)->{
     if(ticket!=previewTicket||!dialog.isShowing()||!editable())return;
     JSONObject quote=data==null?null:data.optJSONObject("priceQuote");
     JSONObject rate=data==null?null:data.optJSONObject("tariff");
     if(quote==null||rate==null||!data.has("fare")){
      toast(data==null?"Road fare unavailable. Please try again.":data.optString("error","Check fare again."));return;
     }
     String details=rate.has("tier")?"Tier "+rate.optInt("tier")+" · "+money(rate.optInt("baseCents")/100.0)+" + "+money(rate.optInt("extraCents")/100.0)+" per passenger":
       "Base "+money(rate.optInt("baseCents")/100.0)+" + distance "+money(rate.optInt("extraCents")/100.0)+" + time "+money(rate.optInt("timeCents")/100.0);
     String msg=(target==null?"Any nearby eligible driver may accept.\n":"")+(draft==null?places[a]:"Custom pickup")+" → "+places[b]+"\n"+cars[kind]+" · "+count+" passenger"+(count==1?"":"s")+" · "+methods[payment]
       +"\n"+rate.optInt("meters")/1000.0+" km · "+data.optInt("minutes")+" min\n"+details
       +"\nTotal "+money(data.optDouble("fare"))+" · No extra pickup fee";
     new AlertDialog.Builder(this).setTitle("Request "+name+"?").setMessage(msg)
       .setNegativeButton("Back",null).setPositiveButton("Request ride",(confirm,button)->{
        if(busy||ticket!=previewTicket||payment!=methodIndex||!dialog.isShowing()||!editable()||quote.optLong("expires")<=System.currentTimeMillis()){toast("Review the latest fare.");return;}
        v=kind;n=count;dialog.dismiss();send("request",key,target,0,quote);
       }).show();
    });
   }).show();
 }
 void suggestions(LinearLayout feature,LinearLayout list){
  int ticket=++homeTicket;
  int kind=v;
  feature.removeAllViews();
  discoverySections(list,null,kind,ticket,"",null,"Checking available drivers…");
  if(draft==null&&a==b){
   text(feature,"Choose different stops to see available drivers.",16,dark,true);
   discoverySections(list,null,kind,ticket,"",null,"Choose your pickup and a different destination.");return;
  }
  text(feature,"Checking nearby "+cars[v].toLowerCase(Locale.ROOT)+" drivers…",15,dark,true);
  fleet("preview",route(v,n,null),(data,pic)->{
   if(ticket!=homeTicket||!editable()||!feature.isAttachedToWindow())return;
   feature.removeAllViews();
   JSONObject car=data==null?null:data.optJSONObject("available");
   String target=RideActions.value(car,"ref");
   if(car==null||target.isEmpty()){
    text(feature,data==null?"Availability unavailable":"No nearby "+cars[kind].toLowerCase(Locale.ROOT)+" available",18,dark,true);
    text(feature,"Check another ride type or your previous drivers.",14,dark,false);
    full(feature,"Refresh availability",false,x->suggestions(feature,list));
   }else{
    String badge=RideActions.badge(car);
    text(feature,badge.isEmpty()?"Available now":badge,13,dark,true);
    text(feature,RideActions.value(car,"model")+" · "+RideActions.value(car,"color"),21,dark,true);
    text(feature,RideActions.driverLine(car),14,dark,false);
    View.OnClickListener open=x->rideDetails(kind,target);
    if(pic!=null){
     ImageView shot=new ImageView(this);shot.setScaleType(ImageView.ScaleType.FIT_CENTER);
     shot.setImageBitmap(pic);shot.setContentDescription("View "+car.optString("model")+" exterior and driver details");
     shot.setOnClickListener(open);feature.addView(shot,-1,dp(164));
    }else text(feature,"No vehicle photo available",14,dark,false);
    LinearLayout bar=new LinearLayout(this);feature.addView(bar,-1,-2);
    TextView cost=text(bar,"Road fare at review\n"+car.optInt("seats")+" seat"+(car.optInt("seats")==1?"":"s"),15,dark,true);
    cost.setLayoutParams(new LinearLayout.LayoutParams(0,-2,1));
    button(bar,"View details  →",false,open).setBackground(round(dark,26));
   }
   list.removeAllViews();
   JSONArray choices=data==null?null:data.optJSONArray("choices");
   LinearLayout others=new LinearLayout(this);others.setOrientation(LinearLayout.VERTICAL);list.addView(others,-1,-2);
   if(choices!=null)for(int k=0;k<choices.length();k++){
    JSONObject other=choices.optJSONObject(k);
    String ref=RideActions.value(other,"ref");
    if(ref.isEmpty()||ref.equals(target))continue;
    if(others.getChildCount()==0)text(others,"More online drivers",16,white,true);
    String badge=RideActions.badge(other);
    TextView item=full(others,(badge.isEmpty()?"":badge+"\n")+RideActions.driverLine(other)+"\n"+other.optString("color")+" "+other.optString("model")+"    ›",false,x->{if(ticket==homeTicket&&editable())rideDetails(kind,ref);});
    item.setGravity(Gravity.START);item.setPadding(dp(15),dp(12),dp(15),dp(12));
   }
   LinearLayout discoveries=new LinearLayout(this);discoveries.setOrientation(LinearLayout.VERTICAL);list.addView(discoveries,-1,-2);
   discoverySections(discoveries,data,kind,ticket,target,pic,data==null?"Could not check availability. Refresh or reconnect.":null);
  });
  h.postDelayed(()->{
   if(ticket==homeTicket&&active&&editable()&&feature.isAttachedToWindow()&&rideDialog==null&&directory==null)suggestions(feature,list);
  },20000);
 }
 void discoverySections(LinearLayout host,JSONObject data,int kind,int ticket,String selected,Bitmap photo,String message){
  host.removeAllViews();
  discoveryShelf(host,data,kind,ticket,selected,photo,true,message);
  discoveryShelf(host,data,kind,ticket,selected,photo,false,message);
  text(host,"Automatic matching considers nearby availability and shares opportunities among similarly close drivers. Advertising and ratings do not buy priority; your chosen driver stays your choice.",12,muted,false);
 }
 void discoveryShelf(LinearLayout host,JSONObject data,int kind,int ticket,String selected,Bitmap photo,boolean monthly,String message){
  String field=monthly?"monthlyTopRated":"sponsored";
  JSONArray rows=data==null||data.optJSONArray(field)==null?null:RideActions.discoveryRows(data,monthly);
  TextView title=text(host,monthly?"Top rated for 30 days":"Sponsored drivers",20,white,true);
  title.setPadding(0,dp(18),0,dp(4));
  JSONObject policy=data==null?null:data.optJSONObject("discoveryPolicy");
  String threshold=policy==null?"4.8":policy.optString("minimumRating","4.8");
  int minimum=policy==null?10:policy.optInt("minimumRatings",10),days=policy==null?30:policy.optInt("periodDays",30);
  text(host,monthly?threshold+"+ rolling rating with at least "+minimum+" verified ride ratings, maintained for "+days+" consecutive days. Earned through service.":"One shared advertising space · Eligible sponsors rotate · No booking priority",13,muted,false);
  HorizontalScrollView rail=new HorizontalScrollView(this);rail.setHorizontalScrollBarEnabled(false);
  LinearLayout items=new LinearLayout(this);rail.addView(items,-2,-2);host.addView(rail,-1,-2);
  int count=0;
  if(rows!=null)for(int i=0;i<rows.length();i++){
   JSONObject car=rows.optJSONObject(i);
   String ref=RideActions.value(car,"ref");
   if(ref.isEmpty()||!RideActions.flag(car,field))continue;
   count++;
   LinearLayout box=new LinearLayout(this);box.setOrientation(LinearLayout.VERTICAL);
   box.setPadding(dp(15),dp(13),dp(15),dp(14));
   GradientDrawable background=round(card,22);background.setStroke(dp(1),monthly?0xff677537:0xff44484b);box.setBackground(background);
   LinearLayout.LayoutParams size=new LinearLayout.LayoutParams(dp(Math.max(220,Math.min(286,getResources().getConfiguration().screenWidthDp-56))),-2);
   size.setMargins(0,dp(7),dp(10),dp(4));items.addView(box,size);
   text(box,monthly?"★  TOP RATED · 30 DAYS":"SPONSORED · AD",11,monthly?lime:0xffe6d3a5,true);
   if(!monthly&&RideActions.flag(car,"monthlyTopRated"))text(box,"Also earned the 30-day top-rated badge",11,lime,false);
   text(box,car.optString("driver","Driver"),19,white,true);
   text(box,"● Online  ·  "+car.optInt("seats")+" seats",12,lime,true);
   String rating=monthly?String.format(Locale.US,"★ %.2f · %d verified ratings",car.optDouble("monthlyRating"),car.optInt("monthlyVotes")):
    car.optInt("votes")>0?"★ "+car.optString("rating")+" · "+car.optInt("votes")+" ratings":"New driver · No ratings yet";
   text(box,rating,13,white,false);
   text(box,car.optString("color")+" "+car.optString("make")+" "+car.optString("model"),14,muted,false);
   if(ref.equals(selected)&&photo!=null){
    ImageView image=new ImageView(this);image.setImageBitmap(photo);image.setScaleType(ImageView.ScaleType.FIT_CENTER);
    image.setContentDescription("Driver-shared vehicle exterior");box.addView(image,-1,dp(110));
   }
   if(RideActions.flag(car,"preferred")||RideActions.flag(car,"previous"))text(box,RideActions.flag(car,"preferred")?"♥ Your preferred driver":"Your previous driver",12,lime,false);
   full(box,"View vehicle & driver  →",true,x->{if(ticket==homeTicket&&editable())rideDetails(kind,ref,!monthly);});
  }
  if(count==0){
   rail.setVisibility(View.GONE);
   LinearLayout empty=inset(host,card);
   text(empty,message!=null?message:rows==null?"Featured drivers could not be checked. Refresh availability.":monthly?
    "No available driver has qualified for a full 30 days yet.":"No sponsored "+cars[kind].toLowerCase(Locale.ROOT)+" is available for this pickup yet.",14,muted,false);
  }
 }
 TextView full(LinearLayout box,String label,boolean primary,View.OnClickListener listener){
  TextView action=button(box,label,primary,listener);
  LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(-1,-2);lp.setMargins(0,dp(5),0,dp(5));action.setLayoutParams(lp);
  return action;
 }
 void previous(){
  if(!editable())return;
  if(directory!=null)directory.dismiss();
  Dialog dialog=directory=new Dialog(this,android.R.style.Theme_Material_NoActionBar);
  ScrollView page=new ScrollView(this);LinearLayout body=new LinearLayout(this);body.setOrientation(LinearLayout.VERTICAL);
  body.setPadding(dp(18),dp(18),dp(18),dp(24));body.setBackgroundColor(dark);page.addView(body,-1,-2);
  dialog.setContentView(page);dialog.setOnDismissListener(d->{if(directory==d){directory=null;if(!isDestroyed()&&rideDialog==null&&editable())drawPage();}});
  full(body,"‹   Back to rides",false,x->dialog.dismiss());
  text(body,"Previous drivers",25,white,true);
  text(body,"Save a preferred driver after a completed trip.",14,muted,false);
  EditText search=new EditText(this);search.setHint("Search name or vehicle");search.setSingleLine(true);body.addView(search);
  LinearLayout list=new LinearLayout(this);list.setOrientation(LinearLayout.VERTICAL);body.addView(list,-1,-2);
  text(list,"Checking availability…",15,muted,false);dialog.show();
  final JSONArray[] records={new JSONArray()};
  Runnable render=()->{
   String term=search.getText().toString().trim().toLowerCase(Locale.ROOT);
   list.removeAllViews();
   for(boolean preferred:new boolean[]{true,false})for(int k=0;k<records[0].length();k++){
    JSONObject c=records[0].optJSONObject(k);
    if(c==null||RideActions.flag(c,"preferred")!=preferred)continue;
    String description=c.optString("driver")+" · "+c.optString("color")+" "+c.optString("model");
    if(!description.toLowerCase(Locale.ROOT).contains(term))continue;
    String status=c.optString("status","Unavailable"),ref=RideActions.value(c,"ref");
    boolean online="Online".equalsIgnoreCase(status);
    text(list,(preferred?"♥  ":"")+description,17,white,true);
    text(list,status,14,online?lime:muted,true);
    if(online&&!ref.isEmpty()&&c.optInt("v",-1)>=0&&c.optInt("v")<3){
     full(list,"Preview "+c.optString("driver"),true,x->{dialog.dismiss();rideDetails(c.optInt("v"),ref);});
    }
    full(list,preferred?"Remove preference":"Set as preferred",false,x->rides.change("prefer",RideActions.fields("id",c.optString("link"),"on",!preferred),()->{if(dialog.isShowing())previous();}));
   }
   if(list.getChildCount()==0)text(list,term.isEmpty()?"No completed trips yet.":"No matching drivers.",15,muted,false);
  };
  search.addTextChangedListener(new android.text.TextWatcher(){
   public void beforeTextChanged(CharSequence s,int a,int b,int c){}
   public void onTextChanged(CharSequence s,int a,int b,int c){render.run();}
   public void afterTextChanged(android.text.Editable e){}
  });
  Runnable refresh=new Runnable(){public void run(){
   if(!dialog.isShowing()||!editable())return;
   if(active)fleet("previous",new JSONObject(),(res,pic)->{
    if(!dialog.isShowing())return;
    JSONArray rows=res==null?null:res.optJSONArray("drivers");
    if(rows==null){records[0]=new JSONArray();list.removeAllViews();text(list,"Could not check drivers. Retrying…",15,muted,false);}
    else{records[0]=rows;render.run();}
   });
   h.postDelayed(this,15000);
  }};
  refresh.run();
 }
 void rateTrips(){
  if(t==null)return;
  JSONArray history=t.optJSONArray("history");
  ArrayList<String> labels=new ArrayList<>(),ids=new ArrayList<>();
  for(int i=0;i<history.length();i++){
   JSONObject j=history.optJSONObject(i);
   if(j.optInt("s")==6&&j.optInt("stars")==0&&!j.isNull("id")){
    labels.add(j.optString("ref")+" · "+destName(j)+" · "+money(j.optDouble("fare",0)));ids.add(j.optString("id"));
   }
  }
  if(ids.isEmpty()){toast("No unrated trips yet");return;}
  new AlertDialog.Builder(this).setTitle("Choose a completed trip").setItems(labels.toArray(new String[0]),(d,k)->
   new AlertDialog.Builder(this).setTitle(labels.get(k)).setItems(new String[]{"★★★★★   5","★★★★   4","★★★   3","★★   2","★   1"},(p,index)->
    rides.change("reviewRide",RideActions.fields("id",ids.get(k),"stars",5-index),()->toast("Rating saved"))).show()).show();
 }

 void rideDetails(int index){rideDetails(index,null);}
 void rideDetails(int index,String requested){rideDetails(index,requested,false);}
 void rideDetails(int index,String requested,boolean paidPlacement){
  stopGps();
  if(!editable())return;
  if(draft==null&&a==b){toast("Choose different stops first.");return;}
  if(rideDialog==null){
   rideDialog=new Dialog(this,android.R.style.Theme_Material_Light_NoActionBar);
   rideDialog.setOnDismissListener(d->{if(rideDialog==d){rideDialog=null;previewTicket++;if(!isDestroyed()&&editable())drawPage();}});
  }
  Dialog dialog=rideDialog;
  int i=(index+3)%3,cap=new int[]{4,1,2}[i],count=n;
  final String[] selected={requested};
  ScrollView page=new ScrollView(this);page.setFillViewport(true);
  LinearLayout layout=new LinearLayout(this);layout.setOrientation(LinearLayout.VERTICAL);
  layout.setBackgroundColor(0xfff2f3ef);page.addView(layout,-1,-2);
  LinearLayout top=new LinearLayout(this);top.setGravity(Gravity.CENTER_VERTICAL);
  layout.addView(top,-1,-2);top.setPadding(dp(16),dp(12),dp(16),0);
  TextView back=button(top,"‹",false,x->dialog.dismiss());
  TextView label=text(top,cars[i]+" details",18,dark,true);label.setGravity(Gravity.CENTER);
  label.setLayoutParams(new LinearLayout.LayoutParams(0,-2,1));
  TextView heart=button(top,favoriteRide==i?"♥":"♡",false,x->{favoriteRide=favoriteRide==i?-1:i;rideDetails(i,selected[0],paidPlacement);});
  for(TextView btn:new TextView[]{back,heart}){
   btn.setLayoutParams(new LinearLayout.LayoutParams(dp(48),dp(48)));
   btn.setTextSize(24);btn.setPadding(0,0,0,0);btn.setTextColor(dark);
   btn.setBackground(round(btn==heart&&favoriteRide==i?lime:white,24));
  }
  back.setContentDescription("Back");heart.setContentDescription("Favorite this ride type");
  ImageView image=new ImageView(this);image.setScaleType(ImageView.ScaleType.FIT_CENTER);image.setBackground(round(0xfff2f3ef,24));layout.addView(image,new LinearLayout.LayoutParams(-1,dp(220),1));
  LinearLayout arrows=new LinearLayout(this);arrows.setBackground(round(lime,28));
  LinearLayout.LayoutParams params=new LinearLayout.LayoutParams(dp(106),dp(50));params.gravity=Gravity.CENTER_HORIZONTAL;
  params.bottomMargin=dp(13);layout.addView(arrows,params);
  TextView prev=button(arrows,"‹",true,x->rideDetails(i-1)),next=button(arrows,"›",true,x->rideDetails(i+1));
  prev.setContentDescription("Previous vehicle");next.setContentDescription("Next vehicle");
  for(TextView btn:new TextView[]{prev,next}){btn.setPadding(0,0,0,0);btn.setTextSize(24);}
  LinearLayout info=new LinearLayout(this);layout.addView(info,-1,-2);info.setOrientation(LinearLayout.VERTICAL);
  info.setPadding(dp(18),dp(13),dp(18),dp(10));info.setBackground(round(white,28));
  text(info,"MatiWheels · Mati City",13,Color.DKGRAY,true);
  TextView model=text(info,cars[i],26,dark,true);
  String attribution=paidPlacement?"Sponsored · Ad\n":"";
  TextView about=text(info,attribution+"Checking available drivers…",14,Color.DKGRAY,false);
  text(info,"Overview",17,dark,true);
  double km=estimatedKm();
  boolean invalid=draft==null&&a==b;
  String time=invalid?"—":(int)Math.ceil(3+km*new double[]{2.6,2.8,3.2}[i])+" min";
  LinearLayout stats=new LinearLayout(this);info.addView(stats,-1,-2);
  for(String item:new String[]{"Capacity\n"+cap+(cap==1?" seat":" seats"),"Trip time\n"+time,"Payment\n"+methods[methodIndex]}){
   TextView stat=text(stats,item,14,dark,true);stat.setBackground(round(0xfff2f3ef,17));stat.setGravity(Gravity.CENTER);
   stat.setPadding(dp(2),dp(16),dp(2),dp(16));stat.setLineSpacing(dp(8),1);
   LinearLayout.LayoutParams size=new LinearLayout.LayoutParams(0,-2,1);size.setMargins(dp(2),dp(4),dp(2),dp(6));stat.setLayoutParams(size);
  }
  text(info,(draft==null?places[a]:"Custom pickup")+" → "+places[b]+" · "+count+(count==1?" rider":" riders"),13,Color.DKGRAY,false);
  LinearLayout foot=new LinearLayout(this);layout.addView(foot,-1,-2);foot.setOrientation(LinearLayout.VERTICAL);
  foot.setBackground(round(dark,28));foot.setPadding(dp(18),dp(14),dp(18),dp(15));
  text(foot,invalid?"Set route":"Check road fare before booking",19,white,true);
  final int ticket=++previewTicket;
  TextView book=full(foot,"Checking availability…",true,x->{});
  book.setEnabled(false);book.setAlpha(.6f);
  TextView any=full(foot,"Check fare for any nearby driver",false,x->pickupConfirm(dialog,i,count,null,"any nearby driver",ticket));
  any.setVisibility(View.GONE);
  if(count>cap){
   about.setText(attribution+"Not enough seats. Change the passenger count or select another ride type.");
   book.setText("Not enough seats");image.setVisibility(View.GONE);
  }else fleet("preview",route(i,count,requested),(res,pic)->{
   if(ticket!=previewTicket||rideDialog!=dialog||!dialog.isShowing())return;
   JSONObject car=res==null?null:res.optJSONObject("available");
   String ref=RideActions.value(car,"ref");
   if(res!=null&&requested==null)any.setVisibility(View.VISIBLE);
   if(car==null||ref.isEmpty()||(requested!=null&&!requested.equals(ref))||car.optInt("seats")<count){
    about.setText(attribution+(res==null?"Could not check availability. Try again.":requested==null?"No matching vehicle nearby. Check other ride types.":"This driver is no longer available for this trip."));
    image.setVisibility(View.GONE);book.setText("Refresh availability");book.setAlpha(1);book.setEnabled(true);
    book.setOnClickListener(x->rideDetails(i,requested,paidPlacement));return;
   }
   selected[0]=ref;
   model.setText(RideActions.value(car,"model"));
   int seats=car.optInt("seats");
   ((TextView)stats.getChildAt(0)).setText("Capacity\n"+seats+(seats==1?" seat":" seats"));
   String badge=RideActions.badge(car,paidPlacement);
   about.setText((badge.isEmpty()?"":badge+"\n")+car.optString("color")+" · "+car.optInt("year")+" · "+cars[i]
    +"\n"+RideActions.driverLine(car)+"\nPilot approved"+(RideActions.flag(car,"far")?" · Over 5 km away. Extra pickup requires your approval.":"")
    +(pic==null?"\nNo vehicle photo available":""));
   if(pic==null)image.setVisibility(View.GONE);
   else{image.setImageBitmap(pic);image.setContentDescription("Actual driver-shared vehicle photo");about.append("\nActual vehicle photo");}
   String name=RideActions.value(car,"driver");
   book.setText("Check fare · "+name+"   →");book.setAlpha(1);book.setEnabled(true);
   book.setOnClickListener(x->pickupConfirm(dialog,i,count,ref,name,ticket));
  });
  h.postDelayed(()->{
   if(!isDestroyed()&&ticket==previewTicket&&dialog.isShowing()){
    book.setText("Refresh availability");book.setAlpha(1);book.setEnabled(true);
    book.setOnClickListener(x->rideDetails(i,selected[0],paidPlacement));previewTicket++;
    any.setVisibility(View.GONE);
    about.setText(attribution+"Refresh to confirm availability before booking.");image.setVisibility(View.GONE);
   }
  },30000);
  dialog.setContentView(page);if(!dialog.isShowing())dialog.show();
 }
 void browse(){
  text(root,"Hello, "+t.optString("name","rider").trim().split(" ")[0]+"!",29,white,true);
  JSONArray rows=t.optJSONArray("history");
  for(int i=0;i<rows.length();i++){
   JSONObject last=rows.optJSONObject(i);
   if(last.optInt("s")==6){
    button(root,"Latest receipt  ·  "+money(last.optDouble("fare",0))+"  ›",false,x->receiptSheet(last)).setTextColor(lime);
    break;
   }
  }
  View.OnClickListener jump=x->{if(web!=null)scroll.smoothScrollTo(0,web.getTop()-dp(10));};
  TextView route=button(root,"Where to?\n"+(draft==null?places[a]:"Custom pickup")+" → "+places[b],false,jump);
  route.setTextColor(dark);route.setBackground(round(white,32));route.setGravity(Gravity.CENTER_VERTICAL);route.setPadding(dp(22),dp(12),dp(12),dp(12));
  LinearLayout options=row();
  for(int i=0;i<3;i++){
   final int k=i;
   TextView choice=button(options,(favoriteRide==i?"♥ ":"")+cars[i],v==i,x->{v=k;n=Math.min(n,new int[]{4,1,2}[v]);drawPage();});
   choice.setTextSize(13);choice.setSelected(v==i);
  }
  LinearLayout feature=panel();feature.setBackground(round(lime,28));
  button(root,"♡  Previous & preferred drivers",false,x->previous()).setTextColor(lime);
  LinearLayout list=row();list.setOrientation(LinearLayout.VERTICAL);
  suggestions(feature,list);
  text(root,"Pickup & destination",21,white,true);
 }
 void drawPage(){
  rides.syncChat();
  root.setPadding(dp(14),dp(10),dp(14),dp(22));
  homeTicket++;
  if(directory!=null&&!editable())directory.dismiss();
  if(rideDialog!=null&&(t==null||t.optInt("s")!=0))rideDialog.dismiss();
  root.removeAllViews();
  dock.setVisibility(View.GONE);
  if(!driver){
   boolean intro=t==null&&!started;
   scroll.setFillViewport(intro);
  scroll.setBackgroundColor(intro?0xfff8f9f5:dark);
   if(intro){welcome();return;}
  }
  TextView brand=text(root," MatiWheels",22,white,true);
  brand.setCompoundDrawables(icon("mw_brand",lime,42,26),null,null,null);Wordmark.apply(brand);
  sync=text(root,(driver?"DRIVER":"PASSENGER")+"   /   MATI CITY    •    "+(t==null?"Connecting…":"Connected"),12,muted,true);
  if(t==null){
   sync.setText(driver?"DRIVER · TEST PILOT":"PASSENGER · TEST PILOT");
   if(!driver){
    scroll.setBackgroundColor(0xfff2f3f1);sync.setVisibility(View.GONE);
    root.setPadding(0,0,0,0);
    brand.setVisibility(View.GONE);
    LinearLayout logo=row();logo.setGravity(Gravity.CENTER);logo.setMinimumHeight(dp(mode.equals("signin")?166:95));
    TextView wheel=text(logo,"",12,dark,false);wheel.setBackground(round(dark,21));
    wheel.setCompoundDrawables(icon("mw_brand",lime,42,26),null,null,null);wheel.setPadding(dp(5),dp(6),dp(7),dp(6));
    TextView name=text(logo," MatiWheels",27,dark,true);Wordmark.apply(name);name.setBackground(round(dark,16));name.setPadding(dp(4),dp(5),dp(12),dp(5));
   }
   authForm();
   return;
  }
  if(Modes.alerts!=null)Modes.alerts.mount(this,root,key,driver?"driver":"passenger",t);
  if(t.optInt("approved")!=1)verification();
  else{
   navigation();
   TextView role=text(root,(driver?"Driver":"Passenger")+"   ·   "+t.optString("name"),14,dark,true);
   role.setBackground(round(lime,26));role.setPadding(dp(16),dp(10),dp(16),dp(10));role.setLayoutParams(new LinearLayout.LayoutParams(-2,-2));
   int s=t.optInt("s");boolean online=t.optBoolean("online"),edit=!driver&&s==0;
   int from=edit?a:t.optInt("a"),to=edit?b:t.optInt("b");

   if(edit){role.setVisibility(View.GONE);browse();}
   if(!driver||s>1||s==0&&!online)mount();
   if(driver)earningsCard();
   if(!edit)text(root,s==0?(driver?(online?"Ready for rides":"You’re offline"):"Where to?"):driver&&s==1?"New request":stages[s],28,white,true);
   JSONObject check=t.optJSONObject("check");
   JSONObject carInfo=driver&&check!=null?check.optJSONObject("vehicle"):t.optJSONObject("vehicleCard");
   if(carInfo!=null){
    LinearLayout description=panel();
    text(description,driver?"Pilot vehicle":"Match this test vehicle",13,lime,true);
    text(description,vehicleSummary(carInfo),16,white,true);
    if(!driver){text(description,"Driver · "+t.optString("partner"),16,white,true);showExterior(description,carInfo.optString("photoTag",""));}
    if(driver&&check!=null){
     text(description,"Sample approval expires "+sampleDate(check.optLong("expires")),13,muted,false);
     if(s==0&&!online)button(root,check.has("draft")?"Resume application":"Change vehicle",false,x->openApplication(check));
    }
   }
   if(driver&&s==0&&!online)button(root,"Location · "+(draft==null?places[a]:"Selected pin"),false,x->choose(true));
   if(driver&&s==0&&online)text(root,"Keep this screen open to receive nearby requests.",16,white,false);
   if(liveTrip())liveControls();
   if(s>1&&!t.isNull("partner"))text(root,"Matched with "+t.optString("partner"),16,lime,true);
   if(edit){
    LinearLayout form=panel();
    field(form,"●   Pickup",draft!=null?"Custom pin":places[a],true);
    field(form,"◎   Destination",places[b],false);
    LinearLayout dual=row();button(dual,"⇅ Swap",false,x->{if(draft!=null){toast("Reset pin to swap landmarks.");return;}int z=a;a=b;b=z;drawPage();});
    button(dual,n+" passenger"+(n==1?"":"s")+"  +",false,x->{n=n%new int[]{4,1,2}[v]+1;drawPage();});
    double km=estimatedKm();
    text(root,a==b&&draft==null?"Choose different stops":"Review the road fare before booking",17,lime,true);
   }else if(s!=0){
    LinearLayout summary=panel();

    text(summary,(driver&&s==1?t.optString("km")+" km to pickup":pin()!=null?"Custom pickup":placeName(from))+" → "+destName(t),18,white,true);
    String noteText=RideActions.value(t,"pickupNote");
    if(!noteText.isEmpty())text(summary,"Pickup note: "+noteText,14,white,false);
    text(summary,cars[t.optInt("v")]+"  ·  "+t.optInt("n")+" pax  ·  "+t.optInt("minutes")+" min  ·  "+money(t.optDouble("fare",0)),17,lime,true);
   }
   if(s!=0){
    if(driver)text(root,"You earn   "+money(t.optDouble("fare",0)-fee(t))+"  ·  "+t.optInt("rate",10)+"% test fee",16,lime,true);
    progress(s);
   }
   showPayment(s);
   boolean pendingFee=rides.render(s);
   if(s==5||pendingFee){ /* special actions above */ }
   else if(driver&&s==0)button(root,online?"Go offline":"Go online",true,x->{if(online)send("offline",key);else share("online");});
   else if(driver==(s>=1&&s<=4)){
    if(!edit||a!=b||draft!=null)button(root,actions[s],true,x->{if(s==0)rideDetails(v);else send(s==1?"accept":"advance",key);});
   }else text(root,driver?"Waiting for passenger":"Waiting for driver",17,white,true);
   if(!pendingFee&&s>=1&&s<=3)button(root,driver&&s==1?"Decline":"Cancel ride",false,x->send(driver&&s==1?"skip":"cancel",key));
   if(edit&&a!=b&&draft==null)button(root,"♡  Save route",false,x->{String route=places[a]+" → "+places[b]+" · "+cars[v]+" · "+n+" pax";saved.put(route,new int[]{a,b,v,n});toast("Saved for this session");});
  }
  if(t!=null&&t.optInt("approved")!=1)button(root,"Switch to Passenger",false,x->changeMode());
  button(root,"Sign out",false,x->{if(busy)return;send("logout",key);});
  text(root,"Test rides only · No paid rides.",13,muted,false);
 }
 void logout(){if(Modes.alerts!=null)Modes.alerts.forget(this);modeProof="";rides.resetMessages();access.clear();cachedPhoto=null;cachedTag="";rides.writing=false;mode="signin";methodIndex=0;saved.clear();stopLive();stopGps();draft=null;t=null;key="";alias="";a=0;b=1;n=1;v=driver?2:Math.max(0,favoriteRide);drawPage();}
 LinearLayout inset(LinearLayout host,int color){
  LinearLayout box=new LinearLayout(this);box.setOrientation(LinearLayout.VERTICAL);
  box.setBackground(round(color,22));box.setPadding(dp(16),dp(13),dp(16),dp(13));
  LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(-1,-2);
  lp.bottomMargin=dp(12);host.addView(box,lp);return box;
 }
 void sheetAction(LinearLayout host,String label,boolean primary,View.OnClickListener action){
  TextView b=button(host,label,primary,action);
  LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(-1,-2);
  lp.topMargin=dp(8);b.setLayoutParams(lp);
 }
 LinearLayout openSheet(Dialog dialog,String title){
  dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);
  ScrollView sc=new ScrollView(this);
  LinearLayout box=new LinearLayout(this);box.setOrientation(LinearLayout.VERTICAL);
  box.setPadding(dp(18),dp(20),dp(18),dp(26));sc.addView(box);
  text(box,title,26,white,true).setPadding(0,0,0,dp(18));
  dialog.setContentView(sc);Window w=dialog.getWindow();
  w.setBackgroundDrawable(round(dark,26));w.setGravity(Gravity.BOTTOM);
  dialog.show();w.setLayout(Math.min(dp(510),getResources().getDisplayMetrics().widthPixels),-2);
  return box;
 }
 void profileSheet(){
  Dialog dlg=new Dialog(this);LinearLayout box=openSheet(dlg,"Profile");
  LinearLayout hero=inset(box,0xff303622);
  text(hero,"PASSENGER    /    MATI CITY",12,lime,true);
  text(hero,t.optString("name"),26,white,true);
  text(hero,"MatiWheels  ·  Test pilot",14,muted,false);
  JSONArray rows=t.optJSONArray("history");int completed=0;
  for(int i=0;i<rows.length();i++)if(rows.optJSONObject(i).optInt("s")==6)completed++;
  LinearLayout stats=inset(box,card);
  text(stats,completed+" completed  ·  Last 10 rides",16,white,true);
  text(stats,saved.size()+" routes saved this session",14,muted,false);
  sheetAction(box,"Ride history",true,x->{dlg.dismiss();history();});
  sheetAction(box,"Saved routes",false,x->{dlg.dismiss();recall();});
  sheetAction(box,driver?"Switch to Passenger":"Switch to Driver",false,x->{dlg.dismiss();changeMode();});
  sheetAction(box,"Sign out",false,x->{if(!busy&&t!=null){dlg.dismiss();send("logout",key);}});
  sheetAction(box,"Done",false,x->dlg.dismiss());
 }
 String rideDate(JSONObject ride){
  java.text.SimpleDateFormat fmt=new java.text.SimpleDateFormat("MMM d, yyyy · h:mm a",Locale.US);
  fmt.setTimeZone(TimeZone.getTimeZone("Asia/Manila"));
  return ride.optLong("updated")>0?fmt.format(new Date(ride.optLong("updated")))+" PHT":"Time unavailable";
 }
 String pickupName(JSONObject ride){
  return ride.optBoolean("custom")||ride.optInt("custom")==1?"Custom pickup pin":placeName(ride.optInt("a"));
 }
 void history(){history(0);}
 void history(int filter){
  Dialog dlg=new Dialog(this);LinearLayout box=openSheet(dlg,"Ride history");
  JSONArray rows=t.optJSONArray("history");
  LinearLayout summary=inset(box,lime);
  text(summary,"TEST FARES    /    LAST 10 RIDES",12,dark,true);
  text(summary,money(gross(false)),28,dark,true);
  LinearLayout filters=new LinearLayout(this);box.addView(filters);
  String[] tabs={"All","Completed","Cancelled"};
  if(rows.length()>0)for(int k=0;k<3;k++){
   final int selected=k;
   button(filters,tabs[k],filter==k,x->{dlg.dismiss();history(selected);}).setTextSize(12);
  }
  int count=0;boolean unrated=false;
  if(rows.length()==0)text(box,"No trips yet. Receipts appear after payment confirmation.",16,muted,false);
  for(int i=0;i<rows.length();i++){
   JSONObject ride=rows.optJSONObject(i);boolean done=ride.optInt("s")==6;
   if(filter!=0&&done!=(filter==1))continue;
   count++;
   if(done&&ride.optInt("stars")==0)unrated=true;
   LinearLayout item=inset(box,card);
   text(item,rideDate(ride),13,muted,false);
   text(item,"●   "+pickupName(ride),17,white,true);
   text(item,"◉   "+destName(ride),17,white,true);
   if(!done){text(item,"Cancelled or expired",14,muted,false);continue;}
   text(item,"Completed  ·  "+cars[ride.optInt("v")]+"  ·  "+ride.optString("method")+"  ·  "+money(ride.optDouble("fare",0)),14,lime,true);
   if(ride.optInt("stars")>0)text(item,"★ "+ride.optInt("stars")+" / 5",14,white,true);
   sheetAction(item,"View Receipt",true,x->receiptSheet(ride));
  }
  if(rows.length()>0&&count==0)text(box,filter==1?"No completed rides.":"No cancelled or expired rides.",15,muted,false);
  if(unrated)sheetAction(box,"Rate ride",false,x->{dlg.dismiss();rateTrips();});
  sheetAction(box,"Done",false,x->dlg.dismiss());
 }
 void receiptSheet(JSONObject ride){
  if(ride.optInt("s")!=6||t==null)return;
  Dialog dlg=new Dialog(this);LinearLayout box=openSheet(dlg,"Ride receipt");
  LinearLayout paper=inset(box,0xfff8f9f5);
  TextView receiptMark=text(paper,"MatiWheels",24,dark,true);
  Wordmark.apply(receiptMark);receiptMark.setBackground(round(dark,14));
  receiptMark.setPadding(dp(10),dp(4),dp(12),dp(4));receiptMark.setLayoutParams(new LinearLayout.LayoutParams(-2,-2));
  text(paper,"Pilot receipt · No real payment",13,dark,false);
  JSONObject snap=ride.optJSONObject("receipt");if(snap==null)snap=new JSONObject();
  JSONObject car=snap.optJSONObject("vehicle");
  String vehicle=cars[ride.optInt("v")]+(car==null?"":" · "+car.optString("make")+" · "+vehicleSummary(car));
  double total=ride.optDouble("fare",0),extra=ride.optInt("extra");
  String[][] rows={{"Ride ID",ride.optString("id",ride.optString("ref"))},{"Date & time",rideDate(ride)},
   {"Passenger",snap.optString("passenger",t.optString("name"))},{"Driver",snap.optString("driver","Not recorded")},
   {"Vehicle",vehicle},{"Pickup",pickupName(ride)},{"Drop-off",destName(ride)},
   {"Base fare",money(total-extra)},{"Extra pickup fee",extra>0?money(extra):null},
   {"Payment method",ride.optString("method","Not recorded")},{"Payment status","Confirmed · Test"},{"Total paid",money(total)}};
  StringBuilder copy=new StringBuilder("MatiWheels · Pilot receipt · No real payment\n");
  for(String[] line:rows)if(line[1]!=null){
   text(paper,line[0],12,0xff515654,false);
   text(paper,line[1],line[0].equals("Total paid")?23:15,dark,true);
   copy.append(line[0]).append(": ").append(line[1]).append("\n");
  }
  sheetAction(box,"Share receipt",true,x->startActivity(Intent.createChooser(new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT,copy.toString()),"Share receipt")));
  sheetAction(box,"Back to history",false,x->dlg.dismiss());
 }
 interface VehicleResult {void done(JSONObject reply,Bitmap bitmap);}
 void fleet(String op,JSONObject data,VehicleResult callback){
  final String session=key;
  new Thread(()->{
   HttpURLConnection c=null;
   try{
    data.put("op",op).put("role",driver?"driver":"passenger");
    c=PilotAccess.open(END+(op.equals("vehiclePhoto")?"/photo":""),access);
    c.setRequestMethod("POST");c.setInstanceFollowRedirects(false);c.setConnectTimeout(9000);c.setReadTimeout(12000);
    c.setRequestProperty("Authorization","Bearer "+session);c.setRequestProperty("Content-Type","application/json");c.setDoOutput(true);
    try(OutputStream out=c.getOutputStream()){out.write(data.toString().getBytes("UTF-8"));}
    int status=PilotAccess.status(c,access);
    if(op.equals("fareQuote")&&status!=200){
     try(Scanner error=new Scanner(c.getErrorStream(),"UTF-8")){
      JSONObject failed=new JSONObject(error.useDelimiter("\\A").next());
      runOnUiThread(()->{if(!isDestroyed()&&session.equals(key))callback.done(failed,null);});
     }
     return;
    }
    JSONObject result;
    try(Scanner reader=new Scanner(c.getInputStream(),"UTF-8")){result=new JSONObject(reader.useDelimiter("\\A").next());}
    JSONObject src=result.optJSONObject("available");if(src==null)src=result;
    String photo=src.optString("jpeg","");
    Bitmap decoded=null;
    if(photo.length()<=100000&&photo.startsWith("/9j/")){
     byte[] bytes=android.util.Base64.decode(photo,0);
     BitmapFactory.Options opts=new BitmapFactory.Options();opts.inJustDecodeBounds=true;
     BitmapFactory.decodeByteArray(bytes,0,bytes.length,opts);
     if(opts.outWidth>0&&opts.outWidth<=2048&&opts.outHeight>0&&opts.outHeight<=2048)decoded=BitmapFactory.decodeByteArray(bytes,0,bytes.length);
    }
    Bitmap actual=decoded;
    runOnUiThread(()->{if(!isDestroyed()&&session.equals(key))callback.done(result,actual);});
   }catch(Exception e){runOnUiThread(()->{if(!isDestroyed()&&session.equals(key))callback.done(null,null);});}
   finally{if(c!=null)c.disconnect();}
  }).start();
 }
 String cachedTag="";
 Bitmap cachedPhoto;
 void showExterior(LinearLayout host,String tag){
  if(tag.isEmpty()||tag.equals("null")){text(host,"No vehicle photo yet",14,muted,false);return;}
  ImageView shot=new ImageView(this);shot.setScaleType(ImageView.ScaleType.FIT_CENTER);host.addView(shot,-1,dp(180));
  if(tag.equals(cachedTag)&&cachedPhoto!=null){shot.setImageBitmap(cachedPhoto);return;}
  JSONObject data=new JSONObject();
  try{data.put("id",t.optString("id"));}catch(Exception ignored){}
  fleet(driver?"ownPhoto":"tripPhoto",data,(res,pic)->{
   if(!host.isAttachedToWindow())return;
   if(pic==null){shot.setVisibility(View.GONE);text(host,"Photo unavailable",14,muted,false);}
   else{cachedTag=tag;cachedPhoto=pic;shot.setImageBitmap(pic);}
  });
 }
 void send(String op,String id){send(op,id,null,0);}
 void send(String op,String id,String target,int amount){send(op,id,target,amount,null);}
 void send(String op,String id,String target,int amount,JSONObject quote){
  if(busy){if(!op.equals("get"))toast("Syncing, retry shortly");return;}
  busy=true;JSONObject q=new JSONObject();
  try{if(draft!=null&&(op.equals("online")||op.equals("request")))q.put("pin",draft);
   if(Arrays.asList("request","approvePickup","offerPayment","confirmPayment","promote").contains(op))q.put("idempotencyKey","mw_"+UUID.randomUUID().toString().replace("-",""));
   q.put("role",driver?"driver":"passenger").put("op",op).put("a",a).put("b",b).put("v",v).put("n",n).put("zone",a).put("locationCount",places.length);

   if(op.equals("request")){
    q.put("method",methods[methodIndex]);
    if(quote!=null)q.put("priceQuote",quote);
    if(target!=null)q.put("target",target);
   }
   if(amount>0)q.put("amount",amount);
   
   if(t!=null)q.put("id",t.optString("id")).put("s",t.optInt("s"));
  }catch(Exception ex){busy=false;return;}
  new Thread(()->{
   HttpURLConnection c=null;
   try{
    c=PilotAccess.open(END,access);c.setRequestMethod("POST");c.setRequestProperty("Authorization","Bearer "+id);c.setConnectTimeout(9000);c.setReadTimeout(10000);c.setInstanceFollowRedirects(false);c.setDoOutput(true);c.setRequestProperty("Content-Type","application/json");
    try(OutputStream out=c.getOutputStream()){out.write(q.toString().getBytes("UTF-8"));}
    int code=PilotAccess.status(c,access);
    if(code==401||code==403){runOnUiThread(()->{busy=false;logout();toast("Please sign in again.");});return;}
    if(code!=200){
     String reason=code==409?"Availability changed. Review the ride again.":"Check your details and try again.";
     try(Scanner in=new Scanner(c.getErrorStream(),"UTF-8")){reason=new JSONObject(in.useDelimiter("\\A").next()).optString("error",reason);}catch(Exception ignored){}
     throw new IOException(reason);
    }
    String data;try(Scanner in=new Scanner(c.getInputStream(),"UTF-8")){data=in.useDelimiter("\\A").next();}
    JSONObject next=new JSONObject(data);JSONObject trip=next.optJSONObject("trip");
    JSONObject live=trip==null?null:(JSONObject)trip.remove("live");
    if(trip!=null){Iterator<String> fields=trip.keys();while(fields.hasNext()){String field=fields.next();next.put(field,trip.get(field));}}
    runOnUiThread(()->{busy=false;if(isDestroyed())return;
     if(op.equals("logout")){logout();return;}
     if(t!=null)t.remove("live");
     boolean changed=t==null||!next.toString().equals(t.toString())||!sync.getText().toString().endsWith("Connected");
     if(t==null||t.optInt("s")!=next.optInt("s")||op.equals("online")||op.equals("offline")){stopGps();draft=null;}
     if(t!=null&&t.optInt("s")==5&&next.optInt("s")!=5)toast("Test payment confirmed");
     key=id;t=next;
     if(driver&&next.optInt("s")==1&&next.optString("id").equals(Modes.alertTarget)){
      String action=Modes.intent,alertRide=Modes.alertTarget;Modes.alertTarget="";
      if("Accept".equals(action)||"Decline".equals(action))new AlertDialog.Builder(this)
       .setMessage(action+" this ride?").setPositiveButton(action,(x,w)->{
        if(t!=null&&alertRide.equals(t.optString("id"))&&t.optInt("s")==1)send("Accept".equals(action)?"accept":"skip",key);
       }).setNegativeButton("Cancel",null).show();
     }
     if(driver&&(!liveTrip()||!LiveService.ride.equals(t.optString("id")))&&!LiveService.ride.isEmpty())stopLive();
     validUntil=0;
     if(live!=null)try{t.put("live",live);validUntil=SystemClock.elapsedRealtime()+live.optLong("remaining");}catch(Exception ignored){}
     if(changed){drawPage();if(!op.equals("get"))scroll.post(()->scroll.scrollTo(0,0));}
     updateLive();
    });
   }catch(Exception e){runOnUiThread(()->{busy=false;if(op.equals("logout")){if(!isDestroyed())logout();return;}if(!isDestroyed()&&t==null){drawPage();toast("Connection lost. Sign in again.");return;}if(!isDestroyed()&&!op.equals("get"))toast(e.getClass()==IOException.class?e.getMessage():"Please check your connection.");if(!isDestroyed())sync.setText(e.getClass()==IOException.class?e.getMessage():"Connection lost. Retrying…");});}
   finally{if(c!=null)c.disconnect();}
  }).start();
 }
 TextView liveStatus,toggleLive,findVehicle;
 long validUntil;
 boolean pendingStart;
 String consentRide="";
 boolean liveTrip(){return t!=null&&t.optInt("s")>=2&&t.optInt("s")<=4;}
 void stopLive(){
  pendingStart=false;consentRide="";
  if(driver)stopService(new Intent(this,LiveService.class));
 }
 void askLive(){
  if(!driver||!liveTrip())return;
  if(!LiveService.ride.isEmpty()){stopLive();toast("Stopping GPS sharing");return;}
  final String matched=t.optString("id");
  new AlertDialog.Builder(this).setTitle("Share live location?").setMessage("With road guidance enabled, MatiWheels sends your location and the stop to TomTom or a configured routing service for traffic-aware ETA and rerouting. Your assigned passenger and MatiWheels safety staff will see your GPS position for live tracking and automatic safety checks during pickup and the trip, including while your screen is locked. Stop here or in the notification. Sharing ends when the ride finishes or is cancelled.")
   .setPositiveButton("Share GPS",(d,i)->{
    consentRide=matched;
    if(checkSelfPermission("android.permission.ACCESS_FINE_LOCATION")!=0)
     requestPermissions(new String[]{"android.permission.ACCESS_FINE_LOCATION","android.permission.ACCESS_COARSE_LOCATION"},20);
    else checkNotifications();
   }).setNegativeButton("Cancel",null).show();
 }
 void checkNotifications(){
  if(Build.VERSION.SDK_INT>=33&&checkSelfPermission("android.permission.POST_NOTIFICATIONS")!=0)requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"},21);
  else beginLive();
 }
 void beginLive(){
  if(!active){pendingStart=true;return;}
  pendingStart=false;
  if(!driver||!liveTrip()||!consentRide.equals(t.optString("id")))return;
  if(!getSystemService(NotificationManager.class).areNotificationsEnabled()){toast("Enable notifications to show the GPS stop control.");return;}
  try{startForegroundService(new Intent(this,LiveService.class).putExtra("key",key).putExtra("ride",consentRide));}
  catch(Exception e){toast("Cannot start GPS sharing. Check permissions.");}
 }
 void liveControls(){
  liveStatus=text(root,"",14,lime,true);
  LinearLayout line=row();
  if(driver)toggleLive=button(line,"Share live GPS",true,x->askLive());
  findVehicle=button(line,"Find vehicle",false,x->js("map.focusCar()"));
  updateLive();
 }
 final Runnable refreshLive=new Runnable(){public void run(){if(active){updateLive();h.postDelayed(this,1000);}}};
 void updateLive(){
  if(!liveTrip()||liveStatus==null){if(loaded)js("map.track(null)");return;}
  boolean sharing=driver&&t.optString("id").equals(LiveService.ride);
  JSONObject f=t.optJSONObject("live");
  boolean ok=f!=null&&SystemClock.elapsedRealtime()<validUntil;
  findVehicle.setVisibility(ok?View.VISIBLE:View.GONE);
  if(driver)toggleLive.setText(sharing?"Stop sharing":"Share live GPS");
  liveStatus.setText(sharing?LiveService.message:ok?"● Live GPS · ±"+f.optInt("accuracy")+" m":driver?"GPS sharing is off":"Waiting for driver GPS");
  if(loaded){
   if(ok)try{
    JSONObject copy=new JSONObject(f.toString());copy.put("remaining",Math.max(1,validUntil-SystemClock.elapsedRealtime()));
    js("map.track("+copy.toString()+","+t.optInt("v")+")");
   }catch(Exception ignored){}
   else js("map.track(null)");
  }
 }
 WebView web;
 boolean loaded;
 JSONArray draft;
 TextView note;
 LocationListener listener;
 int ticket;
 double[][] stops={{6.95012,126.21707},{6.9568,126.20755},{6.95196,126.21626},{6.95744,126.20773},{6.92443,126.28302},{6.93227,126.25522}};
 boolean editable(){return t!=null&&t.optInt("approved")==1&&t.optInt("s")==0&&!t.optBoolean("online");}
 JSONArray pin(){return editable()&&draft!=null?draft:t.optJSONArray("pin");}
 double distance(JSONArray p,int end){return Math.hypot((p.optDouble(0)-stops[end][0])*111,(p.optDouble(1)-stops[end][1])*110.4)*1.25;}
 void apply(double lat,double lon,boolean gps){
  if(!active||!editable())return;
  if(!RideActions.inMati(lat,lon)){note.setText("Outside Mati City. Choose a point inside Mati.");return;}
  stopGps();
  try{draft=new JSONArray().put(Math.round(lat*10000)/10000.0).put(Math.round(lon*10000)/10000.0);}catch(Exception e){return;}
  drawPage();
  if(gps)js("map.focus("+draft+")");
 }
 void js(String code){if(loaded&&!isDestroyed())web.evaluateJavascript(code,null);}
 void position(boolean fit){
  if(t==null||t.optInt("s")==6){js("map.guide(null)");return;}
  JSONObject trip=t.optJSONObject("trip");
  js("map.guide("+(liveTrip()&&trip!=null?trip.toString():"null")+")");
  boolean edit=editable();
  JSONArray dp=edit?null:t.optJSONArray("destPin");
  js("map.show("+(edit?a:t.optInt("a"))+","+(edit&&driver?"null":String.valueOf(edit?b:t.optInt("b")))+","+pin()+","+editable()+","+(fit?"true":"undefined")+","+(dp!=null?dp.toString():"null")+")");
 }
 void mount(){
  if(web==null){
   web=new WebView(this);
   web.setBackgroundColor(card);
   WebSettings cfg=web.getSettings();
   cfg.setAllowFileAccess(false);cfg.setAllowContentAccess(false);
   cfg.setJavaScriptEnabled(true);cfg.setGeolocationEnabled(false);
   cfg.setUserAgentString(cfg.getUserAgentString()+" MatiWheelsTest/0.4 ("+getPackageName()+")");
   web.addJavascriptInterface(new Object(){
    @JavascriptInterface public void pin(double x,double y){runOnUiThread(()->apply(x,y,false));}
    @JavascriptInterface public void note(String message){runOnUiThread(()->{if(note!=null)note.setText(message);});}
   },"Mati");
   web.setWebViewClient(new WebViewClient(){
    public boolean shouldOverrideUrlLoading(WebView w,WebResourceRequest r){return true;}
    public WebResourceResponse shouldInterceptRequest(WebView w,WebResourceRequest r){
     android.net.Uri uri=r.getUrl();
     if("https".equals(uri.getScheme())&&"tiles.openfreemap.org".equals(uri.getHost()))return null;
     if("https".equals(uri.getScheme())&&"local.mati.invalid".equals(uri.getHost())){
      if("/navigation".equals(uri.getPath()))return access.navigation(uri,key,"passenger");
      if(uri.getPath()!=null&&uri.getPath().matches("/mati/1[0-4]/[0-9]{1,5}/[0-9]{1,5}[.](svg|pbf)"))
       try{return new WebResourceResponse(uri.getPath().endsWith(".svg")?"image/svg+xml":"application/vnd.mapbox-vector-tile",null,getAssets().open(uri.getPath().substring(1)));}catch(IOException e){}
      String file=uri.getLastPathSegment();
      if(Arrays.asList("maplibre-gl.css","maplibre-gl-csp.js","maplibre-gl-csp-worker.js").contains(file))
       try{return new WebResourceResponse(file.endsWith("js")?"application/javascript":"text/css","UTF-8",getAssets().open("maplibre-5.24.2/"+file));}catch(IOException e){}
      if(Arrays.asList("map.html","leaf.js","leaf.css","map.css","locations.js","coverage.js","streets.js","vector-map.js").contains(file))
       try{return new WebResourceResponse(file.endsWith("js")?"application/javascript":file.endsWith("css")?"text/css":"text/html","UTF-8",getAssets().open(file));}catch(IOException e){}
     }
     return new WebResourceResponse("text/plain","UTF-8",null);
    }
    public void onPageFinished(WebView w,String url){loaded=true;position(true);updateLive();}
   });
   web.setOnTouchListener((vw,e)->{vw.getParent().requestDisallowInterceptTouchEvent(e.getAction()!=MotionEvent.ACTION_UP&&e.getAction()!=MotionEvent.ACTION_CANCEL);return false;});
   web.loadUrl("https://local.mati.invalid/map.html?role=passenger");
  }
  web.setClipToOutline(true);web.setBackground(round(0xff192a2c,20));
  int screenHeight=getResources().getConfiguration().screenHeightDp;
  LinearLayout.LayoutParams mapSize=new LinearLayout.LayoutParams(-1,dp(expanded?Math.max(330,screenHeight-160):liveTrip()?Math.max(310,screenHeight-155):320));mapSize.topMargin=dp(8);root.addView(web,mapSize);
  web.post(()->position(false));
  LinearLayout tools=row();
  if(editable()){
   button(tools,"Use GPS",false,x->gps());
   button(tools,"Reset pin",false,x->{stopGps();draft=null;drawPage();});
  }
  button(tools,"Fit pins",false,x->position(true));
  button(tools,expanded?"Reduce":"Expand",false,x->{expanded=!expanded;drawPage();});
  for(int j=0;j<tools.getChildCount();j++)((TextView)tools.getChildAt(j)).setTextSize(12);
  note=text(root,(pin()==null?"A · Pickup":"A · "+pin().optDouble(0)+", "+pin().optDouble(1))+"    B · Destination"+(editable()?"\nTap or drag A to choose pickup.":""),13,muted,false);
 }
 void share(String op){
  if(draft==null&&!driver){send(op,key);return;}
  new AlertDialog.Builder(this).setTitle("Confirm location").setMessage(driver?"Use your selected position to match nearby test rides?":"Share the pickup pin with your matched driver?").setPositiveButton("Continue",(d,i)->{if(editable())send(op,key);}).setNegativeButton("Cancel",null).show();
 }
 void stopGps(){
  ticket++;
  if(listener!=null){((LocationManager)getSystemService(LOCATION_SERVICE)).removeUpdates(listener);listener=null;}
 }
 void gps(){
  if(!editable())return;
  if(checkSelfPermission("android.permission.ACCESS_COARSE_LOCATION")!=0){requestPermissions(new String[]{"android.permission.ACCESS_FINE_LOCATION","android.permission.ACCESS_COARSE_LOCATION"},7);return;}
  stopGps();int tok=ticket;
  LocationManager lm=(LocationManager)getSystemService(LOCATION_SERVICE);
  listener=new LocationListener(){
   public void onLocationChanged(Location p){
    long now=System.currentTimeMillis();
    if(tok!=ticket||p==null||!Double.isFinite(p.getLatitude())||!Double.isFinite(p.getLongitude())||!p.hasAccuracy()||!Float.isFinite(p.getAccuracy())||p.getAccuracy()<0||p.getAccuracy()>100||p.getTime()<now-30000||p.getTime()>now+5000)return;
    stopGps();apply(p.getLatitude(),p.getLongitude(),true);
    if(note!=null)note.append("  GPS "+RideActions.gpsQuality(p.getAccuracy())+" ±"+Math.round(p.getAccuracy())+" m · Check selected pickup");
   }
   public void onStatusChanged(String p,int s,Bundle b){}
   public void onProviderEnabled(String p){}
   public void onProviderDisabled(String p){}
  };
  boolean found=false;
  for(String provider:new String[]{"gps","network"})try{if(lm.isProviderEnabled(provider)){lm.requestLocationUpdates(provider,0,0,listener,Looper.getMainLooper());found=true;}}catch(Exception ignored){}
  if(!found){stopGps();toast("Enable location or tap the map.");return;}
  note.setText("Finding location…");
  h.postDelayed(()->{if(tok==ticket){stopGps();note.setText("No location fix. Tap the map or choose a landmark.");}},15000);
 }
 public void onRequestPermissionsResult(int code,String[] permissions,int[] results){
  super.onRequestPermissionsResult(code,permissions,results);
  if(code==71){if(results.length>0&&results[0]==0&&Modes.alerts!=null)Modes.alerts.register(this,key,driver?"driver":"passenger");else toast("Enable alerts in Android settings.");return;}
  if(code==20){if(checkSelfPermission("android.permission.ACCESS_FINE_LOCATION")==0)checkNotifications();else toast("Precise GPS permission needed to share.");return;}
  if(code==21){beginLive();return;}
  if(code==7&&checkSelfPermission("android.permission.ACCESS_COARSE_LOCATION")==0)gps();else toast("Location unavailable. Tap the map or choose a landmark.");
 }
 protected void onDestroy(){access.close();rides.closeChat();h.removeCallbacksAndMessages(null);if(rideDialog!=null)rideDialog.dismiss();if(directory!=null)directory.dismiss();if(enrollment!=null)enrollment.dismiss();stopGps();if(web!=null){loaded=false;root.removeView(web);web.destroy();}super.onDestroy();}
}
