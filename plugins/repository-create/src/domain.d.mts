export const DESCRIPTION_LIMIT:350
export type CreationActor={id:number;login:string}
export type CreationReceipt={id:number;name:string;owner:{id:number;login:string;type:'User'};full_name:string;html_url:string;private:false;visibility:'public';has_issues:true;default_branch:string;path:string}
export function validCreationName(value:unknown):value is string
export function creationPath(owner:unknown,name:unknown):string|null
export function validDescription(value:unknown):value is string
export function validCreationActor(value:unknown):value is CreationActor
export function validCreationBranch(value:unknown):value is string
export function parseCreationReceipt(value:unknown,actor:CreationActor,name:string):CreationReceipt|null
