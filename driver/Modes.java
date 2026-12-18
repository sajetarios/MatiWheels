package ph.matiwheels;

import android.app.*;
import android.content.Intent;
import android.widget.EditText;
import java.util.UUID;
import org.json.JSONObject;

// No credentials in intents, preferences or saved instance state.
final class Modes {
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
