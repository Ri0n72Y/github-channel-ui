import test from 'node:test'
import assert from 'node:assert/strict'
import { parseTopicYaml, validTopicSlug, validTopicRepository, safeTopicCoverUrl,
  readmeFields, loadInstalledTopicBatch } from '../plugins/topic-page/src/domain.mjs'
import { layoutMasonry } from '../plugins/topic-page/src/masonry.mjs'

test('Topic declaration defaults to a closed whitelist and only an explicit false opens it',()=>{
  assert.deepEqual(parseTopicYaml('topic: Review-Day\n'),{topic:'review-day',whitelist:true})
  assert.deepEqual(parseTopicYaml('topic: Review-Day\nwhitelist: false\n'),{topic:'review-day',whitelist:false})
  assert.deepEqual(parseTopicYaml('topic: review\nfull-description: false'),{topic:'review',whitelist:true,fullDescription:false})
  assert.deepEqual(parseTopicYaml('topic: review\nfull-description: true'),{topic:'review',whitelist:true,fullDescription:true})
  assert.throws(()=>parseTopicYaml('topic: review\nfull-description: yes'))
  assert.throws(()=>parseTopicYaml('topic: review\nfull-description: false\nfull-description: true'))
  assert.throws(()=>parseTopicYaml('repository: Collective/Ledger\nfull-description: true','project'))
  assert.deepEqual(parseTopicYaml('repository: Collective/Ledger\n','project'),{repository:'collective/ledger'})
  for(const document of ['topic: review\nwhitelist: yes','topic: review\nwhitelist: false\nwhitelist: true',
    'topic: review\nrepository: collective/ledger','topic: review\nunexpected: x'])
    assert.throws(()=>parseTopicYaml(document))
  assert.throws(()=>parseTopicYaml('repository: collective/../ledger','project'))
  assert.equal(validTopicRepository('collective','ledger'),true)
  assert.equal(validTopicRepository('../escape','ledger'),false)
  for(const slug of ['a','review-day','x'.repeat(50)])assert.equal(validTopicSlug(slug),true)
  for(const slug of ['','-review','review-','review_day','review/day','x'.repeat(51)])
    assert.equal(validTopicSlug(slug),false)
})

test('Topic cover accepts ordinary absolute HTTP(S) image links without probing',()=>{
  const legacy='https://raw.githubusercontent.com/collective/ledger/'+'a'.repeat(40)+'/poster.webp'
  for(const cover of [legacy,'https://pub.mini-tools.uk/7-day/e97b5dd6-cd21-4452-8064-8ab91e38b438.jpg',
    'https://cdn.example.test/render?id=42&size=large#preview','http://cdn.example.test:8080/%E4%B8%AD.svg',
    'https://raw.githubusercontent.com/elsewhere/repo/main/poster.png']){
    assert.equal(safeTopicCoverUrl(cover),cover)
    assert.deepEqual(parseTopicYaml('topic: review\ncover: '+cover),{topic:'review',whitelist:true,cover})
  }
  for(const invalid of ['https://','https:///poster.png','https://user:pass@cdn.example.test/image','https://@cdn.example.test/image',
    'https://cdn.example.test:bad/image','https://cdn.example.test/a b','https://cdn.example.test/image\u0000',
    'https://cdn.example.test/image\n','javascript:alert(1)','data:image/png;base64,AA','file:///image','//cdn.example.test/image']){
    assert.equal(safeTopicCoverUrl(invalid),null,invalid)
    assert.throws(()=>parseTopicYaml('topic: review\ncover: '+JSON.stringify(invalid)))
  }
})

test('Topic README description retains its line breaks and excludes contact metadata',()=>{
  assert.deepEqual(readmeFields('preamble\n# Review day\nFirst line\nSecond line\nemail: team@example.org\ndatetime: 2026-09-18'),
    {title:'Review day',description:'First line\nSecond line',email:'team@example.org',datetime:'2026-09-18'})
  assert.deepEqual(readmeFields('No H1'),{title:'Topic Page',description:'',email:'',datetime:''})
})

const project=(id,name)=>({id,full_name:name,html_url:'https://github.com/'+name})
const metadata={repository:{full_name:'collective/ledger'},config:{whitelist:true},
  allowedRepositories:['members/a','members/b','members/c']}
const first=[project(1,'collective/ledger'),project(2,'members/a'),project(3,'outside/x')]
const second=[project(2,'MEMBERS/A'),project(4,'members/b'),project(5,'members/c')]

test('a sparse whitelist advances the actual cursor, excludes the source and duplicate IDs, and preserves the remaining page',async()=>{
  const calls=[]
  const pages=[
    {page:1,offset:0,perPage:100,items:first,hasNext:true,nextPage:1,nextOffset:25,windowExhausted:false},
    {page:1,offset:25,perPage:100,items:second,hasNext:true,nextPage:2,nextOffset:0,windowExhausted:false},
  ]
  const result=await loadInstalledTopicBatch(metadata,async(page,offset)=>{
    calls.push([page,offset])
    const response=pages[calls.length-1]
    if(!response)throw Error('Unexpected page')
    return response
  },new AbortController().signal,{page:1,offset:0},[4],2)
  assert.deepEqual(calls,[[1,0],[1,25]])
  assert.deepEqual(result.items.map(p=>p.id),[2,5])
  assert.deepEqual(result.cursor,{page:2,offset:0})
  assert.equal(result.ended,false)
  assert.equal(result.windowExhausted,false)
})

test('Masonry keeps stable appends stationary and rebalances measured height changes',()=>{
  const keys=['a','b','c','d','e']
  const heights=[100,180,90,70,60]
  const input={keys,heights,width:500,gap:10}
  const before=layoutMasonry(input)
  // At a measured 500px width the approved two-column layout has 245px cards.
  assert.deepEqual(before.positions,[
    {left:0,top:0,width:245},{left:255,top:0,width:245},
    {left:0,top:110,width:245},{left:255,top:190,width:245},{left:0,top:210,width:245},
  ])
  const appended=layoutMasonry({...input,keys:[...keys,'f'],heights:[...heights,40],previous:before})
  assert.deepEqual(appended.positions.slice(0,5),before.positions)
  assert.deepEqual(appended.positions[5],{left:255,top:270,width:245})
  const resized=layoutMasonry({...input,heights:[140,180,90,70,60],previous:before})
  assert.deepEqual(resized.positions,[
    {left:0,top:0,width:245},{left:255,top:0,width:245},
    {left:0,top:150,width:245},{left:255,top:190,width:245},{left:0,top:250,width:245},
  ])
})

test('Masonry gives late tall covers separate columns and stacks short cards, including shrink and stable append',()=>{
  const keys=['a','b','c','d','e','f'], width=1200
  const short=[100,100,100,100,80,80], tall=[100,100,100,100,320,320]
  const before=layoutMasonry({keys,heights:short,width})
  assert.deepEqual(before.assignments,[0,1,2,3,4,4])
  assert.equal(before.positions[5].top,93)
  const after=layoutMasonry({keys,heights:tall,width,previous:before})
  assert.deepEqual(after.assignments,[0,1,2,0,3,4])
  assert.equal(after.positions[3].top,113)
  assert.equal(after.positions[4].top,0)
  assert.equal(after.positions[5].top,0)
  assert.equal(after.height,320)
  const same=layoutMasonry({keys,heights:tall,width,previous:after})
  assert.deepEqual(same,after)
  const appended=layoutMasonry({keys:[...keys,'g'],heights:[...tall,70],width,previous:after})
  assert.deepEqual(appended.positions.slice(0,6),after.positions)
  assert.equal(appended.assignments[6],1)
  const failed=layoutMasonry({keys,heights:[100,100,100,100,80,320],width,previous:after})
  assert.deepEqual(failed.assignments,[0,1,2,3,0,4])
  assert.equal(failed.positions[4].top,113)
  assert.equal(failed.positions[5].top,0)
  assert.equal(failed.height,320)
  // The tall cards need not be image cards: only measured height matters.
  // Changing the column width/count forces a fresh partition; one-column
  // geometry always stays in source order.
  const narrower=layoutMasonry({keys,heights:tall,width:700,previous:after})
  assert.deepEqual(narrower.assignments,[0,0,0,1,1,2])
  assert.equal(narrower.height,433)
  const single=layoutMasonry({keys,heights:tall,width:320,previous:narrower})
  assert.deepEqual(single.positions.map(p=>p.top),[0,113,226,339,452,785])
  assert.equal(single.height,1105)
  // Noise within one measurement bucket has no effect; fractional card
  // heights and available width are conservative for collision/overflow.
  const fraction=layoutMasonry({keys,heights:tall.map(h=>h+0.1),width:1200.3})
  const noise=layoutMasonry({keys,heights:tall.map(h=>h+0.2),width:1200.4,previous:fraction})
  assert.deepEqual(noise,fraction)
  assert.equal(fraction.positions[3].top,113.5)
  assert.equal(fraction.height,320.5)
  assert.ok(fraction.positions.every(p=>p.left+p.width<=1200.3))
})

test('Masonry geometry contains every card and does not overlap across measured viewport widths',()=>{
  const keys=['a','b','c','d','e','f','g']
  const heights=[100,70,240,25,310,50,95]
  for(const width of [320,500,700,900,1200]){
    const result=layoutMasonry({keys,heights,width})
    assert.equal(result.positions.length,keys.length)
    for(const [i,box] of result.positions.entries()){
      assert.ok(box.width>0&&box.left>=0&&box.left+box.width<=width+1e-8)
      assert.ok(box.top>=0&&box.top+heights[i]<=result.height)
      for(const [j,other] of result.positions.slice(0,i).entries()){
        assert.ok(box.left+box.width<=other.left||other.left+other.width<=box.left||
          box.top+heights[i]<=other.top||other.top+heights[j]<=box.top)
      }
    }
  }
  assert.equal(layoutMasonry({keys:[],heights:[],width:320}).height,0)
  assert.throws(()=>layoutMasonry({keys,heights,width:0}),RangeError)
  assert.throws(()=>layoutMasonry({keys,heights:[],width:500}),RangeError)
})
