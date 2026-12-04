import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'

const root = resolve(import.meta.dirname, '..')
let server, trustedMemberResultUrl

before(async () => {
  server = await createServer({
    root, configFile: false, logLevel: 'silent',
    plugins: [react()], server: { middlewareMode: true },
  })
  const registration = await server.ssrLoadModule('/plugins/repo-home/src/MemberRegisterPage.tsx')
  trustedMemberResultUrl = registration.trustedMemberResultUrl
})
after(async () => { await server?.close() })

test('member registration exposes only exact GitHub PR and Commit destinations', () => {
  const sha = 'a'.repeat(40)
  const result = {status:'pending_pr',url:'https://github.com/sample/repo/pull/17',sha,requestedBy:'operator'}
  assert.equal(trustedMemberResultUrl(result,'sample','repo'),result.url)
  const committed = {status:'committed',url:'https://github.com/sample/repo/commit/'+sha,sha,requestedBy:'operator'}
  assert.equal(trustedMemberResultUrl(committed,'sample','repo'),committed.url)
  assert.equal(trustedMemberResultUrl({...result,sha:undefined},'sample','repo'),null)
  assert.equal(trustedMemberResultUrl({...committed,sha:'b'.repeat(40)},'sample','repo'),null)
  for(const url of [
    'https://github.com/other/repo/pull/17','https://github.com/sample/repo/issues/17',
    'https://github.com.evil.test/sample/repo/pull/17','http://github.com/sample/repo/pull/17',
    'https://github.com/sample/repo/pull/17?next=other','javascript:alert(1)',
  ]) assert.equal(trustedMemberResultUrl({...result,url},'sample','repo'),null,url)
  assert.equal(trustedMemberResultUrl({...committed,url:'https://github.com/sample/repo/commit/a'},'sample','repo'),null)
})
test('Repo title cover accepts configured HTTP(S) images and rejects invalid URLs',async()=>{
 const mod=await server.ssrLoadModule('/plugins/repo-home/src/RepoHomePage.tsx')
 for(const url of ['https://raw.githubusercontent.com/sample/repo/'+'a'.repeat(40)+'/banner.png',
   'https://cdn.example.test/render?size=large#preview','http://cdn.example.test:8080/image.svg','https://raw.githubusercontent.com/other/repo/main/image'])
   assert.equal(mod.safeRepoTitleCover(url,'sample','repo'),url)
 for(const url of ['javascript:alert(1)','data:image/png;base64,AA','file:///banner.png','//cdn.example.test/image',
   'https://user:pass@cdn.example.test/image','https://cdn.example.test:bad/image','https://cdn.example.test/image\n','https://'])
   assert.equal(mod.safeRepoTitleCover(url,'sample','repo'),null,url)
})

test('floor media shares a bounded syntax, trusted player destinations and original draft spans',async()=>{
 const {videoSource,mediaProblem,selectedMedia,insertFloorMedia}=await import('../plugins/shared/src/floor-media.mjs')
 const image='![图](https://cdn.example.test/image.png)',mp4='@[video](https://cdn.example.test/clip.MP4?signature=abc)',web='@[video](https://example.test/watch)'
 const yt='https://www.youtube.com/embed/dQw4w9WgXcQ?autoplay=0&playsinline=1'
 for(const value of ['https://youtu.be/dQw4w9WgXcQ?autoplay=1','https://youtube.com/watch?v=dQw4w9WgXcQ&origin=https://evil.test','https://m.youtube.com/shorts/dQw4w9WgXcQ','https://www.youtube.com/embed/dQw4w9WgXcQ'])
   assert.equal(videoSource(value).src,yt)
 assert.equal(videoSource('https://www.bilibili.com/video/BV1xx411c7mD?p=2&autoplay=1').src,'https://player.bilibili.com/player.html?bvid=BV1xx411c7mD&p=2&autoplay=0')
 assert.equal(videoSource('https://bilibili.com/video/av123').src,'https://player.bilibili.com/player.html?aid=123&p=1&autoplay=0')
 for(const url of ['http://cdn.example.test/a.mp4','https://user:pw@cdn.example.test/a.mp4','https://cdn.example.test:444/a.mp4','https:///cdn.example.test/a.mp4','javascript:alert(1)'])
   assert.equal(videoSource(url),null,url)
 for(const url of ['https://youtube.com.evil.test/watch?v=dQw4w9WgXcQ','https://youtube.com/watch?v=dQw4w9WgXcQ&v=dQw4w9WgXcQ','https://youtu.be/dQw4w9WgXcQ/extra','https://youtube.com/watch?v=%64Qw4w9WgXcQ','https://player.bilibili.com/player.html?aid=123&bvid=BV1xx411c7mD','https://bilibili.com/video/av123?p=1&p=2','https://cdn.example.test/live.m3u8','https://github.com/user-attachments/assets/uuid'])
   assert.equal(videoSource(url)?.kind,'link',url)
 assert.equal(videoSource('https://cdn.example.test/clip.MP4?signature=abc').src,'https://cdn.example.test/clip.MP4?signature=abc')
 const code='\x60'+image+'\x60 \x60\x60'+mp4+'\x60\x60\n\n> \x60\x60\x60\n> '+image+'\n> \x60\x60\x60\n\n\\'+image
 assert.equal(mediaProblem(code+'\n\n'+mp4,'venture-update'),'')
 assert.equal(mediaProblem(image+'\n\n'+image,'issue-floor'),'')
 assert.equal(mediaProblem(image+'\n\n'+image,'venture-update'),'')
  const nine=Array.from({length:9},(_,i)=>'![图'+i+'](https://cdn.example.test/'+i+'.png)').join('\r\n\r\n')
  const ten=nine+'\n'+image
  assert.equal(mediaProblem(nine,'venture-update'),'');assert.match(mediaProblem(ten,'venture-update'),/9 张/)
  assert.equal(selectedMedia(ten,'venture-update').selected.length,9);assert.equal(selectedMedia(ten,'venture-update').omitted,true)
  assert.equal(selectedMedia(ten,'issue-floor').selected.length,10);assert.equal(insertFloorMedia(nine,'image','https://cdn.example.test/tenth.png','venture-update').body,undefined)
 for(const body of [image+'\n\n> '+mp4,mp4+'\n- '+mp4,web,'@[video](http://cdn.example.test/a.mp4)','![x](https://cdn.example.test/x.png "title")','![x][ref]\n\n[ref]: https://cdn.example.test/x.png','![ref]\n\n[ref]: https://cdn.example.test/x.png','<img src="https://cdn.example.test/x.png">','<video src="https://cdn.example.test/a.mp4">','![x](data:image/png;base64,AA)','- \x60\x60\x60\n'+image+'\n\n'+mp4])
   assert.notEqual(mediaProblem(body,'issue-floor'),'',body)
 // The original offsets must survive CR, CRLF and LF, including block boundaries.
 for(const nl of ['\r','\r\n','\n']){
   for(const gap of [nl,'==='+nl,'---'+nl,'* * *'+nl,'_ _ _'+nl]){
     const body='a \x60open'+nl+gap+image+nl+'close\x60'+nl+nl+mp4
     assert.match(mediaProblem(body,'venture-update'),/图片与视频不能同时提交/,JSON.stringify(body))
     assert.match(mediaProblem(body,'issue-floor'),/图片与视频不能同时提交/)
     const selected=selectedMedia(body,'issue-floor')
     assert.equal(selected.selected.length,1);assert.equal(selected.selected[0].kind,'video');assert.equal(selected.omitted,true)
     assert.equal(body.slice(selected.selected[0].start,selected.selected[0].end),mp4)
   }
   for(const prefix of ['# a ','  ## a ','> # a ','- a ','1. a ','> a ']){
     const body=prefix+'\x60open'+nl+image+nl+'close\x60'+nl+nl+mp4
     assert.match(mediaProblem(body,'issue-floor'),/图片与视频不能同时提交/,JSON.stringify(body))
     assert.match(mediaProblem(body,'venture-update'),/图片与视频不能同时提交/)
     const selected=selectedMedia(body,'issue-floor')
     assert.equal(selected.omitted,true);assert.equal(selected.selected[0].kind,'video')
     assert.equal(body.slice(selected.selected[0].start,selected.selected[0].end),mp4)
     assert.equal(mediaProblem(prefix+'\x60'+image+'\x60'+nl+nl+mp4,'issue-floor'),'')
   }
   const inline='a \x60open'+nl+image+nl+'close\x60'+nl+nl+mp4
   assert.equal(mediaProblem(inline,'venture-update'),'')
   assert.equal(selectedMedia(inline,'issue-floor').omitted,false)
 }
 const upload='https://mini-tools.uk/upload?lang=zh-CN'
 for(const url of [upload,'https://mini-tools.uk/upload','https://mini-tools.uk/upload/?lang=en#copy','https://www.mini-tools.uk/%75pload?x=1']){
   const body='![bad]('+url+')'
   assert.match(mediaProblem(body,'venture-update'),/图片直链/)
   assert.match(mediaProblem(body,'issue-floor'),/图片直链/)
   assert.equal(selectedMedia(body,'issue-floor').selected.length,0)
   const rejected=insertFloorMedia('original','image',url,'venture-update')
   assert.match(rejected.error,/图片直链/);assert.equal(rejected.body,undefined)
 }
 assert.equal(mediaProblem('[上传页面]('+upload+')','venture-update'),'')
 assert.equal(mediaProblem('![direct](https://mini-tools.uk/files/image)','venture-update'),'')
 assert.equal(mediaProblem('![direct](https://another.example/upload?image=123)','venture-update'),'')
 for(const nl of ['\r','\r\n','\n']){
   const unclosed='keep'+nl+image+nl+nl+'\x60\x60\x60js'+nl+'code'
   assert.deepEqual(insertFloorMedia(unclosed,'video','https://cdn.example.test/v.mp4','venture-update'),{confirm:true})
   const refused=insertFloorMedia(unclosed,'video','https://cdn.example.test/v.mp4','venture-update',true)
   assert.match(refused.error,/有效标记/);assert.equal(refused.body,undefined)
   const noImage='\x60\x60\x60'+nl+'code'
   assert.equal(insertFloorMedia(noImage,'image','https://cdn.example.test/x.png','issue-floor').body,undefined)
   const closed=unclosed+nl+'\x60\x60\x60'
   const replaced=insertFloorMedia(closed,'video','https://cdn.example.test/v.mp4','venture-update',true)
   assert.ok(replaced.body);assert.ok(!replaced.body.includes(image));assert.equal(selectedMedia(replaced.body,'venture-update').selected[0].kind,'video')
 }
 const historical=selectedMedia('before\n\n'+image+'\n\n'+web+'\n\n'+mp4+'\n\n'+mp4+'\n\nafter','issue-floor')
 assert.equal(historical.selected.length,1);assert.equal(historical.selected[0].source.kind,'direct');assert.equal(historical.omitted,true)
 assert.match(historical.text,/before[\s\S]*after/);assert.doesNotMatch(historical.text,/cdn\.example/)
 assert.equal(selectedMedia(web+'\n'+image,'issue-floor').selected[0].source.kind,'link')
 assert.equal(selectedMedia('@[video](http://example.test/a.mp4)\n'+image,'issue-floor').selected[0].kind,'image')
 const draft='keep\r\n'+image+'\r\n\x60'+image+'\x60\r\n[link](https://example.test)'
 assert.deepEqual(insertFloorMedia(draft,'video','https://cdn.example.test/a.mp4','venture-update'),{confirm:true})
 const replaced=insertFloorMedia(draft,'video','https://cdn.example.test/a.mp4','venture-update',true)
 assert.equal(replaced.body,'keep\r\n\r\n\x60'+image+'\x60\r\n[link](https://example.test)\n\n@[video](https://cdn.example.test/a.mp4)')
 assert.ok(insertFloorMedia(mp4,'image','https://cdn.example.test/image.png','venture-update').error)
 assert.equal(insertFloorMedia('text','image','https://cdn.example.test/image.png','venture-update').body,'text\n\n![图片](https://cdn.example.test/image.png)')
})
