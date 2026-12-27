"use client";

import {useEffect,useMemo,useState} from "react";
import {getSupabaseBrowserClient} from "../../../lib/supabase";
import {canonicalFantasyTeam} from "../../../lib/fantasy/team-normalization";
import SeasonChangeNotice from "../../../components/SeasonChangeNotice";
import { isWithdrawnEhlTeam } from "../../../lib/ehl-season";
import BonusCards from "./BonusCards";
import "../fantasy.css";
import "./fixtures.css";
import "./team-launch.css";

type Pos="C"|"W"|"D"|"G";
type Player={id:string;name:string;team:string;position:Pos;price:number;active:boolean;on_current_roster:boolean;available_for_purchase:boolean;purchasable:boolean};
type Rules={max_players_per_club:number;captain_multiplier:number;vice_captain_enabled:boolean;budget:number};
type TransferStatus={effective_round_no:number;deadline_at:string;max_transfers_per_round:number;transfers_used:number;transfers_remaining:number;team_cost:number};
type Round={id:string;round_no:number;deadline_at:string};
type Game={game_id:string;fantasy_round_id:string;fantasy_round_no:number;starts_at:string|null;home_team:string;away_team:string};
type Fixture={opponent:string;venue:"H"|"B";starts_at:string|null};

const SEASON="2026/27",DEFAULT_BUDGET=120;
const PLACEHOLDER_NAMES=new Set(["mitt lag","my team","lag"]);
const group=(p:Player)=>p.position==="D"?"D":p.position==="G"?"G":"F";
const lineupOrder=(a:Player,b:Player)=>({G:0,D:1,F:2}[group(a)]-({G:0,D:1,F:2}[group(b)]));

function normalizeTeamName(value:string){return value.trim().replace(/\s+/g," ")}
function teamNameError(value:string){
 const normalized=normalizeTeamName(value),length=Array.from(normalized).length;
 if(!normalized)return"Du må velge et lagnavn";
 if(/[\u0000-\u001F\u007F]/.test(value))return"Lagnavnet inneholder ugyldige tegn";
 if(length<3||length>40)return"Lagnavnet må være mellom 3 og 40 tegn";
 if(PLACEHOLDER_NAMES.has(normalized.toLocaleLowerCase("nb-NO")))return"Velg et personlig lagnavn – «Mitt lag» kan ikke brukes";
 if(!/[\p{L}\p{N}]/u.test(normalized))return"Lagnavnet må inneholde minst én bokstav eller ett tall";
 return"";
}
function buildLine1(ids:string[],players:Player[],preferred:string[]=[]){
 const chosen=ids.map(id=>players.find(p=>p.id===id)).filter(Boolean)as Player[],out:string[]=[];
 for(const[g,n]of[["F",3],["D",2],["G",1]]as const){
  const candidates=chosen.filter(p=>group(p)===g),pref=candidates.filter(p=>preferred.includes(p.id));
  out.push(...[...pref,...candidates.filter(p=>!pref.includes(p))].slice(0,n).map(p=>p.id));
 }
 return out;
}
function validLine1(ids:string[],chosen:Player[]){
 const p=ids.map(id=>chosen.find(x=>x.id===id)).filter(Boolean)as Player[];
 return ids.length===6&&new Set(ids).size===6&&p.filter(x=>group(x)==="F").length===3&&p.filter(x=>x.position==="D").length===2&&p.filter(x=>x.position==="G").length===1;
}

export default function FantasyTeamPage(){
 const[players,setPlayers]=useState<Player[]>([]),[selected,setSelected]=useState<string[]>([]),[initialRoster,setInitialRoster]=useState<string[]>([]),[line1,setLine1]=useState<string[]>([]);
 const[teamName,setTeamName]=useState(""),[savedTeamName,setSavedTeamName]=useState(""),[nameNeedsCompletion,setNameNeedsCompletion]=useState(false);
 const[msg,setMsg]=useState("Laster spillerpool …"),[busy,setBusy]=useState(false),[nameBusy,setNameBusy]=useState(false),[filter,setFilter]=useState<"ALL"|"F"|Pos>("ALL"),[clubFilter,setClubFilter]=useState("ALL"),[q,setQ]=useState("");
 const[rules,setRules]=useState<Rules>({max_players_per_club:3,captain_multiplier:2,vice_captain_enabled:true,budget:DEFAULT_BUDGET});
 const[captain,setCaptain]=useState<string|null>(null),[viceCaptain,setViceCaptain]=useState<string|null>(null),[teamId,setTeamId]=useState<string|null>(null);
 const[seasonStarted,setSeasonStarted]=useState(false),[transferStatus,setTransferStatus]=useState<TransferStatus|null>(null),[rounds,setRounds]=useState<Round[]>([]),[roundGames,setRoundGames]=useState<Game[]>([]);

 useEffect(()=>{(async()=>{try{
  const s=getSupabaseBrowserClient();if(!s)throw new Error("Supabase er ikke tilgjengelig");
  const{data:session}=await s.auth.getSession();if(!session.session)throw new Error("Du må være logget inn");
  const[{data:p,error},{data:prices,error:pe},{data:r},{data:roundRows,error:re},{data:schedule,error:se}]=await Promise.all([
   s.from("fantasy_players").select("id,name,team,position,active,on_current_roster,available_for_purchase").in("position",["C","W","D","G"]).order("name"),
   s.from("fantasy_player_season_prices").select("player_id,price").eq("season",SEASON),
   s.from("fantasy_season_rules").select("max_players_per_club,captain_multiplier,vice_captain_enabled,budget").eq("season",SEASON).maybeSingle(),
   s.from("fantasy_rounds").select("id,round_no,deadline_at").eq("season",SEASON).lt("round_no",9000).order("deadline_at",{ascending:true}),
   s.rpc("get_fantasy_round_schedule_v1",{p_season:SEASON})
  ]);
  if(error)throw error;if(pe)throw pe;if(re)throw re;if(se)throw se;
  const priceMap=new Map((prices||[]).map((x:any)=>[x.player_id,Number(x.price)]));
  const pool=(p||[]).filter((x:any)=>priceMap.has(x.id)).map((x:any)=>({...x,price:priceMap.get(x.id)!,active:Boolean(x.active),on_current_roster:Boolean(x.on_current_roster),available_for_purchase:Boolean(x.available_for_purchase),purchasable:Boolean(x.active&&x.on_current_roster&&x.available_for_purchase)}))as Player[];
  const loadedRounds=((roundRows||[])as any[]).map(x=>({id:String(x.id),round_no:Number(x.round_no),deadline_at:String(x.deadline_at)}))as Round[];
  setPlayers(pool);setRounds(loadedRounds);setRoundGames(((schedule||[])as any[]).map(x=>({...x,fantasy_round_no:Number(x.fantasy_round_no)}))as Game[]);
  if(r)setRules({max_players_per_club:Number(r.max_players_per_club),captain_multiplier:Number(r.captain_multiplier),vice_captain_enabled:Boolean(r.vice_captain_enabled),budget:Number(r.budget)||DEFAULT_BUDGET});
  const firstRound=loadedRounds[0];setSeasonStarted(Boolean(firstRound?.deadline_at&&Date.now()>=new Date(firstRound.deadline_at).getTime()));
  const{data:t}=await s.from("fantasy_user_teams").select("id,name").eq("season",SEASON).maybeSingle();
  if(t){
   setTeamId(t.id);
   const storedName=String(t.name||"");
   const invalidStoredName=Boolean(teamNameError(storedName));
   setSavedTeamName(invalidStoredName?"":normalizeTeamName(storedName));
   setTeamName(invalidStoredName?"":normalizeTeamName(storedName));
   setNameNeedsCompletion(invalidStoredName);
   const{data:tp}=await s.from("fantasy_user_team_players").select("player_id,is_captain,is_vice_captain,line_no").eq("team_id",t.id);
   const roster=(tp||[]).map((x:any)=>x.player_id);setSelected(roster);setInitialRoster(roster);
   setCaptain((tp||[]).find((x:any)=>x.is_captain)?.player_id||null);setViceCaptain((tp||[]).find((x:any)=>x.is_vice_captain)?.player_id||null);
   const stored=(tp||[]).filter((x:any)=>Number(x.line_no)===1).map((x:any)=>x.player_id);
   setLine1(validLine1(stored,roster.map(id=>pool.find(x=>x.id===id)).filter(Boolean)as Player[])?stored:buildLine1(roster,pool,stored));
   const{data:ts}=await s.rpc("get_fantasy_transfer_status_v1",{p_season:SEASON});
   if(ts?.[0])setTransferStatus({...ts[0],effective_round_no:Number(ts[0].effective_round_no),max_transfers_per_round:Number(ts[0].max_transfers_per_round),transfers_used:Number(ts[0].transfers_used),transfers_remaining:Number(ts[0].transfers_remaining),team_cost:Number(ts[0].team_cost)});
  }
  setMsg(`${pool.filter(x=>x.purchasable).length} kjøpbare spillere med låste 2026/27-priser klare`);
 }catch(e:any){setMsg(`Kunne ikke laste lagbygger: ${e.message||e}`)}})()},[]);

 const chosen=useMemo(()=>selected.map(id=>players.find(p=>p.id===id)).filter(Boolean)as Player[],[selected,players]),total=chosen.reduce((s,p)=>s+p.price,0),left=rules.budget-total;
 const withdrawnSelected=chosen.filter(p=>isWithdrawnEhlTeam(SEASON,p.team));
 const marketPlayers=useMemo(()=>players.filter(p=>p.purchasable),[players]);
 const unavailableSelected=useMemo(()=>chosen.filter(p=>!p.purchasable),[chosen]);
 const counts=useMemo(()=>({F:chosen.filter(p=>group(p)==="F").length,C:chosen.filter(p=>p.position==="C").length,W:chosen.filter(p=>p.position==="W").length,D:chosen.filter(p=>p.position==="D").length,G:chosen.filter(p=>p.position==="G").length}),[chosen]);
 const clubCounts=useMemo(()=>{const m=new Map<string,number>();for(const p of chosen)m.set(p.team,(m.get(p.team)||0)+1);return m},[chosen]);
 const clubs=useMemo(()=>Array.from(new Set(marketPlayers.map(p=>p.team))).sort((a,b)=>a.localeCompare(b,"nb")),[marketPlayers]);
 const nameError=teamNameError(teamName),nameValid=!nameError,nameChanged=Boolean(teamId)&&normalizeTeamName(teamName)!==savedTeamName;
 const clubOverflow=[...clubCounts.entries()].find(([,n])=>n>rules.max_players_per_club),lineupValid=validLine1(line1,chosen);
 const rosterValid=selected.length===12&&chosen.length===selected.length&&unavailableSelected.length===0&&left>=0&&counts.F===6&&counts.D===4&&counts.G===2&&!clubOverflow&&!!captain&&!!viceCaptain&&captain!==viceCaptain&&lineupValid;
 const valid=rosterValid&&nameValid&&!nameNeedsCompletion;
 const pendingTransfers=seasonStarted&&teamId?selected.filter(id=>!initialRoster.includes(id)).length:0,transferLimit=transferStatus?.max_transfers_per_round??3,used=transferStatus?.transfers_used??0;
 const visible=marketPlayers.filter(p=>(filter==="ALL"||(filter==="F"?group(p)==="F":p.position===filter))&&(clubFilter==="ALL"||p.team===clubFilter)&&(!q||`${p.name} ${p.team}`.toLowerCase().includes(q.toLowerCase())));
 const targetRoundNo=transferStatus?.effective_round_no??rounds.find(r=>new Date(r.deadline_at).getTime()>Date.now())?.round_no??rounds.at(-1)?.round_no??null;
 const fixturesByTeam=useMemo(()=>{const m=new Map<string,Fixture[]>();if(targetRoundNo==null)return m;const games=roundGames.filter(g=>g.fantasy_round_no===targetRoundNo).sort((a,b)=>(a.starts_at||"").localeCompare(b.starts_at||""));for(const g of games){const home=canonicalFantasyTeam(g.home_team),away=canonicalFantasyTeam(g.away_team);m.set(home,[...(m.get(home)||[]),{opponent:away,venue:"H",starts_at:g.starts_at}]);m.set(away,[...(m.get(away)||[]),{opponent:home,venue:"B",starts_at:g.starts_at}])}return m},[roundGames,targetRoundNo]);
 const fixtureLabel=(team:string)=>{if(targetRoundNo==null)return"Gameweek: ikke tilgjengelig";const fixtures=fixturesByTeam.get(canonicalFantasyTeam(team))||[];return fixtures.length?`Runde ${targetRoundNo} · ${fixtures.map(f=>`${f.venue}: ${f.opponent}`).join(" · ")}`:`Runde ${targetRoundNo} · Ingen kamp`};

 function removeWithdrawnPlayers(){
  const removed=new Set(withdrawnSelected.map(p=>p.id));
  const next=selected.filter(id=>!removed.has(id));
  setSelected(next);setLine1(buildLine1(next,players,line1));
  if(captain&&removed.has(captain))setCaptain(null);
  if(viceCaptain&&removed.has(viceCaptain))setViceCaptain(null);
  setMsg("Velg erstatninger og lagre laget. Endringen er ikke lagret ennå.");
 }
 function toggle(p:Player){
  if(selected.includes(p.id)){const next=selected.filter(x=>x!==p.id);setSelected(next);setLine1(buildLine1(next,players,line1));if(captain===p.id)setCaptain(null);if(viceCaptain===p.id)setViceCaptain(null);return}
  if(!p.purchasable){setMsg(`${p.name} er ikke tilgjengelig for nye Fantasy-kjøp`);return}
  if(selected.length>=12){setMsg("Laget har allerede 12 spillere");return}
  if(seasonStarted&&teamId&&!initialRoster.includes(p.id)&&used+pendingTransfers>=transferLimit){setMsg(`Du har nådd grensen på ${transferLimit} bytter i denne runden`);return}
  if(group(p)==="F"&&counts.F>=6){setMsg("Du har allerede 6 forwards");return}
  if(p.position==="D"&&counts.D>=4){setMsg("Du har allerede 4 backer");return}
  if(p.position==="G"&&counts.G>=2){setMsg("Du har allerede 2 keepere");return}
  if((clubCounts.get(p.team)||0)>=rules.max_players_per_club){setMsg(`Maks ${rules.max_players_per_club} spillere fra ${p.team}`);return}
  if(total+p.price>rules.budget){setMsg(`Budsjettet overskrides med ${(total+p.price-rules.budget).toFixed(1)}m`);return}
  const next=[...selected,p.id];setSelected(next);setLine1(buildLine1(next,players,line1));setMsg(`${p.name} lagt til`);
 }
 function setC(id:string){setCaptain(id);if(viceCaptain===id)setViceCaptain(null)}
 function setVC(id:string){setViceCaptain(id);if(captain===id)setCaptain(null)}
 function swapLine(id:string,target:string){if(!target)return;const next=line1.includes(id)?[...line1.filter(x=>x!==id),target]:[...line1.filter(x=>x!==target),id];setLine1(next);setMsg("Rekke endret · dette bruker ikke et bytte")}

 async function saveTeamName(){
  if(!teamId||nameError)return;
  setNameBusy(true);
  try{
   const s=getSupabaseBrowserClient();if(!s)throw new Error("Supabase er ikke tilgjengelig");
   const{data,error}=await s.rpc("rename_fantasy_team_v1",{p_season:SEASON,p_name:teamName});if(error)throw error;
   const normalized=String(data||normalizeTeamName(teamName));setTeamName(normalized);setSavedTeamName(normalized);setNameNeedsCompletion(false);
   setMsg("Lagnavnet er lagret ✓ · dette brukte ingen bytter");
  }catch(e:any){setMsg(`Lagnavn ble ikke lagret: ${e.message||e}`)}finally{setNameBusy(false)}
 }

 async function save(){
  if(!valid)return;setBusy(true);
  try{
   const s=getSupabaseBrowserClient();if(!s)throw new Error("Supabase er ikke tilgjengelig");let savedTeamId=teamId;
   const normalizedName=normalizeTeamName(teamName);
   if(seasonStarted&&teamId){const{error}=await s.rpc("apply_fantasy_transfers_v1",{p_season:SEASON,p_name:normalizedName,p_player_ids:selected,p_captain:captain,p_vice_captain:viceCaptain});if(error)throw error}
   else{const{data,error}=await s.rpc("save_fantasy_team_v3",{p_season:SEASON,p_name:normalizedName,p_player_ids:selected,p_captain:captain,p_vice_captain:viceCaptain});if(error)throw error;savedTeamId=data;setTeamId(data)}
   const{error:le}=await s.rpc("set_fantasy_lineup_v1",{p_season:SEASON,p_line1_player_ids:line1});if(le)throw le;
   setInitialRoster([...selected]);if(savedTeamId)setTeamId(savedTeamId);setTeamName(normalizedName);setSavedTeamName(normalizedName);setNameNeedsCompletion(false);
   const{data:ts}=await s.rpc("get_fantasy_transfer_status_v1",{p_season:SEASON});if(ts?.[0])setTransferStatus({...ts[0],effective_round_no:Number(ts[0].effective_round_no),max_transfers_per_round:Number(ts[0].max_transfers_per_round),transfers_used:Number(ts[0].transfers_used),transfers_remaining:Number(ts[0].transfers_remaining),team_cost:Number(ts[0].team_cost)});
   setMsg(seasonStarted?"Endringer lagret ✓":"Lag og rekker lagret ✓");
  }catch(e:any){setMsg(`Lagring stoppet: ${e.message||e}`)}finally{setBusy(false)}
 }

 const linePlayers=(n:1|2)=>chosen.filter(p=>n===1?line1.includes(p.id):!line1.includes(p.id)).sort(lineupOrder);
 const renderPlayer=(p:Player,n:1|2)=>{const alternatives=linePlayers(n===1?2:1).filter(x=>group(x)===group(p)),noGame=targetRoundNo!=null&&(fixturesByTeam.get(canonicalFantasyTeam(p.team))||[]).length===0;return <div key={p.id} className="team-player-row"><span className={`team-pos team-pos-${group(p).toLowerCase()}`}>{group(p)}</span><div className="team-player-main"><strong onClick={()=>window.location.assign(`/fantasy/players/${p.id}`)} title="Åpne spillerprofil" style={{cursor:"pointer",textDecoration:"underline",textUnderlineOffset:3}}>{p.name}</strong><small>{p.team} · {p.position}</small>{!p.purchasable&&<small className="team-name-error">{isWithdrawnEhlTeam(SEASON,p.team)?"Sparta deltar ikke · bytt ut spilleren":"Ikke lenger kjøpbar · må erstattes før laget kan lagres"}</small>}<small className={`team-player-fixtures ${noGame?"no-game":""}`}>{fixtureLabel(p.team)}</small></div><span className="team-price">{p.price.toFixed(1)}m</span><div className="team-badges"><button className={captain===p.id?"active":""} onClick={()=>setC(p.id)} title="Kaptein">C</button><button className={viceCaptain===p.id?"active":""} onClick={()=>setVC(p.id)} title="Visekaptein">VC</button></div><select className="team-line-select" value="" onChange={e=>swapLine(p.id,e.target.value)}><option value="">Bytt rekke</option>{alternatives.map(x=><option key={x.id} value={x.id}>med {x.name}</option>)}</select><button className="team-remove" onClick={()=>toggle(p)} title="Fjern spiller">×</button></div>};

 return <main className="fantasy-shell team-builder-shell"><SeasonChangeNotice />
  {withdrawnSelected.length>0&&<aside className="team-panel"><h2>Du har Sparta-spillere på laget</h2><p>{withdrawnSelected.map(p=>p.name).join(", ")}</p><p>{!seasonStarted?"Du kan bytte dem ut fritt frem til første fantasy-deadline, uten å bruke ordinære bytter eller Bytteboost.":"Disse spillerne har ingen tellende kamper. Bytt dem ut i lagbyggeren."}</p><button type="button" onClick={removeWithdrawnPlayers}>Bytt ut Sparta-spillere</button></aside>}
  <section className="team-builder-head"><div><p className="fantasy-kicker">STANG INN · FANTASY 2026/27</p><h1>Mitt lag</h1><p>Bygg laget innenfor budsjettet. Normalt maks 3 spillerbytter per fantasy-runde.</p></div></section>
  <BonusCards/>
  <section className="team-metric-grid"><article><span>Spillere</span><strong>{selected.length}/12</strong></article><article><span>Budsjett brukt</span><strong>{total.toFixed(1)}m</strong></article><article><span>Igjen</span><strong className={left<0?"bad":""}>{left.toFixed(1)}m</strong></article><article><span>Rekker</span><strong>{lineupValid?"2/2 ✓":"Sett opp"}</strong></article></section>
  {seasonStarted&&transferStatus&&<section className="team-transfer-status team-transfer-status-clear"><strong>Bytter · runde {transferStatus.effective_round_no}</strong><span className="team-transfer-status-count">{used} av {transferLimit} brukt · {transferStatus.transfers_remaining} igjen</span><small>Bytte av rekke, kaptein, visekaptein eller lagnavn teller ikke som spillerbytte.</small></section>}
  {nameNeedsCompletion&&<section className="team-name-alert"><strong>Gi laget ditt et navn</strong><span>Det eksisterende laget ditt er bevart, men «Mitt lag» kan ikke brukes som ferdig lagnavn. Velg et navn før du lagrer andre endringer.</span></section>}
  <section className="team-layout"><div className="team-left"><section className="team-card">
   <div className="team-card-title"><div><h2>Lagoppstilling</h2><p>Rekke 1 teller 100 % · rekke 2 teller 50 %</p></div><div className="team-name-editor"><label htmlFor="fantasy-team-name">Lagnavn</label><input id="fantasy-team-name" value={teamName} maxLength={40} placeholder="Velg lagnavn" onChange={e=>setTeamName(e.target.value)} aria-invalid={Boolean(nameError)} aria-describedby="fantasy-team-name-help"/><small id="fantasy-team-name-help" className={nameError?"team-name-error":""}>{nameError||"3–40 tegn · lagnavn kan endres uten å bruke et bytte"}</small>{teamId&&nameChanged&&<button type="button" onClick={saveTeamName} disabled={Boolean(nameError)||nameBusy}>{nameBusy?"Lagrer …":"Lagre lagnavn"}</button>}</div></div>
   {([1,2]as const).map(n=><div className="team-line" key={n}><div className="team-line-head"><strong>REKKE {n}</strong><span>{n===1?"100 % poeng":"50 % poeng"}</span></div>{linePlayers(n).map(p=>renderPlayer(p,n))}{linePlayers(n).length<6&&<p className="team-empty-line">Velg spillere · rekken skal ha 3 F · 2 D · 1 G</p>}</div>)}
   <div className="team-save-row"><button onClick={save} disabled={!valid||busy}>{busy?"Lagrer …":seasonStarted?`Lagre endringer${pendingTransfers?` · ${pendingTransfers} bytte${pendingTransfers===1?"":"r"}`:""}`:"Lagre laget"}</button><span className={valid?"ok":"warn"}>{valid?"Laget er gyldig ✓":unavailableSelected.length?`Må erstattes: ${unavailableSelected.map(p=>p.name).join(", ")}`:nameError||nameNeedsCompletion?"Mangler: gyldig lagnavn":rosterValid?"Mangler: gyldig lagnavn":"Mangler: 6 F · 4 D · 2 G · to gyldige rekker · C · VC · budsjett/klubbgrense"}</span></div>
   <p className="team-message">{msg}</p>
  </section></div>
  <aside className="team-market"><div className="team-market-head"><div><h2>Spillermarked</h2><p>{visible.length} spillere vises</p></div></div><div className="team-filters"><input placeholder="Søk spiller eller klubb" value={q} onChange={e=>setQ(e.target.value)}/><select value={clubFilter} onChange={e=>setClubFilter(e.target.value)}><option value="ALL">Alle klubber</option>{clubs.map(c=><option key={c}>{c}</option>)}</select><div className="team-filter-tabs">{(["ALL","F","C","W","D","G"]as const).map(x=><button key={x} className={filter===x?"active":""} onClick={()=>setFilter(x)}>{x==="ALL"?"Alle":x==="F"?"F":x}</button>)}</div></div><div className="team-market-list">{visible.map(p=>{const picked=selected.includes(p.id);return <button key={p.id} className={`team-market-player ${picked?"picked":""}`} onClick={()=>toggle(p)}><span className={`team-pos team-pos-${group(p).toLowerCase()}`}>{group(p)}</span><span><strong>{p.name}</strong><small>{p.team} · {p.position}</small><small className="team-market-fixture">{fixtureLabel(p.team)}</small></span><b>{p.price.toFixed(1)}m</b><em>{picked?"✓":"+"}</em></button>})}</div></aside>
  </section>
 </main>;
}