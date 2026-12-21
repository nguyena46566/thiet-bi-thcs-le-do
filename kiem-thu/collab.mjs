// Run with node kiem-thu/collab.mjs. Only synthetic accounts in a temporary file database.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {randomUUID} from 'node:crypto'
const root=path.resolve('backend')
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'school-check-'))
const load=name=>import(pathToFileURL(path.join(tmp,name+'.js')))
let server
try {
 for(const file of fs.readdirSync(root).filter(x=>x.endsWith('.js')||['catalog','package.json','node_modules'].includes(x)))
   fs.cpSync(path.join(root,file),path.join(tmp,file),{recursive:true})
 process.env={TEMP:os.tmpdir(),TMP:os.tmpdir(),TEST_ACCOUNTS:'1',NODE_ENV:'test',SystemRoot:process.env.SystemRoot}
 const req=createRequire(path.join(tmp,'package.json'))
 const express=req('express'), session=req('express-session')
 const {initUsers,registerUserRoutes,resolveGoogle}=await load('users')
 const {requireAuth,requireAdmin}=await load('auth')
 const {listLessons,suggestForLesson}=await load('equipment')
 const {SUBJECTS}=await load('chatTools')
 const all=listLessons()
 assert.equal(new Set(all.map(x=>x.id)).size,all.length)
 const teachingSubjects = SUBJECTS.filter(x => x.category !== 'shared')
 const grades = [6, 7, 8, 9]
 for(const s of teachingSubjects)for(const grade of grades){
   const rows=listLessons({subjectId:s.id,grade})
   assert(rows.length,s.id+grade)
   for(const l of rows){
     assert.equal(l.grade,grade)
     assert(l.aiTip && l.title)
     const result=await suggestForLesson({subjectId:s.id,grade,topic:l.title})
     assert.equal(result.lesson?.grade,grade,l.title)
     assert.equal(result.lesson?.id,l.id,l.title)
   }
 }
 console.log(all.length,'lessons matched across',teachingSubjects.length * grades.length,'subject/grade pairs')
 await initUsers()
 assert((await resolveGoogle({id:'sample',email:'new@example.invalid',name:'Sample'})).pending)
 const app=express()
 app.use(express.json(),session({secret:randomUUID(),resave:false,saveUninitialized:false}))
 registerUserRoutes(app,{requireAuth,requireAdmin,wrap:fn=>(r,s,n)=>Promise.resolve(fn(r,s,n)).catch(n)})
 await new Promise(ok=>{server=app.listen(0,'127.0.0.1',ok)})
 const post=async(route,body,status,cookie='')=>{
   const res=await fetch('http://127.0.0.1:'+server.address().port+'/api/'+route,{method:'POST',headers:{'Content-Type':'application/json',cookie},body:JSON.stringify(body)})
   assert.equal(res.status,status,route+' '+(res.status===status?'':await res.text()))
   return res.headers.get('set-cookie')?.split(';')[0]
 }
 const user={username:'sample',name:'Sample',password:randomUUID()}
 await post('auth/register',user,201)
 await post('auth/login',user,403)
 const {TEST_PASSWORD}=await load('users')
 const admin=await post('auth/login',{username:'quantri',password:TEST_PASSWORD},200)
 await post('users/pw-sample/approve',{roles:['teacher']},200,admin)
 assert(await post('auth/login',user,200))
 console.log('PASS Google pending, registration, pending login blocked, admin approval, teacher login')
}finally{
 server?.close()
 if(path.dirname(tmp)===path.resolve(os.tmpdir())&&path.basename(tmp).startsWith('school-check-'))fs.rmSync(tmp,{recursive:true,force:true})
}
