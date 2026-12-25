// Single verification command; builds only a disposable standalone service.
import {mkdtempSync,writeFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {spawnSync} from "node:child_process";
const root=fileURLToPath(new URL("../../",import.meta.url)), temp=mkdtempSync(join(tmpdir(),"mati-maps-verify-"));
const manifest=join(temp,"hosting.json"),out=join(temp,"dist");
writeFileSync(manifest,JSON.stringify({project_id:"isolated-local-test",d1:"DB"}));
const run=(args,cwd=root,env=process.env)=>{
 const r=spawnSync(process.execPath,args,{cwd,env,stdio:"inherit"});
 if(r.status!==0)throw Error("Verification command failed: "+args.join(" "));
};
try{
 const tests=["mati-maps","mati-road-routing","mati-navigation-lab","mati-field-validation","mati-place-picker","mati-traffic-management"].map(t=>"tests/"+t+".test.js");
 run(["--test",...tests,"maps/traffic-management/dashboard/test-report-location.mjs","maps/standalone/test-compact.mjs","maps/standalone/test-service-client.mjs","maps/standalone/test-integration.mjs"]);
 run(["maps/traffic-management/dashboard/build.mjs","--manifest",manifest,"--out",out]);
 run([resolve(root,"maps/traffic-management/dashboard/test-hosted.mjs")],out,{...process.env,MATI_TEST_DIST:out});
 console.log("Mati Maps isolated release verification passed.");
}finally{rmSync(temp,{recursive:true,force:true})}
