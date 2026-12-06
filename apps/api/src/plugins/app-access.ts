import cookie from '@fastify/cookie';
import type {FastifyInstance} from 'fastify';
import type {AppAccess} from '../access.ts';
import {accessError} from '../access.ts';
import {authorizeSession,proofHeader,requestOrigin} from '../access-http.ts';
import {appLanguagePath} from '../app-language-preference.ts';
export default async function appAccess(app:FastifyInstance,{access,allowedHosts,developmentOrigins}:{access:AppAccess;allowedHosts:string[];developmentOrigins:string[]}) {
 await app.register(cookie);
 const accessRoutes=new Set(['GET /api/health','GET /api/access/status','POST /api/access/setup','POST /api/access/unlock','POST /api/access/lock',`GET ${appLanguagePath}`,`PUT ${appLanguagePath}`]);
 app.addHook('onRequest',async(request,reply)=>{
   const proof=request.headers[proofHeader],fetchSite=request.headers['sec-fetch-site'];
   const path=request.url.split('?')[0];
   if(proof!==undefined && (!path.startsWith('/api/') || (fetchSite && fetchSite!=='same-origin')))
     throw accessError('Use the local application origin',403,'local_only');
   if(!path.startsWith('/api/') && request.routeOptions.url==='/*' && ['GET','HEAD'].includes(request.method))return;
   reply.header('Cache-Control','no-store');
   const host=request.headers.host||'',origin=request.headers.origin;
   const localOrigin=requestOrigin(request);
   const publicMutation=(request.method==='POST' && ['/api/access/setup','/api/access/unlock'].includes(path)) ||
     (request.method==='PUT' && path===appLanguagePath);
   if((!allowedHosts.includes(host) && !developmentOrigins.includes(localOrigin)) || fetchSite==='cross-site' ||
      (origin && origin!==localOrigin) || (publicMutation && !origin))
     throw accessError('Use the local application origin',403,'local_only');
   if(accessRoutes.has(`${request.method} ${path}`))return;
   authorizeSession(access,request);
 });
}
