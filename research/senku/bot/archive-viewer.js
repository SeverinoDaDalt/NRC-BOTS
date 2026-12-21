import http from 'node:http';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {resolve,join} from 'node:path';

/** Read-only historical monitor. DOGG names are persisted in saved data;
 * replays continue using their original frozen rules and policies. */
export async function startArchiveViewer({source,dataDir,port,mode}) {
 const checkpoint=JSON.parse(await readFile(join(dataDir,'checkpoint.json'),'utf8'));
 const {startTrainingServer}=await import(pathToFileURL(join(resolve(source),'bot/training-server.js')));
 const historical=await startTrainingServer({port:0,dataDir,autostart:false});
 const upstream=`http://127.0.0.1:${historical.server.address().port}`;
 const server=http.createServer(async(req,res)=>{
  if(req.method!=='GET'){res.writeHead(403,{'Content-Type':'application/json'});res.end('{"error":"DOGG is archived; controls disabled."}');return;}
  try{
   const response=await fetch(upstream+req.url);let body=Buffer.from(await response.arrayBuffer());
   const type=response.headers.get('content-type')??'application/octet-stream';
   if(type.includes('application/json')){
    const value=JSON.parse(body);
    if(req.url.startsWith('/api/state')){value.family='DOGG';value.config={...value.config,family:'DOGG',depth:1};}
    body=Buffer.from(JSON.stringify(value));
   }else if(type.includes('text/html'))body=Buffer.from(body.toString().replace('<title>','<title>DOGG · ').replace('<h1>','<p class="eyebrow">DOGG · SAVED TRAINING · READ ONLY</p><h1>'));
   else if(req.url==='/dashboard.js')body=Buffer.from(body.toString().replace("names.set('baseline', 'Founding-Rook'); names.set('random', 'Random-Sparrow');",''));
   res.writeHead(response.status,{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...(response.headers.get('content-security-policy')?{'Content-Security-Policy':response.headers.get('content-security-policy')}: {})});res.end(body);
  }catch{res.writeHead(500);res.end('Historical view unavailable.');}
 });
 await new Promise((accept,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',accept)});
 return {async close(){await new Promise(accept=>server.close(accept));await historical.close();}};
}
if(process.argv[1]===new URL(import.meta.url).pathname){
 const args=Object.fromEntries(Array.from({length:(process.argv.length-2)/2},(_,i)=>[process.argv[2+i*2].slice(2),process.argv[3+i*2]]));
 const viewer=await startArchiveViewer({...args,port:Number(args.port)});
 for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>viewer.close().then(()=>process.exit(0)));
 console.log(`DOGG saved dashboard http://localhost:${args.port}/`);
}
