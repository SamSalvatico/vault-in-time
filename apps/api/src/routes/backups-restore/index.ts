import type { FastifyInstance } from 'fastify';
import type { RouteOptions } from '../../routes.ts';
import { destinationConfiguration, createBackup, previewRestore, restoreBackup, backupStatus } from '@financial-life/data/node/backups';
import {verifyAction} from '../../access-http.ts';
import { DomainError } from '@financial-life/domain/contracts';
export default async function(app:FastifyInstance,{db,access}:RouteOptions){
 app.post('/api/backups/restore',{bodyLimit:64*1024*1024},async r=>{const b=r.body as any;if(b?.confirm!==true)throw new DomainError('Confirm complete dataset replacement before restoring',422);await verifyAction(access,r);return restoreBackup(db,b.backup,destinationConfiguration(db,b.configuration),b.token,b.operationId);});
}
