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
  String label=value(car,"badge");
  if(flag(car,"sponsored")||label.toLowerCase(Locale.ROOT).contains("sponsor"))
   return "Sponsored · Paid placement";
  if(!label.isEmpty())return label;
  return car.optInt("votes")>=3 && car.optDouble("rating",0)>=4.8?"Top rated":"";
 }
 static String driverLine(JSONObject car){
  String rating=car.optInt("votes")>0?"★ "+car.optString("rating")+" ("+car.optInt("votes")+")":"New driver";
  return value(car,"driver")+"  ·  "+rating+"  ·  Online"+(flag(car,"preferred")?"  ·  Preferred":flag(car,"previous")?"  ·  Previous driver":"");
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
 void sponsorship(AlertDialog.Builder wallet){
  JSONObject ad=m.t.optJSONObject("ad");
  String state=value(ad,"state");
  if("active".equals(state)){
   wallet.setNeutralButton("Sponsored",(d,k)->new AlertDialog.Builder(m).setTitle("Sponsored placement")
    .setMessage("Visible to eligible passengers until "+android.text.format.DateFormat.format("MMM d, h:mm a",ad.optLong("ends"))+" (device time). Paid placement is labeled separately from reviews.")
    .setPositiveButton("Done",null).show());
  }else if("pending".equals(state)){
   wallet.setNeutralButton("Withdraw ad",(d,k)->new AlertDialog.Builder(m).setTitle("Withdraw pending request?")
    .setNegativeButton("Keep",null).setPositiveButton("Withdraw",(e,j)->change("withdrawAd",fields(),()->m.toast("Request withdrawn"))).show());
  }else wallet.setNeutralButton("Promote",(d,k)->new AlertDialog.Builder(m).setTitle("Sponsored placement")
   .setMessage("Request 24 hours of placement for ₱25 in test credits. Super Admin must approve it. Eligible passengers will see a Sponsored label. This does not change your rating.")
   .setNegativeButton("Cancel",null).setPositiveButton("Request · ₱25",(e,j)->change("promote",fields("amount",25),()->m.toast("Sent for admin approval"))).show());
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
 boolean render(int stage){
  JSONObject tr=m.t;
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
