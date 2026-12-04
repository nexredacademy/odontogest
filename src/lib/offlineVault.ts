// Encrypted local storage in IndexedDB using Web Crypto AES-GCM
// Stores ONLY authorized patient bundles for the authenticated user, never indiscriminate full-chain dumps.

const DB_NAME = 'odontogest_encrypted_vault';
const DB_VERSION = 1;
const STORE_BUNDLES = 'authorized_bundles';
const STORE_QUEUE = 'pending_sync_ops';

export interface OfflineSyncQueueItem {
  clientOpUuid: string;
  userEmail: string;
  branchId: number;
  patientId: number;
  patientName: string;
  entityType: 'CLINICAL_SESSION';
  baseVersion: number | null;
  createdAt: string;
  payload: {
    treatmentPlanId?: number | null;
    sessionDate: string;
    startTime: string;
    endTime?: string;
    clinicalDescription: string;
    observations?: string;
    records: Array<{
      pieceId: number;
      surfaceId?: number | null;
      procedureId?: number | null;
      workPerformed: string;
      procedureCostBs: number;
      evolutionNotes?: string;
    }>;
  };
}

function openVaultDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_BUNDLES)) {
        db.createObjectStore(STORE_BUNDLES, { keyPath: 'userEmail' });
      }
      if (!db.objectStoreNames.contains(STORE_QUEUE)) {
        db.createObjectStore(STORE_QUEUE, { keyPath: 'clientOpUuid' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function deriveVaultKey(secretSeed: string): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const baseKey = await window.crypto.subtle.importKey(
    'raw',
    enc.encode(secretSeed),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return window.crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: enc.encode('odontogest-bo-vault-v1'),
      iterations: 60000,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

async function encryptObject(data: unknown, secretSeed: string) {
  const key = await deriveVaultKey(secretSeed);
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(JSON.stringify(data));
  const cipher = await window.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    encoded
  );
  return {
    iv: Array.from(iv),
    cipher: Array.from(new Uint8Array(cipher)),
  };
}

async function decryptObject<T>(
  record: { iv: number[]; cipher: number[] },
  secretSeed: string
): Promise<T> {
  const key = await deriveVaultKey(secretSeed);
  const iv = new Uint8Array(record.iv);
  const cipher = new Uint8Array(record.cipher);
  const plain = await window.crypto.subtle.decrypt(
    { name: 'AES-GCM', iv },
    key,
    cipher
  );
  return JSON.parse(new TextDecoder().decode(plain)) as T;
}

export async function saveAuthorizedBundleEncrypted(
  userEmail: string,
  secretSeed: string,
  bundle: unknown
) {
  const db = await openVaultDB();
  const encrypted = await encryptObject(bundle, secretSeed);
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_BUNDLES, 'readwrite');
    tx.objectStore(STORE_BUNDLES).put({
      userEmail: userEmail.toLowerCase(),
      updatedAt: new Date().toISOString(),
      ...encrypted,
    });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function loadAuthorizedBundleEncrypted<T>(
  userEmail: string,
  secretSeed: string
): Promise<T | null> {
  const db = await openVaultDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_BUNDLES, 'readonly');
    const req = tx.objectStore(STORE_BUNDLES).get(userEmail.toLowerCase());
    req.onsuccess = async () => {
      if (!req.result) return resolve(null);
      try {
        const plain = await decryptObject<T>(req.result, secretSeed);
        resolve(plain);
      } catch {
        resolve(null);
      }
    };
    req.onerror = () => reject(req.error);
  });
}

export async function enqueueOfflineOperationEncrypted(
  item: OfflineSyncQueueItem,
  secretSeed: string
) {
  const db = await openVaultDB();
  const encrypted = await encryptObject(item, secretSeed);
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_QUEUE, 'readwrite');
    tx.objectStore(STORE_QUEUE).put({
      clientOpUuid: item.clientOpUuid,
      userEmail: item.userEmail.toLowerCase(),
      createdAt: item.createdAt,
      ...encrypted,
    });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function listOfflineQueueEncrypted(
  userEmail: string,
  secretSeed: string
): Promise<OfflineSyncQueueItem[]> {
  const db = await openVaultDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_QUEUE, 'readonly');
    const req = tx.objectStore(STORE_QUEUE).getAll();
    req.onsuccess = async () => {
      const items: OfflineSyncQueueItem[] = [];
      for (const row of req.result || []) {
        if (row.userEmail !== userEmail.toLowerCase()) continue;
        try {
          const decoded = await decryptObject<OfflineSyncQueueItem>(row, secretSeed);
          items.push(decoded);
        } catch {
          // Ignore entries encrypted under a different user session seed
        }
      }
      items.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      resolve(items);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function removeOfflineOperation(clientOpUuid: string) {
  const db = await openVaultDB();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_QUEUE, 'readwrite');
    tx.objectStore(STORE_QUEUE).delete(clientOpUuid);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function purgeOfflineVaultOnLogout() {
  const db = await openVaultDB();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_BUNDLES], 'readwrite');
    tx.objectStore(STORE_BUNDLES).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
