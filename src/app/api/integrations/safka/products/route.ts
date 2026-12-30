import { POST as handleSafkaProductWebhook } from "@/app/api/integrations/local-dropshipping/safka/products/route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return handleSafkaProductWebhook(request);
}
