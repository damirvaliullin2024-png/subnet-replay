"use strict";
(() => {
  const $ = id => document.getElementById(id);
  const fmt = n => n.toLocaleString("en-US", { maximumFractionDigits: 2 });
  const ms = n => n === null ? "—" : fmt(n) + " ms";
  const pct = (a,b) => b ? (100 * a/b).toFixed(1) + "%" : "—";
  const put = (id, value) => $(id).textContent = value;
  const size = 8;
  let rows, thresholds, budget, max, report, selection, page, miners, cut, columns, ticket=0;

  function setTrace(data, demo) {
    const limit = Math.ceil(data.reduce((v,r) => Math.max(v,r.timeout_ms), 1));
    if (!Number.isSafeInteger(limit)) throw Error("Timeout exceeds the slider's numeric range.");
    rows = data;
    max = limit;
    thresholds = rows.filter(r=>r.status===200)
      .map(r=>Math.min(r.latency_ms, r.timeout_ms)).sort((a,b)=>a-b);
    selection = null;
    put("source", (demo ? "Synthetic" : "Imported") + " · SN " + rows[0].netuid);
    $("reset").hidden = demo;
    $("error").hidden = true;
    $("deadline").max = $("slider").max = max;
    put("max",ms(max));
    recommend();
    render(demo ? 1200 : max);
  }

  function recommend() {
    const count = thresholds.length;
    const losses = Math.floor(count * Number($("target").value) / 100);
    cut = count ? Math.max(1, Math.ceil(thresholds[count-losses-1])) : null;
    $("apply").disabled = !count;
    put("recommend",count ? "Minimum timeout  " : "No recorded successes.");
    if (count) {
      const value = document.createElement("b");
      value.textContent = ms(cut);
      $("recommend").append(value);
    }
  }

  function render(value) {
    budget = Math.min(max,Math.max(1,Math.round(value || 1)));
    $("deadline").value = $("slider").value = budget;
    report = Replay.analyze(rows, budget);
    const r=report;
    put("calls",fmt(r.total));
    put("span",fmt(r.miners.length)+" miners · "+fmt(r.blocks.length)+" blocks");
    put("rate",pct(r.kept,r.total));
    put("before","Observed "+pct(r.success,r.total));
    put("lost",fmt(r.dropped));
    put("loss",r.success ? pct(r.dropped,r.success)+" of successes" : "No recorded successes");
    put("tail",ms(r.p95));
    put("median","Median "+ms(r.p50));
    graph();
    table();
  }
  const metrics = [["kept","keep"],["dropped","drop"],["timeouts","time"],["errors","fail"]];
  function groupBlocks(blocks) {
    const step = Math.ceil(blocks.length / 48), result=[];
    for (let i=0; i<blocks.length; i+=step) {
      const slice=blocks.slice(i,i+step);
      const group = {lo:slice[0].block, hi:slice.at(-1).block, total:0};
      for (const field of ["total",...metrics.map(pair=>pair[0])]) {
        group[field] = slice.reduce((sum,r)=>sum+r[field],0);
      }
      result.push(group);
    }
    return result;
  }
  const range = r => r.lo === r.hi ? "Block "+fmt(r.lo) : "Blocks "+fmt(r.lo)+"–"+fmt(r.hi);
  const describe = r => range(r)+"  ·  "+fmt(r.kept)+" kept, "+fmt(r.dropped)+" lost, "+fmt(r.timeouts)+" timeouts, "+fmt(r.errors)+" other errors";
  function hint(r=selection) {
    put("inspect", r ? describe(r) : "Select a column to inspect its miners.");
    $("clear").hidden = !selection;
  }
  function select(index) {
    const r=columns[index];
    selection = (r && selection?.lo !== r.lo) ? r : null;
    const bars = document.querySelectorAll(".column");
    bars.forEach((bar,i)=>{
      bar.setAttribute("aria-pressed",String(selection===columns[i]));
      bar.tabIndex = i === (index ?? 0) ? 0 : -1;
    });
    hint();
    table();
  }
  function graph() {
    columns = groupBlocks(report.blocks);
    const peak = Math.max(...columns.map(c=>c.total));
    const steps = Math.min(4,peak), limit = Math.ceil(peak / steps)*steps;
    const plot=document.createElement("div");
    plot.className="plot";
    plot.style.setProperty("--spacing",100/steps+"%");
    if (selection) selection=columns.find(r=>r.lo===selection.lo);
    for(let i=0;i<=steps;i++){
      const label=document.createElement("span");
      label.className="y";
      const value=limit*i/steps; label.textContent=value>=10000 ? Number((value/1000).toFixed(1))+"k" : String(value);
      label.style.bottom=100*i/steps+"%";
      plot.append(label);
    }
    const mobile=matchMedia("(max-width:680px)").matches;
    const long=String(columns.at(-1).hi).length>9;
    const maxLabels=mobile ? (long ? 1 : 3) : (long ? 4 : 7);
    const count=Math.min(columns.length,maxLabels);
    const ticks=Array.from({length:count},(_,i)=>Math.round(i*(columns.length-1)/Math.max(count-1,1)));
    columns.forEach((r,i)=>{
      const bar=document.createElement("button");
      bar.className="column";
      bar.setAttribute("aria-label",describe(r));
      bar.setAttribute("aria-pressed",String(r===selection));
      bar.tabIndex=selection ? (selection===r?0:-1) : i===0 ? 0 : -1;
      for(const [field,color] of metrics){
        if(!r[field])continue;
        const segment=document.createElement("i");
        segment.style.background="var(--"+color+")";
        segment.style.height=(100*r[field]/limit)+"%";
        bar.append(segment);
      }
      bar.addEventListener("click",()=>select(i));
      bar.onmouseenter=bar.onfocus=()=>hint(r);
      bar.onmouseleave=bar.onblur=()=>hint();
      bar.onkeydown=e=>{
        if(e.key==="Escape")select(null);
        const j=i+(e.key==="ArrowLeft"?-1:e.key==="ArrowRight"?1:0);
        if(i!==j && columns[j]){
          e.preventDefault();
          const dest=plot.querySelectorAll("button")[j];
          bar.tabIndex=-1;
          dest.tabIndex=0;
          dest.focus();
        }
      };
      plot.append(bar);
      if(ticks.includes(i)){
        const label=document.createElement("span");
        label.className="x";
        label.textContent=String(r.lo);
        label.style.left=(i+0.5)*100/columns.length+"%";
        if (count>1 && i===0) label.style.transform="translateX(-12%)";
        if (count>1 && i===columns.length-1) label.style.transform="translateX(-90%)";
        if (count===1 && long) label.style.left="50%";
        plot.append(label);
      }
    });
    $("chart").replaceChildren(plot);
    hint();
  }
  function table(){
    const scoped=selection ? Replay.analyze(rows.filter(r=>r.block>=selection.lo && r.block<=selection.hi),budget) : report;
    put("subset",selection ? range(selection) : "All blocks");
    const sort=$("sort").value;
    const by=m=>sort==="errors" ? m.errors+m.timeouts : m[sort]??-1;
    miners=scoped.miners.slice().sort((a,b)=>sort==="uid" ? a.uid-b.uid : by(b)-by(a)||a.uid-b.uid);
    page=0;
    draw();
  }
  function draw(){
    const start=page*size, part=miners.slice(start,start+size);
    $("body").replaceChildren();
    for(const m of part){
      const tr=$("body").insertRow();
      for(const v of ["#"+m.uid,fmt(m.total),ms(m.p50),ms(m.p95),fmt(m.timeouts),fmt(m.errors)])
        tr.insertCell().textContent=v;
      const badge=document.createElement("span");
      badge.textContent=fmt(m.dropped);
      if(m.dropped)badge.className="drop";
      tr.insertCell().append(badge);
      const old=document.createElement("small");
      old.textContent=pct(m.success,m.total)+" →";
      tr.insertCell().append(old,pct(m.kept,m.total));
    }
    put("count",(start+1)+"–"+fmt(start+part.length)+" of "+fmt(miners.length)+" miners");
    $("prev").disabled=page===0;
    $("next").disabled=start+size>=miners.length;
  }
  function download(name,content,type){
    const link=document.createElement("a");
    link.href=URL.createObjectURL(new Blob([content],{type}));
    link.download=name;
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),3000);
  }
  $("export").onclick=()=>{
    const head="netuid,block_start,block_end,budget_ms,uid,total,observed_success,kept,lost,timeouts,other_errors,p50_ms,p95_ms";
    const data=miners.map(m=>[rows[0].netuid,selection?.lo??report.blocks[0].block,
      selection?.hi??report.blocks.at(-1).block,budget,m.uid,m.total,m.success,m.kept,
      m.dropped,m.timeouts,m.errors,m.p50,m.p95].join(","));
    download("sn"+rows[0].netuid+"-"+budget+"ms.csv",[head,...data,""].join("\r\n"),"text/csv");
  };
  $("sample").onclick=()=>download("sample.jsonl",Replay.sample().map(r=>JSON.stringify(r)).join("\n")+"\n","application/x-ndjson");
  $("prev").onclick=()=>{page--;draw()};
  $("next").onclick=()=>{page++;draw()};
  $("sort").onchange=table;
  $("clear").onclick=()=>select(null);
  $("apply").onclick=()=>render(cut);
  $("deadline").onchange=e=>render(e.target.valueAsNumber || budget);
  $("deadline").onkeydown=e=>{if(e.key==="Enter")e.target.blur()};
  $("slider").oninput=e=>render(e.target.valueAsNumber);
  $("target").onchange=recommend;
  $("guide").onclick=()=>$("manual").showModal();
  $("close").onclick=()=>$("manual").close();
  $("reset").onclick=()=>{ticket++;setTrace(Replay.sample(),true)};
  $("import").onclick=()=>$("file").click();
  $("file").onchange=async e=>{
    const file=e.target.files[0];
    e.target.value="";
    if(!file)return;
    const id=++ticket;
    try{
      if(file.size>10*1024*1024)throw Error("Trace exceeds 10 MiB.");
      const text=await file.text();
      if(id!==ticket)return;
      let lines=0;
      for(let i=0;i<text.length;i++) if(text[i]==="\n" && ++lines>100000)throw Error("More than 100,000 rows.");
      const events=Replay.parse(text);
      if(events.length>100000)throw Error("More than 100,000 rows.");
      setTrace(events,false);
    }catch(error){
      if(id!==ticket)return;
      $("error").hidden=false;
      put("error","Import failed. Keeping previous trace. "+error.message.slice(0,200));
    }
  };
  matchMedia("(max-width:680px)").addEventListener("change",graph);
  setTrace(Replay.sample(),true);
})();
