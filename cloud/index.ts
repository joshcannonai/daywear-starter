import process from 'node:process';
import { serve } from 'bun';
import { googleDependencies } from './google.js';
import { createCloudHandler } from './handler.js';
import { createOAuthService, type OAuthClient } from './oauth.js';
import { createRemoteRoutes } from './remote-routes.js';

if ((process.env.K_SERVICE || process.env.NODE_ENV === 'production') && (process.env.FIREBASE_AUTH_EMULATOR_HOST || process.env.FIRESTORE_EMULATOR_HOST || process.env.STORAGE_EMULATOR_HOST)) throw new Error('Cloud production cannot use emulator endpoints.');

const publicOrigin = process.env.DAYWEAR_PUBLIC_ORIGIN;
if (process.env.K_SERVICE && !publicOrigin) throw new Error('Cloud Run requires its public HTTPS API origin.');

const projectID = process.env.GOOGLE_CLOUD_PROJECT;
const bucket = process.env.DAYWEAR_MEDIA_BUCKET;
const signingSecret = process.env.DAYWEAR_MEDIA_SIGNING_SECRET;
const googleClientID = process.env.DAYWEAR_GOOGLE_CLIENT_ID;
const origins = process.env.DAYWEAR_ALLOWED_ORIGINS?.split(',').map(value => value.trim()).filter(Boolean);
if (!projectID || !bucket || !signingSecret || !origins?.length || !googleClientID || !/^\d+-[a-z0-9]+\.apps\.googleusercontent\.com$/.test(googleClientID)) throw new Error('Cloud project, private bucket, media signing secret, Google OAuth client ID and exact allowed origins are required.');
const dependencies = googleDependencies({ projectID, bucket, ownerEmail: process.env.DAYWEAR_OWNER_EMAIL, googleClientID, handoffSecret: signingSecret });
let remote: ReturnType<typeof createRemoteRoutes> | undefined;
if (process.env.DAYWEAR_ENABLE_REMOTE_MCP === 'true') {
  if (!publicOrigin || !process.env.DAYWEAR_MCP_CONSENT_ORIGIN || !process.env.DAYWEAR_OWNER_EMAIL || !process.env.DAYWEAR_MCP_CLIENTS_JSON) throw new Error('Remote MCP needs an issuer, consent origin, owner and exact registered clients.');
  const clients = JSON.parse(process.env.DAYWEAR_MCP_CLIENTS_JSON) as OAuthClient[];
  const oauth = createOAuthService({ issuer: publicOrigin, consentOrigin: process.env.DAYWEAR_MCP_CONSENT_ORIGIN, ownerEmail: process.env.DAYWEAR_OWNER_EMAIL, clients }, { store: dependencies.oauthStore, verifyToken: dependencies.verifyToken, verifyPrincipal: dependencies.verifyPrincipal, entitled: dependencies.store.entitled });
  remote = createRemoteRoutes({ oauth, store: dependencies.store, signingSecret, enablePlatformTools: true });
}
serve({ port: Number(process.env.PORT ?? 8080), maxRequestBodySize: 33 * 1024 * 1024, fetch: createCloudHandler({ ...dependencies, signingSecret, origins, publicOrigin, remote }) });
