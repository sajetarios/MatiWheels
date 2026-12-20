package ph.matiwheels;

import android.app.*;
import android.content.Intent;
import android.widget.*;
import android.graphics.*;
import android.graphics.drawable.*;
import android.view.*;
import android.text.SpannableString;
import android.text.style.*;
import java.util.UUID;
import org.json.JSONObject;

// No credentials in intents, preferences or saved instance state.
final class Modes {
 interface Alerts {
  void mount(Activity a,LinearLayout root,String key,String role,JSONObject state);
  void forget(Activity a);
  void register(Activity a,String key,String role);
 }
 static Alerts alerts;
 static String alertTarget="",intent="";
 static void tap(Intent i){
  if(i.hasExtra("alertTarget")){
   alertTarget=i.getStringExtra("alertTarget");intent=i.getStringExtra("alertIntent");
   i.removeExtra("alertTarget");
  }
 }
 private static String nonce;
 private static JSONObject pending;
 static void open(Activity from,JSONObject data) {
  nonce=UUID.randomUUID().toString();
  pending=data;
  String name=from.getClass().getSimpleName().equals("Main")?"OtherMain":"Main";
  from.startActivity(new Intent().setClassName(from,"ph.matiwheels."+name).putExtra("handoff",nonce));
  from.finish();
 }
 static JSONObject take(Activity owner) {
  if(nonce==null||!nonce.equals(owner.getIntent().getStringExtra("handoff")))return null;
  JSONObject result=pending;
  nonce=null;pending=null;
  return result;
 }
 interface Submit { void send(JSONObject payload); }
 static void choose(Activity owner,JSONObject payload,Submit submit) {
  new AlertDialog.Builder(owner).setTitle("How are you travelling?")
   .setItems(new String[]{"I want to ride","I want to drive"},(dialog,index)->{
    try{payload.put("choice",index==0?"passenger":"driver");submit.send(payload);}
    catch(Exception e){dialog.dismiss();}
   }).setNegativeButton("Cancel",null).show();
 }
 static void change(Activity owner, boolean driver, String proof, Submit submit) {
  String target=driver?"Passenger":"Driver";
  EditText input=new EditText(owner);
  input.setInputType(129);input.setHint(target+" password");
  AlertDialog.Builder box=new AlertDialog.Builder(owner).setTitle("Switch to "+target+"?");
  String message=driver?"Switching takes you offline. ":"";
  if(proof.isEmpty()){
   message+="Verify the other profile on the same mobile number once per session.";
   box.setView(input);
  }else message+="Your linked profile is ready.";
  box.setMessage(message).setNegativeButton("Cancel",null).setPositiveButton("Switch",(d,i)->{
   try{
    JSONObject payload=new JSONObject().put("op","switchMode").put("role",driver?"driver":"passenger")
     .put("proof",proof).put("password",input.getText().toString());
    input.setText("");submit.send(payload);
   }catch(Exception e){d.dismiss();}
  }).show();
 }
}

// Shared by the two activities, including after a mode switch.
final class Wordmark {
 static void apply(android.widget.TextView view) {
  String label=view.getText().toString();
  int start=label.indexOf("MatiWheels");
  if(start<0)return;
  android.text.SpannableString styled=new android.text.SpannableString(label);
  int flags=android.text.Spanned.SPAN_EXCLUSIVE_EXCLUSIVE;
  styled.setSpan(new android.text.style.StyleSpan(android.graphics.Typeface.BOLD_ITALIC),start,start+10,flags);
  styled.setSpan(new android.text.style.ForegroundColorSpan(0xfffafafa),start,start+4,flags);
  styled.setSpan(new android.text.style.ForegroundColorSpan(0xffebff68),start+4,start+10,flags);
  view.setLetterSpacing(-.03846f);
  view.setText(styled);
 }
}

// One native welcome layout for both launcher packages and both activities.
final class WelcomeScreen {
 private final Activity owner;
 private final LinearLayout root;
 private final int width,height;
 private final int dark=0xff101112,lime=0xffe5fc54;
 private int dp(float x){return Math.round(x*owner.getResources().getDisplayMetrics().density);}
 private int clamp(float x,int min,int max){return Math.max(min,Math.min(max,Math.round(x)));}
 private GradientDrawable round(int color,int radius){
  GradientDrawable shape=new GradientDrawable();
  shape.setColor(color);shape.setCornerRadius(dp(radius));return shape;
 }
 private TextView label(String value,int size,int color){
  TextView v=new TextView(owner);v.setIncludeFontPadding(false);
  v.setText(value);v.setTextSize(size);v.setTextColor(color);return v;
 }
 WelcomeScreen(Activity activity,LinearLayout host,Drawable wheel,Drawable car,Runnable signup,Runnable signin){
  owner=activity;root=host;
  android.content.res.Configuration config=owner.getResources().getConfiguration();
  width=Math.min(config.screenWidthDp,560);height=config.screenHeightDp;
  int inset=clamp(width*.06f,20,36);
  int side=dp(inset+Math.max(0,config.screenWidthDp-width)/2);
  root.setPadding(side,dp(height<=640?14:clamp(height*.04f,19,42)),side,dp(10));
  int size=clamp(width*.056f,20,25);
  TextView brand=label("MatiWheels",size,0xfffafafa);
  Wordmark.apply(brand);brand.setGravity(Gravity.CENTER_VERTICAL);
  wheel.setBounds(0,0,dp(size*1.7f),dp(size));
  brand.setCompoundDrawables(wheel,null,null,null);
  brand.setCompoundDrawablePadding(dp(size*.36f));
  brand.setBackground(round(dark,48));
  brand.setPadding(dp(size*.6f),dp(size*.39f),dp(size*.76f),dp(size*.39f));
  root.addView(brand,-2,-2);

  TextView title=label("Ride or drive\nin Mati City.",clamp(Math.min(width*.12f,height*.069f),34,64),0xff111313);
  title.setTypeface(Typeface.DEFAULT_BOLD);title.setLetterSpacing(-.048f);
  title.setLineSpacing(0,.94f);
  SpannableString words=new SpannableString(title.getText());
  words.setSpan(new ForegroundColorSpan(0xff839600),words.length()-1,words.length(),33);
  title.setText(words);
  title.setPadding(0,dp(height<=640?18:clamp(height*.06f,24,60)),0,dp(10));
  root.addView(title,-1,-2);

  // Draw the original artwork at its natural ratio, with the same right crop as the PWA.
  View hero=new View(owner){
   final Paint paint=new Paint(Paint.ANTI_ALIAS_FLAG);
   protected void onDraw(Canvas canvas){
    float w=getWidth(),h=getHeight(),area=w-2*side;
    float cx=side+area*.68f,cy=h*.5f,d=Math.min(h,dp(510));
    paint.setStyle(Paint.Style.FILL);paint.setColor(0xffedf5cd);
    canvas.drawCircle(cx,cy,d*.375f,paint);
    paint.setStyle(Paint.Style.STROKE);paint.setStrokeWidth(Math.max(1,dp(1)*.6f));
    paint.setColor(0xffdbe5bb);canvas.drawCircle(cx,cy,d*.418f,paint);
    paint.setColor(0xffe4eaca);canvas.drawCircle(cx,cy,d*.462f,paint);
    int art=Math.round(Math.min(Math.min(area*1.45f,dp(height*.76f)),h*2));
    int y=Math.round(cy-art*.25f);
    car.setBounds(side,y,side+art,y+art/2);car.draw(canvas);
   }
  };
  hero.setContentDescription("MatiWheels vehicle illustration");
  hero.setMinimumHeight(dp(155));
  LinearLayout.LayoutParams space=new LinearLayout.LayoutParams(-1,-2,1);
  space.setMargins(-side,0,-side,dp(10));root.addView(hero,space);
  slideToStart(signup);
  TextView sign=label("Already have an account? Sign in",14,0xff555953);
  SpannableString link=new SpannableString(sign.getText());
  int start=link.length()-7;
  link.setSpan(new StyleSpan(Typeface.BOLD),start,link.length(),33);
  link.setSpan(new ForegroundColorSpan(dark),start,link.length(),33);
  sign.setText(link);sign.setGravity(Gravity.CENTER);sign.setMinHeight(dp(50));
  sign.setOnClickListener(v->signin.run());root.addView(sign,-1,-2);
 }
  void slideToStart(Runnable next){
   FrameLayout track=new FrameLayout(owner);
   track.setBackground(round(lime,34));root.addView(track,-1,dp(68));
   TextView label=new TextView(owner);label.setText("Slide to get started");label.setTextColor(dark);label.setTextSize(clamp(width*.04f,14,17));label.setTypeface(Typeface.DEFAULT_BOLD);label.setGravity(Gravity.CENTER);label.setPadding(dp(64),0,dp(48),0);
   track.addView(label,new FrameLayout.LayoutParams(-1,-1));
   TextView thumb=new TextView(owner);thumb.setText("→");thumb.setTextColor(lime);thumb.setTextSize(28);thumb.setGravity(Gravity.CENTER);thumb.setBackground(round(dark,28));
   FrameLayout.LayoutParams p=new FrameLayout.LayoutParams(dp(54),dp(54),Gravity.START|Gravity.CENTER_VERTICAL);p.leftMargin=dp(6);track.addView(thumb,p);
   label.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);thumb.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
   track.setContentDescription("Slide to get started");track.setFocusable(true);
   track.setOnClickListener(x->next.run());
   final float[] down={0};final boolean[] dragging={false};
   track.setOnTouchListener((view,event)->{
    float x=event.getX();
    switch(event.getActionMasked()){
     case MotionEvent.ACTION_DOWN:
      dragging[0]=x<=dp(70);down[0]=x;
      if(dragging[0])track.getParent().requestDisallowInterceptTouchEvent(true);
      return true;
     case MotionEvent.ACTION_MOVE:
      if(dragging[0])thumb.setTranslationX(Math.max(0,Math.min(track.getWidth()-thumb.getWidth()-dp(12),x-down[0])));
      return true;
     case MotionEvent.ACTION_UP:
      boolean complete=dragging[0]&&x-down[0]>=Math.max(1,track.getWidth()-thumb.getWidth()-dp(12))*.90f;
      dragging[0]=false;track.getParent().requestDisallowInterceptTouchEvent(false);thumb.setTranslationX(0);
      if(complete)next.run();return true;
     case MotionEvent.ACTION_CANCEL:
      dragging[0]=false;track.getParent().requestDisallowInterceptTouchEvent(false);thumb.setTranslationX(0);return true;
     default:return true;
    }
   });
  }
}
