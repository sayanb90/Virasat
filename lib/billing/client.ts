"use client";

/** legaCrypt - The app's and the plans page's side of the plan. */

import { apiFetch } from "../auth/client";
import { apiUrl, publicWebUrl } from "../config";
import type { PlanListing, PlanKey } from "./plans";
import type { Subscription } from "./purchase";

export class PlanError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
  }
}

async function answer<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) throw new PlanError(String(data.error ?? "Something went wrong. Please try again."), res.status);
  return data as T;
}

/* In the app, signed in. */

/** null while legaCrypt is free: then the app shows nothing about plans. */
export async function loadPlan(): Promise<Subscription | null> {
  const r = await answer<{ on: boolean; subscription: Subscription }>(await apiFetch("/api/billing/subscription"));
  return r.on ? r.subscription : null;
}

export async function stopMyPlan(): Promise<Subscription> {
  return answer<Subscription>(await apiFetch("/api/billing/cancel", { method: "POST" }));
}

/**
 * Where plans are bought, to read and not to press: Google does not let an
 * app that sells nothing itself link to a place that does.
 */
export function plansAddress(): string {
  return publicWebUrl("/plans").replace(/^https?:\/\//, "");
}

/* On the plans page, with the ticket from an emailed code (./visit.ts). */

export interface PlansPage {
  email: string;
  language: string;
  subscription: Subscription;
  market: "india" | "international";
  plans: PlanListing[];
  purchasable: boolean;
}

function web<T>(path: string, ticket: string | null, body?: unknown): Promise<T> {
  return fetch(apiUrl(`/api/billing/web/${path}`), {
    method: body === undefined ? "GET" : "POST",
    headers: {
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(ticket ? { Authorization: `Bearer ${ticket}` } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }).then((res) => answer<T>(res));
}

export const askForCode = (email: string) => web<object>("start", null, { email });
export const openWithCode = (email: string, code: string) => web<{ token: string }>("verify", null, { email, code });
export const readPlans = (ticket: string) => web<PlansPage>("account", ticket);
export const startPayment = (ticket: string, plan: PlanKey) => web<{ url: string }>("checkout", ticket, { plan });
export const stopFromWeb = (ticket: string) => web<Subscription>("cancel", ticket, {});
