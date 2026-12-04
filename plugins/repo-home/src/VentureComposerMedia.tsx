import {useEffect,useId,useRef,useState,type ReactNode,type RefObject} from 'react'
import {analyzeFloorMedia,insertFloorMedia,mediaProblem,type MediaNode} from '../../shared/src/floor-media.mjs'
import {SettingsActionIcon} from '../../shared/src/Presentation'
import styles from './RepoHome.module.css'

type Kind='image'|'video'
const labels={image:'图片',video:'视频'} as const
function removeNode(body:string,node:MediaNode){return body.slice(0,node.start)+body.slice(node.end)}
function shortName(node:MediaNode){
 try{const url=new URL(node.href??node.url??'');return url.pathname.split('/').filter(Boolean).pop()||url.hostname}catch{return '链接'}
}
// Project valid standalone terminal attachments. Its original
// marker, separator and trailing whitespace remain an exact suffix of the raw
// body. Inline/mid-body or invalid markers need raw editing: hiding
// them would obscure where subsequent text edits belong.
function bodyProjection(body:string){
 const {nodes,tooLong}=analyzeFloorMedia(body)
 if(tooLong)return null
 if(!nodes.length)return {text:body,suffix:'',separator:'',media:false}
 if(mediaProblem(body,'venture-update'))return null
 const node=nodes[0],before=body.slice(0,node.start)
 const separator=/(?:\r\n|\r|\n)$/.exec(before)?.[0]??''
 if(before&&!separator||!/^[ \t\r\n]*$/.test(body.slice(nodes[nodes.length-1].end)))return null
 for(let i=1;i<nodes.length;i++)if(!/^(?:[ \t]*(?:\r\n|\r|\n))+[ \t]*$/.test(body.slice(nodes[i-1].end,nodes[i].start)))return null
 const text=before.slice(0,before.length-separator.length)
 return {text,suffix:body.slice(text.length),separator,media:true}
}
// Textareas normalize CRLF/CR to LF. Preserve untouched raw line endings when
// editing either view; switching views never calls onChange.
function applyTextEdit(raw:string,value:string){
 if(!raw.includes('\r'))return value
 const previous=raw.replace(/\r\n?/g,'\n')
 if(previous===value)return raw
 let start=0,end=previous.length,nextEnd=value.length
 while(start<end&&start<nextEnd&&previous[start]===value[start])start++
 while(end>start&&nextEnd>start&&previous[end-1]===value[nextEnd-1]){end--;nextEnd--}
 const offsets=[0]
 for(let i=0;i<raw.length;){i+=raw[i]==='\r'&&raw[i+1]==='\n'?2:1;offsets.push(i)}
 return raw.slice(0,offsets[start])+value.slice(start,nextEnd)+raw.slice(offsets[end])
}
// Keep the stored body and the shared parser/validation contract unchanged.
// Only Venture's publish/edit forms opt into this compact toolbar.
export default function VentureComposerMedia({body,onChange,disabled,bodyDisabled=disabled,readOnly=false,id:bodyId,label,placeholder,areaRef,children}:{body:string;onChange(value:string):void;disabled:boolean;bodyDisabled?:boolean;readOnly?:boolean;id?:string;label?:string;placeholder?:string;areaRef?:RefObject<HTMLTextAreaElement|null>;children:ReactNode}){
 const generated=useId(),id=generated+'-media',fieldId=bodyId??generated+'-body'
 const [mode,setMode]=useState<Kind|null>(null),[values,setValues]=useState({image:'',video:''}),[error,setError]=useState('')
 const [replacement,setReplacement]=useState<{node:MediaNode;body:string}|null>(null)
 const [raw,setRaw]=useState(false),[fallback,setFallback]=useState(false)
 const ownArea=useRef<HTMLTextAreaElement>(null),area=areaRef??ownArea
 const projection=bodyProjection(body),projected=!raw&&projection!==null
 const text=projected?projection.text:body
 const reserve=projected?projection.suffix.length+(projection.media&&!projection.separator?1:0):0
 function change(value:string){
  if(bodyDisabled||readOnly)return
  const edited=applyTextEdit(text,value)
  const next=projected?edited+(projection.media&&!projection.separator&&edited?'\n':'')+projection.suffix:edited
  if(next.length>20000)return
  if(projected&&projection.media&&!bodyProjection(next)?.media){setRaw(true);setFallback(true)}
  onChange(next)
 }
 const input=useRef<HTMLInputElement>(null),imageButton=useRef<HTMLButtonElement>(null),videoButton=useRef<HTMLButtonElement>(null)
 const nodes=analyzeFloorMedia(body).nodes.filter(node=>node.kind!=='unsupported')
 const trigger=(kind:Kind)=>kind==='image'?imageButton.current:videoButton.current
 useEffect(()=>{if(mode&&!disabled)input.current?.focus()},[mode,disabled])
 function close(kind:Kind,discard:boolean){
  if(discard||replacement)setValues(old=>({...old,[kind]:''}))
  setMode(null);setReplacement(null);setError('');trigger(kind)?.focus()
 }
 function toggle(kind:Kind){
  if(disabled)return
  if(mode===kind){close(kind,false);return}
  if(replacement)setValues(old=>({...old,[replacement.node.kind as Kind]:''}));setReplacement(null);setError('');setMode(kind)
 }
 function add(kind:Kind){
  if(disabled||!values[kind].trim())return
  let candidate=body
  if(replacement){
   if(replacement.body!==body||replacement.node.kind!==kind){setError('草稿已变化，请重新选择要替换的媒体。');return}
   if(!window.confirm('确认替换草稿中的'+labels[kind]+'？'))return
   const valid=insertFloorMedia('',kind,values[kind].trim(),'venture-update')
   if(!valid.body){setError(valid.error??'媒体链接无效');return}
   const nextNode=analyzeFloorMedia(valid.body).nodes[0]
   const node=replacement.node
   const original=body.slice(node.start,node.end)
   const marker=original.slice(0,original.length-(node.url??'').length-1)+nextNode.href+')'
   const next=body.slice(0,node.start)+marker+body.slice(node.end)
   const error=mediaProblem(next,'venture-update')
   if(error){setError(error);return}
   if(!analyzeFloorMedia(next).nodes.some(n=>n.start===node.start&&n.end===node.start+marker.length&&n.kind===kind&&n.href===nextNode.href)){setError('替换媒体标记无法核验');return}
   onChange(next);close(kind,true);return
  }
  const same=nodes.filter(node=>node.kind===kind)
  if(kind==='video'&&same.length){setError('每条内容最多添加一个视频，请选择替换原视频。');return}
  let result=insertFloorMedia(candidate,kind,values[kind].trim(),'venture-update')
  if(result.confirm){
   if(!window.confirm('添加视频需要移除当前草稿中的图片，确认移除？'))return
   result=insertFloorMedia(candidate,kind,values[kind].trim(),'venture-update',true)
  }
  if(result.error){setError(result.error);return}
  if(result.body!==undefined){onChange(result.body);close(kind,true)}
 }
 return <div className={styles.composerMedia}>
  {label&&<label htmlFor={fieldId}>{label}</label>}
  <textarea id={fieldId} ref={area} placeholder={placeholder} value={text} maxLength={Math.max(0,20000-reserve)} disabled={bodyDisabled} readOnly={readOnly} onChange={event=>change(event.target.value)}/>
  {!projection&&<p role="status">当前媒体位置或格式需要原文编辑，可直接编辑 Markdown。</p>}
  {fallback&&projection&&<p role="status">正文格式已变化，请在原文中核对媒体标记。</p>}
  {raw&&projection&&<div className={styles.composerRawActions}><button type="button" disabled={disabled||readOnly} onClick={()=>{setRaw(false);setFallback(false);area.current?.focus()}}>返回正文</button></div>}
  {nodes.length>0&&<div className={styles.mediaAttachments} aria-label="已添加的媒体">
   {nodes.map((node,index)=><div key={node.start+':'+node.end} className={styles.mediaAttachment}>
    <SettingsActionIcon name={node.kind==='video'?'video':'image'}/><span>{node.kind==='video'?'视频':'图片'+(nodes.length>1?' '+(index+1):'')} · {shortName(node)}</span>
    <button type="button" disabled={disabled} aria-label={'替换'+(node.kind==='video'?'视频':'图片'+(nodes.length>1?' '+(index+1):''))} onClick={()=>{const kind=node.kind==='video'?'video':'image';setReplacement({node,body});setValues(old=>({...old,[kind]:node.url??''}));setError('');setMode(kind);input.current?.focus()}}>替换</button>
    <button type="button" disabled={disabled} onClick={()=>{if(!disabled){onChange(removeNode(body,node));trigger(node.kind==='video'?'video':'image')?.focus()}}} aria-label={'移除'+(node.kind==='video'?'视频':'图片'+(nodes.length>1?' '+(index+1):''))}><SettingsActionIcon name="trash"/></button>
   </div>)}
  </div>}
  <div id={id} hidden={!mode} className={styles.mediaPanel}>
   {mode&&<>
    <label htmlFor={id+'-url'}>{labels[mode]}链接</label>
    {mode==='image'?<p><a href="https://mini-tools.uk/upload?lang=zh-CN" target="_blank" rel="noopener noreferrer">上传图片（新标签页）</a> · 上传后复制图片链接。图片大小不超过 5 MB（每张）。</p>:<p>粘贴支持站内播放的视频链接；图片与视频不能同时提交。</p>}
    <input ref={input} id={id+'-url'} type="text" inputMode="url" value={values[mode]} disabled={disabled}
     onChange={event=>{const value=event.target.value;setValues(old=>({...old,[mode]:value}));setError('')}}
     onKeyDown={event=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close(mode,true)}else if(event.key==='Enter'){event.preventDefault();add(mode)}}}/>
    <div className={styles.mediaPanelActions}><button type="button" disabled={disabled||!values[mode].trim()} onClick={()=>add(mode)}>{replacement?'替换':'添加'}{labels[mode]}链接</button><button type="button" disabled={disabled} onClick={()=>close(mode,true)}>放弃链接</button>
    {!raw&&projection?.media&&<button type="button" disabled={disabled||readOnly} onClick={()=>{setRaw(true);setFallback(false);close(mode,false);area.current?.focus()}}>编辑 Markdown</button>}</div>
    {error&&<p role="alert">{error}</p>}
   </>}
  </div>
  <div className={styles.composerToolbar}>
   <div className={styles.mediaTools}>
    <button ref={imageButton} type="button" disabled={disabled} aria-label="图片工具" title="图片工具" aria-expanded={mode==='image'} aria-controls={id} onClick={()=>toggle('image')}><SettingsActionIcon name="image"/></button>
    <button ref={videoButton} type="button" disabled={disabled} aria-label="视频工具" title="视频工具" aria-expanded={mode==='video'} aria-controls={id} onClick={()=>toggle('video')}><SettingsActionIcon name="video"/></button>
   </div>
   <div className={styles.composerActions}>{children}</div>
  </div>
 </div>
}
