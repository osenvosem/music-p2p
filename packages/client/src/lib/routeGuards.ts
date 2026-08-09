import { redirect } from '@tanstack/react-router';
import { useAuthStore } from '@/stores/authStore';

export async function requireAuthBeforeLoad() {
  await useAuthStore.getState().ensureSessionLoaded();
  if (!useAuthStore.getState().user) {
    return redirect({ to: '/login' });
  }
}

export async function guestOnlyBeforeLoad() {
  await useAuthStore.getState().ensureSessionLoaded();
  if (useAuthStore.getState().user) {
    return redirect({ to: '/' });
  }
}