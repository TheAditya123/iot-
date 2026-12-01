const $=id=>document.getElementById(id);const fmt=(v,s="")=>v===undefined||v===null?"N/A":`${v}${s}`;const timeFmt=v=>{if(!v)return"—";const d=new Date(v);return Number.isNaN(d.getTime())?v:d.toLocaleString()};const setText=(id,v)=>{$(id).textContent=v};
function drawChart(rows){const c=$("occupancy-chart"),x=c.getContext("2d"),r=c.getBoundingClientRect(),q=window.devicePixelRatio||1;c.width=Math.max(600,Math.round(r.width*q));c.height=Math.round(280*q);x.scale(q,q);const w=c.width/q,h=c.height/q;x.clearRect(0,0,w,h);const p=rows.slice().reverse().filter(z=>typeof z.event?.people_count==="number" && Number.isFinite(z.event.people_count)).map(z=>({y:Number(z.event.people_count)}));if(!p.length){x.fillStyle="#8ea4bd";x.font="14px system-ui";x.fillText("No occupancy samples yet",20,40);return}const d={l:36,r:18,t:18,b:30},m=Math.max(1,...p.map(z=>z.y));x.strokeStyle="#22344a";x.lineWidth=1;for(let i=0;i<=4;i++){const y=d.t+(h-d.t-d.b)*i/4;x.beginPath();x.moveTo(d.l,y);x.lineTo(w-d.r,y);x.stroke()}const xy=p.map((z,i)=>({x:p.length===1?(d.l+w-d.r)/2:d.l+i*(w-d.l-d.r)/(p.length-1),y:h-d.b-(z.y/m)*(h-d.t-d.b)}));x.strokeStyle="#64d8ff";x.lineWidth=2.5;x.beginPath();xy.forEach((z,i)=>i?x.lineTo(z.x,z.y):x.moveTo(z.x,z.y));x.stroke();x.fillStyle="#61e6a8";xy.forEach(z=>{x.beginPath();x.arc(z.x,z.y,3.2,0,Math.PI*2);x.fill()})}
function renderEvents(rows){const b=$("events-body");b.innerHTML="";if(!rows.length){const tr=document.createElement("tr"),td=document.createElement("td");td.colSpan=7;td.className="empty";td.textContent="Waiting for real sensor data…";tr.appendChild(td);b.appendChild(tr);return}rows.forEach(row=>{const e=row.event||{},vals=[timeFmt(e.timestamp),e.motion?"Yes":"No",fmt(e.people_count),fmt(e.temperature_c," °C"),fmt(e.humidity_pct," %"),fmt(e.inference_ms," ms"),row.published?"MQTT ACK":"Pending"],tr=document.createElement("tr");vals.forEach((v,i)=>{const td=document.createElement("td");td.textContent=v;if(i===6)td.className=row.published?"ok":"warn";tr.appendChild(td)});b.appendChild(tr)})}
function renderLatestImage(info){const image=$("latest-image"),empty=$("latest-image-empty");if(!info?.available){image.hidden=true;empty.hidden=false;setText("latest-image-time","Image remains local to this Pi.");return}empty.hidden=true;image.hidden=false;if(image.dataset.url!==info.url){image.dataset.url=info.url;image.src=info.url}image.onerror=()=>{image.hidden=true;empty.hidden=false;empty.textContent="The latest capture could not be loaded."};setText("latest-image-time",`Captured ${timeFmt(info.captured_at)} · stored locally`) }
async function refresh(){try{const [a,b,c,d]=await Promise.all([fetch("/api/status",{cache:"no-store"}),fetch("/api/events?limit=50",{cache:"no-store"}),fetch("/api/metrics",{cache:"no-store"}),fetch("/api/latest-image/info",{cache:"no-store"})]);if(!a.ok||!b.ok||!c.ok||!d.ok)throw new Error("dashboard API failed");const status=await a.json(),rows=await b.json(),metrics=await c.json(),imageInfo=await d.json(),e=status?.event||{};setText("motion",status?(e.motion?"YES":"NO"):"—");setText("people",fmt(e.people_count));setText("temperature",fmt(e.temperature_c," °C"));setText("humidity",fmt(e.humidity_pct," %"));setText("pressure",fmt(e.pressure_hpa," hPa"));setText("summary",e.summary||"No sensor events recorded yet.");setText("inference",fmt(e.inference_ms," ms"));setText("avg-inference",fmt(metrics.average_inference_ms," ms"));setText("last-event",timeFmt(e.timestamp));setText("event-count",String(metrics.total_events||0));setText("peak-people",fmt(metrics.max_people));setText("pending-badge",`${metrics.pending_events||0} pending`);const cloud=(metrics.pending_events||0)>0?`${metrics.pending_events} pending`:(metrics.total_events||0)>0?"MQTT ACK":"No events";setText("cloud-sync",cloud);$("cloud-sync").className=(metrics.pending_events||0)>0?"warn":"ok";setText("device-id",e.device_id||"room-monitor-pi");setText("pir-gpio",e.pir_gpio===undefined?"—":`BCM ${e.pir_gpio}`);setText("inference-backend",e.inference_backend||"—");renderLatestImage(imageInfo);renderEvents(rows);drawChart(rows);setText("updated",`updated ${new Date().toLocaleTimeString()}`);setText("refresh-state","Live")}catch(err){console.error(err);setText("refresh-state","Offline")}}
let agentBusy = false;
const agentHistory = [];
function appendAgent(role, text, meta = "", url = null) {
  const row = document.createElement("div");
  row.className = "chat-row " + role;
  const bubble = document.createElement("div");
  bubble.className = "bubble";
  bubble.textContent = text;
  if (meta) {
    const detail = document.createElement("div");
    detail.className = "chat-meta";
    detail.textContent = meta;
    bubble.appendChild(detail);
  }
  if (url && url.startsWith("/api/agent/report.csv?window=")) {
    const link = document.createElement("a");
    link.className = "chat-download";
    link.href = url;
    link.textContent = "Download CSV";
    bubble.appendChild(link);
  }
  row.appendChild(bubble);
  $("agent-chat").appendChild(row);
  $("agent-chat").scrollTop = $("agent-chat").scrollHeight;
}
async function loadAgentStatus() {
  try {
    const response = await fetch("/api/agent/status", {cache:"no-store"});
    if (!response.ok) throw new Error("Agent unavailable");
    const status = await response.json();
    const label = status.mode === "codex-cli" ? "Codex AI" : status.mode === "openai-responses" ? "OpenAI API" : "Local mode";
    setText("agent-mode", label);
  } catch {
    setText("agent-mode", "Agent unavailable");
  }
}
async function askAgent(message) {
  message = (message || "").trim();
  if (!message || agentBusy) return;
  agentBusy = true;
  appendAgent("user", message);
  const priorHistory = agentHistory.slice(-6);
  agentHistory.push({role:"user", content:message});
  const controls = [$("agent-send"), $("agent-input"), ...document.querySelectorAll("[data-agent-prompt]")];
  controls.forEach(control => { control.disabled = true; });
  setText("agent-send", "Working…");
  try {
    const response = await fetch("/api/agent/chat", {
      method:"POST", headers:{"Content-Type":"application/json"},
      body:JSON.stringify({message, history:priorHistory})
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Agent request failed");
    const label = data.planner === "codex-cli" ? "Codex AI" : data.planner === "openai-responses" ? "OpenAI API" : "Local mode";
    setText("agent-mode", label);
    appendAgent("assistant", data.answer, label + " · " + data.tool, data.download_url || null);
    agentHistory.push({role:"assistant", content:data.answer});
    if (data.tool === "set_threshold" || data.tool === "capture_and_infer") refresh();
  } catch (error) {
    appendAgent("assistant", "Could not complete the request: " + error.message);
  } finally {
    controls.forEach(control => { control.disabled = false; });
    agentBusy = false;
    setText("agent-send", "Ask agent");
    $("agent-input").focus();
  }
}
$("agent-form").addEventListener("submit", event => {
  event.preventDefault();
  if (agentBusy) return;
  const input = $("agent-input"), message = input.value;
  input.value = "";
  askAgent(message);
});
document.querySelectorAll("[data-agent-prompt]").forEach(button => {
  button.addEventListener("click", () => askAgent(button.dataset.agentPrompt));
});
refresh();
loadAgentStatus();
setInterval(refresh, 5000);
window.addEventListener("resize", refresh);
