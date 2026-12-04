import {useEffect,useId,useRef,useState,type ReactNode} from 'react'
import {analyzeFloorMedia,insertFloorMedia,type MediaNode} from '../../shared/src/floor-media.mjs'
import {SettingsActionIcon} from '../../shared/src/Presentation'
import styles from './RepoHome.module.css'

type Kind='image'|'video'
const labels={image:'图片',video:'视频'} as const
function removeNode(body:string,node:MediaNode){return body.slice(0,node.start)+body.slice(node.end)}
function shortName(node:MediaNode){
 try{const url=new URL(node.href??node.url??'');return url.pathname.split('/').filter(Boolean).pop()||url.hostname}catch{return '链接'}
}
// Keep the stored body and the shared parser/validation contract unchanged.
// Only Venture's publish/edit forms opt into this compact toolbar.
export default function VentureComposerMedia({body,onChange,disabled,children}:{body:string;onChange(value:string):void;disabled:boolean;children:ReactNode}){
 const id=useId(),[mode,setMode]=useState<Kind|null>(null),[values,setValues]=useState({image:'',video:''}),[error,setError]=useState('')
 const input=useRef<HTMLInputElement>(null),imageButton=useRef<HTMLButtonElement>(null),videoButton=useRef<HTMLButtonElement>(null)
 const nodes=analyzeFloorMedia(body).nodes.filter(node=>node.kind!=='unsupported')
 const trigger=(kind:Kind)=>kind==='image'?imageButton.current:videoButton.current
 useEffect(()=>{if(mode&&!disabled)input.current?.focus()},[mode,disabled])
 function close(kind:Kind,discard:boolean){
  if(discard)setValues(old=>({...old,[kind]:''}))
  setMode(null);setError('');trigger(kind)?.focus()
 }
 function toggle(kind:Kind){
  if(disabled)return
  if(mode===kind){close(kind,false);return}
  setError('');setMode(kind)
 }
 function add(kind:Kind){
  if(disabled||!values[kind].trim())return
  const same=nodes.filter(node=>node.kind===kind)
  let candidate=body
  if(same.length){
   if(!window.confirm('确认替换草稿中的'+labels[kind]+'？'))return
   for(const node of [...same].reverse())candidate=removeNode(candidate,node)
  }
  let result=insertFloorMedia(candidate,kind,values[kind].trim(),'venture-update')
  if(result.confirm){
   if(!window.confirm('添加视频需要移除当前草稿中的图片，确认移除？'))return
   result=insertFloorMedia(candidate,kind,values[kind].trim(),'venture-update',true)
  }
  if(result.error){setError(result.error);return}
  if(result.body!==undefined){onChange(result.body);close(kind,true)}
 }
 return <div className={styles.composerMedia}>
  {nodes.length>0&&<div className={styles.mediaAttachments} aria-label="已添加的媒体">
   {nodes.map(node=><div key={node.start+':'+node.end} className={styles.mediaAttachment}>
    <SettingsActionIcon name={node.kind==='video'?'video':'image'}/><span>{node.kind==='video'?'视频':'图片'} · {shortName(node)}</span>
    <button type="button" disabled={disabled} onClick={()=>toggle(node.kind==='video'?'video':'image')}>替换</button>
    <button type="button" disabled={disabled} onClick={()=>{if(!disabled){onChange(removeNode(body,node));trigger(node.kind==='video'?'video':'image')?.focus()}}} aria-label={'移除'+(node.kind==='video'?'视频':'图片')}><SettingsActionIcon name="trash"/></button>
   </div>)}
  </div>}
  <div id={id} hidden={!mode} className={styles.mediaPanel}>
   {mode&&<>
    <label htmlFor={id+'-url'}>{labels[mode]} HTTPS 链接</label>
    {mode==='image'?<p><a href="https://mini-tools.uk/upload?lang=zh-CN" target="_blank" rel="noopener noreferrer">推荐图床 Mini Tools（新标签页）</a> · 上传后复制图片直链。</p>:<p>粘贴支持站内播放的 HTTPS 视频链接；图片与视频不能同时提交。</p>}
    <input ref={input} id={id+'-url'} type="text" inputMode="url" value={values[mode]} disabled={disabled}
     onChange={event=>{const value=event.target.value;setValues(old=>({...old,[mode]:value}));setError('')}}
     onKeyDown={event=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close(mode,true)}else if(event.key==='Enter'){event.preventDefault();add(mode)}}}/>
    <div className={styles.mediaPanelActions}><button type="button" disabled={disabled||!values[mode].trim()} onClick={()=>add(mode)}>添加{labels[mode]}链接</button><button type="button" disabled={disabled} onClick={()=>close(mode,true)}>放弃链接</button></div>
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
