import { prisma } from "./src/lib/db";

const GROUP_IDS = ["3542055173","3572238760","3656826853","3626513199","3556658016"];
const STALE_MS = 3 * 60 * 1000;
const INTERVAL_MS = 60 * 1000;

function now() { return new Date().toLocaleTimeString("pt-BR"); }
async function sleep(ms:number){ return new Promise(r=>setTimeout(r,ms)); }

async function snapshot() {
  const topics = await prisma.telegramTopic.findMany({ where: { groupId: { in: GROUP_IDS } }, select: { id:true } });
  const ids = topics.map(t=>t.id);
  const jobs = await prisma.importJob.groupBy({ by:["status"], where:{ telegramTopicId:{ in: ids } }, _count:{_all:true} });
  const items = await prisma.importItem.groupBy({ by:["status"], where:{ job:{ telegramTopicId:{ in: ids } } }, _count:{_all:true} });
  const running = await prisma.importJob.findMany({ where:{ telegramTopicId:{in:ids}, status:"running" }, include:{ topic:{select:{topicTitle:true,groupTitle:true}} }, orderBy:{createdAt:"asc"} });
  const queuedFailed = await prisma.importJob.findMany({ where:{ telegramTopicId:{in:ids}, status:{in:["queued","failed"]} }, include:{ topic:{select:{topicTitle:true,groupTitle:true}} }, orderBy:{createdAt:"asc"} });
  const j = Object.fromEntries(jobs.map(x=>[x.status,x._count._all]));
  const it = Object.fromEntries(items.map(x=>[x.status,x._count._all]));
  const sig = JSON.stringify({j,it,run:running.map(r=>`${r.id}:${r.processed}/${r.total}:${r.phase}`)});
  return { j,it,sig,running,queuedFailed };
}

async function main(){
  let lastSig = "";
  let lastChange = Date.now();
  console.log(`[${now()}] WATCH START (stale=3min)`);
  while(true){
    const s = await snapshot();
    console.log(`[${now()}] jobs=${Object.entries(s.j).map(([k,v])=>`${k}=${v}`).join("|")||"none"} items=${Object.entries(s.it).map(([k,v])=>`${k}=${v}`).join("|")||"none"}`);
    for(const r of s.running) console.log(`  RUNNING ${r.topic?.groupTitle} - ${r.topic?.topicTitle} proc=${r.processed}/${r.total} phase=${r.phase} att=${r.attempts}`);
    for(const q of s.queuedFailed) console.log(`  ${q.status.toUpperCase()} ${q.topic?.groupTitle} - ${q.topic?.topicTitle} att=${q.attempts} err=${(q.error||"").slice(0,100)}`);

    const active = (s.j.running||0) + (s.j.queued||0);
    if(active === 0){ console.log(`[${now()}] CONCLUIDO`); await prisma.$disconnect(); process.exit(0); }
    if(s.sig !== lastSig){ lastSig = s.sig; lastChange = Date.now(); }
    const staleMin = Math.round((Date.now()-lastChange)/60000);
    if(Date.now()-lastChange > STALE_MS){ console.log(`[${now()}] TRAVADO - sem progresso ha ${staleMin} min`); await prisma.$disconnect(); process.exit(2); }
    console.log(`  progresso-ha=${staleMin}min`);
    await sleep(INTERVAL_MS);
  }
}
main().catch(async e=>{ console.error(e); try{await prisma.$disconnect();}catch{} process.exit(1); });
