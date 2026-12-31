"use client";

import { useActionState } from "react";
import {
  disconnectAliExpressProvider,
  disconnectPendingProvider,
  saveGlobalProviderCredentials,
  testAliExpressProviderConnection,
  testPendingProviderConnection,
} from "@/app/admin/dropshipping/actions";
import { removeCjProviderCredentials, testCjProviderConnection } from "@/app/admin/dropshipping/cj-actions";

type State = { ok: boolean; message: string } | null;
type FormAction = (form: FormData) => Promise<{ ok: boolean; message: string }>;

function ActionState({ state }: { state: State }) {
  if (!state) return null;
  return <p role={state.ok ? "status" : "alert"} className={`mt-3 rounded-xl p-3 text-sm ${state.ok ? "bg-[#eef5df] text-[#304313]" : "bg-orange-50 text-orange-900"}`}>{state.message}</p>;
}

function useFormAction(action: FormAction) {
  return useActionState(async (_previous: State, form: FormData) => action(form), null as State);
}

export function ProviderCredentialsForm({ providerId, providerName }: { providerId: string; providerName: string }) {
  const [state, action, pending] = useFormAction(saveGlobalProviderCredentials);
  return <form action={action} className="mt-3 grid gap-2">
    <label htmlFor={`credentials-${providerId}`} className="text-xs font-bold">{providerId === "cj" ? "مفتاح CJ API (يُحفظ مشفرًا)" : "بيانات الربط المشفرة"}</label>
    {providerId === "cj"
      ? <input id={`credentials-${providerId}`} name="cj_api_key" type="password" required minLength={8} maxLength={200} autoComplete="new-password" spellCheck={false} className="min-h-11 rounded-xl border border-[var(--line)] bg-white p-3 text-left text-xs" dir="ltr"/>
      : providerId === "aliexpress"
      ? <div className="grid gap-2">
        <input name="aliexpress_app_key" type="text" required minLength={3} maxLength={100} placeholder="App Key: 569188" className="min-h-11 rounded-xl border border-[var(--line)] bg-white p-3 text-left text-xs" dir="ltr"/>
        <input name="aliexpress_app_secret" type="password" required minLength={8} maxLength={200} autoComplete="new-password" placeholder="App Secret" className="min-h-11 rounded-xl border border-[var(--line)] bg-white p-3 text-left text-xs" dir="ltr"/>
        <input name="aliexpress_callback_url" type="url" required maxLength={500} defaultValue="https://control.matjark.store/api/integrations/aliexpress/callback" className="min-h-11 rounded-xl border border-[var(--line)] bg-white p-3 text-left text-xs" dir="ltr"/>
      </div>
      : <div className="grid gap-2">
        <input name="app_key" type="text" required minLength={3} maxLength={200} placeholder="App Key / Developer ID" className="min-h-11 rounded-xl border border-[var(--line)] bg-white p-3 text-left text-xs" dir="ltr"/>
        <input name="app_secret" type="password" required minLength={8} maxLength={300} autoComplete="new-password" placeholder="App Secret" className="min-h-11 rounded-xl border border-[var(--line)] bg-white p-3 text-left text-xs" dir="ltr"/>
        {providerId === "temu" ? <input name="region" type="text" required minLength={2} maxLength={20} placeholder="Region: US / EU / Global" className="min-h-11 rounded-xl border border-[var(--line)] bg-white p-3 text-left text-xs" dir="ltr"/> : null}
        {providerId !== "dsers" && providerId !== "1688" ? <input name="callback_url" type="url" required maxLength={500} defaultValue={providerId === "alibaba" ? "https://control.matjark.store/api/integrations/alibaba/callback" : "https://control.matjark.store"} className="min-h-11 rounded-xl border border-[var(--line)] bg-white p-3 text-left text-xs" dir="ltr"/> : null}
      </div>}
    <input type="hidden" name="provider_id" value={providerId}/>
    <button disabled={pending} className="min-h-10 rounded-xl bg-[var(--brand-orange)] px-4 text-sm font-bold text-white disabled:opacity-60">{pending ? "جارٍ التشفير والحفظ…" : providerId === "aliexpress" ? "حفظ بيانات AliExpress" : `حفظ ربط ${providerName}`}</button>
    <p className="text-xs leading-5 text-[var(--muted)]">تُخزن بيانات الربط مشفرة على الخادم ولا تُعاد إلى المتصفح. بيانات AliExpress تشمل App Key وApp Secret وCallback URL المسجل في Console.</p>
    <ActionState state={state}/>
  </form>;
}

export function ProviderConnectionActions({ providerId }: { providerId: string }) {
  const testActionForProvider = providerId === "aliexpress" ? testAliExpressProviderConnection : providerId === "cj" ? testCjProviderConnection : testPendingProviderConnection;
  const removeActionForProvider = providerId === "aliexpress" ? disconnectAliExpressProvider : providerId === "cj" ? removeCjProviderCredentials : disconnectPendingProvider;
  const [testState, testAction, testing] = useFormAction(testActionForProvider);
  const [removeState, removeAction, removing] = useFormAction(removeActionForProvider);
  if (providerId === "aliexpress") return <div className="mt-3 grid gap-2 sm:grid-cols-3">
    <a href="/api/integrations/aliexpress/start" className="inline-flex min-h-10 items-center justify-center rounded-lg bg-[var(--brand-orange)] px-3 text-xs font-bold text-white">بدء التفويض</a>
    <form action={testAction}><button disabled={testing} className="min-h-10 w-full rounded-lg border border-[var(--line)] px-3 text-xs font-bold disabled:opacity-60">{testing ? "جارٍ الاختبار…" : "اختبار الاتصال"}</button><ActionState state={testState}/></form>
    <form action={removeAction}><button disabled={removing} className="min-h-10 w-full rounded-lg border border-red-200 px-3 text-xs font-bold text-red-700 disabled:opacity-60">{removing ? "جارٍ الفصل…" : "فصل الحساب"}</button><ActionState state={removeState}/></form>
  </div>;
  if (!["cj", "aliexpress"].includes(providerId)) return <div className="mt-3 grid gap-2 sm:grid-cols-2">
    <form action={testAction}><input type="hidden" name="provider_id" value={providerId}/><button disabled={testing} className="min-h-10 w-full rounded-lg border border-[var(--line)] px-3 text-xs font-bold disabled:opacity-60">اختبار الاتصال</button><ActionState state={testState}/></form>
    <form action={removeAction}><input type="hidden" name="provider_id" value={providerId}/><button disabled={removing} className="min-h-10 w-full rounded-lg border border-red-200 px-3 text-xs font-bold text-red-700 disabled:opacity-60">فصل الحساب</button><ActionState state={removeState}/></form>
  </div>;
  return <div className="mt-3 grid gap-2 sm:grid-cols-2">
    <form action={testAction}><button disabled={testing} className="min-h-10 w-full rounded-xl border border-[var(--line)] px-3 text-xs font-bold disabled:opacity-60">{testing ? "جارٍ اختبار الاتصال الفعلي…" : "اختبار اتصال CJ"}</button><ActionState state={testState}/></form>
    <form action={removeAction}><button disabled={removing} className="min-h-10 w-full rounded-xl border border-red-200 px-3 text-xs font-bold text-red-700 disabled:opacity-60">{removing ? "جارٍ فصل الربط…" : "حذف الربط المحلي"}</button><ActionState state={removeState}/></form>
  </div>;
}
