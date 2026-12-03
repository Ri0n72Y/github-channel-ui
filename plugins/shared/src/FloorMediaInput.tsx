import {useId,useState} from 'react'
import {insertFloorMedia,type MediaContext} from './floor-media.mjs'
import styles from './SafeMarkdown.module.css'
export function FloorMediaInput({body,onChange,context,disabled=false,imageHelp=false}:{body:string;onChange(value:string):void;context:MediaContext;disabled?:boolean;imageHelp?:boolean}){
 const id=useId(),[value,setValue]=useState(''),[error,setError]=useState('')
 function add(kind:'image'|'video'){
  if(disabled)return
  let result=insertFloorMedia(body,kind,value.trim(),context)
  if(result.confirm){
   if(!window.confirm('添加视频需要移除当前草稿中的图片，确认移除？'))return
   result=insertFloorMedia(body,kind,value.trim(),context,true)
  }
  if(result.error){setError(result.error);return}
  if(result.body!==undefined){onChange(result.body);setValue('');setError('')}
 }
 return <div className={styles.mediaInput}>
  {imageHelp&&<a href="https://mini-tools.uk/upload?lang=zh-CN" target="_blank" rel="noopener noreferrer">推荐图床 Mini Tools（新标签页）</a>}
  {imageHelp&&<p>上传完成后复制图片直链，粘贴到下方；不要复制图床上传页面地址。</p>}
  <label htmlFor={id}>图片或视频 HTTPS 链接</label>
  <input id={id} type="text" inputMode="url" value={value} disabled={disabled} onChange={e=>{setValue(e.target.value);setError('')}}/>
  <div><button type="button" disabled={disabled||!value.trim()} onClick={()=>add('image')}>添加图片链接</button> <button type="button" disabled={disabled||!value.trim()} onClick={()=>add('video')}>添加视频链接</button></div>
  {error&&<p role="alert">{error}</p>}
 </div>
}
