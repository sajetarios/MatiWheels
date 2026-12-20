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
 static String navigationUrl(JSONObject trip,double[][] stops){
  if(trip==null||value(trip,"id").isEmpty()||trip.optInt("s")<2||trip.optInt("s")>4)return "";
  boolean pickup=trip.optInt("s")==2;
  org.json.JSONArray point=pickup?trip.optJSONArray("pin"):null;
  int index=trip.optInt(pickup?"a":"b",-1);
  double lat,lon;
  if(point!=null){
   if(point.length()!=2)return "";
   lat=point.optDouble(0,Double.NaN);lon=point.optDouble(1,Double.NaN);
  }else{
   if(stops==null||index<0||index>=stops.length||stops[index].length!=2)return "";
   lat=stops[index][0];lon=stops[index][1];
  }
  if(!Double.isFinite(lat)||!Double.isFinite(lon)||lat<6.9||lat>6.99||lon<126.17||lon>126.31)return "";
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
}
