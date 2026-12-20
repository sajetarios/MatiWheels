package ph.matiwheels;

import java.io.*;
import java.net.URL;
import java.nio.file.Files;

final class UpdatePolicyTest {
 static void require(boolean ok){if(!ok)throw new AssertionError();}
 public static void main(String[] args)throws Exception{
  String good="https://github.com/sajetarios/MatiWheels/releases/latest/download/android.json";
  require(UpdatePolicy.allowed(new URL(good)));
  require(UpdatePolicy.allowed(new URL("https://release-assets.githubusercontent.com/github-production-release-asset/x")));
  for(String bad:new String[]{"http://github.com", "https://github.com.example", "https://github.com@other.org","https://other.org@github.com","https://github.com:8123"})
   require(!UpdatePolicy.allowed(new URL(good.replace("https://github.com",bad))));
  require(!UpdatePolicy.allowed(new URL(good.replace("sajetarios","other"))));
  String hash="ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
  require(UpdatePolicy.valid(58,"0.58",hash,3,57));
  require(!UpdatePolicy.valid(57,"0.57",hash,3,57));
  require(!UpdatePolicy.valid(56,"0.56",hash,3,57));
  require(!UpdatePolicy.valid(58,"../0.58",hash,3,57));
  require(!UpdatePolicy.valid(58,"0.58",hash,33554433,57));
  File f=File.createTempFile("mw-test",".apk");
  try{
   Files.write(f.toPath(),"abc".getBytes("UTF-8"));
   require(UpdatePolicy.matches(f,3,hash));
   require(!UpdatePolicy.matches(f,4,hash));
   Files.write(f.toPath(),"xyz".getBytes("UTF-8"));
   require(!UpdatePolicy.matches(f,3,hash));
   try{UpdatePolicy.copy(new FileInputStream(f),new ByteArrayOutputStream(),2);throw new AssertionError();}
   catch(IOException expected){}
  }finally{f.delete();}
  System.out.println("Native update policy passed");
 }
}
