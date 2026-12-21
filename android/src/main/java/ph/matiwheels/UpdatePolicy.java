package ph.matiwheels;

import java.io.*;
import java.net.URL;
import java.security.*;

final class UpdatePolicy {
 static boolean allowed(URL url){
  return "https".equals(url.getProtocol())&&url.getUserInfo()==null&&url.getPort()==-1&&
   url.getQuery()==null&&url.getRef()==null&&"matiwheels.com".equals(url.getHost())&&
   ("/downloads/android.json".equals(url.getPath())||"/downloads/MatiWheels.apk".equals(url.getPath()));
 }
 static boolean valid(int code,String version,String hash,int size,int installed){
  return code>installed&&version.matches("[0-9]{1,5}\\.[0-9]{1,5}")&&hash.matches("[a-f0-9]{64}")&&size>0&&size<=32*1024*1024;
 }
 static void copy(InputStream in,OutputStream out,int remaining)throws IOException{
  byte[] b=new byte[32768];
  for(int n;(n=in.read(b))!=-1;){
   remaining-=n;
   if(remaining<0)throw new IOException("Oversized download");
   out.write(b,0,n);
  }
 }
 static boolean matches(File f,int size,String expected)throws Exception{
  if(!f.isFile()||f.length()!=size)return false;
  MessageDigest digest=MessageDigest.getInstance("SHA-256");
  try(InputStream in=new FileInputStream(f)){
   byte[] buf=new byte[32768];
   for(int n;(n=in.read(buf))!=-1;)digest.update(buf,0,n);
  }
  StringBuilder hex=new StringBuilder();
  for(byte b:digest.digest())hex.append(String.format("%02x",b&255));
  return expected.equals(hex.toString());
 }
}
