import type {Member,TeamState} from './domain.mjs'
export const VENTURE_FILE:'venture.config.yaml'
export const VENTURE_LIMIT:number
type VentureFields={'display-name'?:string;description?:string;updates:number;team:Member[];namespaces?:{channel?:string[]}}
export type VentureConfig=VentureFields&({version:1;cover?:string;banner?:never}|{version:2;banner?:string;cover?:string})
export type VentureProfile={version:2;kind:'profile';'display-name':string;description?:string;banner?:string;cover?:string}
export type VentureProfileFields=Omit<VentureProfile,'version'|'kind'>
export function prepareVentureProfilePatch(text:string|null,fields:VentureProfileFields,owner:string,repo:string):{text:string;document:VentureConfigParsed|VentureProfileParsed;unchanged?:boolean}
export type VentureProfileParsed={state:'profile_only';config:VentureProfile}
export function validateVentureProfile(data:unknown,owner:string,repo:string):VentureProfileParsed
export function parseVentureDocument(text:string|null,owner:string,repo:string):VentureConfigParsed|VentureProfileParsed
export function serializeVentureProfile(data:VentureProfile,owner:string,repo:string):string
export function ventureImages(config:VentureConfig|VentureProfile):{banner?:string;cover?:string}
export function readVentureImageDraft(text:string,owner:string,repo:string):{version:1|2;banner?:string;cover?:string}|null
export function updateVentureImageDraft(text:string,owner:string,repo:string,field?:'banner'|'cover',value?:string):string
export type VentureConfigParsed={state:'ready';config:VentureConfig;team:TeamState;namespaces:{channel?:string[]}}|{state:'config_missing'}|{state:'invalid_config';error:string}
export function safeVentureCover(value:unknown,owner:string,repo:string):string|null
export function validVentureDisplayName(value:unknown):value is string
export function validVentureDescriptionChange(value:unknown,previous?:string):boolean
export function validateVentureConfig(data:unknown,owner:string,repo:string):Extract<VentureConfigParsed,{state:'ready'}>
export function parseVentureConfig(text:string|null,owner:string,repo:string):VentureConfigParsed
export function serializeVentureConfig(data:VentureConfig,owner:string,repo:string):string
export function previewVentureImport(teamText:string|null,legacyConfigText:string|null):Pick<VentureConfig,'team'|'namespaces'>
export function appendVentureMember(text:string|null,input:Omit<Member,'id'>,id:string,owner:string,repo:string):string
