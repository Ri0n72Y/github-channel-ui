import {validVentureDescriptionChange} from '../../repo-home/src/venture-domain.mjs'
import {ProjectTextField,ProjectDescriptionMeta} from '../../shared/src/ProjectFields'
import styles from './ConfigPage.module.css'

/** Preserve a historical multi-line introduction until the manager explicitly replaces it. */
export default function VentureDescriptionField({id,value,original,disabled,onChange}:{id:string;value:string;original?:string;disabled:boolean;onChange:(value:string)=>void}){
 const legacy=value===original&&!validVentureDescriptionChange(value)
 return <div className={styles.descriptionField}>
  <ProjectTextField id={id} label="项目介绍" className={styles.formField}>
   <input id={id} type="text" disabled={disabled} value={legacy?'':value} placeholder={legacy?'输入一句话以替换原介绍':undefined} aria-describedby={id+'-meta'} onChange={e=>onChange(e.target.value)}/>
  </ProjectTextField>
  <ProjectDescriptionMeta id={id+'-meta'} value={value} limit={350}/>
  {!legacy&&!validVentureDescriptionChange(value)&&<p role="alert">项目介绍须为一行，最多350字。</p>}
  {legacy&&<><p role="status">原介绍含换行或不支持的字符。其他设置保存时仍保留原文；输入新介绍或明确清除后才替换。</p><pre className={styles.legacyDescription}>{value}</pre><button type="button" disabled={disabled} onClick={()=>{if(window.confirm('确认清除原项目介绍？'))onChange('')}}>清除原介绍</button></>}
 </div>
}
