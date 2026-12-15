import { addDoc, collection, serverTimestamp } from 'firebase/firestore';
import { db } from './firebase';
import type { ActivityActionType, AppUserRecord } from '../types/requerimiento';

const ACTIVITY_LIMITS = {
  actorUsername: 50,
  actorSeccion: 40,
  targetRef: 80,
  detail: 300,
} as const;

export async function recordUserActivity(params: {
  actor: AppUserRecord;
  actionType: ActivityActionType;
  targetRef: string;
  detail: string;
}): Promise<void> {
  const clip = (val: string, max: number) => val.trim().toUpperCase().slice(0, max);

  await addDoc(collection(db, 'activity_logs'), {
    actorUsername:
      clip(params.actor.username, ACTIVITY_LIMITS.actorUsername) || 'USUARIO',
    actorRole: params.actor.role,
    actorSeccion: clip(params.actor.seccionAsignada, ACTIVITY_LIMITS.actorSeccion),
    actionType: params.actionType,
    targetRef: clip(params.targetRef, ACTIVITY_LIMITS.targetRef) || 'SISTEMA',
    detail:
      clip(params.detail, ACTIVITY_LIMITS.detail) || 'CAMBIO REGISTRADO EN EL SISTEMA',
    createdAt: serverTimestamp(),
  });
}
