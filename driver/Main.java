package ph.matiwheels;
import android.app.*;
import android.webkit.*;
import android.location.*;
import android.speech.tts.TextToSpeech;
import android.speech.tts.Voice;
import android.media.AudioAttributes;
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
 boolean driver,busy;
 volatile boolean active;
 TextToSpeech navigationSpeech;
 volatile boolean navigationSpeechReady;
 volatile String key="",alias="";
 volatile JSONObject t;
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
  driver=true;
  if(driver)initNavigationSpeech();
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
 protected void onResume(){super.onResume();active=true;LiveService.visible=true;if(web!=null)web.onResume();access.showIfNeeded();if(pendingStart)beginLive();if(wantMatchingStart)startMatchingWatch();else syncMatchingWatch();h.post(refreshLive);h.removeCallbacks(polling);lastPoll=-60000;h.post(polling);}
 protected void onPause(){active=false;LiveService.visible=false;getWindow().getDecorView().setKeepScreenOn(false);stopNavigationSpeech();js("map.track(null)");if(web!=null)web.onPause();h.removeCallbacks(refreshLive);stopMatchingWatch();stopGps();h.removeCallbacks(polling);super.onPause();}
 void initNavigationSpeech(){
  navigationSpeech=new TextToSpeech(getApplicationContext(),status->h.post(()->{
   if(status!=TextToSpeech.SUCCESS||navigationSpeech==null||isDestroyed())return;
   try{
    Voice selected=null;
    Set<Voice> voices=navigationSpeech.getVoices();
    if(voices!=null)for(Voice voice:voices){
     if(voice.isNetworkConnectionRequired()||!"en".equals(voice.getLocale().getLanguage()))continue;
     if(voice.getFeatures()!=null&&voice.getFeatures().contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED))continue;
     if(selected==null||"PH".equals(voice.getLocale().getCountry())||("US".equals(voice.getLocale().getCountry())&&!"PH".equals(selected.getLocale().getCountry())))selected=voice;
    }
    if(selected==null||navigationSpeech.setVoice(selected)!=TextToSpeech.SUCCESS)return;
    navigationSpeech.setSpeechRate(0.95f);
    navigationSpeech.setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build());
    navigationSpeechReady=true;
   }catch(Exception ignored){navigationSpeechReady=false;}
  }));
 }
 synchronized void stopNavigationSpeech(){if(navigationSpeech!=null)try{navigationSpeech.stop();}catch(Exception ignored){}}
 synchronized boolean speakNavigation(String message,String rideId,int stage){
  JSONObject state=t;
  if(!active||!driver||state==null||rideId==null||!rideId.equals(state.optString("id"))||stage<2||stage>4||stage!=state.optInt("s")||!navigationSpeechReady||navigationSpeech==null||message==null||message.isEmpty()||message.length()>300)return false;
  try{Bundle opts=new Bundle();opts.putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME,LiveService.volume);return navigationSpeech.speak(message,TextToSpeech.QUEUE_FLUSH,opts,"matiwheels-navigation")==TextToSpeech.SUCCESS;}catch(Exception ignored){return false;}
 }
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
  c.addView(top);top.addView(left,new LinearLayout.LayoutParams(0,-2,1));c.setBackground(round(0xff272e21,22));
  text(left,t.optBoolean("online")?"●  ONLINE":"○  OFFLINE",12,lime,true);
  text(left,"Today’s test earnings",12,muted,false);text(left,money(net(true)),27,white,true);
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
    wallet();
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
  String title=link?"Link profile":create?"Apply as driver":"Sign in";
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
  Spinner vehicle=new Spinner(this,Spinner.MODE_DROPDOWN);
  if(create&&driver){
   text(form,"Driver vehicle",13,dark,true);
   vehicle.setAdapter(new ArrayAdapter<String>(this,android.R.layout.simple_spinner_dropdown_item,cars));vehicle.setSelection(2);
   GradientDrawable border=round(white,16);border.setStroke(dp(1),0xffd3d6d3);vehicle.setBackground(border);form.addView(vehicle,-1,dp(56));
  }
  EditText mobile=field(form,"Mobile number","09XX XXX XXXX",3);
  mobile.setAutofillHints(View.AUTOFILL_HINT_USERNAME);
  EditText pass=field(form,"Password",create?"15–128 characters":"Enter your password",129);
  pass.setAutofillHints(create?"newPassword":View.AUTOFILL_HINT_PASSWORD);
  EditText repeat=create?field(form,"Confirm password","Repeat your password",129):null;
  EditText old=link?field(form,"Previous pilot code","One-time account link",129):null;
  if(link){old.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);text(form,"Keep your profile, approval, rides and wallet. Your old code will be retired.",13,Color.DKGRAY,false);}
  if(create&&driver)text(form,"Next, complete your five-step application with fictional details.",14,Color.DKGRAY,false);
  TextView error=text(form,"",14,0xff992c14,false);
  TextView submit=button(form,title,true,x->{
   if(busy)return;
   String password=pass.getText().toString();
   if(create&&!password.equals(repeat.getText().toString())){error.setText("Passwords do not match.");return;}
   if(password.trim().length()<15||password.length()>128){error.setText("Use 15–128 characters for your password.");return;}
   try{
    JSONObject payload=new JSONObject().put("op",mode).put("role",!create?"auto":driver?"driver":"passenger").put("phone",mobile.getText().toString()).put("password",password);
    if(create)payload.put("name",name.getText().toString().trim()).put("v",driver?vehicle.getSelectedItemPosition():0);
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
  text(root,state.equals("suspended")?"Driver access suspended":pending?"Under review":state.equals("rejected")?"Application declined":state.equals("correction")?"Changes requested":state.equals("expired")?"Renew verification":"Driver verification",26,white,true);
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
 int pictureRevision;
 void chooseExterior(int revision){
  pictureRevision=revision;
  Intent pick=new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("image/*").addCategory(Intent.CATEGORY_OPENABLE);
  try{startActivityForResult(pick,730);}catch(Exception ex){toast("No photo picker available.");}
 }
 Bitmap studioPhoto(Bitmap source,boolean cleanup){
  int w=source.getWidth(),height=source.getHeight(),n=w*height;
  int[] pixels=new int[n];source.getPixels(pixels,0,w,0,0,w,height);
  boolean removed=false;
  if(cleanup){
   int bg=pixels[0];boolean plain=Color.alpha(bg)>=245;
   for(int at:new int[]{w-1,n-w,n-1})plain&=Color.alpha(pixels[at])>=245&&backdropDiff(pixels[at],bg)<=18;
   if(plain){
    int[] queue=new int[n];boolean[] seen=new boolean[n];int tail=0,head=0;
    for(int i=0;i<n;i++)if((i<w||i>=n-w||i%w==0||i%w==w-1)&&backdropDiff(pixels[i],bg)<=22){seen[i]=true;queue[tail++]=i;}
    while(head<tail){
     int at=queue[head++],x=at%w;
     for(int next:new int[]{x>0?at-1:-1,x<w-1?at+1:-1,at>=w?at-w:-1,at<n-w?at+w:-1}){
      if(next>=0&&!seen[next]&&backdropDiff(pixels[next],bg)<=22){seen[next]=true;queue[tail++]=next;}
     }
    }
    if(tail>=n*.06&&tail<=n*.76&&!seen[(height/2)*w+w/2]){
     for(int i=0;i<tail;i++)pixels[queue[i]]&=0xffffff;
     removed=true;
    }
   }
  }
  Bitmap foreground=Bitmap.createBitmap(pixels,w,height,Bitmap.Config.ARGB_8888);
  Bitmap stage=Bitmap.createBitmap(840,546,Bitmap.Config.ARGB_8888);
  Canvas canvas=new Canvas(stage);canvas.drawColor(0xfff2f3ef);
  float scale=Math.min(840f*.92f/w,546f*.92f/height),sw=w*scale,sh=height*scale;
  if(removed||source.hasAlpha()){
   Paint platform=new Paint(Paint.ANTI_ALIAS_FLAG);platform.setColor(0xffe8ebcd);
   canvas.drawOval(new RectF(100,390,740,506),platform);
  }
  canvas.drawBitmap(foreground,null,new RectF((840-sw)/2,(546-sh)/2,(840+sw)/2,(546+sh)/2),new Paint(Paint.ANTI_ALIAS_FLAG|Paint.FILTER_BITMAP_FLAG));
  foreground.recycle();return stage;
 }
 int backdropDiff(int color,int bg){return Math.max(Math.abs(Color.red(color)-Color.red(bg)),Math.max(Math.abs(Color.green(color)-Color.green(bg)),Math.abs(Color.blue(color)-Color.blue(bg))));}
 void uploadExterior(Bitmap picture){
  try{
   JSONObject data=new JSONObject().put("revision",pictureRevision);
   if(picture==null)data.put("remove",true);
   else{
    ByteArrayOutputStream bytes=new ByteArrayOutputStream();
    for(int quality:new int[]{78,62,48,32,22}){
     bytes.reset();picture.compress(Bitmap.CompressFormat.JPEG,quality,bytes);if(bytes.size()<65000)break;
    }
    if(bytes.size()>=65000){toast("Choose a smaller image.");return;}
    data.put("share",true).put("jpeg",android.util.Base64.encodeToString(bytes.toByteArray(),android.util.Base64.NO_WRAP));
   }
   fleet("vehiclePhoto",data,(res,pic)->{
    if(res==null){toast("Could not update the photo. Go offline and try a smaller image.");return;}
    cachedTag="";cachedPhoto=null;toast(picture==null?"Vehicle photo removed":"Vehicle photo shared");if(!busy)send("get",key);
   });
  }catch(Exception e){toast("Could not prepare the photo.");}
 }
 protected void onActivityResult(int request,int result,Intent data){
  super.onActivityResult(request,result,data);
  if(request!=730||result!=RESULT_OK||data==null||data.getData()==null||!editable())return;
  android.net.Uri uri=data.getData();
  if(!"content".equals(uri.getScheme()))return;
  final String session=key;
  new Thread(()->{
   try{
    BitmapFactory.Options options=new BitmapFactory.Options();options.inJustDecodeBounds=true;
    try(InputStream in=getContentResolver().openInputStream(uri)){BitmapFactory.decodeStream(in,null,options);}
    int max=Math.max(options.outWidth,options.outHeight);if(max<64||max>30000)throw new IOException();
    options.inSampleSize=1;while(max/options.inSampleSize>1500)options.inSampleSize*=2;
    options.inJustDecodeBounds=false;
    Bitmap src;try(InputStream in=getContentResolver().openInputStream(uri)){src=BitmapFactory.decodeStream(in,null,options);}
    double factor=Math.min(1,720.0/Math.max(src.getWidth(),src.getHeight()));
    Bitmap img=Bitmap.createScaledBitmap(src,(int)(src.getWidth()*factor),(int)(src.getHeight()*factor),true);
    if(Math.min(img.getHeight(),img.getWidth())<64)throw new IOException();
    Bitmap studio=studioPhoto(img,true),original=studioPhoto(img,false);
    runOnUiThread(()->{
     if(isDestroyed()||!session.equals(key)||!editable())return;
     LinearLayout content=new LinearLayout(this);content.setOrientation(LinearLayout.VERTICAL);
     ImageView preview=new ImageView(this);preview.setImageBitmap(studio);preview.setScaleType(ImageView.ScaleType.FIT_CENTER);content.addView(preview,-1,dp(230));
     final boolean[] cleaned={true};
     button(content,"Use original background",false,x->{cleaned[0]=!cleaned[0];preview.setImageBitmap(cleaned[0]?studio:original);((TextView)x).setText(cleaned[0]?"Use original background":"Try plain-background cleanup");});
     new AlertDialog.Builder(this).setTitle("Review actual vehicle photo").setMessage("Use a front three-quarter photo with all wheels and mirrors visible. Check every detail. Plain background cleanup never generates a vehicle. Cover plates; no faces, IDs or addresses.").setView(content).setNegativeButton("Cancel",null).setPositiveButton("Share photo",(dialog,which)->{if(editable())uploadExterior(cleaned[0]?studio:original);}).show();
    });
   }catch(Exception e){runOnUiThread(()->toast("Choose another exterior photo."));}
  }).start();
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
 void drawPage(){
  rides.syncChat();
  if(!liveTrip())js("map.guide(null)");
  root.setPadding(dp(14),dp(10),dp(14),dp(22));
  root.removeAllViews();
  dock.setVisibility(View.GONE);
  boolean intro=t==null&&!started;
  scroll.setFillViewport(intro);
  scroll.setBackgroundColor(intro?0xfff8f9f5:dark);
  if(intro){welcome();return;}
  TextView brand=text(root," MatiWheels",22,white,true);
  brand.setCompoundDrawables(icon("mw_brand",lime,42,26),null,null,null);Wordmark.apply(brand);
  sync=text(root,(driver?"DRIVER":"PASSENGER")+"   /   MATI CITY    •    "+(t==null?"Connecting…":"Connected"),12,muted,true);
  if(t==null){
   sync.setText(driver?"DRIVER · TEST PILOT":"PASSENGER · TEST PILOT");
    scroll.setBackgroundColor(0xfff2f3f1);sync.setVisibility(View.GONE);
    root.setPadding(0,0,0,0);
    brand.setVisibility(View.GONE);
    LinearLayout logo=row();logo.setGravity(Gravity.CENTER);logo.setMinimumHeight(dp(mode.equals("signin")?166:95));
    TextView wheel=text(logo,"",12,dark,false);wheel.setBackground(round(dark,21));
    wheel.setCompoundDrawables(icon("mw_brand",lime,42,26),null,null,null);wheel.setPadding(dp(5),dp(6),dp(7),dp(6));
    TextView name=text(logo," MatiWheels",27,dark,true);Wordmark.apply(name);name.setBackground(round(dark,16));name.setPadding(dp(4),dp(5),dp(12),dp(5));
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

   if(s==0){
    text(root,online?"Ready for rides":"You’re offline",26,white,true);
    earningsCard();
    button(root,online?"Go offline":"Go online",!online,x->{if(online)send("offline",key);else chooseMatchingMode();});
    if(online&&Modes.alerts!=null&&t.optBoolean("alertsAvailable")){
     long until=t.optLong("availableUntil");
     boolean parked=until>System.currentTimeMillis();
     button(root,parked?"End parked alerts · until "+android.text.format.DateFormat.format("HH:mm",until):"Receive rides while parked · 30 min",false,x->{
      if(parked)send("park",key,"stop",0);
      else new AlertDialog.Builder(this).setMessage("Enable push in Alerts first. Stay at this location for up to 30 minutes. End parked alerts before moving.")
       .setPositiveButton("Start",(dialog,which)->send("park",key)).setNegativeButton("Cancel",null).show();
     });
    }
    if(!online)button(root,"Location · "+(draft==null?places[a]:"Selected pin"),false,x->choose(true));
   }
   if(s>1||s==0&&(!online||t.has("matchingPoint")))mount();
   if(s==0&&t.optJSONObject("ad")!=null){
    String state=RideActions.value(t.optJSONObject("ad"),"state");
    if(state.equals("pending")||state.equals("active"))text(root,state.equals("pending")?"Sponsorship pending · See Wallet":"Sponsored · See Wallet",14,lime,true);
   }
   if(s==1||s==5)text(root,s==1?"New request":stages[s],28,white,true);
   JSONObject check=t.optJSONObject("check");
   JSONObject carInfo=driver&&check!=null?check.optJSONObject("vehicle"):t.optJSONObject("vehicleCard");
   if(carInfo!=null&&s==0&&!online){
    LinearLayout description=panel();
    text(description,driver?"Pilot vehicle":"Match this test vehicle",13,lime,true);
    text(description,vehicleSummary(carInfo),16,white,true);
    if(driver&&check!=null){
     text(description,"Sample approval expires "+sampleDate(check.optLong("expires")),13,muted,false);
     if(s==0&&!online){
      showExterior(description,t.optString("photoTag",""));
      button(root,t.isNull("photoTag")?"Add vehicle photo":"Replace vehicle photo",false,x->chooseExterior(check.optInt("revision")));
      if(!t.isNull("photoTag"))button(root,"Remove vehicle photo",false,x->{pictureRevision=check.optInt("revision");uploadExterior(null);});
     }
     if(s==0&&!online)button(root,check.has("draft")?"Resume application":"Change vehicle",false,x->openApplication(check));
    }
   }
   if(driver&&s==0&&online){
    boolean gpsMode="gps".equals(t.optString("matchingSource"));
    text(root,!t.optBoolean("matchingReady",true)?"Waiting for fresh GPS before matching rides.":"Online · Waiting for ride requests",16,white,true);
    text(root,gpsMode?"Current GPS matching · ±"+t.optInt("matchingAccuracy")+" m · Keep this screen open.":"Fixed matching location · Does not follow movement.",13,muted,false);
    text(root,"Passenger browsing is private. Assigned ride offers appear here.",13,muted,false);
   }
   if(liveTrip())liveControls();
   if(s>1&&!t.isNull("partner"))text(root,"Matched with "+t.optString("partner"),16,lime,true);
   if(edit){
    LinearLayout line=row();
    for(int i=0;i<3;i++){final int k=i;TextView choice=button(line,cars[i],false,x->{v=k;n=1;drawPage();});
     choice.setTextSize(12);choice.setCompoundDrawables(null,icon(art[i],0,85,52),null,null);choice.setSelected(v==i);
     if(v==i){GradientDrawable active=round(0xff2b3020,16);active.setStroke(dp(1),lime);choice.setTextColor(lime);choice.setBackground(active);}else choice.setBackground(round(card,16));}
    LinearLayout form=panel();
    field(form,"●   Pickup",draft!=null?"Custom pin":places[a],true);
    field(form,"◎   Destination",places[b],false);
    LinearLayout dual=row();button(dual,"⇅ Swap",false,x->{if(draft!=null){toast("Reset pin to swap landmarks.");return;}int z=a;a=b;b=z;drawPage();});
    button(dual,n+" passenger"+(n==1?"":"s")+"  +",false,x->{n=n%new int[]{4,1,2}[v]+1;drawPage();});
    double km=estimatedKm();
    text(root,a==b&&draft==null?"Choose different stops":"Review road fare before booking",17,lime,true);
   }else if(s!=0){
    LinearLayout summary=panel();
    if(!driver){ImageView car=photo(t.optInt("v"));summary.addView(car,dp(118),dp(65));}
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
   if(s==0||s==5||pendingFee){ /* actions above */ }
   else if(driver==(s>=1&&s<=4)){
    if(!edit||a!=b||draft!=null)button(root,actions[s],true,x->{if(s>0)send(s==1?"accept":"advance",key);});
   }else text(root,driver?"Waiting for passenger":"Waiting for driver",17,white,true);
   if(!pendingFee&&s>=1&&s<=3)button(root,driver&&s==1?"Decline":"Cancel ride",false,x->send(driver&&s==1?"skip":"cancel",key));
   if(edit&&a!=b&&draft==null)button(root,"♡  Save route",false,x->{String route=places[a]+" → "+places[b]+" · "+cars[v]+" · "+n+" pax";saved.put(route,new int[]{a,b,v,n});toast("Saved for this session");});
  }
  if(t!=null&&t.optInt("approved")!=1)button(root,"Switch to Passenger",false,x->changeMode());
  button(root,"Sign out",false,x->{if(busy)return;send("logout",key);});
  text(root,"Test rides only · No paid rides.",13,muted,false);
 }
 void logout(){if(Modes.alerts!=null)Modes.alerts.forget(this);modeProof="";wantMatchingStart=false;stopMatchingWatch();rides.resetMessages();access.clear();cachedPhoto=null;cachedTag="";rides.writing=false;mode="signin";methodIndex=0;saved.clear();stopLive();stopGps();draft=null;t=null;key="";alias="";a=0;b=1;n=1;v=2;drawPage();}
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
 String rideDate(JSONObject ride){
  java.text.SimpleDateFormat fmt=new java.text.SimpleDateFormat("MMM d, yyyy · h:mm a",Locale.US);
  fmt.setTimeZone(TimeZone.getTimeZone("Asia/Manila"));
  return ride.optLong("updated")>0?fmt.format(new Date(ride.optLong("updated")))+" PHT":"Time unavailable";
 }
 String pickupName(JSONObject ride){
  return ride.optBoolean("custom")||ride.optInt("custom")==1?"Custom pickup pin":placeName(ride.optInt("a"));
 }
 void profileSheet(){
  Dialog dlg=new Dialog(this);LinearLayout box=openSheet(dlg,"Profile");
  LinearLayout hero=inset(box,0xff303622);
  text(hero,"DRIVER    /    MATI CITY",12,lime,true);
  text(hero,t.optString("name"),26,white,true);
  text(hero,cars[t.optInt("vehicle")]+"  ·  Test pilot",15,muted,false);
  sheetAction(box,"Earnings",true,x->{dlg.dismiss();history();});
  sheetAction(box,"Wallet",false,x->{dlg.dismiss();wallet();});
  sheetAction(box,driver?"Switch to Passenger":"Switch to Driver",false,x->{dlg.dismiss();changeMode();});
  sheetAction(box,"Sign out",false,x->{if(!busy&&t!=null){dlg.dismiss();send("logout",key);}});
  sheetAction(box,"Done",false,x->dlg.dismiss());
 }
 void walletLine(LinearLayout host,String label,String amount,boolean total){
  LinearLayout line=new LinearLayout(this);line.setGravity(Gravity.CENTER_VERTICAL);line.setOrientation(LinearLayout.HORIZONTAL);
  line.setPadding(dp(12),dp(7),dp(12),dp(7));
  if(total){line.setBackground(round(0xff303a25,14));}
  LinearLayout.LayoutParams outer=new LinearLayout.LayoutParams(-1,-2);outer.topMargin=dp(4);host.addView(line,outer);
  TextView title=text(line,label,14,total?0xffe4f0d6:muted,total);title.setLayoutParams(new LinearLayout.LayoutParams(0,-2,1));
  TextView value=text(line,amount,total?20:16,total?lime:white,true);value.setGravity(Gravity.END|Gravity.CENTER_VERTICAL);value.setMaxWidth(dp(160));value.setLayoutParams(new LinearLayout.LayoutParams(-2,-2));
 }
 int completedWalletRides(){
  JSONArray rows=t.optJSONArray("history");int count=0;
  if(rows!=null)for(int i=0;i<rows.length();i++){JSONObject r=rows.optJSONObject(i);if(r!=null&&r.optInt("s")==6)count++;}
  return count;
 }
 void walletBreakdown(LinearLayout host){
  LinearLayout breakdown=inset(host,card);double total=gross(false);int count=completedWalletRides();double netEarnings=net(false);
  text(breakdown,"Earnings breakdown",18,white,true);
  text(breakdown,"Last 10 rides · "+count+" completed "+(count==1?"ride":"rides"),12,muted,false);
  walletLine(breakdown,"Gross fares",money(total),false);
  walletLine(breakdown,"Commission deducted",money(total-netEarnings),false);
  walletLine(breakdown,"Net earnings",money(netEarnings),true);
 }
 void wallet(){
  if(t==null)return;
  Dialog dlg=new Dialog(this);LinearLayout box=openSheet(dlg,"Wallet");
  text(box,"TEST WALLET",12,lime,true);
  text(box,"Track your commission credits and ride earnings.",13,muted,false);
  LinearLayout hero=inset(box,lime);
  text(hero,"Commission credit",15,dark,true);
  TextView credit=text(hero,money(t.optLong("balance")/100.0),38,dark,true);
  credit.setAutoSizeTextTypeUniformWithConfiguration(24,38,1,android.util.TypedValue.COMPLEX_UNIT_SP);
  credit.setSingleLine(true);
  text(hero,"Available for pilot commission fees and sponsored placement.",13,0xff30391e,false);
  text(hero,"Commission rate · New requests   "+t.optInt("currentRate")+"%",14,dark,true);
  walletBreakdown(box);
  LinearLayout promo=inset(box,card);
  text(promo,"Sponsored placement",18,white,true);
  JSONObject ad=t.optJSONObject("ad");String state=RideActions.value(ad,"state");
  JSONObject capacity=t.optJSONObject("sponsorship"),policy=t.optJSONObject("discoveryPolicy");
  int limit=policy==null?5:policy.optInt("maxActivePerVehicle",5);
  if(capacity!=null)text(promo,capacity.optInt("activeCount")+" / "+limit+" active sponsors · "+cars[t.optInt("vehicle")] +" · Mati City",12,muted,false);
  if(state.equals("active")){
   text(promo,"ACTIVE",12,lime,true);
   java.text.SimpleDateFormat fmt=new java.text.SimpleDateFormat("MMM d, h:mm a",Locale.US);
   fmt.setTimeZone(TimeZone.getTimeZone("Asia/Manila"));
   text(promo,"Active until "+fmt.format(new Date(ad.optLong("ends")))+" PHT.",14,muted,false);
  }else if(state.equals("pending")){
   int position=capacity==null?0:capacity.optInt("queuePosition");
   text(promo,capacity!=null&&!capacity.optBoolean("capacityAvailable")?"WAITING FOR A SLOT":"PENDING ADMIN APPROVAL",12,0xffffe1a2,true);
   text(promo,(position>0?"Queue position "+position+". ":"")+"Your placement has not started and no test credits have been deducted. Activation requires an available slot and Super Admin approval.",13,muted,false);
   sheetAction(promo,"Withdraw sponsorship request",false,x->{dlg.dismiss();rides.sponsorship();});
  }else{
   text(promo,"₱25 · Test credits / 24 hours",22,white,true);
   text(promo,"Optional shared advertising. Requests join a queue; credits are deducted only when a slot is available and Super Admin activates the placement.",13,muted,false);
   sheetAction(promo,"Request sponsored placement",true,x->{dlg.dismiss();rides.sponsorship();});
  }
  text(promo,"One Sponsored · Ad card is shown at a time. Up to "+limit+" active sponsors share your vehicle type across Mati City. Eligible drivers rotate through that space.",12,muted,false);
  text(promo,"Advertising does not change ratings, earned badges or automatic ride assignment. Exposure and bookings are not guaranteed.",12,muted,false);
  LinearLayout notice=inset(box,0xff202522);
  text(notice,"Pilot credits only",14,lime,true);
  text(notice,"Ask Super Admin for test credits. No real payments, transfers or withdrawals.",13,muted,false);
  sheetAction(box,"Done",false,x->dlg.dismiss());
 }
 void history(){
  Dialog dlg=new Dialog(this);LinearLayout box=openSheet(dlg,"Earnings");
  LinearLayout summary=inset(box,lime);
  text(summary,"NET TEST EARNINGS   /   LAST 10 RIDES",12,dark,true);
  text(summary,money(net(false)),36,dark,true);
  walletBreakdown(box);
  text(box,"Ride activity",18,white,true);
  JSONArray rows=t.optJSONArray("history");
  if(rows.length()==0)text(box,"No trips yet.",16,muted,false);
  for(int i=0;i<rows.length();i++){
   JSONObject ride=rows.optJSONObject(i);LinearLayout item=inset(box,card);
   text(item,rideDate(ride)+"  ·  "+ride.optString("ref"),13,muted,false);
   if(ride.optInt("s")!=6){text(item,"Cancelled or expired",14,muted,false);continue;}
   text(item,pickupName(ride)+" → "+destName(ride),17,white,true);
   text(item,ride.optString("method")+"  ·  "+money(ride.optDouble("fare",0))+"   Fee "+ride.optInt("rate")+"%  "+money(fee(ride)),14,muted,false);
   text(item,"Net   "+money(ride.optDouble("fare",0)-fee(ride)),17,lime,true);
  }
  sheetAction(box,"Done",false,x->dlg.dismiss());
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
    PilotAccess.status(c,access);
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
 void send(String op,String id,String target,int amount){
  if(busy){if(!op.equals("get"))toast("Syncing, retry shortly");return;}
  busy=true;JSONObject q=new JSONObject();
  try{if(draft!=null&&(op.equals("online")||op.equals("request")))q.put("pin",draft);
   if(Arrays.asList("request","approvePickup","offerPayment","confirmPayment","promote").contains(op))q.put("idempotencyKey","mw_"+UUID.randomUUID().toString().replace("-",""));
   if(driver&&matchingSample!=null&&System.currentTimeMillis()-matchingSample.optLong("time")<=30000&&
     ((op.equals("online")&&useMatchingFix)||(op.equals("get")&&active&&t!=null&&t.optInt("s")==0&&t.optBoolean("online")&&"gps".equals(t.optString("matchingSource"))&&matchingSample.optLong("time")>t.optLong("matchingAt"))))q.put("matchingFix",matchingSample);
   if(op.equals("park"))q.put("stop","stop".equals(target));
   if(op.equals("online")&&!useMatchingFix)q.put("fixedShift",true);
   useMatchingFix=false;
   q.put("role",driver?"driver":"passenger").put("op",op).put("a",a).put("b",b).put("v",v).put("n",n).put("zone",a).put("locationCount",places.length);

   if(op.equals("request")){
    if(target==null||target.isEmpty()){busy=false;toast("Choose an available driver first.");return;}
    q.put("method",methods[methodIndex]).put("target",target);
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
     syncMatchingWatch();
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
 boolean liveTrip(){JSONObject state=t;int stage=state==null?0:state.optInt("s");return stage>=2&&stage<=4;}
 void stopLive(){
  pendingStart=false;consentRide="";
  stopNavigationSpeech();js("map.track(null)");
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
  findVehicle=button(line,"Recenter",false,x->js("map.focusCar()"));
  updateLive();
 }
 final Runnable refreshLive=new Runnable(){public void run(){if(active){updateLive();h.postDelayed(this,1000);}}};
 void updateLive(){
  if(!liveTrip()||liveStatus==null){getWindow().getDecorView().setKeepScreenOn(false);if(loaded)js("map.track(null)");return;}
  boolean sharing=driver&&t.optString("id").equals(LiveService.ride);
  JSONObject f=t.optJSONObject("live");
  boolean ok=f!=null&&SystemClock.elapsedRealtime()<validUntil;
  if(driver){
   Location fix=sharing?LiveService.navigationLocation(t.optString("id")):null;
   ok=fix!=null;
   if(ok)try{
    long age=Math.max(0,(SystemClock.elapsedRealtimeNanos()-fix.getElapsedRealtimeNanos())/1000000L);
    f=new JSONObject().put("pos",new JSONArray().put(fix.getLatitude()).put(fix.getLongitude())).put("accuracy",fix.getAccuracy()).put("at",fix.getTime()).put("remaining",Math.max(1,30000-age));
    if(fix.hasBearing())f.put("heading",fix.getBearing());
    if(fix.hasSpeed())f.put("speed",fix.getSpeed());
   }catch(Exception ignored){ok=false;}
  }
  getWindow().getDecorView().setKeepScreenOn(active&&sharing&&liveTrip());
  findVehicle.setVisibility(ok?View.VISIBLE:View.GONE);
  if(driver)toggleLive.setText(sharing?"Stop sharing":"Share live GPS");
  liveStatus.setText(sharing?LiveService.message:ok?"● Live GPS · ±"+f.optInt("accuracy")+" m":driver?"GPS sharing is off":"Waiting for driver GPS");
  if(loaded){
   if(ok)try{
    JSONObject copy=new JSONObject(f.toString());if(!driver)copy.put("remaining",Math.max(1,validUntil-SystemClock.elapsedRealtime()));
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
 boolean routeQueryBusy;
 void routeReply(String requestId,JSONObject result,String error){
  js("window.mwRouteReply("+JSONObject.quote(requestId)+","+(result==null?"null":result.toString())+","+JSONObject.quote(error==null?"":error)+")");
 }
 void requestRouting(String requestId,String payload){
  if(requestId==null||!requestId.matches("[A-Za-z0-9-]{1,64}")||payload==null||payload.length()>1024)return;
  if(routeQueryBusy||!active||!driver||!liveTrip()||!loaded){routeReply(requestId,null,"Routing is unavailable.");return;}
  final String session=key,ride=t.optString("id");final int stage=t.optInt("s");
  final JSONObject query=new JSONObject();
  try{
   JSONObject input=new JSONObject(payload);
   String op=input.optString("op","route");
   if("selectRoute".equals(op)){
    int index=input.optInt("index",-1);
    if(!ride.equals(input.optString("id"))||stage!=input.optInt("s")||(stage!=2&&stage!=4)||index<0||index>2){
     routeReply(requestId,null,"Trip changed.");return;
    }
    query.put("op","selectRoute").put("role","driver").put("id",ride).put("s",stage).put("index",index);
   }else{
    String reason=input.optString("reason");
    if(!input.optBoolean("consent")||!ride.equals(input.optString("id"))||stage!=input.optInt("s")||(stage!=2&&stage!=4)||!Arrays.asList("start","refresh","off-route").contains(reason)){
     routeReply(requestId,null,"Trip changed.");return;
    }
    query.put("op","route").put("role","driver").put("id",ride).put("s",stage).put("consent",true).put("reason",reason);
    if(input.has("heading")&&!input.isNull("heading")){
     int heading=input.optInt("heading",-1);
     if(heading>=0&&heading<360)query.put("heading",heading);
    }
   }
  }catch(Exception error){routeReply(requestId,null,"Routing is unavailable.");return;}
  routeQueryBusy=true;
  new Thread(()->{
   HttpURLConnection connection=null;JSONObject result=null;
   try{
    connection=PilotAccess.open(END,access);connection.setRequestMethod("POST");connection.setRequestProperty("Authorization","Bearer "+session);
    connection.setConnectTimeout(9000);connection.setReadTimeout(10000);connection.setInstanceFollowRedirects(false);connection.setDoOutput(true);connection.setRequestProperty("Content-Type","application/json");
    try(OutputStream out=connection.getOutputStream()){out.write(query.toString().getBytes("UTF-8"));}
    if(PilotAccess.status(connection,access)!=200)throw new IOException();
    try(InputStream in=connection.getInputStream();ByteArrayOutputStream body=new ByteArrayOutputStream()){
     byte[] chunk=new byte[8192];int count;
     while((count=in.read(chunk))!=-1){if(body.size()+count>1048576)throw new IOException();body.write(chunk,0,count);}
     result=new JSONObject(body.toString("UTF-8"));
    }
   }catch(Exception ignored){}
   finally{if(connection!=null)connection.disconnect();}
   final JSONObject response=result;
   runOnUiThread(()->{
    routeQueryBusy=false;
    if(isDestroyed())return;
    if(!active||!session.equals(key)||!liveTrip()||!ride.equals(t.optString("id"))||stage!=t.optInt("s"))routeReply(requestId,null,"Trip changed.");
    else routeReply(requestId,response,response==null?"Could not update the road route.":"");
   });
  }).start();
 }
 void js(String code){if(loaded&&!isDestroyed())web.evaluateJavascript(code,null);}
 void position(boolean fit){
  if(t==null||t.optInt("s")==6){js("map.guide(null)");return;}
  boolean edit=editable();
  JSONObject trip=t.optJSONObject("trip");
  js("map.guide("+(liveTrip()&&trip!=null?trip.toString():"null")+")");
  if(t.optInt("s")==0&&t.optBoolean("online")){
   JSONArray point=t.optJSONArray("matchingPoint");
   if(point!=null)js("map.show(0,null,"+point+",false,"+fit+")");
   return;
  }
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
    @JavascriptInterface public void route(String requestId,String payload){runOnUiThread(()->requestRouting(requestId,payload));}
    @JavascriptInterface public boolean voiceAvailable(){return navigationSpeechReady;}
    @JavascriptInterface public void configureVoice(boolean enabled,float volume,String rideId){
     if(t!=null&&t.optString("id").equals(rideId)){LiveService.voiceRide=enabled?rideId:"";LiveService.volume=Math.max(.1f,Math.min(1f,volume));}
    }
    @JavascriptInterface public void arrivalSpoken(String leg,int level){LiveService.spoken.put(leg,level);}
    @JavascriptInterface public boolean speaking(){return navigationSpeech!=null&&navigationSpeech.isSpeaking();}
    @JavascriptInterface public boolean speak(String message,String rideId,int stage){return speakNavigation(message,rideId,stage);}
    @JavascriptInterface public void stopSpeaking(){stopNavigationSpeech();}
    @JavascriptInterface public boolean startNavigation(){
     JSONObject state=t;
     if(!active||isDestroyed()||!driver||state==null||state.optInt("s")<2||state.optInt("s")>4)return false;
     if(state.optString("id").equals(LiveService.ride))return true;
     final String requestedRide=state.optString("id");
     runOnUiThread(()->{if(active&&liveTrip()&&requestedRide.equals(t.optString("id"))&&!requestedRide.equals(LiveService.ride))askLive();});
     return false;
    }
   },"Mati");
   web.setWebViewClient(new WebViewClient(){
    public boolean shouldOverrideUrlLoading(WebView w,WebResourceRequest r){return true;}
    public WebResourceResponse shouldInterceptRequest(WebView w,WebResourceRequest r){
     android.net.Uri uri=r.getUrl();
     if("https".equals(uri.getScheme())&&"tiles.openfreemap.org".equals(uri.getHost()))return null;
     if("https".equals(uri.getScheme())&&"local.mati.invalid".equals(uri.getHost())){
      if("/navigation".equals(uri.getPath()))return access.navigation(uri,key,"driver");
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
   web.loadUrl("https://local.mati.invalid/map.html");
  }
  web.setClipToOutline(true);web.setBackground(round(0xff192a2c,20));
  int screenHeight=getResources().getConfiguration().screenHeightDp;
  LinearLayout.LayoutParams mapSize=new LinearLayout.LayoutParams(-1,dp(liveTrip()?Math.max(280,screenHeight-(expanded?120:195)):(expanded?Math.max(330,screenHeight-160):320)));mapSize.topMargin=dp(8);root.addView(web,mapSize);
  web.post(()->position(liveTrip()));
  LinearLayout tools=row();
  if(editable()){
   button(tools,"Use GPS",false,x->gps());
   button(tools,"Reset pin",false,x->{stopGps();draft=null;drawPage();});
  }
  button(tools,"Fit pins",false,x->position(true));
  button(tools,expanded?"Reduce":"Expand",false,x->{expanded=!expanded;drawPage();});
  for(int j=0;j<tools.getChildCount();j++)((TextView)tools.getChildAt(j)).setTextSize(12);
  note=text(root,t.optInt("s")==0&&t.optBoolean("online")?"A · Your matching location":(pin()==null?"A · Pickup":"A · "+pin().optDouble(0)+", "+pin().optDouble(1))+"    B · Destination"+(editable()?"\nTap or drag A to choose pickup.":""),13,muted,false);
 }
 LocationListener matchingListener;
 JSONObject matchingSample;
 boolean wantMatchingStart,useMatchingFix;
 int matchingTicket;
 void chooseMatchingMode(){
  if(busy||!editable())return;
  new AlertDialog.Builder(this).setTitle("Go online").setMessage("Use current GPS for nearby ride matching while this screen is open. Your exact idle location is not shown to passengers. With push enabled, a fixed location keeps you available there for 30 minutes after closing. Go offline before leaving.")
   .setPositiveButton("Use current GPS",(dialog,which)->{wantMatchingStart=true;startMatchingWatch();})
   .setNeutralButton("Use selected location",(dialog,which)->{wantMatchingStart=false;stopMatchingWatch();useMatchingFix=false;if(editable())send("online",key);})
   .setNegativeButton("Cancel",null).show();
 }
 void stopMatchingWatch(){
  matchingTicket++;matchingSample=null;useMatchingFix=false;
  if(matchingListener!=null){try{((LocationManager)getSystemService(LOCATION_SERVICE)).removeUpdates(matchingListener);}catch(Exception ignored){}matchingListener=null;}
 }
 boolean matchingGPSActive(){return active&&driver&&t!=null&&t.optInt("s")==0&&t.optBoolean("online")&&"gps".equals(t.optString("matchingSource"));}
 void syncMatchingWatch(){
  if(wantMatchingStart)return;
  if(!matchingGPSActive()){stopMatchingWatch();return;}
  if(matchingListener==null)startMatchingWatch();
 }
 void matchingUnavailable(){
  boolean starting=wantMatchingStart;wantMatchingStart=false;stopMatchingWatch();
  if(starting&&active&&editable())new AlertDialog.Builder(this).setTitle("Current GPS unavailable")
   .setMessage("Try again for an accurate location, or deliberately use your selected fixed location.")
   .setPositiveButton("Use selected location",(dialog,which)->{if(editable())send("online",key);})
   .setNegativeButton("Cancel",null).show();
 }
 void startMatchingWatch(){
  if(!active||!driver||(!wantMatchingStart&&!matchingGPSActive())||matchingListener!=null)return;
  if(checkSelfPermission("android.permission.ACCESS_COARSE_LOCATION")!=0){
   if(wantMatchingStart)requestPermissions(new String[]{"android.permission.ACCESS_FINE_LOCATION","android.permission.ACCESS_COARSE_LOCATION"},27);
   return;
  }
  LocationManager lm=(LocationManager)getSystemService(LOCATION_SERVICE);
  final int generation=++matchingTicket;
  matchingListener=new LocationListener(){
   public void onLocationChanged(Location loc){
    if(generation!=matchingTicket||!active||(!wantMatchingStart&&!matchingGPSActive()))return;
    double lat=loc.getLatitude(),lon=loc.getLongitude();float accuracy=loc.getAccuracy();long now=System.currentTimeMillis(),at=loc.getTime();
    if(!RideActions.inMati(lat,lon)||!loc.hasAccuracy()||!Float.isFinite(accuracy)||accuracy<0||accuracy>100||at<now-30000||at>now+5000)return;
    try{matchingSample=new JSONObject().put("pos",new JSONArray().put(Math.round(lat*10000)/10000.0).put(Math.round(lon*10000)/10000.0)).put("accuracy",Math.ceil(accuracy)).put("time",at);}catch(Exception ignored){return;}
    if(wantMatchingStart&&!busy&&editable()){
     wantMatchingStart=false;useMatchingFix=true;send("online",key);
    }
   }
   public void onStatusChanged(String provider,int state,Bundle extras){}
   public void onProviderEnabled(String provider){
    if(generation!=matchingTicket||!active||!("gps".equals(provider)||"network".equals(provider)))return;
    if(checkSelfPermission("android.permission.ACCESS_COARSE_LOCATION")==0)try{lm.requestLocationUpdates(provider,10000,0,this,Looper.getMainLooper());}catch(Exception ignored){}
   }
   public void onProviderDisabled(String provider){}
  };
  boolean found=false;
  for(String provider:new String[]{"gps","network"})try{if(lm.isProviderEnabled(provider)){lm.requestLocationUpdates(provider,10000,0,matchingListener,Looper.getMainLooper());found=true;}}catch(Exception ignored){}
  if(!found){matchingUnavailable();return;}
  if(wantMatchingStart)h.postDelayed(()->{if(generation==matchingTicket&&wantMatchingStart)matchingUnavailable();},15000);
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
    if(note!=null)note.append("  GPS "+RideActions.gpsQuality(p.getAccuracy())+" ±"+Math.round(p.getAccuracy())+" m");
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
  if(code==27){if(checkSelfPermission("android.permission.ACCESS_COARSE_LOCATION")==0){if(active)startMatchingWatch();}else matchingUnavailable();return;}
  if(code==20){if(checkSelfPermission("android.permission.ACCESS_FINE_LOCATION")==0)checkNotifications();else toast("Precise GPS permission needed to share.");return;}
  if(code==21){beginLive();return;}
  if(code==7&&checkSelfPermission("android.permission.ACCESS_COARSE_LOCATION")==0)gps();else toast("Location unavailable. Tap the map or choose a landmark.");
 }
 protected void onDestroy(){active=false;wantMatchingStart=false;stopMatchingWatch();access.close();rides.closeChat();h.removeCallbacksAndMessages(null);if(enrollment!=null)enrollment.dismiss();stopGps();stopNavigationSpeech();navigationSpeechReady=false;if(navigationSpeech!=null){navigationSpeech.shutdown();navigationSpeech=null;}if(web!=null){loaded=false;root.removeView(web);web.destroy();}super.onDestroy();}
}
