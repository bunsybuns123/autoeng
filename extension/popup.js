const $ = id => document.getElementById(id);
let tabId, revision=0, working=false;
async function call(action,raw) {
  const [entry]=await chrome.scripting.executeScript({target:{tabId},func:async (a,b)=>{
    try {return {value:await globalThis.studeoTool(a,b)};} catch(e){return {error:e.message};}
  },args:[action,raw ?? ""]});
  if (!entry?.result || entry.result.error) throw Error(entry?.result?.error || "Reopen the chapter and capture again.");
  return entry.result.value;
}
function display(result) {
  $("batch").hidden=$("end").hidden=!result.prompt;
  $("prompt").textContent=result.prompt || "";
  $("reply").value=result.reply || "";
  $("issues").textContent="";
  $("fill").disabled=true;
  $("status").textContent=result.prompt ? [result.count+" assigned exercises · "+result.fields+" fields",...result.warnings].join("\n") : "Ready to capture this chapter.";
}
async function preview() {
  const seq=++revision;
  $("fill").disabled=true;
  try {
    const res=await call("preview",$("reply").value);
    if(seq!==revision) return;
    $("issues").textContent=[res.matched+" ready to fill",...res.skipped].join("\n");
    $("fill").disabled=!res.matched;
  } catch(e){if(seq===revision) $("issues").textContent=e.message;}
}
async function operate(fn) {
  if(working) return;
  working=true;
  for(const id of ["capture","end","reply","fill","copy"]) $(id).disabled=true;
  try {await fn();} catch(e){$("status").textContent=e.message;}
  finally {working=false;for(const id of ["capture","end","reply","copy"]) $(id).disabled=false;}
}
$("capture").onclick=()=>operate(async()=>{$("status").textContent="Reading assigned exercises…"; display(await call("capture"));});
$("copy").onclick=async()=>{try{await navigator.clipboard.writeText($("prompt").textContent);$("issues").textContent="Prompt copied.";}catch{$("issues").textContent="Open Captured prompt and copy the text manually.";}};
$("reply").oninput=preview;
$("fill").onclick=()=>operate(async()=>{const r=await call("fill",$("reply").value);$("issues").textContent=[r.applied+" filled",...r.skipped].join("\n");});
$("end").onclick=()=>operate(async()=>display(await call("end")));
(async()=>{
  $("capture").disabled=true;
  try{
    const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
    if(new URL(tab.url).hostname!=="app.studeo.fi") throw Error("Open an app.studeo.fi chapter and launch the extension there.");
    tabId=tab.id;
    await chrome.scripting.executeScript({target:{tabId},files:["chapter.js"]});
    display(await call("status"));
    $("capture").disabled=false;
    if($("reply").value) await preview();
  }catch(e){$("status").textContent=e.message;}
})();
