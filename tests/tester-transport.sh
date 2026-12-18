#!/bin/bash
# Verify cookie-free transport using no network or real account data.
set -euo pipefail
cd "$(dirname "$0")/.."
d=$(mktemp -d)
trap 'rm -rf -- "$d"' EXIT
cat >"$d/Main.java" <<'JAVA'
package ph.matiwheels;
import java.net.*;
import java.io.IOException;
class Main {
  static final String END="https://matiwheels-pilot.pages.dev/api/pilot";
  static class Reply extends HttpURLConnection {
    int code; String type;
    Reply(int code,String type){super(null);this.code=code;this.type=type;}
    public int getResponseCode(){return code;}
    public String getContentType(){return type;}
    public boolean usingProxy(){return false;}
    public void connect(){}
    public void disconnect(){}
  }
  public static void main(String[] args) throws Exception {
    PilotAccess ui=new PilotAccess(new Main());
    ui.showIfNeeded();
    for(String url:new String[]{END,END+"/photo"}){
      HttpURLConnection c=PilotAccess.open(url,ui);
      if(c.getInstanceFollowRedirects() || c.getRequestProperty("Cookie")!=null)throw new AssertionError();
    }
    for(String url:new String[]{END+"/other",END+"/../admin","https://other.invalid/api/pilot"}){
      try{PilotAccess.open(url,ui);throw new AssertionError();}catch(IOException expected){}
    }
    for(int code:new int[]{200,401,403,409,429}){
      if(PilotAccess.status(new Reply(code,"application/json; charset=utf-8"),ui)!=code)throw new AssertionError();
    }
    for(Reply r:new Reply[]{new Reply(302,"application/json"),new Reply(200,"text/html"),new Reply(403,null)}){
      try{PilotAccess.status(r,ui);throw new AssertionError();}catch(IOException expected){}
    }
    ui.clear();ui.close();
    System.out.println("Tester transport checks passed");
  }
}
JAVA
java -jar "${SDK:?Set SDK}/ecj.jar" -1.8 -proc:none -d "$d" "$d/Main.java" android/testers/PilotAccess.java
java -cp "$d" ph.matiwheels.Main
