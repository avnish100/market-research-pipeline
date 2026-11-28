const stages=[
  {name:'Collect',sub:'Annual reports',type:'agent',state:'done'},
  {name:'Clean',sub:'Noise & duplicates',type:'node',state:'done'},
  {name:'Validate',sub:'Claims & figures',type:'agent',state:'active'},
  {name:'Enrich',sub:'Survey signals',type:'agent'},
  {name:'Analyse',sub:'Themes & deltas',type:'agent'},
  {name:'Review',sub:'Human checkpoint',type:'human'},
  {name:'Deliver',sub:'Report & record',type:'node'}
];
document.querySelector('#pipeline').innerHTML=stages.map((s,i)=>`<div class="stage ${s.state||''}"><div class="stage-box ${s.type} ${s.state||''}"><span class="stage-num">0${i+1}</span><strong>${s.name}</strong><small>${s.sub}</small></div>${i<stages.length-1?'<span class="stage-line"></span>':''}</div>`).join('');
const drawer=document.querySelector('#drawer'),drawerBg=document.querySelector('#drawerBackdrop'),modal=document.querySelector('#modalBackdrop'),toast=document.querySelector('#toast');
function openDrawer(){drawer.classList.add('open');drawerBg.classList.add('open');drawer.setAttribute('aria-hidden','false')}
function closeDrawer(){drawer.classList.remove('open');drawerBg.classList.remove('open');drawer.setAttribute('aria-hidden','true')}
function notify(title='Decision recorded',detail='Audit trail updated and pipeline resumed.'){toast.querySelector('strong').textContent=title;toast.querySelector('small').textContent=detail;toast.classList.add('show');setTimeout(()=>toast.classList.remove('show'),3200)}
document.querySelector('#inspectBtn').onclick=openDrawer;document.querySelector('#openClaims').onclick=openDrawer;document.querySelector('#closeDrawer').onclick=closeDrawer;drawerBg.onclick=closeDrawer;
document.querySelectorAll('.choice').forEach(btn=>btn.onclick=()=>{document.querySelectorAll('.choice').forEach(x=>x.classList.remove('selected'));btn.classList.add('selected')});
function approve(){closeDrawer();document.querySelector('.review-card').style.opacity='.45';document.querySelector('.count-pill').textContent='3 OPEN';notify()}
document.querySelector('#approveBtn').onclick=approve;document.querySelector('#drawerApprove').onclick=approve;
document.querySelector('#nextReview').onclick=()=>notify('Review item opened','Regional definitions are ready for your judgement.');
document.querySelector('#openLog').onclick=()=>notify('Run log opened','24 agent events · 2 reviewer decisions · 0 errors.');
document.querySelector('#exportBtn').onclick=()=>modal.classList.add('open');document.querySelector('#closeModal').onclick=()=>modal.classList.remove('open');modal.onclick=e=>{if(e.target===modal)modal.classList.remove('open')};
document.querySelectorAll('.export-options button').forEach(btn=>btn.onclick=()=>{document.querySelectorAll('.export-options button').forEach(x=>x.classList.remove('selected'));btn.classList.add('selected')});
document.querySelector('#generateBtn').onclick=()=>{modal.classList.remove('open');notify('Report generation started','The deliverable will appear in your library shortly.')};
document.querySelectorAll('.nav-item').forEach(btn=>btn.onclick=()=>{document.querySelectorAll('.nav-item').forEach(x=>x.classList.remove('active'));btn.classList.add('active');if(btn.dataset.view!=='run')notify(btn.textContent.trim(),'This proof-of-concept keeps the research run in focus.')});
