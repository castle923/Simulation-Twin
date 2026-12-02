// 검증 전용 로컬 서버 (127.0.0.1). 같은 origin 메시지 경로를 시험한다.
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
const HERE = dirname(fileURLToPath(import.meta.url));
const page = () => readFileSync(join(HERE, "forklift-b20x.html"));
const host = `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#06141B"><iframe id="f" sandbox="allow-scripts allow-same-origin" src="/forklift-b20x.html" style="width:720px;height:540px;border:0"></iframe><pre id="log" style="color:#ccc"></pre><script>addEventListener("message",e=>{document.getElementById("log").textContent+=JSON.stringify(e.data)+" from "+e.origin+" | "});window.send=(v)=>document.getElementById("f").contentWindow.postMessage({type:"anatomy:values",values:v},window.__target||location.origin);</script>`;
createServer((req, res) => {
  if (req.url.startsWith("/forklift-b20x.html")) { res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); res.end(page()); return; }
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); res.end(host);
}).listen(5178, "127.0.0.1", () => console.log("serving 127.0.0.1:5178 pid", process.pid));
