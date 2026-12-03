import test from 'node:test'
import assert from 'node:assert/strict'
import {parseVentureConfig,parseVentureDocument,serializeVentureProfile,serializeVentureConfig,previewVentureImport,appendVentureMember,safeVentureCover,ventureImages,readVentureImageDraft,updateVentureImageDraft} from '../plugins/repo-home/src/venture-domain.mjs'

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
test('Venture HTTP(S) images and member append preserve all approved fields',()=>{
 const cover='https://raw.githubusercontent.com/sample/repo/'+'a'.repeat(40)+'/cover.png'
 assert.equal(safeVentureCover(cover,'sample','repo'),cover)
 for(const url of [cover.replace('/repo/','/other/'),cover.replace('.png','.svg'),'http://cdn.example.test/render?size=large#preview','https://cdn.example.test/%E4%B8%AD'])
  assert.equal(safeVentureCover(url,'sample','repo'),url)
 for(const bad of ['javascript:alert(1)','data:image/png;base64,AA','https://user:pass@cdn.example.test/image','https://cdn.example.test:bad/image'])
  assert.equal(safeVentureCover(bad,'sample','repo'),null)
 const config={version:1,updates:9,'display-name':'联合项目',description:'中文说明',cover,team:[{id:'a',name:'Alice',githubUsername:'alice'}],namespaces:{channel:['ideas']}}
 const yaml=serializeVentureConfig(config,'sample','repo')
 assert.deepEqual(parse(yaml).config,config)
 assert.deepEqual(ventureImages(parse(yaml).config),{banner:cover,cover:undefined})
 const portrait='https://cdn.example.test/portrait?id=42&width=320#preview'
 const migrated=updateVentureImageDraft(yaml,'sample','repo')
 assert.deepEqual(parse(migrated).config,{version:2,updates:9,'display-name':'联合项目',description:'中文说明',banner:cover,team:config.team,namespaces:config.namespaces})
 const withCover=updateVentureImageDraft(migrated,'sample','repo','cover',portrait)
 assert.deepEqual(ventureImages(parse(withCover).config),{banner:cover,cover:portrait})
 assert.deepEqual(parse(appendVentureMember(withCover,{name:'Bob'},'b','sample','repo')).config,{...parse(withCover).config,team:[...config.team,{id:'b',name:'Bob'}]})
 const cleared=updateVentureImageDraft(withCover,'sample','repo','banner','')
 assert.deepEqual(ventureImages(parse(cleared).config),{banner:undefined,cover:portrait})
 const invalid=updateVentureImageDraft(withCover,'sample','repo','cover','javascript:alert(1)')
 assert.equal(parse(invalid).state,'invalid_config')
 assert.equal(readVentureImageDraft(invalid,'sample','repo').cover,'javascript:alert(1)')
 assert.equal(parse(updateVentureImageDraft(invalid,'sample','repo','cover','')).state,'ready')
 assert.equal(readVentureImageDraft(yaml+'unknown: true\n','sample','repo'),null)
 assert.throws(()=>updateVentureImageDraft(yaml+'unknown: true\n','sample','repo','cover',portrait))
 assert.equal(parse(base+'banner: '+cover+'\n').state,'invalid_config')
 for(const name of ['', '   ', 'x'.repeat(101), 42, 'a\nb'])assert.equal(parse(base+'display-name: '+JSON.stringify(name)+'\n').state,'invalid_config')
 assert.equal(parse(base.replace('version: 1','version: 2')).state,'ready')
 for(const field of ['banner','cover'])assert.equal(parse(base.replace('version: 1','version: 2')+field+': javascript:alert(1)\n').state,'invalid_config')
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

test('profile discriminator validates only the approved fields and cannot become interaction ready',()=>{
 const profile={version:2,kind:'profile','display-name':'项目资料',description:'',banner:'https://example.test/banner.jpg',cover:'https://example.test/cover.webp'}
 const doc=text=>parseVentureDocument(text,'sample','repo')
 const yaml=serializeVentureProfile(profile,'sample','repo')
 assert.deepEqual(doc(yaml),{state:'profile_only',config:profile})
 assert.equal(parse(yaml).state,'invalid_config')
 assert.throws(()=>serializeVentureConfig(profile,'sample','repo'))
 assert.throws(()=>appendVentureMember(yaml,{name:'Bob'},'b','sample','repo'))
 assert.equal(doc(base).state,'ready')
 assert.equal(doc(null).state,'config_missing')
 for(const text of [yaml+'team: []\n',yaml+'updates: 12\n',yaml+'namespaces: {}\n',yaml+'extra: true\n',
  yaml+'kind: profile\n',yaml.replace('version: 2','version: 1'),yaml.replace('kind: profile','kind: unknown'),
  'version: 2\nkind: profile\n',yaml.replace('项目资料','" "'),yaml.replace('https://example.test/banner.jpg','javascript:alert(1)'),
  yaml+'---\n'+yaml,'version: 2\nkind: profile\ndisplay-name: &name X\n',yaml.replace('description: ""','description: '+ 'a'.repeat(66000))])
  assert.equal(doc(text).state,'invalid_config',text.slice(0,100))
})
