export const projectHead='a'.repeat(40),projectFileSha='b'.repeat(40)
export function ventureFile(text='version: 1\nupdates: 12\nteam: []\n',sha=projectFileSha){
 return {type:'file',path:'venture.config.yaml',encoding:'base64',size:Buffer.byteLength(text),sha,content:Buffer.from(text).toString('base64')}
}
export function operationsIssue(owner,repo,fields={}){
 return {id:121,number:12,state:'open',locked:true,labels:[],comments:0,updated_at:'2026-11-30T00:00:00Z',repository_url:'https://api.github.com/repos/'+owner+'/'+repo,html_url:'https://github.com/'+owner+'/'+repo+'/issues/12',...fields}
}
