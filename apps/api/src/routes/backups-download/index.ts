import type { FastifyInstance } from 'fastify';
import type { RouteOptions } from '../../routes.ts';
import { destinationConfiguration, createBackup } from '@financial-life/data/node/backups';
import {verifyAction} from '../../access-http.ts';
export default async function (app: FastifyInstance, { db, access }: RouteOptions) {
  app.post('/api/backups/download', { config: { financialReadOnly: true } }, async request => {
    await verifyAction(access, request);
    return createBackup(db, destinationConfiguration(db, (request.body as any)?.configuration));
  });
}
