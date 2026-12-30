import { POST as handleSafkaOrderStatusWebhook } from "@/app/api/integrations/local-dropshipping/safka/status/route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return handleSafkaOrderStatusWebhook(request);
}
