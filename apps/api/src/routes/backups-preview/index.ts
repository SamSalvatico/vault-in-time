import type { FastifyInstance } from 'fastify';
import type { RouteOptions } from '../../routes.ts';
import { destinationConfiguration, createBackup, previewRestore, restoreBackup, backupStatus } from '@financial-life/data/node/backups';
import { DomainError } from '@financial-life/domain/contracts';
export default async function(app:FastifyInstance,{db}:RouteOptions){
 app.post('/api/backups/preview',{bodyLimit:64*1024*1024},async r=>{const b=r.body as any;return previewRestore(db,b?.backup,destinationConfiguration(db,b?.configuration));});
}
