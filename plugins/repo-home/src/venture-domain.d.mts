import type {Member,TeamState} from './domain.mjs'
export const VENTURE_FILE:'venture.config.yaml'
export const VENTURE_LIMIT:number
export type VentureConfig={version:1;description?:string;cover?:string;updates:number;team:Member[];namespaces?:{channel?:string[]}}
export type VentureConfigParsed={state:'ready';config:VentureConfig;team:TeamState;namespaces:{channel?:string[]}}|{state:'config_missing'}|{state:'invalid_config';error:string}
export function safeVentureCover(value:unknown,owner:string,repo:string):string|null
export function validateVentureConfig(data:unknown,owner:string,repo:string):Extract<VentureConfigParsed,{state:'ready'}>
export function parseVentureConfig(text:string|null,owner:string,repo:string):VentureConfigParsed
export function serializeVentureConfig(data:VentureConfig,owner:string,repo:string):string
export function previewVentureImport(teamText:string|null,legacyConfigText:string|null):Pick<VentureConfig,'team'|'namespaces'>
export function appendVentureMember(text:string|null,input:Omit<Member,'id'>,id:string,owner:string,repo:string):string
