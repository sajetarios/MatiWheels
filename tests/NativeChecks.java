package ph.matiwheels;
import org.json.JSONObject;

public final class NativeChecks {
 static void check(boolean ok){if(!ok)throw new AssertionError();}
 public static void main(String[] args) throws Exception{
  check(RideActions.inMati(6.9171,126.179)); // Badas
  check(RideActions.inMati(6.8707,126.3118)); // Bobon
  check(RideActions.inMati(7.01,126.2313)); // Buso
  check(RideActions.inMati(6.5456,126.2036)); // Cabuaya
  check(RideActions.inMati(6.9662,126.2042)); // Central
  check(RideActions.inMati(6.9677,126.172)); // Culian
  check(RideActions.inMati(6.9239,126.2726)); // Dahican
  check(RideActions.inMati(6.9241,126.126)); // Danao
  check(RideActions.inMati(6.9097,126.1491)); // Dawan
  check(RideActions.inMati(6.9928,126.307)); // Don Enrique Lopez
  check(RideActions.inMati(6.9833,126.264)); // Don Martin Marundan
  check(RideActions.inMati(7.0381,126.2611)); // Don Salvador Lopez, Sr.
  check(RideActions.inMati(6.3417,126.1965)); // Langka
  check(RideActions.inMati(6.8186,126.3213)); // Lawigan
  check(RideActions.inMati(6.9473,126.1437)); // Libudon
  check(RideActions.inMati(6.4452,126.2019)); // Luban
  check(RideActions.inMati(6.7424,126.2204)); // Macambol
  check(RideActions.inMati(6.8759,126.1557)); // Mamali
  check(RideActions.inMati(6.9613,126.2404)); // Matiao
  check(RideActions.inMati(7.0082,126.3204)); // Mayo
  check(RideActions.inMati(6.9942,126.2175)); // Sainz
  check(RideActions.inMati(6.9895,126.1395)); // Sanghay
  check(RideActions.inMati(7.0103,126.3556)); // Tagabakid
  check(RideActions.inMati(7.0688,126.2333)); // Tagbinonga
  check(RideActions.inMati(7.0561,126.205)); // Taguibo
  check(RideActions.inMati(6.8451,126.3027)); // Tamisan
  check(RideActions.inMati(6.8667,126.3251));
  check(!RideActions.inMati(6.86,126.22));
  check(!RideActions.inMati(Double.NaN,126.21));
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
  JSONObject paid=RideActions.fields("sponsored",1,"ref","ad-first","driver","Alex","badge","Top rated","rating",5,"votes",40);
  check(RideActions.badge(paid).isEmpty());
  check(RideActions.badge(paid,true).equals("Sponsored · Ad"));
  check(RideActions.badge(RideActions.fields("badge","Sponsored")).isEmpty());
  check(RideActions.badge(null).isEmpty());
  check(RideActions.badge(RideActions.fields("rating",4.8,"votes",3)).isEmpty());
  check(RideActions.badge(RideActions.fields("badge","Top rated","rating",5,"votes",40)).isEmpty());
  check(RideActions.badge(RideActions.fields("monthlyTopRated",true,"monthlyRating",4.9,"monthlyVotes",12)).equals("Top rated · 30 days"));
  JSONObject earned=RideActions.fields("ref","earned","sponsored",true,"monthlyTopRated",true);
  check(RideActions.badge(earned).equals("Top rated · 30 days"));
  check(RideActions.badge(earned,true).equals("Sponsored · Ad\nTop rated · 30 days"));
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
  org.json.JSONArray manyAds=new org.json.JSONArray().put(paid);
  for(int i=1;i<12;i++)manyAds.put(RideActions.fields("ref","ad-"+i,"sponsored",true));
  JSONObject discovery=RideActions.fields("sponsored",manyAds,"monthlyTopRated",new org.json.JSONArray().put(earned).put(earned)
    .put(RideActions.fields("ref","unpaid-earned","monthlyTopRated",true)),"choices",manyAds);
  check(RideActions.discoveryRows(discovery,false).length()==1);
  check(RideActions.discoveryRows(discovery,false).getJSONObject(0).getString("ref").equals("ad-first"));
  check(RideActions.discoveryRows(discovery,true).length()==2);
  discovery.put("sponsored",new org.json.JSONArray());
  check(RideActions.discoveryRows(discovery,false).length()==0);
  check(RideActions.discoveryRows(RideActions.fields("choices",manyAds),false).length()==0);
  check(RideActions.discoveryRows(null,false).length()==0);
  System.out.println("Native label and selection helpers passed.");
  System.out.println("Native earned recognition is independent of ads; explicit paid selection is limited to one.");
  double[][] stops={{6.95012,126.21707},{6.9568,126.20755}};
  String pickup="https://waze.com/ul?ll=6.95012%2C126.21707&navigate=yes&utm_source=matiwheels";
  String destination="https://waze.com/ul?ll=6.9568%2C126.20755&navigate=yes&utm_source=matiwheels";
  check(RideActions.navigationUrl(null,stops).isEmpty());
  for(int stage=0;stage<=7;stage++){
   String url=RideActions.navigationUrl(RideActions.fields("s",stage,"id","current","a",0,"b",1),stops);
   check(stage==2?pickup.equals(url):stage==3||stage==4?destination.equals(url):url.isEmpty());
  }
  check(RideActions.navigationUrl(RideActions.fields("s",2,"a",0,"b",1),stops).isEmpty());
  check(RideActions.navigationUrl(RideActions.fields("s",2,"id","current","a",-1,"b",1),stops).isEmpty());
  check(RideActions.navigationUrl(RideActions.fields("s",2,"id","current","pin",new org.json.JSONArray().put(6.95).put(126.22)),stops)
    .equals("https://waze.com/ul?ll=6.95%2C126.22&navigate=yes&utm_source=matiwheels"));
  check(RideActions.navigationUrl(RideActions.fields("s",2,"id","current","pin",new org.json.JSONArray().put(0).put(0)),stops).isEmpty());
  check(RideActions.navigationUrl(RideActions.fields("s",2,"id","current","pin",new org.json.JSONArray().put("https://attacker.invalid").put(126.22)),stops).isEmpty());
  check(RideActions.navigationUrl(RideActions.fields("s",4,"id","current","a",0,"b",1,"pin",new org.json.JSONArray().put(6.95).put(126.22)),stops).equals(destination));
  check(RideActions.navigationUrl(RideActions.fields("s",4,"id","current","a",0,"b",1,"destPin",new org.json.JSONArray().put(6.8707).put(126.3118)),stops)
    .equals("https://waze.com/ul?ll=6.8707%2C126.3118&navigate=yes&utm_source=matiwheels"));
  check(RideActions.navigationUrl(RideActions.fields("s",4,"id","current","a",0,"b",1,"destPin",new org.json.JSONArray().put(0).put(0)),stops).isEmpty());
  System.out.println("Native Waze handoff uses only the current accepted ride leg.");
  String locSource=new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get("assets/locations.js")),"UTF-8");
  org.json.JSONArray parsed=RideActions.parseLocations(locSource);
  check(parsed.length()==685);
  check("Mati Baywalk".equals(parsed.getJSONArray(0).getString(0)));
  boolean foundBobon=false;
  for(int i=0;i<parsed.length();i++){
   org.json.JSONArray row=parsed.getJSONArray(i);
   check(RideActions.inMati(row.getDouble(1),row.getDouble(2)));
   if(row.getString(0).contains("Bobon"))foundBobon=true;
  }
  check(foundBobon);
  check("Strong".equals(RideActions.gpsQuality(8f)));
  check("Good".equals(RideActions.gpsQuality(25f)));
  check("Fair".equals(RideActions.gpsQuality(50f)));
  check("Weak".equals(RideActions.gpsQuality(90f)));
  System.out.println("Native locations.js parser loaded "+parsed.length()+" verified Mati locations.");
 }
}
