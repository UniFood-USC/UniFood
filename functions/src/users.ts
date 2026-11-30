import { FieldValue } from 'firebase-admin/firestore';
import { adminServices } from './firebase';
import { checkedIdentity, emailKey } from './identity';
import { readAdminControl } from './adminControl';
import { validateContact } from '../../src/domain/registration';
import { response } from '../../src/domain/response';
import type { ManagedUser } from '../../src/domain/users';
import { anonymizeAuthorRatings } from './ratings';
import { cancelActiveOrdersBy } from './restaurantManagement';

const publicUser = (id: string, data: FirebaseFirestore.DocumentData): ManagedUser => ({
  id, name: data.name, email: data.email, role: data.role, state: data.state, version: data.version ?? 1,
  ...(data.pendingContact ? { pendingContact: { name: data.pendingContact.name, email: data.pendingContact.email } } : {}),
});
export async function listUsers(authorization: string | undefined) {
  const actor = await checkedIdentity(authorization, {});
  if (actor.role !== 'admin') return response('NO_AUTORIZADO', 'Solo un administrador puede consultar usuarios.');
  const users = await adminServices().db.collection('users').get();
  return response('OK', 'Usuarios consultados.', { users: users.docs.filter(doc => !doc.data().provisioning).map(doc => publicUser(doc.id, doc.data())).sort((a,b) => a.name.localeCompare(b.name)) });
}

export async function updateUserContact(authorization: string | undefined, input: unknown) {
  const actor = await checkedIdentity(authorization, {});
  if (actor.role !== 'admin') return response('NO_AUTORIZADO', 'Solo un administrador puede editar usuarios.');
  if (!input || typeof input !== 'object' || Array.isArray(input)) return response('VALIDACION', 'Revisa los datos.');
  const data = input as Record<string, unknown>;
  if (Object.keys(data).some(key => !['id','version','name','email'].includes(key)) || typeof data.id !== 'string' || !data.id || data.id.includes('/') || !Number.isInteger(data.version) || Number(data.version) < 1) return response('VALIDACION', 'Revisa los campos permitidos y la versión.');
  const { auth, db } = adminServices();
  const ref = db.doc(`users/${data.id}`);
  // Reservar ambos correos hasta completar Auth + perfil. Si se interrumpe,
  // repetir exactamente la edición termina la operación sin liberar el correo equivocado.
  const prepared = await db.runTransaction(async tx => {
    const snapshot = await tx.get(ref);
    const current = snapshot.data();
    const actorProfile = (await tx.get(db.doc(`users/${actor.id}`))).data();
    if (actorProfile?.role !== 'admin' || actorProfile.state !== 'active') return response('NO_AUTORIZADO', 'La cuenta no puede editar usuarios.');
    if (!current || current.state === 'deleted' || current.provisioning) return response('VALIDACION', 'La cuenta no está disponible.');
    let contact;
    try { contact = validateContact(data, current.role); }
    catch (error) { return response('VALIDACION', (error as Error).message); }
    if ((current.version ?? 1) !== data.version) return response('CONFLICTO_VERSION', 'La cuenta cambió. Vuelve al listado y abre la edición actualizada.');
    const pending = current.pendingContact;
    if (pending && (pending.email !== contact.email || pending.name !== contact.name)) return response('EN_PROCESO', 'Hay una edición pendiente. Reintenta primero con los datos anteriores.');
    const reservation = db.doc(`emailReservations/${emailKey(contact.email)}`);
    const owner = (await tx.get(reservation)).data()?.userId;
    if (owner && owner !== data.id) return response('CORREO_EN_USO', 'Este correo ya está registrado.');
    tx.set(reservation, { userId: data.id });
    tx.update(ref, { pendingContact: contact });
    return response('OK', 'Edición preparada.', { ...contact, previousEmail: current.email as string, shouldUpdate: !pending });
  });
  if (prepared.codigo !== 'OK' || !prepared.datos) return prepared;
  const contact = prepared.datos;
  try {
    if (contact.shouldUpdate) await auth.updateUser(data.id, { displayName: contact.name, email: contact.email });
    else {
      // Un reintento solo reconcilia: no lanzar una segunda escritura Auth que
      // pueda terminar tarde y sobrescribir una edición posterior.
      const identity = await auth.getUser(data.id);
      if (identity.email !== contact.email || identity.displayName !== contact.name) return response('EN_PROCESO', 'La edición sigue pendiente de verificación. Reintenta más tarde; si persiste, requiere revisión.', null, true);
    }
  } catch (error) {
    if ((error as { code?: string }).code === 'auth/email-already-exists') {
      await db.runTransaction(async tx => {
        const current = (await tx.get(ref)).data();
        const reservation = db.doc(`emailReservations/${emailKey(contact.email)}`);
        const owner = (await tx.get(reservation)).data()?.userId;
        if (current?.pendingContact?.email === contact.email && current.pendingContact.name === contact.name) {
          if (contact.email !== current.email && owner === data.id) tx.delete(reservation);
          tx.update(ref, { pendingContact: FieldValue.delete() });
        }
      });
      return response('CORREO_EN_USO', 'Este correo ya está registrado.');
    }
    return response('EN_PROCESO', 'No pudimos confirmar la edición. Conserva los datos y reintenta para verificarla.', null, true);
  }
  try {
    return await db.runTransaction(async tx => {
      const current = (await tx.get(ref)).data()!;
      const oldReservation = db.doc(`emailReservations/${emailKey(contact.previousEmail)}`);
      const owner = (await tx.get(oldReservation)).data()?.userId;
      if (!current.pendingContact && current.name === contact.name && current.email === contact.email) return response('OK', 'Datos guardados.', publicUser(data.id as string, current));
      if (current.pendingContact?.email !== contact.email || current.pendingContact.name !== contact.name) return response('CONFLICTO_VERSION', 'La cuenta cambió. Consulta el listado.');
      const updated = { name: contact.name, email: contact.email, version: Number(current.version ?? 1) + 1, updatedAt: new Date().toISOString() };
      if (contact.previousEmail !== contact.email && owner === data.id) tx.delete(oldReservation);
      tx.update(ref, { ...updated, pendingContact: FieldValue.delete() });
      return response('OK', 'Datos guardados.', publicUser(data.id as string, { ...current, ...updated }));
    });
  } catch {
    return response('EN_PROCESO', 'No pudimos confirmar la edición. Conserva los datos y reintenta para verificarla.', null, true);
  }
}

// Suspender o reactivar estudiantes y administradores. La suspensión de restaurantes
// y la cancelación de pedidos activos llegarán con sus módulos.
export async function changeUserState(authorization: string | undefined, input: unknown) {
  const actor = await checkedIdentity(authorization, {});
  if (actor.role !== 'admin') return response('NO_AUTORIZADO', 'Solo un administrador puede gestionar cuentas.');
  const { id, state } = (input ?? {}) as { id?: unknown; state?: unknown };
  if (typeof id !== 'string' || !id || id.includes('/') || !['active', 'suspended'].includes(String(state))) return response('VALIDACION', 'Indica la cuenta y si se suspende o se reactiva.');
  if (id === actor.id) return response('VALIDACION', 'No puedes suspender tu propia cuenta.');
  const { auth, db } = adminServices();
  const result = await db.runTransaction(async tx => {
    const ref = db.doc(`users/${id}`);
    const target = (await tx.get(ref)).data();
    const currentActor = (await tx.get(db.doc(`users/${actor.id}`))).data();
    const control = await readAdminControl(tx, db);
    if (currentActor?.role !== 'admin' || currentActor.state !== 'active') return response('NO_AUTORIZADO', 'La cuenta no puede gestionar usuarios.');
    if (!target || target.provisioning || target.state === 'deleted') return response('VALIDACION', 'La cuenta no está disponible.');
    if (!['student', 'admin'].includes(target.role)) return response('VALIDACION', 'Suspende restaurantes desde la pestaña Restaurantes.');
    if (target.state !== state) {
      const change = target.role === 'admin' ? (state === 'active' ? 1 : -1) : 0;
      if (change < 0 && control.activeCount <= 2) return response('MINIMO_ADMINISTRADORES', 'Deben permanecer al menos dos administradores activos.');
      tx.update(ref, { state, version: Number(target.version ?? 1) + 1 });
      if (change) tx.set(control.ref, { activeCount: control.activeCount + change, version: control.version + 1 });
    }
    return response('OK', state === 'suspended' ? 'Cuenta suspendida.' : 'Cuenta reactivada.');
  });
  if (result.codigo !== 'OK') return result;
  // RF-18, RF-21 · Suspender a un estudiante cancela sus pedidos activos y reembolsa los pagados.
  if (state === 'suspended') {
    const { fallidos } = await cancelActiveOrdersBy('studentId', id, 'Cuenta suspendida por la administración.', actor.id);
    if (fallidos) return response('EN_PROCESO', 'La cuenta se suspendió, pero algunos pedidos activos no se cancelaron. Repite la acción para completarlo.', null, true);
  }
  // El perfil ya bloquea cada operación; Auth impide además iniciar sesión y revoca los tokens.
  // Repetir la misma acción completa este paso si se interrumpió.
  try {
    await auth.updateUser(id, { disabled: state === 'suspended' });
    if (state === 'suspended') await auth.revokeRefreshTokens(id);
  } catch {
    return response('EN_PROCESO', 'El estado se guardó, pero falta sincronizar el acceso. Repite la acción para completarla.', null, true);
  }
  return result;
}

// Eliminación lógica de estudiantes y administradores: el perfil queda como «deleted»
// para conservar su historial, se libera el correo y se borra la identidad de Auth,
// así que registrarse otra vez con ese correo crea una cuenta nueva sin acceso a la anterior.
// La cancelación de pedidos activos y los restaurantes llegarán con sus módulos.
export async function deleteAccount(authorization: string | undefined, input: unknown) {
  const actor = await checkedIdentity(authorization, {});
  if (actor.role !== 'admin') return response('NO_AUTORIZADO', 'Solo un administrador puede gestionar cuentas.');
  const data = (input ?? {}) as Record<string, unknown>;
  if (typeof data.id !== 'string' || !data.id || data.id.includes('/') || Object.keys(data).length !== 1) return response('VALIDACION', 'Indica la cuenta que se elimina.');
  const id = data.id;
  if (id === actor.id) return response('VALIDACION', 'No puedes eliminar tu propia cuenta.');
  const { auth, db } = adminServices();
  const result = await db.runTransaction(async tx => {
    const ref = db.doc(`users/${id}`);
    const target = (await tx.get(ref)).data();
    const currentActor = (await tx.get(db.doc(`users/${actor.id}`))).data();
    const control = await readAdminControl(tx, db);
    if (currentActor?.role !== 'admin' || currentActor.state !== 'active') return response('NO_AUTORIZADO', 'La cuenta no puede gestionar usuarios.');
    if (!target || target.provisioning) return response('VALIDACION', 'La cuenta no está disponible.');
    if (!['student', 'admin'].includes(target.role)) return response('VALIDACION', 'Elimina restaurantes desde la pestaña Restaurantes.');
    if (target.state !== 'deleted') {
      const leavesAdmins = target.role === 'admin' && target.state === 'active';
      if (leavesAdmins && control.activeCount <= 2) return response('MINIMO_ADMINISTRADORES', 'Deben permanecer al menos dos administradores activos.');
      const reservation = db.doc(`emailReservations/${emailKey(target.email)}`);
      if ((await tx.get(reservation)).data()?.userId === id) tx.delete(reservation);
      tx.update(ref, { state: 'deleted', deletedAt: new Date().toISOString(), version: Number(target.version ?? 1) + 1 });
      if (leavesAdmins) tx.set(control.ref, { activeCount: control.activeCount - 1, version: control.version + 1 });
    }
    return response('OK', 'Cuenta eliminada.');
  });
  if (result.codigo !== 'OK') return result;
  await anonymizeAuthorRatings(id);
  // RF-18, RF-21 · Eliminar también cancela los pedidos activos y reembolsa los pagados; el historial se conserva.
  const { fallidos } = await cancelActiveOrdersBy('studentId', id, 'Cuenta eliminada por la administración.', actor.id);
  if (fallidos) return response('EN_PROCESO', 'La cuenta se eliminó, pero algunos pedidos activos no se cancelaron. Repite la acción para completarlo.', null, true);
  // El perfil ya bloquea cada operación; borrar la identidad corta la sesión y libera
  // el correo en Auth. Repetir la acción completa este paso si se interrumpió.
  try { await auth.deleteUser(id); }
  catch (error) {
    if ((error as { code?: string }).code !== 'auth/user-not-found') {
      return response('EN_PROCESO', 'La cuenta se eliminó, pero falta cerrar su acceso. Repite la acción para completarla.', null, true);
    }
  }
  return result;
}
