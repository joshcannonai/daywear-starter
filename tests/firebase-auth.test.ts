import { expect, test } from 'bun:test';
import { readFirebaseConfig } from '../src/lib/firebase-auth';

test('cloud account config requires an explicit complete backend and secure exact origins',()=>{
 const config={VITE_FIREBASE_API_KEY:'public-key',VITE_FIREBASE_PROJECT_ID:'demo-firebase-project',VITE_FIREBASE_AUTH_DOMAIN:'demo-firebase-project.firebaseapp.com',VITE_DAYWEAR_CLOUD_API:'https://daywear.example'};
 expect(readFirebaseConfig(config)?.cloudApi).toBe('https://daywear.example');
 for(const value of ['http://daywear.example','https://user:password@daywear.example','https://daywear.example/?token=x','https://daywear.example/#x','https://daywear.example/path'])expect(readFirebaseConfig({...config,VITE_DAYWEAR_CLOUD_API:value})).toBeNull();
 expect(readFirebaseConfig({...config,VITE_FIREBASE_API_KEY:''})).toBeNull();
 expect(readFirebaseConfig({...config,VITE_FIREBASE_AUTH_DOMAIN:'example.com/path'})).toBeNull();
 expect(readFirebaseConfig({...config,VITE_DAYWEAR_CLOUD_API:'http://127.0.0.1:8187'})).toBeNull();
 expect(readFirebaseConfig({...config,DEV:true,VITE_DAYWEAR_CLOUD_API:'http://127.0.0.1:8187'})?.cloudApi).toBe('http://127.0.0.1:8187');
});
