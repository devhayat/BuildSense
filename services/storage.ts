/**
 * BuildSense Unified Storage Layer (Cloud Firestore + Firebase Storage + IndexedDB Local Fallback)
 *
 * - In Firebase mode: stores project data in Firestore `orgs/{orgId}/projects/{projectId}`
 *   and uploads raw CAD/PDF/image files to Firebase Storage.
 * - In Local mode: stores lightweight project metadata in `localStorage` and heavy
 *   CAD geometry / preview images in browser IndexedDB (avoiding the ~5MB localStorage limit).
 */

import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  orderBy,
  query,
  setDoc,
} from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { AuthUser, PaymentMilestone, Project, ProjectTemplate, RateCard } from '../types';
import { DEFAULT_RATE_CARDS } from '../constants';
import { DEFAULT_PAYMENT_MILESTONES } from './calculationEngine';
import { getFirebaseServices } from './firebase';

const STORAGE_KEYS = {
  PROJECTS_META: 'buildsense_projects_meta',
  TEMPLATES: 'buildsense_templates',
  SETTINGS: 'buildsense_settings',
  RATE_CARDS: 'buildsense_rate_cards',
} as const;

const IDB_NAME = 'buildsense_cad_store';
const IDB_STORE = 'project_blobs';

export interface AppSettings {
  currencySymbol: string;
  defaultUnit: 'mm' | 'cm' | 'm' | 'ft' | 'inch';
  defaultFloorHeight: number;
  defaultExcavationDepth: number;
  defaultWorkingSpace: number;
  defaultSlabThickness: number;
  defaultWallThickness: number;
  activeRateCardId: string;
  showDemoWarnings: boolean;
  firmName?: string;
  firmGstin?: string;
  firmAddress?: string;
  defaultPaymentTerms?: string;
  defaultMilestones?: PaymentMilestone[];
}

export const DEFAULT_SETTINGS: AppSettings = {
  currencySymbol: '₹',
  defaultUnit: 'mm',
  defaultFloorHeight: 3.0,
  defaultExcavationDepth: 1.5,
  defaultWorkingSpace: 0.3,
  defaultSlabThickness: 0.125,
  defaultWallThickness: 0.23,
  activeRateCardId: 'rc_india_dsr',
  showDemoWarnings: true,
  firmName: '',
  firmGstin: '',
  firmAddress: '',
  defaultPaymentTerms: 'Validity: 30 days from quote date. Prices exclude external utility connections unless stated.',
  defaultMilestones: DEFAULT_PAYMENT_MILESTONES,
};

// ============================================================
// SERIALIZATION HELPERS
// ============================================================

function stripUndefined(value: unknown): any {
  if (Array.isArray(value)) {
    return value.map(stripUndefined);
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (v !== undefined) {
        out[k] = stripUndefined(v);
      }
    }
    return out;
  }
  return value;
}

export function serializeProject(project: Project): any {
  return stripUndefined({
    ...project,
    createdAt: project.createdAt instanceof Date ? project.createdAt.toISOString() : project.createdAt,
    lastAnalyzedAt: project.lastAnalyzedAt instanceof Date ? project.lastAnalyzedAt.toISOString() : project.lastAnalyzedAt,
    drawings: project.drawings?.map((d) => ({
      ...d,
      uploadedAt: d.uploadedAt instanceof Date ? d.uploadedAt.toISOString() : d.uploadedAt,
    })),
    revisions: project.revisions?.map((r) => ({
      ...r,
      createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : r.createdAt,
    })),
    chatHistory: project.chatHistory?.map((c) => ({
      ...c,
      timestamp: c.timestamp instanceof Date ? c.timestamp.toISOString() : c.timestamp,
    })),
  });
}

export function deserializeProject(data: any): Project {
  return {
    ...data,
    createdAt: data.createdAt ? new Date(data.createdAt) : new Date(),
    lastAnalyzedAt: data.lastAnalyzedAt ? new Date(data.lastAnalyzedAt) : undefined,
    isDemoData: data.isDemoData ?? false,
    drawings: data.drawings?.map((d: any) => ({
      ...d,
      uploadedAt: d.uploadedAt ? new Date(d.uploadedAt) : new Date(),
    })),
    revisions: data.revisions?.map((r: any) => ({
      ...r,
      createdAt: r.createdAt ? new Date(r.createdAt) : new Date(),
    })),
    chatHistory: data.chatHistory?.map((c: any) => ({
      ...c,
      timestamp: c.timestamp ? new Date(c.timestamp) : new Date(),
    })),
  };
}

// ============================================================
// INDEXEDDB FOR HEAVY LOCAL CAD GEOMETRY & PREVIEWS
// ============================================================

function openIDB(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function saveHeavyProjectLocal(project: Project): Promise<void> {
  const db = await openIDB();
  if (!db) return;
  await new Promise<void>((resolve) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).put({ id: project.id, data: serializeProject(project) });
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

async function loadAllHeavyProjectsLocal(): Promise<Record<string, any>> {
  const db = await openIDB();
  if (!db) return {};
  return new Promise((resolve) => {
    const tx = db.transaction(IDB_STORE, 'readonly');
    const req = tx.objectStore(IDB_STORE).getAll();
    req.onsuccess = () => {
      const map: Record<string, any> = {};
      for (const row of req.result || []) {
        map[row.id] = row.data;
      }
      resolve(map);
    };
    req.onerror = () => resolve({});
  });
}

// ============================================================
// FIREBASE + LOCAL PROJECT REPOSITORY
// ============================================================

export async function uploadDrawingToCloud(
  user: AuthUser,
  projectId: string,
  revisionId: string,
  file: File,
): Promise<{ storagePath?: string; downloadUrl?: string }> {
  if (user.authMode !== 'firebase') return {};
  const services = getFirebaseServices();
  if (!services) return {};

  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  const storagePath = `orgs/${user.orgId}/projects/${projectId}/revisions/${revisionId}/${safeName}`;
  const fileRef = ref(services.storage, storagePath);
  await uploadBytes(fileRef, file);
  const downloadUrl = await getDownloadURL(fileRef);
  return { storagePath, downloadUrl };
}

export async function saveProjectRecord(user: AuthUser | null, project: Project): Promise<void> {
  // Always persist heavy local copy in IndexedDB for instant offline load
  await saveHeavyProjectLocal(project);

  if (user?.authMode === 'firebase') {
    const services = getFirebaseServices();
    if (services) {
      // Keep Firestore document under 1MB by stripping huge base64 previews from geometry if stored in Storage
      const serialized = serializeProject(project);
      if (serialized.drawingUrl?.startsWith('data:') && serialized.drawingUrl.length > 250_000) {
        delete serialized.drawingUrl;
      }
      if (Array.isArray(serialized.revisions)) {
        serialized.revisions = serialized.revisions.map((r: any) => {
          if (r.geometry?.previewImageDataUrl?.length > 250_000) {
            return {
              ...r,
              geometry: { ...r.geometry, previewImageDataUrl: undefined },
            };
          }
          return r;
        });
      }
      await setDoc(doc(services.db, 'orgs', user.orgId, 'projects', project.id), serialized, { merge: true });
    }
  }
}

export async function deleteProjectRecord(user: AuthUser | null, projectId: string): Promise<void> {
  const db = await openIDB();
  if (db) {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(projectId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  }

  if (user?.authMode === 'firebase') {
    const services = getFirebaseServices();
    if (services) {
      await deleteDoc(doc(services.db, 'orgs', user.orgId, 'projects', projectId));
    }
  }
}

export async function loadProjectsForUser(user: AuthUser | null): Promise<Project[] | null> {
  if (user?.authMode === 'firebase') {
    const services = getFirebaseServices();
    if (services) {
      const q = query(collection(services.db, 'orgs', user.orgId, 'projects'), orderBy('createdAt', 'desc'));
      const snap = await getDocs(q);
      if (!snap.empty) {
        return snap.docs.map((d) => deserializeProject(d.data()));
      }
      return [];
    }
  }

  // Local mode: combine lightweight metadata + IndexedDB heavy blobs
  const heavyMap = await loadAllHeavyProjectsLocal();
  try {
    const rawMeta = localStorage.getItem(STORAGE_KEYS.PROJECTS_META);
    if (rawMeta) {
      const parsed = JSON.parse(rawMeta);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.map((meta: any) => deserializeProject(heavyMap[meta.id] || meta));
      }
    }
  } catch {
    // ignore
  }

  const heavyList = Object.values(heavyMap);
  if (heavyList.length > 0) {
    return heavyList.map(deserializeProject);
  }
  return null;
}

export function saveProjectsMetaLocal(projects: Project[]): void {
  try {
    const compact = projects.map((p) =>
      serializeProject({
        ...p,
        drawingUrl: p.drawingUrl?.startsWith('data:') ? undefined : p.drawingUrl,
        drawings: p.drawings?.map((d) => ({ ...d, extractedGeometry: undefined })),
        revisions: p.revisions?.map((r) => ({ ...r, geometry: undefined })),
      }),
    );
    localStorage.setItem(STORAGE_KEYS.PROJECTS_META, JSON.stringify(compact));
  } catch (err) {
    console.warn('Could not save project metadata to localStorage:', err);
  }
}

// ============================================================
// TEMPLATES, RATE CARDS, SETTINGS
// ============================================================

export function saveTemplates(templates: ProjectTemplate[]): void {
  try {
    localStorage.setItem(STORAGE_KEYS.TEMPLATES, JSON.stringify(templates));
  } catch (err) {
    console.error('Failed to save templates:', err);
  }
}

export function loadTemplates(): ProjectTemplate[] | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.TEMPLATES);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function saveRateCards(cards: RateCard[]): void {
  try {
    localStorage.setItem(STORAGE_KEYS.RATE_CARDS, JSON.stringify(cards));
  } catch (err) {
    console.error('Failed to save rate cards:', err);
  }
}

export function loadRateCards(): RateCard[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.RATE_CARDS);
    if (!raw) return DEFAULT_RATE_CARDS;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : DEFAULT_RATE_CARDS;
  } catch {
    return DEFAULT_RATE_CARDS;
  }
}

export function saveSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(settings));
  } catch (err) {
    console.error('Failed to save settings:', err);
  }
}

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.SETTINGS);
    if (!raw) return DEFAULT_SETTINGS;
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export async function clearAllData(): Promise<void> {
  Object.values(STORAGE_KEYS).forEach((key) => {
    try {
      localStorage.removeItem(key);
    } catch {
      // ignore
    }
  });
  const db = await openIDB();
  if (db) {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  }
}
