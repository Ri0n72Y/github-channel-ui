import {useEffect,useState,type ReactNode} from 'react'
import {safeVentureCover} from '../../repo-home/src/venture-domain.mjs'
import styles from './ConfigPage.module.css'
type Images={version:1|2;banner?:string;cover?:string}
type Field='banner'|'cover'
const fields=[{key:'banner',label:'项目横幅',help:'用于项目主页头部，参考比例 3:1–4:1。'},{key:'cover',label:'项目封面',help:'用于支持纵图的项目卡片，参考比例 3:4。'}] as const
function ImageField({field,label,help,value,owner,repo,disabled,onChange,children}:{field:Field;label:string;help:string;value:string;owner:string;repo:string;disabled:boolean;onChange:(field:Field,value:string)=>void;children?:ReactNode}){
 const [preview,setPreview]=useState(''),[failed,setFailed]=useState('')
 useEffect(()=>{setPreview('');setFailed('')},[value])
 const url=safeVentureCover(value,owner,repo)
 const id='venture-image-'+field
 return <div className={styles.imageField}>
  <label htmlFor={id}>{label}</label>
  <p>{help}</p>
  <input id={id} aria-label={label+'链接'} type="url" disabled={disabled} value={value} maxLength={2048} placeholder="https://example.com/image" onChange={event=>{setPreview('');setFailed('');onChange(field,event.target.value)}}/>
  {value&&!url&&<p role="alert">{label}需要有效的 HTTP 或 HTTPS 图片链接。</p>}
  <div className={styles.imageActions}><button type="button" aria-label={'预览'+label} disabled={!url||disabled} onClick={()=>{setFailed('');setPreview(url!)}}>预览</button><button type="button" aria-label={'清除'+label} disabled={!value||disabled} onClick={()=>{setPreview('');setFailed('');onChange(field,'')}}>清除</button></div>
  {url&&preview===url&&(failed===url?<p role="status">图片加载失败，仍可保存链接。</p>:<img className={styles.imagePreview} src={url} alt={label+'预览'} referrerPolicy="no-referrer" onError={()=>setFailed(url)}/>)}
  {children}
 </div>
}
export default function VentureImageFields({images,owner,repo,disabled,onChange,extra,bannerNotice=false}:{images:Images;owner:string;repo:string;disabled:boolean;onChange:(field:Field,value:string)=>void;extra?:(field:Field)=>ReactNode;bannerNotice?:boolean}){
 return <div className={styles.imageFields}>
  {fields.filter(field=>field.key==='cover').map(field=><ImageField key={field.key} field={field.key} label={field.label} help={field.help} value={images[field.key]??''} owner={owner} repo={repo} disabled={disabled} onChange={onChange}>{extra?.(field.key)}</ImageField>)}
  <details className={styles.secondaryDetails}><summary>进阶配置{bannerNotice?'（横幅有待处理内容）':''}</summary>{fields.filter(field=>field.key==='banner').map(field=><ImageField key={field.key} field={field.key} label={field.label} help={field.help} value={images[field.key]??''} owner={owner} repo={repo} disabled={disabled} onChange={onChange}>{extra?.(field.key)}</ImageField>)}</details>
 </div>
}
