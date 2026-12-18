import type { WsPath } from '../../contracts/paths';
import type { WebAppState } from '../../contracts/web-sandbox';

export interface WebSdkInit {
  bridgeId: string;
  entryPath: WsPath;
  permissions: WebAppState;
}

/** Escapes JSON for safe embedding inside an inline `<script>` tag. */
function safeInlineJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/**
 * Builds the frozen `window.notes` SDK injected into workspace `.html` entry
 * documents. Runs entirely inside the opaque-origin `sandbox="allow-scripts"`
 * iframe and communicates strictly with its parent `LiveWebView` via `postMessage`.
 */
export function buildWebSdkScript(init: WebSdkInit): string {
  const cfg = safeInlineJson({
    bridgeId: init.bridgeId,
    entryPath: init.entryPath,
    permissions: {
      read: init.permissions.paused ? 'none' : init.permissions.read,
      write: init.permissions.paused ? 'none' : init.permissions.write,
      origins: init.permissions.paused ? [] : init.permissions.origins,
      paused: init.permissions.paused,
      hasGrant: init.permissions.hasGrant,
    },
  });

  return `<script data-notes-sdk>(function(){
if(window.notes)return;
var C=${cfg};
var seq=0;
var pending=new Map();
var listeners=new Set();
window.addEventListener("message",function(ev){
  var d=ev&&ev.data;
  if(!d||typeof d!=="object")return;
  if(d.__notesWebReply===C.bridgeId){
    var p=pending.get(d.id);
    if(!p)return;
    pending.delete(d.id);
    if(d.ok)p.resolve(d.data);
    else p.reject(new Error(d.error||"Notes bridge error"));
  }else if(d.__notesWebEvent===C.bridgeId&&d.type==="filesChanged"&&Array.isArray(d.paths)){
    var paths=d.paths.slice();
    listeners.forEach(function(fn){try{fn(paths);}catch(_e){}});
    try{window.dispatchEvent(new CustomEvent("notes:files-changed",{detail:{paths:paths}}));}catch(_e){}
  }
});
function call(request){
  return new Promise(function(resolve,reject){
    var id=++seq;
    pending.set(id,{resolve:resolve,reject:reject});
    window.parent.postMessage({__notesWebBridge:C.bridgeId,id:id,request:request},"*");
  });
}
var perms=Object.freeze({
  read:C.permissions.read,
  write:C.permissions.write,
  origins:Object.freeze(C.permissions.origins.slice()),
  paused:C.permissions.paused,
  hasGrant:C.permissions.hasGrant
});
var api=Object.freeze({
  entryPath:C.entryPath,
  permissions:perms,
  listFiles:function(folder){
    return call(folder?{action:"listFiles",folder:String(folder)}:{action:"listFiles"});
  },
  readText:function(path){
    return call({action:"readText",path:String(path)});
  },
  readJson:function(path){
    return call({action:"readText",path:String(path)}).then(function(t){return JSON.parse(t);});
  },
  writeText:function(path,text){
    return call({action:"writeText",path:String(path),text:String(text)});
  },
  writeJson:function(path,data){
    return call({action:"writeText",path:String(path),text:JSON.stringify(data,null,2)+"\\n"});
  },
  openFile:function(path){
    return call({action:"resolveOpen",path:String(path)}).then(function(){});
  },
  fetch:function(url,init){
    var opts=init&&typeof init==="object"?init:{};
    var hdrs={};
    if(opts.headers&&typeof opts.headers==="object"){
      Object.keys(opts.headers).forEach(function(k){hdrs[k]=String(opts.headers[k]);});
    }
    return call({
      action:"fetch",
      url:String(url),
      method:opts.method?String(opts.method):"GET",
      headers:hdrs,
      body:opts.body!==undefined&&opts.body!==null?String(opts.body):undefined
    }).then(function(r){
      return {
        ok:r.ok,
        status:r.status,
        statusText:r.statusText,
        headers:r.headers,
        text:r.text,
        json:function(){return JSON.parse(r.text);}
      };
    });
  },
  onFilesChanged:function(fn){
    if(typeof fn!=="function")return function(){};
    listeners.add(fn);
    return function(){listeners.delete(fn);};
  }
});
Object.defineProperty(window,"notes",{value:api,writable:false,configurable:false});
})();</script>`;
}

/**
 * Injects the `window.notes` SDK into an entry HTML document without breaking
 * `<!doctype html>` standards mode.
 */
export function injectWebSdk(html: string, init: WebSdkInit): string {
  const tag = buildWebSdkScript(init);
  const headMatch = /<head\b[^>]*>/i.exec(html);
  if (headMatch) {
    const at = headMatch.index + headMatch[0].length;
    return html.slice(0, at) + tag + html.slice(at);
  }
  const doctypeMatch = /^\s*<!doctype\b[^>]*>/i.exec(html);
  if (doctypeMatch) {
    const at = doctypeMatch.index + doctypeMatch[0].length;
    return html.slice(0, at) + tag + html.slice(at);
  }
  return tag + html;
}
