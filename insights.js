/* Shared, offline charts. Display data only; no writes to the ledger. */
'use strict';
const Insights = (() => {
  const svg = d => `<svg viewBox="0 0 24 24" class="symbol" aria-hidden="true"><path d="${d}"/></svg>`;
  const help = key => `<button class="help-q plot-help" type="button" data-help="${key}" aria-label="${L('Grafiği nasıl okurum?', 'How to read this chart')}">?</button>`;
  const num = (v,u) => u === 'XAU' ? fmtNum(v)+' g' : fmtMoney(v,u);
  const month = k => AYLAR[+k.slice(5,7)-1] + ' ' + k.slice(0,4);
  function totals(all, pre) {
    const cards = [
      ['net', L('Net nakit akışı','Net cash flow'), all.inA-all.outA, 'M4 7h16v13H4zM4 7V5l13-2v4m3 5h-5v4h5'],
      ['in', L('Gelir','Income'), all.inA, 'M18 6 6 18m0-10v10h10'],
      ['out', L('Gider','Expenses'), all.outA, 'M6 18 18 6M8 6h10v10']
    ];
    const warning = all.missing.length ? L('Eksik kur · Kısmi toplam','Missing rates · Partial total') :
      all.est && !pre ? L('Tahmini kur içerir','Includes estimated rates') : '';
    return `<div class="stats cash-totals">${cards.map(([key,label,value,icon])=>
      `<button type="button" class="card stat" data-drill="${key}"><span class="lbl">${svg(icon)}${label}</span>
        <span class="val">${pre}${fmtNum(Money.round(value))} <small>AUD</small></span></button>`).join('')}</div>
        ${warning ? `<div class="cash-warning">${warning}</div>` : ''}`;
  }
  function cash(entries,proj) {
    const rows = periodMonths(S.period).map(({y,m}) => {
      const key=ymKey(y,m), items=entries.filter(e=>ozOperating(e) && e.date.startsWith(key));
      const a=ozSums(items);
      return {key,label:month(key),short:AYLAR[m-1].slice(0,3),values:items.length > a.missing.length ? [a.inA,a.outA] : [null,null],
        note:!items.length ? L('Kayıt yok','No entries') : a.missing.length ? L('Kur eksik','Missing rate') : a.est ? L('Tahmin içerir','Includes estimates') : ''};
    });
    const title=L('Aylık nakit akışı','Monthly cash flow');
    const index=rows.findLastIndex(r=>r.values[0]!=null);
    // Rank only comparable months with complete rates, not empty future months.
    const ranked=rows.filter(r=>r.values[0]!=null && !r.note).map(r=>({...r,net:Money.round(r.values[0]-r.values[1])})).sort((a,b)=>b.net-a.net);
    const peak=ranked[0], low=ranked.at(-1);
    const foot = proj ? L('Bekleyen ve planlı işlemler dahil. İleri tarihli kurlar tahminidir.', 'Includes pending and scheduled entries. Future rates are estimates.') :
      ranked.length>1 && peak.net!==low.net && !rows.some(r=>r.note && r.note!==L('Kayıt yok','No entries')) ?
      L(`En yüksek net ${peak.label} (${fmtMoney(peak.net,'AUD')}), en düşük net ${low.label} (${fmtMoney(low.net,'AUD')}).`,
        `Highest net in ${peak.label} (${fmtMoney(peak.net,'AUD')}), lowest in ${low.label} (${fmtMoney(low.net,'AUD')}).`) : '';
    return `<div class="chart-title"><h3>${title}</h3>${help('cash')}<small>${esc(periodLabel(S.period))} · AUD</small></div>
      ${index<0 ? `<div class="chart-empty">${svg('M3 19h18M6 15v-4m6 4V4m6 11V8')}${entries.some(ozOperating)?L('Grafik için önce eksik kurları tamamla.','Fill in the missing rates to see the chart.'):L('Bu dönemde gelir veya gider kaydı yok.','No income or expenses this period.')}</div>` :
        plot({title,rows,index,unit:'AUD',bars:true,cash:true,proj,foot,labels:[L('Gelir','Income'),L('Gider','Expenses')]})}`;
  }
  function bindCash(entries, name, proj) {
    const el = document.querySelector('.cash-panel ledger-plot');
    if (!el) return;
    el.addEventListener('month-open', e=>{
      const {key,label}=e.detail;
      drillDown('net',entries.filter(x=>x.date.startsWith(key)),name+' · '+esc(label),proj);
    });
  }
  // Each chart owns its data and event handlers, including inside collapsible panels.
  function plot(config) {
    return `<ledger-plot data-no-i18n data-model="${esc(JSON.stringify(config))}"></ledger-plot>`;
  }
  class Plot extends HTMLElement {
    connectedCallback() {
      if (this.ready) { this.ro?.observe(this.area); return; }
      this.ready=true;
      const {title,rows,labels,bars,unit,cash,proj,index=rows.length-1,topic,foot}=JSON.parse(this.dataset.model);
      this.removeAttribute('data-model');
      const n=rows.length;
      if (!n) return;
      const count=labels.length, fmt=v=>v==null?'—':num(v,unit);
      const net=r=>r.values.includes(null)?null:Money.round(r.values[0]-r.values[1]);
      const netLabel=L('Net','Net'), table=L('Veri tablosu','Data table');
      const max=Math.max(1,...rows.flatMap(r=>r.values)), scale=10**Math.floor(Math.log10(max/4));
      const step=[1,1.25,1.5,2,2.5,3,4,5,6,8,10].map(s=>s*scale).find(v=>v>=max/4) || max/4;
      const top=step*4;
      const tick=new Intl.NumberFormat(I18N.locale(),{notation:top>=100000?'compact':'standard',maximumFractionDigits:2});
      const t0=rows[0].time ?? 0, span=(rows.at(-1).time ?? n-1)-t0 || 1;
      const X=i=>bars ? (i+.5)*100/n : n===1?50:100*((rows[i].time??i)-t0)/span;
      const Y=v=>100*(1-v/top);
      const dot=(i,j)=>`<span class="plot-point s${j}" style="left:${X(i)}%;top:${Y(rows[i].values[j])}%"></span>`;
      const stripe=(r,i)=>`<div class="plot-pair" style="width:${100/n}%;left:${i*100/n}%">${r.values.map((v,j)=>v>0?`<i class="s${j}" style="height:${100*v/top}%"></i>`:'').join('')}${r.values[0]==null ? '<span>–</span>':''}</div>`;
      const lines=()=>`<svg class="plot-lines" viewBox="0 0 1000 200" preserveAspectRatio="none">${labels.map((_,j)=>{
        const points=rows.map((r,i)=>`${(10*X(i)).toFixed(2)},${(2*Y(r.values[j])).toFixed(2)}`).join(' ');
        return (count===1?`<polygon class="s0" opacity=".09" points="0,200 ${points} 1000,200"/>`:'')+
          `<polyline class="s${j}" points="${points}" vector-effect="non-scaling-stroke"/>`;
      }).join('')}</svg>`;
      const header=[L('Dönem','Period'),...labels,...(count>1?[netLabel]:[])];
      this.innerHTML=`<div class="plot-top"><div class="plot-legend">${labels.map((x,j)=>`<span><i class="s${j}"></i>${esc(x)}</span>`).join('')}${!cash?`<span>${esc(unit==='XAU'?'g':unit)}</span>`:''}</div>
        ${topic?help(topic):''}<button type="button" class="plot-table-btn" aria-expanded="false">${svg('M3 4h18v16H3zM3 9h18M3 14h18M10 9v11')}${table}</button></div>
        <div class="plot-visual">
          <div class="plot-stage"><div class="plot-scale">${[4,3,2,1,0].map(k=>`<span>${tick.format(step*k)}</span>`).join('')}</div>
          <div class="plot-area" role="slider" tabindex="0" aria-label="${esc(title)}" aria-valuemin="1" aria-valuemax="${n}">
          <div aria-hidden="true">${[0,25,50,75,100].map(y=>`<i class="plot-guide" style="top:${y}%"></i>`).join('')}
          ${bars?rows.map(stripe).join(''):lines()}<div class="plot-cursor"></div>
          <div class="plot-labels"></div></div></div></div>
          <div class="plot-read"></div>
        </div>
        <div hidden class="plot-scroll" tabindex="0"><table><caption>${esc(title)} · ${esc(unit)}</caption><thead><tr>${header.map(x=>`<th scope="col">${x}</th>`).join('')}</tr></thead><tbody></tbody></table></div>
        ${foot?`<p class="plot-note">${esc(foot)}</p>`:''}`;
      const q=s=>this.querySelector(s), area=q('.plot-area'), read=q('.plot-read'), cursor=q('.plot-cursor');
      let current=-1;
      const select=i=>{
        i=Math.max(0,Math.min(i,n-1));
        if (i===current) return;
        current=i;
        const r=rows[i], vals=[...r.values,...(count>1?[net(r)]:[])];
        const names=header.slice(1);
        area.setAttribute('aria-valuenow',i+1);
        area.setAttribute('aria-valuetext',[r.label,r.note,...vals.map((v,j)=>names[j]+' '+fmt(v))].filter(Boolean).join(', '));
        cursor.innerHTML=`<span class="plot-band" style="left:${X(i)}%;width:${bars?94/n+'%':'1px'}"></span>`+
          (bars?'':labels.map((_,j)=>dot(i,j)).join(''));
        read.innerHTML=`<span class="plot-date">${esc(r.label)}${r.note?`<small>${esc(r.note)}</small>`:''}</span>
          <div class="plot-values">${vals.map((v,j)=>`<span>${names[j]}<b class="${j===2 && v!=null?(v>=0?'pos':'neg'):''}">${proj && v!=null?'≈ ':''}${fmt(v)}</b></span>`).join('')}</div>
          ${cash&&r.values[0]!=null?`<button type="button" class="plot-go" aria-label="${esc(r.label+' · '+L('Kayıtlar','Records'))}">${svg('m9 5 7 7-7 7')}</button>`:''}`;
      };
      select(index);
      read.onclick=e=>{if(e.target.closest('.plot-go'))this.dispatchEvent(new CustomEvent('month-open',{detail:rows[current]}))};
      area.onkeydown=e=>{
        const i=({ArrowRight:current+1,ArrowUp:current+1,ArrowLeft:current-1,ArrowDown:current-1,Home:0,End:n-1})[e.key];
        if (Number.isInteger(i)) { e.preventDefault(); select(i); }
        if(e.key==='Enter')q('.plot-go')?.click();
      };
      area.onpointerdown=area.onpointermove=e=>{
        const rect=area.getBoundingClientRect(), x=(e.clientX-rect.left)*100/rect.width;
        select(bars?Math.floor(x*n/100):rows.reduce((best,_,i)=>Math.abs(X(i)-x)<Math.abs(X(best)-x)?i:best,0));
      };
      const btn=q('.plot-table-btn'), panel=q('.plot-scroll');
      btn.onclick=()=>{
        const opening=panel.hidden;
        if(opening && !q('tbody').children.length)
          q('tbody').innerHTML=rows.map(r=>`<tr><th scope="row">${esc(r.label)} ${esc(r.note||'')}</th>${[...r.values,...(count>1?[net(r)]:[])].map(v=>`<td>${fmt(v)}</td>`).join('')}</tr>`).join('');
        panel.hidden=!opening;
        q('.plot-visual').hidden=opening;
        btn.setAttribute('aria-expanded',opening);
        btn.lastChild.textContent=opening?L('Grafiğe dön','Show chart'):table;
      };
      const ticks=()=>{
        const w=area.clientWidth;
        if(!w)return;
        let last=-Infinity;
        q('.plot-labels').innerHTML=rows.map((r,i)=>{
          const d=cash ? (w >= 264 ? 21 : 31) : 74, px=X(i)*w/100;
          if (i && i!==n-1 && (px-last<d || (X(n-1)*w/100-px)<d))return '';
          last=px;
          return `<span style="left:${X(i)}%;transform:translateX(${n===1?'-50%':bars && w/n>=22?'-50%':!i?'0':i===n-1?'-100%':'-50%'})">${esc(r.short||r.label)}</span>`;
        }).join('');
      };
      this.ro=new ResizeObserver(ticks);
      this.ro.observe(area);
      this.area=area;
    }
    disconnectedCallback(){this.ro?.disconnect();}
  }
  customElements.define('ledger-plot',Plot);
  function propertyIcons(){
    const paths = {
      lease:'M6 3h9l4 4v14H6zM14 3v6h5M9 12h7M9 16h4',
      tenants:'M15 8a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0ZM5 20v-2a6.5 4 0 0 1 13 0v2',
      openRecurring:'M3 10a9 9 0 0 1 15-4l2 2m0-5v5h-5m6 6a9 9 0 0 1-15 4l-2-2m0 5v-5h5',
      mortgage:'M3 9 12 4l9 5zM6 12v5m6-5v5m6-5v5M3 20h18',
      finance:'M4 19h16M5 14l5-5 4 4 6-8m-5 0h5v5',
      openAmort:'M10 3a9 9 0 1 0 11 11H10zM14 3v7h7a9 9 0 0 0-7-7',
      propertyEdit:'M3 11 12 3l9 8M6 10v10h12V10m-8 10v-6h4v6',
      openNotes:'M3 6h7l2 2h9v12H3zM3 11h18'
    };
    for(const b of document.querySelectorAll('.property-nav button'))
      if(paths[b.id]) b.insertAdjacentHTML('afterbegin',svg(paths[b.id]));
  }
  return {totals,cash,bindCash,plot,month,help,propertyIcons};
})();
