import {useState} from 'react'
import {PlusIcon,SettingsActionIcon} from '../../shared/src/Presentation'
import {RepositoryLink} from '../../repo-issues/src/RepositoryLink'
import {safeHttps,type Member} from '../../repo-home/src/domain.mjs'
import {changeDraftImage,draftImages,type VentureSettingsDraft} from './venture-settings-draft'
import type {VentureConfig} from '../../repo-home/src/venture-domain.mjs'
import {validVentureDisplayName} from '../../repo-home/src/venture-domain.mjs'
import VentureImageFields from './VentureImageFields'
import VentureDescriptionField from './VentureDescriptionField'
import styles from './ConfigPage.module.css'

function MemberAvatar({member}:{member:Member}){
 const [failed,setFailed]=useState(false)
 return <span className={styles.memberAvatar} aria-hidden="true">{!failed&&safeHttps(member.avatarUrl)?<img src={member.avatarUrl} alt="" referrerPolicy="no-referrer" onError={()=>setFailed(true)}/>:member.name.slice(0,1).toUpperCase()||'?'}</span>
}
// Restore this local presentation switch to show the original maintenance controls.
const SHOW_ADVANCED_MAINTENANCE=false
const fields=[['name','姓名',60],['role','角色',40],['bio','成员简介',280],['githubUsername','GitHub 用户名',39],['avatarUrl','头像链接',2048]] as const
export default function VentureSettingsFields({draft,source,owner,repo,disabled,changed,onChange,hideProfile=false}:{hideProfile?:boolean;draft:VentureSettingsDraft;source:VentureConfig;owner:string;repo:string;disabled:boolean;changed:boolean;onChange:(next:VentureSettingsDraft)=>void}){
 const base='/'+owner+'/'+repo
 const [editing,setEditing]=useState<string|null>(null)
 function updateMember(id:string,patch:(member:Member)=>Member){
  if(disabled)return
  onChange({...draft,team:draft.team.map(member=>member.id===id?patch(member):member)})
 }
 return <>
  {(!hideProfile||SHOW_ADVANCED_MAINTENANCE)&&<section className={styles.panel+' '+styles.settingsFull} aria-label={hideProfile?'高级维护':'项目资料'}>
   {!hideProfile&&<><h2 id="venture-profile-heading">项目资料</h2>
   <label className={styles.formField} htmlFor="venture-display-name">项目名称（必填）<input id="venture-display-name" required value={draft['display-name']??repo} disabled={disabled} onChange={e=>onChange({...draft,'display-name':e.target.value})}/></label>
   {!validVentureDisplayName(draft['display-name']??repo)&&<p role="alert">项目名称必须为1–100字且不能包含控制字符。</p>}
   <VentureDescriptionField id="venture-description" value={draft.description??''} original={source.description??''} disabled={disabled} onChange={description=>onChange({...draft,description})}/>
   <VentureImageFields images={draftImages(draft)} owner={owner} repo={repo} disabled={disabled} onChange={(field,value)=>onChange(changeDraftImage(draft,field,value))}/>
   </>}
   {SHOW_ADVANCED_MAINTENANCE&&<details className={styles.secondaryDetails}><summary>高级维护 · 更换动态发布位置</summary>
   <div className={styles.formField}><label htmlFor="venture-updates">当前项目的讨论编号或 GitHub 链接</label><input id="venture-updates" disabled={disabled} value={String(draft.updates)} onChange={e=>onChange({...draft,updates:e.target.value})}/><a href={'https://github.com/'+owner+'/'+repo+'/issues/'+source.updates} target="_blank" rel="noreferrer">查看当前动态发布位置</a></div></details>}
  </section>}
  <section className={styles.panel} aria-labelledby="venture-team-heading">
   <div className={styles.panelHead}><h2 id="venture-team-heading">团队成员（{draft.team.length}）</h2><div className={styles.teamHeaderActions}><RepositoryLink to={base+'/members'} onClick={e=>{if(changed&&!window.confirm('离开将放弃未保存的修改，继续？'))e.preventDefault()}}>查看团队</RepositoryLink>{!disabled&&<RepositoryLink to={base+'/members/register'} onClick={e=>{if(changed&&!window.confirm('添加成员前需要放弃当前未保存的修改，继续？'))e.preventDefault()}}>添加成员</RepositoryLink>}</div></div>
   {draft.team.length===0&&<p>暂无成员</p>}
   {draft.team.length>0&&<p className={styles.fieldHint}>移除成员只修改团队名单，保存设置后生效。</p>}
   {draft.team.map((member,index)=><div className={styles.memberRow} key={member.id}>
    <div className={styles.memberSummary}><MemberAvatar key={member.id+':'+(source.team.find(m=>m.id===member.id)?.avatarUrl??'')} member={source.team.find(m=>m.id===member.id)??{id:member.id,name:member.name}}/><div><strong>{member.name||'未填写姓名'}</strong>{member.role&&<p>{member.role}</p>}</div></div>
    <div className={styles.imageActions}><button type="button" disabled={disabled} aria-expanded={editing===member.id} aria-label={'编辑成员 '+(member.name||index+1)} onClick={()=>setEditing(editing===member.id?null:member.id)}><SettingsActionIcon name="edit"/>{editing===member.id?'收起':'编辑'}</button>
    <button type="button" disabled={disabled} aria-label={'移除成员 '+(member.name||index+1)} onClick={()=>{if(!disabled&&window.confirm('从团队中移除 '+(member.name||'该成员')+'？保存后生效，仅修改团队名单，不删除动态或撤销 GitHub 授权。')){onChange({...draft,team:draft.team.filter(m=>m.id!==member.id)});setEditing(null)}}}><SettingsActionIcon name="trash"/>移除</button></div>
    {editing===member.id&&<div className={styles.memberFields}>
     {fields.map(([field,label,limit])=><label className={styles.formField} key={field}>{label}{field==='bio'?<textarea disabled={disabled} maxLength={limit} value={member.bio??''} onChange={e=>updateMember(member.id,m=>({...m,bio:e.target.value}))}/>:<input disabled={disabled} maxLength={limit} value={member[field]??''} onChange={e=>{const value=e.target.value;updateMember(member.id,m=>{const next={...m};if(!value&&(field==='githubUsername'||field==='avatarUrl'))delete next[field];else next[field]=value;return next})}}/>}</label>)}
     <h3>资料链接</h3>
     {(member.links??[]).map((link,i)=><div className={styles.memberFields} key={i}><label className={styles.formField}>链接名称<input disabled={disabled} maxLength={24} value={link.label} onChange={e=>{const label=e.target.value;updateMember(member.id,m=>({...m,links:m.links!.map((l,j)=>j===i?{...l,label}:l)}))}}/></label><label className={styles.formField}>链接地址<input disabled={disabled} maxLength={2048} value={link.url} onChange={e=>{const url=e.target.value;updateMember(member.id,m=>({...m,links:m.links!.map((l,j)=>j===i?{...l,url}:l)}))}}/></label><button type="button" disabled={disabled} onClick={()=>updateMember(member.id,m=>({...m,links:m.links!.filter((_,j)=>j!==i)}))}><SettingsActionIcon name="trash"/>移除链接</button></div>)}
     <button type="button" disabled={disabled||(member.links?.length??0)>=3} onClick={()=>updateMember(member.id,m=>({...m,links:[...(m.links??[]),{label:'',url:''}]}))}><PlusIcon/>添加链接</button>
    </div>}
   </div>)}
  </section>
 </>
}
