import {readFailureText,writeFailureText} from '../../shared/src/rate-limit-copy'
import { Link } from 'react-router'
import { topicCreationPath, resourcePath } from '../../repo-issues/src/target.mjs'
import { useEffect,useRef,useState } from 'react'
import { loginHref,officialActionUrl,appSessionMessage,type AppSession } from '../../github-access/src/access'
import { subscribeSessionChanged,emitSessionRefresh,recheckSessionAfterRejection } from '../../shared/src/session-change'
import { beginWriteCheck,clearWriteCheck,putWriteCheck,readWriteCheck,writeCheckKey,topicParticipationScopes,stableActor,WRITE_CHECK_ERROR,type WriteCheck,type WriteCheckScope } from '../../shared/src/write-check'
import { createWriteGate } from '../../shared/src/write-gate.mjs'
import { requestState } from '../../shared/src/browser-http'
import { readmeFields } from './domain.mjs'
import TopicPageHead from './TopicPageHead'
import type { TopicSnapshot,TopicRepository } from './service'
import type { ParticipationApi,ParticipationProject,ParticipationReceipt,ParticipationError,ParticipationMatch } from './participation-service'
import styles from './topic-page.module.css'

const INTENT='labourchain:topic-participation-return:v1'
const TTL=10*60*1000
type ReturnIntent={path:string;actor:number|null;sourceId:number;head:string;topic:string;at:number}
type Original={scope:WriteCheckScope;record:WriteCheck}
const errorText=(e:unknown)=>e instanceof Error?e.message:'暂时无法核实参与条件'
function readIntent(path:string,snapshot:TopicSnapshot|null):ReturnIntent|null{
  try{
    const raw=window.sessionStorage.getItem(INTENT)
    if(raw===null)return null
    const v=JSON.parse(raw)
    if(!v||Object.keys(v).sort().join(',')!=='actor,at,head,path,sourceId,topic'||
      v.path!==path||!Number.isSafeInteger(v.at)||v.at>Date.now()||Date.now()-v.at>TTL||
      !(v.actor===null||stableActor(v.actor))||!stableActor(v.sourceId)||typeof v.head!=='string'||typeof v.topic!=='string'){
      window.sessionStorage.removeItem(INTENT);return null
    }
    if(!snapshot)return null
    if(v.sourceId!==snapshot.repository.id||v.head!==snapshot.headSha||v.topic!==snapshot.config?.topic){
      window.sessionStorage.removeItem(INTENT);return null
    }
    return v
  }catch{return null}
}
function clearIntent(){try{window.sessionStorage.removeItem(INTENT)}catch{}}
const targetFrom=(scope:WriteCheckScope):ParticipationProject=>({
  id:scope.targetId!,owner:scope.targetOwner!,repo:scope.targetRepo!,
  full_name:scope.targetOwner+'/'+scope.targetRepo,html_url:'https://github.com/'+scope.targetOwner+'/'+scope.targetRepo
})
function scopeFor(owner:string,repo:string,actor:number,receipt:ParticipationReceipt,fixture:boolean):WriteCheckScope{
  return {actor,owner,repo,kind:'topic-participation',fixture,sourceId:receipt.sourceId,targetId:receipt.target.id,
    topic:receipt.topic,targetOwner:receipt.target.owner,targetRepo:receipt.target.repo}
}
export default function TopicParticipation({owner,repo,api,snapshot,projects,listError,onRefresh,settingsPath,navigationActor=null,navigationAllowed=false,navigationRevision='0:0'}:{
  owner:string;repo:string;api:ParticipationApi;snapshot:TopicSnapshot|null;projects:TopicRepository[];listError?:boolean;settingsPath?:string;navigationActor?:number|null;navigationAllowed?:boolean;navigationRevision?:string;onRefresh():void
}){
  const route={owner,repo},path='/topic/'+owner.toLowerCase()+'/'+repo.toLowerCase()
  const valid=!!snapshot?.config&&snapshot.configState==='ready'&&stableActor(snapshot.repository.id)
  const navKey=valid&&stableActor(navigationActor)&&snapshot!.repository.full_name.toLowerCase()===(owner+'/'+repo).toLowerCase()
    ?JSON.stringify([path,navigationActor,navigationRevision,snapshot!.repository.id,snapshot!.headSha,snapshot!.config!.topic]):''
  const [navigation,setNavigation]=useState<{key:string;api:ParticipationApi;value:ParticipationMatch;at:number}|null>(null)
  useEffect(()=>{
    if(!api.myProject||!navigationAllowed||!navKey||!snapshot?.config||!stableActor(snapshot.repository.id)||!stableActor(navigationActor))return
    if(navigation?.key===navKey&&navigation.api===api&&navigation.value.match!=='unconfirmed'&&Date.now()-navigation.at<10000)return
    const controller=new AbortController(),source={sourceId:snapshot.repository.id,sourceHead:snapshot.headSha,topic:snapshot.config.topic}
    setNavigation(null)
    void api.myProject({owner,repo},navigationActor,source,controller.signal).then(value=>{
      if(!controller.signal.aborted)setNavigation({key:navKey,api,value,at:Date.now()})
    }).catch(()=>{if(!controller.signal.aborted)setNavigation({key:navKey,api,value:{match:'unconfirmed'},at:Date.now()})})
    return ()=>controller.abort()
  },[api,navKey,navigationAllowed])
  const match=navigationAllowed&&navKey&&navigation?.key===navKey&&navigation.api===api?navigation.value:null
  const navigationPath=match?.match==='unique'?resourcePath(match.target.owner,match.target.repo):null
  const canEnterCreation=!api.myProject||navigationActor===null||match?.match==='none'
  const [open,setOpen]=useState(false),[revision,setRevision]=useState(0)
  const [session,setSession]=useState<AppSession|null>(null)
  const [busy,setBusy]=useState(false),[message,setMessage]=useState('')
  const [items,setItems]=useState<ParticipationProject[]>([]),[page,setPage]=useState(0)
  const [more,setMore]=useState(false),[exhausted,setExhausted]=useState(false),[search,setSearch]=useState('')
  const [selected,setSelected]=useState<ParticipationProject|null>(null),[preview,setPreview]=useState<ParticipationReceipt|null>(null)
  const [result,setResult]=useState<ParticipationReceipt|null>(null),[original,setOriginal]=useState<Original|null>(null)
  const [shelved,setShelved]=useState<Original|null>(null)
  const [last,setLast]=useState<Original|null>(null),[checkedAbsent,setCheckedAbsent]=useState(false)
  const [actionUrl,setActionUrl]=useState(''),[storageFailed,setStorageFailed]=useState(false)
  const button=useRef<HTMLButtonElement>(null),dialog=useRef<HTMLElement>(null),heading=useRef<HTMLHeadingElement>(null)
  const read=useRef<AbortController|null>(null),gate=useRef(createWriteGate()),verified=useRef<AppSession|null>(null)
  const returnIntent=useRef<ReturnIntent|null>(null),restoreChecked=useRef(false),installIntent=useRef<number|null>(null)
  const recoveryActor=useRef<number|null>(null),recoverySelection=useRef(false)
  const openRef=useRef(false),busyRef=useRef(false),sourceRef=useRef(snapshot);sourceRef.current=snapshot
  const previewDeadline=useRef(0),sourceKey=useRef('')
  const closeRef=useRef(()=>{}),suppressCandidates=useRef(false)
  function resetSelection(){
    setItems([]);setPage(0);setMore(false);setExhausted(false);setSelected(null);setPreview(null);setSearch('')
    setResult(null);setOriginal(null);setShelved(null);setLast(null);setCheckedAbsent(false);setActionUrl('');setStorageFailed(false)
  }
  function abortAll(){
    read.current?.abort();read.current=null
    gate.current.dispose();gate.current=createWriteGate()
    verified.current=null;setSession(null);setBusy(false);busyRef.current=false;previewDeadline.current=0
    resetSelection()
  }
  function remember(actor:number|null){
    const s=sourceRef.current
    if(!s?.config||!stableActor(s.repository.id))return
    try{window.sessionStorage.setItem(INTENT,JSON.stringify({path,actor,sourceId:s.repository.id,head:s.headSha,topic:s.config.topic,at:Date.now()}))}catch{}
  }
  function navigate(url:string,actor:number|null){
    if(api.fixture){setMessage('Fixture：官方授权导航未执行');return}
    remember(actor);window.location.assign(url)
  }
  function close(){
    // Stop waiting; the already-persisted pending record survives.
    abortAll();if(!api.fixture)clearIntent();returnIntent.current=null;installIntent.current=null;recoveryActor.current=null;recoverySelection.current=false
    openRef.current=false;setOpen(false);setMessage('')
  }
  closeRef.current=close
  function openDialog(){
    if(!valid||openRef.current)return
    if(api.myProject){
      if(!stableActor(navigationActor)||!recoveryAvailable)return
      recoveryActor.current=navigationActor;recoverySelection.current=false
    }
    if(!api.fixture)clearIntent();returnIntent.current=null
    openRef.current=true;setOpen(true);setRevision(n=>n+1);setMessage('')
  }
  useEffect(()=>{
    if(api.fixture||!valid||restoreChecked.current)return
    restoreChecked.current=true
    const intent=readIntent(path,snapshot)
    if(intent&&!openRef.current){
      returnIntent.current=intent;openRef.current=true;setOpen(true)
      emitSessionRefresh();setRevision(n=>n+1)
    }
  },[valid,snapshot,path])
  useEffect(()=>subscribeSessionChanged(()=>{
    const intent=api.fixture?null:readIntent(path,sourceRef.current)
    if(intent){returnIntent.current=intent;if(!openRef.current){openRef.current=true;setOpen(true)}}
    abortAll();setMessage('')
    if(openRef.current)setRevision(n=>n+1)
  }),[path])
  useEffect(()=>()=>{read.current?.abort();gate.current.dispose();verified.current=null},[])
  useEffect(()=>{
    if(!snapshot?.config||!stableActor(snapshot.repository.id))return
    const key=JSON.stringify([snapshot.repository.id,snapshot.headSha,snapshot.config.topic])
    if(sourceKey.current&&sourceKey.current!==key){
      // Never turn an old source confirmation into a new intent.
      abortAll()
      if(openRef.current){setMessage('活动信息已更新，请重新核验');setRevision(n=>n+1)}
    }
    sourceKey.current=key
  },[snapshot])
  function start(){
    if(read.current||busyRef.current)return null
    const c=new AbortController();read.current=c;busyRef.current=true;setBusy(true);setMessage('');setActionUrl('')
    return c
  }
  const current=(c:AbortController)=>read.current===c&&!c.signal.aborted&&openRef.current
  function finish(c:AbortController){if(read.current===c){read.current=null;busyRef.current=false;setBusy(false)}}
  function failure(e:unknown,c:AbortController,action?:string){
    if(!current(c))return
    const value=e as ParticipationError
    setMessage(action?writeFailureText(e,action,false,errorText(e)):readFailureText(e,errorText(e)))
    if(value?.actionUrl&&requestState(e)==='target_authorization_required')setActionUrl(value.actionUrl)
    if(requestState(e)==='actor_changed'||requestState(e).startsWith('account_installation_')){suppressCandidates.current=true;recheckSessionAfterRejection(e)}
  }
  function recordsFor(actor:number){
    const scopes=topicParticipationScopes(owner,repo,actor,!!api.fixture,sourceRef.current?.repository.id)
    return scopes.map(scope=>({scope,record:readWriteCheck(scope)})).filter((v):v is Original=>v.record!==null)
  }
  function pendingFor(actor:number,sourceId:number,targetId:number,topic:string){
    return recordsFor(actor).find(v=>v.record.state==='pending'&&v.scope.sourceId===sourceId&&v.scope.targetId===targetId&&v.scope.topic===topic)??null
  }
  function sourceMatches(scope:WriteCheckScope){
    const s=sourceRef.current
    return !!s?.config&&s.configState==='ready'&&scope.sourceId===s.repository.id&&scope.topic===s.config.topic&&
      (scope.owner+'/'+scope.repo).toLowerCase()===(owner+'/'+repo).toLowerCase()&&
      s.repository.full_name.toLowerCase()===(owner+'/'+repo).toLowerCase()
  }
  function retryReady(item:Original,target?:ParticipationProject){
    const retry=item.record.participationRetry
    return item.record.state==='pending'&&!!retry&&sourceMatches(item.scope)&&
      retry.sourceHead===sourceRef.current?.headSha&&retry.at<=Date.now()&&Date.now()-retry.at<=TTL&&
      (!target||item.scope.targetId===target.id&&(item.scope.targetOwner+'/'+item.scope.targetRepo).toLowerCase()===target.full_name.toLowerCase())
  }
  function findOriginal(actor:number){
    const records=recordsFor(actor)
    setLast(records.filter(v=>v.record.state==='confirmed').at(-1)??null)
    const pending=records.filter(v=>v.record.state==='pending')
    // Unknown outcomes take precedence over an already checked retry.
    return pending.find(v=>!retryReady(v))??pending[0]??null
  }
  function restoreRetry(item:Original){
    const retry=targetFrom(item.scope)
    setSelected(retry);setItems([retry]);setPage(1);setMore(false);setExhausted(false);setSearch('')
    setMessage('仅可重新确认原项目的参与操作。')
  }
  let recoveryAvailable=false
  if(api.myProject&&valid&&stableActor(navigationActor)&&navKey){
    try{recoveryAvailable=recordsFor(navigationActor).some(v=>v.record.state==='pending')}catch{recoveryAvailable=true}
  }
  async function fetchPage(c:AbortController,actor:number,next:number){
    const data=await api.candidates(route,actor,next,c.signal)
    if(!current(c)||verified.current?.actor!==actor)return
    setItems(prev=>[...new Map([...(next===1?[]:prev),...data.items].map(x=>[x.id,x])).values()])
    setPage(data.page);setMore(data.hasNext);setExhausted(data.windowExhausted)
  }
  useEffect(()=>{
    if(!open)return
    const c=start();if(!c)return
    void (async()=>{
      try{
        const value=await api.session(c.signal)
        if(!current(c))return
        if(api.myProject&&recoveryActor.current!==null&&recoveryActor.current!==value.actor){close();return}
        const returning=returnIntent.current
        if(returning){
          returnIntent.current=null;clearIntent()
          if(returning.actor!==null&&returning.actor!==value.actor){close();return}
          if(api.myProject&&stableActor(value.actor)){recoveryActor.current=value.actor;recoverySelection.current=true}
        }
        verified.current=value;setSession(value)
        const intent=installIntent.current;installIntent.current=null
        if(intent!==null){
          if(intent!==value.actor){setMessage('当前账号已变化，请重新核验');return}
          if(value.installation==='not_installed'){
            const url=officialActionUrl(value.actionUrl)
            if(url&&/^https:\/\/github\.com\/apps\/[a-z0-9-]+\/installations\/new$/i.test(url))navigate(url,value.actor)
            else setMessage('暂时无法打开安装页面，请重试')
            return
          }
        }
        if(value.authenticated&&stableActor(value.actor)){
          let pending:Original|null
          try{pending=findOriginal(value.actor)}catch{setStorageFailed(true);setMessage(WRITE_CHECK_ERROR);return}
          if(pending){
            if(api.myProject){
              recoveryActor.current=value.actor;recoverySelection.current=true
              if(retryReady(pending)){restoreRetry(pending);return}
            }
            setOriginal(pending);return
          }
          if(value.installation==='installed'&&!suppressCandidates.current&&!api.myProject)await fetchPage(c,value.actor,1)
          suppressCandidates.current=false
        }
      }catch(e){failure(e,c)}finally{finish(c)}
    })()
    return ()=>{if(read.current===c){c.abort();read.current=null;busyRef.current=false}}
  },[open,revision,api])
  useEffect(()=>{
    if(!open)return
    const el=dialog.current
    if(!el)return
    const focusable=()=>Array.from(el.querySelectorAll<HTMLElement>('a[href],button,input,[tabindex]')).filter(x=>!x.hasAttribute('disabled')&&x.tabIndex>=0&&!x.closest('[hidden]'))
    const first=()=> (focusable()[0]||el).focus()
    heading.current?.focus()
    function key(e:KeyboardEvent){
      if(e.key==='Escape'){e.preventDefault();closeRef.current()}
      if(e.key==='Tab'){
        const nodes=focusable(),a=nodes[0],b=nodes.at(-1)
        if(!a||!b){e.preventDefault();el?.focus();return}
        if(e.shiftKey&&(document.activeElement===a||!el?.contains(document.activeElement))){e.preventDefault();b.focus()}
        else if(!e.shiftKey&&(document.activeElement===b||!el?.contains(document.activeElement))){e.preventDefault();a.focus()}
      }
    }
    function focus(e:FocusEvent){if(e.target instanceof Node&&!el?.contains(e.target))first()}
    document.addEventListener('keydown',key);document.addEventListener('focusin',focus)
    return ()=>{document.removeEventListener('keydown',key);document.removeEventListener('focusin',focus);if(button.current?.isConnected)button.current.focus()}
  },[open])
  useEffect(()=>{if(open)heading.current?.focus()},[open,preview?.proof,result?.state,original?.scope.targetId])
  const actor=session?.actor,installed=session?.authenticated===true&&stableActor(actor)&&session.installation==='installed'
  async function load(next:number){
    if(api.myProject||!installed||!stableActor(actor)||original||storageFailed)return
    const c=start();if(!c)return
    try{await fetchPage(c,actor,next)}catch(e){failure(e,c)}finally{finish(c)}
  }
  function scopeMatches(value:ParticipationReceipt){
    const s=sourceRef.current
    return !!s?.config&&value.sourceId===s.repository.id&&value.topic===s.config.topic&&
      (value.state!=='ready'||value.sourceHead===s.headSha)
  }
  function acceptReceipt(value:ParticipationReceipt,scope:WriteCheckScope,priorTopics:string[]){
    try{putWriteCheck(scope,{state:'confirmed',source:value.target.html_url,priorTopics})}
    catch{setStorageFailed(true);setMessage(WRITE_CHECK_ERROR)}
    setOriginal(null);setShelved(prev=>prev&&prev.scope.actor===scope.actor&&prev.scope.sourceId===scope.sourceId&&prev.scope.targetId===scope.targetId&&prev.scope.topic===scope.topic?null:prev);setCheckedAbsent(false);setPreview(null);setResult(value)
    gate.current.unlock()
  }
  function showOriginal(item:Original){
    setOriginal(item);setCheckedAbsent(false);setPreview(null);setSelected(null)
    setActionUrl('');setMessage('')
  }
  async function chooseOther(){
    if(!original||!installed||!stableActor(actor)||actor!==original.scope.actor||busyRef.current||storageFailed||!valid)return
    try{
      // Keep the exact persisted operation locked; a different operation gets a fresh gate.
      const record=readWriteCheck(original.scope)
      if(record?.state!=='pending')throw Error(WRITE_CHECK_ERROR)
      setShelved({scope:original.scope,record})
    }catch{setStorageFailed(true);setMessage(WRITE_CHECK_ERROR);return}
    gate.current.dispose();gate.current=createWriteGate()
    setOriginal(null);setCheckedAbsent(false);setSelected(null);setPreview(null);setSearch('')
    const c=start();if(!c)return
    try{await fetchPage(c,actor,1)}catch(e){failure(e,c)}finally{finish(c)}
  }
  async function prepare(authorization=false){
    if(!selected||!installed||!stableActor(actor)||original||storageFailed||!valid)return
    const c=start();if(!c)return
    setPreview(null)
    try{
      const s=sourceRef.current
      if(!s?.config||!stableActor(s.repository.id))return
      let blocked:Original|null
      try{blocked=pendingFor(actor,s.repository.id,selected.id,s.config.topic)}
      catch{setStorageFailed(true);setMessage(WRITE_CHECK_ERROR);return}
      if(blocked&&(!api.myProject||!retryReady(blocked,selected))){showOriginal(blocked);return}
      if(api.myProject&&!blocked){setMessage('原参与记录无法确认，请重新核查。');return}
      const value=await api.preview(route,actor,selected,c.signal)
      if(!current(c)||verified.current?.actor!==actor)return
      if(!scopeMatches(value)){setMessage('活动信息已更新，请刷新后重新选择');return}
      const scope=scopeFor(owner,repo,actor,value,!!api.fixture)
      let existing:Original|null
      try{existing=pendingFor(actor,value.sourceId,value.target.id,value.topic)}
      catch{setStorageFailed(true);setMessage(WRITE_CHECK_ERROR);return}
      if(existing&&(!api.myProject||!retryReady(existing,value.target))){showOriginal(existing);return}
      if(api.myProject&&(!existing||!blocked||writeCheckKey(existing.scope)!==writeCheckKey(blocked.scope)||
        JSON.stringify(existing.record)!==JSON.stringify(blocked.record))){
        setMessage('原参与记录已变化，请重新核查。');return
      }
      if(value.state==='already_associated'){
        if(existing&&!existing.record.priorTopics!.every(n=>value.names.includes(n))){
          showOriginal(existing);setMessage('项目原有主题发生变化，请在 GitHub 人工核查。');return
        }
        acceptReceipt(value,scope,value.names);return
      }
      previewDeadline.current=Date.now()+9*60*1000;setPreview(value)
    }catch(e){
      if(authorization&&current(c)&&requestState(e)==='target_authorization_required'){
        const url=officialActionUrl((e as ParticipationError).actionUrl)
        if(url&&/^https:\/\/github\.com\/settings\/installations\/\d+\/?$/i.test(url)){navigate(url,actor);return}
      }
      failure(e,c)
    }finally{finish(c)}
  }
  async function submit(){
    if(!preview||!preview.proof||!scopeMatches(preview)||Date.now()>=previewDeadline.current||
      !installed||!stableActor(actor)||verified.current?.actor!==actor||original||storageFailed||busyRef.current)return
    const scope=scopeFor(owner,repo,actor,preview,!!api.fixture)
    let resumed:Original|null=null
    try{
      const blocked=pendingFor(actor,preview.sourceId,preview.target.id,preview.topic)
      if(blocked){
        if(!api.myProject||!retryReady(blocked,preview.target)||writeCheckKey(blocked.scope)!==writeCheckKey(scope)){showOriginal(blocked);return}
        resumed=blocked
      }
      if(api.myProject&&!resumed){setPreview(null);setMessage('原参与记录无法确认，请重新核查。');return}
    }catch{setStorageFailed(true);setMessage(WRITE_CHECK_ERROR);return}
    const c=gate.current.begin();if(!c)return
    const pending:WriteCheck={state:'pending',source:preview.target.html_url,priorTopics:[...preview.names]}
    // Replace the checked marker with an unknown-outcome lock before any POST.
    try{
      if(resumed)putWriteCheck(scope,pending)
      else beginWriteCheck(scope,pending)
    }catch(e){gate.current.finish(c);setStorageFailed(true);setMessage(errorText(e));return}
    const activeGate=gate.current
    busyRef.current=true;setBusy(true);read.current=c;setMessage('')
    try{
      const value=await api.join(route,actor,preview,c.signal)
      if(!current(c)||!activeGate.isCurrent(c)||verified.current?.actor!==actor)return
      if(!scopeMatches(value)||!pending.priorTopics!.every(n=>value.names.includes(n)))throw Object.assign(Error('参与结果待确认'),{outcomeUnknown:true})
      acceptReceipt(value,scope,pending.priorTopics!)
      onRefresh()
    }catch(e){
      if(!current(c)||!activeGate.isCurrent(c))return
      if((e as ParticipationError)?.outcomeUnknown!==false){
        activeGate.markUnknown(c);setOriginal({scope,record:pending});setPreview(null)
        setMessage(e instanceof Error&&'status' in e&&e.status===429?writeFailureText(e,'参与活动',true,'参与结果待确认'):'参与结果待确认，请先核查原项目，避免重复提交')
      }else{
        try{
          if(resumed)putWriteCheck(scope,resumed.record)
          else clearWriteCheck(scope)
        }catch{setStorageFailed(true);setMessage(WRITE_CHECK_ERROR);return}
        setPreview(null);failure(e,c,'参与活动')
      }
    }finally{activeGate.finish(c);finish(c)}
  }
  async function check(item:Original){
    if(!stableActor(actor)||actor!==item.scope.actor||!session?.authenticated)return
    const c=start();if(!c)return
    setCheckedAbsent(false)
    try{
      const value=await api.check(route,actor,targetFrom(item.scope),item.scope.sourceId!,item.scope.topic!,c.signal)
      if(!current(c)||verified.current?.actor!==actor)return
      if(value.state==='already_associated'&&item.record.priorTopics!.every(n=>value.names.includes(n))){
        acceptReceipt(value,item.scope,item.record.priorTopics!);onRefresh()
      }else if(value.state==='not_found'){
        setCheckedAbsent(true);setMessage('当前未发现关联。这不能证明上次请求从未执行，请先人工核查。')
      }else setMessage('项目原有主题发生变化，请在 GitHub 人工核查。')
    }catch(e){failure(e,c)}finally{finish(c)}
  }
  function acknowledge(){
    if(!original||!checkedAbsent||!installed||actor!==original.scope.actor||busyRef.current)return
    if(api.myProject&&!sourceMatches(original.scope)){setMessage('活动信息已变化，不能重新确认原操作。');return}
    try{
      if(api.myProject){
        const record=readWriteCheck(original.scope)
        if(record?.state!=='pending'||JSON.stringify(record)!==JSON.stringify(original.record))throw Error(WRITE_CHECK_ERROR)
        // Keep the original lock and target, never persist a proof or a new selection.
        putWriteCheck(original.scope,{...record,participationRetry:{sourceHead:sourceRef.current!.headSha,at:Date.now()}})
      }else clearWriteCheck(original.scope)
    }catch{setStorageFailed(true);setMessage(WRITE_CHECK_ERROR);return}
    gate.current.unlock();setOriginal(null);setShelved(null);setCheckedAbsent(false);setPreview(null)
    if(api.myProject)restoreRetry(original)
    else {setSelected(null);setRevision(n=>n+1)}
  }
  const displayed=items.filter(p=>p.full_name.toLowerCase().includes(search.trim().toLowerCase()))
  const title=result?'参与结果':preview?'确认参与':original?'核查上次参与':installed?(api.myProject?'重新确认原项目':'选择你的项目'):'参与主题'
  const found=!!result&&projects.some(p=>p.id===result.target.id)
  return <>
    {snapshot&&<TopicPageHead snapshot={snapshot} settingsPath={settingsPath} participation={valid?<>{!api.fixture&&canEnterCreation&&!recoveryAvailable&&topicCreationPath(snapshot.config?.topic,owner,repo)&&<Link className={styles.participateButton} to={topicCreationPath(snapshot.config?.topic,owner,repo)!}>创建项目</Link>}{navigationPath&&<Link className={styles.participateButton+' '+styles.participateSecondary} to={navigationPath}>我的项目</Link>}{match?.match==='unconfirmed'&&<span role="status">暂时无法核验参赛项目，请重新读取。</span>}{(!api.myProject||recoveryAvailable)&&<button ref={button} className={styles.participateButton+' '+styles.participateSecondary} type="button" onClick={openDialog}>{api.myProject?'核查上次参与':'添加已有项目'}</button>}</>:undefined}/>}
    {open&&<div className={styles.dialogBackdrop+' '+styles.participationBackdrop}>
      <section ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="participation-heading" className={styles.dialog+' '+styles.participationDialog}>
        <div className={styles.dialogHeading}><h2 id="participation-heading" ref={heading} tabIndex={-1}>{title}</h2><button type="button" className={styles.dialogClose} onClick={close} aria-label="关闭" title="关闭"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" focusable="false"><path d="m6 6 12 12M18 6 6 18"/></svg></button></div>
        {message&&<p role="alert" className={styles.errorText}>{message}</p>}
        {busy&&<p role="status">{preview?'正在确认…关闭仅停止等待，提交结果仍需核查。':'正在核验参与条件…'}</p>}
        {storageFailed&&<p role="alert">{WRITE_CHECK_ERROR}</p>}
        {result?<><p>项目：<a href={result.target.html_url} target="_blank" rel="noopener noreferrer">{result.target.full_name}</a></p>
          <p role="status">{result.state==='already_associated'?'项目已加入活动，无需重复操作。':'已加入活动。'}</p>
          {!result.registered?<p>尚未满足活动登记条件，请联系活动管理者。</p>:found?<p>已在当前公开项目列表中找到。</p>:listError?<p>已加入活动，暂时无法更新公开列表。</p>:null}
        </>:original?<><p>参与结果待确认：<a href={original.record.source} target="_blank" rel="noopener noreferrer">{targetFrom(original.scope).full_name}</a></p>
          <p>原主题：{original.scope.topic}。此操作仍需核查；关闭不会解除待核查记录。</p>
          <div className={styles.errorActions}><button type="button" disabled={busy} onClick={()=>void check(original)}>核查原参与结果</button>
          {checkedAbsent&&<button type="button" disabled={busy||!installed||!!api.myProject&&!sourceMatches(original.scope)} onClick={acknowledge}>{api.myProject?'已人工核查，重新确认原项目':'已人工核查，重新选择并确认'}</button>}
          {!api.myProject&&installed&&valid&&<button type="button" disabled={busy||storageFailed} onClick={()=>void chooseOther()}>选择其他项目</button>}</div>
        </>:!session?<>{!busy&&<button type="button" onClick={()=>emitSessionRefresh()}>重新核验</button>}</>
        :!session.authenticated?<><p>登录 GitHub 后选择你的项目。</p><a href={loginHref(path)} onClick={e=>{if(api.fixture){e.preventDefault();setMessage('Fixture：登录导航未执行')}else remember(null)}}>登录 GitHub</a></>
        :!installed?<><p>{appSessionMessage(session)}</p><button type="button" disabled={busy} onClick={()=>{installIntent.current=session.installation==='not_installed'&&stableActor(actor)?actor:null;emitSessionRefresh()}}>{session.installation==='not_installed'?'核验并安装 APP':'重新核验'}</button></>
        :preview?<><p>活动：{readmeFields(snapshot?.readme??'').title}</p><p>项目：{preview.target.full_name}</p>
          <p>将此项目加入活动。若项目主题同时被修改，可能覆盖同期修改。</p>
          <p>{snapshot?.config?.whitelist?'已满足活动登记条件。':''}加入后，公开项目列表可能需要一些时间更新。</p>
          <div className={styles.errorActions}><button type="button" disabled={busy} onClick={()=>setPreview(null)}>返回修改</button><button type="button" disabled={busy||storageFailed||!valid} onClick={()=>void submit()}>确认参与</button></div></>
        :<>{shelved&&<p>原操作仍待核查：<a href={shelved.record.source} target="_blank" rel="noopener noreferrer">{targetFrom(shelved.scope).full_name}</a> · {shelved.scope.topic} <button type="button" disabled={busy} onClick={()=>showOriginal(shelved)}>返回核查原操作</button></p>}{last&&<p>上次已确认关联：<a href={last.record.source} target="_blank" rel="noopener noreferrer">{targetFrom(last.scope).full_name}</a> <button type="button" disabled={busy} onClick={()=>void check(last)}>核查当前状态</button></p>}
          {api.myProject?<p>{selected?'原项目：'+selected.full_name:'没有可重新确认的原操作。'}</p>:<>
          <label>查找项目<input value={search} onChange={e=>{setSearch(e.target.value);setSelected(null)}} placeholder="在已加载项目中查找"/></label>
          <fieldset><legend>选择一个项目</legend>{displayed.map(p=><label className={styles.projectChoice} key={p.id}><input type="radio" name="participation-project" checked={selected?.id===p.id} disabled={busy} onChange={()=>{setSelected(p);setActionUrl('');setMessage('')}}/>{p.full_name}</label>)}
            {!busy&&!displayed.length&&<p>{page===0?'尚未加载可参与项目。':items.length?'已加载项目中没有找到匹配的项目。':'已加载范围内暂无可参与项目。'}</p>}
          </fieldset>
          {more&&<p>还有项目未加载。</p>}{exhausted&&<p>已达到本次读取上限，可能还有未显示的项目。</p>}</>}
          <div className={styles.errorActions}>
            {more&&<button type="button" disabled={busy} onClick={()=>void load(page+1)}>加载更多</button>}
            {!api.myProject&&!busy&&!page&&<button type="button" onClick={()=>void load(1)}>重新读取</button>}
            {actionUrl&&<button type="button" disabled={busy||!selected} onClick={()=>void prepare(true)}>授权项目</button>}
            <button type="button" disabled={!selected||busy||storageFailed||!valid} onClick={()=>void prepare()}>下一步</button>
          </div>
          <p>{api.myProject?'仅核查或恢复原参赛操作。':'请选择你有管理权限的公开项目；活动登记条件将在确认前核验。'}</p></>}
      </section>
    </div>}
  </>
}
