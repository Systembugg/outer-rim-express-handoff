// Zero-dependency static server:  node serve.mjs [port]
import http from 'node:http';import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';
const root=path.dirname(fileURLToPath(import.meta.url)),port=+process.argv[2]||5173;
const T={'.html':'text/html; charset=utf-8','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.json':'application/json','.glb':'model/gltf-binary','.webp':'image/webp','.png':'image/png','.jpg':'image/jpeg','.mp3':'audio/mpeg','.woff2':'font/woff2','.wasm':'application/wasm'};
http.createServer((q,r)=>{let p=path.normalize(path.join(root,decodeURIComponent(q.url.split('?')[0])));if(!p.startsWith(root)){r.writeHead(403);return r.end()}
 if(p.endsWith(path.sep)||p===root)p=path.join(p,'index.html');
 fs.stat(p,(e,s)=>{if(e||!s.isFile()){r.writeHead(404);return r.end('Not found')}
  const h={'Content-Type':T[path.extname(p)]||'application/octet-stream','Cache-Control':/assets|vendor/.test(p)?'public, max-age=86400':'no-cache','Accept-Ranges':'bytes'},g=/bytes=(\d*)-(\d*)/.exec(q.headers.range||'');
  if(g){const a=g[1]?+g[1]:Math.max(0,s.size-+g[2]),b=g[1]&&g[2]?Math.min(+g[2],s.size-1):s.size-1;r.writeHead(206,{...h,'Content-Range':`bytes ${a}-${b}/${s.size}`,'Content-Length':b-a+1});return fs.createReadStream(p,{start:a,end:b}).pipe(r)}
  r.writeHead(200,{...h,'Content-Length':s.size});fs.createReadStream(p).pipe(r)})}).listen(port,'0.0.0.0',()=>console.log('Meridian Express → http://localhost:'+port));
