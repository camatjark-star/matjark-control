import { randomUUID, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { hasProviderCapability, type DropshippingCapability, type DropshippingProviderCode } from "@/lib/dropshipping/providers";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Job = {
  id: string;
  job_type: string;
  provider_id: string | null;
  payload: Record<string, unknown>;
  attempts: number;
  max_attempts: number;
};

const providerCodes = new Set<DropshippingProviderCode>(["aliexpress", "cj", "alibaba", "dsers", "1688", "temu"]);
const jobCapabilities: Record<string, DropshippingCapability> = {
  provider_sync: "search_products",
  stock_sync: "read_inventory",
  price_sync: "read_product",
  purchase_retry: "create_supplier_order",
  tracking_sync: "read_tracking",
};

function authorized(request: Request) {
  const expected = process.env.DROPSHIPPING_JOB_SECRET || "";
  const supplied = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") || "";
  const expectedBytes = Buffer.from(expected, "utf8");
  const suppliedBytes = Buffer.from(supplied, "utf8");
  if (!expectedBytes.length || expectedBytes.length !== suppliedBytes.length) return false;
  return timingSafeEqual(suppliedBytes, expectedBytes);
}

export async function POST(request: Request) {
  if (!authorized(request)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const admin = createAdminClient();
  if (!admin) return NextResponse.json({ error: "service_role_not_configured" }, { status: 503 });

  const worker = `dropshipping-${randomUUID()}`;
  const { data, error } = await admin.rpc("claim_global_dropshipping_jobs", { p_limit: 20, p_worker: worker });
  if (error) return NextResponse.json({ error: "job_queue_unavailable" }, { status: 503 });

  let blocked = 0;
  let failed = 0;
  for (const job of (data ?? []) as Job[]) {
    const provider = job.provider_id && providerCodes.has(job.provider_id as DropshippingProviderCode)
      ? job.provider_id as DropshippingProviderCode
      : null;
    const capability = jobCapabilities[job.job_type];
    const errorCode = !provider || !capability
      ? "job_input_not_supported"
      : hasProviderCapability(provider, capability)
        ? "provider_adapter_not_implemented"
        : "provider_capability_not_approved";

    // A queue claim is never treated as provider success. This endpoint only
    // blocks unimplemented capabilities until an approved adapter exists.
    const { data: finished, error: finishError } = await admin.rpc("finish_global_dropshipping_job", {
      p_job_id: job.id,
      p_worker: worker,
      p_status: "blocked",
      p_error_code: errorCode,
      p_retry_seconds: 60,
    });
    if (finishError || finished !== true) failed += 1;
    else blocked += 1;
  }

  return NextResponse.json({ claimed: (data ?? []).length, blocked, failed });
}
