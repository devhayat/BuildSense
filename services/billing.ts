/**
 * BuildSense Billing & Plan Entitlements Service
 *
 * Manages Free Trial / Contractor Pro / Enterprise subscription state in Firestore
 * (orgs/{orgId}/billing/subscription) with localStorage fallback and backend checkout
 * integration ready for Stripe or Razorpay.
 */

import { doc, getDoc, setDoc } from 'firebase/firestore';
import { AuthUser, BillingSubscription, PlanTierId } from '../types';
import { PLAN_CATALOG } from '../constants';
import { getFirebaseServices } from './firebase';

const BILLING_STORAGE_KEY = 'buildsense_billing_subscription';

export function getDefaultSubscription(): BillingSubscription {
  return {
    planId: 'free',
    status: 'trial',
    provider: 'local-sandbox',
    maxProjects: PLAN_CATALOG[0].maxProjects,
    updatedAt: new Date(),
  };
}

export async function loadBillingSubscription(user: AuthUser | null): Promise<BillingSubscription> {
  if (user?.authMode === 'firebase') {
    const services = getFirebaseServices();
    if (services) {
      try {
        const snap = await getDoc(doc(services.db, 'orgs', user.orgId, 'billing', 'subscription'));
        if (snap.exists()) {
          const data = snap.data();
          return {
            planId: (data.planId as PlanTierId) || 'free',
            status: data.status || 'trial',
            provider: data.provider || 'local-sandbox',
            maxProjects: data.maxProjects ?? null,
            updatedAt: data.updatedAt ? new Date(data.updatedAt) : new Date(),
            renewsAt: data.renewsAt ? new Date(data.renewsAt) : undefined,
            checkoutSessionId: data.checkoutSessionId,
          };
        }
      } catch {
        // fall back to local
      }
    }
  }

  try {
    const raw = localStorage.getItem(BILLING_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        ...parsed,
        updatedAt: parsed.updatedAt ? new Date(parsed.updatedAt) : new Date(),
        renewsAt: parsed.renewsAt ? new Date(parsed.renewsAt) : undefined,
      };
    }
  } catch {
    // ignore
  }
  return getDefaultSubscription();
}

export async function saveBillingSubscription(
  user: AuthUser | null,
  sub: BillingSubscription,
): Promise<void> {
  const payload = {
    ...sub,
    updatedAt: sub.updatedAt.toISOString(),
    renewsAt: sub.renewsAt ? sub.renewsAt.toISOString() : undefined,
  };
  try {
    localStorage.setItem(BILLING_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // ignore
  }

  if (user?.authMode === 'firebase') {
    const services = getFirebaseServices();
    if (services) {
      await setDoc(doc(services.db, 'orgs', user.orgId, 'billing', 'subscription'), payload, {
        merge: true,
      });
    }
  }
}

export function canCreateNewProject(
  sub: BillingSubscription,
  nonDemoProjectCount: number,
): { allowed: boolean; reason?: string } {
  if (sub.maxProjects === null || sub.planId !== 'free') {
    return { allowed: true };
  }
  if (nonDemoProjectCount >= sub.maxProjects) {
    return {
      allowed: false,
      reason: `Starter Trial allows up to ${sub.maxProjects} active projects. Upgrade to Contractor Pro for unlimited CAD projects & tenders.`,
    };
  }
  return { allowed: true };
}

export async function activatePlanCheckout(
  user: AuthUser | null,
  planId: PlanTierId,
  provider: 'razorpay' | 'stripe' = 'razorpay',
): Promise<{ subscription: BillingSubscription; message: string }> {
  const plan = PLAN_CATALOG.find((p) => p.id === planId) || PLAN_CATALOG[1];
  let sessionId = `chk_local_${Date.now()}`;
  let modeMessage = `Activated ${plan.name} in local workspace.`;

  try {
    const res = await fetch('/api/billing/create-checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        planId,
        orgId: user?.orgId || 'local_org',
        provider,
        currency: provider === 'razorpay' ? 'INR' : 'USD',
      }),
    });
    if (res.ok) {
      const data = await res.json();
      sessionId = data.sessionId || sessionId;
      modeMessage = data.message || modeMessage;
    }
  } catch {
    // Backend offline -> cleanly proceed in local sandbox mode
  }

  const nextSub: BillingSubscription = {
    planId,
    status: planId === 'free' ? 'trial' : 'active',
    provider: 'local-sandbox',
    maxProjects: plan.maxProjects,
    updatedAt: new Date(),
    renewsAt: planId === 'free' ? undefined : new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    checkoutSessionId: sessionId,
  };

  await saveBillingSubscription(user, nextSub);
  return { subscription: nextSub, message: modeMessage };
}
