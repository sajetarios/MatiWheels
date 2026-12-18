package ph.matiwheels;
import org.json.JSONObject;

public final class NativeChecks {
 static void check(boolean ok){if(!ok)throw new AssertionError();}
 public static void main(String[] args){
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
