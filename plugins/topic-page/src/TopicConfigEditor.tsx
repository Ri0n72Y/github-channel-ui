import {useEffect,useState} from 'react'
import {CheckIcon,RefreshIcon,SettingsActionIcon} from '../../shared/src/Presentation'
import {safeTopicCoverUrl,validTopicSlug} from './domain.mjs'
import {topicForm,topicSourceForm,topicFormSubmission,type TopicConfigDraft,type TopicFormValues} from './topic-config-draft'
import type { TopicConfigResult, TopicSnapshot } from './service'
import styles from './topic-page.module.css'

/** @summary Edit approved activity fields; keep incomplete values in the actor-scoped draft until confirmation. */
export default function TopicConfigEditor({snapshot, draft, authenticated, appAllowed,appMessage,allowed, checking, onCheck, pending,
  uncertain, awaitingMerge, error, result, receipt, loginUrl,
  onChange, onSave, onConfirmUnknown, onRecheck,fileEditing=false}:{
  readonly snapshot:TopicSnapshot;readonly draft:TopicConfigDraft;readonly authenticated:boolean;readonly appAllowed:boolean;readonly appMessage?:string
  readonly allowed:boolean;readonly checking:boolean;readonly onCheck:()=>void;
  readonly pending:boolean;readonly uncertain:boolean;readonly awaitingMerge:boolean;readonly fileEditing?:boolean
  readonly error:string
  readonly result:TopicConfigResult|null;readonly receipt?:string;readonly loginUrl:string
  readonly onChange:(value:TopicFormValues)=>void;readonly onSave:()=>void
  readonly onConfirmUnknown:()=>void;readonly onRecheck:()=>void
}){
  const locked=pending||fileEditing
  const form=topicSourceForm(snapshot)?topicForm(draft):null
  const url=form?safeTopicCoverUrl(form.cover):null
  const [preview,setPreview]=useState(''),[failed,setFailed]=useState('')
  useEffect(()=>{setPreview('');setFailed('')},[form?.cover])
  const change=(patch:Partial<TopicFormValues>)=>{if(allowed&&form&&!locked)onChange({...form,...patch})}
  return <section className={styles.configPanel} aria-labelledby="topic-config-heading">
    <h2 id="topic-config-heading">活动设置</h2>
    {allowed&&!form&&<p role="alert">现有配置无法编辑。请<a href={snapshot.repository.html_url} target="_blank" rel="noopener noreferrer">在 GitHub 检查配置</a>后重新读取。</p>}
    {allowed&&form&&<div className={styles.topicForm}>
      <div className={styles.topicField}>
        <label className={styles.configLabel} htmlFor="topic-config-topic">活动主题</label>
        <input id="topic-config-topic" value={form.topic} maxLength={50} spellCheck={false} disabled={locked}
          aria-invalid={!validTopicSlug(form.topic)} onChange={event=>change({topic:event.target.value})}/>
        {!validTopicSlug(form.topic)&&<p role="alert">请输入 1–50 个英文字母、数字或连字符，首尾不能为连字符。</p>}
      </div>
      <div className={styles.topicField}>
        <label className={styles.topicSwitch}><input type="checkbox" role="switch" checked={form.whitelist} disabled={locked}
          onChange={event=>change({whitelist:event.target.checked})}/><span className={styles.switchTrack} aria-hidden="true"/><span>仅展示登记项目</span></label>
        <p className={styles.note}>{form.whitelist?'只展示已登记且符合活动条件的公开项目。':'展示符合活动条件的公开项目。'}</p>
      </div>
      <div className={styles.topicField}>
        <label className={styles.topicSwitch}><input id="topic-config-full-description" type="checkbox" role="switch" checked={form.fullDescription} disabled={locked}
          onChange={event=>change({fullDescription:event.target.checked})}/><span className={styles.switchTrack} aria-hidden="true"/><span>完整显示活动简介</span></label>
      </div>
      <div className={styles.topicField}>
        <label className={styles.configLabel} htmlFor="topic-config-cover">活动横幅（可选）</label>
        <input id="topic-config-cover" type="url" value={form.cover} maxLength={2048} disabled={locked}
          placeholder="https://example.com/image" aria-invalid={!!form.cover&&!url}
          onChange={event=>{setPreview('');setFailed('');change({cover:event.target.value})}}/>
        {form.cover&&!url&&<p role="alert">请输入有效的 HTTP 或 HTTPS 图片链接。</p>}
        <div className={styles.imageActions}><button type="button" disabled={locked||!url} onClick={()=>{setFailed('');setPreview(url!)}}><SettingsActionIcon name="eye"/>预览横幅</button><button type="button" disabled={locked||!form.cover} onClick={()=>{setPreview('');setFailed('');change({cover:''})}}><SettingsActionIcon name="trash"/>清除横幅</button></div>
        {url&&preview===url&&(failed===url?<p role="status">图片加载失败，仍可保存链接。</p>:<img className={styles.bannerPreview} src={url} alt="活动横幅预览" referrerPolicy="no-referrer" onError={()=>setFailed(url)}/>)}
      </div>
    </div>}
    {allowed&&form&&<p className={styles.note}>未保存的修改会在离开页面时丢失。</p>}
    <div className={styles.configActions}>
      {allowed?<button type="button" className={styles.configPrimary} disabled={locked||uncertain||awaitingMerge||topicFormSubmission(snapshot,draft)===null}
        onClick={onSave}><CheckIcon/>{pending?'正在提交…':'保存设置'}</button>:
        appAllowed?<button type="button" disabled={checking||pending} onClick={onCheck}><RefreshIcon/>{checking?'正在核验活动管理权限…':'检查活动管理权限'}</button>:authenticated?<p role="status">{appMessage||'个人 APP 安装状态待确认。'}</p>:<a href={loginUrl}>登录 GitHub 后提交配置</a>}
      {awaitingMerge&&<button type="button" disabled={locked} onClick={onRecheck}>
        <RefreshIcon/>重新检查默认分支配置
      </button>}
      {(uncertain||awaitingMerge)&&<button type="button" onClick={onConfirmUnknown}>
        <CheckIcon/>我已在 GitHub 核查，允许再次提交</button>}
    </div>
    {receipt&&<p role="status"><a href={receipt} target="_blank" rel="noopener noreferrer">查看上次修改记录</a></p>}
    {error&&<p className={styles.errorText} role="alert">{error}</p>}
    {result?.state==='committed'&&<p role="status">设置已保存。</p>}
    {result?.state==='unchanged'&&<p role="status">设置没有变化。</p>}
    {awaitingMerge&&<p role="status">设置等待审核。请核查修改记录，避免重复提交。</p>}
    {result?.state==='pending_pr'&&<p role="status">
      等待管理员审核，合并后生效。
      {result.prUrl&&<a href={result.prUrl} target="_blank" rel="noopener noreferrer">
        查看修改记录</a>}</p>}
    {result?.state==='partial_failure'&&<p className={styles.errorText} role="alert">
      配置写入尚未完整完成，请先检查 GitHub：{result.error}
      {result.branchUrl&&<a href={result.branchUrl} target="_blank"
        rel="noopener noreferrer">查看维护分支</a>}</p>}
  </section>
}
