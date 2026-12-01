import test from 'node:test'
import assert from 'node:assert/strict'
import {parseVentureConfig,serializeVentureConfig,previewVentureImport,appendVentureMember,safeVentureCover} from '../plugins/repo-home/src/venture-domain.mjs'

const parse=text=>parseVentureConfig(text,'sample','repo')
const base='version: 1\nupdates: 12\nteam: []\n'
test('Venture v1 distinguishes missing, invalid and ready; channel missing is unmanaged, empty is explicit',()=>{
 assert.equal(parse(null).state,'config_missing')
 assert.equal(parse('').state,'invalid_config')
 assert.deepEqual(parse(base).namespaces,{})
 assert.deepEqual(parse(base+'namespaces:\n  channel: []\n').namespaces,{channel:[]})
 assert.deepEqual(parse(base+'namespaces:\n  channel: [Wishlist, channel:ideas]\n').namespaces,{channel:['channel:wishlist','channel:ideas']})
 for(const text of [base+'version: 1\n',base+'extra: true\n',base+'namespaces: {status: [todo]}\n',
  base+'namespaces: {channel: [A, a]}\n',base+'namespaces: {channel: null}\n',
  base.replace('updates: 12','updates: 0'),base.replace('updates: 12','updates: "12"'),
  base.replace('team: []','team: &a []'),base.replace('team: []','team: !!seq []'),
  base+'__proto__: {}\n',base+'---\n'+base,base.replace('team: []','team: [{id: x, name: Alice, admin: true}]'),
  base.replace('team: []','team: [{id: x, name: Alice}, {id: x, name: Bob}]'),
  base+'description: "'+'a'.repeat(351)+'"\n',base+'namespaces: {channel: ['+'a'.repeat(93)+']}\n',
  '%YAML 1.1\n---\n'+base,base+'description: '+ 'a'.repeat(66000)])assert.equal(parse(text).state,'invalid_config',text.slice(0,90))
})
test('Venture same-repository immutable image and member append preserve all approved fields',()=>{
 const cover='https://raw.githubusercontent.com/sample/repo/'+'a'.repeat(40)+'/cover.png'
 assert.equal(safeVentureCover(cover,'sample','repo'),cover)
 for(const bad of [cover.replace('/repo/','/other/'),cover.replace('.png','.svg'),cover+'?x=1',cover.replace('/cover.png','/../cover.png')])
  assert.equal(safeVentureCover(bad,'sample','repo'),null)
 const config={version:1,updates:9,description:'中文说明',cover,team:[{id:'a',name:'Alice',githubUsername:'alice'}],namespaces:{channel:['ideas']}}
 const yaml=serializeVentureConfig(config,'sample','repo')
 assert.deepEqual(parse(yaml).config,config)
 const appended=appendVentureMember(yaml,{name:'Bob'},'b','sample','repo')
 assert.deepEqual(parse(appended).config,{...config,team:[...config.team,{id:'b',name:'Bob'}]})
 assert.throws(()=>appendVentureMember(yaml,{name:'Bob',githubUsername:'ALICE'},'b','sample','repo'))
 assert.throws(()=>appendVentureMember(null,{name:'Bob'},'b','sample','repo'))
})
test('Venture explicit legacy import preserves members and channel only, never status or implicit empty',()=>{
 const members=[{id:'stable',name:'Alice',role:'Ops',links:[{label:'site',url:'https://example.com'}]}]
 const team=JSON.stringify({version:1,members})
 assert.deepEqual(previewVentureImport(team,'namespaces:\n  status: [todo]\n  channel: [ideas]\n'),{team:members,namespaces:{channel:['ideas']}})
 assert.deepEqual(previewVentureImport(null,'namespaces:\n  status: [todo]\n'),{team:[]})
 assert.deepEqual(previewVentureImport(null,'namespaces:\n  channel: []\n'),{team:[],namespaces:{channel:[]}})
 assert.throws(()=>previewVentureImport('bad',null))
 assert.throws(()=>previewVentureImport(null,'bad'))
})
