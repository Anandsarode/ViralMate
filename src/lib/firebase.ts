import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const firebaseProjectId = firebaseConfig.projectId;
export const firestoreDatabaseId = firebaseConfig.firestoreDatabaseId || '(default)';

export const db =
  firebaseConfig.firestoreDatabaseId && firebaseConfig.firestoreDatabaseId !== '(default)'
    ? getFirestore(app, firebaseConfig.firestoreDatabaseId)
    : getFirestore(app);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: Array<{
      providerId?: string | null;
      email?: string | null;
    }>;
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export interface FirestoreStatus {
  ready: boolean;
  missingDatabase: boolean;
  projectId: string;
  databaseId: string;
  message?: string;
}

export async function testFirestoreConnection(): Promise<FirestoreStatus> {
  try {
    const res = await fetch('/api/firebase/status');
    if (res.ok) {
      const status = (await res.json()) as FirestoreStatus;
      if (!status.ready) {
        return {
          ...status,
          projectId: status.projectId || firebaseProjectId,
          databaseId: status.databaseId || firestoreDatabaseId,
        };
      }
    }

    await getDocFromServer(doc(db, 'test', 'connection')).catch(() => {
      // Permission denied on test/connection is expected when security rules are active
    });

    return {
      ready: true,
      missingDatabase: false,
      projectId: firebaseProjectId,
      databaseId: firestoreDatabaseId,
    };
  } catch (error) {
    return {
      ready: false,
      missingDatabase: false,
      projectId: firebaseProjectId,
      databaseId: firestoreDatabaseId,
      message: error instanceof Error ? error.message : 'Unable to reach Firestore.',
    };
  }
}
