import {useEffect,useState} from 'react'
import {safeVentureCover} from '../../repo-home/src/venture-domain.mjs'
import styles from './ConfigPage.module.css'
type Images={version:1|2;banner?:string;cover?:string}
type Field='banner'|'cover'
const fields=[{key:'banner',label:'项目横幅（Banner）',help:'项目主页头部横图，参考比例 3:1–4:1。'},{key:'cover',label:'项目封面（Cover，可选）',help:'纵图，参考比例 3:4；当前活动项目列表仍使用 GitHub 仓库预览图。'}] as const
function ImageField({field,label,help,value,owner,repo,onChange}:{field:Field;label:string;help:string;value:string;owner:string;repo:string;onChange:(field:Field,value:string)=>void}){
 const [preview,setPreview]=useState(''),[failed,setFailed]=useState('')
 useEffect(()=>{setPreview('');setFailed('')},[value])
 const url=safeVentureCover(value,owner,repo)
 const id='venture-image-'+field
 return <div className={styles.imageField}>
  <label htmlFor={id}>{label}</label>
  <p>{help}</p>
  <input id={id} type="url" value={value} maxLength={2048} placeholder="https://raw.githubusercontent.com/…" onChange={event=>{setPreview('');setFailed('');onChange(field,event.target.value)}}/>
  {value&&!url&&<p role="alert">{label}需要同仓固定 40 位提交 SHA 的 HTTPS 栅格图片 URL。</p>}
  <div className={styles.imageActions}><button type="button" disabled={!url} onClick={()=>{setFailed('');setPreview(url!)}}>预览{label}</button><button type="button" disabled={!value} onClick={()=>{setPreview('');setFailed('');onChange(field,'')}}>清除{label}</button></div>
  {url&&preview===url&&(failed===url?<p role="status">图片加载失败。URL 合法，仍可在确认后保存设置。</p>:<img className={styles.imagePreview} src={url} alt={label+'预览'} referrerPolicy="no-referrer" onError={()=>setFailed(url)}/>)}
 </div>
}
export default function VentureImageFields({images,owner,repo,onChange}:{images:Images;owner:string;repo:string;onChange:(field?:Field,value?:string)=>void}){
 return <div className={styles.imageFields}>
  <h3>项目图片</h3>
  <p>修改图片会更新下方同一份 YAML 草稿，可能重新格式化文件及移除注释；仍需通过“提交设置”统一确认。清除字段不会删除 GitHub 素材。</p>
  {images.version===1&&<p>当前草稿为 v1，原 cover 仅用作项目横幅。编辑图片或<button type="button" onClick={()=>onChange()}>迁移至 v2 草稿</button>将保留原横幅，项目封面仍为空。</p>}
  {fields.map(field=><ImageField key={field.key} field={field.key} label={field.label} help={field.help} value={images[field.key]??''} owner={owner} repo={repo} onChange={onChange}/>)}
 </div>
}
