package ph.matiwheels;

import android.app.AlertDialog;
import android.graphics.Color;
import android.text.InputType;
import android.widget.*;
import android.view.View;
import org.json.*;
import java.util.Locale;

/** The server owns eligibility, fare and settlement. No speculative changes to the trip. */
final class RideActions {
 final Main m;
 RideActions(Main owner) { m=owner; }

 static JSONObject fields(Object... pairs) {
  try {
   JSONObject out=new JSONObject();
   for(int i=0;i<pairs.length;i+=2)out.put((String)pairs[i],pairs[i+1]);
   return out;
  } catch(JSONException e) {throw new IllegalArgumentException(e);}
 }
 static boolean flag(JSONObject data,String name){
  return data!=null && (data.optBoolean(name)||data.optInt(name)==1);
 }
 static String value(JSONObject data,String name){
  return data==null||data.isNull(name)?"":data.optString(name).trim();
 }
 static String badge(JSONObject car){
  return badge(car,false);
 }
 static String badge(JSONObject car,boolean paidPlacement){
  if(car==null)return "";
  // A lifetime average cannot prove a month of consistently high reviews.
  String earned=flag(car,"monthlyTopRated")?"Top rated · 30 days":"";
  return paidPlacement?"Sponsored · Ad"+(earned.isEmpty()?"":"\n"+earned):earned;
 }
 static JSONArray discoveryRows(JSONObject data,boolean monthly){
  JSONArray out=new JSONArray(),rows=data==null?null:data.optJSONArray(monthly?"monthlyTopRated":"sponsored");
  if(rows==null)return out;
  java.util.HashSet<String> seen=new java.util.HashSet<>();
  for(int i=0;i<rows.length();i++){
   JSONObject car=rows.optJSONObject(i);String ref=value(car,"ref");
   if(ref.isEmpty()||!flag(car,monthly?"monthlyTopRated":"sponsored")||!seen.add(ref))continue;
   out.put(car);
   // The server selects the ad. Never reconstruct paid placement from choices.
   if(!monthly)break;
  }
  return out;
 }
 static String driverLine(JSONObject car){
  if(car==null)return "Driver unavailable";
  String rating=car.optInt("votes")>0?"★ "+car.optString("rating")+" ("+car.optInt("votes")+")":"New driver";
  return value(car,"driver")+"  ·  "+rating+"  ·  Online"+(flag(car,"preferred")?"  ·  Preferred":flag(car,"previous")?"  ·  Previous driver":"");
 }
 static JSONArray parseLocations(String source) throws JSONException {
  int start=source.indexOf('[');
  if(start<0)throw new JSONException("Missing locations array");
  int nlEnd=source.indexOf("\n];",start);
  int close=nlEnd>=0?nlEnd+1:source.indexOf("];",start);
  if(close<0)close=source.lastIndexOf(']');
  if(close<=start)throw new JSONException("Unterminated locations array");
  return new JSONArray(source.substring(start,close+1));
 }
 static String gpsQuality(float accuracy){
  if(!Float.isFinite(accuracy)||accuracy<0)return "Weak";
  if(accuracy<=15f)return "Strong";
  if(accuracy<=35f)return "Good";
  if(accuracy<=65f)return "Fair";
  return "Weak";
 }
 static String navigationUrl(JSONObject trip,double[][] stops){
  if(trip==null||value(trip,"id").isEmpty()||trip.optInt("s")<2||trip.optInt("s")>4)return "";
  boolean pickup=trip.optInt("s")==2;
  org.json.JSONArray point=pickup?trip.optJSONArray("pin"):trip.optJSONArray("destPin");
  int index=trip.optInt(pickup?"a":"b",-1);
  double lat,lon;
  if(point!=null){
   if(point.length()!=2)return "";
   lat=point.optDouble(0,Double.NaN);lon=point.optDouble(1,Double.NaN);
  }else{
   if(stops==null||index<0||index>=stops.length||stops[index].length!=2)return "";
   lat=stops[index][0];lon=stops[index][1];
  }
  if(!Double.isFinite(lat)||!Double.isFinite(lon)||!RideActions.inMati(lat,lon))return "";
  return "https://waze.com/ul?ll="+Double.toString(lat)+"%2C"+Double.toString(lon)+"&navigate=yes&utm_source=matiwheels";
 }
 boolean writing;
 void change(String op,JSONObject fields,Runnable done){
  if(writing||m.busy){m.toast("Syncing. Please try again.");return;}
  writing=true;
  m.fleet(op,fields,(reply,pic)->{
   writing=false;
   if(reply==null||reply.has("error")){m.toast(reply==null?"Could not save. Refresh and check your connection.":reply.optString("error"));return;}
   done.run();
   if(!m.busy)m.send("get",m.key);
  });
 }
 void sponsorship(){
  if(m.t==null||!m.driver)return;
  JSONObject ad=m.t.optJSONObject("ad");
  String state=value(ad,"state");
  if("active".equals(state)){
   new AlertDialog.Builder(m).setTitle("Sponsored placement")
    .setMessage("Your placement shares one labeled advertising space with other eligible sponsors. It does not change ratings, earned recognition or automatic ride assignment. Exposure and bookings are not guaranteed.")
    .setPositiveButton("Done",null).show();
  }else if("pending".equals(state)){
   new AlertDialog.Builder(m).setTitle("Withdraw pending request?")
    .setMessage("No test credits have been deducted. Your placement begins only after an available slot and Super Admin approval.")
    .setNegativeButton("Keep",null).setPositiveButton("Withdraw",(e,j)->change("withdrawAd",fields(),()->m.toast("Request withdrawn"))).show();
  }else{
   JSONObject policy=m.t.optJSONObject("discoveryPolicy");
   int limit=policy==null?5:policy.optInt("maxActivePerVehicle",5);
   new AlertDialog.Builder(m).setTitle("Sponsored placement")
    .setMessage("Request 24 hours of shared advertising for ₱25 in test credits. One Sponsored · Ad card is shown at a time. Up to "+limit+" active sponsors share your vehicle type across Mati City. Requests wait for a slot and Super Admin approval; credit is deducted only when activated. Ratings, earned badges and automatic ride assignment are unaffected. Exposure and bookings are not guaranteed.")
    .setNegativeButton("Cancel",null).setPositiveButton("Request · ₱25",(e,j)->change("promote",fields("amount",25),()->m.toast("Sent for admin approval"))).show();
  }
 }
 boolean same(String id,int fare,int extra){
  JSONObject tr=m.t;
  boolean ok=tr!=null&&tr.optInt("s")==1&&flag(tr,"direct")&&!id.isEmpty()&&id.equals(value(tr,"id"))
    &&fare==tr.optInt("fare")&&extra==tr.optInt("extra");
  if(!ok)m.toast("This offer changed. Review the current ride.");
  return ok;
 }
 void propose(String id,int base){
  EditText input=new EditText(m);input.setHint("₱1–₱100");input.setInputType(InputType.TYPE_CLASS_NUMBER);
  input.setSingleLine(true);
  AlertDialog prompt=new AlertDialog.Builder(m).setTitle("Extra pickup charge")
   .setMessage("Pickup is over 5 km away. Enter whole test pesos. The passenger must approve the new total.")
   .setView(input).setNegativeButton("Cancel",null).setPositiveButton("Review",null).show();
  prompt.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v->{
   String raw=input.getText().toString().trim();
   if(!raw.matches("[1-9][0-9]?|100")){input.setError("Enter ₱1–₱100");return;}
   int extra=Integer.parseInt(raw);prompt.dismiss();
   if(!same(id,base,0))return;
   new AlertDialog.Builder(m).setTitle("Send pickup offer?").setMessage(amounts(base,extra)+"\n\nPassenger approval confirms this ride.")
    .setNegativeButton("Back",null).setPositiveButton("Send offer",(d,k)->{
     if(same(id,base,0)&&flag(m.t,"canQuote"))m.send("proposePickup",m.key,null,extra);
    }).show();
  });
 }
 String amounts(int base,int extra){
  return "Base fare    "+m.money(base)+"\nExtra pickup    +"+m.money(extra)+"\nRevised total    "+m.money(base+extra);
 }
 // Return true to replace ordinary accept/advance controls while consent is outstanding.
 AlertDialog chat, consent, empty;
 LinearLayout phoneActions;
 static boolean available(JSONObject trip){
  return trip!=null&&trip.optInt("s")>=2&&trip.optInt("s")<=5&&!value(trip,"id").isEmpty();
 }
 void messages(){
  if(available(m.t)){unreadCount();openChat(value(m.t,"id"));return;}
  empty=new AlertDialog.Builder(m).setTitle("Messages")
    .setMessage((m.t.optInt("s")==1?"Waiting for acceptance.":"No active chat.")+" Chat opens when a ride is accepted and clears when it ends.")
    .setPositiveButton("Done",null).show();
 }
 String chatId="", version="";
 long seen;
 LinearLayout thread;
 ScrollView scroll;
 TextView sharing, hint;
 void closeChat(){
  if(empty!=null){empty.dismiss();empty=null;}
  phoneActions=null;
  if(consent!=null)consent.dismiss();
  if(chat!=null)chat.dismiss();
  consent=chat=null;
  chatId=version="";
  thread=null;scroll=null;sharing=hint=null;
 }
 void syncChat(){
  if(empty!=null&&(m.t==null||available(m.t)||!empty.isShowing())){empty.dismiss();empty=null;}
  if(chat==null)return;
  JSONObject trip=m.t;
  if(trip==null||!chatId.equals(value(trip,"id"))||trip.optInt("s")<2||trip.optInt("s")>5){closeChat();return;}
  phoneActions.removeAllViews();
  phoneButtons(phoneActions,trip);
  sharing.setText(flag(trip,"sharingNumber")?"Stop sharing my number":"Share my number for calls & SMS");
  hint.setText(value(trip,"contact").isEmpty()?"Call and SMS appear when your match shares a number.":"Carrier rates may apply. Calls and texts can reveal your number.");
  JSONArray messages=trip.optJSONArray("messages");
  if(messages==null)messages=new JSONArray();
  if(messages.toString().equals(version))return;
  version=messages.toString();
  thread.removeAllViews();
  if(messages.length()==0)m.text(thread,"Coordinate pickup here. Chat clears when the ride closes.",15,m.muted,false);
  for(int i=0;i<messages.length();i++){
   JSONObject msg=messages.optJSONObject(i);
   boolean mine=m.driver=="driver".equals(value(msg,"from"));
   long at=msg.optLong("at");
   if(!mine)seen=at;
   String time=android.text.format.DateFormat.getTimeFormat(m).format(new java.util.Date(at));
   TextView bubble=m.text(thread,msg.optString("text")+"\n"+time,15,mine?m.dark:m.white,false);
   bubble.setBackground(m.round(mine?m.lime:m.card,16));
   bubble.setPadding(m.dp(12),m.dp(8),m.dp(12),m.dp(8));
   LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(-2,-2);
   lp.gravity=mine?android.view.Gravity.END:android.view.Gravity.START;
   lp.setMargins(mine?m.dp(32):0,m.dp(4),mine?0:m.dp(32),0);
   bubble.setLayoutParams(lp);
  }
  ScrollView log=scroll;
  log.post(()->log.fullScroll(View.FOCUS_DOWN));
 }
 void openChat(String id){
  closeChat();
  if(!available(m.t)||!id.equals(value(m.t,"id")))return;
  chatId=id;
  LinearLayout body=new LinearLayout(m);
  body.setOrientation(LinearLayout.VERTICAL);
  body.setBackgroundColor(m.dark);
  int pad=m.dp(12);
  body.setPadding(pad,pad,pad,pad);
  phoneActions=new LinearLayout(m);
  body.addView(phoneActions);
  scroll=new ScrollView(m);
  thread=new LinearLayout(m);
  thread.setOrientation(LinearLayout.VERTICAL);
  scroll.addView(thread);
  body.addView(scroll,-1,m.dp(194));
  LinearLayout compose=new LinearLayout(m);
  body.addView(compose);
  EditText input=new EditText(m);
  input.setHint("Message…");input.setTextColor(m.white);input.setHintTextColor(m.muted);
  input.setSingleLine(true);
  input.setFilters(new android.text.InputFilter[]{new android.text.InputFilter.LengthFilter(400)});
  compose.addView(input,new LinearLayout.LayoutParams(0,-2,2));
  m.button(compose,"Send",true,v->{
   String text=input.getText().toString().trim();
   if(!text.isEmpty())change("message",fields("id",id,"text",text),()->{
    if(input.getText().toString().trim().equals(text))input.setText("");
   });
  });
  LinearLayout controls=new LinearLayout(m);
  body.addView(controls);
  sharing=m.button(controls,"Share number",false,v->{
   if(flag(m.t,"sharingNumber")){change("shareNumber",fields("id",id,"text",""),()->{});return;}
   EditText phone=new EditText(m);
   phone.setInputType(InputType.TYPE_CLASS_PHONE);phone.setHint("Sign-in mobile number");
   consent=new AlertDialog.Builder(m).setTitle("Share your number?")
    .setMessage("Your match can save it. Calls and SMS may reveal your number and incur carrier charges.")
    .setView(phone).setNegativeButton("Cancel",null).setPositiveButton("Share",(d,i)->{
     String number=phone.getText().toString().trim();
     if(!number.isEmpty())change("shareNumber",fields("id",id,"text",number),()->{});
    }).show();
  });
  hint=m.text(body,"",13,m.muted,false);
  chat=new AlertDialog.Builder(m).setTitle(value(m.t,"partner")).setView(body).setPositiveButton("Done",null).create();
  chat.setOnDismissListener(dialog->{if(chat==dialog){closeChat();if(!m.isDestroyed())m.drawPage();}});
  chat.show();
  syncChat();
 }
 void launchContact(String number,boolean call){
  try{
   m.startActivity(new android.content.Intent(call?android.content.Intent.ACTION_DIAL:android.content.Intent.ACTION_SENDTO,
    android.net.Uri.parse((call?"tel:":"smsto:")+number)));
  }catch(android.content.ActivityNotFoundException e){m.toast("No compatible phone app installed.");}
 }
 String unreadRide="";
 int unreadCount(){
  JSONObject tr=m.t;
  String id=tr!=null&&tr.optInt("s")>=2&&tr.optInt("s")<=5?value(tr,"id"):"";
  if(!unreadRide.equals(id)){unreadRide=id;seen=0;}
  if(id.isEmpty())return 0;
  JSONArray rows=tr.optJSONArray("messages");int count=0;
  if(rows!=null)for(int i=0;i<rows.length();i++){
   JSONObject msg=rows.optJSONObject(i);
   if(msg!=null&&m.driver!="driver".equals(value(msg,"from"))&&msg.optLong("at")>seen)count++;
  }
  return count;
 }
 void resetMessages(){closeChat();seen=0;unreadRide="";}
 void contactControls(JSONObject trip){
  LinearLayout row=m.row();
  boolean unread=unreadCount()>0;
  m.button(row,unread?"New message":"Chat",unread,v->openChat(value(trip,"id")));
  phoneButtons(row,trip);
 }
 void phoneButtons(LinearLayout row,JSONObject trip){
  String number=value(trip,"contact");
  if(number.matches("[+]639[0-9]{9}")){
   m.button(row,"Call",false,v->launchContact(number,true));
   m.button(row,"SMS",false,v->launchContact(number,false));
  }
 }
 String lastCheck="";
 void reportSafety(String id,String check){
  if(!id.equals(value(m.t,"id")))return;
  boolean sos=check.isEmpty();
  m.toast("Sending…");
  m.fleet(sos?"sos":"safe",fields("id",id,"caseId",check),(reply,picture)->{
   if(!flag(reply,"received")){
    m.toast("Delivery unconfirmed. Retry or call 911 if in danger.");
    return;
   }
   m.toast(sos?"Server received your SOS. Staff response is not guaranteed.":"Check-in received.");
   if(!m.busy)m.send("get",m.key);
  });
 }
 void safetyDialog(String id){
  if(!id.equals(value(m.t,"id"))||m.isFinishing()||m.isDestroyed())return;
  JSONObject info=m.t.optJSONObject("safety");
  String check=value(info,"caseId");
  String status=check.isEmpty()?value(info,"sos"):value(info,"reason")+" detected. Unanswered check-ins go to staff after one minute.";
  AlertDialog.Builder box=new AlertDialog.Builder(m).setTitle(check.isEmpty()?"Ride safety":"Are you safe?")
    .setMessage(status+"\nSOS sends your ride ID to MatiWheels. Call 911 for immediate help.")
    .setPositiveButton("Send SOS",(d,i)->reportSafety(id,""))
    .setNeutralButton("Call 911",(d,i)->launchContact("911",true));
  if(check.isEmpty())box.setNegativeButton("Close",null);
  else box.setNegativeButton("I'm safe",(d,i)->reportSafety(id,check));
  box.show();
 }
 void safetyControls(JSONObject tr){
  String id=value(tr,"id");
  JSONObject info=tr.optJSONObject("safety");
  String check=value(info,"caseId");
  String label=check.isEmpty()?"SOS · Ride safety":"Check in · SOS";
  m.button(m.root,label,false,x->safetyDialog(id));
  if(!value(info,"sos").isEmpty())m.text(m.root,value(info,"sos"),14,m.lime,true);
  if(!check.isEmpty()&&!check.equals(lastCheck)&&m.active){
   lastCheck=check;
   safetyDialog(id);
  }
 }
 boolean render(int stage){
  JSONObject tr=m.t;
  if(stage>=2&&stage<=5){safetyControls(tr);contactControls(tr);}
  int base=tr.optInt("fare"),extra=tr.optInt("extra");
  if(stage>=2&&extra>0)m.text(m.root,"Includes approved pickup charge of "+m.money(extra),14,m.muted,false);
  if(stage!=1||!flag(tr,"direct"))return false;
  String id=value(tr,"id");
  JSONObject car=tr.optJSONObject("pendingCar");
  if(!m.driver&&car!=null){
   LinearLayout c=m.panel();
   m.text(c,"Requested · "+value(tr,"partner"),17,m.white,true);
   m.text(c,value(car,"color")+" "+value(car,"model")+" · "+car.optInt("seats")+" seats",14,m.muted,false);
  }
  if(extra>0){
   LinearLayout c=m.panel();
   m.text(c,m.driver?"Awaiting passenger approval":"Review pickup charge",18,m.lime,true);
   m.text(c,amounts(base,extra),17,m.white,true);
   m.text(c,"The original fare stands until approval. Declining cancels this request.",14,m.muted,false);
   if(!m.driver&&extra<=100)m.button(m.root,"Approve total "+m.money(base+extra),true,x->new AlertDialog.Builder(m)
    .setTitle("Approve pickup charge?").setMessage(amounts(base,extra)+"\n\nApproval confirms your ride with "+value(tr,"partner")+".")
    .setNegativeButton("Back",null).setPositiveButton("Approve",(d,k)->{
      if(same(id,base,extra))m.send("approvePickup",m.key,null,extra);
    }).show());
   m.button(m.root,m.driver?"Decline offer":"Decline fee & cancel request",false,x->new AlertDialog.Builder(m)
    .setTitle("Cancel this request?").setMessage("No pickup charge will apply.").setNegativeButton("Keep",null)
    .setPositiveButton("Cancel request",(d,k)->{if(same(id,base,extra))m.send(m.driver?"skip":"cancel",m.key);}).show());
   return true;
  }
  if(m.driver&&flag(tr,"canQuote")){
   m.text(m.root,"Distant pickup · Accept at the base fare or send an offer.",14,m.muted,false);
   m.button(m.root,"Propose extra pickup charge",false,x->propose(id,base));
  }
  return false;
 }
 // Synchronized with web/coverage.js. Decode once on first use.
 private static final class Area {
  static final int[][] rings=decode(new String[]{
  "1102509001 Badas|12619813 695179 8 8 -39 182 -74 318 -1322 -167 -136 -61 -5 -290 109 -495 -104 -330 -100 -35 -1563 159 65 -718 471 -1818 99 -379 105 -856 11 -83 -22 -49 -27 -31 -295 -137 -9 -85 -216 -79 -90 -36 -3 -4 9 -31 -8 -6 18 -12 -4 -15 2 -24 17 -24 21 -15 31 -14 11 -11 3 -20 10 -19 20 -14 19 -6 30 -3 6 13 32 -14 21 -17 -5 -19 -14 -5 3 -17 -14 -32 -2 -21 5 -18 12 -8 46 -3 27 -5 25 -9 20 -20 -2 -19 -9 -22 1 -9 17 -23 7 -21 3 -35 25 -7 20 13 16 15 43 4 32 0 21 -7 8 -12 27 3 17 -10 -4 -7 19 -27 20 3 20 -21 3 -8 -21 -9 0 -35 -5 -26 -11 -25 -11 -5 -9 -13 5 -8 24 -5 43 -4 39 -11 17 -9 10 -10 3 -19 -8 -19 -1 -18 9 -25 -3 -15 6 -15 44 -9 33 0 12 -9 15 -33 -1 -28 9 -23 -1 -21 -8 -46 -18 -36 -25 -3 -6 -5 -12 -62 8 -26 11 -9 20 -6 41 16 14 0 33 7 56 -27 37 -29 17 -16 42 -7 21 -22 7 -15 9 -56 -2 -55 -5 -20 -18 -24 -15 -10 -20 -25 -9 -22 -29 -14 -5 7 -37 23 -7 -4 -6 -24 1 -24 21 -9 24 15 9 12 34 14 8 -12 19 -8 13 5 38 -3 18 -17 12 2 14 -9 8 -18 -18 -8 7 -22 7 -8 -5 -15 7 -15 15 -15 12 -21 23 -7 12 -10 7 -20 -7 -46 -19 -14 -1 -9 -26 -30 -7 -18 -23 11 -5 12 -17 1 -9 10 -20 10 -26 -13 -44 -37 2 -18 -8 -27 5 -34 -1 -31 -14 -24 -15 -14 -24 -16 -2 -23 22 -33 11 -13 8 -17 20 -17 21 -11 9 -17 20 -16 57 -28 26 -19 2 -47 3 -9 14 -20 39 -29 14 -6 44 -25 33 -31 42 -24 36 -67 25 -37 33 -33 20 -30 22 -15 14 -2 33 9 25 2 13 -11 18 -20 16 -8 23 -5 9 3 14 17 26 23 8 27 -6 14 -20 17 -5 12 2 18 48 81 29 43 44 55 45 42 55 38 39 22 19 6 12 -4 33 8 42 4 8 -21 15 -18 -2 -21 10 -12 12 -4 58 10 25 6 16 -2 13 -12 60 5 23 -8 -5 23 2 38 24 35 1 21 -20 16 -31 17 -11 13 2 48 5 35 -16 22 -29 25 -6 16 10 58 17 60 20 52 3 24 9 25 -13 32 -5 41 -18 37 13 6 50 34 68 42 42 18 20 0 24 -21 37 -8 14 2 18 -8 25 -16 23 -10 14 -12 5 -36 8 -17 10 -5 38 1 28 14 32 12 29 -4 14 -11 5 -13 57 -37 13 -28 6 3 5 29 -14 12 -4 27 -24 3 -15 33 -2 12 -32 49 -17 18 -14 33 -39 2 -6 7 -24 8 -27 15 -10 13 -24 56 -8 58 -7 25 -9 13 -40 14 -9 -2 -33 12 -11 11 -31 54 -28 35 -11 78 -12 29 -1 24 2 38 4 20 16 46 13 26 7 31 1 29 -17 37 -15 10 -50 0 -19 4 -14 15 -11 2 -38 1 -12 4 -22 45 -16 18 -35 12 -30 4 -27 -1 -7 -12 3 -11 -8 -48 -25 -38 -17 -36 2 -20 20 -32 5 -17 -9 -30 -5 -59 -4 -13 -25 -24 -18 -7 -6 4 -52 -31 -35 -13 -72 -8 -29 7 -9 14 -2 17 -8 23 -33 19 -20 8 -20 17 -19 18 -14 31 -1 18 -7 21 5 17 -6 24 -6 3 -50 88 3 21 -7 11 -27 13 -18 13 -37 7 -10 -8 -10 -25 5 -13 21 -27 15 -33 2 -25 -5 -27 -23 2 -8 -26 15 -10 -5 -8 -15 0 -15 8 -13 18 -12 6 -23 -10 -44 -7 -47 44 -25 12 -74 -18 -21 15 -12 16 -13 24 -14 3 -4 24 -21 38 -23 66 -13 48 -2 50 15 29 22 22 48 23 13 12 19 8 14 18 14 11 3 13 -8 9 -11 -2 -16 -14 -13 -3 -32 6 -15 12 -15 23 -30 15 -39 1 -13 12 -14 -7 -7 15 -1 26 -5 21 3 79 6 50 12 20 3 37 11 37 14 29 28 0 97 9 18 11 12 -8 15 15 21 33 15 8 11 14 14 33 -1 43 -9 12 -22 11 -40 11 -27 -3 -22 7 -40 -3 -4 16 -4 43 1 33 4 35 24 98 23 11 32 12 51 0 17 3 11 25 0 12 -10 23 23 70 17 42 44 60 22 21 34 1 24 12 15 36 2 28 -3 20 50 65 47 38 59 43 32 24 86 56 25 14 13 -12 44 6 15 -8 13 30 20 30 20 25 6 24 19 51 0 42 -9 28 1 38 15 51 11 50 16 52 7 29 0 22 -5 19 -12 10 -1 20 -8 19 -1 19 8 26 0 20 9 24 0 25 5 24 10 20 59 -17 40 -15 10 -9 7 14 -13 5 -22 -2 -41 15 -41 11 28 56 13 22 18 24 30 31 12 26 4 23 -20 9 -25 -4 -21 11 -9 -5 -9 23 0 21 5 34 8 21 4 22 35 84 -14 25 5 9 49 73 36 46 15 24 28 39 7 16 13 13 10 21 9 42 -6 30 -12 21 -7 34 -10 30 -28 38 -20 8 -6 14 12 43 3 24 -1 35 -8 57 -12 52 -21 61 -20 14 -12 22 -20 17 -28 16 -22 29 -17 1 -25 32 -29 23 -21 4 -15 21 -23 22 -23 2 -5 8 -1 26 -25 -9 2 23 -5 9 -16 5 -10 22 -23 1 15 24 -7 16 -15 -11 -5 4 10 22 30 5 11 19 -8 8 -24 1 -2 12 26 23 10 15 17 -4 2 12 22 15 -1 13 19 11 -14 14 -4 20 -19 12 33 41 -5 12 16 14 -3 20 -11 12 -2 34 12 39 34 63 17 24 37 44 28 28 16 9 16 -1 29 -8 66 -15 20 -3 17 5 45 5 35 11 28 14 20 14 27 23 17 -12 42 23 36 34 19 5 -7 30 12 1 -2 13 -14 1 -6 24 -59 -17 -2 11 -13 4 -12 25 -19 -2 -9 17 -7 34 -5 -2 -4 28 -16 25 6 6 -1 23 -24 15 -1 24 19 2 20 -15 3 7 -12 10 -28 12 6 13 18 -11 16 2 -8 29 -8 -1 -1 18 -19 11 -3 18 15 15 -11 5 5 18 25 -6 5 -6 40 -2 12 -8 -8 -10 33 -1 -3 29 -12 20 19 6 -10 16 23 -2 12 -10 3 -14 15 -1 23 14 2 12 -8 15 15 2 1 16 -6 15 -13 11 -13 -5 -7 10 4 12 35 36 44 52 25 23 71 92 23 35 25 21 25 30 56 59 17 35 21 17 23 24 34 43 15 14 43 33 13 20 77 52 49 37 16 7 15 19 33 3 47 20",
  "1102509002 Bobon|12634650 683840 -10 37 6 44 5 18 -8 69 2 38 8 82 -3 42 5 57 -2 42 7 19 2 28 -2 14 4 27 0 40 -7 31 -7 60 -5 77 -1 38 1 29 7 58 5 62 -2 25 2 25 -8 37 -1 35 -12 21 6 86 11 76 17 108 0 62 -8 105 -5 81 -17 75 -11 33 -27 93 -15 38 -35 66 -16 37 -52 90 -22 31 -19 19 -25 17 -52 51 -44 32 -72 75 -54 65 -33 33 -15 19 -73 58 -75 73 -19 15 -32 17 -41 28 -62 45 -29 14 -17 4 -28 -19 -40 0 -27 8 -55 46 -29 29 -33 37 -99 107 -31 35 -62 66 -36 42 -71 86 -28 32 -21 28 -49 75 -58 84 -74 98 -34 46 -56 64 -69 80 -34 42 -57 64 -36 45 -15 20 -69 90 -18 29 -50 70 -26 31 -66 86 -88 100 -64 77 -23 26 -51 49 -30 21 -46 25 -121 44 -75 25 -53 16 -63 22 -83 26 -136 48 -69 28 -27 15 -64 29 -74 46 -74 52 -16 13 -45 23 -68 44 -67 38 -25 13 -70 39 -83 50 -48 32 -68 37 -52 42 -39 29 -61 41 -57 40 -34 28 -50 45 -43 33 -18 10 -38 33 -41 42 -36 25 -31 29 -129 118 -78 62 -94 69 -51 30 -42 34 -25 18 -18 8 -18 2 -41 24 -88 64 -33 16 -29 12 -67 51 -25 17 -17 6 -35 26 -33 18 -40 29 -45 45 -21 17 -29 30 -27 22 -20 11 -49 35 -17 21 -54 58 -35 42 -22 21 -38 40 -21 27 -33 50 -46 65 -26 43 -28 55 -7 19 -9 67 -1 25 1 108 5 86 -1 72 -5 56 -7 32 -16 59 -15 -37 -341 -845 -381 -1363 -171 -333 -73 -156 0 -2 30 -31 51 -58 64 -82 15 -26 21 -25 14 -24 22 -26 13 -11 33 -7 39 -12 9 2 33 -14 27 -18 14 -16 8 -14 25 -18 15 -6 23 -22 8 -2 27 -19 11 -15 25 -18 4 -11 16 -7 45 -33 24 -9 8 -9 44 -29 6 -13 35 -22 -10 -16 22 -4 37 -22 10 -19 10 10 29 -30 5 -14 27 -23 12 -29 19 15 38 -25 10 -12 24 -16 2 -17 8 -18 7 0 10 -24 14 -20 -6 -9 8 -22 14 -19 21 -3 18 -20 13 -41 6 -9 18 -9 7 -8 31 -24 24 -9 16 -12 28 -33 10 -21 17 -25 21 -17 14 -21 7 5 17 -16 21 -24 11 -17 4 -15 22 -33 2 -14 17 -8 11 -16 11 -5 21 -19 19 -5 5 -9 15 -1 12 -8 24 -25 19 -12 26 -4 19 5 17 -3 25 10 23 -12 5 -14 -25 -35 -28 -26 -21 -28 -1 -17 -20 -9 5 -15 92 130 12 -14 0 -18 36 -48 20 -15 9 -15 18 -16 -114 -87 14 -1 53 41 54 40 23 -16 8 -9 51 -49 15 -5 38 -29 12 -18 40 1 20 -3 6 25 -47 0 87 66 766 -324 85 -598 471 -717 14 -26 192 -261 221 -15 150 -149 199 -150 150 -278 114 -114 327 -249 378 -242 406 100 313 -136 435 57",
  "1102509003 Buso|12626350 701553 -343 640 -85 227 -127 198 -149 140 -137 182 -970 318 -609 -781 -427 -591 -101 -40 -45 -51 42 -90 -82 -100 -436 -14 -862 91 -513 -472 -73 -399 1578 -1009 311 -325 405 -430 400 22 678 35 15 124 36 673 245 784 -264 -57 -124 -92 -112 183 160 186 161 277 788 209",
  "1102509004 Cabuaya|12622607 661494 0 2 -90 -1 -271 4 -412 11 -984 25 -782 -32 -216 5 -997 42 -857 -26 -829 -18 129 -390 69 -539 -56 -903 -117 -874 -62 -342 -23 -1201 -10 -105 461 -1518 214 -684 228 -1156 -106 -918 -219 -1569 -142 -1491 480 -1999 118 -505 8 -12 2618 -12 709 25 -11 47 -21 37 -5 23 15 22 -15 10 -20 29 -3 26 -15 22 -14 33 -21 68 -2 72 3 22 22 71 14 68 -7 25 0 26 10 18 -3 57 -3 18 5 38 10 8 -1 13 -9 15 2 19 -2 31 -28 34 -15 62 -3 31 -14 64 -5 45 1 26 -3 15 3 33 -3 25 -8 24 -13 51 1 20 17 75 4 33 -2 46 5 12 -5 18 -1 31 -4 10 4 24 -3 13 3 41 13 38 24 31 8 26 0 19 6 19 16 17 6 13 -16 49 -1 21 5 21 -4 27 -8 20 -2 15 -11 32 -39 59 -10 27 -17 30 -10 28 1 34 -8 39 -2 41 0 33 15 39 6 21 14 32 15 30 9 31 23 24 8 13 37 72 11 43 -3 17 7 44 -4 12 10 20 0 78 -6 39 -13 20 -13 32 1 12 -9 19 -36 54 -24 29 -18 15 -12 18 -8 25 -25 61 -8 14 -3 28 -7 19 1 38 -7 28 -9 77 3 23 -6 13 0 27 4 10 -8 29 2 25 -9 27 3 20 -5 16 3 23 -4 75 -3 17 2 22 -6 23 1 41 -2 12 7 15 -2 20 5 25 -1 21 3 24 -2 16 4 14 0 41 11 40 3 28 -2 19 6 26 5 33 1 43 6 12 5 27 2 27 7 39 17 64 4 4 28 83 25 52 20 38 10 23 20 32 29 28 23 29 30 17 22 16 27 11 32 9 36 7 28 18 20 4 9 10 24 4 7 8 37 13 14 14 18 2 47 21 20 14 40 7 9 -15 22 -8 3 -22 8 -11 15 7 24 1 8 11 36 28 40 27 9 12 21 12 34 26 15 22 12 5 24 21 4 11 15 15 49 40 31 16 27 -1 6 -15 15 -4 22 9 12 -6 31 4 15 -3 11 3 24 39 2 19 -12 15 3 14 22 39 16 6 8 15 23 17 12 23 23 14 23 19 17 1 9 -19 14 4 5 10 15 -4 13 10 -11 41 1 15 -15 7 -12 13 11 7 -2 13 11 5 3 19 -5 22 25 8 12 30 -3 12 19 11 17 0 3 -19 18 -4 17 16 -3 10 12 16 14 3 -11 13 -3 13 -12 5 -4 -13 -33 -9 -12 22 -3 34 5 27 21 49 29 35 8 15 19 46 86 117 12 14 10 23 10 9 11 19 19 43 15 21 9 48 15 25 -17 18 -11 1 12 37 8 58 5 6 -8 27 3 23 -10 7 0 13 -8 14 -8 29 -9 10 -12 45 1 20 11 42 15 13 13 -4 11 9 0 15 -9 7 6 22 9 13 30 8 18 10 17 -8 4 12 10 7 -7 12 -18 -6 -19 -12 -16 2 -30 -13 -10 1 -13 15 -8 17 -14 18 -8 23 -6 51 17 28 5 17 -3 10 -19 21 -27 60 -6 25 -5 43 0 93 1 44 11 59 9 80 5 24 -4 15 0 36 3 22 12 18 13 35 14 20 1 22 10 13 -1 25 6 38 -4 29 6 12 -3 24 -8 27 -1 17 8 38 -2 30 5 63 -4 55 -1 35 3 37 9 34 13 26 2 18 17 51 4 30 19 38 25 64 13 17 18 36 12 19 11 4 28 -4 8 5 42 -7 14 -6 8 3 17 -3 29 10 15 -1 12 14 8 2 6 21 -12 13 -15 4 -4 9 -39 17 -17 -3 -22 7 -25 2 -16 4 -22 13 -24 -7 2 -19 -10 0 -34 23 -29 29 -12 8 -43 51 -6 43 -13 16 -23 14 -22 21 -11 33 -26 24 -51 61 -18 15 -17 29 -19 19 -3 15 -27 37 -11 25 -16 26 -11 35 -10 17 -10 24 -2 20 -19 27 0 9 -17 40 7 18 -1 11 9 10 5 15 -10 66 -9 11 -7 23 -3 59 0 66 -2 18 6 36 -5 51 1 57 -6 38 -1 54 2 31 7 35 7 17 3 30 11 52 10 16 8 20 -4 11 15 35 10 40 27 38 6 14 0 20 12 44 -5 44 -10 34 0 30 6 38 19 38 10 30 2 17 11 2 14 19 8 31 17 19 9 4 9 14 52 -2 29 19 11 0 23 19 4 8 28 32 15 39 9 19 -2 12 4 35 -6 27 -9 10 2 43 -10 38 -14 11 -8 15 -7 44 9 29 -8 37 0 12 -11 16 -23 70 -3 21 8 7 0 21 -7 2 13 29 -1 18 -12 26 -9 39 20 25 -1 29 19 21 21 10 -2 17 24 -2 5 7 -6 16 17 2 6 19 -10 15 -3 15 8 10 4 18 27 24 -18 12 -4 -13 -30 23 -9 -9 -16 14 -18 2 -23 11 -12 12 -5 15 0 25 7 42 -5 31 -2 42 -36 102 -7 32 3 25 -5 52 1 32 -7 22 1 31 -11 74 4 9 -22 63 -11 17 -3 20 -14 18 -28 18 -32 26 -24 12 -23 18 -19 6 -12 11 -18 44 -12 11 -21 39 -11 5 -7 22 -24 34 -13 25 -6 23 -12 19 -10 34 0 45 3 8 -26 71 -8 43 -18 66 -11 56 -17 59 -6 42 -11 82 2 26 -2 30 1 27 -4 35 2 20 -5 37 3 50 -3 23 6 23 2 50 -4 19 10 66 5 62 6 55 17 121 8 29 0 15 8 48 -1 23 6 77 6 26 -1 16 7 52 6 26 9 20 5 30 8 18 16 21 12 38 0 59 -5 45 -19 57 -4 19 0 27 -15 85 8 38 0 56 5 23 -3 17 1 31 6 39 18 44 10 31 8 11 15 8 -3 11 14 17 10 26 14 13 4 10 2 45 10 34 17 23 0 12 18 22 13 21",
  "1102509005 Central|12622844 695584 -431 -158 -33 12 -174 71 -77 -1 -152 2 -166 151 -94 82 -93 212 -136 300 -53 119 -486 1116 -998 2365 -63 -7 -275 -20 -645 -19 -367 -6 479 -1346 347 -1517 145 -649 136 -604 74 -318 39 -182 -8 -8 36 8 19 -10 26 -2 -1 -9 -17 -9 5 -20 34 -36 20 -41 17 -20 9 -5 40 -6 42 7 29 14 62 44 18 16 23 26 5 34 -1 17 -7 12 12 7 -7 11 33 15 6 16 37 -2 62 25 12 2 29 13 31 10 62 25 37 17 14 12 17 5 14 -3 9 -17 11 6 -5 27 23 6 3 -5 28 4 6 -17 24 -1 12 -6 32 6 7 -15 37 -150 -16 -6 8 -21 24 7 -4 20 -20 80 -27 96 5 7 29 17 37 8 28 2 28 -1 7 -6 5 -44 92 -27 -3 -16 -21 -19 10 -11 25 10 17 69 16 3 8 16 15 4 -5 -28 22 14 9 -10 15 3 0 17 19 -3 4 7 35 -16 15 -14 17 -9 11 11 20 -11 5 12 22 -11 -3 -14 12 -21 32 -5 1 -20 16 -3 13 -8 12 -14 16 -11 -3 -9 37 -15 69 -12 5 -6 40 -15 -4 -9 74 -39 7 13 26 -9 35 -15 -3 -12 3 -17 10 -15 8 -21 -11 -17 -22 9 -12 -8 240 -90 51 -18 -21 -54 -24 -14 133 -45 -1 11 -41 15 6 7 4 20 15 42 22 5 54 -10 2 -18 13 -8 18 -1 -2 19 13 -2 2 -21 6 -4 29 -4 0 25 19 -22 14 -9 17 27 22 -11 -11 -37 6 -16 11 -3 15 -24 15 -4 16 7 36 11 17 -11 13 7 5 20 14 13 11 -10 24 -4 -3 -10 21 1 19 -13 6 -10 -22 -5 -11 2 14 -38 5 -1 27 -41 72 -149 -7 -5 18 -35 -4 -24 7 -3 6 -18 -2 -9 11 -26 8 -1 12 -14 10 -18 9 -5 40 -76 19 -26 6 -26 13 -13 3 -16 21 -37 5 11 11 2 19 16 23 0 1 -16 191 107 -71 134 -4 16 22 157 38 139 30 116 10 85 -14 101 -4 225",
  "1102509006 Culian|12618601 699803 -1913 133 -1523 -764 -150 -435 6 -723 -286 -697 423 -1088 1429 -1761 1563 -159 100 35 104 330 -109 495 5 290 136 61 1322 167 -136 604 -145 649 -347 1517",
  "1102509007 Dahican|12624299 693555 10 -29 15 -13 27 -11 14 11 7 -16 11 -10 1 -11 46 -21 23 -43 14 -12 31 -6 20 -24 9 -3 14 -18 10 -1 8 -19 12 -16 12 -8 10 -17 44 -42 25 3 17 -7 -5 -12 13 -7 21 -25 3 -16 10 -15 4 -21 11 12 19 -13 -3 -16 29 -10 -2 -20 19 -1 36 -8 23 -12 0 -17 9 -15 12 0 5 -21 -2 -13 16 -16 12 3 10 -9 16 -26 12 -3 17 -15 11 -27 14 -6 13 6 21 -17 -2 -23 21 -15 4 -10 13 -3 28 -23 4 -15 15 -28 12 -9 -1 -11 16 -10 16 -37 8 -13 13 -7 10 -19 10 -3 10 -22 15 -41 12 -3 23 -28 11 -38 1 -11 11 -26 10 -9 10 -20 13 0 7 -14 17 -2 -7 -15 9 -33 -5 -19 12 -17 -4 -9 20 -26 7 -21 11 -7 17 -23 5 -17 13 -5 4 -21 12 -24 9 -5 2 -13 13 -9 5 -22 12 -18 16 -6 4 -17 15 -15 1 -23 28 -24 13 8 10 -6 9 -29 16 -14 -4 -11 19 -13 -3 -8 32 -7 1 -16 17 -3 -1 -31 9 -12 14 -2 18 -32 9 1 7 -18 11 -13 3 -13 17 -7 21 1 -17 -31 1 -17 13 -13 -3 -12 13 -5 7 -11 -2 -9 13 -15 12 -2 9 -17 18 -17 20 -1 -5 -16 17 -18 -2 -14 23 -7 -6 -13 22 -20 9 -32 -2 -19 10 -21 -7 -24 10 -4 16 4 7 -16 20 -21 28 -7 14 6 37 -6 1 -10 -25 -9 7 -17 13 -10 -6 -10 8 -26 -1 -23 23 -10 26 5 22 -25 12 3 17 -13 8 12 10 -1 -5 -20 -17 -3 18 -26 -8 -12 18 -8 8 -14 12 -6 8 -13 8 4 20 -19 30 -4 7 -20 9 -3 31 16 21 15 20 19 22 7 24 4 13 -10 23 12 29 -5 17 17 0 13 -20 14 -26 -2 -5 12 -15 17 -25 14 -12 0 -15 7 -18 -6 -3 16 -11 19 -24 9 -9 12 -16 10 5 14 -4 9 12 8 11 27 -10 13 3 18 8 0 16 13 17 7 22 -3 23 13 14 -16 5 -22 -16 -34 -1 -28 16 -32 -1 -16 22 -29 24 15 7 -8 45 12 18 -9 13 11 0 9 -11 31 -1 17 -14 19 6 101 -7 41 -8 25 -13 29 -12 15 -24 8 -11 -9 1 -10 13 -37 -12 -5 -17 20 -9 16 -1 23 -17 30 -21 25 -22 39 -16 15 -17 3 -25 20 -24 3 -5 6 5 21 -7 12 -32 22 -13 16 -24 21 -29 11 -21 -3 -2 -14 15 -27 40 -28 13 -27 -7 -16 -13 -1 -18 18 -1 13 -9 15 -10 -3 -5 -26 -12 -12 -25 14 -10 14 -21 18 -18 10 -5 8 2 20 -14 -10 -6 11 -14 -4 -12 17 0 15 -10 6 -5 14 -13 17 -4 15 -12 9 -17 -3 -5 13 -20 29 -4 16 -14 9 -1 16 -10 19 -8 8 -5 15 -28 61 -29 15 -16 16 -12 22 -17 5 1 21 -10 4 -5 18 -11 5 -9 18 -9 7 0 17 -7 19 -6 34 1 43 -6 14 -8 37 -1 20 -9 21 1 18 -7 19 -12 4 6 29 -3 7 7 14 2 51 6 37 9 -1 22 81 25 46 19 19 17 23 12 4 40 31 19 10 44 38 26 19 16 9 6 10 21 16 15 0 16 15 -10 13 23 8 16 -9 20 0 8 -14 20 -5 24 10 43 -8 15 19 4 -19 45 -3 16 10 21 -21 14 4 5 -47 4 -9 -6 -29 -21 -11 -18 -23 4 -17 15 -14 0 -10 21 -20 12 0 2 -20 21 -13 10 -44 10 -15 24 11 15 11 1 23 10 7 41 18 15 -20 17 -1 17 -19 -7 -16 -24 13 -20 -8 0 -9 -12 -7 0 -14 -12 -5 10 -45 13 -10 32 -3 19 -8 -1 -9 6 -26 24 -13 35 5 28 7 4 11 14 8 45 10 27 0 9 -15 2 -25 10 -13 12 -31 18 -5 14 -12 29 -19 34 -14 19 -5 44 -19 22 -5 28 13 6 24 11 4 24 -1 -1 22 18 6 8 23 17 27 -3 16 6 20 15 -3 1 10 -16 3 -7 13 -18 -9 -17 40 -22 22 16 5 6 18 12 5 13 22 1 12 -10 11 1 14 -9 5 2 13 -7 8 47 17 5 -8 14 -6 13 6 22 -18 -10 -26 -11 -10 -12 -32 1 -18 8 -22 17 -24 11 -26 8 -7 5 -27 -1 -29 -17 -39 -21 -31 -1 -12 -16 -9 25 -17 1 -9 12 -20 -17 -12 -7 8 -20 10 -32 -11 2 -10 -26 -27 -2 -10 -18 -12 -10 -19 -24 -12 -56 2 -8 -5 -22 10 -13 1 -28 23 -44 15 -15 -1 -5 16 -19 12 1 11 -21 19 -4 14 -19 18 -2 25 -22 36 -45 -13 -8 0 -25 -15 -25 -10 -32 -19 4 -31 8 -16 23 -7 2 -26 14 -11 14 -22 -21 -15 -14 -28 -11 -8 -12 6 -33 -53 -7 4 -1 20 -8 13 12 9 -5 20 -15 11 -19 2 -17 14 -14 21 -10 4 -12 19 -19 13 -13 1 -3 11 -18 18 -26 -5 -20 33 5 20 -4 48 -15 20 5 29 -19 -2 1 30 -21 19 -22 11 -27 46 1 14 -16 30 -16 1 -1 16 -8 11 10 12 -14 18 -23 -11 -9 -14 -1 -14 -12 -16 -8 -35 23 -31 -5 -13 -26 -22 -1 -19 -7 -13 2 -21 9 -24 15 -12 8 -13 -3 -14 11 -3 13 -13 8 -22 -6 -7 1 -18 -3 -17 10 -10 1 -13 43 -17 -20 -11 -4 -7 -4 -46 3 -19 13 -9 23 -11 13 -2 22 7 7 -17 18 3 9 7 10 -22 -6 -38 11 -20 27 -30 15 -4 9 5 26 3 7 9 42 -2 25 2 14 20 26 -11 -24 -22 -22 -11 -29 -6 -43 -18 -17 -19 -4 -12 5 -12 3 -26 10 -20 18 -24 39 -31 31 -18 17 -13 36 -1 43 -4 21 19 8 -9 19 8 10 -14 14 -8 5 -14 32 3 13 -7 10 1 6 14 21 8 29 -6 22 -8 35 -19 13 -22 -5 -13 14 -30 15 -16 2 -9 19 -15 8 -15 1 -16 11 -38 11 -46 8 -12 0 -13 8 -36 -11 -35 -2 -44 10 -38 11 -11 0 -11 21 -6 16 0 14 -15 -8 -19 12 -17 8 -3 15 -18 4 -18 -9 -21 5 -24 9 -24 35 -57 11 2 14 -10 7 -29 0 -18 5 -23 -6 -11 4 -17 12 -29 -3 -17 9 -19 -5 -7 -3 -25 -8 -13 10 -23 -13 -9 -11 -23 -4 -24 7 -8 -10 -15 -3 -29 -12 -8 -2 -9 -14 -13 7 -10 0 -13 -19 -23 -7 -16 -11 -8 -4 -23 6 -24 16 -32 -22 -12 -8 -9 2 -17 -11 -12 -5 -23 5 -32 -5 -18 5 -19 -6 -13 3 -13 -4 -17 5 -9 -5 -19 11 -15 11 -6 12 -17 -11 -6 1 -19 10 -18 12 -59 -3 -16 2 -27 -9 -17 1 -11 14 0 0 13 18 15 1 18 19 4 4 -14 11 2 11 -15 2 -23 -13 -8 8 -17 -4 -16 9 -8 0 -15 -7 -5 -2 -16 11 -19 -10 -10 7 -25 21 4 12 -2 102 17 16 -11 14 -33 -4 -14 -25 -3 -7 -13 17 -12 -1 -10 11 -11 5 -14 -10 -38 6 -25 10 -16 1 -15 6 -21 2 -35 -6 -15 6 -39 30 -11 10 1 5 -18 9 5 6 -30 9 -3 3 -20 30 -49 -3 -24 4 -13 48 -4 1 -26 15 -18 -6 -14 10 -28 0 -14 19 -34 14 -35 0 -13 11 -6 8 -32 13 -18 -8 -10 17 -17 1 -21 10 -22 -7 -11 15 -10 2 -17 18 -19 -2 -8 12 -13 2 -19 22 -19 -2 -16 17 -5 24 -64 30 -88 -2 -20 13 -14 16 -38 17 -57 24 -86 4 -20 35 -125 28 -76 12 -31 12 -37 24 -63 14 -26 25 -73 -12 -9 17 -19 10 -33 -11 -20 12 -11 26 3 34 -37 -4 -17 12 -7 11 -17 23 -26 14 -9 3 -9 18 -1 15 -10 30 -30 36 -41 0 2 73 156 171 333 381 1363 341 845 15 37 -20 60 -40 96 -30 65 -14 24 -38 81 -62 121 -37 56 -41 48 -78 80 -48 47 -27 29 -26 23 -48 60 -29 40 -29 34 -39 37 -44 64 -18 29 -10 10 -67 100 -34 60 -12 33 35 15 -13 34 -38 -18 -7 -9 -29 58 -12 30 -8 29 -6 29 -9 131 -5 65 4 42 9 53 18 75 29 95 25 67 22 55 25 50 31 48 17 24 14 12 62 42 54 27 73 20 76 10 60 3 12 -7 23 -5 60 12 25 -1 48 5 70 16 36 -3 33 8 30 1 14 -4 38 3 51 -6 17 4 53 0 37 11 60 23 36 18 64 23 56 17 102 21 41 -12 46 20 84 42 28 17 74 37 33 12 25 4 62 21 68 15 10 -1 95 36 49 18 80 20 34 16 30 20 58 54 29 31 23 22 36 37 33 39 33 32 33 40 39 43 43 38 76 64 45 23 26 17 19 22 13 32 12 46 15 30 6 45 -6 38 -17 66 4 70 17 52 10 60 -2 26 -6 26 1 38 18 72 -5 49 -13 49 -26 43 -3 27 4 44 23 89 1 23 -5 66 5 28 16 56 5 54 8 40 -3 42 9 56 17 88 10 79 7 55 25 149 26 133 37 151 15 36 19 40 8 25 -4 19 23 43 5 20 10 65 9 39 14 36 42 128 12 62 32 91 20 61 15 56 -19 6 -137 -37 -925 -198 -488 -1 -102 -13 -249 -124 -196 -95 -355 22 -565 0 -369 15 -235 -57 -99 -23 -146 -73 -86 -43 -212 -144 -97 -76 -107 -94 -134 -100 -102 -74 -266 -204 -163 -134 -158 -129 -100 -79 -221 -212 -140 -154 -128 -53 -107 -34 -72 -31 -98 -39 -173 -37 -86 1 -133 -10 -120 2 -109 -5 -78 -10 -88 13 -224 52 -90 19 30 -36 28 -23 61 -47 207 -622 61 -105",
  "1102509008 Danao|12614181 693002 -724 411 -1133 -173 -723 -173 -344 507 -632 -1543 843 -200 1076 -786 1232 391 569 25 216 751 -278 398 -24 88",
  "1102509009 Dawan|12616676 690193 3 4 90 36 216 79 9 85 295 137 27 31 22 49 -11 83 -105 856 -99 379 -471 1818 -2394 -767 -77 19 78 -304 24 -88 278 -398 -216 -751 -569 -25 -1232 -391 -120 -372 353 43 374 -243 18 -1300 210 -1072 2656 787 28 23 -8 16 -29 29 -34 26 -13 19 6 5 -17 16 2 5 -23 35 11 20 -4 16 -11 5 -32 -1 -11 6 -12 16 -9 24 -9 14 -36 26 8 6 -6 13 25 40 -5 31 -19 27 -16 10 0 7 22 3 11 12 14 34 -17 32 -13 16 13 15 15 5 -2 24 4 16 26 25 9 14 -3 22 -9 7 5 13 10 7 5 22 -12 24 19 5 -7 15 2 17 6 16 -4 28 -7 7 8 15 -10 37 1 10 13 8 -3 12 -11 13 -11 29 -7 10 -3 23 -14 39 -10 12 -2 14 -23 32 -8 24 -25 34 -19 17 -13 2 -19 39 -22 31 -4 18 -28 46 -17 16 -12 4 -22 18 -6 10 -21 14 -13 21 -31 20 -15 1 1 17 -5 15 -14 14 8 21 -14 42 -15 17 -2 15 -7 16 4 15 -12 25 -25 17 11 28 -10 12 -2 16 13 11 12 44 0 11 20 18 -2 16 17 12 16 23 9 7 17 25 8 4 19 -3 16 12 14 25 31 19 26 -6 13 -15 20 -5 7 11 14 -8 -2 24 32 -5 9 26 19 -27 10 2 5 15 -13 26 5 18 36 -6 25 13 -1 16 -13 17 9 11 13 5 26 2 11 6 23 1 9 -14 11 -1 13 23 30 9 10 0 16 -10 29 3 44 -27 3 -12 11 -13 11 -3 29 -25 11 2 12 -14 22 -14 12 -16 39 -24 30 0 17 34 23 -46 33 -9 18 -8 6 -14 2 -20 27 -42 1 -9 15 -15 17 -2 23 15 23 -39 -5 -22 -27 -12 13 -39 34 -70 -2 -12 14 -28 37 -14 15 3 6 -15 -4 -14 9 -21 23 -12 -22 -28 27 -2 29 -25 13 -27 15 -7 12 -12 -6 -12",
  "1102509010 Don Enrique Lopez|12632286 698703 -23 25 22 19 -221 168 -995 951 -152 410 -128 141 -112 39 -116 96 -95 159 -131 148 -149 230 -102 77 -310 -1278 -146 -1979 -33 -343 -183 -555 179 -644 488 1 925 198 137 37 19 -6 10 39 34 88 10 33 45 151 63 196 18 54 16 38 34 109 103 220 45 93 38 89 24 45 59 119 41 73 74 138 21 41 15 23 50 71 31 50 33 60 55 75 30 43 56 68 63 63 62 54 59 40",
  "1102509011 Don Martin Marundan|12629595 697566 -921 -269 -1573 2883 -751 1373 -640 -162 -788 -209 -161 -277 -160 -186 112 -183 124 92 264 57 -245 -784 -36 -673 -15 -124 -239 -1584 27 -173 132 -147 224 -237 76 -283 54 -430 80 -666 -670 -526 -25 -156 -79 -542 78 10 109 5 120 -2 133 10 86 -1 173 37 98 39 72 31 107 34 128 53 140 154 221 212 100 79 158 129 163 134 266 204 102 74 134 100 107 94 97 76 212 144 86 43 146 73 99 23 235 57 369 -15 565 0 355 -22 196 95 249 124 102 13 -179 644",
  "1102509012 Don Salvador Lopez, Sr.|12629364 702008 -432 -139 -58 110 -42 25 -65 75 -77 69 -63 70 -57 58 -96 130 -58 75 -88 103 -23 22 -58 42 -40 51 -38 57 -210 113 -98 82 -58 67 -21 3 -95 58 -356 262 587 940 1057 931 236 189 133 250 227 196 316 256 132 660 -39 718 -10 633 -205 523 -3670 422 -1577 471 236 -3374 46 -663 -261 -2235 970 -318 137 -182 149 -140 127 -198 85 -227 343 -640 751 -1373 1573 -2883 921 269 33 343 146 1979 310 1278 -126 94 -106 82 2 127 -189 130 -48 40 -174 212",
  "1102509013 Langka|12618420 641784 -18 -1599 392 -353 134 -1315 61 -319 258 -1145 37 -973 96 -513 58 -2517 436 -2224 87 -1019 -144 -562 -261 -608 -221 -975 -88 -637 17 -23 3 -24 -4 -11 10 -28 14 -11 16 2 16 15 15 38 2 24 19 12 -14 44 -7 15 8 41 11 36 19 52 17 73 19 56 18 42 26 53 22 57 15 48 21 58 5 20 8 9 21 -5 10 12 19 6 18 15 -15 23 3 20 -10 18 29 108 19 50 14 50 7 41 2 28 0 110 8 59 21 56 13 31 18 33 45 58 39 39 47 46 27 21 35 39 32 31 106 95 8 4 55 8 19 -12 15 -4 21 0 20 16 3 8 34 47 16 29 18 13 14 16 22 19 37 6 26 -32 2 16 -18 20 7 8 18 -6 8 -13 15 -9 16 0 14 11 -12 21 -13 32 11 16 -16 5 -3 11 9 51 17 8 18 -3 4 6 -6 57 8 21 28 -3 15 12 0 17 -20 4 0 14 35 24 -6 13 2 27 -5 10 8 8 -7 12 -24 13 -21 -5 -23 12 -14 -2 -9 24 -2 28 10 76 7 106 11 106 5 28 14 12 18 29 -24 6 1 11 0 85 3 39 9 55 28 8 9 29 -9 29 -1 18 16 95 20 45 -3 13 -19 37 -8 44 -1 24 6 19 1 19 -10 50 7 28 8 11 33 17 4 7 5 42 5 16 -12 10 -1 11 22 22 -16 7 -3 22 25 6 -7 15 -14 6 -4 9 8 13 34 -2 9 11 -23 24 -32 -18 -8 9 -1 32 8 20 10 8 13 2 8 10 8 23 -4 19 13 15 -4 17 -19 -1 -36 23 -14 29 16 23 -1 11 -26 8 -5 11 0 33 8 21 -1 18 11 30 -5 37 -12 22 -16 58 -9 9 -14 25 -9 23 -3 21 5 9 -20 32 -11 48 2 30 5 18 13 96 1 37 10 48 3 25 13 15 5 26 -1 18 -14 65 -3 23 4 38 18 33 13 42 1 16 -4 50 11 9 17 2 1 9 -14 8 0 40 8 19 17 20 1 16 -13 1 -8 10 -2 29 5 30 14 5 -2 17 17 19 8 27 15 25 -4 14 8 11 -1 20 11 33 3 35 -6 17 -3 66 11 41 23 39 26 25 12 -4 21 15 19 -1 -2 24 14 15 -8 10 -10 -4 -15 13 11 24 -11 20 10 4 7 14 -19 17 -19 -15 -27 11 -14 12 -20 22 -19 15 -17 22 -5 11 9 11 -10 26 -8 1 -4 17 -25 24 -12 19 -16 38 -11 3 -8 28 -8 5 7 18 -8 13 -18 8 -9 47 -8 22 -5 23 -3 48 -10 81 2 22 -12 54 1 12 -5 34 -16 38 -7 26 -5 36 2 43 4 26 6 7 3 23 15 19 18 41 3 36 4 20 0 16 9 32 -11 22 -10 11 -5 16 -13 -1 -16 20 -18 5 -33 -6 -17 10 -18 20 -19 13 -22 31 -16 14 -33 41 -9 19 6 9 7 23 12 14 -3 7 -21 -23 -11 -5 -34 6 -16 14 -39 49 3 14 -9 11 -22 13 -14 -6 -27 61 -21 70 -32 135 -2 27 1 34 -7 27 -11 73 -11 56 -18 46 -22 43 -22 64 -12 67 0 47 -4 24 7 53 7 13 6 31 3 38 4 12 11 90 -1 21 5 38 -8 106 -23 119 0 132 2 15 -5 38 0 40 10 49 15 50 25 94 10 30 35 67 8 28 8 15 15 38 4 22 13 46 0 10 20 120 0 37 -3 50 11 33 5 30 0 105 -8 45 0 132 -7 33 -4 46 0 27 -17 59 -3 56 -4 17 -18 63 -13 31 -19 36 -13 22 -19 46 -23 45 -8 28 -2 39 -5 23 -2 57 -3 11 -7 51 -3 10 0 40 -8 35 0 23 -15 69 -8 51 -5 19 -24 54 0 43 7 56 8 20 35 28 27 12 8 14 2 38 -9 14 -20 18 -26 20 -18 23 -5 25 0 112 5 43 9 44 -1 50 -3 22 0 67 9 22 22 71 22 45 21 30 51 65 24 49 12 16 21 34 8 19 7 32 0 46 -7 17 -8 36 0 51 -9 25 0 12 -17 84 -5 12 -34 61 -24 36 -31 41 -43 43 -17 29 -8 27 0 39 3 50 5 32 0 34 4 29 8 26 31 112 5 38 9 30 31 48 7 19 -2 25 -9 14 -5 45 1 20 8 20 44 53 6 21 0 22 -13 29 0 19 6 34 10 22 16 52 8 33 13 19 21 13 55 6 23 16 16 16 18 25 12 31 12 38 10 11 34 25 23 28 9 23 14 25 17 41 22 33 50 59 42 26 29 13 47 34 25 38 18 46 0 30 -9 69 -3 13 0 27 19 42 18 19 18 60 6 43 16 41 -2 39 -26 44 -6 15 2 22 14 18 32 25 50 24 6 9 19 59 15 28 37 47 6 13 17 19 23 14 34 7 26 8 17 18 7 16 0 37 5 50 11 38 23 50 0 39 23 43 9 23 0 32 -11 33 -9 13 -25 26 -14 26 2 22 13 19 50 30 19 31 6 38 2 67 4 14 -2 30 4 15 37 76 14 42 9 18 22 32 -483 -11 -826 -13",
  "1102509015 Lawigan|12628742 682379 5 -27 7 -16 3 -27 8 -13 48 -57 -5 -9 2 -14 35 -7 17 0 40 -7 61 -19 19 -11 12 -12 17 -9 28 -7 36 -16 37 -22 19 -32 18 -10 22 -20 22 -11 26 -16 8 -12 -5 -17 9 -29 16 -2 18 -13 11 -21 24 -28 23 -4 4 -6 20 -2 11 -7 20 -6 34 -4 53 -12 63 -22 28 -15 73 -47 50 -41 37 -45 10 -16 8 -31 -7 -18 13 -5 4 -16 15 -24 -7 -13 18 -34 0 -34 20 -10 -2 -7 29 -53 -10 -9 -9 -22 11 -18 -3 -23 17 -25 4 -36 -26 4 -15 -2 3 -25 21 -9 1 -12 12 -30 -6 -5 7 -16 -3 -24 11 -21 -5 -14 7 -6 7 -20 23 -30 5 -17 29 -29 12 -16 9 -19 11 -14 17 -11 19 -5 10 -8 40 -65 11 -12 19 -38 28 -26 17 -19 -5 -13 14 -44 30 -31 -6 -19 15 -5 6 -15 12 0 -9 19 12 6 35 11 64 2 99 -8 31 -8 41 -14 38 2 10 3 15 -9 16 8 25 -9 8 3 27 -7 14 -8 37 -5 21 -13 5 -9 32 -14 17 -3 32 -22 24 -25 19 -3 27 -10 68 -18 33 -13 30 -8 11 -9 15 3 11 -8 5 -16 17 4 51 -18 17 -13 38 -22 -2 -21 25 -29 3 -14 10 -5 3 -15 -23 -10 -2 -9 16 -23 6 -15 11 -7 14 -1 26 -27 15 -5 15 2 6 14 10 5 45 -3 26 -5 14 -7 19 2 17 -4 63 -1 25 -3 20 -6 55 -8 20 -1 44 -9 46 0 88 -6 1 -8 48 -18 20 0 13 -5 27 4 14 7 26 1 19 -6 35 12 28 -9 13 2 19 -6 22 1 21 -6 20 0 14 6 17 -14 24 5 27 -2 44 -16 61 -32 29 -20 66 -37 37 -24 37 -11 90 -50 78 -59 18 -11 45 -10 38 -1 48 6 66 -3 38 1 69 7 67 15 48 23 56 15 54 11 79 11 43 3 24 3 48 0 24 -4 26 -7 9 -18 19 -23 19 -15 17 -21 25 -22 26 -10 10 3 30 -3 48 9 84 -5 28 -6 80 -25 33 -5 8 1 61 -3 70 9 53 9 44 22 16 12 41 20 30 23 45 40 30 15 28 10 63 34 27 12 97 58 32 17 36 12 35 6 37 -13 25 -6 46 -3 41 9 24 11 47 7 19 9 20 4 50 14 24 5 35 1 29 -6 35 18 34 12 33 16 23 15 18 20 -3 23 21 55 40 66 16 13 17 5 26 34 16 75 24 59 13 23 28 87 -13 25 -12 6 -20 35 -31 21 -17 9 -17 16 -35 42 -19 13 -19 21 -45 22 -8 7 -7 19 -20 30 -16 20 -16 27 -15 39 -14 47 -18 32 -18 17 -8 19 -17 61 -17 82 2 37 9 22 2 28 7 17 16 15 31 35 19 40 9 8 17 -10 32 14 3 7 -12 17 -19 0 -28 7 -9 10 -16 57 -3 63 2 21 -6 15 -18 19 -25 20 -6 27 -10 19 -2 42 9 26 -7 19 12 7 1 10 -22 12 3 14 -5 31 -12 4 -1 14 6 14 16 13 4 15 -2 14 -14 9 -20 -30 -19 -9 -20 14 -15 4 -29 17 -56 20 -30 5 -3 10 -31 24 -12 16 -50 85 -8 23 -6 36 -6 18 12 42 9 61 -1 15 10 57 0 12 10 58 7 18 6 46 -8 46 5 13 25 40 12 38 10 21 10 61 5 13 11 48 12 32 7 9 -1 18 -11 6 -1 10 16 20 3 56 -2 30 4 25 1 58 5 25 16 39 9 42 14 48 5 25 4 64 -6 29 2 14 -6 62 -7 12 -7 61 -20 57 -21 130 -2 54 8 21 -2 14 -473 -342 -435 -57 -313 136 -406 -100 -755 -178 -142 -43 -2383 -715 -225 -11",
  "1102509016 Libudon|12616587 694468 -1429 1761 -2557 -943 8 -17 6 -33 1 -38 9 -77 0 -47 11 -82 -784 -742 -595 -676 344 -507 723 173 1133 173 724 -411 77 -19 2394 767",
  "1102509017 Luban|12620981 641829 35 43 27 49 15 22 22 64 -1 51 12 79 14 36 15 47 19 34 7 18 24 39 15 32 20 68 17 41 13 14 17 48 13 27 10 14 49 32 19 16 31 7 29 -1 23 3 33 13 44 8 91 -4 48 6 42 -3 42 3 62 11 55 18 40 6 40 -3 37 -8 25 -3 19 2 26 9 73 23 23 22 6 40 -4 19 -15 27 -6 27 -3 43 -13 20 0 22 9 11 19 7 40 24 14 26 0 69 -4 17 -7 8 -25 16 -17 18 -11 18 -3 14 6 20 17 16 24 10 27 18 21 21 19 9 38 2 18 11 11 22 -2 13 -23 23 -7 15 2 25 6 17 18 26 20 10 33 9 39 14 18 3 47 2 18 4 50 25 33 27 35 60 0 62 -2 24 -32 87 -12 45 -21 41 -3 13 -17 44 -16 61 -8 23 -14 30 -8 33 -18 42 -14 25 -25 60 -10 30 -24 53 -29 50 -29 40 -31 31 -51 44 -9 4 -32 26 -16 29 -8 24 -4 42 0 128 -19 46 -26 35 -18 31 -14 39 -5 45 -17 51 -35 56 -18 22 -19 19 -29 35 -13 39 -1 67 -7 63 0 64 -7 40 -10 34 -2 35 -48 109 -25 59 -13 38 -22 45 -10 30 -27 55 -8 29 -9 65 -10 36 -7 16 -11 52 -23 49 -36 40 -17 24 -9 20 -1 33 4 32 0 63 -12 85 -13 48 -11 23 -22 36 -19 64 -23 65 -14 67 -13 34 1 47 7 48 0 86 -9 75 6 48 3 34 0 67 -10 46 -12 24 -12 37 -16 21 -25 44 -9 26 0 21 5 24 26 46 8 21 3 29 -709 -25 -2618 12 -8 12 39 -226 -53 -913 251 -3657 50 -732 1252 21 826 13",
  "1102509018 Macambol|12629187 676842 23 31 16 39 6 59 -19 58 -29 43 -40 27 -81 19 -67 4 -26 -26 -19 -38 2 -55 10 -58 36 -53 46 -43 41 -20 70 -4",
  "1102509018 Macambol|12628361 677346 30 16 3 19 -12 32 -17 29 -7 54 -32 33 -36 -4 -17 -32 5 -103 22 -39 32 -7",
  "1102509018 Macambol|12625817 679605 -37 -5 -27 -9 -16 -10 -10 -14 -4 -30 5 -19 13 -20 34 -48 22 -20 41 -51 41 -45 7 -14 23 -24 36 -54 13 -10 0 -15 -17 3 0 -27 12 -2 3 -20 40 -24 3 -9 -3 -22 5 -13 12 -7 5 -12 4 -29 13 -18 12 -40 9 -21 18 -31 17 -20 26 -16 39 -8 12 -11 72 -39 8 -12 16 -4 22 -21 14 -23 2 -18 -8 -22 4 -17 17 -33 8 -4 91 -65 1 -8 -12 -18 8 -16 16 -3 21 -17 7 -11 12 0 5 -15 17 -18 15 -26 12 -14 81 -29 70 -32 39 -26 20 -11 34 -26 14 -20 -4 -10 6 -30 -1 -15 3 -43 8 -7 14 6 17 -14 10 -20 13 3 25 -11 74 -44 79 -35 25 -20 12 -28 -16 -11 1 -9 19 -1 -2 -16 19 5 3 8 86 -9 53 -14 68 -10 41 -11 5 -17 -1 -17 7 -11 19 -9 9 1 24 -18 13 7 33 2 75 -2 39 -5 22 3 11 9 -5 33 10 50 7 52 2 58 -2 22 2 53 -5 44 -20 42 -19 35 -24 32 -20 51 11 23 16 -9 8 11 -22 18 -39 -10 -6 -13 -27 5 -10 7 -16 27 -30 35 -42 69 -16 19 -29 23 -7 14 -25 20 -16 20 -18 41 -14 23 -18 49 1 26 -14 9 -24 -11 -9 11 -11 2 -27 -12 -12 12 -25 40 -12 28 -22 38 -10 29 -27 94 -8 22 -1 13 -9 37 -10 18 -1 19 -11 28 -31 41 1 21 -37 14 -22 2 -14 -5 -16 14 4 17 -5 11 -17 17 -21 2 -6 -9 -18 -6 -16 19 -20 -6 -16 6 -23 -7 -29 -4 3 23 -14 3 -30 -9 -11 -15 -31 -1 -12 12 -6 14 -20 4 -8 9 -6 18 -32 -6 -11 12 -10 1 -3 17 -24 11 -15 -11 -12 2 -18 23 -45 34 -3 18 8 13 -28 14 -11 -16 -33 8 -25 13 -36 23 -4 12 15 5 4 13 -40 5 -31 13 -31 -7 -5 -17 -26 -4 -31 6 -40 9 -59 -1 -32 3 -108 27",
  "1102509018 Macambol|12622607 661494 9 15 15 13 6 34 -4 13 21 22 10 19 -12 10 4 24 0 22 -5 31 2 31 22 39 0 24 -11 6 -14 -14 -17 26 -18 15 -32 44 -18 49 -2 12 -11 22 -10 7 -28 36 -5 14 -25 28 -41 55 -28 24 -29 31 -29 11 -19 23 -19 54 -15 28 -15 58 -14 34 3 24 -3 41 -17 25 -9 42 -11 30 -6 10 -3 32 -13 18 -2 13 -13 46 -15 25 -4 22 -18 55 -2 27 -10 35 -10 20 -10 62 -17 64 -2 49 -6 8 -8 50 -12 24 -3 23 -6 14 6 48 -1 20 -6 8 -6 26 -15 35 -9 56 -3 8 -5 48 -5 11 -2 25 4 65 6 51 14 66 1 30 6 18 -3 21 2 24 9 24 -1 22 8 22 -1 12 7 23 -1 10 10 50 20 28 9 7 7 36 25 72 6 41 9 34 20 47 19 31 12 43 -2 26 -10 9 -3 46 -4 13 -2 38 3 29 8 25 -6 29 1 40 3 8 -4 33 6 50 -1 12 2 84 3 25 11 45 7 72 9 16 5 26 14 26 9 26 11 17 13 11 -2 10 19 38 17 15 23 28 7 13 17 17 0 12 24 -3 16 4 18 15 23 13 43 9 30 9 15 -4 43 3 27 7 36 13 26 15 36 37 2 15 19 33 19 25 32 17 31 6 31 13 7 8 13 34 -1 24 12 2 28 32 14 45 2 17 12 30 1 21 7 19 -7 47 20 44 4 24 -2 15 8 4 6 25 16 9 0 8 -30 14 -8 43 10 35 10 13 51 92 16 42 0 33 19 52 3 25 18 37 8 27 38 20 38 0 -2 10 -17 -7 -11 6 -12 29 -20 0 -27 21 -9 4 -16 19 -16 34 -8 29 -35 60 1 3 -24 45 2 30 6 24 11 21 8 25 8 10 2 34 -3 20 3 32 -8 45 -6 6 -3 39 9 27 3 22 23 53 -2 26 -5 17 -8 3 -25 25 -15 23 -4 14 -10 11 -11 60 4 35 -4 9 10 37 7 44 35 87 5 15 37 68 35 43 4 1 61 65 37 63 34 34 17 11 16 4 55 -1 41 -3 24 -4 48 9 33 12 21 0 18 13 58 33 29 23 10 20 21 21 20 36 8 8 18 44 5 26 -3 36 -12 28 1 16 8 22 1 33 14 91 8 11 6 44 -3 30 3 16 -4 13 -2 25 -11 48 6 41 -17 30 -6 16 2 16 11 22 7 71 0 14 -17 22 -10 44 -6 14 -6 33 2 19 22 57 51 59 4 9 29 19 20 8 12 0 27 8 11 -5 40 1 32 10 41 17 45 8 14 0 18 9 52 14 26 6 25 12 13 4 11 10 16 2 21 13 20 7 5 15 17 12 18 21 4 14 12 21 4 22 11 20 12 29 17 18 3 19 9 24 26 19 7 9 46 39 13 15 23 68 -4 13 7 18 -6 4 0 19 5 26 8 9 3 16 -11 21 0 12 -7 20 -6 43 -21 24 -7 18 -31 40 -41 39 -36 21 -31 16 -23 0 -49 18 -18 13 -14 -3 -38 -3 -1 13 24 29 8 50 1 18 15 39 23 29 39 36 37 58 6 15 11 1 5 24 -9 13 -9 30 1 18 -18 22 -16 33 -2 15 5 15 1 30 9 20 15 25 27 24 21 29 13 11 23 10 31 20 25 9 8 7 30 -10 11 0 43 -7 9 -5 41 -6 21 1 14 7 29 9 14 9 17 -2 29 3 43 17 51 12 40 24 43 19 8 -6 12 6 7 14 31 7 19 11 32 -8 8 9 -3 15 -12 0 -19 -6 -7 11 -1 22 8 4 32 -14 13 9 -4 25 -22 -1 -6 6 14 19 -6 12 0 23 -8 7 -9 -11 -15 20 -11 25 -12 8 -1 10 -24 28 -10 29 -16 14 -13 19 -5 23 2 27 -22 32 -26 63 -9 12 -1 15 19 3 2 15 -11 4 -12 -8 -8 8 -1 18 -16 33 -7 35 6 13 11 8 0 26 20 37 21 14 12 19 -8 18 -13 12 -3 20 5 11 12 5 2 18 -11 21 -14 -8 -38 32 -5 13 -14 13 -4 17 -1 39 14 50 3 24 15 28 4 34 -1 40 13 36 -5 37 9 31 -8 23 0 17 6 21 4 34 -7 25 -14 26 -8 43 -15 51 -6 32 -6 11 -5 45 7 7 1 29 9 59 -4 12 -41 41 -15 25 -10 8 -14 19 -4 17 -16 15 -20 25 -4 44 4 24 -3 67 2 18 -2 17 13 29 5 52 -1 19 8 40 4 56 0 35 -7 58 3 28 8 21 12 47 17 38 19 24 25 41 16 15 22 13 22 18 23 6 31 25 42 25 16 17 20 13 59 25 53 40 17 32 20 12 27 29 10 6 10 18 32 30 18 28 4 13 12 13 15 32 38 53 17 31 21 18 3 18 -9 24 3 14 17 20 4 15 0 31 -5 10 1 16 -7 13 -5 31 4 37 3 11 33 39 7 29 -4 22 -2 50 10 23 23 23 10 24 26 32 0 28 4 13 -8 22 0 17 -9 28 -16 29 -10 45 5 35 -2 9 14 70 9 18 4 30 23 86 -4 29 11 27 26 43 32 26 9 12 28 18 36 32 14 25 9 8 9 20 11 38 13 26 18 27 17 35 23 32 27 21 50 51 18 24 53 26 40 54 10 27 14 20 23 54 42 35 24 54 12 21 5 31 14 26 25 23 3 10 17 10 5 11 19 7 7 12 -15 5 8 16 -19 24 -2 18 4 12 24 28 25 22 7 21 -2 22 9 37 8 10 2 39 -5 16 5 13 -2 17 -18 22 14 47 -7 37 -9 11 -8 22 0 30 -4 13 -10 12 -2 13 -14 25 -4 21 -9 25 -12 48 -6 10 -19 79 -11 7 -8 25 2 8 -11 27 -14 24 -20 14 -11 33 -20 21 -27 17 -23 42 -16 9 -14 17 -17 12 -12 3 -11 13 -16 31 -14 18 -6 22 0 40 -4 43 -4 15 -18 12 -26 36 -32 13 -63 34 -17 18 -28 14 -28 9 -17 14 -13 38 -33 36 -28 22 -6 10 -5 22 -9 18 -9 56 -6 24 0 30 -8 37 -2 23 -10 28 2 30 -5 24 0 26 3 19 -2 22 -8 19 -84 57 -23 19 -62 20 -38 3 -40 -21 -16 -3 -39 2 -23 -7 -41 5 -33 55 -23 31 -9 5 -16 20 -30 57 0 14 -10 26 -2 16 -9 13 -16 16 -1 10 -14 4 -36 28 -42 49 -23 19 -19 21 -5 13 4 30 -4 15 -17 7 -14 13 -33 61 -25 19 -16 20 -45 42 -21 35 -24 70 -10 44 -8 6 -25 -6 -20 6 -29 24 -21 11 -5 16 -20 8 -26 6 -5 9 -20 4 -6 17 -29 13 -13 30 -23 63 -20 30 -11 10 -13 20 -19 43 -18 29 -20 45 -13 48 -16 36 -21 21 -17 24 -27 25 -15 3 -8 14 -22 7 -20 17 -21 10 -24 26 -31 28 -10 2 -15 13 -56 62 -22 28 -9 17 -10 42 -8 10 -26 103 -22 47 -28 76 -13 18 -81 68 -10 4 -41 39 -31 16 -13 13 -4 13 -10 1 -10 15 -12 5 -19 24 -18 28 -2 9 -34 30 -13 20 -28 23 -7 16 -15 7 -35 43 -10 5 -20 21 -9 19 -40 38 -19 43 -19 37 -15 36 -22 20 3 28 -10 14 -3 49 -7 6 -6 27 5 14 -5 13 6 12 -5 13 -10 45 2 25 -6 10 -8 70 -2 48 7 28 2 26 -10 12 4 8 -12 25 -14 21 -8 5 -21 26 -9 26 -23 22 -23 4 -3 26 -15 24 -17 -4 -19 19 -49 28 -39 7 -27 -1 -15 -5 -38 3 -26 14 -40 23 -18 7 -10 9 -16 3 -11 17 -32 18 -3 12 -15 9 -8 13 -28 25 -63 28 -2 10 -28 10 -25 24 -1 12 -35 34 -30 37 -37 38 -9 13 -28 17 -4 8 -17 17 -36 51 -13 11 -40 7 -16 6 -30 21 -30 15 -15 11 -20 37 -22 33 4 3 -39 63 -15 28 -19 48 -8 32 -6 66 6 70 9 63 -11 26 -1 10 -13 28 -30 33 -45 40 -25 7 -38 23 -12 12 -36 24 -37 29 -23 26 -19 25 -27 21 -23 4 -26 1 -29 23 -52 35 -85 22 -48 21 -15 -3 -17 -11 -19 -3 -49 22 -36 22 -15 13 -47 58 -14 14 -34 83 -32 69 -17 27 1 11 -9 9 -17 44 -9 1 -20 13 1 13 -28 25 -34 14 -13 -2 -16 4 -33 19 -15 2 -4 13 -31 9 -26 29 -36 21 -7 30 -36 50 -35 68 -18 17 -20 7 -11 14 -6 14 -5 44 -13 57 -14 23 -3 22 2 35 6 15 6 31 10 16 1 17 18 47 6 42 13 27 5 32 0 31 6 43 1 16 -13 28 -2 32 -6 30 -1 25 -6 25 -12 17 -15 5 -27 18 -12 15 -2 9 -38 47 -7 23 -8 49 -8 79 -18 37 -28 22 -9 26 -13 10 2 8 -11 15 3 8 -11 20 5 9 -19 20 -9 -6 -16 14 -15 -8 -10 6 -7 39 -14 17 0 26 14 17 -27 38 -48 39 -6 14 -43 32 -18 -1 -6 7 -16 3 -6 14 -9 5 -16 -24 19 -9 6 -18 -26 -6 -7 -8 -7 -36 -20 -7 -79 -3 -30 8 -18 25 -12 4 -17 21 9 8 -12 15 -10 -13 -9 11 -20 15 -5 16 -25 17 -42 38 -21 21 -21 32 -29 18 -20 25 -38 23 -19 -1 -59 38 -15 6 -18 14 -26 12 -23 24 -37 12 -22 16 -32 32 -33 17 -11 1 -33 21 -26 25 -41 29 -41 51 -24 37 -22 42 2 7 -17 14 -11 21 -43 6 -13 14 -29 38 -14 25 -19 61 2 12 -17 50 -29 59 -28 76 -8 11 -38 19 -33 0 -4 10 -24 5 -1 10 -27 86 -1 8 -14 18 -31 54 -26 42 -13 53 -22 47 -16 45 -9 -1 -11 15 2 13 -12 25 -18 11 -21 27 -13 5 -32 22 -27 40 -15 11 -13 -2 -12 12 -14 6 -9 15 -16 10 -13 32 -31 66 -1 16 -37 76 -27 44 -8 28 -6 40 -22 68 -5 22 -13 22 -9 23 -2 17 -13 30 -16 21 -16 28 -16 36 -25 47 -16 24 -18 14 -29 56 -34 61 -21 62 -14 25 -12 45 -5 34 -12 23 -17 59 -22 107 -16 46 -24 44 -12 2 -35 63 -1 24 -6 16 -30 6 -9 15 -9 2 -2 26 -13 35 -36 61 -37 53 -18 13 -29 51 -32 71 -10 -2 -19 52 -21 41 -8 118 -15 13 -23 10 -5 19 3 21 -9 12 -18 5 -26 14 -7 8 -38 102 -8 13 -16 11 -33 6 -19 18 -15 23 -28 29 -22 10 -21 33 -15 18 -12 5 -21 18 -32 54 2 -4 -58 -7 -1765 -930 496 -2094 621 -2038 316 -750 353 -770 1042 -2366 171 -3117 86 -1044 564 -903 104 -522 -17 -467 -221 -310 -224 -126 -221 -40 4 -411 -890 -1153 -835 -1166 -732 -822 -133 -298 -147 -540 -94 -564 13 -425 64 -403 91 -340 29 -140 2 -293 30 -323 -92 -595 -134 -483 35 -133 169 -299 179 -232 189 -257 215 -276 295 -432 164 -292 130 -267 829 18 857 26 997 -42 216 -5 782 32 984 -25 412 -11 271 -4 90 1",
  "1102509019 Mamali|12617368 687138 -11 29 -5 20 0 46 -14 19 -5 48 -6 20 -10 13 -38 32 -11 40 -16 26 -10 40 -17 18 -12 35 -13 20 -10 37 -1 30 -30 70 -22 26 -5 32 -14 35 -14 45 -5 38 -15 38 -27 31 -12 4 -28 22 -13 27 -9 57 -7 2 3 38 -2 35 4 34 0 55 -11 32 -37 49 -17 27 -22 41 -30 75 -21 64 -21 51 -8 13 -24 70 -9 22 -22 41 -37 43 -13 13 -66 71 -12 12 -49 35 -16 32 -2 33 -10 23 -19 24 -28 26 -27 7 -14 8 -33 10 -11 -23 4 -27 18 -25 24 -13 11 -27 -4 -28 6 -14 10 -2 6 -16 18 -10 8 -15 19 7 17 -24 21 -23 6 -16 14 2 1 -14 -12 -16 0 -24 -13 0 1 -18 -31 -40 -8 -34 -17 -15 -2 -20 -15 9 -10 34 -33 19 6 9 -17 7 -7 -7 12 -22 -2 -22 26 -1 17 -22 3 -16 9 -13 18 5 1 -23 -6 -8 -21 -17 -20 -21 -16 -6 -21 21 -27 41 -27 15 -15 18 -14 36 10 11 8 17 -6 11 -2 22 -16 9 -9 16 -16 0 -21 7 -14 13 -10 0 -10 -14 -4 -22 -23 3 -22 8 26 43 -32 23 0 14 -11 19 -12 -4 -5 10 -20 18 -44 31 -32 12 -11 -1 -12 8 0 10 -11 9 -18 31 8 -16 -28 -23 -2656 -787 2168 -1904 1765 930 58 7",
  "1102509020 Matiao|12624385 694360 79 542 25 156 670 526 -80 666 -54 430 -76 283 -224 237 -132 147 -27 173 239 1584 -678 -35 -400 -22 -340 -1493 -81 -285 -23 -92 -439 -1593 2 -271 4 -225 14 -101 -10 -85 -30 -116 -38 -139 -22 -157 4 -16 71 -134 -191 -107 4 -15 -19 -19 -12 -4 -9 -17 26 -25 2 -8 19 -16 29 -16 60 -19 46 -13 57 -9 16 -5 10 -10 36 -10 11 -15 11 1 20 -28 5 -15 -3 -19 4 -11 -2 -23 18 -12 37 1 14 6 8 -13 27 -1 32 5 24 11 19 -7 4 10 38 -11 34 -19 0 -39 -11 -31 9 -23 23 -1 9 25 13 2 24 -3 47 -13 32 -3 8 -12 17 25 23 -4 28 3 52 13 12 39 12 7 11 -11 11 9 11 17 1 24 17 -4 21 -8 2 22 8 -3 9 -20 -15 -11 -13 -17 -12 -29 3 -20 -2 -18 -20 -42 -2 -39 -5 -9 -4 -25 4 -23 15 9 11 0 10 10 -2 8 10 39 -4 29 -11 17 22 0 17 -18 21 1 10 16 16 -7 10 16 -6 43 6 33 16 21 -2 -36 -8 -42 15 -9 1 28 -6 35 11 0 9 -8 6 -19 0 -19 16 -33 8 3 13 27 11 4 7 16 10 -4 46 -8 5 -19 -4 -7 -14 2 -15 -7 -11 11 -17 -39 17 -11 6 13 -3 18 10 6 15 -7 -8 -14 14 -19 10 -2 12 -14 3 -20 11 -12 -2 -46 4 -18 70 -198 -4 -14 -22 2 -1 -76 -3 -19 34 -6 75 -6 18 0 18 -33 -4 -7 27 -37 12 0 21 18 -39 49 -33 36 -5 14 -4 46 -4 16 -48 2 -22 6 -29 79 -44 129 6 53 8 18 27 9 8 11 26 4 10 -4 9 10 -6 11 16 34 25 7 17 -20 26 -5 6 -11 13 4 -7 -21 20 -9 12 -1 11 -13 17 -11 2 -10 20 -22 4 9 19 -9 2 10 17 0 33 11 1 -25 14 -4 -5 -23 30 -16 21 7 -1 -10 14 -9 3 -11 14 -10 -2 -35 8 -17 71 56 -61 105 -207 622 -61 47 -28 23 -30 36 90 -19 224 -52",
  "1102509021 Mayo|12633747 700530 -6 -2 -146 885 -654 1953 -1483 -569 -2094 -789 79 -157 174 -212 48 -40 189 -130 -2 -127 106 -82 126 -94 102 -77 149 -230 131 -148 95 -159 116 -96 112 -39 128 -141 152 -410 995 -951 221 -168 -22 -19 23 -25 24 25 41 50 69 80 23 35 9 38 20 30 -4 35 21 37 78 150 39 49 4 16 37 54 16 33 48 84 4 17 9 10 18 29 3 11 18 26 22 39 8 6 3 15 52 53 5 13 47 71 36 39 41 66 29 35 22 23 27 52 16 21 32 36 16 2 22 14 15 30 15 23 28 30 46 63 19 20 14 10 46 41 13 1 20 21 1 6 79 72 17 11 47 42 19 14 53 43 66 47 21 17 37 17",
  "1102509022 Sainz|12621506 701210 -1446 109 -1808 1291 -1701 203 137 -2877 1913 -133 367 6 645 19 275 20 63 7 998 -2365 486 -1116 53 -119 136 -300 93 -212 94 -82 166 -151 152 -2 77 1 174 -71 33 -12 431 158 439 1593 23 92 81 285 340 1493 -405 430 -311 325 -1578 1009",
  "1102509023 Sanghay|12616688 699936 -137 2877 -1003 -268 -2085 233 -781 -4608 302 -2002 -383 -882 2557 943 -423 1088 286 697 -6 723 150 435",
  "1102509024 Tagabakid|12633747 700530 12 8 16 2 22 20 24 9 9 -2 27 15 43 9 35 11 15 2 19 12 21 4 29 12 20 -1 15 16 11 -3 32 3 26 -4 29 -11 25 -7 7 8 18 -4 14 6 6 -5 21 9 23 -2 11 7 21 1 7 -4 23 9 16 -1 14 -9 16 3 7 -11 16 -2 40 -32 17 -9 47 -17 9 4 16 -11 8 7 19 -8 11 1 24 -15 18 4 25 -15 12 -1 22 -14 14 -2 53 -28 7 -1 26 -15 24 -10 13 -20 12 -6 22 7 44 -27 12 -4 10 -12 18 1 14 -13 16 -5 23 -1 7 -13 27 0 9 16 31 0 72 -14 32 6 15 8 14 0 32 13 11 -3 10 7 16 -1 37 13 38 5 32 -1 39 -19 22 -18 10 -12 13 -3 17 -14 17 -9 14 -1 27 -8 15 -17 9 -1 19 -20 36 -26 8 -17 27 -29 11 -22 3 -18 16 -8 38 -65 6 -28 6 -16 -10 -14 16 -6 -6 -22 18 -5 15 -16 0 -9 22 -14 15 -5 4 -15 40 -15 7 -7 27 -4 20 6 39 -9 16 3 11 -14 11 -23 33 -34 10 -21 11 -4 9 12 12 -1 16 -11 11 0 14 -10 -2 -30 -12 -29 -5 -23 21 0 20 -19 48 -6 26 -20 17 -1 14 -34 -8 -9 3 -16 -4 -36 11 -8 -1 27 33 -11 9 -8 -4 -9 19 -25 22 -7 5 -16 26 -2 -6 -14 -4 -28 17 -28 12 -11 15 1 45 -42 6 -23 10 -15 18 -13 24 -8 16 8 -3 12 7 7 57 -27 31 -6 -19 -36 22 -59 21 -26 20 -5 -6 19 17 9 33 -6 30 -2 13 8 25 5 15 -2 23 11 15 1 17 9 47 10 7 -6 25 8 8 -8 47 -17 5 -8 31 -5 27 3 10 6 45 9 14 -3 12 10 55 6 31 -12 42 -3 41 2 18 12 6 10 30 17 8 -4 20 14 21 5 13 -4 47 3 28 10 31 24 105 400 -187 2356 -764 125 -3661 1114 654 -1953 146 -885",
  "1102509025 Tagbinonga|12624518 709530 -1786 1194 -985 -1086 73 -1362 314 -3147 200 -2392 -38 -493 -277 -562 862 -91 436 14 82 100 -42 90 45 51 101 40 427 591 609 781 261 2235 -46 663",
  "1102509026 Taguibo|12622019 701682 277 562 38 493 -200 2392 -314 3147 -73 1362 -2329 -3578 -999 -895 -1868 -2352 1701 -203 1808 -1291 1446 -109",
  "1102509027 Tamisan|12627458 683328 1 14 -11 29 -16 6 -14 -6 -13 -13 -17 -29 -28 -4 -12 -7 -10 -27 -17 -7 -7 -23 6 -24 -6 -16 -5 -60 17 -25 10 -3 28 -36 1 -13 22 4 12 -19 16 1 19 -9 13 6 7 26 -5 23 5 21 18 18 1 13 14 16 4 34 -8 22 0 19 -7 3 -16 -12 -9 22",
  "1102509027 Tamisan|12633023 683477 -378 242 -327 249 -114 114 -150 278 -199 150 -150 149 -221 15 -192 261 -14 26 -471 717 -85 598 -766 324 -87 -66 47 0 -6 -25 13 2 18 13 17 0 19 -17 12 -4 5 -14 34 -13 -2 -19 -19 7 -25 -16 -5 -14 10 -16 20 -11 13 -1 26 -15 17 -16 -4 -8 21 -43 8 -9 4 -23 8 -13 -4 -63 9 -12 -11 -16 18 -14 39 -10 0 -8 -46 -3 -12 -6 3 -15 31 -12 -26 -3 -16 -9 3 -11 13 -7 37 0 1 -9 -44 -1 -8 -4 -1 -18 -16 -16 2 -28 17 -18 35 -6 3 -17 -49 4 -15 -23 -6 -15 16 -20 -3 -11 15 -14 26 -5 6 -8 -4 -32 2 -19 -6 -41 2 -10 -12 -42 -9 -71 -6 -11 0 -17 -8 -12 1 -14 -10 -42 0 -15 -14 -23 8 -13 -14 -39 2 -11 -10 -40 -16 -2 1 -16 8 -7 -10 -21 -7 9 -29 -10 -8 -19 -11 -13 -9 -22 -1 -13 -19 -12 -22 -27 -11 -2 -15 -24 -15 -4 -14 -22 -1 -22 -16 -1 -5 -9 1 -21 -10 -4 -22 26 -7 2 -20 -33 4 -31 -18 -3 -13 -30 -20 -17 -10 -27 3 -13 -6 -31 5 -11 -13 -6 5 -30 -13 -34 7 -11 -3 -11 29 -4 2 -13 -7 -16 -18 7 -5 8 -22 -10 2 -14 17 -3 12 -9 3 -17 -19 -17 -24 -31 -21 9 -12 17 -14 -1 -30 10 -18 -11 -9 11 -15 -5 12 -19 -12 -11 -27 -6 4 -17 -11 -14 13 -6 16 9 6 12 21 -28 -12 -14 -41 19 -16 -15 -7 -17 -29 -12 -1 -7 25 -27 3 -12 12 -7 18 0 -3 -14 -13 5 -11 -27 -15 -10 -18 17 -6 -11 -13 7 -11 -9 9 -10 -19 -33 -21 28 -30 -8 -13 -12 -15 -2 -15 -15 -8 9 -25 -7 -21 5 -5 8 -36 -3 -14 -11 -16 13 -14 2 -19 -11 -36 6 -16 -4 -16 3 -20 -7 -13 4 -33 2 -12 4 -42 -3 -2 -19 -10 -18 -10 7 8 18 -10 9 -12 -2 -5 -18 5 -14 -10 -8 -16 2 -17 -5 -11 4 3 20 25 -4 2 15 -19 24 -20 5 -13 -4 -10 -14 -21 10 -20 22 -12 1 -15 -17 -19 3 -5 10 -17 -14 -12 -2 -25 -23 1 -26 -46 16 -7 -17 -14 1 -30 -33 -15 1 -13 -13 -15 1 -5 -14 -29 -8 -12 -14 2 -8 -17 -10 -8 1 -15 -20 -2 -11 -13 -8 -9 -13 -3 -23 -16 -2 7 -30 -5 -7 -14 -94 7 -41 15 -37 42 -45 54 -75 21 -24 13 -22 48 -97 46 -83 6 -19 11 -11 10 -20 15 -8 48 -62 16 -11 21 -7 14 -13 38 -45 10 -9 55 -41 21 -21 8 0 19 -27 22 -11 14 -25 11 -11 9 -42 -8 -55 -11 -10 -10 -18 -4 -23 4 -18 9 -12 20 -11 3 -17 7 -10 5 -28 -5 -25 -14 -26 -26 -61 -20 -26 -33 -49 -12 -15 -42 -39 -27 -53 -4 -22 -11 -3 -6 -16 -27 -31 -27 -21 -23 -10 -34 -1 -16 -3 -25 -25 -4 -11 -3 -50 6 -59 14 -75 8 -87 9 -40 7 -18 3 -22 -4 -15 1 -28 776 151 225 11 2383 715 142 43"
  });
  static int[][] decode(String[] lines){
   int[][] out=new int[lines.length][];
   for(int n=0;n<lines.length;n++){
    String line=lines[n];
    String[] values=line.substring(line.indexOf('|')+1).split(" ");
    int[] p=out[n]=new int[values.length+5];
    p[0]=Integer.parseInt(line.substring(0,10));
    p[1]=p[3]=Integer.MAX_VALUE;
    int x=0,y=0;
    for(int i=0;i<values.length;i+=2){
     p[i+5]=x+=Integer.parseInt(values[i]);p[i+6]=y+=Integer.parseInt(values[i+1]);
     p[1]=Math.min(p[1],x);p[2]=Math.max(p[2],x);
     p[3]=Math.min(p[3],y);p[4]=Math.max(p[4],y);
    }
   }
   return out;
  }
 }
 static boolean inMati(double lat,double lon){
  if(!Double.isFinite(lat)||!Double.isFinite(lon))return false;
  double x=lon*100000,y=lat*100000;
  if(Math.hypot(x-12628302,y-692443)<=18)return true;
  boolean waterfront=y>=694930&&y<=695150&&x>=12620970&&x<=12621450;
  for(int[] p:Area.rings){
   int pad=p[0]==1102509005&&waterfront?320:20;
   if(x<p[1]-pad||x>p[2]+pad||y<p[3]-pad||y>p[4]+pad)continue;
   boolean inside=false;
   for(int i=5,j=p.length-2;i<p.length;j=i,i+=2){
    double a=p[j],b=p[j+1],c=p[i],d=p[i+1],dx=c-a,dy=d-b;
    if((b>y)!=(d>y)&&x<a+(y-b)*dx/dy)inside=!inside;
    if(x<Math.min(a,c)-pad||x>Math.max(a,c)+pad||y<Math.min(b,d)-pad||y>Math.max(b,d)+pad)continue;
    double t=Math.min(1,Math.max(0,((x-a)*dx+(y-b)*dy)/Math.max(1,dx*dx+dy*dy)));
    if(Math.hypot(x-a-t*dx,y-b-t*dy)<=pad)return true;
   }
   if(inside)return true;
  }
  return false;
 }
}
