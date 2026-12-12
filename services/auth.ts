import {
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signInWithPopup,
  GoogleAuthProvider,
  signOut as fbSignOut,
  onAuthStateChanged,
  updateProfile,
  User,
} from 'firebase/auth';
import { doc, getDoc, setDoc, serverTimestamp } from 'firebase/firestore';
import { AuthUser, UserRole } from '../types';
import { getFirebaseServices, isFirebaseConfigured } from './firebase';

const LOCAL_USER_KEY = 'buildsense_local_session';

async function loadOrCreateUserProfile(fbUser: User, preferredRole: UserRole = 'Civil Engineer'): Promise<AuthUser> {
  const services = getFirebaseServices();
  if (!services) {
    return {
      uid: fbUser.uid,
      email: fbUser.email || '',
      displayName: fbUser.displayName || 'Engineer',
      role: preferredRole,
      orgId: `org_${fbUser.uid}`,
      authMode: 'firebase',
    };
  }

  const userRef = doc(services.db, 'users', fbUser.uid);
  const snap = await getDoc(userRef);
  if (snap.exists()) {
    const data = snap.data();
    return {
      uid: fbUser.uid,
      email: fbUser.email || data.email || '',
      displayName: fbUser.displayName || data.displayName || 'Engineer',
      role: (data.role as UserRole) || preferredRole,
      orgId: data.orgId || `org_${fbUser.uid}`,
      authMode: 'firebase',
    };
  }

  const orgId = `org_${fbUser.uid}`;
  const profile: AuthUser = {
    uid: fbUser.uid,
    email: fbUser.email || '',
    displayName: fbUser.displayName || (fbUser.email ? fbUser.email.split('@')[0] : 'Engineer'),
    role: preferredRole,
    orgId,
    authMode: 'firebase',
  };

  await setDoc(userRef, {
    ...profile,
    createdAt: serverTimestamp(),
  });

  await setDoc(
    doc(services.db, 'orgs', orgId),
    {
      name: `${profile.displayName}'s Workspace`,
      ownerUid: fbUser.uid,
      members: { [fbUser.uid]: preferredRole },
      createdAt: serverTimestamp(),
    },
    { merge: true },
  );

  return profile;
}

export function subscribeAuth(callback: (user: AuthUser | null) => void): () => void {
  const services = getFirebaseServices();
  if (!services || !isFirebaseConfigured()) {
    try {
      const raw = localStorage.getItem(LOCAL_USER_KEY);
      if (raw) {
        callback(JSON.parse(raw) as AuthUser);
      } else {
        callback(null);
      }
    } catch {
      callback(null);
    }
    return () => {};
  }

  return onAuthStateChanged(services.auth, async (fbUser) => {
    if (!fbUser) {
      callback(null);
      return;
    }
    try {
      const profile = await loadOrCreateUserProfile(fbUser);
      callback(profile);
    } catch {
      callback({
        uid: fbUser.uid,
        email: fbUser.email || '',
        displayName: fbUser.displayName || 'Engineer',
        role: 'Civil Engineer',
        orgId: `org_${fbUser.uid}`,
        authMode: 'firebase',
      });
    }
  });
}

export async function signInEmail(email: string, password: string): Promise<AuthUser> {
  const services = getFirebaseServices();
  if (!services) {
    throw new Error('Firebase is not configured. Use Local Workspace or add VITE_FIREBASE_* keys to .env.local.');
  }
  const cred = await signInWithEmailAndPassword(services.auth, email, password);
  return loadOrCreateUserProfile(cred.user);
}

export async function registerEmail(
  email: string,
  password: string,
  displayName: string,
  role: UserRole,
): Promise<AuthUser> {
  const services = getFirebaseServices();
  if (!services) {
    throw new Error('Firebase is not configured.');
  }
  const cred = await createUserWithEmailAndPassword(services.auth, email, password);
  if (displayName.trim()) {
    await updateProfile(cred.user, { displayName: displayName.trim() });
  }
  return loadOrCreateUserProfile(cred.user, role);
}

export async function signInGoogle(role: UserRole = 'Civil Engineer'): Promise<AuthUser> {
  const services = getFirebaseServices();
  if (!services) {
    throw new Error('Firebase is not configured.');
  }
  const provider = new GoogleAuthProvider();
  const cred = await signInWithPopup(services.auth, provider);
  return loadOrCreateUserProfile(cred.user, role);
}

export function enterLocalWorkspace(displayName: string, role: UserRole): AuthUser {
  const user: AuthUser = {
    uid: 'local_engineer',
    email: 'local@buildsense.workspace',
    displayName: displayName.trim() || 'Engineer',
    role,
    orgId: 'local_org',
    authMode: 'local',
  };
  try {
    localStorage.setItem(LOCAL_USER_KEY, JSON.stringify(user));
  } catch {
    // ignore storage errors
  }
  return user;
}

export async function updateUserRole(user: AuthUser, role: UserRole): Promise<AuthUser> {
  const updated = { ...user, role };
  if (user.authMode === 'firebase') {
    const services = getFirebaseServices();
    if (services) {
      await setDoc(doc(services.db, 'users', user.uid), { role }, { merge: true });
    }
  } else {
    try {
      localStorage.setItem(LOCAL_USER_KEY, JSON.stringify(updated));
    } catch {
      // ignore
    }
  }
  return updated;
}

export async function signOutUser(): Promise<void> {
  try {
    localStorage.removeItem(LOCAL_USER_KEY);
  } catch {
    // ignore
  }
  const services = getFirebaseServices();
  if (services && services.auth.currentUser) {
    await fbSignOut(services.auth);
  }
}
