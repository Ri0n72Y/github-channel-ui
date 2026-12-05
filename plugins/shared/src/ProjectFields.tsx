import type {ReactNode} from 'react'
import styles from './ProjectFields.module.css'

/** Presentation only: callers own the input type, validation, draft and submission. */
export function ProjectTextField({id,label,children,className}:{id:string;label:string;children:ReactNode;className?:string}){
 return <label htmlFor={id} className={[styles.field,className].filter(Boolean).join(' ')}>{label}{children}</label>
}

export function ProjectDescriptionMeta({id,value,limit}:{id:string;value:string;limit:number}){
 return <div id={id} className={styles.meta}><span>用一句话介绍你的项目。</span><span>{Array.from(value).length}/{limit}</span></div>
}
