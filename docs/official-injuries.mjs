import { keyName } from './engines.mjs';

const KNOWN=new Set(['out','doubtful','questionable','probable','available']);
const words=(cells,area)=>cells.filter(c=>area(c.x)).sort((a,b)=>a.x-b.x).map(c=>c.text).join(' ');
const acronyms={
  bostonceltics:'BOS',brooklynnets:'BKN',newyorkknicks:'NYK',philadelphia76ers:'PHI',torontoraptors:'TOR',
  chicagobulls:'CHI',clevelandcavaliers:'CLE',detroitpistons:'DET',indianapacers:'IND',milwaukeebucks:'MIL',
  atlantahawks:'ATL',charlottehornets:'CHA',miamiheat:'MIA',orlandomagic:'ORL',washingtonwizards:'WAS',
  denvernuggets:'DEN',minnesotatimberwolves:'MIN',oklahomacitythunder:'OKC',portlandtrailblazers:'POR',utahjazz:'UTA',
  goldenstatewarriors:'GSW',laclippers:'LAC',losangelesclippers:'LAC',losangeleslakers:'LAL',phoenixsuns:'PHX',sacramentokings:'SAC',
  dallasmavericks:'DAL',houstonrockets:'HOU',memphisgrizzlies:'MEM',neworleanspelicans:'NOP',sanantoniospurs:'SAS',
};

function bands(items) {
  const cells=items.filter(c=>c.str?.trim() && c.transform?.length===6)
    .map(c=>({x:c.transform[4],y:c.transform[5],text:c.str.trim()})).sort((a,b)=>b.y-a.y||a.x-b.x);
  const lines=[];
  for(const cell of cells) {
    if(Math.abs((lines.at(-1)?.y??Infinity)-cell.y)<=2) lines.at(-1).cells.push(cell);
    else lines.push({y:cell.y,cells:[cell]});
  }
  return lines;
}

export function parseOfficialReport(pages, {url,publishedAt}) {
  const entries=[],pending=[];
  let team=null, gameDay=null, matchup=null;
  for(const {items,width} of pages) {
    const scale=width/842;
    if(!(scale>0)) continue;
    const rows=bands(items);
    const reasonRows=[];
    const players=[];
    for(const {cells,y} of rows) {
      const day=words(cells,x=>x<106*scale).match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
      if(day) {gameDay=`${day[3]}-${day[1]}-${day[2]}`;team=null;matchup=null;}
      const pairing=words(cells,x=>x>=190*scale&&x<252*scale).replace(/\s+/g,'');
      if(/^[A-Z]{2,3}@[A-Z]{2,3}$/.test(pairing)) {matchup=pairing;team=null;}
      const fullTeam=words(cells,x=>x>=255*scale&&x<400*scale);
      if(acronyms[keyName(fullTeam)]) team=acronyms[keyName(fullTeam)];
      const status=words(cells,x=>x>=575*scale&&x<655*scale);
      const raw=words(cells,x=>x>=412*scale&&x<574*scale);
      const reason=words(cells,x=>x>=656*scale);
      if(!matchup || !team || !gameDay || !matchup.split('@').includes(team)) continue;
      if(/^not\s*yet\s*submitted$/i.test(reason)) pending.push({team,gameDay,matchup});
      if(reason) reasonRows.push({team,gameDay,matchup,y,reason});
      if(KNOWN.has(status.toLowerCase())&&raw.includes(',')) {
        const [last,first]=raw.split(',',2).map(s=>s.trim());
        if(first&&last) players.push({name:`${first} ${last}`,status,team,gameDay,matchup,y,source:url,date:publishedAt,official:true});
      }
    }
    for(const {y,...player} of players) {
      const reason=reasonRows.filter(r=>r.team===player.team&&r.matchup===player.matchup&&r.gameDay===player.gameDay&&Math.abs(r.y-y)<=12*scale)
        .filter(r=>!players.some(other=>other!==player&&Math.abs(r.y-other.y)+1<Math.abs(r.y-y)))
        .map(r=>r.reason).join(' ');
      entries.push({...player,reason});
    }
  }
  return {entries,pending,publishedAt,url};
}

export async function officialReport(data, edge) {
  if(!data?.filename || !data.publishedAt || Date.now()-Date.parse(data.publishedAt)>3*864e5) return null;
  const result=await fetch(`${edge}/injury-pdf?report=${encodeURIComponent(data.filename)}`,
    {credentials:'omit',signal:AbortSignal.timeout(8500)});
  if(!result.ok) throw new Error('Rapport NBA indisponible');
  const library=await import('./vendor/pdf.min.mjs');
  library.GlobalWorkerOptions.workerSrc=new URL('./vendor/pdf.worker.min.mjs',import.meta.url).href;
  const task=library.getDocument({data:new Uint8Array(await result.arrayBuffer()),isEvalSupported:false,useSystemFonts:false,
    useWasm:false,disableFontFace:true});
  try {
    const pdf=await task.promise;
    if(pdf.numPages>16) throw new Error('Rapport NBA hors format');
    const pages=[];
    for(let i=1;i<=pdf.numPages;i++) {
      const page=await pdf.getPage(i);
      const {items}=await page.getTextContent();
      pages.push({items,width:page.view[2]-page.view[0]});
    }
    return parseOfficialReport(pages,data);
  } finally {await task.destroy();}
}
