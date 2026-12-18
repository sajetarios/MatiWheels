package ph.matiwheels;
import org.json.JSONObject;

public final class NativeChecks {
 static void check(boolean ok){if(!ok)throw new AssertionError();}
 public static void main(String[] args){
  String host=PilotAccess.ORIGIN,team="sample.cloudflareaccess.com";
  check(PilotAccess.allowed(host+"/",team));
  check(PilotAccess.allowed("https://"+team+"/login",team));
  check(!PilotAccess.allowed(host+".example.com/",team));
  check(!PilotAccess.allowed(host+"@attacker.invalid/",team));
  check(!PilotAccess.allowed("http://"+team+"/login",team));
  check(!PilotAccess.allowed("file:///data/test",team));
  check(!PilotAccess.allowed("https://other.cloudflareaccess.com/",team));
  String fixture="CF_Authorization=local.test.fixture";
  check(fixture.equals(PilotAccess.sessionFor(PilotAccess.API,"other=abcd; "+fixture)));
  check(fixture.equals(PilotAccess.sessionFor(PilotAccess.API+"/photo",fixture)));
  check(PilotAccess.sessionFor(host+"/admin/placements",fixture)==null);
  check(PilotAccess.sessionFor("https://other.invalid/api/pilot",fixture)==null);
  check(PilotAccess.sessionFor(PilotAccess.API,null)==null);
  check(PilotAccess.sessionFor(PilotAccess.API,"unrelated=foo")==null);
  check(PilotAccess.sessionFor(PilotAccess.API,fixture+"\r\nHeader: bad")==null);
  System.out.println("Private Access destination and session checks passed.");
  check(!RideActions.available(null));
  for(int stage=0;stage<=7;stage++){
   check(RideActions.available(RideActions.fields("s",stage,"id","ride"))==(stage>=2&&stage<=5));
   check(!RideActions.available(RideActions.fields("s",stage)));
  }
  JSONObject paid=RideActions.fields("sponsored",1,"driver","Alex","badge","Top rated","rating",5,"votes",40);
  check(RideActions.badge(paid).equals("Sponsored · Paid placement"));
  check(RideActions.badge(RideActions.fields("badge","Sponsored")).startsWith("Sponsored"));
  check(RideActions.badge(RideActions.fields("rating",4.8,"votes",3)).equals("Top rated"));
  check(RideActions.badge(RideActions.fields("rating",5,"votes",1)).isEmpty());
  check(RideActions.badge(RideActions.fields("rating",4.79,"votes",10)).isEmpty());
  check(RideActions.flag(RideActions.fields("direct",1),"direct"));
  check(RideActions.flag(RideActions.fields("canQuote",true),"canQuote"));
  check(!RideActions.flag(RideActions.fields("direct",false),"direct"));
  check(RideActions.driverLine(paid).contains("Alex"));
  check(RideActions.driverLine(RideActions.fields("previous",1)).contains("Previous driver"));
  check(RideActions.driverLine(RideActions.fields("preferred",true)).contains("Preferred"));
  check(RideActions.value(RideActions.fields("ref",JSONObject.NULL),"ref").isEmpty());
  check(RideActions.value(null,"ref").isEmpty());
  System.out.println("Native label and selection helpers passed.");
 }
}
