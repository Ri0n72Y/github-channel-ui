import {useEffect,useState,type ReactNode} from 'react'
import {safeVentureCover} from '../../repo-home/src/venture-domain.mjs'
import {SettingsActionIcon} from '../../shared/src/Presentation'
import styles from './ConfigPage.module.css'
type Images={version:1|2;banner?:string;cover?:string}
type Field='banner'|'cover'
type LocalPreview={media:ReactNode;caption:ReactNode}
const fields=[{key:'banner',label:'项目横幅',help:'用于项目主页头部，参考比例 3:1–4:1。'},{key:'cover',label:'项目封面',help:'用于支持纵图的项目卡片，参考比例 3:4。'}] as const
type ImageFieldProps={field:Field;label:string;help:string;value:string;owner:string;repo:string;disabled:boolean;onChange:(field:Field,value:string)=>void;children?:ReactNode;uploadAvailable:boolean;profileMode:boolean;localPreview?:LocalPreview|null;discardSelection?:()=>boolean;currentValue?:string}
function ImageField({field,label,help,value,owner,repo,disabled,onChange,children,uploadAvailable,profileMode,localPreview,discardSelection,currentValue}:ImageFieldProps){
 const [preview,setPreview]=useState(''),[failed,setFailed]=useState(''),[manual,setManual]=useState(false)
 useEffect(()=>{setPreview('');setFailed('')},[value])
 const url=safeVentureCover(value,owner,repo)
 const id='venture-image-'+field,manualId=id+'-manual',manualVisible=!uploadAvailable||manual
 const selected=!!localPreview
 const remote=!!url&&(preview===url||profileMode&&value===currentValue)
 function toggleManual(){
  if(!manual&&selected&&discardSelection&&!discardSelection())return
  setManual(!manual)
 }
 const previewArea=localPreview?.media??(remote?(failed===url?<p role="status">图片加载失败，仍可保存链接。</p>:<img className={styles.imagePreview} src={url!} alt={label+'预览'} referrerPolicy="no-referrer" onError={()=>setFailed(url!)}/>):profileMode?<div className={styles.imagePlaceholder}>{url?'链接尚未预览':field==='cover'?'暂无封面':'暂无横幅'}</div>:null)
 return <div className={styles.imageField} role="group" aria-labelledby={id+'-heading'}>
  <strong id={id+'-heading'} tabIndex={-1}>{label}</strong>
  <p>{help}</p>
  <div className={profileMode?styles.imageLayout:undefined}>
   {profileMode&&<div className={styles.imageVisual}>
    <div className={styles.imageFrame+' '+(field==='cover'?styles.coverFrame:styles.bannerFrame)}>{previewArea}</div>
    {localPreview?.caption}
   </div>}
   <div className={styles.imageControls}>
    {children}
    {uploadAvailable&&<button type="button" disabled={disabled} aria-expanded={manualVisible} aria-controls={manualId} onClick={toggleManual}><SettingsActionIcon name="link"/>手动填写 URL<SettingsActionIcon name="chevron"/></button>}
    <div id={manualId} hidden={!manualVisible}>
     <input id={id} aria-label={label+'链接'} type="url" disabled={disabled||selected} value={value} maxLength={2048} placeholder="https://example.com/image" onChange={event=>{setPreview('');setFailed('');onChange(field,event.target.value)}}/>
     {value&&!url&&<p role="alert">{label}需要有效的 HTTP 或 HTTPS 图片链接。</p>}
    </div>
    <div className={styles.imageActions}>
     {(!profileMode||!!url&&!remote&&!selected)&&<button type="button" aria-label={'预览'+label} disabled={!url||disabled} onClick={()=>{setFailed('');setPreview(url!)}}><SettingsActionIcon name="eye"/>预览</button>}
     <button type="button" aria-label={'清除'+label} disabled={!value||disabled||selected} onClick={()=>{setPreview('');setFailed('');onChange(field,'')}}><SettingsActionIcon name="trash"/>移除</button>
    </div>
    {!profileMode&&previewArea}
   </div>
  </div>
 </div>
}
export default function VentureImageFields({images,owner,repo,disabled,onChange,extra,bannerNotice=false,uploadAvailable=false,localPreview,discardSelection,currentImages}:{images:Images;owner:string;repo:string;disabled:boolean;onChange:(field:Field,value:string)=>void;extra?:(field:Field)=>ReactNode;bannerNotice?:boolean;uploadAvailable?:boolean;localPreview?:(field:Field)=>LocalPreview|null;discardSelection?:(field:Field)=>boolean;currentImages?:Images}){
 const render=(field:typeof fields[number])=><ImageField key={field.key} field={field.key} label={field.label} help={field.help} value={images[field.key]??''} owner={owner} repo={repo} disabled={disabled} onChange={onChange} profileMode={!!extra} uploadAvailable={uploadAvailable} localPreview={localPreview?.(field.key)} currentValue={currentImages?.[field.key]} discardSelection={discardSelection?()=>discardSelection(field.key):undefined}>{extra?.(field.key)}</ImageField>
 return <div className={styles.imageFields}>
  {fields.filter(field=>field.key==='cover').map(render)}
  <details className={styles.secondaryDetails}><summary>进阶配置{bannerNotice?'（横幅有待处理内容）':''}</summary>{fields.filter(field=>field.key==='banner').map(render)}</details>
 </div>
}
