"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createGlobalImportList, deleteGlobalImportList, moveGlobalProductBetweenImportLists, removeGlobalProductFromImportList, setGlobalImportListStatus } from "@/app/admin/dropshipping/actions";

type ImportList = { id: string; name: string; status: string; product_count: number };

export function GlobalImportListsPanel({ lists, selectedListId }: { lists: ImportList[]; selectedListId?: string }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [message, setMessage] = useState("");
  const [busy, startTransition] = useTransition();

  function createList(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData();
    data.set("name", name);
    startTransition(() => { void (async () => {
      const result = await createGlobalImportList(data);
      setMessage(result.message);
      if (result.ok) {
        setName("");
        router.refresh();
      }
    })(); });
  }

  function deleteList(list: ImportList) {
    if (!window.confirm(`حذف قائمة «${list.name}» وروابطها؟ ستبقى المنتجات نفسها محفوظة.`)) return;
    const data = new FormData();
    data.set("list_id", list.id);
    startTransition(() => { void (async () => {
      const result = await deleteGlobalImportList(data);
      setMessage(result.message);
      if (result.ok) router.refresh();
    })(); });
  }

  function setListStatus(list: ImportList) {
    const nextStatus = list.status === "active" ? "archived" : "active";
    const data = new FormData();
    data.set("list_id", list.id);
    data.set("status", nextStatus);
    startTransition(() => { void (async () => {
      const result = await setGlobalImportListStatus(data);
      setMessage(result.message);
      if (result.ok) router.refresh();
    })(); });
  }

  return <section dir="rtl" className="grid gap-3 rounded-2xl border border-[var(--line)] bg-white p-4">
    <div><h2 className="font-black">قوائم الاستيراد المحفوظة</h2><p className="mt-1 text-xs leading-5 text-[var(--muted)]">كل قائمة تحفظ علاقتها بالمنتجات في قاعدة البيانات، ويمكن للمنتج الظهور في أكثر من قائمة دون نسخه.</p></div>
    <form onSubmit={createList} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
      <label className="sr-only" htmlFor="global-import-list-name">اسم القائمة الجديدة</label>
      <input id="global-import-list-name" value={name} onChange={event => setName(event.target.value.slice(0, 100))} maxLength={100} required placeholder="اسم قائمة جديدة" className="min-h-10 rounded-lg border border-[var(--line)] px-3 text-sm"/>
      <button disabled={busy || !name.trim()} className="min-h-10 rounded-lg bg-[var(--brand-orange)] px-4 text-xs font-bold text-white disabled:opacity-50">إنشاء قائمة</button>
    </form>
    {lists.length ? <div className="flex flex-wrap gap-2">{lists.map(list => <div key={list.id} className={`flex min-h-10 items-center gap-2 rounded-lg border px-2 ${selectedListId === list.id ? "border-[var(--brand-orange)] bg-orange-50" : "border-[var(--line)]"}`}>
      <Link href={selectedListId === list.id ? "/admin/dropshipping/products" : `/admin/dropshipping/products?list=${encodeURIComponent(list.id)}`} className="px-1 text-xs font-bold">{list.name} <span className="text-[var(--muted)]">({list.product_count})</span> <span className="text-[10px] text-[var(--muted)]">{list.status === "active" ? "نشطة" : "مؤرشفة"}</span></Link>
      <button type="button" disabled={busy} onClick={() => setListStatus(list)} aria-label={list.status === "active" ? `أرشفة قائمة ${list.name}` : `تفعيل قائمة ${list.name}`} title={list.status === "active" ? "أرشفة القائمة" : "إعادة تفعيل القائمة"} className="rounded-md border border-[var(--line)] px-2 py-1 text-[10px] font-bold disabled:opacity-50">{list.status === "active" ? "أرشفة" : "تفعيل"}</button>
      <button type="button" disabled={busy} onClick={() => deleteList(list)} aria-label={`حذف قائمة ${list.name}`} title="حذف القائمة وروابطها فقط" className="grid h-7 w-7 place-items-center rounded-md text-base text-red-700 disabled:opacity-50">×</button>
    </div>)}</div> : <p className="rounded-lg bg-[var(--surface)] p-3 text-xs">أنشئ قائمة أولًا ثم اخترها في شاشة استيراد المنتج.</p>}
    {message ? <p role={message.startsWith("تم") || message.startsWith("حُذفت") ? "status" : "alert"} className="text-xs">{message}</p> : null}
  </section>;
}

export function GlobalImportListProductActions({ productId, currentListId, lists }: { productId: string; currentListId: string; lists: ImportList[] }) {
  const router = useRouter();
  const [targetListId, setTargetListId] = useState("");
  const [message, setMessage] = useState("");
  const [busy, startTransition] = useTransition();
  const otherLists = lists.filter(list => list.id !== currentListId && list.status === "active");

  function removeFromList() {
    if (!window.confirm("إزالة هذا المنتج من القائمة الحالية؟ سيبقى المنتج وجميع بياناته والقوائم الأخرى محفوظة.")) return;
    const data = new FormData();
    data.set("list_id", currentListId);
    data.set("product_id", productId);
    startTransition(() => { void (async () => {
      const result = await removeGlobalProductFromImportList(data);
      setMessage(result.message);
      if (result.ok) router.refresh();
    })(); });
  }

  function moveToList() {
    if (!targetListId) return;
    const data = new FormData();
    data.set("from_list_id", currentListId);
    data.set("to_list_id", targetListId);
    data.set("product_id", productId);
    startTransition(() => { void (async () => {
      const result = await moveGlobalProductBetweenImportLists(data);
      setMessage(result.message);
      if (result.ok) router.refresh();
    })(); });
  }

  return <div className="grid gap-1 rounded-lg bg-[var(--surface)] p-2">
    {otherLists.length ? <div className="flex gap-1"><select aria-label="نقل المنتج إلى قائمة أخرى" value={targetListId} onChange={event => setTargetListId(event.target.value)} className="min-h-8 min-w-0 flex-1 rounded-md border border-[var(--line)] bg-white px-2 text-[10px]"><option value="">نقل إلى قائمة…</option>{otherLists.map(list => <option key={list.id} value={list.id}>{list.name}</option>)}</select><button type="button" disabled={busy || !targetListId} onClick={moveToList} className="rounded-md border border-[var(--line)] px-2 text-[10px] font-bold disabled:opacity-50">نقل</button></div> : null}
    <button type="button" disabled={busy} onClick={removeFromList} className="min-h-8 rounded-md border border-red-200 px-2 text-[10px] font-bold text-red-700 disabled:opacity-50">إزالة من هذه القائمة</button>
    {message ? <p role="status" className="text-[10px]">{message}</p> : null}
  </div>;
}
